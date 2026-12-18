# Sky Sight — Agent Guide

A "PokéDex for clouds." Photograph the sky, and a vision model classifies the clouds against the WMO International Cloud Atlas (genus → species → varieties → features). Identifications are collected into a local dex, with each unique taxon acting as a catchable entry.

## 🛑 The user's collection is irreplaceable — never destroy it without explicit consent

The dex lives **only** in app-private storage on the device (`skysight.db` under `Paths.document/SQLite/`, plus the photos under `Paths.document/photos/`). There is no server copy and no automatic cloud backup that can be relied on. If it is erased, it is gone for good. This guide exists because an agent once ran `adb uninstall` to swap a build and silently wiped a real collection.

**The rule:** before taking *any* action that could erase, overwrite, or replace that data, STOP, tell the user plainly what will be destroyed, and get their explicit, specific "yes" first. One clear confirmation is enough — but it must be genuine consent for *this* action, not approval carried over from something else. Never treat a destructive step as a routine detail.

Actions that require this confirmation include (not exhaustively):

- `adb uninstall <pkg>` — wipes the entire app sandbox: database **and** photos.
- `adb install` of a differently-signed APK over an existing one (forces an uninstall-first; the data goes with it).
- `restoreBackup`, or anything that overwrites `skysight.db` / clears `Paths.document/photos/`.
- `pm clear`, factory-reset-style commands, or deleting the SQLite/photos directories directly.
- Re-signing, key changes, or `applicationId` changes that orphan the installed app's data.

**Before any of the above, offer to back up first.** The Log's export control saves a zip containing the DB and photos to a directory the user picks (`createBackup` in `src/storage/backup.ts`). If a build swap is unavoidable, walk the user through exporting a backup, confirm they have the zip saved **off-device**, and only then proceed. Reinstalling and importing that zip is the only reliable recovery path.

If you are ever unsure whether an action touches the collection, assume it does and ask.

## ⚠️ Expo has changed — read the versioned docs first

Before writing Expo/React Native code, consult the [Expo SDK 57 reference](https://docs.expo.dev/versions/v57.0.0/) for the APIs in use. Check the installed package types too when docs and code differ.

## Stack

- **Expo SDK 57** (React Native 0.86, React 19), **TypeScript** (strict).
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
src/storage/             SQLite collection and backup export/restore
src/navigation/          Param lists for tabs and nested stacks
src/screens/             Log, sighting detail, Index, CloudDex overview, Map, Camera
src/components/          Shared and feature-specific UI; ui/ is the component library
src/weather/              Weather context, cloud forecasts, and RainViewer radar
App.tsx                  Tab navigator (Log / Index / Map / Camera)
```

**Log** (default) shows saved sightings and their detail views. **Index** shows the cloud guide and CloudDex progress. **Map** shows located sightings, radar playback, and a local cloud forecast. **Camera** captures or imports photos and classifies them together as one scene, which can contain several cloud variants.

## Conventions & things to know

- **The classifier sits behind an interface** (`src/classification/types.ts`). UI imports only `import { classifier }` from `src/classification`. To change models/providers, edit `src/classification/index.ts` or the `MODEL`/base-URL in `vlm.ts` — never wire a provider SDK into a screen.
- **`validateObservation` is the trust gate.** Model output is not constrained by a hard schema (OpenRouter `json_object` mode), so every candidate is run through `validateObservation` (in `src/taxonomy`) and dropped if it references a species/variety/feature the WMO atlas doesn't allow for that genus. Keep this gate in the path of any new classifier.
- **Special clouds** (noctilucent, nacreous, flammagenitus, …) live in `taxonomy.special_clouds`, NOT `genera`. They occupy the `observation.genus` slot with empty subtype arrays. Helpers like `validateObservation`, `observationToTaxa`, and `formatObservation` already handle the genus-vs-special distinction — reuse them rather than calling `getGenus` directly.
- **Tab screens stay mounted.** Reload collection data with `useFocusEffect`, not a mount `useEffect`, or the Dex won't reflect a sighting you just added on the Camera tab.
- **Tab bar and tab transitions:** `src/navigation/WorldMapTabBar.tsx` draws the bar (stops on a dotted path, bobbing cursor). `src/navigation/tabTransition.ts` slides tabs in from the side of travel; tabs passed over on a jump move with a zero-length transition so they never cross the screen. Reduce Motion turns both animations off.
- **Photos are copied to permanent storage.** Camera/picker URIs point at the cache dir (OS may evict). `addSighting` copies every photo into `Paths.document/photos/` before recording it.
- **Security:** `EXPO_PUBLIC_*` vars are inlined into the JS bundle and extractable from a shipped app. The env-key setup is dev-only — before any release, route requests through a proxy via `EXPO_PUBLIC_CLASSIFIER_PROXY_URL`.
- **Type:** all text goes through `Text` in `src/components/RetroText.tsx`. Body text is Sky Log (bold when `fontWeight` >= 550, italic when `fontStyle` is `"italic"`, which nested `Text` inherits); styles with `headingFont` get Sky Anvil. `fontSize` is in type units, which `Text` multiplies by `TYPE_SCALE` (1.6); 10, 15 and 20 render crisply. `TextInput` and navigator options don't go through `Text`, so use `typeStyle(units)` there. Font sources are in `scripts/fonts`.
- **Component library:** `src/components/ui` has the shadcn-style components (Button, Input, Select, Checkbox, Dialog, Sheet, DropdownMenu, Toast, …) in the pixel style. Prefer them for new UI; `ToastProvider` is mounted in `App.tsx`, so `useToast()` works on every screen.
- **Verify before reporting done.** Type-check with `npx tsc --noEmit`. UI/camera/SQLite behavior can only be confirmed on a device — if you can't run it, say so rather than claiming it works.
