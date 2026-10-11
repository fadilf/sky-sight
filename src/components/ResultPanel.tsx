import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { classifier } from "../classification";
import type {
  BoundingBox,
  SceneAnalysis,
  VariantCluster,
  WeatherContext,
} from "../classification/types";
import {
  describeObservation,
  formatObservation,
  observationRarity,
  taxonKey,
} from "../taxonomy";
import type { Observation, RarityId } from "../taxonomy/types";
import { headingFont, pixelButton, pixelFont, pixelPanel, RETRO } from "../theme/retro";
import { usePaletteStyleRefresh } from "../theme/ThemeProvider";
import { BoxedImage } from "./BoxedImage";
import { PixelIcon } from "./PixelIcon";
import { Text } from "./RetroText";

export interface ResultPanelProps {
  photoUris: string[];
  result: SceneAnalysis | "pending" | { error: string };
  /**
   * `undefined` while the weather lookup is in progress; otherwise the priors
   * fed to the classifier, or null when none were available.
   */
  context?: WeatherContext | null;
  /**
   * Dex taxon keys (see taxonKey) collected before this capture. When provided,
   * each variant's top guess is checked against it to flag taxa new to the
   * collection. Omitted (e.g. the lookup failed) hides the "new" indicator.
   */
  collectedKeys?: Set<string>;
  /** Cluster letters already added to the dex this session — shown as done. */
  addedLetters?: Set<string>;
  onAddVariant: (cluster: VariantCluster) => void;
  onDiscard: () => void;
}

export function ResultPanel({
  photoUris,
  result,
  context,
  collectedKeys,
  addedLetters,
  onAddVariant,
  onDiscard,
}: ResultPanelProps) {
  usePaletteStyleRefresh(() => { styles = createStyles(); });
  const insets = useSafeAreaInsets();
  const pending = result === "pending";
  const isScene = typeof result === "object" && "clusters" in result;
  const count = isScene ? result.clusters.length : 0;

  return (
    <View style={[styles.page, { paddingTop: insets.top }]}>
      <View style={styles.header}>
        <Pressable onPress={onDiscard} hitSlop={10} style={styles.backButton}>
          <PixelIcon name="chevron-left" size={24} color="#e6edf7" />
        </Pressable>
        <Text style={styles.headerTitle}>
          {pending
            ? "Analyzing sky"
            : isScene
              ? `${count} variant${count === 1 ? "" : "s"} found`
              : "Identification"}
        </Text>
        <View style={styles.backButton} />
      </View>

      <ScrollView
        contentContainerStyle={styles.scroll}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.metaRow}>
          <Text style={styles.modelLabel}>
            {isScene ? `Model: ${result.modelVersion}` : `Model: ${classifier.version}`}
          </Text>
          {isScene ? <Text style={styles.duration}>{result.durationMs} ms</Text> : null}
        </View>

        {isScene && result.shapeResemblance ? (
          <View style={styles.shapeBlock}>
            <PixelIcon name="sparkles" size={12} color="#e0b15a" />
            <Text style={styles.shapeText}>
              That sky looks like {result.shapeResemblance}.
            </Text>
          </View>
        ) : null}

        <WeatherPriors context={context} />

        {pending ? (
          <View style={styles.pendingBlock}>
            <ActivityIndicator size="large" color="#5a86d4" />
            <Text style={styles.pending}>Detecting and identifying clouds…</Text>
          </View>
        ) : "error" in result ? (
          <Text style={styles.error}>{result.error}</Text>
        ) : result.clusters.length === 0 ? (
          <View style={styles.emptyBlock}>
            <PixelIcon name="cloud" size={48} color="#3a4a66" />
            <Text style={styles.emptyText}>
              No clouds could be identified with enough confidence (70%+).
            </Text>
          </View>
        ) : (
          result.clusters.map((cluster) => (
            <VariantCard
              key={cluster.letter}
              cluster={cluster}
              photoUris={photoUris}
              collectedKeys={collectedKeys}
              added={addedLetters?.has(cluster.letter) ?? false}
              onAdd={() => onAddVariant(cluster)}
            />
          ))
        )}
      </ScrollView>

      <View style={[styles.footer, { paddingBottom: insets.bottom + 12 }]}>
        <Pressable
          style={({ pressed }) => [
            styles.discardButton,
            pressed && styles.buttonPressed,
          ]}
          onPress={onDiscard}
        >
          <Text style={styles.discardButtonText}>
            {addedLetters && addedLetters.size > 0 ? "Done" : "Discard"}
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

/** Photo positions this cluster appears in (sorted), each with its boxes. */
function boxesByPhoto(
  cluster: VariantCluster
): { photoIndex: number; boxes: BoundingBox[] }[] {
  const map = new Map<number, BoundingBox[]>();
  for (const d of cluster.detections) {
    const list = map.get(d.photoIndex) ?? [];
    list.push(d.box);
    map.set(d.photoIndex, list);
  }
  return [...map.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([photoIndex, boxes]) => ({ photoIndex, boxes }));
}

function VariantCard({
  cluster,
  photoUris,
  collectedKeys,
  added,
  onAdd,
}: {
  cluster: VariantCluster;
  photoUris: string[];
  collectedKeys?: Set<string>;
  added: boolean;
  onAdd: () => void;
}) {
  const { width } = useWindowDimensions();
  // Card spans the scroll padding (20 each side); tiles fill the card width.
  const tile = width - 40 - 28; // minus card horizontal padding (14 each side)
  const [top, ...alternates] = cluster.guesses;
  const photos = boxesByPhoto(cluster);
  // No boxes? still show the first photo so the card isn't imageless.
  const strip =
    photos.length > 0
      ? photos
      : [{ photoIndex: 0, boxes: [] as BoundingBox[] }];

  return (
    <View style={styles.card}>
      <View style={styles.cardHeader}>
        <View style={styles.letterPill}>
          <Text style={styles.letterPillText}>{cluster.letter}</Text>
        </View>
        <View style={styles.cardHeaderText}>
          <Text style={styles.observation}>
            {formatObservation(top.observation)}
          </Text>
          <Text style={styles.confidence}>
            {Math.round(top.confidence * 100)}% confidence
          </Text>
        </View>
      </View>

      <ScrollView
        horizontal
        pagingEnabled={strip.length > 1}
        showsHorizontalScrollIndicator={false}
        style={styles.strip}
      >
        {strip.map(({ photoIndex, boxes }) => {
          const uri = photoUris[photoIndex];
          if (!uri) return null;
          return (
            <View key={photoIndex} style={{ width: tile }}>
              <BoxedImage
                uri={uri}
                boxes={boxes}
                width={tile}
                height={tile}
                label={cluster.letter}
                borderRadius={10}
              />
              {strip.length > 1 ? (
                <View style={styles.photoCounter}>
                  <Text style={styles.photoCounterText}>Photo {photoIndex + 1}</Text>
                </View>
              ) : null}
            </View>
          );
        })}
      </ScrollView>

      <BadgeRow observation={top.observation} collectedKeys={collectedKeys} />

      {top.reasoning ? (
        <Text style={styles.reasoning}>{top.reasoning}</Text>
      ) : null}

      {alternates.length > 0 ? (
        <View style={styles.alternatesBlock}>
          <Text style={styles.label}>Other guesses</Text>
          {alternates.map((c, i) => (
            <View key={i} style={styles.altRow}>
              <Text style={styles.altObservation}>
                {formatObservation(c.observation)}
              </Text>
              <Text style={styles.altConfidence}>
                {Math.round(c.confidence * 100)}%
              </Text>
            </View>
          ))}
        </View>
      ) : null}

      <Pressable
        disabled={added}
        style={({ pressed }) => [
          styles.addButton,
          added && styles.addedButton,
          pressed && !added && styles.buttonPressed,
        ]}
        onPress={onAdd}
      >
        {added ? (
          <View style={styles.addedRow}>
            <PixelIcon name="checkbox-on" size={24} color="#5ad48a" />
            <Text style={styles.addedButtonText}>Added to Dex</Text>
          </View>
        ) : (
          <Text style={styles.addButtonText}>Add to Dex</Text>
        )}
      </Pressable>
    </View>
  );
}

/**
 * Rarity tier and "new to your Dex" flags for a variant's top guess. Rarity
 * comes from the WMO taxonomy (the rarest component); newness from the
 * pre-capture dex snapshot.
 */
function BadgeRow({
  observation,
  collectedKeys,
}: {
  observation: Observation;
  collectedKeys?: Set<string>;
}) {
  const rarity = observationRarity(observation);
  const components = describeObservation(observation);
  const newTaxa = collectedKeys
    ? components.filter((t) => !collectedKeys.has(taxonKey(t.kind, t.id)))
    : [];
  const isNew = newTaxa.length > 0;
  const allNew = isNew && newTaxa.length === components.length;

  if (!rarity && !isNew) return null;

  return (
    <View style={styles.badgeArea}>
      <View style={styles.badgeRow}>
        {isNew ? (
          <View style={[styles.badge, styles.newBadge]}>
            <PixelIcon name="plus-box" size={12} color="#0b1220" />
            <Text style={styles.newBadgeText}>New to Dex</Text>
          </View>
        ) : null}
        {rarity ? (
          <View style={[styles.badge, { backgroundColor: rarityColor(rarity.id) }]}>
            <Text style={styles.rarityBadgeText}>{rarity.label}</Text>
          </View>
        ) : null}
      </View>
      {isNew && !allNew ? (
        <Text style={styles.newDetail}>
          New: {newTaxa.map((t) => t.name).join(", ")}
        </Text>
      ) : null}
    </View>
  );
}

/** Background color for a rarity pill, escalating common → legendary. */
function rarityColor(id: RarityId): string {
  switch (id) {
    case "common":
      return "#3a4a66";
    case "uncommon":
      return "#3f7d57";
    case "rare":
      return "#3f6dc4";
    case "very_rare":
      return "#8a5bd0";
    case "legendary":
      return "#d99a2b";
  }
}

/**
 * Compact read-out of the meteorological priors handed to the classifier.
 * `undefined` means the lookup has not completed; only `null` means the photo
 * was classified without weather priors.
 */
function WeatherPriors({ context }: { context?: WeatherContext | null }) {
  if (context === undefined) {
    return <Text style={styles.priorsEmpty}>Looking up weather priors…</Text>;
  }
  if (context === null) {
    return (
      <Text style={styles.priorsEmpty}>Classified from photo only — no weather priors</Text>
    );
  }

  const chips: string[] = [];
  const cc = context.cloudCoverByLayer;
  if (cc && (cc.low != null || cc.mid != null || cc.high != null)) {
    chips.push(`Cloud L/M/H ${fmt(cc.low)}/${fmt(cc.mid)}/${fmt(cc.high)}%`);
  }
  if (context.capeJkg != null) chips.push(`CAPE ${Math.round(context.capeJkg)} J/kg`);
  if (context.liftedIndex != null) chips.push(`LI ${context.liftedIndex}`);
  if (context.surfaceWindKt != null) chips.push(`Wind ${Math.round(context.surfaceWindKt)} kt`);
  if (context.sunAltitudeDeg != null) chips.push(`Sun ${Math.round(context.sunAltitudeDeg)}°`);

  if (chips.length === 0) {
    return (
      <Text style={styles.priorsEmpty}>Classified from photo only — no weather priors</Text>
    );
  }

  return (
    <View style={styles.priorsBlock}>
      <Text style={styles.label}>Weather priors</Text>
      <View style={styles.priorsChips}>
        {chips.map((c) => (
          <View key={c} style={styles.chip}>
            <Text style={styles.chipText}>{c}</Text>
          </View>
        ))}
      </View>
    </View>
  );
}

const fmt = (n?: number): string => (n == null ? "–" : String(Math.round(n)));

const createStyles = () => StyleSheet.create({
  page: {
    ...StyleSheet.absoluteFill,
    backgroundColor: RETRO.background,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  backButton: { width: 32, alignItems: "flex-start" },
  headerTitle: { ...headingFont, color: RETRO.paper, fontSize: 15, fontWeight: "900", textTransform: "uppercase" },
  scroll: { paddingHorizontal: 20, paddingBottom: 16 },
  metaRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 10,
  },
  modelLabel: {
    ...pixelFont,
    color: RETRO.yellow,
    fontSize: 11,
    letterSpacing: 0.5,
  },
  duration: {
    ...pixelFont,
    color: RETRO.muted,
    fontSize: 11,
  },
  priorsBlock: {
    marginBottom: 14,
  },
  priorsChips: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
  },
  chip: {
    backgroundColor: RETRO.panelLight,
    borderRadius: 1,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderWidth: 1,
    borderColor: RETRO.ink,
  },
  chipText: {
    ...pixelFont,
    color: RETRO.paper,
    fontSize: 12,
  },
  priorsEmpty: {
    ...pixelFont,
    color: RETRO.muted,
    fontSize: 12,
    marginBottom: 14,
  },
  card: {
    ...pixelPanel,
    backgroundColor: RETRO.panel,
    padding: 14,
    marginBottom: 16,
  },
  cardHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    marginBottom: 12,
  },
  letterPill: {
    width: 34,
    height: 34,
    borderRadius: 2,
    borderWidth: 3,
    borderColor: RETRO.ink,
    backgroundColor: RETRO.green,
    alignItems: "center",
    justifyContent: "center",
  },
  letterPillText: {
    ...pixelFont,
    color: RETRO.ink,
    fontSize: 17,
    fontWeight: "800",
  },
  cardHeaderText: {
    flex: 1,
  },
  observation: {
    ...headingFont,
    color: RETRO.paper,
    fontSize: 16,
    fontWeight: "900",
  },
  confidence: {
    ...pixelFont,
    color: RETRO.yellow,
    fontSize: 13,
    marginTop: 2,
  },
  strip: {
    marginBottom: 10,
  },
  photoCounter: {
    position: "absolute",
    bottom: 8,
    right: 8,
    backgroundColor: "rgba(11,18,32,0.7)",
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 1,
    borderWidth: 2,
    borderColor: RETRO.ink,
  },
  photoCounterText: {
    ...pixelFont,
    color: RETRO.paper,
    fontSize: 11,
    fontWeight: "600",
  },
  label: {
    ...pixelFont,
    color: RETRO.sky,
    fontSize: 11,
    letterSpacing: 1,
    textTransform: "uppercase",
    marginBottom: 6,
  },
  reasoning: {
    ...pixelFont,
    color: RETRO.paper,
    fontSize: 13,
    marginTop: 8,
    lineHeight: 18,
  },
  badgeArea: {
    marginTop: 8,
  },
  badgeRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
  },
  badge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    borderRadius: 1,
    borderWidth: 2,
    borderColor: RETRO.ink,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  newBadge: {
    backgroundColor: RETRO.green,
  },
  newBadgeText: {
    ...pixelFont,
    color: RETRO.ink,
    fontSize: 12,
    fontWeight: "700",
  },
  rarityBadgeText: {
    ...pixelFont,
    color: RETRO.white,
    fontSize: 12,
    fontWeight: "700",
  },
  newDetail: {
    ...pixelFont,
    color: RETRO.muted,
    fontSize: 12,
    marginTop: 6,
  },
  shapeBlock: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginBottom: 14,
    backgroundColor: RETRO.panelLight,
    borderRadius: 1,
    borderWidth: 2,
    borderColor: RETRO.yellow,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  shapeText: {
    ...pixelFont,
    color: RETRO.yellow,
    fontSize: 13,
    flex: 1,
  },
  alternatesBlock: {
    marginTop: 12,
    paddingTop: 10,
    borderTopWidth: 2,
    borderColor: RETRO.ink,
  },
  altRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    paddingVertical: 5,
  },
  altObservation: {
    ...pixelFont,
    color: RETRO.paper,
    fontSize: 14,
    flex: 1,
  },
  altConfidence: {
    ...pixelFont,
    color: RETRO.muted,
    fontSize: 13,
  },
  pendingBlock: {
    alignItems: "center",
    paddingVertical: 48,
    gap: 16,
  },
  pending: {
    ...pixelFont,
    color: RETRO.muted,
    fontSize: 14,
    textAlign: "center",
  },
  emptyBlock: {
    alignItems: "center",
    paddingVertical: 40,
    gap: 12,
  },
  emptyText: {
    ...pixelFont,
    color: RETRO.muted,
    fontSize: 14,
    textAlign: "center",
    paddingHorizontal: 24,
    lineHeight: 20,
  },
  error: {
    ...pixelFont,
    color: RETRO.red,
    fontSize: 14,
    paddingVertical: 16,
    textAlign: "center",
  },
  addButton: {
    ...pixelButton,
    marginTop: 14,
    backgroundColor: RETRO.yellow,
    paddingVertical: 12,
    alignItems: "center",
  },
  addedButton: {
    backgroundColor: "#16261b",
    borderWidth: 1,
    borderColor: "#2c5a3c",
  },
  addButtonText: {
    ...pixelFont,
    color: RETRO.ink,
    fontWeight: "900",
    fontSize: 12,
    textTransform: "uppercase",
  },
  addedRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  addedButtonText: {
    ...pixelFont,
    color: RETRO.green,
    fontWeight: "700",
    fontSize: 14,
  },
  footer: {
    paddingHorizontal: 20,
    paddingTop: 12,
    borderTopWidth: 3,
    borderColor: RETRO.ink,
  },
  discardButton: {
    paddingVertical: 12,
    alignItems: "center",
  },
  discardButtonText: {
    ...pixelFont,
    color: RETRO.muted,
    fontSize: 14,
    textTransform: "uppercase",
  },
  buttonPressed: {
    opacity: 0.85,
    transform: [{ translateX: 2 }, { translateY: 2 }],
  },
});

let styles = createStyles();
