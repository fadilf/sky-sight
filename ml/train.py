"""Frozen DINOv3 backbone + small classification heads, trained on every label we have,
taking source labels as correct.

  .venv/Scripts/python train.py --backbone vit_small_patch16_dinov3.lvd1689m
  .venv/Scripts/python train.py --backbone vit_base_patch16_dinov3.lvd1689m

Two heads, both trained with a partial-label loss (-log of the probability mass on the
label's allowed set), so a merged label like GLOBE "Altostratus/Stratus" or a species
valid for several genera still teaches the right thing without forcing a guess:
  genus  10 genera + special clouds (genus slot)
  taxon  species / varieties / features / accessories with >= MIN_TAXON images
Features (CLS + mean patch token, averaged with a horizontal flip) are cached per backbone.
"""
import argparse, collections, json, os, time
import numpy as np
import torch, torch.nn as nn, torch.nn.functional as F
from PIL import Image, ImageOps

HERE = os.path.dirname(os.path.abspath(__file__))
CACHE = os.path.join(HERE, "cache")
DATA = os.path.normpath(os.path.join(HERE, "..", "data"))
MIN_TAXON = 10
dev = "cuda" if torch.cuda.is_available() else "cpu"


# ---------------- features ----------------

class ImgDS(torch.utils.data.Dataset):
    def __init__(self, paths, tf):
        self.paths, self.tf = paths, tf
    def __len__(self):
        return len(self.paths)
    def __getitem__(self, i):
        try:
            im = ImageOps.exif_transpose(Image.open(self.paths[i])).convert("RGB")
        except Exception:
            im = Image.new("RGB", (64, 64))
        return self.tf(im)


def extract(backbone, res, paths):
    import timm
    from torchvision import transforms as T
    model = timm.create_model(backbone, pretrained=True, num_classes=0).to(dev).eval().half()
    cfg = timm.data.resolve_data_config({}, model=model)
    tf = T.Compose([T.Resize(res, interpolation=T.InterpolationMode.BICUBIC), T.CenterCrop(res), T.ToTensor(),
                    T.Normalize(cfg["mean"], cfg["std"])])
    dl = torch.utils.data.DataLoader(ImgDS(paths, tf), batch_size=32, num_workers=4)
    npt = getattr(model, "num_prefix_tokens", 1)
    out = []
    with torch.no_grad():
        for x in dl:
            x = x.to(dev).half()
            feats = []
            for xx in (x, torch.flip(x, dims=[3])):
                t = model.forward_features(xx)              # (B, prefix + patches, C), already normed
                feats.append(torch.cat([t[:, 0], t[:, npt:].mean(1)], dim=1).float())
            out.append(((feats[0] + feats[1]) / 2).cpu())
    return torch.cat(out).numpy()


def cached_features(backbone, res, key, paths):
    f = os.path.join(CACHE, f"feat-{backbone}-{res}-{key}.npy")
    if os.path.exists(f):
        a = np.load(f)
        if len(a) == len(paths):
            return a
    t = time.time()
    a = extract(backbone, res, paths)
    np.save(f, a)
    print(f"  extracted {len(paths)} {key} features in {time.time() - t:.0f}s")
    return a


# ---------------- heads ----------------

def partial_loss(logits, mask, weight):
    """-log sum_{c in allowed set} p(c); mask is (B, C) of allowed classes."""
    lse_all = torch.logsumexp(logits, 1)
    lse_ok = torch.logsumexp(logits.masked_fill(~mask, -1e4), 1)
    return ((lse_all - lse_ok) * weight).sum() / weight.sum()


def make_head(d, c, hidden):
    if hidden == 0:
        return nn.Sequential(nn.Dropout(0.2), nn.Linear(d, c))
    return nn.Sequential(nn.Dropout(0.2), nn.Linear(d, hidden), nn.GELU(), nn.Dropout(0.3), nn.Linear(hidden, c))


def set_acc(logits, mask):
    return mask[torch.arange(len(mask)), logits.argmax(1)].float().mean().item() if len(mask) else float("nan")


def train_head(Xtr, Mtr, Wtr, Xva, Mva, hidden, epochs=150, lr=1e-3, wd=1e-3, seed=0):
    torch.manual_seed(seed)
    head = make_head(Xtr.shape[1], Mtr.shape[1], hidden).to(dev)
    opt = torch.optim.AdamW(head.parameters(), lr=lr, weight_decay=wd)
    sched = torch.optim.lr_scheduler.CosineAnnealingLR(opt, epochs)
    best, best_state, n = -1, None, len(Xtr)
    for ep in range(epochs):
        head.train()
        perm = torch.randperm(n, device=dev)
        for s in range(0, n, 256):
            idx = perm[s:s + 256]
            loss = partial_loss(head(Xtr[idx]), Mtr[idx], Wtr[idx])
            opt.zero_grad(); loss.backward(); opt.step()
        sched.step()
        head.eval()
        with torch.no_grad():
            acc = set_acc(head(Xva), Mva)
        if acc > best:
            best, best_state = acc, {k: v.clone() for k, v in head.state_dict().items()}
    head.load_state_dict(best_state)
    return head.eval(), best


def masks_for(rows, field, classes):
    ci = {c: i for i, c in enumerate(classes)}
    m = np.zeros((len(rows), len(classes)), bool)
    for k, r in enumerate(rows):
        for c in r[field] or []:
            if c in ci:
                m[k, ci[c]] = True
    return m


def balance_weights(rows, field):
    """Inverse-sqrt frequency of each label set, so big classes don't drown rare ones."""
    key = lambda r: "|".join(r[field])
    cnt = collections.Counter(key(r) for r in rows)
    w = np.array([1 / np.sqrt(cnt[key(r)]) for r in rows], np.float32)
    return w / w.mean()


# ---------------- main ----------------

def main():
    import sys
    sys.stdout.reconfigure(encoding="utf-8")  # Windows console defaults to cp1252
    ap = argparse.ArgumentParser()
    ap.add_argument("--backbone", default="vit_small_patch16_dinov3.lvd1689m")
    ap.add_argument("--res", type=int, default=448)
    ap.add_argument("--human", help="optional human-genus-labels.json from the labelling page")
    args = ap.parse_args()
    short = args.backbone.split(".")[0].replace("_patch16_dinov3", "").replace("vit_", "dinov3-")
    out_dir = os.path.join(HERE, "runs", f"{short}-{args.res}")
    os.makedirs(out_dir, exist_ok=True)

    rows = [json.loads(l) for l in open(os.path.join(CACHE, "dataset.jsonl"), encoding="utf8")]
    X = cached_features(args.backbone, args.res, f"dataset{len(rows)}", [r["path"] for r in rows])

    # Your own app photos (exported read-only from the backup), one feature per photo.
    scenes = json.load(open(os.path.join(CACHE, "user-scenes", "scenes.json")))
    upaths, uscene = [], []
    for s in scenes:
        for i in range(s["photos"]):
            upaths.append(os.path.join(CACHE, "user-scenes", "scenes", s["key"], f"{i}.jpg")); uscene.append(s["key"])
    XU = cached_features(args.backbone, args.res, f"user{len(upaths)}", upaths)

    split = np.array([r["split"] for r in rows])
    tr = split == "train"
    mu, sd = X[tr].mean(0), X[tr].std(0) + 1e-6
    T = lambda a: torch.tensor((a - mu) / sd, dtype=torch.float32, device=dev)
    Xt, XUt = T(X), T(XU)

    report = [f"# {args.backbone} @ {args.res}px — frozen backbone, labels taken as correct\n",
              f"Features: {X.shape[1]}-d (CLS + mean patch). Train/val/test split by near-duplicate group; synthetic images train-only.\n"]
    results = {}

    # ===== genus head =====
    tax = json.load(open(os.path.join(DATA, "taxonomy.json"), encoding="utf8"))
    present = {c for r in rows for c in (r["genus_accept"] or [])}
    G = [g["id"] for g in tax["genera"]] + sorted(present - {g["id"] for g in tax["genera"]})
    has_g = np.array([bool(r["genus_accept"]) for r in rows])
    M = torch.tensor(masks_for(rows, "genus_accept", G), device=dev)
    W = torch.tensor(balance_weights([r if r["genus_accept"] else {**r, "genus_accept": []} for r in rows], "genus_accept"), device=dev)
    sel = lambda s: torch.tensor(np.where((split == s) & has_g)[0], device=dev)
    itr, iva, ite = sel("train"), sel("val"), sel("test")
    best = None
    for hidden in (0, 1024):
        head, va = train_head(Xt[itr], M[itr], W[itr], Xt[iva], M[iva], hidden)
        print(f"  genus head hidden={hidden}: val set-accuracy {va:.3f}")
        if best is None or va > best[1]:
            best = (head, va, hidden)
    ghead, gva, ghid = best
    with torch.no_grad():
        PG = F.softmax(ghead(Xt), 1)
    pred = PG.argmax(1).cpu().numpy()
    Mn = M.cpu().numpy()

    def acc_on(mask_rows):
        idx = np.where(mask_rows)[0]
        return (Mn[idx, pred[idx]].mean() if len(idx) else float("nan")), len(idx)

    test_g = (split == "test") & has_g
    a, n = acc_on(test_g)
    report.append(f"## Genus head ({'linear' if ghid == 0 else f'MLP {ghid}'}; val {gva:.1%})\n")
    report.append(f"**Test accuracy (prediction inside the label's allowed set): {a:.1%}** on {n} images\n")
    report.append("| source | test acc | n |\n|---|---|---|")
    srcs = np.array([r["source"] for r in rows])
    for s in ("ccsn", "globe", "commons", "openverse"):
        a2, n2 = acc_on(test_g & (srcs == s))
        report.append(f"| {s} | {a2:.1%} | {n2} |")
    report.append("\nPer class (test images whose label is a single genus; recall, and the most common wrong answer):\n")
    report.append("| class | recall | n | most common mistake |\n|---|---|---|---|")
    single = np.array([bool(r["genus_accept"]) and len(r["genus_accept"]) == 1 for r in rows])
    recalls = []
    for gi, g in enumerate(G):
        idx = np.where(test_g & single & Mn[:, gi])[0]
        if not len(idx):
            continue
        rec = (pred[idx] == gi).mean(); recalls.append(rec)
        wrong = collections.Counter(G[p] for p in pred[idx] if p != gi).most_common(1)
        report.append(f"| {g} | {rec:.0%} | {len(idx)} | {wrong[0][0] + f' ({wrong[0][1]})' if wrong else '—'} |")
    report.append(f"\nMacro-average recall over classes: {np.mean(recalls):.1%}\n")
    results["genus_test_acc"] = float(a); results["genus_macro_recall"] = float(np.mean(recalls))

    # Same 430 images Hydrogen and DeepSeek were scored on (dataset labels as reference).
    le = split == "labeleval"
    a_le, n_le = acc_on(le & has_g)
    a_lc, n_lc = acc_on(le & (srcs == "ccsn")); a_lg, n_lg = acc_on(le & (srcs == "globe"))
    report.append("## On the label-eval sample (same images as the Hydrogen/DeepSeek test; dataset labels as reference)\n")
    report.append("| labeller | CCSN | GLOBE |\n|---|---|---|")
    report.append(f"| this classifier | {a_lc:.0%} ({n_lc}) | {a_lg:.0%} ({n_lg}) |")
    report.append("| Hydrogen (primary cloud) | 45% (220) | 67% (210) |\n| DeepSeek (primary cloud) | 39% (220) | 61% (210) |\n")
    report.append("Caveat: unlike the LLMs, this classifier was trained on the same datasets' (noisy) labels, so it has learned their labelling habits, mistakes included. Higher agreement here is not the same as being more correct.\n")

    if args.human and os.path.exists(args.human):
        hl = json.load(open(args.human))
        idx = [k for k, r in enumerate(rows) if r["id"] in hl and hl[r["id"]].get("genus") in G]
        if idx:
            ok = np.mean([G[pred[k]] == hl[rows[k]["id"]]["genus"] for k in idx])
            report.append(f"**Against your hand labels: {ok:.1%}** on {len(idx)} images\n")

    # Your app photos: scene = mean of its photos' probabilities.
    per = json.load(open(os.path.join(HERE, "..", "scripts", "compare-out", "summary.json"), encoding="utf8"))["perScene"]
    with torch.no_grad():
        PU = F.softmax(ghead(XUt), 1).cpu().numpy()
    scene_p = collections.defaultdict(list)
    for p, k in zip(PU, uscene):
        scene_p[k].append(p)
    genus_set = lambda s: {w.strip().split(" ")[0] for w in (s or "").split(",") if w.strip()}
    models = [k for k in per[0] if "/" in k]
    agree = collections.Counter(); first = collections.Counter(); nsc = 0
    lines_user = []
    for row in per:
        k = row["scene"]
        if k not in scene_p:
            continue
        nsc += 1
        top = G[int(np.mean(scene_p[k], 0).argmax())]
        votes = collections.Counter(g for m in models for g in genus_set(row.get(m)))
        cons = votes.most_common(1)[0][0] if votes else None
        hyd = row.get("google/gemini-4-hydrogen", "")
        checks = {"Hydrogen (any cloud it listed)": top in genus_set(hyd),
                  "Hydrogen (its first-listed cloud)": bool(hyd) and top == hyd.split(",")[0].strip().split(" ")[0],
                  "your app's stored prediction": top in genus_set(row.get("stored")),
                  "11-model majority genus": top == cons}
        for c, v in checks.items():
            agree[c] += v
        lines_user.append((k, top, hyd, row.get("stored")))
    report.append(f"## Your app photos ({nsc} scenes from your backup; no ground truth)\n")
    report.append("| classifier's top genus matches… | scenes |\n|---|---|")
    for c, v in agree.items():
        report.append(f"| {c} | {v / nsc:.0%} |")
    report.append("\nFor scale: in the model comparison, the other models agreed with each other on genus about 60% of the time on average (Hydrogen 65%).\n")
    results["user_vs_hydrogen_any"] = agree["Hydrogen (any cloud it listed)"] / nsc
    results["user_vs_consensus"] = agree["11-model majority genus"] / nsc

    # ===== taxon head =====
    tc = collections.Counter(t for r in rows if r["split"] in ("train", "val", "test") for t in r["taxa"])
    TX = sorted([t for t, c in tc.items() if c >= MIN_TAXON], key=lambda t: -tc[t])
    rows_t = [{**r, "taxa": [t for t in r["taxa"] if t in TX]} for r in rows]
    has_t = np.array([bool(r["taxa"]) for r in rows_t])
    MT = torch.tensor(masks_for(rows_t, "taxa", TX), device=dev)
    WT = torch.tensor(balance_weights(rows_t, "taxa"), device=dev)
    selt = lambda s: torch.tensor(np.where((split == s) & has_t)[0], device=dev)
    jtr, jva, jte = selt("train"), selt("val"), selt("test")
    best = None
    for hidden in (0, 1024):
        head, va = train_head(Xt[jtr], MT[jtr], WT[jtr], Xt[jva], MT[jva], hidden)
        print(f"  taxon head hidden={hidden}: val top-1 {va:.3f}")
        if best is None or va > best[1]:
            best = (head, va, hidden)
    thead, tva, thid = best
    with torch.no_grad():
        LT = thead(Xt[jte])
    MTe = MT[jte]
    top1 = set_acc(LT, MTe)
    top3 = MTe.gather(1, LT.topk(3, 1).indices).any(1).float().mean().item()
    report.append(f"## Rare-type head ({len(TX)} species/varieties/features/accessories with ≥{MIN_TAXON} images; {'linear' if thid == 0 else f'MLP {thid}'})\n")
    report.append(f"Task: given a photo collected for one of these types, which type is it? **Test top-1 {top1:.1%}, top-3 {top3:.1%}** on {len(jte)} images (chance ≈ {1 / len(TX):.0%}).\n")
    report.append("| type | train | test | test recall | most common mistake |\n|---|---|---|---|---|")
    pt = LT.argmax(1).cpu().numpy(); MTn = MTe.cpu().numpy()
    tr_counts = collections.Counter(t for r in rows_t if r["split"] == "train" for t in r["taxa"])
    for ti, t in enumerate(TX):
        idx = np.where(MTn[:, ti])[0]
        if not len(idx):
            report.append(f"| {t} | {tr_counts[t]} | 0 | — | — |"); continue
        rec = (pt[idx] == ti).mean()
        wrong = collections.Counter(TX[p] for p in pt[idx] if p != ti).most_common(1)
        report.append(f"| {t} | {tr_counts[t]} | {len(idx)} | {rec:.0%} | {wrong[0][0] + f' ({wrong[0][1]})' if wrong else '—'} |")
    report.append("\nNote: this head only ever sees photos that contain one of these types, so it answers \"which rare type\", not \"is there a rare type at all\" — detecting presence needs negatives we don't have yet.\n")
    results.update(taxon_top1=top1, taxon_top3=top3)

    torch.save({"genus": ghead.state_dict(), "genus_classes": G, "genus_hidden": ghid,
                "taxon": thead.state_dict(), "taxon_classes": TX, "taxon_hidden": thid,
                "mu": mu, "sd": sd, "backbone": args.backbone, "res": args.res}, os.path.join(out_dir, "heads.pt"))
    open(os.path.join(out_dir, "report.md"), "w", encoding="utf8").write("\n".join(report))
    json.dump(results, open(os.path.join(out_dir, "results.json"), "w"), indent=1)
    print("\n".join(report))


if __name__ == "__main__":
    main()
