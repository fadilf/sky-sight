"""Assemble every labelled image we have into one table, treating source labels as correct.

Each row gets:
  genus_accept  genus-slot classes the label allows (10 genera + special clouds), or null.
                Merged/ambiguous labels (GLOBE "Altostratus/Stratus", or a species like
                lenticularis valid for three genera) become a set; training uses a
                partial-label loss that is satisfied by any genus in the set.
  taxa          non-genus labels (species, varieties, features, accessories).
  split         train / val / test, by near-duplicate group so copies never straddle
                splits; synthetic images are train-only; images in the earlier
                label-eval sample are held out as "labeleval".

Output: ml/cache/dataset.jsonl and ml/cache/dataset-summary.txt
"""
import collections, json, os, random
from PIL import Image
import imagehash

HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.normpath(os.path.join(HERE, "..", "data"))
CACHE = os.path.join(HERE, "cache")
os.makedirs(CACHE, exist_ok=True)

tax = json.load(open(os.path.join(DATA, "taxonomy.json"), encoding="utf8"))
GENERA = [g["id"] for g in tax["genera"]]
SPECIALS = {s["id"] for s in tax["special_clouds"]}
KIND_FIELD = {"species": "valid_species", "variety": "valid_varieties", "feature": "valid_features", "accessory": "valid_accessories"}

def genera_allowing(kind, tid):
    field = KIND_FIELD.get(kind)
    if not field:
        return set()
    return {g["id"] for g in tax["genera"] if tid in g.get(field, [])}

def from_labels(labels):
    """(genus_accept, taxa) from a Commons/Openverse/synthetic label list."""
    accept, taxa = set(), set()
    for l in labels:
        kind, tid = l["kind"], l["id"]
        if kind == "special" or tid in SPECIALS:
            accept.add(tid)
            continue
        taxa.add(tid)
        accept |= {l["genus"]} if l.get("genus") else genera_allowing(kind, tid)
    # A set that allows every genus carries no genus information.
    if set(GENERA) <= accept:
        accept = set()
    return sorted(accept) or None, sorted(taxa)

rows = []
labeleval = {s["id"] for s in json.load(open(os.path.join(DATA, "label-eval", "samples.json")))}

# CCSN — folder = genus; Ct = contrails = homogenitus.
CCSN = {"Ac": "altocumulus", "As": "altostratus", "Cb": "cumulonimbus", "Cc": "cirrocumulus", "Ci": "cirrus",
        "Cs": "cirrostratus", "Cu": "cumulus", "Ns": "nimbostratus", "Sc": "stratocumulus", "St": "stratus", "Ct": "homogenitus"}
for d, g in CCSN.items():
    for f in sorted(os.listdir(os.path.join(DATA, "CCSN_v2", d))):
        rid = f"ccsn-{d}-{os.path.splitext(f)[0]}"
        rows.append({"id": rid, "path": os.path.join(DATA, "CCSN_v2", d, f), "source": "ccsn",
                     "genus_accept": [g], "taxa": [], "hold": rid in labeleval})

# GLOBE — crowd label, merged classes become accept sets.
gm = os.path.join(DATA, "globe", "manifest.jsonl")
if os.path.exists(gm):
    for l in open(gm, encoding="utf8"):
        if not l.strip():
            continue
        r = json.loads(l)
        rid = f"globe-{r['id']}"
        rows.append({"id": rid, "path": os.path.join(DATA, "globe", r["file"]), "source": "globe",
                     "genus_accept": r["accept"], "taxa": [], "hold": rid in labeleval})

# Commons + Openverse — collected per rare taxon.
for src in ("commons", "openverse"):
    for l in open(os.path.join(DATA, src, "manifest.jsonl"), encoding="utf8"):
        if not l.strip():
            continue
        r = json.loads(l)
        acc, taxa = from_labels(r["labels"])
        rows.append({"id": f"{src}-{r['sha1'][:16]}", "path": os.path.join(DATA, src, r["file"]), "source": src,
                     "genus_accept": acc, "taxa": taxa, "hold": False})

# Synthetic images you kept in review.
for l in open(os.path.join(DATA, "synthetic-pilot", "manifest.jsonl"), encoding="utf8"):
    r = json.loads(l)
    if r.get("review") != "keep":
        continue
    kind = "special" if r["taxon"] in SPECIALS else ("accessory" if r["taxon"] == "velum" else "feature")
    acc, taxa = from_labels([{"kind": kind, "id": r["taxon"]}])
    rows.append({"id": "syn-" + os.path.basename(r["file"]).rsplit(".", 1)[0], "path": os.path.join(DATA, "synthetic-pilot", r["file"]),
                 "source": "synthetic", "genus_accept": acc, "taxa": taxa, "hold": False})

rows = [r for r in rows if os.path.exists(r["path"])]

# ---- near-duplicate groups (perceptual hash) ----
hash_cache_path = os.path.join(CACHE, "phash.json")
hcache = json.load(open(hash_cache_path)) if os.path.exists(hash_cache_path) else {}
for r in rows:
    if r["id"] not in hcache:
        try:
            hcache[r["id"]] = str(imagehash.phash(Image.open(r["path"]).convert("RGB")))
        except Exception:  # unreadable image
            hcache[r["id"]] = None
json.dump(hcache, open(hash_cache_path, "w"))
rows = [r for r in rows if hcache.get(r["id"])]

parent = list(range(len(rows)))
def find(i):
    while parent[i] != i:
        parent[i] = parent[parent[i]]
        i = parent[i]
    return i
import torch
# All-pairs Hamming distance between 64-bit pHashes (on the GPU if there is one).
dev = "cuda" if torch.cuda.is_available() else "cpu"
bits = torch.tensor([imagehash.hex_to_hash(hcache[r["id"]]).hash.flatten() for r in rows], dtype=torch.float16, device=dev)
dups = 0
for s in range(0, len(rows), 2048):
    blk = bits[s:s + 2048]
    ham = blk @ (1 - bits).T + (1 - blk) @ bits.T          # (block, N) Hamming distances
    ii, jj = torch.nonzero(ham <= 6, as_tuple=True)
    for a, b in zip((ii + s).tolist(), jj.tolist()):
        if a < b:
            ra, rb = find(a), find(b)
            if ra != rb:
                parent[ra] = rb
                dups += 1
# GLOBE photos from one observation (N/E/S/W/Up of the same sky at the same moment) must
# share a split too, or the test set sees skies the classifier trained on.
first_of_obs = {}
for i, r in enumerate(rows):
    if r["source"] == "globe":
        obs = r["id"].rsplit("-", 1)[0]  # "globe-<observation number>-<direction>"
        if obs in first_of_obs:
            ra, rb = find(i), find(first_of_obs[obs])
            if ra != rb:
                parent[ra] = rb
        else:
            first_of_obs[obs] = i
for i, r in enumerate(rows):
    r["group"] = find(i)

# ---- split by group: 70 / 15 / 15, synthetic train-only ----
rng = random.Random(42)
groups = sorted({r["group"] for r in rows})
rng.shuffle(groups)
gsplit = {}
for k, g in enumerate(groups):
    u = k / len(groups)
    gsplit[g] = "train" if u < 0.70 else "val" if u < 0.85 else "test"
for r in rows:
    if r["hold"]:
        r["split"] = "labeleval"
    elif r["source"] == "synthetic":
        r["split"] = "train"
    else:
        r["split"] = gsplit[r["group"]]
# A held-out label-eval image's duplicates must not train either.
held_groups = {r["group"] for r in rows if r["hold"]}
for r in rows:
    if r["group"] in held_groups and not r["hold"]:
        r["split"] = "dup-of-labeleval"

with open(os.path.join(CACHE, "dataset.jsonl"), "w", encoding="utf8") as f:
    for r in rows:
        f.write(json.dumps({k: v for k, v in r.items() if k != "hold"}) + "\n")

lines = [f"{len(rows)} images; {dups} near-duplicate merges", ""]
c = collections.Counter((r["source"], r["split"]) for r in rows)
for s in ("ccsn", "globe", "commons", "openverse", "synthetic"):
    lines.append(f"{s:10} " + "  ".join(f"{sp} {c[(s, sp)]}" for sp in ("train", "val", "test", "labeleval", "dup-of-labeleval")))
gc = collections.Counter()
for r in rows:
    if r["genus_accept"] and len(r["genus_accept"]) == 1:
        gc[r["genus_accept"][0]] += 1
    elif r["genus_accept"]:
        gc["(set) " + "/".join(r["genus_accept"])] += 1
lines += ["", "genus labels:"] + [f"  {k}: {v}" for k, v in gc.most_common()]
tc = collections.Counter(t for r in rows for t in r["taxa"])
lines += ["", "taxon labels:"] + [f"  {k}: {v}" for k, v in tc.most_common()]
open(os.path.join(CACHE, "dataset-summary.txt"), "w").write("\n".join(lines))
print("\n".join(lines))
