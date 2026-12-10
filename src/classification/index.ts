import { readyManifest, readyModelDir } from "../models/modelStore";
import { getClassifierSettings } from "../settings/classifierSettings";
import { createOnDeviceClassifier, isOnDeviceSupported } from "./ondevice";
import { StubClassifier } from "./stub";
import type { Classifier } from "./types";
import { VlmClassifier } from "./vlm";

export * from "./types";

/** Thrown when on-device identification is selected but the model files haven't been downloaded. */
export class ModelsNotReadyError extends Error {
  constructor() {
    super("The on-device cloud models haven't been downloaded yet.");
    this.name = "ModelsNotReadyError";
  }
}

/**
 * Single place to choose the classifier, in order:
 *  1. OpenRouter with the user's own key + model, when they turned it on in Settings.
 *  2. On-device models (Android), once downloaded.
 *  3. Development fallbacks: EXPO_PUBLIC_OPENROUTER_API_KEY from .env, else the deterministic stub
 *     (only where on-device isn't supported — on Android a missing download raises ModelsNotReadyError
 *     so the user is sent to Settings instead of seeing fake results).
 *
 * SECURITY: EXPO_PUBLIC_* env vars are inlined into the JS bundle at build time and are extractable
 * from a shipped app; the .env key is for development only. The user's own key from Settings is
 * kept in the platform keystore. EXPO_PUBLIC_CLASSIFIER_PROXY_URL still overrides the base URL.
 */
const envKey = process.env.EXPO_PUBLIC_OPENROUTER_API_KEY;
const envModel = process.env.EXPO_PUBLIC_OPENROUTER_MODEL ?? "google/gemini-3.8-flash";
const proxyURL = process.env.EXPO_PUBLIC_CLASSIFIER_PROXY_URL;

export async function getClassifier(): Promise<Classifier> {
  const settings = await getClassifierSettings();
  let chosen: Classifier | null = null;
  if (settings.useOpenRouter && settings.apiKey) {
    chosen = new VlmClassifier(settings.apiKey, settings.model, proxyURL);
  } else if (isOnDeviceSupported()) {
    const dir = readyModelDir();
    const manifest = readyManifest();
    chosen = dir && manifest ? createOnDeviceClassifier(dir, manifest) : null;
    if (!chosen && !(__DEV__ && envKey)) throw new ModelsNotReadyError();
  }
  chosen ??= envKey ? new VlmClassifier(envKey, envModel, proxyURL) : new StubClassifier();
  if (__DEV__) console.log(`[classifier] Using ${chosen.version}${proxyURL ? ` via proxy ${proxyURL}` : ""}`);
  return chosen;
}
