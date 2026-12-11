"""Stage 2: given a cloud box and its genus, predict species, varieties and supplementary features.

  .venv/Scripts/python stage2_train.py

Labels: Hydrogen's flex + lite relabel of the 3,000 detector images
(data/label-eval/prompt-cost/relabel/flex-lite.jsonl), first guess per cloud, all WMO-valid.
Input per cloud: frozen DINOv3 ViT-B features of the box crop (10% padding) + of the whole photo + the genus.
Heads (one small MLP): species (softmax, masked to the genus's species), varieties and features
(sigmoid each, masked to what the atlas allows for the genus). Held out: the detector's valid split
(526 images, group-aware). Baselines use the genus alone (most common species / genus prevalence),
so any gain over them is what the picture adds.

Then end to end on your app photos: RF-DETR boxes + genus → stage 2 species, vs Hydrogen's answer.
Writes runs/stage2/report.md and runs/stage2/stage2.pt.
"""
import collections, json, os, sys, time
import numpy as np
import torch
import torch.nn as nn
from PIL import Image, ImageOps

sys.stdout.reconfigure(encoding="utf-8")
HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.normpath(os.path.join(HERE, "..", "data"))
DET = os.path.join(DATA, "detector")
CACHE = os.path.join(HERE, "cache", "stage2")
# Optional args: backbone resolution, e.g. `stage2_train.py vit_small_patch16_dinov3.lvd1689m 224`.
BACKBONE = sys.argv[1] if len(sys.argv) > 1 else "vit_base_patch16_dinov3.lvd1689m"
RES = int(sys.argv[2]) if len(sys.argv) > 2 else 448
TAG = f"{BACKBONE.split('_')[1]}-{RES}"
if "dinov3" not in BACKBONE:  # keep other families' caches/runs apart from the DINOv3 ones of the same size
    TAG = f"{BACKBONE.split('.')[0].replace('vit_', '').replace('_patch14', '').replace('_patch16', '')}-{RES}"
OUT = os.path.join(HERE, "runs", "stage2" if TAG == "base-448" else f"stage2-{TAG}")
MIN_SPECIES, MIN_FLAG = 25, 40
dev = "cuda"


def crop(im, box, pad=0.1):
    """box = (x0, y0, x1, y1) in 0–1."""
    W, H = im.size
    x0, y0, x1, y1 = box
    pw, ph = (x1 - x0) * pad, (y1 - y0) * pad
    c = (max(0, (x0 - pw) * W), max(0, (y0 - ph) * H), min(W, (x1 + pw) * W), min(H, (y1 + ph) * H))
    if c[2] - c[0] < 8 or c[3] - c[1] < 8:
        return im
    return im.crop(tuple(int(v) for v in c))


def extract(images):
    """CLS + mean patch, averaged with a flip. Squash-resized so elongated crops are not cut off."""
    import timm
    from torchvision import transforms as T
    model = timm.create_model(BACKBONE, pretrained=True, num_classes=0, **({"img_size": RES} if "dinov2" in BACKBONE else {})).to(dev).eval().half()
    cfg = timm.data.resolve_data_config({}, model=model)
    tf = T.Compose([T.Resize((RES, RES), interpolation=T.InterpolationMode.BICUBIC), T.ToTensor(), T.Normalize(cfg["mean"], cfg["std"])])
    npt = getattr(model, "num_prefix_tokens", 1)
    out = []
    with torch.no_grad():
        for k in range(0, len(images), 32):
            x = torch.stack([tf(im() if callable(im) else im) for im in images[k:k + 32]]).to(dev).half()
            f = []
            for xx in (x, torch.flip(x, dims=[3])):
                t = model.forward_features(xx)
                # No CLS token (SigLIP): use the model's own attention-pooled output instead.
                first = t[:, 0] if npt else model.forward_head(t, pre_logits=True)
                f.append(torch.cat([first, t[:, npt:].mean(1)], 1).float())
            out.append(((f[0] + f[1]) / 2).cpu())
    del model; torch.cuda.empty_cache()
    return torch.cat(out).numpy()


def load_clouds():
    picks = {p["id"]: p for p in json.load(open(os.path.join(DET, "picks.json")))}
    last = {}
    for l in open(os.path.join(DATA, "label-eval", "prompt-cost", "relabel", "flex-lite.jsonl"), encoding="utf8"):
        r = json.loads(l); last[r["id"]] = r
    clouds = []
    for iid, r in last.items():
        if not r["ok"]:
            continue
        try:
            cs = json.loads(r["text"]).get("clouds") or []
        except Exception:
            continue
        for c in cs:
            if not c.get("guesses"):
                continue
            g = c["guesses"][0]
            for d in c.get("detections") or []:
                y0, x0, y1, x1 = [v / 1000 for v in d["box"]]
                if x1 - x0 < 0.02 or y1 - y0 < 0.02:
                    continue
                clouds.append({"image": iid, "file": picks[iid]["file"], "split": picks[iid]["split"], "box": (x0, y0, x1, y1),
                               "genus": g["genus"], "species": (g.get("species") or [None])[0],
                               "varieties": g.get("varieties") or [], "features": g.get("features") or []})
    return clouds


class Head(nn.Module):
    def __init__(self, d, ns, nv, nf):
        super().__init__()
        self.body = nn.Sequential(nn.Dropout(0.3), nn.Linear(d, 512), nn.GELU(), nn.Dropout(0.3))
        self.sp, self.va, self.fe = nn.Linear(512, ns), nn.Linear(512, nv), nn.Linear(512, nf)

    def forward(self, x):
        h = self.body(x)
        return self.sp(h), self.va(h), self.fe(h)


def auc(y, s):
    pos, neg = s[y == 1], s[y == 0]
    if not len(pos) or not len(neg):
        return float("nan")
    from scipy.stats import rankdata
    r = rankdata(np.concatenate([pos, neg]))  # average ranks, so ties count half
    return (r[:len(pos)].sum() - len(pos) * (len(pos) + 1) / 2) / (len(pos) * len(neg))


def ap(y, s):
    o = np.argsort(-s); y = y[o]
    if not y.sum():
        return float("nan")
    prec = np.cumsum(y) / (np.arange(len(y)) + 1)
    return float((prec * y).sum() / y.sum())


if __name__ == "__main__":
    os.makedirs(CACHE, exist_ok=True); os.makedirs(OUT, exist_ok=True)
    tax = json.load(open(os.path.join(DATA, "taxonomy.json"), encoding="utf8"))
    G = {g["id"]: g for g in tax["genera"]}
    clouds = load_clouds()
    tr = [c for c in clouds if c["split"] == "train"]
    GEN = sorted({c["genus"] for c in clouds})
    spc = collections.Counter(f"{c['genus']} {c['species']}" for c in tr if c["species"])
    SP = sorted(k for k, v in spc.items() if v >= MIN_SPECIES)
    VA = sorted(k for k, v in collections.Counter(v for c in tr for v in c["varieties"]).items() if v >= MIN_FLAG)
    FE = sorted(k for k, v in collections.Counter(v for c in tr for v in c["features"]).items() if v >= MIN_FLAG)
    print(f"{len(clouds)} cloud boxes ({len(tr)} train); {len(SP)} species classes, {len(VA)} varieties, {len(FE)} features")

    # Features (cached).
    sfx = "" if TAG == "base-448" else f"-{TAG}"
    fc, fi = os.path.join(CACHE, f"crops-{len(clouds)}{sfx}.npy"), os.path.join(CACHE, f"images{sfx}.npy")
    imgs = sorted({c["image"] for c in clouds}); iidx = {k: i for i, k in enumerate(imgs)}
    files = {c["image"]: c["file"] for c in clouds}
    if not os.path.exists(fi) or len(np.load(fi)) != len(imgs):
        t = time.time()
        np.save(fi, extract([(lambda f=files[k]: ImageOps.exif_transpose(Image.open(os.path.join(DET, f))).convert("RGB")) for k in imgs]))
        print(f"  image features {time.time() - t:.0f}s")
    if not os.path.exists(fc):
        t = time.time(); cache = {}
        def im_of(f):
            if f not in cache:
                cache.clear(); cache[f] = ImageOps.exif_transpose(Image.open(os.path.join(DET, f))).convert("RGB")
            return cache[f]
        np.save(fc, extract([(lambda c=c: crop(im_of(c["file"]), c["box"])) for c in clouds]))
        print(f"  crop features {time.time() - t:.0f}s")
    XC, XI = np.load(fc), np.load(fi)

    def inputs(xc, xi, genus):
        oh = np.zeros((len(genus), len(GEN)), np.float32)
        for i, g in enumerate(genus):
            if g in GEN:
                oh[i, GEN.index(g)] = 1
        return np.concatenate([xc, xi, oh * 5], 1)

    X = inputs(XC, XI[[iidx[c["image"]] for c in clouds]], [c["genus"] for c in clouds])
    mu, sd = X[[c["split"] == "train" for c in clouds]].mean(0), X[[c["split"] == "train" for c in clouds]].std(0) + 1e-6
    # Masks of what each genus allows.
    def allowed(g):
        gg = G.get(g, {"valid_species": [], "valid_varieties": [], "valid_features": []})
        return (np.array([s.split(" ")[0] == g for s in SP]), np.array([v in gg["valid_varieties"] for v in VA]),
                np.array([f in gg["valid_features"] for f in FE]))
    MS, MV, MF = (np.stack(a) for a in zip(*[allowed(c["genus"]) for c in clouds]))
    ys = np.array([SP.index(f"{c['genus']} {c['species']}") if f"{c['genus']} {c['species']}" in SP else -1 for c in clouds])
    YV = np.array([[v in c["varieties"] for v in VA] for c in clouds], np.float32)
    YF = np.array([[f in c["features"] for f in FE] for c in clouds], np.float32)
    split = np.array([c["split"] for c in clouds])

    # Inner validation for choosing the epoch count: 15% of training images.
    rng = np.random.default_rng(0)
    tr_imgs = sorted({c["image"] for c in clouds if c["split"] == "train"})
    inner = set(rng.choice(tr_imgs, int(len(tr_imgs) * 0.15), replace=False))
    is_inner = np.array([c["image"] in inner for c in clouds])

    T = lambda a: torch.tensor(a, device=dev)
    Xt = T(((X - mu) / sd).astype(np.float32))
    MSt, MVt, MFt = T(MS), T(MV), T(MF)
    yst, YVt, YFt = T(ys), T(YV), T(YF)

    def fit(idx, epochs, eval_idx=None, seed=0):
        torch.manual_seed(seed)
        m = Head(X.shape[1], len(SP), len(VA), len(FE)).to(dev)
        opt = torch.optim.AdamW(m.parameters(), lr=1e-3, weight_decay=0.05)
        idx = T(idx); hist = []
        for ep in range(epochs):
            m.train()
            for b in idx[torch.randperm(len(idx), device=dev)].split(256):
                ls, lv, lf = m(Xt[b])
                ls = ls.masked_fill(~MSt[b], -1e4)
                sel = yst[b] >= 0
                loss = (nn.functional.cross_entropy(ls[sel], yst[b][sel]) if sel.any() else 0)
                loss = loss + nn.functional.binary_cross_entropy_with_logits(lv, YVt[b], weight=MVt[b].float(), reduction="sum") / MVt[b].sum().clamp(min=1)
                loss = loss + nn.functional.binary_cross_entropy_with_logits(lf, YFt[b], weight=MFt[b].float(), reduction="sum") / MFt[b].sum().clamp(min=1)
                opt.zero_grad(); loss.backward(); opt.step()
            if eval_idx is not None:
                m.eval()
                with torch.no_grad():
                    e = T(eval_idx); ls, _, _ = m(Xt[e]); ls = ls.masked_fill(~MSt[e], -1e4)
                    sel = yst[e] >= 0
                    hist.append((ls[sel].argmax(1) == yst[e][sel]).float().mean().item())
        return m, hist

    tr_idx = np.where((split == "train") & ~is_inner)[0]; in_idx = np.where((split == "train") & is_inner)[0]
    _, hist = fit(tr_idx, 120, in_idx)
    sm = np.convolve(hist, np.ones(5) / 5, mode="valid")
    best_ep = int(np.argmax(sm)) + 5
    print(f"  inner-val species accuracy peaks at epoch ~{best_ep}: {sm.max():.3f}")
    model, _ = fit(np.where(split == "train")[0], best_ep)
    model.eval()

    te = np.where(split == "valid")[0]
    with torch.no_grad():
        ls, lv, lf = model(Xt[T(te)])
        ls = ls.masked_fill(~MSt[T(te)], -1e4)
        PS, PV, PF = ls.softmax(1).cpu().numpy(), torch.sigmoid(lv).cpu().numpy(), torch.sigmoid(lf).cpu().numpy()

    # Baselines from the genus alone (train split).
    trc = [c for c in clouds if c["split"] == "train"]
    maj = {g: collections.Counter(f"{c['genus']} {c['species']}" for c in trc if c["genus"] == g and f"{c['genus']} {c['species']}" in SP).most_common(1)
           for g in GEN}
    prevV = {g: np.array([np.mean([v in c["varieties"] for c in trc if c["genus"] == g]) if any(c["genus"] == g for c in trc) else 0 for v in VA]) for g in GEN}
    prevF = {g: np.array([np.mean([f in c["features"] for c in trc if c["genus"] == g]) if any(c["genus"] == g for c in trc) else 0 for f in FE]) for g in GEN}

    md = [f"# Stage 2 ({BACKBONE} at {RES} px): species, varieties and features from a cloud box + its genus", "",
          f"Labels: Hydrogen (flex, lite prompt) on the 3,000 detector images; first guess per cloud. "
          f"{len(clouds)} cloud boxes; held out: {len(te)} boxes from {len({clouds[i]['image'] for i in te})} validation images. "
          f"Input: {BACKBONE} crop + whole-photo features + genus; one MLP, {best_ep} epochs. "
          "The reference is Hydrogen, so this measures how well the small model copies it.", "",
          "## Species (genus given)", "",
          "| genus | held-out clouds with a species | stage 2 | most common species for the genus | top-2 |", "|---|---|---|---|---|"]
    rows_all = []
    for g in GEN:
        ii = [k for k, i in enumerate(te) if clouds[i]["genus"] == g and ys[i] >= 0]
        if not ii:
            continue
        choices = sum(s.split(" ")[0] == g for s in SP)
        acc = np.mean([PS[k].argmax() == ys[te[k]] for k in ii])
        top2 = np.mean([ys[te[k]] in np.argsort(-PS[k])[:2] for k in ii])
        mj = maj[g][0][0] if maj[g] else None
        base = np.mean([SP[ys[te[k]]] == mj for k in ii])
        rows_all += [(PS[k].argmax() == ys[te[k]], SP[ys[te[k]]] == mj, ys[te[k]] in np.argsort(-PS[k])[:2]) for k in ii]
        md.append(f"| {g} ({choices} species) | {len(ii)} | {acc:.0%} | {base:.0%} | {top2:.0%} |")
    a = np.array(rows_all)
    md.append(f"| **all** | {len(a)} | **{a[:, 0].mean():.0%}** | {a[:, 1].mean():.0%} | {a[:, 2].mean():.0%} |")
    spill = sum(1 for i in te if clouds[i]["species"] and ys[i] < 0)
    md += ["", f"Held-out clouds whose species is too rare to be a class (<{MIN_SPECIES} train examples): {spill}.", ""]

    for title, names, P, Y, M, prev in (("Varieties", VA, PV, YV, MV, prevV), ("Supplementary features", FE, PF, YF, MF, prevF)):
        md += [f"## {title} (yes/no each, only where the atlas allows it for the genus)", "",
               "| | held-out clouds where allowed | Hydrogen says yes | stage 2 AUC | genus-only AUC | stage 2 AP | genus-only AP |", "|---|---|---|---|---|---|---|"]
        for j, n in enumerate(names):
            ii = [k for k, i in enumerate(te) if M[i, j]]
            if len(ii) < 10:
                continue
            y = Y[te[ii], j]; s = P[ii, j]; b = np.array([prev[clouds[te[k]]["genus"]][j] for k in ii])
            md.append(f"| {n} | {len(ii)} | {int(y.sum())} | {auc(y, s):.2f} | {auc(y, b):.2f} | {ap(y, s):.2f} | {ap(y, b):.2f} |")
        md.append("")
    md.append("AUC 0.5 = no better than chance; AP is precision averaged over recall (its floor is the share of yeses).\n")

    torch.save({"state": model.state_dict(), "mu": mu, "sd": sd, "GEN": GEN, "SP": SP, "VA": VA, "FE": FE, "epochs": best_ep}, os.path.join(OUT, "stage2.pt"))

    # ===== End to end on your photos: RF-DETR boxes → stage 2 =====
    from rfdetr import RFDETRMedium
    from detector_eval import nms_agnostic
    run = os.path.join(HERE, "runs", "rfdetr-medium-coco")
    det = RFDETRMedium(pretrain_weights=os.path.join(run, "checkpoint_best_total.pth"))
    classes = json.load(open(os.path.join(DET, "coco", "summary.json")))["classes"]
    us = os.path.join(HERE, "cache", "user-scenes")
    scenes = json.load(open(os.path.join(us, "scenes.json")))
    photos = [(s["key"], ImageOps.exif_transpose(Image.open(os.path.join(us, "scenes", s["key"], f"{i}.jpg"))).convert("RGB"))
              for s in scenes for i in range(s["photos"])]
    ubox = []
    for k in range(0, len(photos), 16):
        for (key, im), d in zip(photos[k:k + 16], det.predict([p[1] for p in photos[k:k + 16]], threshold=0.05)):
            W, H = im.size; xyxy = d.xyxy / np.array([W, H, W, H]); sc = d.confidence
            keep = [i for i in nms_agnostic(xyxy, sc) if sc[i] >= 0.3] or [int(np.argmax(sc))]
            for i in keep:
                ubox.append((key, im, tuple(xyxy[i]), classes[d.class_id[i]], float(sc[i])))
    del det; torch.cuda.empty_cache()
    uc = extract([crop(im, b) for _, im, b, _, _ in ubox])
    ui = extract([im for _, im in photos]); pidx = {}
    for j, (key, im) in enumerate(photos):
        pidx[id(im)] = j
    XU = inputs(uc, ui[[pidx[id(im)] for _, im, _, _, _ in ubox]], [g for *_, g, _ in ubox])
    MSu = np.stack([allowed(g)[0] for *_, g, _ in ubox])
    with torch.no_grad():
        lsu, _, _ = model(T(((XU - mu) / sd).astype(np.float32)))
        lsu = lsu.masked_fill(~T(MSu), -1e4).softmax(1).cpu().numpy()
    per = json.load(open(os.path.join(HERE, "..", "scripts", "compare-out", "summary.json"), encoding="utf8"))["perScene"]
    hyd = {r["scene"]: r.get("google/gemini-4-hydrogen", "") for r in per}
    hits = base_hits = n = 0
    for j, (key, im, b, g, sc) in enumerate(ubox):
        if not MSu[j].any():
            continue
        hs = [w.strip().split(" ") for w in hyd.get(key, "").split(",") if w.strip()]
        hsp = {w[1] for w in hs if len(w) > 1 and w[0] == g}
        if not hsp:
            continue
        n += 1
        hits += SP[lsu[j].argmax()].split(" ")[1] in hsp
        base_hits += bool(maj.get(g)) and maj[g][0][0].split(" ")[1] in hsp
    md += ["## End to end on your app photos (RF-DETR boxes + genus → stage 2 species)", "",
           f"{len(ubox)} boxes in {len(photos)} photos. Scored on the {n} boxes whose genus Hydrogen also named with a species "
           "for that scene (Hydrogen saw the scene, not the box, so this is a loose check).", "",
           "| species matches one Hydrogen gave for that genus | boxes |", "|---|---|",
           f"| stage 2 | {hits / max(n, 1):.0%} |", f"| most common species for the genus | {base_hits / max(n, 1):.0%} |", ""]
    open(os.path.join(OUT, "report.md"), "w", encoding="utf8").write("\n".join(md) + "\n")
    print("\n".join(md))
