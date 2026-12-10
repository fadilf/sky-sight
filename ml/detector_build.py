"""Turn Hydrogen's pseudo-label boxes (data/detector/raw) into a COCO dataset for RF-DETR.

  .venv/Scripts/python detector_build.py [--consistent]

Classes: the 10 genera plus any special cloud with >= MIN_BOXES boxes. Boxes with other
labels are dropped. --consistent keeps only images where at least one of Hydrogen's
genera fits the image's dataset label (a stricter, smaller training set).
Output: data/detector/coco[-consistent]/{train,valid}/ (images hard-linked) + stats.
"""
import collections, json, os, re, shutil, sys
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
DET = os.path.normpath(os.path.join(HERE, "..", "data", "detector"))
MIN_BOXES = 25
CONSISTENT = "--consistent" in sys.argv


def parse(text):
    """Hydrogen's native {"box_2d": [ymin, xmin, ymax, xmax]} (0–1000) -> [(x0, y0, x1, y1) in 0–1, label]."""
    try:
        obj = json.loads(re.sub(r"^```(?:json)?|```$", "", text.strip()).strip())
    except Exception:
        return None
    out = []
    for c in obj.get("clouds", []) if isinstance(obj, dict) else obj:
        if "box_2d" not in c:
            continue
        y0, x0, y1, x1 = [min(max(v / 1000, 0), 1) for v in c["box_2d"]]
        x0, x1 = sorted((x0, x1)); y0, y1 = sorted((y0, y1))
        if x1 - x0 > 0.005 and y1 - y0 > 0.005:
            out.append(((x0, y0, x1, y1), str(c.get("label", "")).strip().lower()))
    return out


tax = json.load(open(os.path.join(HERE, "..", "data", "taxonomy.json"), encoding="utf8"))
GENERA = [g["id"] for g in tax["genera"]]
SPECIAL = {s["id"] for s in tax["special_clouds"]}

picks = {p["id"]: p for p in json.load(open(os.path.join(DET, "picks.json")))}
raw = {}
for l in open(os.path.join(DET, "raw", "google_gemini-4-hydrogen.jsonl"), encoding="utf8"):
    r = json.loads(l)
    if r.get("ok"):
        raw[r["id"]] = parse(r["text"])

counts = collections.Counter(lab for boxes in raw.values() if boxes for _, lab in boxes)
CLASSES = GENERA + sorted(l for l in SPECIAL if counts[l] >= MIN_BOXES)
ci = {c: i for i, c in enumerate(CLASSES)}

root = os.path.join(DET, "coco-consistent" if CONSISTENT else "coco")
shutil.rmtree(root, ignore_errors=True)
stats = collections.Counter()
coco = {s: {"images": [], "annotations": [], "categories": [{"id": i, "name": c, "supercategory": "cloud"} for i, c in enumerate(CLASSES)]}
        for s in ("train", "valid")}
for pid, p in picks.items():
    boxes = raw.get(pid)
    if boxes is None:
        stats["no reply / unparseable"] += 1; continue
    kept = [(b, l) for b, l in boxes if l in ci]
    stats["boxes dropped (label not a class)"] += len(boxes) - len(kept)
    if CONSISTENT and not any(l in p["accept"] for _, l in kept):
        stats["images dropped (no genus fits dataset label)"] += 1; continue
    split = p["split"]; d = coco[split]
    os.makedirs(os.path.join(root, split), exist_ok=True)
    name = os.path.basename(p["file"])
    dst = os.path.join(root, split, name)
    try:
        os.link(os.path.join(DET, p["file"]), dst)
    except OSError:
        shutil.copy(os.path.join(DET, p["file"]), dst)
    W, H = Image.open(dst).size
    iid = len(d["images"])
    d["images"].append({"id": iid, "file_name": name, "width": W, "height": H})
    for (x0, y0, x1, y1), l in kept:
        bw, bh = (x1 - x0) * W, (y1 - y0) * H
        d["annotations"].append({"id": len(d["annotations"]), "image_id": iid, "category_id": ci[l],
                                 "bbox": [x0 * W, y0 * H, bw, bh], "area": bw * bh, "iscrowd": 0})
    stats[f"{split} images"] += 1; stats[f"{split} boxes"] += len(kept)
    if not kept:
        stats[f"{split} images with no boxes"] += 1

for s, d in coco.items():
    json.dump(d, open(os.path.join(root, s, "_annotations.coco.json"), "w"))
per_class = collections.Counter(CLASSES[a["category_id"]] for d in coco.values() for a in d["annotations"])
summary = {"classes": CLASSES, "stats": dict(stats), "boxes_per_class": dict(per_class.most_common()),
           "hydrogen_label_counts": dict(counts.most_common())}
json.dump(summary, open(os.path.join(root, "summary.json"), "w"), indent=1)
print(json.dumps(summary, indent=1))
