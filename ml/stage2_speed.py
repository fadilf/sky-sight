"""Export each stage-2 backbone to ONNX and time it on the CPU (ONNX Runtime, like onnx_bench.py).

  .venv/Scripts/python stage2_speed.py
Writes runs/stage2-speed.md. One forward pass = one image (the head and flip are negligible / optional).
"""
import os, sys, time
import numpy as np, onnxruntime as ort, timm, torch
sys.stdout.reconfigure(encoding="utf-8")
HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "runs", "stage2-onnx"); os.makedirs(OUT, exist_ok=True)
rows = []
for bb, res in (("vit_base_patch16_dinov3.lvd1689m", 448), ("vit_small_patch16_dinov3.lvd1689m", 448), ("vit_small_patch16_dinov3.lvd1689m", 224)):
    m = timm.create_model(bb, pretrained=True, num_classes=0, img_size=res).eval()
    npt = getattr(m, "num_prefix_tokens", 1)
    class F(torch.nn.Module):
        def __init__(s): super().__init__(); s.m = m
        def forward(s, x):
            t = s.m.forward_features(x); return torch.cat([t[:, 0], t[:, npt:].mean(1)], 1)
    f = os.path.join(OUT, f"{bb.split('_')[1]}-{res}.onnx")
    x = torch.randn(1, 3, res, res)
    torch.onnx.export(F(), x, f, opset_version=17, input_names=["input"], output_names=["feat"], dynamo=False)
    ref = F()(x).detach().numpy()
    params = sum(p.numel() for p in m.parameters()) / 1e6
    for th in (1, 4):
        so = ort.SessionOptions(); so.intra_op_num_threads = th; so.inter_op_num_threads = 1
        s = ort.InferenceSession(f, so, providers=["CPUExecutionProvider"])
        xn = x.numpy()
        out = s.run(None, {"input": xn})[0]
        for _ in range(3): s.run(None, {"input": xn})
        ts = []
        for _ in range(15):
            t0 = time.perf_counter(); s.run(None, {"input": xn}); ts.append((time.perf_counter() - t0) * 1000)
        rows.append((bb.split("_")[1], res, params, os.path.getsize(f) / 1e6, th, np.median(ts), float(np.abs(out - ref).max())))
        print(rows[-1])
md = ["# Stage-2 backbone cost on CPU (ONNX Runtime, FP32, one image)", "",
      "| backbone | input | params | ONNX size | threads | median ms | max |ONNX−PyTorch| |", "|---|---|---|---|---|---|---|"]
md += [f"| ViT-{b[0].upper()} | {r} | {p:.0f}M | {s:.0f} MB | {t} | {ms:.0f} | {d:.1e} |" for b, r, p, s, t, ms, d in rows]
md += ["", "For comparison, RF-DETR Medium (576 px) FP32: 812 ms on 1 thread, 257 ms on 4 (runs/rfdetr-medium-coco/onnx/bench.md)."]
open(os.path.join(HERE, "runs", "stage2-speed.md"), "w", encoding="utf8").write("\n".join(md) + "\n")
print("\n".join(md))
