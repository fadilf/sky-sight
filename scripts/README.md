# Maintenance scripts

These run **outside** the app, with plain Node + `tsx`. They reuse the app's real
classifier prompt and parser (`../src/classification/*`) so there's no logic drift.

## `migrate-backup.ts` — single-guess → multi-variant backup migration

Re-analyzes every sighting in an exported backup through the new bounding-box /
multi-variant pipeline and rewrites each old single-guess sighting as
**one-sighting-per-variant**, with stored bounding boxes and the top-3 ranked
guesses. Original capture time, observation time, and location are preserved.

The input zip is **never modified** — a new `*-migrated.zip` is written. Re-analysis
calls the OpenRouter vision model, so it **costs API credits** (one call per
sighting; multi-photo sightings are fused into one call).

### Setup

```sh
cd scripts
npm install          # better-sqlite3 (native build) + tsx; openai/jszip come from the repo root
```

### Run

Set the key (either name works):

```sh
export OPENROUTER_API_KEY=sk-or-...
# optional: export EXPO_PUBLIC_OPENROUTER_MODEL=google/gemini-3.5-flash
```

**Preview first** (analyzes only the first 2 sightings, writes nothing — a cheap
sanity check that detection + clustering look right on your photos):

```sh
# paths are relative to the scripts/ dir when using npm run
npm run migrate-backup -- ../sky-sight-backup-2026-06-20.zip
```

**Full run** (re-analyzes everything and writes the migrated zip):

```sh
npm run migrate-backup -- ../sky-sight-backup-2026-06-20.zip --apply
```

Flags: `--apply` (do the real run + write), `--out <zip>` (output path; default
`<input>-migrated.zip`), `--limit <n>` (cap sightings processed), `--model <id>`.

### After migrating

Import `…-migrated.zip` in the app (Dex → restore). **Restore replaces your current
collection**, so keep the original backup until you've confirmed the migrated dex
looks right. A sighting that the model can't confidently re-identify (no guess ≥ 70%)
is carried over unchanged rather than dropped.

## `commons-download.ts` — permissively licensed photos of rare taxa

Downloads cloud photos from Wikimedia Commons for the rarer WMO taxa (species,
varieties, features, accessory and special clouds), keeping **only** files whose
machine-readable license is **CC0, public domain, or CC BY** — no ShareAlike,
NonCommercial, NoDerivatives, GFDL or Free Art License. Output goes to
`data/commons/` (gitignored):

- `images/<sha1>.jpg` — resized to Commons' standard 1920 px width (or the original if smaller)
- `manifest.jsonl` — one row per file: author, license + URL, source page, original and saved
  size, and **weak labels** taken from the Commons category (verify before training)
- `CREDITS.md` — attribution table generated from the manifest

The taxa → category map lives in `SOURCES` at the top of the script. Genus hints
are checked against `data/taxonomy.json`; invalid combos keep only the taxon label.

```sh
cd scripts
npx tsx commons-download.ts --dry-run                       # counts per taxon, downloads nothing
npx tsx commons-download.ts                                 # everything configured
npx tsx commons-download.ts --taxa asperitas,cavum --max-per-taxon 50
npx tsx commons-download.ts --credits                       # regenerate CREDITS.md
```

It is resumable (files already in the manifest are skipped) and deliberately slow
(~1 API request/s, sequential downloads) because Commons rate-limits anonymous
clients. Expect a full run to take a while.

## `openverse-download.ts` — openly licensed Flickr photos via Openverse

Searches [Openverse](https://openverse.org) (which indexes Flickr) for the rare
taxa where Flickr adds most — nacreous, noctilucent, pyrocumulus, Kelvin–Helmholtz,
mammatus, wall/shelf/roll clouds, etc. Only **CC0, Public Domain Mark, and CC BY**
results are requested. No Flickr API key is needed (Flickr's free keys are
non-commercial only).

Output goes to `data/openverse/` (gitignored), separate from `data/commons/`, with
the same manifest schema plus `source` / `openverseId`. Labels come from free-text
search, so each hit must match a per-taxon relevance pattern (`TARGETS` in the
script) — still **verify with a vision model** before training. Many hits are
bursts from one photographer; group by `author` when splitting train/test.

```sh
cd scripts
npx tsx openverse-download.ts --dry-run --max-pages 3       # counts only
npx tsx openverse-download.ts --taxa nacreous,noctilucent
npx tsx openverse-download.ts                               # all configured taxa
```

Anonymous Openverse access is rate-limited (per-minute burst and a daily cap).
The script paces itself, saves finished result pages to `state.json`, and stops
cleanly at the daily cap — rerun later to continue. For higher limits, register a
free Openverse API app and set `OPENVERSE_CLIENT_ID` / `OPENVERSE_CLIENT_SECRET`.
`pdm` results are kept with tier `pdm` (Openverse may also map US-government or
"no known copyright restrictions" photos there); pass `--no-pdm` to exclude them.
