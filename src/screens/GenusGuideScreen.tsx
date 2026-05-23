import { useFocusEffect } from "@react-navigation/native";
import { useCallback, useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import {
  type CollectionStats,
  getCollectedKeys,
  getStats,
} from "../storage/collection";
import { allTaxa, taxonKey, taxonomy } from "../taxonomy";

export function GenusGuideScreen() {
  const [collected, setCollected] = useState<Set<string>>(new Set());
  const [stats, setStats] = useState<CollectionStats>({
    totalSightings: 0,
    uniqueTaxa: 0,
  });

  useFocusEffect(
    useCallback(() => {
      let active = true;
      (async () => {
        try {
          const [keys, s] = await Promise.all([getCollectedKeys(), getStats()]);
          if (active) {
            setCollected(keys);
            setStats(s);
          }
        } catch (e) {
          if (__DEV__) console.warn("[guide] Failed to load collection:", e);
        }
      })();
      return () => {
        active = false;
      };
    }, [])
  );

  return (
    <View style={styles.container}>
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.summary}>
          {stats.uniqueTaxa} / {allTaxa.length} taxa collected
        </Text>
        <Text style={styles.summaryHint}>
          Tap the Camera tab to identify clouds and unlock entries.
        </Text>

        {taxonomy.genera.map((genus) => {
          const isCollected = collected.has(taxonKey("genus", genus.id));
          return (
            <View
              key={genus.id}
              style={[styles.row, !isCollected && styles.rowUncollected]}
            >
              <View style={styles.rowHeader}>
                <View style={styles.nameWrap}>
                  <Text style={styles.genusName}>{genus.name}</Text>
                  {isCollected ? (
                    <Text style={styles.collectedBadge}>✓ collected</Text>
                  ) : (
                    <Text style={styles.lockedBadge}>locked</Text>
                  )}
                </View>
                <Text style={styles.abbreviation}>{genus.abbreviation}</Text>
              </View>
              <Text style={styles.altitude}>
                {genus.altitude_band.toUpperCase()} CLOUD · {genus.rarity}
              </Text>
              <Text style={styles.description}>{genus.description}</Text>
              {genus.weather_significance ? (
                <Text style={styles.significance}>
                  {genus.weather_significance}
                </Text>
              ) : null}
            </View>
          );
        })}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#0b1220",
  },
  content: {
    padding: 16,
    paddingBottom: 32,
  },
  summary: {
    color: "#e6edf7",
    fontSize: 18,
    fontWeight: "700",
  },
  summaryHint: {
    color: "#8a9bb8",
    fontSize: 13,
    marginTop: 2,
    marginBottom: 16,
  },
  row: {
    backgroundColor: "#141d2f",
    borderRadius: 12,
    padding: 16,
    marginBottom: 10,
  },
  rowUncollected: {
    opacity: 0.55,
  },
  rowHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "baseline",
  },
  nameWrap: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  genusName: {
    color: "#e6edf7",
    fontSize: 18,
    fontWeight: "600",
  },
  collectedBadge: {
    color: "#5fbf8f",
    fontSize: 11,
    fontWeight: "700",
  },
  lockedBadge: {
    color: "#6b7a96",
    fontSize: 11,
    fontWeight: "600",
  },
  abbreviation: {
    color: "#5a86d4",
    fontSize: 14,
    fontWeight: "600",
  },
  altitude: {
    color: "#8a9bb8",
    fontSize: 11,
    marginTop: 4,
    letterSpacing: 1,
  },
  description: {
    color: "#c1cbdd",
    fontSize: 13,
    marginTop: 6,
    lineHeight: 18,
  },
  significance: {
    color: "#9fb0cc",
    fontSize: 12,
    marginTop: 8,
    fontStyle: "italic",
    lineHeight: 17,
  },
});
