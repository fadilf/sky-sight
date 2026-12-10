"""Build a stratified, labelled evaluation sample from CCSN (folder labels) and
GLOBE CLOUD GAZE (crowd labels, merged classes). Output: data/label-eval/."""
import csv, json, os, random, time, io, urllib.request
from PIL import Image
random.seed(7)
DATA = os.path.join(os.path.dirname(__file__), "..", "data")
OUT = os.path.join(DATA, "label-eval")
os.makedirs(os.path.join(OUT, "images"), exist_ok=True)
samples = []

def save(im, name):
    im = im.convert("RGB"); im.thumbnail((1280, 1280))
    im.save(os.path.join(OUT, "images", name), quality=85)

# CCSN: 20 per class. Ct (contrails) maps to the special cloud homogenitus.
CCSN = {"Ac":"altocumulus","As":"altostratus","Cb":"cumulonimbus","Cc":"cirrocumulus","Ci":"cirrus","Cs":"cirrostratus",
        "Cu":"cumulus","Ns":"nimbostratus","Sc":"stratocumulus","St":"stratus","Ct":"homogenitus"}
for d, g in CCSN.items():
    files = sorted(os.listdir(os.path.join(DATA, "CCSN_v2", d)))
    for f in random.sample(files, 20):
        name = f"ccsn-{d}-{os.path.splitext(f)[0]}.jpg"
        save(Image.open(os.path.join(DATA, "CCSN_v2", d, f)), name)
        samples.append({"id": name[:-4], "file": f"images/{name}", "source": "ccsn", "label": d, "accept": [g]})

# GLOBE: images with crowd agreement >= 0.6, top class one of the six cloud classes.
GLOBE = {"Cirrus/Cirrostratus":["cirrus","cirrostratus"], "Cirrocumulus/Altocumulus":["cirrocumulus","altocumulus"],
         "Altostratus/Stratus":["altostratus","stratus"], "Stratocumulus":["stratocumulus"], "Cumulus":["cumulus"], "Cumulonimbus":["cumulonimbus"]}
ALL = ["Clearsky","Cirrus/Cirrostratus","Cirrocumulus/Altocumulus","Altostratus/Stratus","Stratocumulus","Cumulus","Cumulonimbus","Contrails","Smoke/Haze","Dust"]
pool = {k: [] for k in GLOBE}
for r in csv.DictReader(open(os.path.join(DATA, "CLOUDGAZE-TestData-CloudType_2022-06-06_v1-0.csv"), encoding="utf-8-sig")):
    for d in ("North", "East", "South", "West", "Up"):
        url = r.get(f"{d} Image URL")
        try: ag = float(r.get(f"{d} Agreement") or 0)
        except ValueError: continue
        if not url or ag < 0.6: continue
        vals = {k: float(r.get(f"{d} {k}") or 0) for k in ALL}
        top = max(vals, key=vals.get)
        if top in pool: pool[top].append((url, f"{r['Observation Number']}-{d}", ag))
UA = {"User-Agent": "SkySightLabelEval/0.1 (dataset evaluation script)"}
for cls, items in pool.items():
    got = 0
    for url, key, ag in random.sample(items, len(items)):
        if got >= 35: break
        name = f"globe-{key}.jpg"
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=60) as resp:
                save(Image.open(io.BytesIO(resp.read())), name)
        except Exception as e:
            print("  skip", key, e); continue
        samples.append({"id": name[:-4], "file": f"images/{name}", "source": "globe", "label": cls, "accept": GLOBE[cls], "agreement": ag, "url": url})
        got += 1; time.sleep(0.5)
    print(cls, got)
json.dump(samples, open(os.path.join(OUT, "samples.json"), "w"), indent=1)
print("total", len(samples))
