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
