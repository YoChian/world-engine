"""Inspect an all-format CLI directory or an npm run browser output directory.

Uses independent GDAL drivers for GeoTIFF and PNG. No network or generator.
"""

from pathlib import Path
import argparse
from hashlib import sha256
import json
import math
import struct
import warnings
import zipfile

import numpy as np
import rasterio
from rasterio.errors import NotGeoreferencedWarning


def description(path):
    with path.open("rb") as f:
        if f.read(8) != b"\x89PNG\r\n\x1a\n":
            raise ValueError(f"Bad PNG signature in {path}")
        while header := f.read(8):
            n, name = struct.unpack(">I4s", header)
            if name == b"tEXt":
                key, data = f.read(n).split(b"\0", 1)
                if key == b"Description":
                    return json.loads(data)
            else:
                f.seek(n, 1)
            f.seek(4, 1)
    raise ValueError(f"Missing PNG description in {path}")


def check_sections(path, ref, elevation, depth, types):
    """Trace east-west sections directly across the exported triangles.

    The browser interpolates by locating the face under each pixel. Here each
    scanline is pieced together from its intersections with the mesh edges.
    """
    mesh = json.loads(path.read_text(encoding="utf8"))
    spec = mesh["domain"]["projection"]
    crs, transform, (rows, cols) = ref
    w, h = spec["width"], spec["height"]
    projection = crs.to_dict()
    if projection.get("proj") != "gnom" or projection.get("units") != "m":
        raise ValueError("Expected a gnomonic window in metres")
    np.testing.assert_allclose(
        [projection[k] for k in ("lat_0", "lon_0", "x_0", "y_0", "R")],
        [spec["lat"], spec["lon"], 0, 0, spec["radius"]],
        rtol=1e-12, atol=1e-8,
    )
    expected = rasterio.transform.from_origin(
        spec["offsetX"] - w / 2, -spec["offsetY"] + h / 2, w / cols, h / rows
    )
    np.testing.assert_allclose(tuple(transform), tuple(expected), rtol=1e-12, atol=1e-8)
    x, y = np.asarray(mesh["geometry"]["east_south_m"]).reshape(-1, 2).T
    triangles = np.asarray(mesh["geometry"]["triangles"]).reshape(-1, 3)
    a, b = triangles.ravel(), np.roll(triangles, -1, axis=1).ravel()
    # A shared edge appears twice. Its two orientations give the same
    # intersection, so it is enough to sort and deduplicate abscissae below.
    z = np.asarray(mesh["fields"]["terrain_m"])
    d = np.asarray(mesh["fields"]["river_depth_m"])
    edge = np.argmax(np.abs(z[a] - z[b]))
    cuts = set(np.linspace(0, rows - 1, 25, dtype=int))
    cuts.add(min(rows - 1, int((y[a[edge]] + y[b[edge]]) * 0.5 * rows / h)))
    centres = (np.arange(cols) + 0.5) * w / cols
    top, bottom = np.minimum(y[a], y[b]), np.maximum(y[a], y[b])
    worst_z = worst_d = 0
    rivers = 0
    for row in sorted(cuts):
        distance = (row + 0.5) * h / rows
        hit = (top <= distance) & (bottom > distance)
        i, j = a[hit], b[hit]
        t = (distance - y[i]) / (y[j] - y[i])
        position, index = np.unique(x[i] + t * (x[j] - x[i]), return_index=True)
        if len(position) < 2 or position[0] > centres[0] or position[-1] < centres[-1]:
            raise ValueError(f"Incomplete section at row {row}")

        def section(values):
            on_edge = values[i] + t * (values[j] - values[i])
            return np.interp(centres, position, on_edge[index])

        terrain, water = section(z), section(d)
        if not np.isfinite(terrain).all() or not np.isfinite(water).all():
            raise ValueError("Non-finite mesh section")
        worst_z = max(worst_z, np.max(np.abs(terrain - elevation[row])))
        river = types[row] == 3
        if np.any((types[row] != 1) & ~river & (water > 0.01001)) or np.any(river & (water < 0.00999)):
            raise ValueError(f"Wrong resolved river class at row {row}")
        if river.any():
            rivers += int(river.sum())
            worst_d = max(worst_d, np.max(np.abs(water[river] - depth[row, river])))
    # Pixel weights and output bands are single precision. Scale tolerance
    # to the mesh relief, not to a fixed percentage of the section itself.
    def tolerance(values):
        return max(1e-5, 4 * np.finfo("float32").eps * np.max(np.abs(values)))

    if worst_z > tolerance(z) or worst_d > tolerance(d):
        raise ValueError(f"Mesh and raster disagree at pixel centres: {worst_z} m bed, {worst_d} m depth")
    print("Mesh sections", len(cuts), "pixels", cols * len(cuts), "river pixels", rivers,
          "max bed / depth residual (m)", f"{worst_z:.7g}", f"{worst_d:.7g}")


def inspect(folder, prefix):
    def file(s):
        return folder / (prefix + s)

    def read(suffix, dtype):
        with rasterio.open(file(suffix)) as ds:
            if ds.count != 1 or ds.dtypes[0] != dtype or ds.crs is None:
                raise ValueError(f"Missing projection or invalid band in {ds.name}")
            if ds.transform.a <= 0 or ds.transform.e >= 0:
                raise ValueError(f"Invalid pixel orientation in {ds.name}")
            return ds.read(1), (ds.crs, ds.transform, ds.shape)

    elevation, ref = read("-elevation.tif", "float32")
    depth, dref = read("-water-depth.tif", "float32")
    types, tref = read("-water-mask.tif", "uint8")
    if ref != dref or ref != tref:
        raise ValueError("Coordinate systems, pixel registration or dimensions differ")
    if not np.isfinite(elevation).all() or not np.isfinite(depth).all():
        raise ValueError("Nonfinite surface or depth")
    if np.any(types > 3) or np.any(depth < 0) or np.any((depth > 0) != (types > 0)):
        raise ValueError("Water classes and depths disagree")
    sea = types == 1
    if np.any(elevation[sea] + depth[sea] != 0):
        raise ValueError("Sea surface does not coincide with datum")
    if ref[0].is_geographic:
        expected = (-180, -90, 180, 90)
        np.testing.assert_allclose(rasterio.transform.array_bounds(*ref[2], ref[1]), expected)
        if np.any(types == 3):
            raise ValueError("Globe has no resolved channel profiles")
    elif not ref[0].is_projected:
        raise ValueError("Unknown map projection")
    elif file("-mesh.json").is_file():
        check_sections(file("-mesh.json"), ref, elevation, depth, types)
    png, = folder.glob(prefix + "-h16_*.png")
    desc = description(png)
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", NotGeoreferencedWarning)
        with rasterio.open(png) as ds:
            if ds.shape != ref[2] or ds.dtypes != ("uint16",):
                raise ValueError("PNG is not a registered 16-bit heightfield")
            h = ds.read(1).astype("float64")
    step = desc["metresPerUnit"]
    err = float(np.max(np.abs(h * step + desc["min"] - elevation)))
    if err > step * 0.50001 + 1e-10:
        raise ValueError(f"Height quantisation exceeds half a unit ({err})")
    features = json.loads(file("-rivers.geojson").read_text(encoding="utf8"))["features"]
    for feature in features:
        g = feature["geometry"]
        coords = g["coordinates"]
        lines = coords if g["type"] == "MultiLineString" else [coords]
        for line in lines:
            if any(not (math.isfinite(x + y) and abs(x) <= 180 and abs(y) <= 90) for x, y in line):
                raise ValueError("Invalid geographic coordinate")
            if any(abs(a[0]-b[0]) > 180 for a, b in zip(line, line[1:])):
                raise ValueError("Unsplit antimeridian crossing")
    print(prefix, ref[2], "pixels by water class", np.bincount(types.ravel(), minlength=4).tolist(),
          "rivers", len(features), "PNG max error (m)", f"{err:.7g}")


def check_connections(manifest):
    status = manifest["connections"]
    if manifest["level"] == 0:
        if status is not None:
            raise ValueError("Unexpected parent boundary on sphere")
        return
    expected = []
    for observed, target, warning in (
        ("connected", "trunks", "disconnected_trunk"),
        ("arrived", "entries", "missed_destination"),
        ("routed", "trunks", "missing_channel"),
    ):
        if not 0 <= status[observed] <= status[target]:
            raise ValueError(f"Invalid count of {observed}")
        if status[observed] < status[target]:
            expected.append(warning)
    if not 0 <= status["isolated"] <= status["mouths"]:
        raise ValueError("Invalid count of isolated mouths")
    if status["isolated"]:
        expected.append("isolated_mouth")
    if sorted(status["warnings"]) != sorted(expected):
        raise ValueError("River audit warnings and counts differ")
    if not 0 <= status["arrived_m3_s"] <= status["traced_m3_s"] + 1e-9:
        raise ValueError("Invalid transferred flow")
    print("River connections", status["connected"], "/", status["trunks"],
          "mouths", status["mouths"], "warnings", status["warnings"])


def check_directory(folder):
    report = json.loads((folder / "manifest.json").read_text(encoding="utf8"))
    check_connections(report)
    for member in report["files"]:
        name = member["name"]
        if Path(name).name != name:
            raise ValueError("Expected a local filename in manifest")
        data = (folder / name).read_bytes()
        if len(data) != member["bytes"] or sha256(data).hexdigest() != member["sha256"]:
            raise ValueError(f"Size or digest mismatch in {name}")
    print("CLI files match manifest", len(report["files"]))


def check_package(path):
    with zipfile.ZipFile(path) as archive:
        manifest = json.loads(archive.read("manifest.json"))
        check_connections(manifest)
        cli = path.parent / "cli" / "manifest.json"
        if cli.exists():
            other = json.loads(cli.read_text(encoding="utf8"))
            if any(manifest[k] != other[k] for k in ("version", "recipe", "level", "connections")):
                raise ValueError("CLI and ZIP replay or river connection reports differ")
        expected = {i["name"] for i in manifest["files"]}
        if len(expected) != 9 or len(archive.namelist()) != 10 or expected | {"manifest.json"} != set(archive.namelist()):
            raise ValueError("ZIP members do not match the manifest")
        for member in manifest["files"]:
            name = member["name"]
            contents = archive.read(name)
            if len(contents) != member["bytes"] or sha256(contents).hexdigest() != member["sha256"]:
                raise ValueError(f"Size or digest mismatch in {name}")
            if contents != (path.parent / ("tile-" + name)).read_bytes():
                raise ValueError(f"Different from individual download: {name}")
    print("ZIP members verified against manifest and separate downloads", path.name)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    folder = parser.parse_args().directory
    # The browser test also saves one replay DEM for a bytewise check.
    files = [f for f in sorted(folder.glob("*-elevation.tif")) if not f.name.startswith("restored-")]
    if not files:
        raise ValueError("Expected at least one full terrain export")
    for path in files:
        inspect(folder, path.name.removesuffix("-elevation.tif"))
    for path in sorted(folder.glob("tile-*-terrain.zip")):
        check_package(path)
    for output in (folder, folder / "cli"):
        if (output / "manifest.json").exists():
            check_directory(output)


if __name__ == "__main__":
    main()
