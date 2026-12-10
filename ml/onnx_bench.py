"""Check the exported ONNX detector against PyTorch and time it on the CPU.

  .venv/Scripts/python onnx_bench.py runs/rfdetr-medium-coco

Fidelity: on the 430 held-out label-eval images and your 243 app photos, each ONNX model (FP32 and
INT8) is decoded the same way as detector_eval.py (threshold 0.3, class-agnostic NMS, top box kept)
and compared with PyTorch's predict(): same primary genus, same genus set, and IoU of the top box.
Speed: ONNX Runtime CPU latency per photo with 1, 2, 4 threads and all cores (a phone's big cores
are roughly 1–4 desktop threads' worth, and slower per core).
Writes <run>/onnx/bench.md.
"""
import collections, json, os, platform, sys, time
import numpy as np
import onnxruntime as ort
import torch
import torch.nn.functional as F
from PIL import Image, ImageOps

from detector_eval import nms_agnostic, primary_any

sys.stdout.reconfigure(encoding="utf-8")
HERE = os.path.dirname(os.path.abspath(__file__))
RES = 576
MEAN, STD = np.array([0.485, 0.456, 0.406], np.float32), np.array([0.229, 0.224, 0.225], np.float32)


def preprocess(im):
    """RGB PIL → 1×3×576×576, bilinear resize without antialiasing (as RF-DETR's own predict does)."""
    t = torch.from_numpy(np.asarray(im, np.float32) / 255).permute(2, 0, 1)[None]
    t = F.interpolate(t, size=(RES, RES), mode="bilinear", align_corners=False, antialias=False)[0].permute(1, 2, 0).numpy()
    return ((t - MEAN) / STD).transpose(2, 0, 1)[None].astype(np.float32)


def decode(dets, logits, classes, thr=0.3):
    """Top-300 (query, class) pairs by sigmoid score, cxcywh → xyxy, then the detector_eval rules."""
    p = 1 / (1 + np.exp(-logits[0]))
    flat = np.argsort(-p.ravel())[:300]
    q, c = np.unravel_index(flat, p.shape)
    sc = p[q, c]
    cx, cy, w, h = dets[0, q].T
    xyxy = np.stack([cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2], 1).clip(0, 1)
    keep = [i for i in nms_agnostic(xyxy, sc) if sc[i] >= thr]
    if not keep:
        keep = [0]
    return [(tuple(xyxy[i]), classes[c[i]], float(sc[i])) for i in keep]


def iou(a, b):
    ix = max(0, min(a[2], b[2]) - max(a[0], b[0])); iy = max(0, min(a[3], b[3]) - max(a[1], b[1]))
    u = (a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - ix * iy
    return ix * iy / u if u > 0 else 0


if __name__ == "__main__":
    run = os.path.join(HERE, sys.argv[1])
    onnx_dir = os.path.join(run, "onnx")
    classes = json.load(open(os.path.join(HERE, "..", "data", "detector", os.path.basename(run).split("-", 2)[2], "summary.json")))["classes"]
    models = {"FP32": os.path.join(onnx_dir, "rfdetr-medium.onnx"), "INT8": os.path.join(onnx_dir, "rfdetr-medium_int8.onnx")}

    le = os.path.join(HERE, "..", "data", "label-eval")
    us = os.path.join(HERE, "cache", "user-scenes")
    paths = [("label-eval", os.path.join(le, s["file"])) for s in json.load(open(os.path.join(le, "samples.json")))]
    paths += [("your photos", os.path.join(us, "scenes", s["key"], f"{i}.jpg"))
              for s in json.load(open(os.path.join(us, "scenes.json"))) for i in range(s["photos"])]

    # PyTorch reference (GPU), decoded with the same rules.
    from rfdetr import RFDETRMedium
    tm = RFDETRMedium(pretrain_weights=os.path.join(run, "checkpoint_best_total.pth"))
    ims = [ImageOps.exif_transpose(Image.open(p)).convert("RGB") for _, p in paths]
    ref = []
    for k in range(0, len(ims), 16):
        for im, d in zip(ims[k:k + 16], tm.predict(ims[k:k + 16], threshold=0.0)):
            W, H = im.size
            xyxy = d.xyxy / np.array([W, H, W, H]); sc = d.confidence
            keep = [i for i in nms_agnostic(xyxy, sc) if sc[i] >= 0.3] or [int(np.argmax(sc))]
            ref.append([(tuple(xyxy[i]), classes[d.class_id[i]], float(sc[i])) for i in keep])
    del tm; torch.cuda.empty_cache()

    xs = [preprocess(im) for im in ims]
    md = [f"# ONNX export of {os.path.basename(run)}", "",
          f"CPU: {platform.processor()} ({os.cpu_count()} logical cores); ONNX Runtime {ort.__version__}, CPU provider. "
          f"Input 1×3×{RES}×{RES}. Photos: {sum(s == 'label-eval' for s, _ in paths)} held-out label-eval images + "
          f"{sum(s == 'your photos' for s, _ in paths)} of your app photos.", "",
          "## Size", "", "| model | file size |", "|---|---|",
          f"| PyTorch checkpoint (FP32 + training state) | {os.path.getsize(os.path.join(run, 'checkpoint_best_total.pth')) / 1e6:.0f} MB |"]
    md += [f"| ONNX {k} | {os.path.getsize(v) / 1e6:.0f} MB |" for k, v in models.items()]
    md += ["", "## Same answers as PyTorch?", "",
           "| model | photos | same primary genus | same set of genera | top box IoU ≥ 0.9 | mean top-box IoU | mean |Δ top score| |",
           "|---|---|---|---|---|---|---|"]
    speed = ["", "## CPU speed (model only, preprocessing excluded)", "",
             "| model | threads | median ms / photo | p90 ms |", "|---|---|---|---|"]
    for name, path in models.items():
        so = ort.SessionOptions(); so.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
        sess = ort.InferenceSession(path, so, providers=["CPUExecutionProvider"])
        inp = sess.get_inputs()[0].name
        outs = [decode(*sess.run(None, {inp: x}), classes) for x in xs]
        for subset in ("label-eval", "your photos"):
            idx = [i for i, (s, _) in enumerate(paths) if s == subset]
            pa_o = [primary_any([(b, l) for b, l, _ in outs[i]]) for i in idx]
            pa_r = [primary_any([(b, l) for b, l, _ in ref[i]]) for i in idx]
            tops = [(max(outs[i], key=lambda t: t[2]), max(ref[i], key=lambda t: t[2])) for i in idx]
            ious = [iou(a[0], b[0]) for a, b in tops]
            md.append(f"| {name} | {subset} | {np.mean([a[0] == b[0] for a, b in zip(pa_o, pa_r)]):.1%} | "
                      f"{np.mean([a[1] == b[1] for a, b in zip(pa_o, pa_r)]):.1%} | {np.mean([v >= 0.9 for v in ious]):.1%} | "
                      f"{np.mean(ious):.3f} | {np.mean([abs(a[2] - b[2]) for a, b in tops]):.3f} |")
        print(name, "fidelity done")
        for threads in (1, 2, 4, os.cpu_count()):
            so = ort.SessionOptions(); so.intra_op_num_threads = threads; so.inter_op_num_threads = 1
            so.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
            s2 = ort.InferenceSession(path, so, providers=["CPUExecutionProvider"])
            for x in xs[:3]:
                s2.run(None, {inp: x})  # warm-up
            ts = []
            for x in xs[::len(xs) // 25][:25]:
                t0 = time.perf_counter(); s2.run(None, {inp: x}); ts.append((time.perf_counter() - t0) * 1000)
            speed.append(f"| {name} | {threads} | {np.median(ts):.0f} | {np.percentile(ts, 90):.0f} |")
            print(name, threads, f"{np.median(ts):.0f} ms")
    t0 = time.perf_counter(); [preprocess(im) for im in ims[:25]]
    speed.append(f"\nPreprocessing (decode already done; resize + normalize in NumPy/PyTorch): {(time.perf_counter() - t0) * 40:.0f} ms / photo.")
    md += speed
    open(os.path.join(onnx_dir, "bench.md"), "w", encoding="utf8").write("\n".join(md) + "\n")
    print("\n".join(md))
