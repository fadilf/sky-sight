# Sky Sight — Agent Guide

A "PokéDex for clouds." Photograph the sky, and a vision model classifies the clouds against the WMO International Cloud Atlas (genus → species → varieties → features). Identifications are collected into a local dex, with each unique taxon acting as a catchable entry.

## ⚠️ Expo has changed — read the versioned docs first

Before writing any Expo/React Native code, consult the exact SDK 54 docs at
https://docs.expo.dev/versions/v54.0.0/ . APIs have shifted across versions (e.g. `expo-file-system` is now class-based `new File(uri).base64()`; `expo-image-manipulator` uses `ImageManipulator.manipulate()`; `expo-camera` exposes `CameraView` + `useCameraPermissions`). Do not rely on training-data memory for these — verify against the versioned page.

## Stack

- **Expo SDK 54** (React Native 0.81, React 19), **TypeScript** (strict).
- **Navigation:** React Navigation v7 — bottom tabs + native stack (no expo-router).
- **Storage:** `expo-sqlite` (async API) for the collection.
- **Classifier:** a vision LLM via the `openai` SDK pointed at **OpenRouter** (OpenAI-compatible). Swappable by env var.
- **Camera/photos:** `expo-camera`, `expo-image-picker`, `expo-image-manipulator`, `expo-file-system`.

## Commands

```sh
npm install
npm start            # Expo dev server; scan QR with Expo Go (Android is the easy path on Windows)
npm run android      # / ios / web
npx tsc --noEmit     # type-check — the project has no test suite or linter yet; this is the gate
```

There is no `.env` checked in. To enable the real classifier, set `EXPO_PUBLIC_OPENROUTER_API_KEY` (and optionally `EXPO_PUBLIC_OPENROUTER_MODEL`, default `google/gemini-3.5-flash`) in a project-root `.env`. Without a key, a deterministic `StubClassifier` is used so UI work continues offline.

## Layout

```
data/                    taxonomy.json (WMO atlas as data) + achievements.json
src/taxonomy/            Types + loader + lookup/validation/formatting helpers
src/classification/      Classifier interface, stub, OpenRouter VLM, prompt builder
src/storage/             collection.ts — SQLite store (sightings, sighting_taxa, sighting_photos)
src/navigation/          Param-list types for the tabs + Dex stack
src/screens/             DexGallery, SightingDetail, GenusGuide, Map, Capture
src/components/          ResultPanel
src/utils/               time formatting
App.tsx                  Tab navigator (Dex / Map / Camera); Dex is a nested stack
```

App shape: a 3-tab bottom bar. **Dex** (default) is a stack — a bento gallery of sightings → a tappable detail view (photo carousel + per-word breakdown) and a genus knowledge-base/achievement subpage. **Map** is a placeholder. **Camera** captures one or more photos and fuses them into a single prediction.

## Conventions & things to know

- **The classifier sits behind an interface** (`src/classification/types.ts`). UI imports only `import { classifier }` from `src/classification`. To change models/providers, edit `src/classification/index.ts` or the `MODEL`/base-URL in `vlm.ts` — never wire a provider SDK into a screen.
- **`validateObservation` is the trust gate.** Model output is not constrained by a hard schema (OpenRouter `json_object` mode), so every candidate is run through `validateObservation` (in `src/taxonomy`) and dropped if it references a species/variety/feature the WMO atlas doesn't allow for that genus. Keep this gate in the path of any new classifier.
- **Special clouds** (noctilucent, nacreous, flammagenitus, …) live in `taxonomy.special_clouds`, NOT `genera`. They occupy the `observation.genus` slot with empty subtype arrays. Helpers like `validateObservation`, `observationToTaxa`, and `formatObservation` already handle the genus-vs-special distinction — reuse them rather than calling `getGenus` directly.
- **Tab screens stay mounted.** Reload collection data with `useFocusEffect`, not a mount `useEffect`, or the Dex won't reflect a sighting you just added on the Camera tab.
- **Photos are copied to permanent storage.** Camera/picker URIs point at the cache dir (OS may evict). `addSighting` copies every photo into `Paths.document/photos/` before recording it.
- **Security:** `EXPO_PUBLIC_*` vars are inlined into the JS bundle and extractable from a shipped app. The env-key setup is dev-only — before any release, route requests through a proxy via `EXPO_PUBLIC_CLASSIFIER_PROXY_URL`.
- **Verify before reporting done.** Type-check with `npx tsc --noEmit`. UI/camera/SQLite behavior can only be confirmed on a device — if you can't run it, say so rather than claiming it works.
