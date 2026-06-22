import { Ionicons } from "@expo/vector-icons";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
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
import { BoxedImage } from "./BoxedImage";

export interface ResultPanelProps {
  photoUris: string[];
  result: SceneAnalysis | "pending" | { error: string };
  /**
   * Weather priors fed to the classifier, or null when none were available
   * (no location, or capture time outside the data window).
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
  const insets = useSafeAreaInsets();
  const pending = result === "pending";
  const isScene = typeof result === "object" && "clusters" in result;
  const count = isScene ? result.clusters.length : 0;

  return (
    <View style={[styles.page, { paddingTop: insets.top }]}>
      <View style={styles.header}>
        <Pressable onPress={onDiscard} hitSlop={10} style={styles.backButton}>
          <Ionicons name="chevron-back" size={24} color="#e6edf7" />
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
            <Ionicons name="sparkles" size={14} color="#e0b15a" />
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
            <Ionicons name="cloud-outline" size={40} color="#3a4a66" />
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
            <Ionicons name="checkmark-circle" size={16} color="#5ad48a" />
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
            <Ionicons name="add-circle" size={12} color="#0b1220" />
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
 * Compact read-out of the meteorological priors handed to the classifier. Shows
 * a muted "photo only" line when none were available.
 */
function WeatherPriors({ context }: { context?: WeatherContext | null }) {
  if (!context) {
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

const styles = StyleSheet.create({
  page: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "#0b1220",
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  backButton: { width: 32, alignItems: "flex-start" },
  headerTitle: { color: "#e6edf7", fontSize: 17, fontWeight: "700" },
  scroll: { paddingHorizontal: 20, paddingBottom: 16 },
  metaRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 10,
  },
  modelLabel: {
    color: "#5a86d4",
    fontSize: 11,
    letterSpacing: 0.5,
  },
  duration: {
    color: "#8a9bb8",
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
    backgroundColor: "#16223a",
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderWidth: 1,
    borderColor: "#1d2940",
  },
  chipText: {
    color: "#9fb3d4",
    fontSize: 12,
  },
  priorsEmpty: {
    color: "#5f6f8c",
    fontSize: 12,
    fontStyle: "italic",
    marginBottom: 14,
  },
  card: {
    backgroundColor: "#101a2e",
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "#1d2940",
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
    borderRadius: 17,
    backgroundColor: "#5ad48a",
    alignItems: "center",
    justifyContent: "center",
  },
  letterPillText: {
    color: "#0b1220",
    fontSize: 17,
    fontWeight: "800",
  },
  cardHeaderText: {
    flex: 1,
  },
  observation: {
    color: "#e6edf7",
    fontSize: 18,
    fontWeight: "600",
  },
  confidence: {
    color: "#5a86d4",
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
    borderRadius: 10,
  },
  photoCounterText: {
    color: "#e6edf7",
    fontSize: 11,
    fontWeight: "600",
  },
  label: {
    color: "#8a9bb8",
    fontSize: 11,
    letterSpacing: 1,
    textTransform: "uppercase",
    marginBottom: 6,
  },
  reasoning: {
    color: "#c1cbdd",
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
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  newBadge: {
    backgroundColor: "#5ad48a",
  },
  newBadgeText: {
    color: "#0b1220",
    fontSize: 12,
    fontWeight: "700",
  },
  rarityBadgeText: {
    color: "#e6edf7",
    fontSize: 12,
    fontWeight: "700",
  },
  newDetail: {
    color: "#8a9bb8",
    fontSize: 12,
    marginTop: 6,
  },
  shapeBlock: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginBottom: 14,
    backgroundColor: "#1c1a12",
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  shapeText: {
    color: "#e0b15a",
    fontSize: 13,
    fontStyle: "italic",
    flex: 1,
  },
  alternatesBlock: {
    marginTop: 12,
    paddingTop: 10,
    borderTopWidth: 1,
    borderColor: "#1d2940",
  },
  altRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    paddingVertical: 5,
  },
  altObservation: {
    color: "#c1cbdd",
    fontSize: 14,
    flex: 1,
  },
  altConfidence: {
    color: "#8a9bb8",
    fontSize: 13,
  },
  pendingBlock: {
    alignItems: "center",
    paddingVertical: 48,
    gap: 16,
  },
  pending: {
    color: "#8a9bb8",
    fontSize: 14,
    textAlign: "center",
  },
  emptyBlock: {
    alignItems: "center",
    paddingVertical: 40,
    gap: 12,
  },
  emptyText: {
    color: "#8a9bb8",
    fontSize: 14,
    textAlign: "center",
    paddingHorizontal: 24,
    lineHeight: 20,
  },
  error: {
    color: "#e07b7b",
    fontSize: 14,
    paddingVertical: 16,
    textAlign: "center",
  },
  addButton: {
    marginTop: 14,
    backgroundColor: "#5a86d4",
    paddingVertical: 12,
    borderRadius: 8,
    alignItems: "center",
  },
  addedButton: {
    backgroundColor: "#16261b",
    borderWidth: 1,
    borderColor: "#2c5a3c",
  },
  addButtonText: {
    color: "#0b1220",
    fontWeight: "700",
    fontSize: 14,
  },
  addedRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  addedButtonText: {
    color: "#5ad48a",
    fontWeight: "700",
    fontSize: 14,
  },
  footer: {
    paddingHorizontal: 20,
    paddingTop: 12,
    borderTopWidth: 1,
    borderColor: "#1d2940",
  },
  discardButton: {
    paddingVertical: 12,
    alignItems: "center",
  },
  discardButtonText: {
    color: "#8a9bb8",
    fontSize: 14,
  },
  buttonPressed: {
    opacity: 0.7,
  },
});
