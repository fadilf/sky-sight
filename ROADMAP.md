# Sky Sight — Roadmap

Forward-looking work, loosely grouped. Items under **Deferred** are designed but
not scheduled — pick them up when the surrounding feature area is being touched.

## Deferred

### Multi-genus sightings

**Problem.** A sighting is pinned 1:1 to a single `Observation` (`genus` is one
field, not a list). A genuinely layered sky — e.g. low cumulus *and* high cirrus
at once — can't be recorded as one sighting. The classifier can only surface the
second genus as a competing *candidate* (a mutually-exclusive alternative), and
the Capture UI forces the user to tap exactly one candidate to "Add to Dex",
discarding the rest. Co-present genera are lost.

**Goal.** Let one sighting (one sky-moment: photos + place + time) hold multiple
co-present observations, one per genus/layer.

**Two semantic axes to keep distinct:**
- *Layers* (co-present, both real simultaneously) → multiple observations per sighting.
- *Candidates* (mutually-exclusive guesses for the same clouds) → stay per-layer.

**Two delivery tiers:**
- **Tier 1** — reuse today's flat candidate list; let the user *multi-select*
  which candidates to record. No classifier change. Carries the storage/UI work.
- **Tier 2** — teach the model to emit explicit layers (`observations[]`, each
  with its own `candidates[]`). Highest risk (reliable layer separation is hard).

**Sketch by layer:**
- **Storage** (`src/storage/collection.ts`): add a `sighting_observations` table
  (`sighting_id`, `idx`, genus + JSON subtype arrays, `confidence`, `reasoning`,
  PK `(sighting_id, idx)`, FK cascade). `sighting_taxa` needs **no change** — its
  PK `(sighting_id, kind, taxon_id)` already dedupes a genus shared across
  observations, so `getCollectedKeys`/`getStats` keep working. `addSighting` loops
  observations, calling `observationToTaxa` + `validateObservation` per observation
  inside the existing transaction. `validateObservation` (the trust gate) stays
  exactly where it is.
- **Types**: `Sighting.observation` → `observations: ScoredObservation[]`;
  `AddSightingInput` likewise; `ClassificationResult` grows an `observations` field.
  Compiler-guided ripple.
- **Migration** (⚠️ gap): the DB uses `CREATE TABLE IF NOT EXISTS` with **no
  `PRAGMA user_version` versioning**. Adding the table is safe, but existing rows
  hold their observation only in the `sightings` columns — backfill one observation
  per legacy row, gated behind a `user_version` bump. Establish proper migration
  here; it's the first schema change the project has needed.
- **Classifier** (Tier 2, `prompts.ts` + `vlm.ts`): nest output as
  `{ observations: [{ candidates: [...] }, ...] }`; prompt must distinguish
  "different clouds at once → separate observations" from "uncertainty about one
  cloud → candidates within an observation". Parsing loops observations × candidates,
  validating each.
- **UI**: `ResultPanel` — checkboxes per candidate (Tier 1) or per-layer sections
  (Tier 2); `onAddToDex(candidate)` → `onAddToDex(candidates[])`.
  `CaptureScreen.handleAddToDex` passes the array to `addSighting`.
  `SightingDetailScreen` — per-observation breakdown sections.
  `DexGalleryScreen` — decide the multi-genus card label (top genus / "Cu + Ci" /
  count badge).

**Suggested sequencing:** schema + migration + write/read → types ripple →
Tier-1 multi-select UI → (later) Tier-2 classifier layers. Gate each step with
`npx tsc --noEmit`; SQLite/camera behavior only confirmable on device.
