import { Ionicons } from "@expo/vector-icons";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { useEffect, useState } from "react";
import {
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import type { Detection } from "../classification/types";
import { BoxedImage } from "../components/BoxedImage";
import { Drawer } from "../components/Drawer";
import { LocationMap } from "../components/LocationMap";
import { ZoomableImageViewer } from "../components/ZoomableImageViewer";
import type { DexStackParamList } from "../navigation/types";
import {
  getSightingById,
  getSightingDetections,
  getSightingPhotos,
  type Sighting,
} from "../storage/collection";
import { describeObservation, formatObservation, type TaxonInfo } from "../taxonomy";

// One distinct color per name component, reused for the underline in the name
// line and the numbered circle in the breakdown list below it.
const COMPONENT_COLORS = [
  "#5a86d4", // blue
  "#e0a458", // amber
  "#5fb88f", // green
  "#c97fb0", // mauve
  "#d4775a", // terracotta
  "#7f9fd4", // periwinkle
  "#b0c95a", // lime
  "#5ac9c0", // teal
];

const componentColor = (index: number) =>
  COMPONENT_COLORS[index % COMPONENT_COLORS.length];

type NameSegment = { text: string; colorIndex: number | null };

// Rebuild the classification name from its components so each word can be
// underlined in the color that matches its numbered list item. Mirrors the
// joining rules in formatObservation (lowercased modifiers, "with" features).
function buildNameSegments(components: TaxonInfo[]): NameSegment[] {
  const segments: NameSegment[] = [];
  let firstFeature = true;
  let firstAccessory = true;
  components.forEach((c, i) => {
    switch (c.kind) {
      case "genus":
      case "special":
        segments.push({ text: c.name, colorIndex: i });
        break;
      case "species":
      case "variety":
        segments.push({ text: " ", colorIndex: null });
        segments.push({ text: c.name.toLowerCase(), colorIndex: i });
        break;
      case "feature":
        segments.push({ text: firstFeature ? " with " : ", ", colorIndex: null });
        segments.push({ text: c.name.toLowerCase(), colorIndex: i });
        firstFeature = false;
        break;
      case "accessory":
        segments.push({
          text: firstAccessory ? " and " : ", ",
          colorIndex: null,
        });
        segments.push({ text: c.name.toLowerCase(), colorIndex: i });
        firstAccessory = false;
        break;
    }
  });
  return segments;
}
import { formatRelativeTime } from "../utils/time";

type Props = NativeStackScreenProps<DexStackParamList, "SightingDetail">;

export function SightingDetailScreen({ route }: Props) {
  const { sightingId } = route.params;
  const { width } = useWindowDimensions();
  const [sighting, setSighting] = useState<Sighting | null>(null);
  const [photos, setPhotos] = useState<string[]>([]);
  const [detections, setDetections] = useState<Detection[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [pageIndex, setPageIndex] = useState(0);
  const [zoomUri, setZoomUri] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const [s, p, d] = await Promise.all([
          getSightingById(sightingId),
          getSightingPhotos(sightingId),
          getSightingDetections(sightingId),
        ]);
        if (active) {
          setSighting(s);
          setPhotos(p);
          setDetections(d);
        }
      } catch (e) {
        if (__DEV__) console.warn("[detail] Failed to load sighting:", e);
      } finally {
        if (active) setLoaded(true);
      }
    })();
    return () => {
      active = false;
    };
  }, [sightingId]);

  if (!loaded) {
    return <View style={styles.container} />;
  }
  if (!sighting) {
    return (
      <View style={[styles.container, styles.centered]}>
        <Text style={styles.missing}>This observation could not be found.</Text>
      </View>
    );
  }

  const components = describeObservation(sighting.observation);
  const nameSegments = buildNameSegments(components);

  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const i = Math.round(e.nativeEvent.contentOffset.x / width);
    if (i !== pageIndex) setPageIndex(i);
  };

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.content}
    >
      {photos.length > 0 ? (
        <View>
          <ScrollView
            horizontal
            pagingEnabled
            showsHorizontalScrollIndicator={false}
            onMomentumScrollEnd={onScroll}
          >
            {photos.map((uri, i) => (
              <Pressable key={uri} onPress={() => setZoomUri(uri)}>
                <BoxedImage
                  uri={uri}
                  boxes={detections
                    .filter((d) => d.photoIndex === i)
                    .map((d) => d.box)}
                  width={width}
                  height={width}
                  resizeMode="cover"
                />
              </Pressable>
            ))}
          </ScrollView>
          {photos.length > 1 ? (
            <View style={styles.pager}>
              <View style={styles.dots}>
                {photos.map((_, i) => (
                  <View
                    key={i}
                    style={[styles.dot, i === pageIndex && styles.dotActive]}
                  />
                ))}
              </View>
              <View style={styles.counter}>
                <Text style={styles.counterText}>
                  {pageIndex + 1} / {photos.length}
                </Text>
              </View>
            </View>
          ) : null}
        </View>
      ) : (
        <View style={[styles.noPhoto, { height: width * 0.6 }]}>
          <Ionicons name="cloud-outline" size={48} color="#3a4a66" />
          <Text style={styles.noPhotoText}>No photos saved</Text>
        </View>
      )}

      <View style={styles.body}>
        <Text style={styles.title}>
          {formatObservation(sighting.observation)}
        </Text>
        <Text style={styles.meta}>
          {Math.round(sighting.confidence * 100)}% confidence ·{" "}
          {formatRelativeTime(sighting.observedAt ?? sighting.createdAt)}
        </Text>

        {sighting.reasoning ? (
          <View style={styles.reasoningBox}>
            <Text style={styles.reasoning}>{sighting.reasoning}</Text>
          </View>
        ) : null}

        <View style={styles.drawerSpacer} />
        <Drawer title="Name Explanation" defaultOpen>
          <Text style={styles.nameLine}>
            {nameSegments.map((seg, i) =>
              seg.colorIndex === null ? (
                <Text key={i}>{seg.text}</Text>
              ) : (
                <Text
                  key={i}
                  style={{
                    color: componentColor(seg.colorIndex),
                    textDecorationLine: "underline",
                    textDecorationColor: componentColor(seg.colorIndex),
                  }}
                >
                  {seg.text}
                </Text>
              )
            )}
          </Text>
          {components.map((c, i) => (
            <ComponentItem key={`${c.kind}:${c.id}`} info={c} index={i} />
          ))}
        </Drawer>

        {sighting.guesses.length > 1 ? (
          <Drawer title="Other guesses">
            {sighting.guesses.slice(1).map((g, i) => (
              <View key={i} style={styles.guessRow}>
                <Text style={styles.guessName}>
                  {formatObservation(g.observation)}
                </Text>
                <Text style={styles.guessConfidence}>
                  {Math.round(g.confidence * 100)}%
                </Text>
              </View>
            ))}
          </Drawer>
        ) : null}

        <Drawer title="Location">
          <LocationMap
            latitude={sighting.latitude}
            longitude={sighting.longitude}
          />
        </Drawer>

        {sighting.modelVersion ? (
          <Text style={styles.modelVersion}>
            Identified by {sighting.modelVersion}
          </Text>
        ) : null}
      </View>

      <ZoomableImageViewer uri={zoomUri} onClose={() => setZoomUri(null)} />
    </ScrollView>
  );
}

function ComponentItem({ info, index }: { info: TaxonInfo; index: number }) {
  const color = componentColor(index);
  return (
    <View style={styles.componentItem}>
      <View style={[styles.numberCircle, { backgroundColor: color }]}>
        <Text style={styles.numberText}>{index + 1}</Text>
      </View>
      <View style={styles.componentBody}>
        <View style={styles.componentHeader}>
          <Text style={styles.componentName}>{info.name}</Text>
          <Text style={styles.componentKind}>{info.kindLabel}</Text>
        </View>
        {info.etymology ? (
          <Text style={styles.etymology}>{info.etymology}</Text>
        ) : null}
        <Text style={styles.componentDesc}>{info.description}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#0b1220",
  },
  content: {
    paddingBottom: 32,
  },
  centered: {
    alignItems: "center",
    justifyContent: "center",
  },
  missing: {
    color: "#8a9bb8",
    fontSize: 15,
  },
  pager: {
    position: "absolute",
    bottom: 12,
    left: 0,
    right: 0,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
  },
  dots: {
    flexDirection: "row",
    gap: 6,
  },
  dot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: "rgba(255,255,255,0.4)",
  },
  dotActive: {
    backgroundColor: "#fff",
  },
  counter: {
    position: "absolute",
    right: 12,
    backgroundColor: "rgba(11,18,32,0.7)",
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 10,
  },
  counterText: {
    color: "#e6edf7",
    fontSize: 12,
    fontWeight: "600",
  },
  noPhoto: {
    backgroundColor: "#141d2f",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
  },
  noPhotoText: {
    color: "#6b7a96",
    fontSize: 13,
  },
  body: {
    padding: 20,
  },
  title: {
    color: "#e6edf7",
    fontSize: 24,
    fontWeight: "700",
    textTransform: "capitalize",
  },
  meta: {
    color: "#8a9bb8",
    fontSize: 13,
    marginTop: 4,
  },
  reasoningBox: {
    backgroundColor: "#141d2f",
    borderRadius: 12,
    padding: 14,
    marginTop: 16,
  },
  reasoning: {
    color: "#c1cbdd",
    fontSize: 14,
    lineHeight: 20,
    fontStyle: "italic",
  },
  drawerSpacer: {
    marginTop: 24,
  },
  nameLine: {
    color: "#c1cbdd",
    fontSize: 18,
    fontWeight: "600",
    lineHeight: 26,
    marginBottom: 16,
  },
  componentItem: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 12,
    marginBottom: 16,
  },
  numberCircle: {
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 1,
  },
  numberText: {
    color: "#0b1220",
    fontSize: 13,
    fontWeight: "800",
  },
  componentBody: {
    flex: 1,
  },
  componentHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "baseline",
  },
  componentName: {
    color: "#e6edf7",
    fontSize: 17,
    fontWeight: "600",
  },
  componentKind: {
    color: "#5a86d4",
    fontSize: 11,
    fontWeight: "700",
    textTransform: "uppercase",
    letterSpacing: 0.5,
  },
  etymology: {
    color: "#9fb0cc",
    fontSize: 12,
    fontStyle: "italic",
    marginTop: 4,
  },
  componentDesc: {
    color: "#c1cbdd",
    fontSize: 13,
    lineHeight: 19,
    marginTop: 8,
  },
  modelVersion: {
    color: "#6b7a96",
    fontSize: 11,
    marginTop: 20,
    textAlign: "center",
  },
  guessRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderColor: "#1d2940",
  },
  guessName: {
    color: "#c1cbdd",
    fontSize: 15,
    flex: 1,
    textTransform: "capitalize",
  },
  guessConfidence: {
    color: "#8a9bb8",
    fontSize: 13,
    fontWeight: "600",
  },
});

