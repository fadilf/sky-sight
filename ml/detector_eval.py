"""Evaluate a trained RF-DETR cloud detector on the held-out label-eval images.

  .venv/Scripts/python detector_eval.py runs/rfdetr-medium-coco [--threshold 0.3]

1. Predicts on the 430 label-eval images (never used for training) + calibration images,
   and writes data/label-eval/bbox/raw/rfdetr_<run>.jsonl in the shared bbox_2d format, so
   bbox_metrics.py can compare it with Opus and Hydrogen on the 50 boxed images.
2. Scores primary / any-box genus against the dataset labels, next to Hydrogen (app prompt).
"""
import argparse, collections, glob, json, os, sys
import numpy as np
from PIL import Image, ImageOps

sys.stdout.reconfigure(encoding="utf-8")
HERE = os.path.dirname(os.path.abspath(__file__))
LE = os.path.normpath(os.path.join(HERE, "..", "data", "label-eval"))


def nms_agnostic(boxes, scores, iou_thr=0.7):
    order = np.argsort(-scores); keep = []
    for i in order:
        ok = True
        for j in keep:
            a, b = boxes[i], boxes[j]
            ix = max(0, min(a[2], b[2]) - max(a[0], b[0])); iy = max(0, min(a[3], b[3]) - max(a[1], b[1]))
            inter = ix * iy; u = (a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - inter
            if u > 0 and inter / u > iou_thr:
                ok = False; break
        if ok:
            keep.append(i)
    return keep


def area_by_genus(boxes):
    """{genus: union area} on a coarse grid; boxes = [(x0,y0,x1,y1) 0–1, genus]."""
    g = collections.defaultdict(lambda: np.zeros((100, 100), bool))
    for (x0, y0, x1, y1), l in boxes:
        g[l][int(y0 * 100):max(int(y1 * 100), int(y0 * 100) + 1), int(x0 * 100):max(int(x1 * 100), int(x0 * 100) + 1)] = True
    return {l: m.sum() for l, m in g.items()}


def primary_any(boxes):
    a = area_by_genus(boxes)
    return (max(a, key=a.get) if a else None), set(a)


def hydrogen_app(text):
    """Hydrogen's app-prompt reply: clusters with detections box [ymin,xmin,ymax,xmax] 0–1000."""
    try:
        obj = json.loads(text)
    except Exception:
        return []
    out = []
    for c in obj.get("clouds", []):
        if not c.get("guesses"):
            continue
        for d in c.get("detections", []):
            y0, x0, y1, x1 = [v / 1000 for v in d["box"]]
            out.append(((x0, y0, x1, y1), c["guesses"][0]["genus"]))
    return out


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("run")
    ap.add_argument("--threshold", type=float, default=0.3)
    a = ap.parse_args()
    run = os.path.join(HERE, a.run) if not os.path.isabs(a.run) else a.run
    from rfdetr import RFDETRMedium, RFDETRNano, RFDETRSmall
    cfg = json.load(open(os.path.join(run, "training_config.json")))
    ckpt = next(p for p in (os.path.join(run, "checkpoint_best_total.pth"), os.path.join(run, "checkpoint_best_ema.pth"),
                            os.path.join(run, "checkpoint_best_regular.pth")) if os.path.exists(p))
    Model = RFDETRMedium if "medium" in run else RFDETRSmall if "small" in run else RFDETRNano
    model = Model(pretrain_weights=ckpt)
    classes = json.load(open(os.path.join(HERE, "..", "data", "detector", os.path.basename(run).split("-", 2)[2], "summary.json")))["classes"]

    samples = json.load(open(os.path.join(LE, "samples.json")))
    calib = json.load(open(os.path.join(LE, "bbox", "calib", "truth.json")))
    items = [(s["id"], s["file"]) for s in samples] + [(k, v["file"]) for k, v in calib.items()]
    preds, raw_lines, exif_rot = {}, [], 0
    for k in range(0, len(items), 16):
        batch = items[k:k + 16]; ims = []
        for _, f in batch:
            im = Image.open(os.path.join(LE, f)); exif_rot += im.getexif().get(274, 1) not in (0, 1)
            ims.append(ImageOps.exif_transpose(im).convert("RGB"))
        dets = model.predict(ims, threshold=0.05)
        dets = dets if isinstance(dets, list) else [dets]
        for (iid, _), im, d in zip(batch, ims, dets):
            W, H = im.size
            xyxy = d.xyxy / np.array([W, H, W, H]); sc = d.confidence; cl = d.class_id
            keep = [i for i in nms_agnostic(xyxy, sc) if sc[i] >= a.threshold]
            if not keep and len(sc):
                keep = [int(np.argmax(sc))]          # always name at least the most confident cloud
            boxes = [(tuple(xyxy[i]), classes[cl[i]]) for i in keep]
            preds[iid] = boxes
            clouds = [{"bbox_2d": [round(v * 1000) for v in b], "label": l} for b, l in boxes]
            raw_lines.append(json.dumps({"id": iid, "ok": True, "text": json.dumps({"clouds": clouds})}))
    name = f"rfdetr_{os.path.basename(run)}.jsonl"
    open(os.path.join(LE, "bbox", "raw", name), "w", encoding="utf8").write("\n".join(raw_lines) + "\n")

    hyd = {json.loads(l)["id"]: hydrogen_app(json.loads(l).get("text") or "{}")
           for l in open(os.path.join(LE, "raw", "google_gemini-4-hydrogen.jsonl"), encoding="utf8")}
    lines = [f"# RF-DETR ({os.path.basename(run)}) on the 430 held-out label-eval images", "",
             f"Checkpoint: {os.path.basename(ckpt)}; score threshold {a.threshold} (top box kept if none pass); "
             f"class-agnostic NMS at IoU 0.7. Images with EXIF rotation: {exif_rot}.", "",
             "Reference is the dataset label (noisy). Primary = genus covering the most area; any = any boxed genus.", "",
             "| | CCSN primary | CCSN any | GLOBE primary | GLOBE any | boxes/image |", "|---|---|---|---|---|---|"]
    for nm, P in (("RF-DETR", preds), ("Hydrogen (app prompt, its own teacher-style output)", hyd)):
        cells = []
        for src in ("ccsn", "globe"):
            ss = [s for s in samples if s["source"] == src]
            pa = [primary_any(P.get(s["id"], [])) for s in ss]
            cells += [f"{np.mean([p in s['accept'] for (p, _), s in zip(pa, ss)]):.0%}",
                      f"{np.mean([bool(an & set(s['accept'])) for (_, an), s in zip(pa, ss)]):.0%}"]
        bpi = np.mean([len(P.get(s["id"], [])) for s in samples])
        lines.append(f"| {nm} | " + " | ".join(cells) + f" | {bpi:.1f} |")
    lines += ["| DINOv3 ViT-B classifier (image-level, trained on dataset labels) | 61% | — | 70% | — | — |", ""]
    # Per class, RF-DETR vs Hydrogen primary.
    lines += ["| dataset class | n | RF-DETR primary | Hydrogen primary | RF-DETR ↔ Hydrogen same primary |", "|---|---|---|---|---|"]
    for src in ("ccsn", "globe"):
        for lab in sorted({s["label"] for s in samples if s["source"] == src}):
            ss = [s for s in samples if s["source"] == src and s["label"] == lab]
            r = [primary_any(preds.get(s["id"], []))[0] for s in ss]; h = [primary_any(hyd.get(s["id"], []))[0] for s in ss]
            lines.append(f"| {src} {lab} | {len(ss)} | {np.mean([x in s['accept'] for x, s in zip(r, ss)]):.0%} | "
                         f"{np.mean([x in s['accept'] for x, s in zip(h, ss)]):.0%} | {np.mean([x == y for x, y in zip(r, h)]):.0%} |")
    rp = [primary_any(preds.get(s["id"], []))[0] for s in samples]; hp = [primary_any(hyd.get(s["id"], []))[0] for s in samples]
    lines.append(f"\nRF-DETR and Hydrogen give the same primary genus on {np.mean([x == y for x, y in zip(rp, hp)]):.0%} of the 430 images.")
    out = os.path.join(run, "eval.md")
    open(out, "w", encoding="utf8").write("\n".join(lines))
    print("\n".join(lines)); print("raw:", name)
