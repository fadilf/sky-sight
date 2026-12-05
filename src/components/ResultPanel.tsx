import { useMemo, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from "react-native";
import type {
  SceneAnalysis,
  VariantCluster,
  WeatherContext,
} from "../classification/types";
import { formatObservation, observationRarity } from "../taxonomy";
import { headingFont, type RetroPalette } from "../theme/retro";
import { useAppTheme } from "../theme/ThemeProvider";
import {
  boxColor,
  isNotableRarity,
  newTaxaFor,
  OutlineButton,
  percent,
  PhotoTag,
  PhotoWithBoxes,
  PixelCheckbox,
  prettyModel,
  SegmentBar,
  weatherChips,
  type PhotoBox,
} from "./capture/shared";
import { PixelIcon } from "./PixelIcon";
import { PixelButton, ScreenHeader, Tag } from "./pixel";
import { Text } from "./RetroText";

export interface ResultPanelProps {
  photoUris: string[];
  result: SceneAnalysis | { error: string };
  /** Priors fed to the classifier, or null when none were available. */
  context?: WeatherContext | null;
  /**
   * Dex taxon keys (see taxonKey) collected before this capture, for flagging
   * taxa new to the collection. Omitted (lookup failed) hides the "new" tags.
   */
  collectedKeys?: Set<string>;
  /** True while the selected clusters are being written to the dex. */
  saving?: boolean;
  onAdd: (clusters: VariantCluster[]) => void;
  /** Back to the camera, keeping the photo tray. */
  onBack: () => void;
  /** Drop the result and the photo tray. */
  onDiscard: () => void;
  /** Re-run the analysis (shown on error). */
  onRetry?: () => void;
}

/** Results of one analysis: every cluster boxed on the photo + a card each. */
export function ResultPanel({
  photoUris,
  result,
  context,
  collectedKeys,
  saving = false,
  onAdd,
  onBack,
  onDiscard,
  onRetry,
}: ResultPanelProps) {
  const { colors } = useAppTheme();
  const s = useMemo(() => createStyles(colors), [colors]);
  const { width } = useWindowDimensions();
  const isScene = "clusters" in result;
  const clusters = isScene ? result.clusters : [];
  const [unchecked, setUnchecked] = useState<Set<string>>(new Set());
  const [page, setPage] = useState(0);
  const [weatherOpen, setWeatherOpen] = useState(false);

  const checked = clusters.filter((c) => !unchecked.has(c.letter));
  const toggle = (letter: string) =>
    setUnchecked((prev) => {
      const next = new Set(prev);
      if (next.has(letter)) next.delete(letter);
      else next.add(letter);
      return next;
    });

  const title = !isScene
    ? "Analysis failed"
    : clusters.length === 0
      ? "No clouds found"
      : `${clusters.length} cloud${clusters.length === 1 ? "" : "s"} found`;

  // Frame spans the 16px page gutters, minus its own 3px border each side.
  const frameW = width - 32 - 6;
  const frameH = Math.round(frameW * 1.03);

  const boxesFor = (photoIndex: number): PhotoBox[] =>
    clusters.flatMap((c, ci) =>
      c.detections
        .filter((d) => d.photoIndex === photoIndex)
        .map((d) => ({ box: d.box, letter: c.letter, color: boxColor(colors, ci) }))
    );

  const onPageScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const i = Math.round(e.nativeEvent.contentOffset.x / frameW);
    if (i !== page) setPage(i);
  };

  const chips = context ? weatherChips(context) : [];
  const cloudChip = chips.find((c) => c.startsWith("Cloud"));
  const otherChips = chips.filter((c) => c !== cloudChip);

  return (
    <View style={s.page}>
      <ScreenHeader title={title} onBack={onBack} />
      <ScrollView contentContainerStyle={s.scroll} showsVerticalScrollIndicator={false}>
        {photoUris.length > 0 ? (
          <View style={s.frame}>
            <ScrollView
              horizontal
              pagingEnabled
              showsHorizontalScrollIndicator={false}
              onMomentumScrollEnd={onPageScroll}
              scrollEnabled={photoUris.length > 1}
            >
              {photoUris.map((uri, i) => (
                <PhotoWithBoxes
                  key={uri}
                  uri={uri}
                  width={frameW}
                  height={frameH}
                  boxes={boxesFor(i)}
                  accessibilityLabel={`Photo ${i + 1} of ${photoUris.length}${
                    clusters.length > 0
                      ? `, clouds marked ${clusters.map((c) => c.letter).join(", ")}`
                      : ""
                  }`}
                />
              ))}
            </ScrollView>
            {photoUris.length > 1 ? (
              <PhotoTag
                label={`${page + 1} / ${photoUris.length}${page < photoUris.length - 1 ? " ›" : ""}`}
                style={{ right: 8, bottom: 8 }}
              />
            ) : null}
          </View>
        ) : null}

        {isScene && result.shapeResemblance ? (
          <Text style={s.shape}>✦ Looks like {result.shapeResemblance.replace(/\.$/, "")}.</Text>
        ) : null}

        {!isScene ? (
          <View style={s.emptyBlock}>
            <Text style={s.error}>{result.error}</Text>
            {onRetry ? <PixelButton label="Try again" onPress={onRetry} /> : null}
          </View>
        ) : clusters.length === 0 ? (
          <View style={s.emptyBlock}>
            <PixelIcon name="cloud" size={48} color={colors.panelLight} />
            <Text style={s.emptyText}>
              No clouds could be identified with enough confidence (70%+). Try
              a wider shot with more sky in frame.
            </Text>
          </View>
        ) : (
          clusters.map((cluster, ci) => (
            <ClusterCard
              key={cluster.letter}
              cluster={cluster}
              color={boxColor(colors, ci)}
              collectedKeys={collectedKeys}
              checked={!unchecked.has(cluster.letter)}
              onToggle={() => toggle(cluster.letter)}
              colors={colors}
              s={s}
            />
          ))
        )}

        {isScene ? (
          context && chips.length > 0 ? (
            <Pressable
              onPress={() => setWeatherOpen((v) => !v)}
              accessibilityRole="button"
              accessibilityState={{ expanded: weatherOpen }}
              accessibilityLabel="Weather at capture"
              style={s.weatherRow}
            >
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                <Text style={[s.weatherSummary, { flex: 1 }]}>
                  WEATHER AT CAPTURE{cloudChip ? ` · ${cloudChip.replace("Cloud L/M/H ", "CLOUD ")}` : ""}
                </Text>
                <PixelIcon
                  name={weatherOpen ? "chevron-up" : "chevron-down"}
                  size={16}
                  color={colors.muted}
                />
              </View>
              {weatherOpen ? (
                <Text style={s.weatherDetail}>
                  {(otherChips.length > 0 ? otherChips : chips).join(" · ")}
                </Text>
              ) : null}
            </Pressable>
          ) : (
            <View style={s.weatherRow}>
              <Text style={s.weatherSummary}>WEATHER AT CAPTURE · NOT USED</Text>
            </View>
          )
        ) : null}

        {isScene ? (
          <Text style={s.footnote}>
            Identified by {prettyModel(result.modelVersion)} ·{" "}
            {(result.durationMs / 1000).toFixed(1)} s
          </Text>
        ) : null}
      </ScrollView>

      <View style={s.footer}>
        <OutlineButton
          label="Discard"
          onPress={onDiscard}
          disabled={saving}
          style={{ width: 110 }}
          accessibilityLabel="Discard these results and photos"
        />
        {clusters.length > 0 ? (
          <View style={{ flex: 1 }}>
            <PixelButton
              label={saving ? "Adding…" : `Add ${checked.length} to Dex`}
              onPress={() => onAdd(checked)}
              disabled={saving || checked.length === 0}
            />
            {saving ? (
              <ActivityIndicator
                style={StyleSheet.absoluteFill}
                color={colors.ink}
                pointerEvents="none"
              />
            ) : null}
          </View>
        ) : (
          <PixelButton label="Retake" onPress={onBack} style={{ flex: 1 }} />
        )}
      </View>
    </View>
  );
}

function ClusterCard({
  cluster,
  color,
  collectedKeys,
  checked,
  onToggle,
  colors,
  s,
}: {
  cluster: VariantCluster;
  color: string;
  collectedKeys?: Set<string>;
  checked: boolean;
  onToggle: () => void;
  colors: RetroPalette;
  s: ReturnType<typeof createStyles>;
}) {
  const [top, runnerUp] = cluster.guesses;
  const name = formatObservation(top.observation);
  const rarity = observationRarity(top.observation);
  const newTaxa = newTaxaFor(top.observation, collectedKeys);
  const isNew = newTaxa.length > 0;

  return (
    <View style={[s.card, isNew && { borderColor: color }]}>
      <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 10 }}>
        <View style={[s.badge, { backgroundColor: color }]}>
          <Text style={s.badgeText}>{cluster.letter}</Text>
        </View>
        <View style={{ flex: 1, minWidth: 0, gap: 6 }}>
          <Text style={s.name}>{name.toUpperCase()}</Text>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <SegmentBar
              value={top.confidence}
              color={color}
              width={110}
              label={`${percent(top.confidence)} confidence`}
            />
            <Text style={s.conf}>{percent(top.confidence)}</Text>
          </View>
        </View>
        <PixelCheckbox
          checked={checked}
          onToggle={onToggle}
          label="Add"
          accessibilityLabel={`Add ${cluster.letter}, ${name}, to Dex`}
        />
      </View>

      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
        {isNew ? (
          <Tag
            tone="new"
            label={`+ New: ${newTaxa.map((t) => t.name.toLowerCase()).join(", ")}`}
          />
        ) : null}
        {rarity ? (
          <Tag tone={isNotableRarity(rarity.id) ? "rare" : "muted"} label={rarity.label} />
        ) : null}
        {collectedKeys && !isNew ? <Tag tone="muted" label="Already in Dex" /> : null}
      </View>

      {top.reasoning ? <Text style={s.desc}>{top.reasoning}</Text> : null}

      {runnerUp ? (
        <Text style={s.runnerUp}>
          Runner-up:{" "}
          <Text style={{ color: colors.white }}>
            {formatObservation(runnerUp.observation)} · {percent(runnerUp.confidence)}
          </Text>
        </Text>
      ) : null}
    </View>
  );
}

const createStyles = (c: RetroPalette) =>
  StyleSheet.create({
    page: { ...StyleSheet.absoluteFill, backgroundColor: c.background },
    scroll: { padding: 16, gap: 14, paddingBottom: 24 },
    frame: {
      borderWidth: 3,
      borderColor: c.ink,
      shadowColor: c.ink,
      shadowOffset: { width: 4, height: 4 },
      shadowOpacity: 1,
      shadowRadius: 0,
      elevation: 5,
      backgroundColor: c.panel,
    },
    shape: { fontSize: 13, fontStyle: "italic", color: c.muted },
    card: {
      padding: 12,
      gap: 10,
      backgroundColor: c.panel,
      borderWidth: 3,
      borderColor: c.ink,
      shadowColor: c.ink,
      shadowOffset: { width: 4, height: 4 },
      shadowOpacity: 1,
      shadowRadius: 0,
      elevation: 5,
    },
    badge: { width: 28, height: 28, alignItems: "center", justifyContent: "center" },
    badgeText: { fontFamily: headingFont.fontFamily, fontSize: 14, color: c.ink },
    name: {
      fontFamily: headingFont.fontFamily,
      fontSize: 14,
      lineHeight: 18,
      letterSpacing: 1,
      color: c.paper,
    },
    conf: { fontSize: 12, color: c.muted },
    desc: { fontSize: 13, lineHeight: 19, color: c.white },
    runnerUp: {
      paddingTop: 8,
      borderTopWidth: 2,
      borderStyle: "dashed",
      borderColor: c.panelLight,
      fontSize: 12,
      color: c.muted,
    },
    weatherRow: { paddingHorizontal: 12, paddingVertical: 10, borderWidth: 2, borderColor: c.panel, minHeight: 44, justifyContent: "center" },
    weatherSummary: {
      fontFamily: headingFont.fontFamily,
      fontSize: 11,
      letterSpacing: 1,
      color: c.muted,
    },
    weatherDetail: { marginTop: 8, fontSize: 12, color: c.white },
    footnote: { fontSize: 11, color: c.muted },
    emptyBlock: { alignItems: "center", paddingVertical: 32, gap: 16 },
    emptyText: { fontSize: 14, lineHeight: 20, color: c.muted, textAlign: "center", paddingHorizontal: 16 },
    error: { fontSize: 14, lineHeight: 20, color: c.red, textAlign: "center" },
    footer: {
      flexDirection: "row",
      gap: 10,
      paddingHorizontal: 16,
      paddingVertical: 12,
      backgroundColor: c.background,
      borderTopWidth: 3,
      borderColor: c.ink,
    },
  });
