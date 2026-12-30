"""Build a small hydraulic-geometry reference table from HyG v2.

Source: Enzminger, Minear & Livneh (2024), https://doi.org/10.5281/zenodo.10425392
CC BY 4.0. Preserve station and catchment codes as text. Keep only variables
needed for reproducing the geometry experiment. Requires Python 3.10+.
"""
import csv
import hashlib
import io
import math
from pathlib import Path
import sys
import urllib.request


url = "https://zenodo.org/records/10425392/files/HyG_20240220.csv?download=1"
expected = "737ceb6613156f06706d8ed7d85ee4dc37ce3c9462a39d01554acc9d39ae934c"
dest = Path(__file__).with_name("data") / "hyg.csv"


def prepare(raw):
    if hashlib.sha256(raw).hexdigest() != expected:
        raise ValueError("Unexpected HyG source version")
    table = csv.DictReader(io.StringIO(raw.decode("utf-8-sig")))
    quantiles = [k for k in table.fieldnames if k.startswith("Q")]
    positions = [float(key[1:].replace("_", ".")) / 100 for key in quantiles]
    assert len(positions) == 38 and positions[-1] == 1
    result = []
    missing = dry = 0
    for row in table:
        if not all(row[key] for key in quantiles):
            missing += 1
            continue
        flow = [float(row[key]) for key in quantiles]
        if not all(0 <= a <= b for a, b in zip(flow, flow[1:])):
            raise ValueError("Invalid quantile order " + row["Gage_ID"])
        # Mean daily discharge is the integral of the quantile function.
        # On the unreported 0–0.5% interval use the first reported value.
        mean = positions[0] * flow[0] + sum(
            (positions[i] - positions[i-1]) * (flow[i] + flow[i-1]) * 0.5
            for i in range(1, len(positions))
        )
        if mean <= 0:
            dry += 1
            continue
        width = float(row["a"]) * mean ** float(row["b"])
        depth = float(row["c"]) * mean ** float(row["f"])
        if not all(x > 0 and math.isfinite(x) for x in [mean, width, depth]):
            raise ValueError("Invalid hydraulic geometry")
        result.append([row["Gage_ID"], row["HUC4"], *[format(x, ".10g") for x in (mean, width, depth)]])
    with dest.open("w", encoding="utf-8", newline="") as f:
        writer = csv.writer(f, lineterminator="\n")
        writer.writerow(["gage", "huc4", "mean_m3_s", "width_m", "depth_m"])
        writer.writerows(result)
    print(f"{len(result)} stations, {missing} missing, {dry} dry")


if __name__ == "__main__":
    if len(sys.argv) == 2:
        prepare(Path(sys.argv[1]).read_bytes())
    else:
        with urllib.request.urlopen(url, timeout=120) as source:
            prepare(source.read())
