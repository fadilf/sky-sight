import * as SecureStore from "expo-secure-store";

/**
 * Which classifier to use. On-device is the default; the user can opt into their own OpenRouter
 * key and model. The key lives in the platform keystore (expo-secure-store) and is never logged.
 */
export interface ClassifierSettings {
  useOpenRouter: boolean;
  apiKey: string;
  model: string;
}

export const DEFAULT_OPENROUTER_MODEL = "google/gemini-3.8-flash";

const KEYS = {
  useOpenRouter: "classifier.useOpenRouter",
  apiKey: "classifier.openRouterApiKey",
  model: "classifier.openRouterModel",
} as const;

export async function getClassifierSettings(): Promise<ClassifierSettings> {
  const [use, key, model] = await Promise.all([
    SecureStore.getItemAsync(KEYS.useOpenRouter),
    SecureStore.getItemAsync(KEYS.apiKey),
    SecureStore.getItemAsync(KEYS.model),
  ]);
  return {
    useOpenRouter: use === "true",
    apiKey: key ?? "",
    model: model?.trim() || DEFAULT_OPENROUTER_MODEL,
  };
}

export async function saveClassifierSettings(s: ClassifierSettings): Promise<void> {
  await SecureStore.setItemAsync(KEYS.useOpenRouter, s.useOpenRouter ? "true" : "false");
  if (s.apiKey.trim()) await SecureStore.setItemAsync(KEYS.apiKey, s.apiKey.trim());
  else await SecureStore.deleteItemAsync(KEYS.apiKey);
  await SecureStore.setItemAsync(KEYS.model, s.model.trim() || DEFAULT_OPENROUTER_MODEL);
}
