import { useNavigation, type NavigationProp, type ParamListBase } from "@react-navigation/native";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import * as Sharing from "expo-sharing";
import { useEffect, useMemo, useState } from "react";
import {
  Alert,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { Detection, WeatherContext } from "../classification/types";
import {
  formatDateTime,
  isNotableRarity,
  percent,
  PhotoTag,
  PhotoWithBoxes,
  prettyModel,
  SegmentBar,
  weatherCells,
} from "../components/capture/shared";
import { LocationMap } from "../components/LocationMap";
import { SPECIAL_KEY } from "../components/genera/model";
import { IconButton, ScreenHeader, SectionHeading, Tag } from "../components/pixel";
import { PixelIcon } from "../components/PixelIcon";
import { Text } from "../components/RetroText";
import { ZoomableImageViewer } from "../components/ZoomableImageViewer";
import type { DexStackParamList } from "../navigation/types";
import {
  deleteSighting,
  getSightingById,
  getSightingDetections,
  getSightingPhotos,
  getSightingsForTaxon,
  type Sighting,
} from "../storage/collection";
import {
  describeObservation,
  formatObservation,
  observationRarity,
  type TaxonInfo,
} from "../taxonomy";
import { headingFont, withAlpha, type RetroPalette } from "../theme/retro";
import { useAppTheme } from "../theme/ThemeProvider";
import { weather } from "../weather";

type Props = NativeStackScreenProps<DexStackParamList, "SightingDetail">;

/** Left-bar colour per name word, cycling through the palette accents. */
const wordColor = (c: RetroPalette, i: number) =>
  [c.sky, c.yellow, c.green, c.red, c.paper][i % 5];

/** First sentence of a description, as a fallback one-liner. */
const firstSentence = (text: string) => {
  const m = text.match(/^.*?[.!?](\s|$)/);
  return (m ? m[0] : text).trim();
};

export function SightingDetailScreen({ navigation, route }: Props) {
  return (
    <SightingDetailView
      sightingId={route.params.sightingId}
      onBack={() => navigation.goBack()}
      onDeleted={() => navigation.goBack()}
    />
  );
}

/**
 * The observation page itself, usable as a pushed screen or inside the Dex's
 * expanding overlay. `onBack` closes it; `onDeleted` runs after a confirmed
 * delete succeeded.
 */
export function SightingDetailView({
  sightingId,
  onBack,
  onDeleted,
}: {
  sightingId: string;
  onBack: () => void;
  onDeleted: () => void;
}) {
  const navigation = useNavigation<NavigationProp<ParamListBase>>();
  const [expandedWord, setExpandedWord] = useState<string | null>(null);
  const { colors } = useAppTheme();
  const s = useMemo(() => createStyles(colors), [colors]);
  const { width: windowWidth } = useWindowDimensions();
  // Measured so the photo pager also lines up inside the Dex overlay (which is
  // narrower than the window by its border).
  const [measuredWidth, setMeasuredWidth] = useState(0);
  const width = measuredWidth || windowWidth;
  const onRootLayout = (e: LayoutChangeEvent) => setMeasuredWidth(e.nativeEvent.layout.width);
  const [sighting, setSighting] = useState<Sighting | null>(null);
  const [photos, setPhotos] = useState<string[]>([]);
  const [detections, setDetections] = useState<Detection[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [pageIndex, setPageIndex] = useState(0);
  const [zoomUri, setZoomUri] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [firsts, setFirsts] = useState<TaxonInfo[]>([]);
  const [conditions, setConditions] = useState<WeatherContext | null>(null);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const [sg, p, d] = await Promise.all([
          getSightingById(sightingId),
          getSightingPhotos(sightingId),
          getSightingDetections(sightingId),
        ]);
        if (active) {
          setSighting(sg);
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

  // "First <taxon>" tags: taxa whose earliest sighting is this one. Read-only.
  useEffect(() => {
    if (!sighting) return;
    let active = true;
    (async () => {
      try {
        const components = describeObservation(sighting.observation);
        const results = await Promise.all(
          components.map((c) => getSightingsForTaxon(c.kind, c.id))
        );
        const out = components.filter((_, i) => {
          const list = results[i];
          if (list.length === 0) return false;
          const earliest = list.reduce((a, b) => (b.createdAt < a.createdAt ? b : a));
          return earliest.id === sighting.id;
        });
        if (active) setFirsts(out);
      } catch {
        // Tags are decorative; skip on failure.
      }
    })();
    return () => {
      active = false;
    };
  }, [sighting]);

  // Conditions at capture, fetched lazily; the section hides on null/failure.
  useEffect(() => {
    if (!sighting || sighting.latitude === null || sighting.longitude === null) return;
    let active = true;
    weather
      .getContext(
        { latitude: sighting.latitude, longitude: sighting.longitude },
        new Date(sighting.observedAt ?? sighting.createdAt)
      )
      .then((ctx) => active && setConditions(ctx))
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [sighting]);

  const name = sighting ? formatObservation(sighting.observation) : "";

  const onDelete = () => {
    setMenuOpen(false);
    const n = photos.length;
    Alert.alert(
      "Delete observation?",
      `This permanently removes “${name}” and its ${n} photo${
        n === 1 ? "" : "s"
      } from your Dex. This can't be undone.`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete",
          style: "destructive",
          onPress: async () => {
            setDeleting(true);
            try {
              await deleteSighting(sightingId);
              onDeleted();
            } catch (e) {
              setDeleting(false);
              Alert.alert(
                "Delete failed",
                e instanceof Error ? e.message : "Could not delete this observation."
              );
            }
          },
        },
      ]
    );
  };

  const onShare = async () => {
    setMenuOpen(false);
    const uri = photos[pageIndex] ?? photos[0];
    if (!uri) return;
    try {
      if (!(await Sharing.isAvailableAsync())) {
        Alert.alert("Sharing unavailable", "This device can't share files.");
        return;
      }
      await Sharing.shareAsync(uri, { mimeType: "image/jpeg", dialogTitle: name });
    } catch (e) {
      if (__DEV__) console.warn("[detail] share failed:", e);
    }
  };

  const header = (
    <ScreenHeader
      title="Observation"
      onBack={onBack}
      right={
        sighting ? (
          <IconButton
            icon="more-horizontal"
            label="More actions: share photo, delete"
            onPress={() => setMenuOpen(true)}
            disabled={deleting}
          />
        ) : undefined
      }
    />
  );

  if (!loaded) {
    return <View style={s.container} onLayout={onRootLayout}>{header}</View>;
  }
  if (!sighting) {
    return (
      <View style={s.container} onLayout={onRootLayout}>
        {header}
        <View style={s.centered}>
          <Text style={s.missing}>This observation could not be found.</Text>
        </View>
      </View>
    );
  }

  const components = describeObservation(sighting.observation);
  const rarity = observationRarity(sighting.observation);
  const runnerUp = sighting.guesses[1];
  const cells = conditions ? weatherCells(conditions) : [];
  const heroH = Math.round(width * 1.02);

  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const i = Math.round(e.nativeEvent.contentOffset.x / width);
    if (i !== pageIndex) setPageIndex(i);
  };

  // Genus / special rows can jump to that entry in the Index tab, which
  // grows the matching tile open (see GenusGuideScreen's `open` param).
  const openInGenera = (kind: string, id: string) => {
    const key = kind === "special" ? SPECIAL_KEY : id;
    navigation.getParent()?.navigate("GenusTab", { screen: "IndexHome", params: { open: key } });
  };

  return (
    <View style={s.container} onLayout={onRootLayout}>
      {header}
      <ScrollView contentContainerStyle={{ paddingBottom: 32 }}>
        {photos.length > 0 ? (
          <View style={s.hero}>
            <ScrollView
              horizontal
              pagingEnabled
              showsHorizontalScrollIndicator={false}
              onMomentumScrollEnd={onScroll}
            >
              {photos.map((uri, i) => (
                <Pressable
                  key={uri}
                  onPress={() => setZoomUri(uri)}
                  accessibilityRole="imagebutton"
                  accessibilityLabel={`Photo ${i + 1} of ${photos.length} of ${name}. Tap to zoom`}
                >
                  <PhotoWithBoxes
                    uri={uri}
                    width={width}
                    height={heroH}
                    boxes={detections
                      .filter((d) => d.photoIndex === i)
                      .map((d) => ({ box: d.box, color: colors.yellow }))}
                  />
                </Pressable>
              ))}
            </ScrollView>
            {photos.length > 1 ? (
              <PhotoTag
                label={`${pageIndex + 1} / ${photos.length}${pageIndex < photos.length - 1 ? " ›" : ""}`}
                style={{ right: 10, bottom: 10 }}
              />
            ) : null}
          </View>
        ) : (
          <View style={[s.noPhoto, { height: width * 0.6 }]}>
            <PixelIcon name="cloud" size={48} color={colors.panelLight} />
            <Text style={{ fontSize: 13, color: colors.muted }}>No photos saved</Text>
          </View>
        )}

        <View style={s.body}>
          <View style={{ gap: 8 }}>
            <Text accessibilityRole="header" style={s.title}>
              {name.toUpperCase()}
            </Text>
            <Text style={s.meta}>
              {percent(sighting.confidence)} confidence ·{" "}
              {formatDateTime(sighting.observedAt ?? sighting.createdAt)}
            </Text>
            {rarity || firsts.length > 0 ? (
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                {rarity ? (
                  <Tag tone={isNotableRarity(rarity.id) ? "rare" : "muted"} label={rarity.label} />
                ) : null}
                {firsts.map((t) => (
                  <Tag
                    key={`${t.kind}:${t.id}`}
                    tone="new"
                    label={`First ${t.kind === "genus" || t.kind === "special" ? t.name : t.name.toLowerCase()}`}
                  />
                ))}
              </View>
            ) : null}
          </View>

          {sighting.reasoning ? <Text style={s.reasoning}>{sighting.reasoning}</Text> : null}

          {components.length > 0 ? (
            <View style={{ gap: 8 }}>
              <SectionHeading label="What the name means" />
              {components.map((c, i) => {
                const key = `${c.kind}:${c.id}`;
                const open = expandedWord === key;
                const hasEntry = c.kind === "genus" || c.kind === "special";
                return (
                <View key={key} style={s.wordCard}>
                <Pressable
                  onPress={() => setExpandedWord(open ? null : key)}
                  accessibilityRole="button"
                  accessibilityState={{ expanded: open }}
                  accessibilityLabel={`${c.name}, ${c.kindLabel}. ${c.etymology ?? ""}`}
                  accessibilityHint={open ? "Hides the definition" : "Shows the full definition"}
                  style={({ pressed }) => [s.wordRow, pressed && { opacity: 0.8 }]}
                >
                  <View style={[s.wordBar, { backgroundColor: wordColor(colors, i) }]} />
                  <View style={{ flex: 1, gap: 2 }}>
                    <View style={{ flexDirection: "row", alignItems: "baseline", gap: 8, flexWrap: "wrap" }}>
                      <Text style={s.word}>
                        {c.kind === "genus" || c.kind === "special" ? c.name : c.name.toLowerCase()}
                      </Text>
                      <Text style={[s.rank, { color: wordColor(colors, i) }]}>
                        {c.kindLabel.toUpperCase()}
                      </Text>
                    </View>
                    <Text style={s.meaning}>{c.etymology ?? firstSentence(c.description)}</Text>
                  </View>
                  <PixelIcon
                    name={open ? "chevron-up" : "chevron-down"}
                    size={18}
                    color={colors.muted}
                  />
                </Pressable>
                {open ? (
                  <View style={s.wordBody}>
                    <Text style={s.wordDefinition}>{c.description}</Text>
                    {hasEntry ? (
                      <Pressable
                        onPress={() => openInGenera(c.kind, c.id)}
                        accessibilityRole="link"
                        accessibilityLabel={`Open ${c.name} in the Index`}
                        style={({ pressed }) => [s.wordLink, pressed && { opacity: 0.7 }]}
                      >
                        <Text style={s.wordLinkText}>
                          {`OPEN ${c.kind === "special" ? "SPECIAL CLOUDS" : c.name.toUpperCase()} IN INDEX`}
                        </Text>
                        <PixelIcon name="chevron-right" size={16} color={colors.sky} />
                      </Pressable>
                    ) : null}
                  </View>
                ) : null}
                </View>
                );
              })}
            </View>
          ) : null}

          {runnerUp ? (
            <View style={{ gap: 8 }}>
              <SectionHeading label="Runner-up" />
              <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
                <Text style={{ flex: 1, fontSize: 14, color: colors.white }}>
                  {formatObservation(runnerUp.observation)}
                </Text>
                <SegmentBar
                  value={runnerUp.confidence}
                  color={colors.muted}
                  width={90}
                  label={`${percent(runnerUp.confidence)} confidence`}
                />
                <Text style={{ fontSize: 12, color: colors.muted }}>
                  {percent(runnerUp.confidence)}
                </Text>
              </View>
            </View>
          ) : null}

          {cells.length > 0 ? (
            <View style={{ gap: 8 }}>
              <SectionHeading label="Conditions at capture" />
              <View style={s.grid}>
                {cells.map((cell) => (
                  <View key={cell.k} style={s.cell}>
                    <Text style={s.cellKey}>{cell.k}</Text>
                    <Text style={s.cellValue}>{cell.v}</Text>
                  </View>
                ))}
              </View>
            </View>
          ) : null}

          <View style={{ gap: 8 }}>
            <SectionHeading label="Where" />
            <LocationMap latitude={sighting.latitude} longitude={sighting.longitude} />
          </View>

          {sighting.modelVersion ? (
            <Text style={s.footnote}>Identified by {prettyModel(sighting.modelVersion)}</Text>
          ) : null}
        </View>
      </ScrollView>

      <ZoomableImageViewer uri={zoomUri} onClose={() => setZoomUri(null)} />

      <ActionMenu
        visible={menuOpen}
        onClose={() => setMenuOpen(false)}
        colors={colors}
        items={[
          ...(photos.length > 0
            ? [{ label: "Share photo", icon: "share" as const, onPress: onShare }]
            : []),
          { label: "Delete observation…", icon: "trash" as const, onPress: onDelete, destructive: true },
        ]}
      />
    </View>
  );
}

/** Small dropdown anchored under the header's ⋯ button. */
function ActionMenu({
  visible,
  onClose,
  items,
  colors,
}: {
  visible: boolean;
  onClose: () => void;
  items: { label: string; icon: "share" | "trash"; onPress: () => void; destructive?: boolean }[];
  colors: RetroPalette;
}) {
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} transparent animationType="none" onRequestClose={onClose}>
      <Pressable
        style={[StyleSheet.absoluteFill, { backgroundColor: withAlpha(colors.ink, 0.4) }]}
        onPress={onClose}
        accessibilityRole="button"
        accessibilityLabel="Close menu"
      />
      <View
        accessibilityRole="menu"
        style={{
          position: "absolute",
          right: 12,
          top: insets.top + 58,
          minWidth: 220,
          backgroundColor: colors.panel,
          borderWidth: 3,
          borderColor: colors.ink,
          shadowColor: colors.ink,
          shadowOffset: { width: 4, height: 4 },
          shadowOpacity: 1,
          shadowRadius: 0,
          elevation: 6,
        }}
      >
        {items.map((item, i) => {
          const color = item.destructive ? colors.red : colors.white;
          return (
            <Pressable
              key={item.label}
              onPress={item.onPress}
              accessibilityRole="menuitem"
              accessibilityLabel={item.label}
              style={({ pressed }) => ({
                minHeight: 48,
                paddingHorizontal: 14,
                flexDirection: "row",
                alignItems: "center",
                gap: 10,
                borderTopWidth: i > 0 ? 2 : 0,
                borderColor: colors.ink,
                backgroundColor: pressed ? colors.panelLight : "transparent",
              })}
            >
              <PixelIcon name={item.icon} size={18} color={color} />
              <Text style={{ fontSize: 14, color }}>{item.label}</Text>
            </Pressable>
          );
        })}
      </View>
    </Modal>
  );
}

const createStyles = (c: RetroPalette) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: c.background },
    centered: { flex: 1, alignItems: "center", justifyContent: "center" },
    missing: { color: c.muted, fontSize: 15 },
    hero: { borderBottomWidth: 3, borderColor: c.ink },
    noPhoto: {
      backgroundColor: c.panel,
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
    },
    body: { padding: 16, gap: 20 },
    title: {
      fontFamily: headingFont.fontFamily,
      fontSize: 20,
      lineHeight: 24,
      letterSpacing: 1,
      color: c.paper,
    },
    meta: { fontSize: 13, color: c.muted },
    reasoning: { fontSize: 15, lineHeight: 22, color: c.white },
    wordCard: {
      backgroundColor: c.panel,
      borderWidth: 3,
      borderColor: c.ink,
    },
    wordRow: {
      minHeight: 56,
      paddingVertical: 8,
      paddingHorizontal: 12,
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
    },
    wordBody: {
      paddingHorizontal: 12,
      paddingBottom: 12,
      paddingTop: 4,
      gap: 10,
      borderTopWidth: 2,
      borderTopColor: c.ink,
    },
    wordDefinition: { fontSize: 14, lineHeight: 20, color: c.white },
    wordLink: {
      minHeight: 44,
      alignSelf: "flex-start",
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
    },
    wordLinkText: {
      fontFamily: headingFont.fontFamily,
      fontSize: 11,
      letterSpacing: 1,
      color: c.sky,
    },
    wordBar: { width: 6, alignSelf: "stretch" },
    word: { fontSize: 15, fontWeight: "700", color: c.white },
    rank: { fontFamily: headingFont.fontFamily, fontSize: 9, letterSpacing: 1 },
    meaning: { fontSize: 12, color: c.muted },
    grid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
    cell: {
      flexBasis: "47%",
      flexGrow: 1,
      paddingVertical: 8,
      paddingHorizontal: 10,
      gap: 2,
      backgroundColor: c.panel,
    },
    cellKey: { fontFamily: headingFont.fontFamily, fontSize: 9, letterSpacing: 1, color: c.muted },
    cellValue: { fontSize: 15, fontWeight: "700", color: c.white },
    footnote: { fontSize: 11, color: c.muted },
  });
