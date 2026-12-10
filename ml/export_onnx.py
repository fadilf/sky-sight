"""Export the trained RF-DETR detector to ONNX (FP32 + static INT8 QDQ calibrated on validation images).

  .venv/Scripts/python export_onnx.py runs/rfdetr-medium-coco
"""
import os, sys
sys.stdout.reconfigure(encoding="utf-8")
from rfdetr import RFDETRMedium
HERE = os.path.dirname(os.path.abspath(__file__))
run = os.path.join(HERE, sys.argv[1])
model = RFDETRMedium(pretrain_weights=os.path.join(run, "checkpoint_best_total.pth"))
calib = os.path.join(HERE, "..", "data", "detector", "coco", "valid")
out = model.export(output_dir=os.path.join(run, "onnx"), format="onnx", quantization="int8", calibration_data=calib, max_images=100)
print("exported:", out)
