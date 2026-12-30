"""Download and validate authoritative inputs. Only the small projected study tile goes in Git."""
from collections import Counter, defaultdict
from datetime import date, timedelta
import hashlib
import json
import math
import os
from pathlib import Path
import subprocess
from zipfile import ZipFile

import numpy as np
from pyproj import Transformer
import rasterio
from rasterio.warp import reproject, Resampling
from rasterio.transform import from_origin
from rasterio.features import geometry_mask
import shapely
from shapely.geometry import shape
from shapely.ops import substring

ROOT = Path(__file__).resolve().parents[1]
CACHE = ROOT / ".preview/alsea"
DEST = ROOT / "validation/data"
SITE = "14306500"
NLDI = "https://api.water.usgs.gov/nldi/linked-data/nwissite/USGS-" + SITE
YEARS = range(1991, 2021)
SOURCES = {
    "dem": "https://prd-tnm.s3.amazonaws.com/StagedProducts/Elevation/1/TIFF/current/n45w124/USGS_1_n45w124.tif",
    "site": "https://api.waterdata.usgs.gov/ogcapi/v0/collections/monitoring-locations/items/USGS-14306500?f=json",
    "outlet": NLDI,
    "detail": NLDI + "/basin?simplified=false",
    "network": NLDI + "/navigation/UT/flowlines?distance=200&f=json",
    "main": NLDI + "/navigation/UM/flowlines?distance=200&f=json",
    "flow": "https://waterservices.usgs.gov/nwis/dv/?format=rdb&sites=14306500&startDT=1991-01-01&endDT=2020-12-31&parameterCd=00060&statCd=00003",
    **{f"{y}.zip": f"https://services.nacse.org/prism/data/get/us/4km/ppt/{y}" for y in YEARS},
}
# Local (x east, y south) projected metres from the NW corner. Keep a buffer beyond the divides.
CRS = 32610
LEFT, TOP, W, H = 422000, 4932000, 48000, 42000
DEM_STEP, PPT_STEP = 50, 500
project = Transformer.from_crs(4326, CRS, always_xy=True)


def check(condition, message):
    if not condition:
        raise ValueError(message)


def fetch():
    CACHE.mkdir(parents=True, exist_ok=True)
    manifest = {}
    for name, url in SOURCES.items():
        path = CACHE / name
        if not path.exists() or not path.stat().st_size:
            print("Downloading", name, flush=True)
            part = path.with_suffix(".partial")
            subprocess.run(["curl.exe" if os.name == "nt" else "curl", "-fsSL", "--retry", "3",
                            "--max-time", "240", "-o", str(part), url], check=True)
            part.replace(path)
        with path.open("rb") as fp:
            manifest[name] = {"url": url, "sha256": hashlib.file_digest(fp, "sha256").hexdigest()}
    return manifest


def read(name):
    return json.loads((CACHE / name).read_bytes())


def local(feature):
    geom = shapely.transform(shape(feature["geometry"]), project.transform, interleaved=False)
    return shapely.transform(geom, lambda pts: (pts - [LEFT, TOP]) * [1, -1])


def pixels(ds, step):
    out = np.full((H // step, W // step), np.nan, dtype="float32")
    reproject(rasterio.band(ds, 1), out, dst_crs=f"EPSG:{CRS}",
              dst_transform=from_origin(LEFT, TOP, step, step), dst_nodata=np.nan,
              resampling=Resampling.bilinear)
    check(np.isfinite(out).all(), "Missing data inside analysis tile")
    return out


def daily_flow():
    text = (CACHE / "flow").read_text(encoding="utf-8")
    check("114523_00060_00003" in text, "Expected daily mean discharge, USGS 00060/00003")
    dates = {}
    estimated = 0
    for row in text.splitlines():
        if not row.startswith("USGS\t"):
            continue
        _, site, day, value, code = row.split("\t")
        key = date.fromisoformat(day)
        check(site == SITE and code in ("A", "A:e") and key not in dates, row)
        check(math.isfinite(float(value)) and float(value) >= 0, row)
        dates[key] = float(value) * 0.028316846592
        estimated += code == "A:e"
    expected = (date(2021, 1, 1) - date(1991, 1, 1)).days
    check(len(dates) == expected, "Daily record length mismatch")
    result = []
    for yr in YEARS:
        start = date(yr, 1, 1)
        days = (date(yr+1, 1, 1)-start).days
        q = sum(dates[start+timedelta(days=j)] for j in range(days)) / days
        result.append({"year": yr, "days": days, "flow": round(q, 7)})
    return result, estimated


def streams(gauge):
    # UT and UM are independently queried. Verify topology before cutting the downstream end.
    main = {f["properties"]["nhdplus_comid"] for f in read("main")["features"]}
    outlet = read("outlet")["features"][0]["properties"]["comid"]
    lines = {}
    for f in read("network")["features"]:
        cid = f["properties"]["nhdplus_comid"]
        check(cid not in lines, "duplicate COMID")
        lines[cid] = local(f)
    check(main <= lines.keys() and outlet in main, "Unmatched mainstem")
    old = lines[outlet]
    position = old.project(gauge)
    check(0 < position < old.length and old.distance(gauge) < 150, "Gauge snap too large")
    lines[outlet] = substring(old, 0, position)
    targets = {v.coords[0]: k for k, v in lines.items()}
    check(len(targets) == len(lines), "Diverging reference network")
    parents = defaultdict(list)
    for cid, line in lines.items():
        if cid != outlet:
            parents[targets[line.coords[-1]]].append(cid)
    orders = {}

    def order(cid):
        upstream = Counter(order(p) for p in parents[cid])
        best = max(upstream, default=1)
        orders[cid] = best + int(upstream[best] >= 2)
        return orders[cid]

    order(outlet)
    check(len(orders) == len(lines), "Disconnected stream geometry")
    reaches = [{"id": cid, "main": cid in main, "order": orders[cid],
                "xy": np.rint(line.coords).astype(int).ravel().tolist()}
               for cid, line in sorted(lines.items())]
    return reaches, round(old.distance(gauge), 2), round(old.length-position, 2)


def build():
    manifest = fetch()
    site = read("site")
    check(site["properties"]["id"] == "USGS-" + SITE, "Unexpected station")
    gauge = local(site)
    basin = local(read("detail")["features"][0])
    check(basin.is_valid and basin.geom_type == "Polygon" and not basin.interiors, "Invalid polygon")
    check(basin.contains(gauge) and 800e6 < basin.area < 900e6, "Unexpected basin")
    check(shapely.box(0, 0, W, H).contains(basin.buffer(2500)), "Insufficient DEM buffer")
    reaches, snap, removed = streams(gauge)
    records, estimated = daily_flow()
    with rasterio.open(CACHE / "dem") as ds:
        z = pixels(ds, DEM_STEP)
    check(z.min() > -50 and z.max() < 2000, "DEM units or projection mismatch")
    # Compare rainfall over the reference watershed independently of any modeled catchment.
    mask = geometry_mask([basin], out_shape=(H//PPT_STEP, W//PPT_STEP),
                         transform=rasterio.Affine.scale(PPT_STEP), invert=True)
    annual = []
    for obs in records:
        yr = obs["year"]
        with ZipFile(CACHE / f"{yr}.zip") as zf:
            tif, = [s for s in zf.namelist() if s.endswith(f"_{yr}.tif") and "ppt_" in s]
            with rasterio.io.MemoryFile(zf.read(tif)) as mem, mem.open() as ds:
                values = np.rint(pixels(ds, PPT_STEP))
        check(values.min() > 100 and values.max() < 10000, "Invalid precipitation")
        annual.append(values)
        obs["rain"] = round(float(values[mask].mean(dtype="float64")), 5)
    data = {
        "station": SITE, "name": site["properties"]["monitoring_location_name"],
        "epsg": CRS, "left": LEFT, "top": TOP, "width": W, "height": H,
        "demStep": DEM_STEP, "rainStep": PPT_STEP,
        "gauge": np.round(gauge.coords[0], 2).tolist(),
        "reportedArea": round(site["properties"]["drainage_area"] * 2.589988110336, 5),
        "basinArea": round(basin.area / 1e6, 5),
        "basin": np.rint(basin.exterior.coords).astype(int).ravel().tolist(),
        "reaches": reaches, "snapMetres": snap, "excludedMetres": removed,
        "years": records, "estimatedDays": estimated,
        "prism": "PRISM Group, Oregon State University, https://prism.oregonstate.edu",
        "accessed": date.fromtimestamp(max((CACHE / k).stat().st_mtime for k in SOURCES)).isoformat()
    }
    DEST.mkdir(parents=True, exist_ok=True)
    np.rint(z*10).astype("<i2").tofile(DEST / "height.bin")
    np.array(annual, dtype="<u2").tofile(DEST / "rain.bin")
    (DEST / "alsea.json").write_text(json.dumps(data, separators=(",", ":"))+"\n", encoding="utf-8", newline="\n")
    (DEST / "sources.json").write_text(json.dumps(manifest, indent=2)+"\n", encoding="utf-8", newline="\n")
    print("Prepared", data["name"], data["basinArea"], "km2,", len(reaches), "reaches,", len(annual), "years")


if __name__ == "__main__":
    build()
