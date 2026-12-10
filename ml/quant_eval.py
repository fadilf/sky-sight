"""INT8 versions of both on-device models, and how much accuracy they lose.

  .venv/Scripts/python quant_eval.py

Models (ONNX, CPU):
  RF-DETR Medium  FP32 | static INT8 (rfdetr's own QDQ export, MatMuls only) | dynamic INT8 (weights only)
  Stage-2 ViT-S/224 backbone  FP32 | static INT8 (QDQ, MatMuls, calibrated on 300 training crops) | dynamic INT8
The small stage-2 MLP head stays in float (it is ~1 MB).

Checks:
  RF-DETR — vs FP32 (same primary genus / genus set), vs dataset labels on the 430 label-eval images,
            vs Hydrogen on your 156 scenes.
  Stage 2 — species accuracy, variety/feature AUC on the 972 held-out boxes (Hydrogen reference), and
            agreement with the FP32 pipeline.
Writes runs/quant-report.md.
"""
import collections, json, os, sys, time
import numpy as np
import onnxruntime as ort
import torch
from onnxruntime.quantization import CalibrationDataReader, QuantFormat, QuantType, quantize_dynamic, quantize_static
from PIL import Image, ImageOps

from detector_eval import primary_any
from onnx_bench import decode, preprocess as det_pre
from stage2_train import Head, auc, crop, load_clouds

sys.stdout.reconfigure(encoding="utf-8")
HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.normpath(os.path.join(HERE, "..", "data"))
DET_ONNX = os.path.join(HERE, "runs", "rfdetr-medium-coco", "onnx")
S2_ONNX = os.path.join(HERE, "runs", "stage2-onnx")
MEAN = np.array([0.485, 0.456, 0.406], np.float32); STD = np.array([0.229, 0.224, 0.225], np.float32)


def vit_pre(im, res=224):
    """Matches stage2_train.extract: bicubic squash-resize, ImageNet normalisation."""
    a = np.asarray(im.resize((res, res), Image.BICUBIC), np.float32) / 255
    return ((a - MEAN) / STD).transpose(2, 0, 1)[None].astype(np.float32)


def session(path, threads=None):
    so = ort.SessionOptions(); so.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
    if threads:
        so.intra_op_num_threads = threads; so.inter_op_num_threads = 1
    return ort.InferenceSession(path, so, providers=["CPUExecutionProvider"])


def speed(path, x, threads=4):
    s = session(path, threads); n = s.get_inputs()[0].name
    for _ in range(3):
        s.run(None, {n: x})
    ts = []
    for _ in range(12):
        t0 = time.perf_counter(); s.run(None, {n: x}); ts.append((time.perf_counter() - t0) * 1000)
    return float(np.median(ts))


class Reader(CalibrationDataReader):
    def __init__(self, xs):
        self.it = iter([{"input": x} for x in xs])
    def get_next(self):
        return next(self.it, None)


if __name__ == "__main__":
    md = ["# INT8 versions of the on-device models", ""]

    # ===================== stage 2 backbone quantization =====================
    clouds = load_clouds()
    picks_dir = os.path.join(DATA, "detector")
    cache = {}
    def img(f):
        if f not in cache:
            cache.clear(); cache[f] = ImageOps.exif_transpose(Image.open(os.path.join(picks_dir, f))).convert("RGB")
        return cache[f]
    rng = np.random.default_rng(0)
    tr = [c for c in clouds if c["split"] == "train"]
    calib = [vit_pre(crop(img(c["file"]), c["box"])) for c in sorted(rng.choice(tr, 300, replace=False), key=lambda c: c["file"])]
    fp32_s2 = os.path.join(S2_ONNX, "small-224.onnx")
    s2 = {"FP32": fp32_s2, "static INT8": os.path.join(S2_ONNX, "small-224_int8_static.onnx"),
          "dynamic INT8": os.path.join(S2_ONNX, "small-224_int8_dynamic.onnx")}
    if not os.path.exists(s2["static INT8"]):
        quantize_static(fp32_s2, s2["static INT8"], Reader(calib), quant_format=QuantFormat.QDQ, op_types_to_quantize=["MatMul", "Gemm"],
                        per_channel=True, activation_type=QuantType.QInt8, weight_type=QuantType.QInt8)
    if not os.path.exists(s2["dynamic INT8"]):
        quantize_dynamic(fp32_s2, s2["dynamic INT8"], op_types_to_quantize=["MatMul", "Gemm"], weight_type=QuantType.QInt8, per_channel=True)
    print("stage-2 quantized")

    # ===================== RF-DETR dynamic quantization =====================
    det = {"FP32": os.path.join(DET_ONNX, "rfdetr-medium.onnx"), "static INT8": os.path.join(DET_ONNX, "rfdetr-medium_int8.onnx"),
           "dynamic INT8": os.path.join(DET_ONNX, "rfdetr-medium_int8_dynamic.onnx")}
    if not os.path.exists(det["dynamic INT8"]):
        quantize_dynamic(det["FP32"], det["dynamic INT8"], op_types_to_quantize=["MatMul", "Gemm"], weight_type=QuantType.QInt8, per_channel=True)
    print("rf-detr quantized")

    # ===================== RF-DETR checks =====================
    classes = json.load(open(os.path.join(DATA, "detector", "coco", "summary.json")))["classes"]
    le = os.path.join(DATA, "label-eval"); samples = json.load(open(os.path.join(le, "samples.json")))
    us = os.path.join(HERE, "cache", "user-scenes"); scenes = json.load(open(os.path.join(us, "scenes.json")))
    items = [("le", s["id"], os.path.join(le, s["file"])) for s in samples]
    items += [("you", s["key"], os.path.join(us, "scenes", s["key"], f"{i}.jpg")) for s in scenes for i in range(s["photos"])]
    xs = [det_pre(ImageOps.exif_transpose(Image.open(p)).convert("RGB")) for _, _, p in items]
    per = json.load(open(os.path.join(HERE, "..", "scripts", "compare-out", "summary.json"), encoding="utf8"))["perScene"]
    hyd = {r["scene"]: {w.strip().split(" ")[0] for w in r.get("google/gemini-4-hydrogen", "").split(",") if w.strip()} for r in per}
    accept = {s["id"]: (s["source"], s["accept"]) for s in samples}
    preds = {}
    for name, path in det.items():
        s = session(path); n = s.get_inputs()[0].name
        preds[name] = [decode(*s.run(None, {n: x}), classes) for x in xs]
        print("rf-detr", name, "done")
    md += ["## RF-DETR Medium (detector)", "",
           "| version | file | ms/photo, 4 threads | same primary genus as FP32 (dataset / your photos) | same genus set as FP32 | CCSN primary fits label | GLOBE primary fits label | your scenes: primary in Hydrogen's answer |",
           "|---|---|---|---|---|---|---|---|"]
    for name, path in det.items():
        P = preds[name]; F = preds["FP32"]
        pa = [primary_any([(b, l) for b, l, _ in p]) for p in P]; fa = [primary_any([(b, l) for b, l, _ in p]) for p in F]
        same = lambda sub, k: np.mean([pa[i][k] == fa[i][k] for i, it in enumerate(items) if it[0] == sub])
        fit = lambda src: np.mean([pa[i][0] in accept[it[1]][1] for i, it in enumerate(items) if it[0] == "le" and accept[it[1]][0] == src])
        area = collections.defaultdict(collections.Counter)
        for i, it in enumerate(items):
            if it[0] == "you":
                for (b, l, _) in P[i]:
                    area[it[1]][l] += (b[2] - b[0]) * (b[3] - b[1])
        sc = [k for k in area if k in hyd]
        hy = np.mean([area[k].most_common(1)[0][0] in hyd[k] for k in sc])
        md.append(f"| {name} | {os.path.getsize(path) / 1e6:.0f} MB | {speed(path, xs[0]):.0f} | {same('le', 0):.1%} / {same('you', 0):.1%} | "
                  f"{same('le', 1):.1%} / {same('you', 1):.1%} | {fit('ccsn'):.1%} | {fit('globe'):.1%} | {hy:.1%} |")
    md.append("")

    # ===================== stage 2 checks =====================
    ck = torch.load(os.path.join(HERE, "runs", "stage2-small-224", "stage2.pt"), weights_only=False)
    GEN, SP, VA, FE = ck["GEN"], ck["SP"], ck["VA"], ck["FE"]
    head = Head(len(ck["mu"]), len(SP), len(VA), len(FE)); head.load_state_dict(ck["state"]); head.eval()
    tax = json.load(open(os.path.join(DATA, "taxonomy.json"), encoding="utf8")); G = {g["id"]: g for g in tax["genera"]}
    te = [c for c in clouds if c["split"] == "valid"]
    te_imgs = sorted({c["image"] for c in te}); files = {c["image"]: c["file"] for c in te}
    crops_x = [vit_pre(crop(img(c["file"]), c["box"])) for c in te]
    imgs_x = {k: vit_pre(img(files[k])) for k in te_imgs}
    flip = lambda x: x[:, :, :, ::-1].copy()
    ys = np.array([SP.index(f"{c['genus']} {c['species']}") if f"{c['genus']} {c['species']}" in SP else -1 for c in te])
    MS = np.array([[s.split(" ")[0] == c["genus"] for s in SP] for c in te])
    MV = np.array([[v in G.get(c["genus"], {}).get("valid_varieties", []) for v in VA] for c in te])
    MF = np.array([[f in G.get(c["genus"], {}).get("valid_features", []) for f in FE] for c in te])
    YV = np.array([[v in c["varieties"] for v in VA] for c in te]); YF = np.array([[f in c["features"] for f in FE] for c in te])
    out = {}
    for name, path in s2.items():
        s = session(path); feat = lambda x: (s.run(None, {"input": x})[0] + s.run(None, {"input": flip(x)})[0]) / 2
        xc = np.concatenate([feat(x) for x in crops_x]); fi = {k: feat(x) for k, x in imgs_x.items()}
        xi = np.concatenate([fi[c["image"]] for c in te])
        oh = np.zeros((len(te), len(GEN)), np.float32)
        for i, c in enumerate(te):
            if c["genus"] in GEN:
                oh[i, GEN.index(c["genus"])] = 5
        X = (np.concatenate([xc, xi, oh], 1) - ck["mu"]) / ck["sd"]
        with torch.no_grad():
            ls, lv, lf = head(torch.tensor(X, dtype=torch.float32))
        ps = ls.masked_fill(~torch.tensor(MS), -1e4).softmax(1).numpy()
        out[name] = (ps, torch.sigmoid(lv).numpy(), torch.sigmoid(lf).numpy())
        print("stage 2", name, "done")
    md += ["## Stage 2 (DINOv3 ViT-S at 224 px + MLP head)", "",
           f"{len(te)} held-out cloud boxes; reference is Hydrogen. Varieties/features: mean AUC over the {len(VA)} varieties and {len(FE)} features, where the atlas allows them.", "",
           "| version | backbone file | ms/pass, 4 threads | species accuracy | same species as FP32 | varieties AUC | features AUC | max change in a yes/no probability vs FP32 |",
           "|---|---|---|---|---|---|---|---|"]
    sel = ys >= 0
    for name, path in s2.items():
        ps, pv, pf = out[name]; f_ps, f_pv, f_pf = out["FP32"]
        va = np.nanmean([auc(YV[MV[:, j], j].astype(int), pv[MV[:, j], j]) for j in range(len(VA)) if MV[:, j].sum() >= 10])
        fe = np.nanmean([auc(YF[MF[:, j], j].astype(int), pf[MF[:, j], j]) for j in range(len(FE)) if MF[:, j].sum() >= 10])
        dmax = max(np.abs(pv - f_pv)[MV].max(), np.abs(pf - f_pf)[MF].max())
        md.append(f"| {name} | {os.path.getsize(path) / 1e6:.0f} MB | {speed(path, crops_x[0]):.0f} | {np.mean(ps[sel].argmax(1) == ys[sel]):.1%} | "
                  f"{np.mean(ps[sel].argmax(1) == f_ps[sel].argmax(1)):.1%} | {va:.3f} | {fe:.3f} | {dmax:.3f} |")
    md += ["", "A typical photo of yours needs ~4.3 stage-2 passes (the whole photo + ~3.3 boxes).", ""]
    open(os.path.join(HERE, "runs", "quant-report.md"), "w", encoding="utf8").write("\n".join(md) + "\n")
    print("\n".join(md))
