"""Train RF-DETR on the Hydrogen pseudo-label COCO dataset.

  .venv/Scripts/python detector_train.py [--data coco] [--model medium] [--epochs 40]
"""
import argparse, os, sys
import torch

sys.stdout.reconfigure(encoding="utf-8"); sys.stderr.reconfigure(encoding="utf-8")  # progress bars on Windows

HERE = os.path.dirname(os.path.abspath(__file__))

if __name__ == "__main__":  # required on Windows: dataloader workers re-import this module
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", default="coco")
    ap.add_argument("--model", default="medium", choices=["nano", "small", "medium"])
    ap.add_argument("--epochs", type=int, default=40)
    ap.add_argument("--batch", type=int, default=4)
    a = ap.parse_args()
    from rfdetr import RFDETRMedium, RFDETRNano, RFDETRSmall
    Model = {"nano": RFDETRNano, "small": RFDETRSmall, "medium": RFDETRMedium}[a.model]
    out = os.path.join(HERE, "runs", f"rfdetr-{a.model}-{a.data}")
    torch.set_float32_matmul_precision("high")
    Model().train(
        dataset_dir=os.path.join(HERE, "..", "data", "detector", a.data),
        output_dir=out,
        epochs=a.epochs,
        batch_size=a.batch,
        grad_accum_steps=max(1, 16 // a.batch),
        num_workers=4,
        early_stopping=True,
        early_stopping_patience=10,
        tensorboard=False,
        device="cuda",
    )
    print("done:", out)
