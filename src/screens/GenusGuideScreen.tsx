import { useFocusEffect } from "@react-navigation/native";
import { useCallback, useState } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import { Text } from "../components/RetroText";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  type CollectionStats,
  getCollectedKeys,
  getStats,
} from "../storage/collection";
import { allTaxa, taxonKey, taxonomy } from "../taxonomy";
import { headingFont, pixelFont, pixelPanel, RETRO } from "../theme/retro";
import { usePaletteStyleRefresh } from "../theme/ThemeProvider";

export function GenusGuideScreen() {
  usePaletteStyleRefresh(() => { styles = createStyles(); });
  const insets = useSafeAreaInsets();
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
      <View style={[styles.header, { paddingTop: insets.top + 12 }]}>
        <Text style={styles.headerTitle}>CLOUD GENERA</Text>
        <Text style={styles.headerSubtitle}>FIELD GUIDE // WMO ATLAS</Text>
      </View>
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.progressPanel}>
          <Text style={styles.progressLabel}>CLOUDDEX PROGRESS</Text>
          <Text style={styles.summary}>
            {String(stats.uniqueTaxa).padStart(3, "0")} / {String(allTaxa.length).padStart(3, "0")}
          </Text>
        </View>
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

const createStyles = () => StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: RETRO.background,
  },
  content: {
    padding: 16,
    paddingBottom: 32,
  },
  header: {
    paddingHorizontal: 20,
    paddingBottom: 14,
    borderBottomWidth: 3,
    borderBottomColor: RETRO.ink,
  },
  headerTitle: {
    ...headingFont,
    color: RETRO.paper,
    fontSize: 19,
    letterSpacing: 1,
  },
  headerSubtitle: {
    ...pixelFont,
    color: RETRO.muted,
    fontSize: 10,
    fontWeight: "700",
    letterSpacing: 1.2,
    marginTop: 5,
  },
  progressPanel: {
    ...pixelPanel,
    backgroundColor: RETRO.panel,
    padding: 14,
  },
  progressLabel: {
    ...headingFont,
    color: RETRO.yellow,
    fontSize: 10,
    fontWeight: "900",
    letterSpacing: 1.5,
  },
  summary: {
    ...headingFont,
    color: RETRO.paper,
    fontSize: 24,
    fontWeight: "900",
    marginTop: 5,
  },
  summaryHint: {
    ...pixelFont,
    color: RETRO.muted,
    fontSize: 11,
    marginTop: 14,
    marginBottom: 16,
  },
  row: {
    ...pixelPanel,
    backgroundColor: RETRO.panel,
    padding: 16,
    marginBottom: 14,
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
    ...pixelFont,
    color: RETRO.paper,
    fontSize: 18,
    fontWeight: "normal",
    textTransform: "uppercase",
  },
  collectedBadge: {
    ...pixelFont,
    color: RETRO.green,
    fontSize: 11,
    fontWeight: "700",
  },
  lockedBadge: {
    ...pixelFont,
    color: RETRO.muted,
    fontSize: 11,
    fontWeight: "600",
  },
  abbreviation: {
    ...pixelFont,
    color: RETRO.yellow,
    fontSize: 14,
    fontWeight: "900",
  },
  altitude: {
    ...pixelFont,
    color: RETRO.sky,
    fontSize: 11,
    marginTop: 4,
    letterSpacing: 1,
  },
  description: {
    color: RETRO.paper,
    fontSize: 13,
    marginTop: 6,
    lineHeight: 18,
  },
  significance: {
    color: RETRO.muted,
    fontSize: 12,
    marginTop: 8,
    lineHeight: 17,
  },
});

let styles = createStyles();
