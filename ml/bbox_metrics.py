"""Agreement metrics between two vision LLMs' cloud boxes + genus labels.

  .venv/Scripts/python bbox_metrics.py [modelA_file] [modelB_file]

Reads data/label-eval/bbox/raw/*.jsonl (from scripts/bbox-agreement.ts), converts each
model's native box format to [x0, y0, x1, y1] in 0–1, checks the conversion against the
calibration images, then reports box, label and region agreement with bootstrap 95% CIs.
Writes data/label-eval/bbox/report.md and a contact sheet with both models' boxes.
"""
import json, os, random, re, sys, collections
import numpy as np
sys.stdout.reconfigure(encoding="utf-8")
from scipy.optimize import linear_sum_assignment
from PIL import Image, ImageDraw, ImageOps

D = os.path.normpath(os.path.join(os.path.dirname(__file__), "..", "data", "label-eval"))
RAW = os.path.join(D, "bbox", "raw")
A_FILE = sys.argv[1] if len(sys.argv) > 1 else "google_gemini-4-hydrogen.jsonl"
B_FILE = sys.argv[2] if len(sys.argv) > 2 else "qwen_qwen4-35b-a3b.jsonl"
TAG = sys.argv[3] if len(sys.argv) > 3 else ""  # suffix for report/sheet names
short = lambda f: f.split("_", 1)[1].replace(".jsonl", "")


def parse(text):
    """-> list of (xyxy in 0–1, label). Accepts either model's native format."""
    try:
        obj = json.loads(re.sub(r"^```(?:json)?|```$", "", text.strip()).strip())
    except Exception:
        return None
    out = []
    for c in (obj.get("clouds", []) if isinstance(obj, dict) else obj):
        lab = str(c.get("label", "")).strip().lower()
        if "box_2d" in c:            # Gemini: [ymin, xmin, ymax, xmax], 0–1000
            y0, x0, y1, x1 = c["box_2d"]
        elif "bbox_2d" in c:         # Qwen: [x1, y1, x2, y2], 0–1000
            x0, y0, x1, y1 = c["bbox_2d"]
        else:
            continue
        b = np.clip(np.array([min(x0, x1), min(y0, y1), max(x0, x1), max(y0, y1)], float) / 1000, 0, 1)
        if b[2] > b[0] and b[3] > b[1]:
            out.append((b, lab))
    return out


def load(f):
    return {r["id"]: parse(r["text"]) if r.get("ok") else None
            for r in map(json.loads, open(os.path.join(RAW, f), encoding="utf8"))}


def iou(a, b):
    ix = max(0, min(a[2], b[2]) - max(a[0], b[0])); iy = max(0, min(a[3], b[3]) - max(a[1], b[1]))
    inter = ix * iy
    return inter / ((a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - inter)


def match(A, B):
    """Hungarian matching on IoU; returns [(i, j, iou)] for all assigned pairs."""
    if not A or not B:
        return []
    M = np.array([[iou(a[0], b[0]) for b in B] for a in A])
    r, c = linear_sum_assignment(-M)
    return [(i, j, M[i, j]) for i, j in zip(r, c)]


GRID = 200
def mask(boxes, label=None):
    m = np.zeros((GRID, GRID), bool)
    for b, l in boxes:
        if label is None or l == label:
            x0, y0, x1, y1 = (b * GRID).round().astype(int)
            m[y0:max(y1, y0 + 1), x0:max(x1, x0 + 1)] = True
    return m


def miou(m1, m2):
    u = (m1 | m2).sum()
    return (m1 & m2).sum() / u if u else np.nan


def area(b):
    return (b[2] - b[0]) * (b[3] - b[1])


def primary(boxes):
    """Genus covering the most image area (union of its boxes)."""
    if not boxes:
        return None
    return max({l for _, l in boxes}, key=lambda l: mask(boxes, l).sum())


# ---------- 1. calibration check ----------
truth = json.load(open(os.path.join(D, "bbox", "calib", "truth.json")))
lines = ["# Box + genus agreement: " + short(A_FILE) + " vs " + short(B_FILE), "",
         "## Coordinate check (synthetic images, one cloud at a known position)", "",
         "| model | image | IoU with true box |", "|---|---|---|"]
for f in (A_FILE, B_FILE):
    P = load(f)
    for k, t in truth.items():
        got = P.get(k)
        v = max((iou(b, np.array(t["xyxy_norm"])) for b, _ in got), default=0) if got else 0
        lines.append(f"| {short(f)} | {k} ({t['W']}x{t['H']}) | {v:.2f} |")

# ---------- 2. per-image metrics ----------
picks = json.load(open(os.path.join(D, "bbox", "picks.json")))
PA, PB = load(A_FILE), load(B_FILE)
rows = []
for s in picks:
    a, b = PA.get(s["id"]), PB.get(s["id"])
    if a is None or b is None:
        rows.append({"id": s["id"], "failed": True}); continue
    m = match(a, b)
    r = {"id": s["id"], "source": s["source"], "label": s["label"], "accept": s["accept"],
         "nA": len(a), "nB": len(b), "pairs": m,
         "same_label": [(a[i][1] == b[j][1]) for i, j, _ in m]}
    for t in (0.3, 0.5):
        r[f"m{t}"] = sum(v >= t for _, _, v in m)
        r[f"ml{t}"] = sum(v >= t and a[i][1] == b[j][1] for i, j, v in m)
    r["cover_iou"] = miou(mask(a), mask(b))
    labs = {l for _, l in a} | {l for _, l in b}
    # Region agreement per genus: IoU of the areas each model assigns to that genus
    # (robust to one model drawing one big box where the other draws several small ones).
    r["genus_region"] = {l: miou(mask(a, l), mask(b, l)) for l in labs}
    r["region_score"] = (np.nansum([miou(mask(a, l), mask(b, l)) * (mask(a, l) | mask(b, l)).sum() for l in labs])
                         / max(1, (mask(a) | mask(b)).sum())) if labs else np.nan
    gA, gB = {l for _, l in a}, {l for _, l in b}
    r["set_jacc"] = len(gA & gB) / len(gA | gB) if gA | gB else 1.0
    r["pA"], r["pB"] = primary(a), primary(b)
    r["A"], r["B"] = a, b
    rows.append(r)
ok = [r for r in rows if not r.get("failed")]


def boot(fn, n=2000):
    rnd = random.Random(0); vals = []
    for _ in range(n):
        smp = [ok[rnd.randrange(len(ok))] for _ in ok]
        v = fn(smp)
        if v == v:
            vals.append(v)
    est = fn(ok)
    lo, hi = np.percentile(vals, [2.5, 97.5])
    return f"{est:.0%} ({lo:.0%}–{hi:.0%})" if est <= 1.5 else f"{est:.2f} ({lo:.2f}–{hi:.2f})"


ratio = lambda num, den: (lambda rs: sum(num(r) for r in rs) / max(1, sum(den(r) for r in rs)))
f1 = lambda key: ratio(lambda r: 2 * r[key], lambda r: r["nA"] + r["nB"])
mean = lambda key: (lambda rs: float(np.nanmean([r[key] for r in rs])))
pairs_iou = lambda rs: float(np.mean([v for r in rs for _, _, v in r["pairs"] if v >= 0.3] or [np.nan]))
lab_on_match = lambda rs: (lambda xs: sum(xs) / len(xs) if xs else np.nan)(
    [r["same_label"][k] for r in rs for k, (_, _, v) in enumerate(r["pairs"]) if v >= 0.3])
prim = lambda rs: np.mean([r["pA"] == r["pB"] for r in rs])

def kappa(rs):
    a = [r["pA"] for r in rs]; b = [r["pB"] for r in rs]
    po = np.mean([x == y for x, y in zip(a, b)])
    ca, cb = collections.Counter(a), collections.Counter(b)
    pe = sum(ca[k] * cb[k] for k in ca) / len(rs) ** 2
    return (po - pe) / (1 - pe) if pe < 1 else np.nan

nA, nB = short(A_FILE), short(B_FILE)
lines += ["", f"## Agreement on {len(ok)} photos ({len(rows) - len(ok)} failed)", "",
          f"Boxes per image: {nA} {np.mean([r['nA'] for r in ok]):.1f}, {nB} {np.mean([r['nB'] for r in ok]):.1f}. "
          "Boxes are paired one-to-one by Hungarian matching on IoU. Brackets are bootstrap 95% intervals over images.", "",
          "| metric | value | what it means |", "|---|---|---|",
          f"| Box F1 @ IoU≥0.5 | {boot(f1('m0.5'))} | share of boxes that have a partner box from the other model overlapping ≥50% |",
          f"| Box F1 @ IoU≥0.3 | {boot(f1('m0.3'))} | same, looser overlap |",
          f"| Mean IoU of paired boxes (IoU≥0.3) | {boot(pairs_iou)} | how tightly paired boxes line up |",
          f"| Same genus on paired boxes | {boot(lab_on_match)} | when both boxed the same cloud, did they name the same genus? |",
          f"| Box+genus F1 @ IoU≥0.5 | {boot(f1('ml0.5'))} | boxes paired at ≥50% overlap AND same genus (strictest) |",
          f"| Box+genus F1 @ IoU≥0.3 | {boot(f1('ml0.3'))} | same, looser overlap |",
          f"| Cloud-area IoU | {boot(mean('cover_iou'))} | overlap of the total area each model marked as cloud, ignoring genus |",
          f"| Genus-region agreement | {boot(mean('region_score'))} | per-genus area overlap, weighted by area: insensitive to one-big-box vs many-small-boxes |",
          f"| Genus-set Jaccard | {boot(mean('set_jacc'))} | overlap of the sets of genera named per image |",
          f"| Same primary genus | {boot(prim)} | genus covering the most area matches |",
          f"| Cohen's κ, primary genus | {boot(kappa)} | primary-genus agreement corrected for chance |", ""]

# Dataset label (reference, noisy)
lines += ["## Against the dataset label (noisy; for context)", "", "| | primary genus fits label | any boxed genus fits label |", "|---|---|---|"]
for nm, pk, ck in ((nA, "pA", "A"), (nB, "pB", "B")):
    lines.append(f"| {nm} | {boot(lambda rs, pk=pk: np.mean([r[pk] in r['accept'] for r in rs]))} | "
                 f"{boot(lambda rs, ck=ck: np.mean([any(l in r['accept'] for _, l in r[ck]) for r in rs]))} |")
lines.append(f"| both models agree on primary (n={sum(r['pA'] == r['pB'] for r in ok)}) | "
             f"{np.mean([r['pA'] in r['accept'] for r in ok if r['pA'] == r['pB']]):.0%} | |")

# Genus confusions on paired boxes
conf = collections.Counter((r["A"][i][1], r["B"][j][1]) for r in ok for i, j, v in r["pairs"] if v >= 0.3 and r["A"][i][1] != r["B"][j][1])
lines += ["", f"**Genus disagreements on paired boxes ({nA} → {nB}):** " + ", ".join(f"{a} → {b} ({n})" for (a, b), n in conf.most_common(10))]
by_src = {s: [r for r in ok if r["source"] == s] for s in ("ccsn", "globe")}
lines += ["", "| source | n | box F1 @0.5 | box+genus F1 @0.5 | genus-region | same primary |", "|---|---|---|---|---|---|"]
for s, rs in by_src.items():
    lines.append(f"| {s} | {len(rs)} | {f1('m0.5')(rs):.0%} | {f1('ml0.5')(rs):.0%} | {mean('region_score')(rs):.0%} | {prim(rs):.0%} |")

open(os.path.join(D, "bbox", f"report{TAG}.md"), "w", encoding="utf8").write("\n".join(lines))
print("\n".join(lines))

# ---------- 3. contact sheets: A solid, B dashed-ish (thin), label text ----------
W, H = 400, 300
for sheet_i in range(0, len(ok), 16):
    chunk = ok[sheet_i:sheet_i + 16]
    sheet = Image.new("RGB", (4 * W, 4 * H), "white"); d = ImageDraw.Draw(sheet)
    for k, r in enumerate(chunk):
        s = next(p for p in picks if p["id"] == r["id"])
        im = ImageOps.exif_transpose(Image.open(os.path.join(D, s["file"]))).convert("RGB").resize((W, H)); dd = ImageDraw.Draw(im)
        for boxes, col, w, dy in ((r["A"], (255, 60, 60), 4, 0), (r["B"], (255, 230, 0), 2, 12)):
            for b, l in boxes:
                x0, y0, x1, y1 = b * [W, H, W, H]
                dd.rectangle([x0, y0, x1, y1], outline=col, width=w); dd.text((x0 + 4, y0 + 3 + dy), l, fill=col)
        x, y = (k % 4) * W, (k // 4) * H
        sheet.paste(im, (x, y)); d.rectangle([x, y + H - 16, x + W, y + H], fill="black")
        d.text((x + 3, y + H - 14), f"label {r['label']} | red {nA} / yellow {nB} | region {r['region_score']:.2f}", fill="white")
    p = os.path.join(D, "bbox", f"sheet{TAG}-{sheet_i // 16}.jpg"); sheet.save(p, quality=85); print(p)
