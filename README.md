# Sky Sight

Sky Sight is a mobile cloud-identification app: a PokeDex for the sky. Photograph one sky scene, optionally with multiple images, and a vision model identifies the clouds against the WMO International Cloud Atlas. Saved observations become a local dex of cloud genera, species, varieties, supplementary features, accessory clouds, and special clouds.

The project is built with Expo SDK 57, React Native 0.86, TypeScript, React Navigation, SQLite, OpenRouter-compatible vision models, and keyless Open-Meteo weather context.

## Screenshots

<p>
  <img src="docs/screenshots/field-log.jpg" alt="Field Log with recent cloud sightings" width="180" />
  <img src="docs/screenshots/observation.jpg" alt="Saved observation with the identified cloud outlined" width="180" />
  <img src="docs/screenshots/cloud-index.jpg" alt="Cloud Index organized by altitude" width="180" />
</p>
<p>
  <img src="docs/screenshots/genus-guide.jpg" alt="Cumulus entry in the Cloud Index" width="180" />
  <img src="docs/screenshots/classification-result.jpg" alt="Cloud classification result before saving" width="180" />
  <img src="docs/screenshots/logged.jpg" alt="Confirmation that a sighting was added to the Dex" width="180" />
</p>

## What It Does

- Captures one or more photos of the same sky scene, or imports images from the photo library.
- Confirms observation time and location from EXIF, current device state, or a map picker.
- Uses weather priors when location is available, including cloud cover by layer, CAPE, wind, and sun altitude.
- Classifies clouds through a swappable `Classifier` interface. With no API key, the app uses a deterministic stub so UI work remains possible offline.
- Validates every model candidate against local WMO taxonomy data before it can be shown or saved.
- Detects multiple cloud variants in one scene and stores each accepted variant as a dex sighting.
- Persists the collection locally with SQLite and copies photos into app-private document storage.
- Shows a bento-style Dex gallery, observation detail pages, per-word taxonomy explanations, alternate guesses, model metadata, detection boxes, and location maps.
- Shows a Map tab with located sightings, photo markers, RainViewer radar playback and scrubbing, and "what you might see" cloud forecasts. On Android, playback keeps radar tiles loaded between frames.
- Exports and restores complete collection backups as zip files containing the SQLite database, photos, and a readable manifest.

## Taxonomy

Cloud taxonomy is finite and hierarchical, which makes it a natural fit for a collection mechanic:

- 10 standard genera, such as Cumulus, Cirrus, Stratus, and Cumulonimbus.
- Species, such as humilis, congestus, lenticularis, and nebulosus.
- Varieties, such as undulatus, opacus, translucidus, and perlucidus.
- Supplementary features, such as mamma, virga, asperitas, fluctus, and cavum.
- Accessory clouds, such as pannus, pileus, velum, and flumen.
- Special clouds, such as noctilucent, nacreous, and flammagenitus.

A single accepted observation can unlock several taxa. For example, "Altocumulus stratiformis undulatus perlucidus with virga" contributes a genus, a species, two varieties, and a supplementary feature.

## Tech Stack

- Expo SDK 57
- React Native 0.86 and React 19
- TypeScript strict mode
- React Navigation v7 with bottom tabs and a native Dex stack
- `expo-camera`, `expo-image-picker`, `expo-image-manipulator`, `expo-file-system`, `expo-sqlite`
- `react-native-maps` for location views
- OpenRouter via the OpenAI SDK for vision classification
- Open-Meteo for keyless weather context
- JSZip plus Expo Sharing/Document Picker for backup export and restore

## Getting Started

Install dependencies:

```sh
npm install
```

Start Expo:

```sh
npm start
```

Common development commands:

```sh
npm run android
npm run ios
npm run web
npx tsc --noEmit
```

On Windows, the easiest test loop is usually `npm start` plus Expo Go on an Android device. Native camera, SQLite, location, map, and photo-library behavior should be verified on a device.

## Environment Variables

The app works without any environment variables by using the stub classifier.

To enable real vision classification, create a project-root `.env` file:

```sh
EXPO_PUBLIC_OPENROUTER_API_KEY=sk-or-v1-...
EXPO_PUBLIC_OPENROUTER_MODEL=google/gemini-3.5-flash
```

Optional variables:

```sh
# Route classifier calls through your own backend instead of OpenRouter directly.
EXPO_PUBLIC_CLASSIFIER_PROXY_URL=https://your-proxy.example.com/v1

# Force deterministic weather data for UI work.
EXPO_PUBLIC_WEATHER_PROVIDER=stub

# Used by JS to allow the Android map screen to mount.
EXPO_PUBLIC_GOOGLE_MAPS_API_KEY=...
```

Android also needs the same Google Maps key exposed to the native manifest as `com.google.android.geo.API_KEY`; otherwise Google Maps can crash before JavaScript can handle the error. Without that setup, Sky Sight keeps saving sighting locations but shows a map-unavailable placeholder.

If markers and the Google logo appear over a blank background, check Logcat for `Google Maps Android API: Authorization failure`. A key can be present in both `.env` and the manifest while Google still rejects it. In the key's Google Cloud project:

- Enable **Maps SDK for Android** and verify the project's billing is active.
- Allow **Maps SDK for Android** in the key's API restrictions.
- For Android application restrictions, register `com.anonymous.skysight` with the SHA-1 of the certificate that signed the installed APK. The current local debug and release builds both use `android/app/debug.keystore`; read its SHA-1 with `keytool -list -v -keystore android/app/debug.keystore -alias androiddebugkey -storepass android`.

See [Google's Maps SDK setup guide](https://developers.google.com/maps/documentation/android-sdk/start). Fixing access for the existing key does not require reinstalling the app. Changing the key in `.env` requires a new native build because Google reads it from the manifest.

### Security Note

`EXPO_PUBLIC_*` values are inlined into the JavaScript bundle and are extractable from a shipped app. The OpenRouter key setup is for local development only. Before TestFlight, Play internal testing, or any public release, route classifier requests through a backend proxy that keeps the real provider key server-side.

## Project Layout

```text
data/
  taxonomy.json              WMO cloud taxonomy as app data
  achievements.json          Achievement definitions
src/
  classification/            Classifier interface, stub, OpenRouter VLM, prompt and parse helpers
  components/                Result panels, image boxes, map picker, prediction cards, drawers
  navigation/                Typed tab and Dex-stack route params
  screens/                   Dex, observation detail, guide, map, and camera screens
  storage/                   SQLite collection store and backup/restore logic
  taxonomy/                  Types, lookup helpers, validation, rarity, formatting
  utils/                     Time, EXIF, and geo helpers
  weather/                   Open-Meteo provider, radar helpers, cloud forecast rules
App.tsx                      Navigation root and collection initialization
```

## Architecture Notes

The UI imports `classifier` from `src/classification` and does not know which provider is active. That keeps the app usable with a stub classifier and allows model/provider changes in one place.

`validateObservation` in `src/taxonomy` is the trust gate for model output. OpenRouter JSON mode improves parseability, but it does not prove taxonomic correctness. Every candidate is checked against the local atlas data; invalid genus, species, variety, feature, or accessory combinations are dropped.

Special clouds are represented in `taxonomy.special_clouds`, not `taxonomy.genera`. Shared helpers such as `validateObservation`, `observationToTaxa`, `describeObservation`, and `formatObservation` handle the genus-versus-special distinction.

Tab screens stay mounted, so collection reads use `useFocusEffect` where the UI needs fresh data after switching tabs.

## Collection Storage and Backups

The user's dex is local-first and app-private:

- SQLite database: `Paths.document/SQLite/skysight.db`
- Persisted photos: `Paths.document/photos/`

There is no server copy of the collection. The Dex screen includes export and restore controls; export creates a zip with the database, persisted photos, and `manifest.json`.

Be careful when testing native builds. Commands such as `adb uninstall`, `pm clear`, restoring a backup, deleting app document paths, changing application IDs, or installing a differently signed APK over an existing app can erase or orphan the collection. Export a backup before any destructive device action.

## Data Attribution

Taxonomy data is adapted from the [WMO International Cloud Atlas](https://cloudatlas.wmo.int/), including the 2017 additions such as asperitas, volutus, fluctus, cavum, murus, cauda, and flumen.

Weather forecast context is provided by [Open-Meteo](https://open-meteo.com/) when the default weather provider is active.
