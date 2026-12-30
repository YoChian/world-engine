"""Extract representative large river reaches from the Frasson et al. (2019) archive.

Source: https://doi.org/10.5281/zenodo.2582500, CC BY 4.0.
Only the DBF attributes are required. Use HTTPS byte ranges and validate each
uncompressed member against the published ZIP directory; cache under .preview.
An optional local copy of WorldDatabaseRivers.zip avoids all network requests.
"""
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
import csv
from pathlib import Path
import statistics
import struct
import sys
import time
import urllib.request
import zipfile
import zlib


HERE = Path(__file__).resolve().parent
CACHE = HERE.parent / ".preview" / "frasson"
URL = "https://zenodo.org/records/2582500/files/WorldDatabaseRivers.zip?download=1"
TOTAL = 707955900
dest = HERE / "data" / "large-rivers.csv"


def read_range(start, size):
    req = urllib.request.Request(URL, headers={"Range": f"bytes={start}-{start+size-1}"})
    for attempt in range(3):
        try:
            with urllib.request.urlopen(req, timeout=75) as f:
                if f.status != 206 or f.headers["Content-Range"] != f"bytes {start}-{start+size-1}/{TOTAL}":
                    raise RuntimeError("This server does not support the requested range. Use a local ZIP.")
                data = f.read(size)
                if len(data) == size:
                    return data
        except OSError as exc:
            if attempt == 2:
                raise
            time.sleep(60 if getattr(exc, "code", None) == 429 else (attempt+1)*4)
    raise IOError("Incomplete ZIP range")


def directory():
    local = CACHE / "directory.bin"
    if not local.exists():
        local.write_bytes(read_range(TOTAL-65536, 65536))
    tail = local.read_bytes()
    end = tail.rindex(b"PK\x05\x06")
    count, length, start = struct.unpack_from("<HII", tail, end + 10)
    pos = start - TOTAL + len(tail)
    if pos < 0 or pos+length != end:
        raise ValueError("Unexpected ZIP index")
    for _ in range(count):
        if tail[pos:pos+4] != b"PK\x01\x02":
            raise ValueError("Invalid ZIP directory")
        crc, size, n = struct.unpack_from("<III", tail, pos+16)
        l, e, c = struct.unpack_from("<HHH", tail, pos+28)
        offset = struct.unpack_from("<I", tail, pos+42)[0]
        name = tail[pos+46:pos+46+l].decode("utf-8")
        pos += 46 + l + e + c
        if name.endswith(".dbf"):
            yield Path(name).name, offset, size, n, crc


def fetch(entry):
    name, start, size, n, crc = entry
    if max(n, size) > 25_000_000 or not name.endswith(".dbf"):
        raise ValueError(name)
    path = CACHE / name
    if path.exists() and zlib.crc32(path.read_bytes()) == crc:
        return path
    raw = read_range(start, size + 256)
    if raw[:4] != b"PK\x03\x04" or struct.unpack_from("<H", raw, 8)[0] != 8:
        raise ValueError("Unsupported compression")
    name_len, ext = struct.unpack_from("<HH", raw, 26)
    pos = 30 + name_len + ext
    data = zlib.decompress(raw[pos:pos+size], -15)
    if len(data) != n or zlib.crc32(data) != crc:
        raise ValueError("Bad data in " + name)
    path.write_bytes(data)
    return path


def members():
    if len(sys.argv) > 1:
        with zipfile.ZipFile(sys.argv[1]) as archive:
            for name in archive.namelist():
                if name.endswith(".dbf"):
                    yield Path(name).name, archive.read(name)
    else:
        CACHE.mkdir(exist_ok=True, parents=True)
        with ThreadPoolExecutor(max_workers=2) as workers:
            for path in workers.map(fetch, list(directory())):
                yield path.name, path.read_bytes()


def collect():
    groups = defaultdict(list)
    tables = count = included = 0
    for filename, b in members():
        tables += 1
        if tables % 10 == 0:
            print(tables, "attribute tables", flush=True)
        n, head, size = struct.unpack_from("<IHH", b, 4)
        fields, pos = {}, 1
        for i in range(32, head - 1, 32):
            key = b[i:i+11].split(b"\0")[0].decode("ascii")
            fields[key] = slice(pos, pos+b[i+16])
            pos += b[i+16]
        if size != pos:
            raise ValueError("Unsupported DBF format")
        for k in range(head, head+size*n, size):
            row = b[k:k+size]
            if row[:1] != b" ":
                continue
            count += 1
            if int(row[fields["lakeFlag"]]) != 0:
                continue
            q = float(row[fields["QWBM"]])
            w = float(row[fields["Width"]])
            if not q >= 1000 or not w > 0:
                continue
            key = (filename.split("-")[0], int(row[fields["SegmentID"]]))
            wave = float(row[fields["Meandwave"]])
            sinu = float(row[fields["Sinuosity"]])
            groups[key].append((q, w, wave, sinu))
            included += 1
    assert tables == 60
    with dest.open("w", encoding="utf-8", newline="") as out:
        writer = csv.writer(out, lineterminator="\n")
        writer.writerow(["basin","segment","n","qwbm_m3_s","width_m","wave_m","sinuosity"])
        for key, records in sorted(groups.items()):
            values = []
            for i, items in enumerate(zip(*records)):
                valid = [x for x in items if x > 0 and (i!=3 or x>=1)]
                values.append(format(statistics.median(valid), ".9g") if valid else "")
            writer.writerow([*key, len(records), *values])
    print(count, "meanders,", included, "included,", len(groups), "segments")


if __name__ == "__main__":
    collect()
