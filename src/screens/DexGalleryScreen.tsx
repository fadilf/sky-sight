import { Ionicons } from "@expo/vector-icons";
import { useFocusEffect } from "@react-navigation/native";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import * as DocumentPicker from "expo-document-picker";
import { useCallback, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { DexStackParamList } from "../navigation/types";
import { getGenus, getSpecial } from "../taxonomy";
import { getSightings, type Sighting } from "../storage/collection";
import { restoreBackup, shareBackup } from "../storage/backup";
import { formatRelativeTime } from "../utils/time";

type Props = NativeStackScreenProps<DexStackParamList, "DexGallery">;

export function DexGalleryScreen({ navigation }: Props) {
  const insets = useSafeAreaInsets();
  const [sightings, setSightings] = useState<Sighting[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [importing, setImporting] = useState(false);

  const onExport = useCallback(async () => {
    if (exporting) return;
    setExporting(true);
    try {
      const result = await shareBackup();
      if (__DEV__) {
        console.log(
          `[backup] ${result.sightingCount} sightings, ` +
            `${result.photoCount} photos → ${result.fileName}`
        );
      }
    } catch (e) {
      Alert.alert(
        "Backup failed",
        e instanceof Error ? e.message : "Could not export your collection."
      );
    } finally {
      setExporting(false);
    }
  }, [exporting]);

  const onImport = useCallback(async () => {
    if (importing) return;
    const pick = await DocumentPicker.getDocumentAsync({
      type: ["application/zip", "application/x-zip-compressed"],
      copyToCacheDirectory: true,
    });
    if (pick.canceled || !pick.assets[0]) return;
    const uri = pick.assets[0].uri;
    Alert.alert(
      "Restore backup?",
      "This replaces your current Dex with the contents of the chosen zip. Existing sightings and photos will be deleted.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Restore",
          style: "destructive",
          onPress: async () => {
            setImporting(true);
            try {
              const result = await restoreBackup(uri);
              const rows = await getSightings();
              setSightings(rows);
              Alert.alert(
                "Collection restored",
                `${result.sightingCount} sightings, ${result.photoCount} photos.`
              );
            } catch (e) {
              Alert.alert(
                "Restore failed",
                e instanceof Error ? e.message : "Could not restore the backup."
              );
            } finally {
              setImporting(false);
            }
          },
        },
      ]
    );
  }, [importing]);

  useFocusEffect(
    useCallback(() => {
      let active = true;
      (async () => {
        try {
          const rows = await getSightings();
          if (active) setSightings(rows);
        } catch (e) {
          if (__DEV__) console.warn("[gallery] Failed to load sightings:", e);
        } finally {
          if (active) setLoaded(true);
        }
      })();
      return () => {
        active = false;
      };
    }, [])
  );

  const [hero, ...rest] = sightings;

  return (
    <View style={styles.container}>
      <View style={[styles.header, { paddingTop: insets.top + 12 }]}>
        <View>
          <Text style={styles.title}>Sky Sight</Text>
          <Text style={styles.subtitle}>Your cloud dex</Text>
        </View>
        <View style={styles.headerActions}>
          <Pressable
            onPress={onImport}
            disabled={importing}
            accessibilityLabel="Restore from backup"
            style={({ pressed }) => [
              styles.iconButton,
              pressed && styles.pressed,
            ]}
          >
            {importing ? (
              <ActivityIndicator size="small" color="#e6edf7" />
            ) : (
              <Ionicons
                name="cloud-download-outline"
                size={18}
                color="#e6edf7"
              />
            )}
          </Pressable>
          <Pressable
            onPress={onExport}
            disabled={exporting}
            accessibilityLabel="Export backup"
            style={({ pressed }) => [
              styles.iconButton,
              pressed && styles.pressed,
            ]}
          >
            {exporting ? (
              <ActivityIndicator size="small" color="#e6edf7" />
            ) : (
              <Ionicons name="archive-outline" size={18} color="#e6edf7" />
            )}
          </Pressable>
          <Pressable
            onPress={() => navigation.navigate("GenusGuide")}
            style={({ pressed }) => [
              styles.guideButton,
              pressed && styles.pressed,
            ]}
          >
            <Ionicons name="book-outline" size={16} color="#0b1220" />
            <Text style={styles.guideButtonText}>Genera</Text>
          </Pressable>
        </View>
      </View>

      {loaded && sightings.length === 0 ? (
        <View style={styles.empty}>
          <Ionicons name="cloud-outline" size={56} color="#3a4a66" />
          <Text style={styles.emptyTitle}>No clouds yet</Text>
          <Text style={styles.emptyBody}>
            Head to the Camera tab to capture and identify your first cloud.
          </Text>
        </View>
      ) : (
        <ScrollView contentContainerStyle={styles.scroll}>
          {hero ? (
            <HeroCard
              sighting={hero}
              onPress={() =>
                navigation.navigate("SightingDetail", { sightingId: hero.id })
              }
            />
          ) : null}
          <View style={styles.grid}>
            {rest.map((s, i) => (
              <GridCard
                key={s.id}
                sighting={s}
                index={i}
                onPress={() =>
                  navigation.navigate("SightingDetail", { sightingId: s.id })
                }
              />
            ))}
          </View>
        </ScrollView>
      )}
    </View>
  );
}

/** Short label for the cloud type — genus or special-cloud name. */
function typeLabel(sighting: Sighting): string {
  const genus = getGenus(sighting.observation.genus);
  if (genus) return genus.name;
  const special = getSpecial(sighting.observation.genus);
  return special?.name ?? sighting.observation.genus;
}

function HeroCard({
  sighting,
  onPress,
}: {
  sighting: Sighting;
  onPress: () => void;
}) {
  return (
    <Pressable
      style={({ pressed }) => [
        styles.card,
        styles.heroCard,
        pressed && styles.pressed,
      ]}
      onPress={onPress}
    >
      <Thumbnail uri={sighting.photoUri} style={styles.fill} />
      <Pills sighting={sighting} />
    </Pressable>
  );
}

// Repeating bento layout: rows of (tall, tall) → (full) → (short, short).
// Paired tiles share a height so flex-wrap rows tile cleanly without gaps.
const GRID_VARIANTS = [
  "tall",
  "tall",
  "full",
  "short",
  "short",
] as const;

function GridCard({
  sighting,
  index,
  onPress,
}: {
  sighting: Sighting;
  index: number;
  onPress: () => void;
}) {
  const variant = styles[GRID_VARIANTS[index % GRID_VARIANTS.length]];
  return (
    <Pressable
      style={({ pressed }) => [styles.card, variant, pressed && styles.pressed]}
      onPress={onPress}
    >
      <Thumbnail uri={sighting.photoUri} style={styles.fill} />
      <Pills sighting={sighting} />
    </Pressable>
  );
}

/** Bottom-of-card overlay: a cloud-type pill and a time-ago pill. */
function Pills({ sighting }: { sighting: Sighting }) {
  return (
    <View style={styles.pillRow}>
      <View style={styles.pill}>
        <Text style={styles.pillText} numberOfLines={1}>
          {typeLabel(sighting)}
        </Text>
      </View>
      <View style={styles.pill}>
        <Text style={styles.pillText} numberOfLines={1}>
          {formatRelativeTime(sighting.observedAt ?? sighting.createdAt)}
        </Text>
      </View>
    </View>
  );
}

function Thumbnail({
  uri,
  style,
}: {
  uri: string | null;
  style: object;
}) {
  if (uri) {
    return <Image source={{ uri }} style={style} resizeMode="cover" />;
  }
  return (
    <View style={[style, styles.placeholder]}>
      <Ionicons name="cloud-outline" size={32} color="#3a4a66" />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#0b1220",
  },
  header: {
    paddingHorizontal: 20,
    paddingBottom: 12,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-end",
  },
  title: {
    color: "#e6edf7",
    fontSize: 30,
    fontWeight: "700",
  },
  subtitle: {
    color: "#8a9bb8",
    fontSize: 14,
    marginTop: 2,
  },
  headerActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  iconButton: {
    width: 38,
    height: 38,
    borderRadius: 8,
    backgroundColor: "#1d2940",
    alignItems: "center",
    justifyContent: "center",
  },
  guideButton: {
    backgroundColor: "#5a86d4",
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 8,
  },
  guideButtonText: {
    color: "#0b1220",
    fontWeight: "700",
    fontSize: 14,
  },
  pressed: {
    opacity: 0.7,
  },
  scroll: {
    padding: 16,
    paddingBottom: 32,
  },
  grid: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "space-between",
  },
  card: {
    backgroundColor: "#141d2f",
    borderRadius: 14,
    overflow: "hidden",
    marginBottom: 12,
    justifyContent: "flex-end",
  },
  heroCard: {
    width: "100%",
    height: 240,
  },
  full: {
    width: "100%",
    height: 150,
  },
  tall: {
    width: "48.5%",
    height: 210,
  },
  short: {
    width: "48.5%",
    height: 140,
  },
  fill: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "#1d2940",
  },
  placeholder: {
    alignItems: "center",
    justifyContent: "center",
  },
  pillRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 6,
    padding: 10,
  },
  pill: {
    backgroundColor: "rgba(11, 18, 32, 0.6)",
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    maxWidth: "100%",
  },
  pillText: {
    color: "#e6edf7",
    fontSize: 12,
    fontWeight: "600",
    textTransform: "capitalize",
  },
  empty: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 40,
    gap: 10,
  },
  emptyTitle: {
    color: "#e6edf7",
    fontSize: 20,
    fontWeight: "700",
    marginTop: 6,
  },
  emptyBody: {
    color: "#8a9bb8",
    fontSize: 14,
    textAlign: "center",
    lineHeight: 20,
  },
});
