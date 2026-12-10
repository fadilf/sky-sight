import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { useEffect, useMemo, useState } from "react";
import { Alert, ScrollView, StyleSheet, Switch, TextInput, View } from "react-native";
import { isOnDeviceSupported, runSelfTest } from "../classification/ondevice";
import { PixelButton, PixelPanel, ScreenHeader, SectionHeading } from "../components/pixel";
import { Text } from "../components/RetroText";
import {
  cancelDownload,
  deleteModels,
  downloadFixtures,
  downloadModels,
  readTextFile,
  readyManifest,
  readyModelDir,
  useModelState,
} from "../models/modelStore";
import type { DexStackParamList } from "../navigation/types";
import {
  DEFAULT_OPENROUTER_MODEL,
  getClassifierSettings,
  saveClassifierSettings,
  type ClassifierSettings,
} from "../settings/classifierSettings";
import { headingFont, pixelFont, type RetroPalette } from "../theme/retro";
import { useAppTheme } from "../theme/ThemeProvider";

type Props = NativeStackScreenProps<DexStackParamList, "Settings">;

const mb = (bytes?: number) => (bytes ? `${Math.round(bytes / 1e6)} MB` : "about 135 MB");

export function SettingsScreen({ navigation }: Props) {
  const { colors } = useAppTheme();
  const s = useMemo(() => createStyles(colors), [colors]);
  const model = useModelState();
  const [settings, setSettings] = useState<ClassifierSettings | null>(null);
  const [saved, setSaved] = useState(true);
  const [selfTest, setSelfTest] = useState<string | null>(null);
  const supported = isOnDeviceSupported();

  useEffect(() => {
    void getClassifierSettings().then(setSettings);
  }, []);

  const update = (patch: Partial<ClassifierSettings>) => {
    setSettings((cur) => (cur ? { ...cur, ...patch } : cur));
    setSaved(false);
  };

  const save = async () => {
    if (!settings) return;
    if (settings.useOpenRouter && !settings.apiKey.trim()) {
      Alert.alert("API key needed", "Add your OpenRouter API key, or turn OpenRouter off to use the on-device models.");
      return;
    }
    await saveClassifierSettings(settings);
    setSaved(true);
  };

  const confirmDelete = () =>
    Alert.alert("Delete the cloud models?", "This removes the downloaded model files only. Your sightings and photos are not affected.", [
      { text: "Cancel", style: "cancel" },
      { text: "Delete models", style: "destructive", onPress: () => void deleteModels() },
    ]);

  const runTest = async () => {
    const manifest = readyManifest();
    const dir = readyModelDir();
    if (!manifest || !dir) return;
    setSelfTest("Running…");
    try {
      const fixtures = await downloadFixtures(manifest);
      const r = await runSelfTest(dir, manifest, fixtures, readTextFile);
      setSelfTest(r.summary);
    } catch (e) {
      setSelfTest(`Failed: ${(e as Error).message}`);
    }
  };

  const status =
    model.status === "ready"
      ? `Ready · ${model.version} · ${mb(model.bytes)}`
      : model.status === "downloading"
        ? `Downloading… ${Math.round((model.progress ?? 0) * 100)}%`
        : model.status === "error"
          ? `Download failed: ${model.error}`
          : `Not downloaded · ${mb(model.bytes)}`;

  return (
    <View style={s.screen}>
      <ScreenHeader title="SETTINGS" onBack={() => navigation.goBack()} />
      <ScrollView contentContainerStyle={s.content} keyboardShouldPersistTaps="handled">
        <SectionHeading label="On-device models" />
        <PixelPanel style={s.panel}>
          {supported ? (
            <>
              <Text style={s.body}>
                Clouds are identified on your phone — free, private and offline. The models need a one-time download; Wi-Fi recommended.
              </Text>
              <Text style={[s.status, model.status === "error" && { color: colors.red }]}>{status}</Text>
              {model.status === "downloading" ? (
                <>
                  <View style={s.track}>
                    <View style={[s.fill, { width: `${Math.round((model.progress ?? 0) * 100)}%` }]} />
                  </View>
                  <PixelButton label="Cancel" variant="ghost" onPress={cancelDownload} />
                </>
              ) : model.status === "ready" ? (
                <PixelButton label="Delete models" variant="ghost" onPress={confirmDelete} />
              ) : (
                <PixelButton label={model.status === "error" ? "Retry download" : "Download models"} icon="download" onPress={() => void downloadModels()} />
              )}
              {__DEV__ && model.status === "ready" ? (
                <>
                  <PixelButton label="Run model self-test" variant="ghost" onPress={() => void runTest()} />
                  {selfTest ? <Text style={s.mono}>{selfTest}</Text> : null}
                </>
              ) : null}
            </>
          ) : (
            <Text style={s.body}>On-device identification isn't available on this device yet. Add an OpenRouter key below to identify clouds.</Text>
          )}
        </PixelPanel>

        <SectionHeading label="Cloud classifier" style={s.gap} />
        <PixelPanel style={s.panel}>
          {settings ? (
            <>
              <View style={s.row}>
                <Text style={[s.body, s.flex]}>Use OpenRouter instead of the on-device models</Text>
                <Switch
                  value={settings.useOpenRouter}
                  onValueChange={(v) => update({ useOpenRouter: v })}
                  trackColor={{ true: colors.yellow, false: colors.panelLight }}
                  thumbColor={colors.paper}
                  accessibilityLabel="Use OpenRouter"
                />
              </View>
              <Text style={s.label}>OpenRouter API key</Text>
              <TextInput
                style={s.input}
                value={settings.apiKey}
                onChangeText={(apiKey) => update({ apiKey })}
                placeholder="sk-or-…"
                placeholderTextColor={colors.muted}
                secureTextEntry
                autoCapitalize="none"
                autoCorrect={false}
                accessibilityLabel="OpenRouter API key"
              />
              <Text style={s.label}>Model</Text>
              <TextInput
                style={s.input}
                value={settings.model}
                onChangeText={(m) => update({ model: m })}
                placeholder={DEFAULT_OPENROUTER_MODEL}
                placeholderTextColor={colors.muted}
                autoCapitalize="none"
                autoCorrect={false}
                accessibilityLabel="OpenRouter model"
              />
              <Text style={s.hint}>
                Your key is stored in this phone's secure keystore. Photos are sent to OpenRouter and the model you choose; usage is billed to your account.
              </Text>
              <PixelButton label={saved ? "Saved" : "Save"} disabled={saved} onPress={() => void save()} />
            </>
          ) : null}
        </PixelPanel>
      </ScrollView>
    </View>
  );
}

const createStyles = (c: RetroPalette) =>
  StyleSheet.create({
    screen: { flex: 1, backgroundColor: c.background },
    content: { padding: 16, paddingBottom: 48 },
    panel: { padding: 14, gap: 12, marginTop: 10 },
    gap: { marginTop: 24 },
    row: { flexDirection: "row", alignItems: "center", gap: 12 },
    flex: { flex: 1 },
    body: { ...pixelFont, color: c.paper, fontSize: 15, lineHeight: 20 },
    status: { ...headingFont, color: c.yellow, fontSize: 12, letterSpacing: 1 },
    label: { ...headingFont, color: c.muted, fontSize: 11, letterSpacing: 1 },
    hint: { ...pixelFont, color: c.muted, fontSize: 13, lineHeight: 18 },
    mono: { color: c.paper, fontSize: 12, fontFamily: "monospace" },
    input: {
      ...pixelFont,
      color: c.paper,
      fontSize: 15,
      borderWidth: 3,
      borderColor: c.ink,
      backgroundColor: c.background,
      paddingHorizontal: 10,
      paddingVertical: 8,
    },
    track: { height: 12, borderWidth: 2, borderColor: c.ink, backgroundColor: c.background },
    fill: { height: "100%", backgroundColor: c.yellow },
  });
