"""Download GLOBE CLOUD GAZE sky photos with confident crowd labels (agreement >= 0.6,
top class one of the six cloud classes), resized to <= 768 px. Resumable.

Output: data/globe/images/<obs>-<dir>.jpg and data/globe/manifest.jsonl
(label = merged crowd class, accept = genera it allows)."""
import csv, io, json, os, threading, time, urllib.request
from concurrent.futures import ThreadPoolExecutor
from PIL import Image

ROOT = os.path.join(os.path.dirname(__file__), "..", "data")
OUT = os.path.join(ROOT, "globe")
os.makedirs(os.path.join(OUT, "images"), exist_ok=True)
MANIFEST = os.path.join(OUT, "manifest.jsonl")
UA = {"User-Agent": "SkySightDatasetBuilder/0.1 (GLOBE CLOUD GAZE photos)"}

GLOBE = {"Cirrus/Cirrostratus": ["cirrus", "cirrostratus"], "Cirrocumulus/Altocumulus": ["cirrocumulus", "altocumulus"],
         "Altostratus/Stratus": ["altostratus", "stratus"], "Stratocumulus": ["stratocumulus"], "Cumulus": ["cumulus"],
         "Cumulonimbus": ["cumulonimbus"]}
ALL = ["Clearsky", *GLOBE, "Contrails", "Smoke/Haze", "Dust"]

done = set()
if os.path.exists(MANIFEST):
    done = {json.loads(l)["id"] for l in open(MANIFEST, encoding="utf8") if l.strip()}

jobs = []
for r in csv.DictReader(open(os.path.join(ROOT, "CLOUDGAZE-TestData-CloudType_2022-06-06_v1-0.csv"), encoding="utf-8-sig")):
    for d in ("North", "East", "South", "West", "Up"):
        url = r.get(f"{d} Image URL")
        try:
            ag = float(r.get(f"{d} Agreement") or 0)
        except ValueError:
            continue
        if not url or ag < 0.6:
            continue
        vals = {k: float(r.get(f"{d} {k}") or 0) for k in ALL}
        top = max(vals, key=vals.get)
        if top not in GLOBE:
            continue
        gid = f"{r['Observation Number']}-{d}"
        if gid not in done:
            jobs.append((gid, url, top, ag))

lock = threading.Lock()
count = {"ok": 0, "fail": 0}

def fetch(job):
    gid, url, top, ag = job
    for attempt in range(3):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=60) as resp:
                im = Image.open(io.BytesIO(resp.read())).convert("RGB")
            im.thumbnail((768, 768))
            im.save(os.path.join(OUT, "images", f"{gid}.jpg"), quality=88)
            row = {"id": gid, "file": f"images/{gid}.jpg", "label": top, "accept": GLOBE[top], "agreement": ag, "url": url}
            with lock:
                with open(MANIFEST, "a", encoding="utf8") as f:
                    f.write(json.dumps(row) + "\n")
                count["ok"] += 1
                if count["ok"] % 250 == 0:
                    print(f"  {count['ok']} downloaded, {count['fail']} failed", flush=True)
            return
        except Exception as e:  # noqa: BLE001
            err = e
            time.sleep(2 * (attempt + 1))
    with lock:
        count["fail"] += 1
        print(f"  fail {gid}: {err}", flush=True)

print(f"{len(done)} already done, {len(jobs)} to fetch", flush=True)
with ThreadPoolExecutor(4) as ex:
    list(ex.map(fetch, jobs))
print(f"done: {count['ok']} new, {count['fail']} failed", flush=True)
