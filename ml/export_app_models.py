"""Package the on-device models for the app: ml/runs/app-models/v1/.

  .venv/Scripts/python export_app_models.py [--base-url URL]

Files (flat, uploaded as GitHub Release assets):
  detector.onnx   RF-DETR Medium, dynamic INT8 (input 1×3×576×576, outputs dets 1×300×4 cxcywh 0–1, labels 1×300×15 logits)
  backbone.onnx   DINOv3 ViT-S/16 at 224, FP32; the graph averages the image and its mirror (input 1×3×224×224 → feat 1×768)
  head.onnx       stage-2 MLP with normalisation inside (crop_feat N×768, photo_feat N×768, genus N×15 one-hot →
                  species N×16, varieties N×6, features N×6 logits)
  fixture-*.jpg + fixtures.json   public GLOBE photos with the reference outputs, for the phone's parity self-test
  manifest.json   everything the app needs: files (url, bytes, md5), classes, preprocessing, thresholds, calibration

Calibration (held-out detector validation images, reference = Hydrogen's boxes):
  genus: P(Hydrogen boxed the same genus overlapping this box), isotonic.
  species: shown when its probability ≥ species_threshold. Varieties/features: per-label thresholds for ≥ 80% precision.
Also simulates the app's 0.7 confidence floor on your own photos and writes report.md.
"""
import argparse, collections, hashlib, json, os, shutil, sys
import numpy as np
import onnxruntime as ort
import timm
import torch
import torch.nn as nn
from PIL import Image, ImageOps

from detector_eval import nms_agnostic
from onnx_bench import preprocess as det_pre
from quant_eval import vit_pre
from stage2_train import Head, crop

sys.stdout.reconfigure(encoding="utf-8")
HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.normpath(os.path.join(HERE, "..", "data"))
OUT = os.path.join(HERE, "runs", "app-models", "v1")
FLOOR, SPECIAL_FLOOR, MIN_PREC = 0.7, 0.85, 0.8
SPECIALS = {"flammagenitus", "homogenitus", "homomutatus", "nacreous", "noctilucent"}


def iou(a, b):
    ix = max(0, min(a[2], b[2]) - max(a[0], b[0])); iy = max(0, min(a[3], b[3]) - max(a[1], b[1]))
    u = (a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - ix * iy
    return ix * iy / u if u > 0 else 0


def decode_full(dets, logits, thr):
    """Like onnx_bench.decode, but keeps each box's query so the full class-probability vector comes along."""
    p = 1 / (1 + np.exp(-logits[0]))
    q, c = np.unravel_index(np.argsort(-p.ravel())[:300], p.shape)
    sc = p[q, c]
    cx, cy, w, h = dets[0, q].T
    xyxy = np.stack([cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2], 1).clip(0, 1)
    keep = [i for i in nms_agnostic(xyxy, sc) if sc[i] >= thr] or [0]
    return [{"box": xyxy[i].tolist(), "cls": int(c[i]), "score": float(sc[i]), "probs": p[q[i]].tolist()} for i in keep]


def isotonic(x, y, grid):
    """Pool-adjacent-violators on (score, 0/1), evaluated on a grid (step interpolation)."""
    o = np.argsort(x); x, y = np.asarray(x)[o], np.asarray(y, float)[o]
    blocks = [[v, 1.0, xv] for v, xv in zip(y, x)]
    merged = []
    for b in blocks:
        merged.append(b)
        while len(merged) > 1 and merged[-2][0] / merged[-2][1] > merged[-1][0] / merged[-1][1]:
            v, n, xv = merged.pop(); merged[-1][0] += v; merged[-1][1] += n; merged[-1][2] = xv
    ends = np.array([m[2] for m in merged]); vals = np.array([m[0] / m[1] for m in merged])
    return [float(vals[min(np.searchsorted(ends, g), len(vals) - 1)]) for g in grid]


def md5(path):
    h = hashlib.md5()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--base-url", default="https://github.com/fadilf/sky-sight/releases/download/models-v1/")
    a = ap.parse_args()
    os.makedirs(OUT, exist_ok=True)
    rep = ["# App model package v1", ""]

    # ---------- detector ----------
    shutil.copy(os.path.join(HERE, "runs", "rfdetr-medium-coco", "onnx", "rfdetr-medium_int8_dynamic.onnx"), os.path.join(OUT, "detector.onnx"))
    DCLS = json.load(open(os.path.join(DATA, "detector", "coco", "summary.json")))["classes"]

    # ---------- backbone (flip-averaged) ----------
    bb = timm.create_model("vit_small_patch16_dinov3.lvd1689m", pretrained=True, num_classes=0, img_size=224).eval()
    npt = getattr(bb, "num_prefix_tokens", 1)

    class Backbone(nn.Module):
        def __init__(self):
            super().__init__(); self.m = bb
        def forward(self, x):
            t = self.m.forward_features(torch.cat([x, torch.flip(x, dims=[3])], 0))
            f = torch.cat([t[:, 0], t[:, npt:].mean(1)], 1)
            return ((f[0] + f[1]) / 2)[None]
    torch.onnx.export(Backbone(), torch.randn(1, 3, 224, 224), os.path.join(OUT, "backbone.onnx"), opset_version=17,
                      input_names=["input"], output_names=["feat"], dynamo=False)

    # ---------- head (normalisation inside) ----------
    ck = torch.load(os.path.join(HERE, "runs", "stage2-small-224", "stage2.pt"), weights_only=False)
    GEN, SP, VA, FE = ck["GEN"], ck["SP"], ck["VA"], ck["FE"]
    head = Head(len(ck["mu"]), len(SP), len(VA), len(FE)); head.load_state_dict(ck["state"]); head.eval()
    mu, sd = torch.tensor(ck["mu"], dtype=torch.float32), torch.tensor(ck["sd"], dtype=torch.float32)

    class HeadW(nn.Module):
        def __init__(self):
            super().__init__(); self.h = head
            self.register_buffer("mu", mu); self.register_buffer("sd", sd)
        def forward(self, crop_feat, photo_feat, genus):
            x = (torch.cat([crop_feat, photo_feat, genus * 5], 1) - self.mu) / self.sd
            return self.h(x)
    torch.onnx.export(HeadW(), (torch.randn(2, 768), torch.randn(2, 768), torch.zeros(2, len(GEN))), os.path.join(OUT, "head.onnx"),
                      opset_version=17, input_names=["crop_feat", "photo_feat", "genus"], output_names=["species", "varieties", "features"],
                      dynamic_axes={k: {0: "n"} for k in ("crop_feat", "photo_feat", "genus", "species", "varieties", "features")}, dynamo=False)
    print("exported")

    so = ort.SessionOptions(); so.intra_op_num_threads = 8
    S_det = ort.InferenceSession(os.path.join(OUT, "detector.onnx"), so, providers=["CPUExecutionProvider"])
    S_bb = ort.InferenceSession(os.path.join(OUT, "backbone.onnx"), so, providers=["CPUExecutionProvider"])
    S_hd = ort.InferenceSession(os.path.join(OUT, "head.onnx"), so, providers=["CPUExecutionProvider"])
    feat = lambda im: S_bb.run(None, {"input": vit_pre(im)})[0]

    # Check: backbone.onnx == the benchmarked FP32 backbone run on image + mirror.
    S_ref = ort.InferenceSession(os.path.join(HERE, "runs", "stage2-onnx", "small-224.onnx"), so, providers=["CPUExecutionProvider"])
    x = vit_pre(Image.new("RGB", (300, 200), (90, 140, 200)).rotate(0))
    x = np.random.default_rng(0).normal(size=x.shape).astype(np.float32)
    ref = (S_ref.run(None, {"input": x})[0] + S_ref.run(None, {"input": x[:, :, :, ::-1].copy()})[0]) / 2
    rep.append(f"backbone.onnx vs reference (image + mirror): max |Δ| = {np.abs(S_bb.run(None, {'input': x})[0] - ref).max():.1e}")

    def run_photo(im):
        """The full on-device pipeline, exactly as the phone should run it (reference preprocessing)."""
        d, l = S_det.run(None, {"input": det_pre(im)})
        boxes = decode_full(d, l, 0.3)
        pf = feat(im)
        cf = np.concatenate([feat(crop(im, tuple(b["box"]))) for b in boxes])
        g = np.zeros((len(boxes), len(GEN)), np.float32)
        for i, b in enumerate(boxes):
            if DCLS[b["cls"]] in GEN:
                g[i, GEN.index(DCLS[b["cls"]])] = 1
        s, v, f = S_hd.run(None, {"crop_feat": cf, "photo_feat": np.repeat(pf, len(boxes), 0), "genus": g})
        for i, b in enumerate(boxes):
            b.update(genus=DCLS[b["cls"]], species_logits=s[i].tolist(), variety_logits=v[i].tolist(), feature_logits=f[i].tolist())
        return boxes, pf

    # ---------- calibration: detector score → P(same genus as a Hydrogen box) ----------
    coco = json.load(open(os.path.join(DATA, "detector", "coco", "valid", "_annotations.coco.json")))
    cat = {c["id"]: c["name"] for c in coco["categories"]}
    ims = {i["id"]: i for i in coco["images"]}
    gt = collections.defaultdict(list)
    for an in coco["annotations"]:
        im = ims[an["image_id"]]; x0, y0, w, h = an["bbox"]
        gt[an["image_id"]].append(((x0 / im["width"], y0 / im["height"], (x0 + w) / im["width"], (y0 + h) / im["height"]), cat[an["category_id"]]))
    sc_all, ok_all = [], []
    for k, (iid, im) in enumerate(ims.items()):
        pil = ImageOps.exif_transpose(Image.open(os.path.join(DATA, "detector", "coco", "valid", im["file_name"]))).convert("RGB")
        d, l = S_det.run(None, {"input": det_pre(pil)})
        for b in decode_full(d, l, 0.05):
            sc_all.append(b["score"])
            # Dex question: is this genus in the photo? (Hydrogen boxed it somewhere, overlapping this box at all.)
            ok_all.append(any(iou(b["box"], gb) > 0 and gl == DCLS[b["cls"]] for gb, gl in gt[iid]))
    grid = [round(v, 2) for v in np.arange(0, 1.0001, 0.05)]
    cal = isotonic(sc_all, ok_all, grid)
    rep += ["", f"## Genus calibration ({len(sc_all)} boxes on {len(ims)} held-out images)", "",
            "| detector score ≥ | P(same genus as Hydrogen) |", "|---|---|"] + [f"| {g:.2f} | {c:.2f} |" for g, c in zip(grid, cal) if g >= 0.2]
    calib = lambda s: float(np.interp(s, grid, cal))
    print("calibrated")

    # ---------- stage-2 thresholds (held-out boxes, cached features) ----------
    from stage2_train import load_clouds
    clouds = load_clouds()
    XC = np.load(os.path.join(HERE, "cache", "stage2", f"crops-{len(clouds)}-small-224.npy"))
    XI = np.load(os.path.join(HERE, "cache", "stage2", "images-small-224.npy"))
    imgs = sorted({c["image"] for c in clouds}); iidx = {k: i for i, k in enumerate(imgs)}
    te = [i for i, c in enumerate(clouds) if c["split"] == "valid"]
    g1 = np.zeros((len(te), len(GEN)), np.float32)
    for r, i in enumerate(te):
        if clouds[i]["genus"] in GEN:
            g1[r, GEN.index(clouds[i]["genus"])] = 1
    s, v, f = S_hd.run(None, {"crop_feat": XC[te], "photo_feat": XI[[iidx[clouds[i]["image"]] for i in te]], "genus": g1})
    tax = json.load(open(os.path.join(DATA, "taxonomy.json"), encoding="utf8")); G = {g["id"]: g for g in tax["genera"]}
    sp_mask = np.array([[x.split(" ")[0] == clouds[i]["genus"] for x in SP] for i in te])
    ps = np.where(sp_mask, s, -1e9); ps = np.exp(ps - ps.max(1, keepdims=True)); ps /= ps.sum(1, keepdims=True)
    ys = np.array([SP.index(f"{clouds[i]['genus']} {clouds[i]['species']}") if f"{clouds[i]['genus']} {clouds[i]['species']}" in SP else -1 for i in te])
    has = sp_mask.any(1) & (ys >= 0)
    rep += ["", "## Species threshold (held-out boxes whose genus has trained species)", "", "| threshold | species shown | correct when shown |", "|---|---|---|"]
    sp_thr = 0.5
    for t in (0.4, 0.5, 0.6, 0.7):
        shown = has & (ps.max(1) >= t)
        rep.append(f"| {t} | {shown.sum() / has.sum():.0%} | {np.mean(ps[shown].argmax(1) == ys[shown]):.0%} |")
    thr = {}
    for name, names, P, field, key in (("varieties", VA, 1 / (1 + np.exp(-v)), "varieties", "valid_varieties"),
                                       ("features", FE, 1 / (1 + np.exp(-f)), "features", "valid_features")):
        thr[name] = {}
        rep += ["", f"## {name} thresholds (precision ≥ {MIN_PREC:.0%})", "", "| label | threshold | precision | recall | held-out yes |", "|---|---|---|---|---|"]
        for j, n in enumerate(names):
            allowed = np.array([n in G.get(clouds[i]["genus"], {}).get(key, []) for i in te])
            y = np.array([n in clouds[i][field] for i in te])[allowed]; p = P[allowed, j]
            best = None
            for t in np.arange(0.3, 0.96, 0.05):
                sel = p >= t
                if sel.sum() >= 3 and y[sel].mean() >= MIN_PREC:
                    best = (round(float(t), 2), y[sel].mean(), y[sel].sum() / max(y.sum(), 1)); break
            thr[name][n] = best[0] if best else None
            rep.append(f"| {n} | {best[0] if best else 'off'} | {f'{best[1]:.0%}' if best else '—'} | {f'{best[2]:.0%}' if best else '—'} | {int(y.sum())} |")

    # ---------- simulate the app's confidence floor on your photos ----------
    us = os.path.join(HERE, "cache", "user-scenes"); scenes = json.load(open(os.path.join(us, "scenes.json")))
    shown_scenes = 0; nclusters = []; specials_shown = collections.Counter()
    for sc in scenes:
        best = collections.defaultdict(float)
        for i in range(sc["photos"]):
            pil = ImageOps.exif_transpose(Image.open(os.path.join(us, "scenes", sc["key"], f"{i}.jpg"))).convert("RGB")
            d, l = S_det.run(None, {"input": det_pre(pil)})
            for b in decode_full(d, l, 0.3):
                gname = DCLS[b["cls"]]; c = calib(b["score"])
                if gname in SPECIALS and b["score"] < SPECIAL_FLOOR:
                    continue
                best[gname] = max(best[gname], c)
        kept = [g for g, c in best.items() if c >= FLOOR]
        shown_scenes += bool(kept); nclusters.append(len(kept)); specials_shown.update(g for g in kept if g in SPECIALS)
    rep += ["", "## Your photos with the app's rules", "",
            f"Confidence = calibrated genus probability; floor {FLOOR}; special clouds also need a raw score ≥ {SPECIAL_FLOOR}.", "",
            f"- Scenes with at least one cloud shown: {shown_scenes}/{len(scenes)} ({shown_scenes / len(scenes):.0%})",
            f"- Genera shown per scene: {np.mean(nclusters):.2f}",
            f"- Special clouds shown: {dict(specials_shown) or 'none'}"]
    print("simulated")

    # ---------- parity fixtures (public GLOBE photos) ----------
    samples = [s for s in json.load(open(os.path.join(DATA, "label-eval", "samples.json"))) if s["source"] == "globe"]
    fixtures = []
    for k, s in enumerate(samples[::len(samples) // 5][:5]):
        name = f"fixture-{k + 1}.jpg"
        shutil.copy(os.path.join(DATA, "label-eval", s["file"]), os.path.join(OUT, name))
        pil = ImageOps.exif_transpose(Image.open(os.path.join(OUT, name))).convert("RGB")
        boxes, pf = run_photo(pil)
        fixtures.append({"file": name, "boxes": boxes, "photo_feat_head": pf[0, :8].tolist()})
    json.dump(fixtures, open(os.path.join(OUT, "fixtures.json"), "w"), indent=1)

    # ---------- manifest ----------
    files = []
    for n in ["detector.onnx", "backbone.onnx", "head.onnx"]:
        p = os.path.join(OUT, n)
        files.append({"name": n, "url": a.base_url + n, "bytes": os.path.getsize(p), "md5": md5(p)})
    fx = []
    for n in [f["file"] for f in fixtures] + ["fixtures.json"]:
        p = os.path.join(OUT, n)
        fx.append({"name": n, "url": a.base_url + n, "bytes": os.path.getsize(p), "md5": md5(p)})
    manifest = {
        "version": "v1", "modelVersion": "on-device-v1", "files": files, "fixtures": fx,
        "detector": {"file": "detector.onnx", "input": 576, "mean": [0.485, 0.456, 0.406], "std": [0.229, 0.224, 0.225],
                     "resize": "bilinear, no antialiasing (torch align_corners=False)", "classes": DCLS,
                     "score_threshold": 0.3, "nms_iou": 0.7, "top_k": 300},
        "backbone": {"file": "backbone.onnx", "input": 224, "mean": [0.485, 0.456, 0.406], "std": [0.229, 0.224, 0.225],
                     "resize": "bicubic with antialiasing (PIL), aspect ratio squashed", "crop_padding": 0.1, "feature_dim": 768},
        "head": {"file": "head.onnx", "genera": GEN, "species": SP, "varieties": VA, "features": FE},
        "thresholds": {"confidence_floor": FLOOR, "special_raw_score": SPECIAL_FLOOR, "specials": sorted(SPECIALS),
                       "species": sp_thr, "varieties": thr["varieties"], "features": thr["features"]},
        "calibration": {"scores": grid, "genus_probability": cal},
    }
    json.dump(manifest, open(os.path.join(OUT, "manifest.json"), "w"), indent=1)
    total = sum(f["bytes"] for f in files)
    rep += ["", f"Total download: {total / 1e6:.0f} MB ({', '.join(f'{f['name']} {f['bytes'] / 1e6:.0f} MB' for f in files)})."]
    open(os.path.join(OUT, "..", "report-v1.md"), "w", encoding="utf8").write("\n".join(rep) + "\n")
    print("\n".join(rep))
