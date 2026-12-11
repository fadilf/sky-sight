"""Write the license and attribution files that ship with an app model release.

  python ml/release_notices.py [out_dir]   (default ml/runs/app-models/v1)

LICENSE-DINOv3.md  Meta's DINOv3 License (fetched from the timm model repo) — required with backbone.onnx/head.onnx
LICENSE-Apache-2.0.txt  Apache 2.0 text (from the rfdetr package) — detector.onnx
NOTICE.md          which license covers which file, upstream models, label provenance
CREDITS.md         every training photo's source/author/license, GLOBE and CCSN acknowledgements
"""
import collections, json, os, sys, urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.join(HERE, "..", "data")
OUT = sys.argv[1] if len(sys.argv) > 1 else os.path.join(HERE, "runs", "app-models", "v1")
DINOV3_LICENSE_URL = "https://huggingface.co/timm/vit_small_patch16_dinov3.lvd1689m/raw/main/LICENSE.md"
APACHE = os.path.join(HERE, ".venv", "Lib", "site-packages", "rfdetr-1.13.1.dist-info", "licenses", "LICENSE")

GLOBE_ACK = "These data were obtained from NASA Langley Research Center and the GLOBE Program."
GLOBE_CITE = ("Rogerson, T.M., K. Ivey, M. Colón Robles, J.E. Taylor, 2022, GLOBE Clouds Dataset CLOUD GAZE "
              "Cloud Type Test Data v1.0, NASA Langley Research Center, https://observer.globe.gov/get-data/clouds-data")
CCSN_CITE = ("Zhang, J., Liu, P., Zhang, F., & Song, Q. (2018). CloudNet: Ground-based cloud classification with deep "
             "convolutional neural network. Geophysical Research Letters, 45, 8665–8672. https://doi.org/10.1029/2018GL077787 "
             "— CCSN database: https://doi.org/10.7910/DVN/CADDPD")


def md(s):
    return str(s or "").replace("|", "\\|").replace("\n", " ").strip()


def main():
    with urllib.request.urlopen(DINOV3_LICENSE_URL) as r:
        lic = r.read().decode("utf8")
    assert lic.startswith("# DINOv3 License"), "unexpected DINOv3 license text"
    open(os.path.join(OUT, "LICENSE-DINOv3.md"), "w", encoding="utf8").write(lic)
    open(os.path.join(OUT, "LICENSE-Apache-2.0.txt"), "w", encoding="utf8").write(open(APACHE, encoding="utf8").read())

    picks = json.load(open(os.path.join(DATA, "detector", "picks.json")))
    by = collections.defaultdict(list)
    for p in picks:
        by[p["source"]].append(p)

    rows = {}
    for src in ("commons", "openverse"):
        ids = {p["id"] for p in by[src]}
        for l in open(os.path.join(DATA, src, "manifest.jsonl"), encoding="utf8"):
            if l.strip():
                r = json.loads(l)
                if f"{src}-{r['sha1'][:16]}" in ids:
                    rows.setdefault(src, []).append(r)

    fixtures = [s for s in json.load(open(os.path.join(DATA, "label-eval", "samples.json"))) if s["source"] == "globe"]
    fixtures = fixtures[::len(fixtures) // 5][:5]

    c = ["# Credits — training and test photos", "",
         f"The models in this release were trained on {len(picks):,} sky photos (each labelled by `google/gemini-4-hydrogen`). "
         "The photos themselves are **not** redistributed here, except the five GLOBE test photos listed at the end. "
         "Counts by source: " + ", ".join(f"{k} {len(v):,}" for k, v in sorted(by.items(), key=lambda kv: -len(kv[1]))) + ".", "",
         "## NASA GLOBE (CLOUD GAZE)", "", GLOBE_ACK, "",
         f"Thanks to the GLOBE Observer citizen scientists who took these photos and to the CLOUD GAZE volunteers on the Zooniverse platform. {len(by['globe']):,} photos.", "",
         f"Citation: {GLOBE_CITE}", "",
         "## CCSN (Cirrus Cumulus Stratus Nimbus) database", "",
         f"{len(by['ccsn']):,} photos, released under [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) "
         f"on Harvard Dataverse. Citation: {CCSN_CITE}", ""]
    for src, title in (("commons", "Wikimedia Commons"), ("openverse", "Openverse (mostly Flickr)")):
        rs = sorted(rows.get(src, []), key=lambda r: md(r.get("title")).lower())
        lc = collections.Counter(r.get("license") or "?" for r in rs)
        c += [f"## {title}", "", f"{len(rs):,} photos — " + ", ".join(f"{k} {v}" for k, v in lc.most_common()) + ".", "",
              "| photo | author | license |", "|---|---|---|"]
        for r in rs:
            lic_s = f"[{md(r['license'])}]({r['licenseUrl']})" if r.get("licenseUrl") else md(r.get("license"))
            c.append(f"| [{md(r.get('title')) or 'photo'}]({r['pageUrl']}) | {md(r.get('author')) or 'unknown'} | {lic_s} |")
        c.append("")
    c += ["## Test photos included in this release", "",
          "`fixture-1.jpg` … `fixture-5.jpg` are unmodified NASA GLOBE Observer photos, used by the app's self-test. " + GLOBE_ACK, "",
          "| file | GLOBE photo |", "|---|---|"]
    c += [f"| fixture-{k + 1}.jpg | [{s['id'].removeprefix('globe-')}]({s['url']}) |" for k, s in enumerate(fixtures)]
    open(os.path.join(OUT, "CREDITS.md"), "w", encoding="utf8").write("\n".join(c) + "\n")

    n = ["# Licenses for this model package", "",
         "| file | license | built from |", "|---|---|---|",
         "| `detector.onnx` | Apache License 2.0 (`LICENSE-Apache-2.0.txt`) | Fine-tuned from [RF-DETR](https://github.com/roboflow/rf-detr) Medium (Roboflow, Apache 2.0) |",
         "| `backbone.onnx` | DINOv3 License (`LICENSE-DINOv3.md`) | Meta's DINOv3 ViT-S/16 (`vit_small_patch16_dinov3.lvd1689m`), unmodified apart from export to ONNX with mirror-averaging |",
         "| `head.onnx` | DINOv3 License (`LICENSE-DINOv3.md`) | Trained on DINOv3 features, so distributed as a derivative work under the same terms |",
         "| `fixture-*.jpg` | NASA GLOBE data, free for research and commercial use with acknowledgement | See `CREDITS.md` |",
         "| `manifest.json`, `fixtures.json` | Apache License 2.0 | — |", "",
         "**DINOv3 notice.** `backbone.onnx` and `head.onnx` are DINO Materials or derivative works of them. They are distributed "
         "under, and any redistribution must follow, the DINOv3 License; a copy is in `LICENSE-DINOv3.md`. "
         "DINOv3 is © Meta Platforms, Inc.", "",
         "**Labels.** Training labels were generated with `google/gemini-4-hydrogen` via OpenRouter. "
         "Accuracy figures are measured against those labels, not against expert observers.", "",
         "**Training photos.** See `CREDITS.md` for sources, authors and licenses (CC BY / CC0 / public domain, "
         "NASA GLOBE, CCSN under CC0). No ShareAlike, NonCommercial or NoDerivatives material was used."]
    open(os.path.join(OUT, "NOTICE.md"), "w", encoding="utf8").write("\n".join(n) + "\n")
    print("wrote LICENSE-DINOv3.md, LICENSE-Apache-2.0.txt, NOTICE.md, CREDITS.md to", OUT)


if __name__ == "__main__":
    main()
