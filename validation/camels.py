"""Build the five-column runoff fixture from CAMELS-US attributes v2.0.

Addor et al. (2017), doi:10.5194/hess-21-5293-2017
Newman et al. (2015), doi:10.5194/hess-19-209-2015
Archive doi:10.5065/D6MW2F4D, CC BY 4.0. See docs/runoff.md.
"""
import argparse
import csv
import hashlib
from io import StringIO
from pathlib import Path
from urllib.error import URLError
from urllib.request import urlopen

FILES = {
    "camels_name.txt": "f3a85272cd934c6e12386db5f21979675fc891844250a335135786ad9a2de445",
    "camels_clim.txt": "6a3a80256afbaea13f59f279c174d3c010156b826ffb53a4cfb5508814404f5f",
    "camels_hydro.txt": "7dcae3ea8c28e6485fc9e39b3c5e8bb509d6354ebe9b0b98873ec47fa36e3c41",
}


def download(name):
    urls = [
        f"https://zenodo.org/api/records/15529996/files/{name}/content",
        f"https://zenodo.org/records/15529996/files/{name}?download=1",
    ]
    for url in urls:
        try:
            with urlopen(url, timeout=60) as fp:
                raw = fp.read()
            if hashlib.sha256(raw).hexdigest() == FILES[name]:
                return raw
        except URLError:
            continue
    raise RuntimeError(f"Failed to fetch verified CAMELS file {name}")


def read(name, source):
    raw = (source / name).read_bytes() if source else download(name)
    if hashlib.sha256(raw).hexdigest() != FILES[name]:
        raise ValueError(f"SHA-256 mismatch for {name}")
    rows = {}
    for row in csv.DictReader(StringIO(raw.decode("ascii")), delimiter=";"):
        key = row["gauge_id"]
        if key in rows:
            raise ValueError(f"Duplicate station {key}")
        rows[key] = row
    if len(rows) != 671:
        raise ValueError(f"Incomplete station list in {name}")
    return rows


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, help="Optional local, unmodified CAMELS attribute files")
    args = parser.parse_args()
    names, climate, flow = (read(n, args.source) for n in FILES)
    if not (names.keys() == climate.keys() == flow.keys()):
        raise ValueError("Inconsistent station list")
    out = Path(__file__).with_name("data") / "camels.csv"
    out.parent.mkdir(exist_ok=True)
    with out.open("w", newline="", encoding="ascii") as fp:
        writer = csv.writer(fp, lineterminator="\n")
        writer.writerow(["gauge_id", "huc_02", "p_mean", "pet_mean", "q_mean"])
        for key in sorted(names):
            writer.writerow([
                key, names[key]["huc_02"], climate[key]["p_mean"],
                climate[key]["pet_mean"], flow[key]["q_mean"],
            ])
    print(f"{len(names)} basins in {out}")


if __name__ == "__main__":
    main()
