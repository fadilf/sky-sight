import { Ionicons } from "@expo/vector-icons";
import { useFocusEffect } from "@react-navigation/native";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { useCallback, useState } from "react";
import {
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { DexStackParamList } from "../navigation/types";
import { getGenus, getSpecial, formatObservation } from "../taxonomy";
import { getSightings, type Sighting } from "../storage/collection";
import { formatRelativeTime } from "../utils/time";

type Props = NativeStackScreenProps<DexStackParamList, "DexGallery">;

export function DexGalleryScreen({ navigation }: Props) {
  const insets = useSafeAreaInsets();
  const [sightings, setSightings] = useState<Sighting[]>([]);
  const [loaded, setLoaded] = useState(false);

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
            {rest.map((s) => (
              <GridCard
                key={s.id}
                sighting={s}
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

function describe(sighting: Sighting): string {
  if (sighting.reasoning) return sighting.reasoning;
  const genus = getGenus(sighting.observation.genus);
  if (genus) return genus.description;
  const special = getSpecial(sighting.observation.genus);
  return special?.description ?? "";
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
      <Thumbnail uri={sighting.photoUri} style={styles.heroImage} />
      <View style={styles.cardBody}>
        <Text style={styles.cardTitle}>
          {formatObservation(sighting.observation)}
        </Text>
        <Text style={styles.cardDesc} numberOfLines={2}>
          {describe(sighting)}
        </Text>
        <Text style={styles.cardTime}>
          {formatRelativeTime(sighting.observedAt ?? sighting.createdAt)}
        </Text>
      </View>
    </Pressable>
  );
}

function GridCard({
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
        styles.gridCard,
        pressed && styles.pressed,
      ]}
      onPress={onPress}
    >
      <Thumbnail uri={sighting.photoUri} style={styles.gridImage} />
      <View style={styles.cardBody}>
        <Text style={styles.cardTitle} numberOfLines={1}>
          {formatObservation(sighting.observation)}
        </Text>
        <Text style={styles.cardDesc} numberOfLines={2}>
          {describe(sighting)}
        </Text>
        <Text style={styles.cardTime}>
          {formatRelativeTime(sighting.observedAt ?? sighting.createdAt)}
        </Text>
      </View>
    </Pressable>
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
  },
  heroCard: {
    width: "100%",
  },
  heroImage: {
    width: "100%",
    height: 220,
    backgroundColor: "#1d2940",
  },
  gridCard: {
    width: "48.5%",
  },
  gridImage: {
    width: "100%",
    height: 130,
    backgroundColor: "#1d2940",
  },
  placeholder: {
    alignItems: "center",
    justifyContent: "center",
  },
  cardBody: {
    padding: 12,
  },
  cardTitle: {
    color: "#e6edf7",
    fontSize: 15,
    fontWeight: "600",
    textTransform: "capitalize",
  },
  cardDesc: {
    color: "#9fb0cc",
    fontSize: 12,
    marginTop: 4,
    lineHeight: 16,
  },
  cardTime: {
    color: "#6b7a96",
    fontSize: 11,
    marginTop: 8,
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
