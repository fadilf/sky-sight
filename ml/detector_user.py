"""Run a trained RF-DETR detector on your own app photos (exported read-only from the backup).

  .venv/Scripts/python detector_user.py runs/rfdetr-medium-coco [--threshold 0.3]

There is no ground truth for these photos, so it is scored the same way the DINOv3 classifier was
(train.py): agreement with Hydrogen's answer, the app's stored prediction and the 11-model majority
from scripts/compare-out/summary.json. Writes <run>/user-photos.md and contact sheets with the boxes.
"""
import argparse, collections, json, os, sys
import numpy as np
from PIL import Image, ImageDraw, ImageOps

from detector_eval import area_by_genus, nms_agnostic

sys.stdout.reconfigure(encoding="utf-8")
HERE = os.path.dirname(os.path.abspath(__file__))
US = os.path.join(HERE, "cache", "user-scenes")
genus_set = lambda s: {w.strip().split(" ")[0] for w in (s or "").split(",") if w.strip()}

if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("run")
    ap.add_argument("--threshold", type=float, default=0.3)
    a = ap.parse_args()
    run = os.path.join(HERE, a.run) if not os.path.isabs(a.run) else a.run
    from rfdetr import RFDETRMedium, RFDETRNano, RFDETRSmall
    ckpt = next(p for p in (os.path.join(run, "checkpoint_best_total.pth"), os.path.join(run, "checkpoint_best_ema.pth")) if os.path.exists(p))
    Model = RFDETRMedium if "medium" in run else RFDETRSmall if "small" in run else RFDETRNano
    model = Model(pretrain_weights=ckpt)
    classes = json.load(open(os.path.join(HERE, "..", "data", "detector", os.path.basename(run).split("-", 2)[2], "summary.json")))["classes"]

    scenes = json.load(open(os.path.join(US, "scenes.json")))
    photos = [(s["key"], os.path.join(US, "scenes", s["key"], f"{i}.jpg")) for s in scenes for i in range(s["photos"])]
    per_photo = []  # (scene, path, image, boxes)
    for k in range(0, len(photos), 16):
        batch = photos[k:k + 16]
        ims = [ImageOps.exif_transpose(Image.open(p)).convert("RGB") for _, p in batch]
        dets = model.predict(ims, threshold=0.05)
        dets = dets if isinstance(dets, list) else [dets]
        for (key, p), im, d in zip(batch, ims, dets):
            W, H = im.size
            xyxy = d.xyxy / np.array([W, H, W, H]); sc = d.confidence; cl = d.class_id
            keep = [i for i in nms_agnostic(xyxy, sc) if sc[i] >= a.threshold]
            fallback = not keep and len(sc) > 0
            if fallback:
                keep = [int(np.argmax(sc))]
            per_photo.append((key, p, im, [(tuple(xyxy[i]), classes[cl[i]], float(sc[i])) for i in keep], fallback))

    # Scene answer: genus covering the most area summed over the scene's photos; any = every boxed genus.
    scene_area, scene_any = collections.defaultdict(collections.Counter), collections.defaultdict(set)
    for key, _, _, boxes, _ in per_photo:
        for g, v in area_by_genus([(b, l) for b, l, _ in boxes]).items():
            scene_area[key][g] += v; scene_any[key].add(g)

    per = json.load(open(os.path.join(HERE, "..", "scripts", "compare-out", "summary.json"), encoding="utf8"))["perScene"]
    models = [k for k in per[0] if "/" in k]
    agree = collections.Counter(); n = 0; rows = []
    for row in per:
        k = row["scene"]
        if k not in scene_area:
            continue
        n += 1
        top = scene_area[k].most_common(1)[0][0] if scene_area[k] else None
        hyd = row.get("google/gemini-4-hydrogen", "")
        votes = collections.Counter(g for m in models for g in genus_set(row.get(m)))
        cons = votes.most_common(1)[0][0] if votes else None
        checks = {"Hydrogen (any cloud it listed)": top in genus_set(hyd),
                  "Hydrogen (its first-listed cloud)": bool(hyd) and top == hyd.split(",")[0].strip().split(" ")[0],
                  "your app's stored prediction": top in genus_set(row.get("stored")),
                  "11-model majority genus": top == cons,
                  "any boxed genus is in Hydrogen's answer": bool(scene_any[k] & genus_set(hyd))}
        for c, v in checks.items():
            agree[c] += v
        rows.append((k, top, sorted(scene_any[k]), hyd, row.get("stored")))

    dino = {"Hydrogen (any cloud it listed)": "52%", "Hydrogen (its first-listed cloud)": "44%",
            "your app's stored prediction": "52%", "11-model majority genus": "44%"}
    nb = [len(b) for *_, b, _ in per_photo]
    md = [f"# RF-DETR ({os.path.basename(run)}) on your app photos", "",
          f"{len(per_photo)} photos in {n} scenes; threshold {a.threshold}; {sum(f for *_, f in per_photo)} photos had no box above it "
          f"(most confident box kept). Boxes per photo: {np.mean(nb):.1f}. No ground truth: this is agreement only.", "",
          "| RF-DETR's primary genus matches… | RF-DETR | DINOv3 ViT-B classifier |", "|---|---|---|"]
    md += [f"| {c} | {v / n:.0%} | {dino.get(c, '—')} |" for c, v in agree.items()]
    md += ["", "| genus | scenes where RF-DETR's primary |", "|---|---|"]
    md += [f"| {g} | {c} |" for g, c in collections.Counter(r[1] for r in rows).most_common()]
    md += ["", "## Per scene", "", "| scene | RF-DETR primary | RF-DETR all | Hydrogen | stored |", "|---|---|---|---|---|"]
    md += [f"| {k} | {t} | {', '.join(al)} | {h} | {s} |" for k, t, al, h, s in rows]
    out = os.path.join(run, "user-photos.md")
    open(out, "w", encoding="utf8").write("\n".join(md) + "\n")
    print("\n".join(md[:14]))

    # Contact sheets: 24 photos each, boxes labelled.
    col = {}
    pal = [(230, 25, 75), (60, 180, 75), (255, 225, 25), (0, 130, 200), (245, 130, 48), (145, 30, 180), (70, 240, 240),
           (240, 50, 230), (210, 245, 60), (250, 190, 212), (0, 128, 128), (170, 110, 40), (128, 0, 0), (255, 255, 255)]
    for s in range(0, len(per_photo), 24):
        sheet = Image.new("RGB", (6 * 320, 4 * 260), (20, 20, 20)); dr = ImageDraw.Draw(sheet)
        for j, (key, _, im, boxes, _) in enumerate(per_photo[s:s + 24]):
            t = im.copy(); t.thumbnail((320, 240)); ox, oy = (j % 6) * 320, (j // 6) * 260
            sheet.paste(t, (ox, oy)); w, h = t.size
            for (x0, y0, x1, y1), l, c in boxes:
                cc = col.setdefault(l, pal[len(col) % len(pal)])
                dr.rectangle([ox + x0 * w, oy + y0 * h, ox + x1 * w, oy + y1 * h], outline=cc, width=2)
                dr.text((ox + x0 * w + 3, oy + y0 * h + 2), f"{l} {c:.2f}", fill=cc)
            dr.text((ox + 3, oy + 243), key, fill=(200, 200, 200))
        sheet.save(os.path.join(run, f"user-sheet-{s // 24 + 1}.jpg"), quality=85)
    print("wrote", out)
