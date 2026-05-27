import { Ionicons } from "@expo/vector-icons";
import { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { getCollectedKeys } from "../storage/collection";
import { getGenus, getRarityTier, taxonKey } from "../taxonomy";
import type { RarityId } from "../taxonomy/types";
import {
  predictClouds,
  weather,
  type CloudPrediction,
  type GeoPoint,
} from "../weather";

interface Props {
  /** User's location; null until a fix is available (no card without it). */
  point: GeoPoint | null;
  /** Safe-area bottom inset so the card clears the tab bar. */
  bottomInset: number;
}

type State =
  | { status: "loading" }
  | { status: "error" }
  | { status: "ready"; predictions: CloudPrediction[]; collected: Set<string> };

/**
 * "What you might see" — a collapsible card on the Map tab that turns the local
 * cloud forecast into a ranked list of WMO genera the user has a chance of
 * spotting (goal 3). Genera not yet in the dex are flagged to nudge collection.
 */
export function PredictionCard({ point, bottomInset }: Props) {
  const [state, setState] = useState<State>({ status: "loading" });
  const [expanded, setExpanded] = useState(true);

  useEffect(() => {
    if (!point) return;
    let cancelled = false;
    setState({ status: "loading" });
    (async () => {
      try {
        const [forecast, collected] = await Promise.all([
          weather.getForecast(point),
          getCollectedKeys(),
        ]);
        if (cancelled) return;
        setState({
          status: "ready",
          predictions: predictClouds(forecast),
          collected,
        });
      } catch {
        if (!cancelled) setState({ status: "error" });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [point?.latitude, point?.longitude]);

  // No location → no forecast to anchor on; hide the card entirely.
  if (!point) return null;

  return (
    <View style={[styles.card, { bottom: bottomInset + 12 }]}>
      <Pressable style={styles.header} onPress={() => setExpanded((e) => !e)}>
        <Ionicons name="partly-sunny" size={16} color="#5a86d4" />
        <Text style={styles.headerTitle}>What you might see</Text>
        <Ionicons
          name={expanded ? "chevron-down" : "chevron-up"}
          size={16}
          color="#8a9bb8"
        />
      </Pressable>

      {expanded && (
        <View style={styles.bodyWrap}>
          {state.status === "loading" ? (
            <View style={styles.centerRow}>
              <ActivityIndicator size="small" color="#5a86d4" />
              <Text style={styles.muted}>Reading the forecast…</Text>
            </View>
          ) : state.status === "error" ? (
            <Text style={styles.muted}>Couldn't load the forecast.</Text>
          ) : state.predictions.length === 0 ? (
            <Text style={styles.muted}>
              Clear skies expected — no notable cloud types in the forecast.
            </Text>
          ) : (
            <ScrollView
              style={styles.list}
              showsVerticalScrollIndicator={false}
            >
              {state.predictions.map((p) => (
                <PredictionRow
                  key={p.genus}
                  prediction={p}
                  isNew={!state.collected.has(taxonKey("genus", p.genus))}
                />
              ))}
            </ScrollView>
          )}
        </View>
      )}
    </View>
  );
}

function PredictionRow({
  prediction,
  isNew,
}: {
  prediction: CloudPrediction;
  isNew: boolean;
}) {
  const rarity = getGenus(prediction.genus)?.rarity;
  const tier = rarity ? getRarityTier(rarity) : undefined;
  return (
    <View style={styles.row}>
      <View style={styles.rowHead}>
        <Text style={styles.genusName}>{prediction.name}</Text>
        <View style={styles.rowBadges}>
          {isNew && (
            <View style={[styles.pill, styles.newPill]}>
              <Text style={styles.newPillText}>New</Text>
            </View>
          )}
          {tier && (
            <View style={[styles.pill, { backgroundColor: rarityColor(tier.id) }]}>
              <Text style={styles.rarityPillText}>{tier.label}</Text>
            </View>
          )}
          <View
            style={[
              styles.pill,
              prediction.likelihood === "likely"
                ? styles.likelyPill
                : styles.possiblePill,
            ]}
          >
            <Text
              style={
                prediction.likelihood === "likely"
                  ? styles.likelyPillText
                  : styles.possiblePillText
              }
            >
              {prediction.likelihood}
            </Text>
          </View>
        </View>
      </View>
      <Text style={styles.rowMeta}>{windowLabel(prediction.window)}</Text>
      <Text style={styles.rationale}>{prediction.rationale}</Text>
    </View>
  );
}

/** Compact local-hour range for a prediction window. */
function windowLabel({ from, to }: { from: Date; to: Date }): string {
  const hr = (d: Date) => d.toLocaleTimeString([], { hour: "numeric" });
  return from.getTime() === to.getTime()
    ? `around ${hr(from)}`
    : `${hr(from)} – ${hr(to)}`;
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

const styles = StyleSheet.create({
  card: {
    position: "absolute",
    left: 12,
    right: 12,
    borderRadius: 14,
    backgroundColor: "rgba(11, 18, 32, 0.92)",
    borderWidth: 1,
    borderColor: "#1d2940",
    overflow: "hidden",
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  headerTitle: {
    flex: 1,
    color: "#e6edf7",
    fontSize: 14,
    fontWeight: "700",
  },
  bodyWrap: {
    borderTopWidth: 1,
    borderColor: "#1d2940",
  },
  centerRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    padding: 14,
  },
  muted: {
    color: "#8a9bb8",
    fontSize: 13,
    padding: 14,
  },
  list: {
    maxHeight: 220,
  },
  row: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: "#1d2940",
  },
  rowHead: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  genusName: {
    color: "#e6edf7",
    fontSize: 15,
    fontWeight: "600",
    flexShrink: 1,
  },
  rowBadges: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
  },
  pill: {
    borderRadius: 6,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  newPill: {
    backgroundColor: "#5ad48a",
  },
  newPillText: {
    color: "#0b1220",
    fontSize: 11,
    fontWeight: "700",
  },
  rarityPillText: {
    color: "#e6edf7",
    fontSize: 11,
    fontWeight: "700",
  },
  likelyPill: {
    backgroundColor: "#5a86d4",
  },
  likelyPillText: {
    color: "#0b1220",
    fontSize: 11,
    fontWeight: "700",
    textTransform: "capitalize",
  },
  possiblePill: {
    backgroundColor: "#16223a",
    borderWidth: 1,
    borderColor: "#1d2940",
  },
  possiblePillText: {
    color: "#9fb3d4",
    fontSize: 11,
    fontWeight: "700",
    textTransform: "capitalize",
  },
  rowMeta: {
    color: "#5a86d4",
    fontSize: 12,
    marginTop: 4,
  },
  rationale: {
    color: "#c1cbdd",
    fontSize: 12,
    lineHeight: 17,
    marginTop: 3,
  },
});
