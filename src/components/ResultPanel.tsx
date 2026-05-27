import { Ionicons } from "@expo/vector-icons";
import {
  ActivityIndicator,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { classifier } from "../classification";
import type {
  Candidate,
  ClassificationResult,
  WeatherContext,
} from "../classification/types";
import {
  describeObservation,
  formatObservation,
  observationRarity,
  taxonKey,
} from "../taxonomy";
import type { Observation, RarityId } from "../taxonomy/types";

export interface ResultPanelProps {
  photoUris: string[];
  result: ClassificationResult | "pending" | { error: string };
  /**
   * Weather priors fed to the classifier, or null when none were available
   * (no location, or capture time outside the data window). Surfaced so the
   * met data driving an ID can be eyeballed against the actual sky.
   */
  context?: WeatherContext | null;
  /**
   * Dex taxon keys (see taxonKey) collected before this capture. When provided,
   * the best guess is checked against it to flag taxa new to the collection.
   * Omitted (e.g. the lookup failed) hides the "new" indicator entirely.
   */
  collectedKeys?: Set<string>;
  onAddToDex: (candidate: Candidate) => void;
  onDiscard: () => void;
}

export function ResultPanel({
  photoUris,
  result,
  context,
  collectedKeys,
  onAddToDex,
  onDiscard,
}: ResultPanelProps) {
  const insets = useSafeAreaInsets();
  const pending = result === "pending";

  return (
    <View style={[styles.page, { paddingTop: insets.top }]}>
      <View style={styles.header}>
        <Pressable onPress={onDiscard} hitSlop={10} style={styles.backButton}>
          <Ionicons name="chevron-back" size={24} color="#e6edf7" />
        </Pressable>
        <Text style={styles.headerTitle}>
          {pending ? "Analyzing sky" : "Identification"}
        </Text>
        <View style={styles.backButton} />
      </View>

      <ScrollView
        contentContainerStyle={styles.scroll}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.previewRow}>
          <View>
            <Image source={{ uri: photoUris[0] }} style={styles.preview} />
            {photoUris.length > 1 ? (
              <View style={styles.countBadge}>
                <Text style={styles.countBadgeText}>
                  +{photoUris.length - 1}
                </Text>
              </View>
            ) : null}
          </View>
          <View style={styles.previewMeta}>
            <Text style={styles.modelLabel}>
              {typeof result === "object" && "candidates" in result
                ? `Model: ${result.modelVersion}`
                : `Model: ${classifier.version}`}
            </Text>
            {typeof result === "object" && "candidates" in result ? (
              <Text style={styles.duration}>{result.durationMs} ms</Text>
            ) : null}
          </View>
        </View>

        <WeatherPriors context={context} />

        {pending ? (
          <View style={styles.pendingBlock}>
            <ActivityIndicator size="large" color="#5a86d4" />
            <Text style={styles.pending}>Analyzing sky…</Text>
          </View>
        ) : "error" in result ? (
          <Text style={styles.error}>{result.error}</Text>
        ) : (
          <ResultBody
            result={result}
            collectedKeys={collectedKeys}
            onAddToDex={onAddToDex}
          />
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
          <Text style={styles.discardButtonText}>Discard</Text>
        </Pressable>
      </View>
    </View>
  );
}

function ResultBody({
  result,
  collectedKeys,
  onAddToDex,
}: {
  result: ClassificationResult;
  collectedKeys?: Set<string>;
  onAddToDex: (candidate: Candidate) => void;
}) {
  const [primary, ...alternates] = result.candidates;
  if (!primary) {
    return <Text style={styles.error}>No candidates returned.</Text>;
  }
  return (
    <View style={styles.body}>
      <View style={styles.primaryBlock}>
        <Text style={styles.label}>Best guess</Text>
        <Text style={styles.observation}>
          {formatObservation(primary.observation)}
        </Text>
        <BadgeRow
          observation={primary.observation}
          collectedKeys={collectedKeys}
        />
        <Text style={styles.confidence}>
          {Math.round(primary.confidence * 100)}% confidence
        </Text>
        {primary.reasoning ? (
          <Text style={styles.reasoning}>{primary.reasoning}</Text>
        ) : null}
        <View style={styles.shapeBlock}>
          <Ionicons name="sparkles" size={14} color="#e0b15a" />
          <Text style={styles.shapeText}>
            That shape looks like {result.shapeResemblance}.
          </Text>
        </View>
        <Pressable
          style={({ pressed }) => [
            styles.addButton,
            pressed && styles.buttonPressed,
          ]}
          onPress={() => onAddToDex(primary)}
        >
          <Text style={styles.addButtonText}>Add to Dex</Text>
        </Pressable>
      </View>

      {alternates.length > 0 ? (
        <View style={styles.alternatesBlock}>
          <Text style={styles.label}>Other candidates</Text>
          {alternates.map((c, i) => (
            <Pressable
              key={i}
              style={styles.altRow}
              onPress={() => onAddToDex(c)}
            >
              <Text style={styles.altObservation}>
                {formatObservation(c.observation)}
              </Text>
              <Text style={styles.altConfidence}>
                {Math.round(c.confidence * 100)}%
              </Text>
            </Pressable>
          ))}
        </View>
      ) : null}
    </View>
  );
}

/**
 * Rarity tier and "new to your Dex" flags for the best guess. Rarity comes from
 * the WMO taxonomy (the rarest component of the observation); newness from the
 * pre-capture dex snapshot. When everything in the observation is already
 * collected, only the rarity pill shows.
 */
function BadgeRow({
  observation,
  collectedKeys,
}: {
  observation: Observation;
  collectedKeys?: Set<string>;
}) {
  const rarity = observationRarity(observation);

  // Taxa in this observation not yet in the dex. Undefined collectedKeys (lookup
  // failed) → skip the check entirely rather than claim everything is new.
  const newTaxa = collectedKeys
    ? describeObservation(observation).filter(
        (t) => !collectedKeys.has(taxonKey(t.kind, t.id))
      )
    : [];
  const total = describeObservation(observation).length;
  const isNew = newTaxa.length > 0;
  const allNew = isNew && newTaxa.length === total;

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
          <View
            style={[styles.badge, { backgroundColor: rarityColor(rarity.id) }]}
          >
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
 * a muted "photo only" line when none were available, so the absence of priors
 * is explicit rather than silent.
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
    chips.push(
      `Cloud L/M/H ${fmt(cc.low)}/${fmt(cc.mid)}/${fmt(cc.high)}%`
    );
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
  previewRow: {
    flexDirection: "row",
    alignItems: "center",
    marginBottom: 12,
  },
  preview: {
    width: 56,
    height: 56,
    borderRadius: 8,
    backgroundColor: "#1d2940",
  },
  countBadge: {
    position: "absolute",
    right: -4,
    bottom: -4,
    backgroundColor: "#5a86d4",
    borderRadius: 10,
    minWidth: 20,
    paddingHorizontal: 5,
    paddingVertical: 1,
    alignItems: "center",
  },
  countBadgeText: {
    color: "#0b1220",
    fontSize: 11,
    fontWeight: "700",
  },
  previewMeta: {
    flex: 1,
    marginLeft: 12,
  },
  modelLabel: {
    color: "#5a86d4",
    fontSize: 11,
    letterSpacing: 0.5,
  },
  duration: {
    color: "#8a9bb8",
    fontSize: 11,
    marginTop: 2,
  },
  body: {
    marginTop: 4,
  },
  priorsBlock: {
    marginBottom: 12,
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
    marginBottom: 12,
  },
  primaryBlock: {
    paddingBottom: 16,
    borderBottomWidth: 1,
    borderColor: "#1d2940",
  },
  alternatesBlock: {
    paddingTop: 12,
  },
  label: {
    color: "#8a9bb8",
    fontSize: 11,
    letterSpacing: 1,
    textTransform: "uppercase",
    marginBottom: 6,
  },
  observation: {
    color: "#e6edf7",
    fontSize: 20,
    fontWeight: "600",
  },
  confidence: {
    color: "#5a86d4",
    fontSize: 13,
    marginTop: 8,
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
    marginTop: 10,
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
  altRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    paddingVertical: 8,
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
  error: {
    color: "#e07b7b",
    fontSize: 14,
    paddingVertical: 16,
    textAlign: "center",
  },
  addButton: {
    marginTop: 12,
    backgroundColor: "#5a86d4",
    paddingVertical: 12,
    borderRadius: 8,
    alignItems: "center",
  },
  addButtonText: {
    color: "#0b1220",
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
