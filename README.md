# Sky Sight

A PokéDex for the sky. Take a photo of clouds and the app identifies them against the WMO International Cloud Atlas — genus, species, varieties, and supplementary features — then unlocks achievements as your collection grows.

## Concept

Cloud taxonomy is a finite, hierarchical system that's a near-perfect fit for a collection mechanic:

- **10 genera** (Cumulus, Cirrus, Cumulonimbus, …) — the core types
- **~15 species** (humilis, congestus, lenticularis, …) — only certain combinations are valid per genus
- **9 varieties** (undulatus, opacus, perlucidus, …) — multiple can apply at once
- **Supplementary features** (mamma, virga, asperitas, fluctus, …) — the rare catches
- **Accessory clouds** (pannus, pileus, velum, flumen)
- **Special clouds** (noctilucent, nacreous, flammagenitus) — the legendaries

A single photo can unlock multiple entries: e.g. "Altocumulus stratiformis undulatus perlucidus with virga" lights up four distinct taxa.

## MVP scope (v0)

- [x] Cloud taxonomy as structured data (`data/taxonomy.json`)
- [x] TypeScript types and helpers for the taxonomy
- [x] Classifier interface + stub implementation
- [x] Initial achievements list (`data/achievements.json`)
- [x] Camera capture screen + gallery picker
- [x] Real classifier (OpenRouter vision — any model, taxonomy embedded in the system prompt)
- [x] Local SQLite "collection" store — Add-to-Dex persists sightings + collected taxa
- [x] Dex browse screen shows collected state + counts
- [ ] Per-taxon detail / collection history screen
- [ ] Achievement evaluator

## v1 candidates (after MVP)

- Weather context to refine predictions and suggest "what's overhead right now":
  - **METAR** from the nearest airport (free, no key) — sky cover and layer altitudes
  - **Open-Meteo** (free, no key) — cloud cover by altitude band + CAPE + lifted index
  - **NOAA GOES** satellite IR imagery — cloud-top temperatures
  - **Sun/moon ephemeris** — twilight windows for noctilucent
- Achievement: "Read the Sky" — your sighting matches the model's top prediction
- Map view of recent sightings (yours + community-shared)
- On-device fine-tuned classifier (TFLite/Core ML) for offline + low-latency

## Architecture

```
sky-sight/
├── App.tsx                          Expo root component
├── data/
│   ├── taxonomy.json                The WMO Cloud Atlas as structured data
│   └── achievements.json            Declarative achievement rules
└── src/
    ├── taxonomy/
    │   ├── types.ts                 Genus / Species / Variety / Feature
    │   └── index.ts                 Loader, lookup, validation, observationToTaxa, formatObservation
    ├── classification/
    │   ├── types.ts                 Classifier interface (ClassifierInput.photoUris — multi-photo)
    │   ├── stub.ts                  Deterministic stub (no API key needed)
    │   ├── prompts.ts               Builds the system prompt embedding the taxonomy + output shape
    │   ├── vlm.ts                   OpenRouter (OpenAI-compatible) vision implementation
    │   └── index.ts                 Single import point: `import { classifier }`
    ├── storage/
    │   └── collection.ts            SQLite store: sightings + sighting_taxa + sighting_photos, collected-set queries
    ├── navigation/
    │   └── types.ts                 Tab + Dex-stack param lists
    ├── utils/
    │   └── time.ts                  Relative-time formatting
    ├── screens/
    │   ├── DexGalleryScreen.tsx     Default tab: bento gallery of recent sightings → Genera / detail
    │   ├── SightingDetailScreen.tsx Tap a sighting: photo carousel + per-word classification breakdown
    │   ├── GenusGuideScreen.tsx     Genus knowledge base + achievement tracker (Dex subpage)
    │   ├── MapScreen.tsx            Map / radar tab (placeholder)
    │   └── CaptureScreen.tsx        Camera tab: multi-photo capture → one fused prediction
    └── components/
        └── ResultPanel.tsx          Bottom-sheet panel with best guess + alternates
```

### Navigation

A bottom tab bar (React Navigation, `@react-navigation/bottom-tabs`) with three destinations:

- **Dex** (default) — a native-stack: `DexGallery` (bento gallery of sightings) → `GenusGuide` (genus knowledge base + achievement tracker).
- **Map** — radar/map placeholder, unimplemented.
- **Camera** — multi-photo capture; the camera pauses (`active={false}`) when the tab isn't focused.

Screens reload collection data with `useFocusEffect` (not mount effects), because tab screens stay mounted in the background — adding a sighting on the Camera tab and switching back to Dex re-runs the query.

The classifier is behind an interface so the UI can be built against the stub today, and the VLM/on-device implementations can slot in later without touching consumer code.

`validateObservation` (in `src/taxonomy`) is the gate that catches impossible combinations like "stratus castellanus" — the WMO atlas only permits specific species/variety combinations per genus, and the classifier output must pass through it. The VLM classifier silently drops any candidate that fails this check, so the UI never sees a hallucinated combination.

### How the VLM classifier works

Requests go through [OpenRouter](https://openrouter.ai), an OpenAI-compatible gateway, via the `openai` SDK pointed at `https://openrouter.ai/api/v1`. This makes it trivial to compare models: change `EXPO_PUBLIC_OPENROUTER_MODEL` and nothing else.

1. **Resize the photo** to 1280px on the long edge via `expo-image-manipulator` — more than enough fidelity for cloud ID, and keeps the image-token cost down across providers.
2. **Base64-encode** and send as an `image_url` data-URI content part alongside a short user instruction.
3. **The system prompt embeds the entire taxonomy JSON** plus the exact output shape the model must return.
4. **`response_format: { type: "json_object" }`** is used instead of provider-specific schema enforcement, because JSON-object mode is supported across the widest set of OpenRouter models. The expected shape is described in the prompt, and the parser strips stray ```` ```json ```` fences some models emit.
5. **`validateObservation`** runs on every returned candidate — it is the real guarantee of taxonomic validity. Any candidate with an unknown genus or an invalid genus/species/variety/feature combination is silently dropped, so the UI never sees a hallucinated combination.

## Running

```sh
npm install
npm start          # then press a/i/w for Android / iOS / Web
```

On Windows, the easiest test loop is:

1. `npm start` and scan the QR with Expo Go on an Android phone.
2. iOS requires the Expo Go app or a Mac for native builds.

### Enabling the real classifier

Without an API key the app falls back to `StubClassifier`, which returns deterministic placeholder results (useful for UI work). To run the real vision classifier:

```sh
# .env (project root) — read by Expo at start
EXPO_PUBLIC_OPENROUTER_API_KEY=sk-or-v1-...
EXPO_PUBLIC_OPENROUTER_MODEL=google/gemini-3.5-flash   # any vision model from openrouter.ai/models
```

Then restart `npm start`. The classifier picks up the env vars at bundle time and routes captures to the chosen model. Swap `EXPO_PUBLIC_OPENROUTER_MODEL` to compare models (e.g. `openai/gpt-5`, `google/gemini-2.5-pro`, `mistralai/pixtral-large`) — no code change needed.

### ⚠️ Security: do not ship the API key in the bundle

`EXPO_PUBLIC_*` env vars are **inlined into the JS bundle at build time** and are trivially extractable from a shipped app. The key-in-env setup above is for local development only.

Before any kind of release — TestFlight, Play internal testing, public listing — route classifier requests through a backend proxy that holds the real key. The classifier already supports this:

```sh
EXPO_PUBLIC_CLASSIFIER_PROXY_URL=https://your-proxy.example.com/v1
EXPO_PUBLIC_OPENROUTER_API_KEY=any-non-empty-string  # short-lived user token in real deployments
```

A minimal proxy (Cloudflare Worker, Vercel function, etc.) just forwards `POST /chat/completions` to `https://openrouter.ai/api/v1/chat/completions` with the server-side API key, optionally adding per-user auth and a rate limit.

## Data attribution

Taxonomy adapted from the [WMO International Cloud Atlas](https://cloudatlas.wmo.int/), including the 2017 additions (asperitas, volutus, fluctus, cavum, murus, cauda, flumen).
