import { StubClassifier } from "./stub";
import type { Classifier } from "./types";
import { VlmClassifier } from "./vlm";

export * from "./types";

/**
 * Single place to swap implementations.
 *
 * If EXPO_PUBLIC_OPENROUTER_API_KEY is set, the OpenRouter vision classifier is
 * used. Otherwise we fall back to the deterministic stub so UI work can continue
 * without an API key.
 *
 * OpenRouter is an OpenAI-compatible gateway, so switching models is just a
 * matter of changing EXPO_PUBLIC_OPENROUTER_MODEL (e.g. "google/gemini-3.5-flash",
 * "anthropic/claude-opus-4-7", "openai/gpt-5"). Pick any vision-capable slug from
 * https://openrouter.ai/models. No code change needed.
 *
 * SECURITY: EXPO_PUBLIC_* env vars are inlined into the JS bundle at build time
 * and are extractable from a shipped app. This setup is for development only.
 * Before any kind of release, route requests through a backend proxy that holds
 * the real key — set EXPO_PUBLIC_CLASSIFIER_PROXY_URL and it is used as the
 * client baseURL instead of OpenRouter directly.
 */
const apiKey = process.env.EXPO_PUBLIC_OPENROUTER_API_KEY;
const model =
  process.env.EXPO_PUBLIC_OPENROUTER_MODEL ?? "google/gemini-3.5-flash";
const proxyURL = process.env.EXPO_PUBLIC_CLASSIFIER_PROXY_URL;

export const classifier: Classifier = apiKey
  ? new VlmClassifier(apiKey, model, proxyURL)
  : new StubClassifier();

if (__DEV__) {
  console.log(
    `[classifier] Using ${classifier.version}${
      proxyURL ? ` via proxy ${proxyURL}` : ""
    }`
  );
}
