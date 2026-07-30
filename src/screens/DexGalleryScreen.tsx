import { useFocusEffect } from "@react-navigation/native";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import * as DocumentPicker from "expo-document-picker";
import { Directory } from "expo-file-system";
import { useCallback, useMemo, useState } from "react";
import {
  Alert,
  FlatList,
  Pressable,
  StyleSheet,
  View,
} from "react-native";
import { Text } from "../components/RetroText";
import { PosterizedDexImage } from "../components/PosterizedDexImage";
import { PixelIcon } from "../components/PixelIcon";
import { SkySightLogo } from "../components/SkySightLogo";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { DexStackParamList } from "../navigation/types";
import { formatObservation } from "../taxonomy";
import { getSightings, type Sighting } from "../storage/collection";
import { createBackup, restoreBackup } from "../storage/backup";
import {
  ensureBackupNotificationsEnabled,
  notifyBackupComplete,
} from "../notifications";
import { formatRelativeTime } from "../utils/time";
import { COLOR_SCHEMES, headingFont, pixelButton, pixelFont, pixelPanel, RETRO, type ColorSchemeId } from "../theme/retro";
import { useAppTheme, usePaletteStyleRefresh } from "../theme/ThemeProvider";

type Props = NativeStackScreenProps<DexStackParamList, "DexGallery">;

const isPickerCancellation = (error: unknown): boolean =>
  error instanceof Error && /cancel/i.test(error.message);

export function DexGalleryScreen({ navigation }: Props) {
  const insets = useSafeAreaInsets();
  usePaletteStyleRefresh(() => { styles = createStyles(); });
  const { colorScheme, colors, setColorScheme } = useAppTheme();
  const [sightings, setSightings] = useState<Sighting[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [importing, setImporting] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);

  const onExport = useCallback(async () => {
    if (exporting) return;
    setExporting(true);
    try {
      const destination = await Directory.pickDirectoryAsync();
      Alert.alert(
        "BACKUP STARTED",
        "Your backup is being generated. You'll receive a notification when it is ready.",
        [{ text: "OK" }],
        { cancelable: false }
      );
      void (async () => {
        try {
          const canNotify = await ensureBackupNotificationsEnabled();
          const result = await createBackup(destination.uri);
          if (canNotify) {
            await notifyBackupComplete(result.fileName);
          } else {
            Alert.alert(
              "BACKUP GENERATED",
              `Saved as ${result.fileName}. Enable notifications to receive this confirmation outside the app.`
            );
          }
          if (__DEV__) {
            console.log(
              `[backup] ${result.sightingCount} sightings, ` +
                `${result.photoCount} photos -> ${result.fileName}`
            );
          }
        } catch (e) {
          Alert.alert(
            "BACKUP FAILED",
            e instanceof Error
              ? e.message
              : "Could not export your collection."
          );
        } finally {
          setExporting(false);
        }
      })();
    } catch (e) {
      if (!isPickerCancellation(e)) {
        Alert.alert(
          "BACKUP FAILED",
          e instanceof Error ? e.message : "Could not choose a save location."
        );
      }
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

  const hero = sightings[0];
  // Group the non-hero sightings into bento rows once per data change, so the
  // FlatList can virtualize by row (off-screen rows unmount) while keeping the
  // tall/tall · full · short/short layout.
  const rows = useMemo(() => buildRows(sightings.slice(1)), [sightings]);

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      {menuOpen ? (
        <Pressable
          accessibilityLabel="Close collection menu"
          style={styles.menuScrim}
          onPress={() => setMenuOpen(false)}
        />
      ) : null}
      <View style={[styles.header, { paddingTop: insets.top + 12 }]}>
        <View>
          <View style={styles.titleRow}>
            <SkySightLogo size={34} />
            <Text style={[styles.title, { color: colors.paper }]}>SKY SIGHT</Text>
          </View>
          <Text style={[styles.subtitle, { color: colors.muted }]}>CLOUDDEX // FIELD UNIT</Text>
        </View>
        <View style={styles.headerActions}>
          <Pressable
            onPress={() => setMenuOpen((open) => !open)}
            accessibilityLabel="Open collection menu"
            accessibilityRole="button"
            accessibilityState={{ expanded: menuOpen }}
            style={({ pressed }) => [
              styles.iconButton,
              pressed && styles.pressed,
            ]}
          >
            <PixelIcon name="more-horizontal" size={24} color={colors.paper} />
          </Pressable>
          {menuOpen ? (
            <View style={[styles.overflowMenu, { backgroundColor: colors.panel, borderColor: colors.ink, shadowColor: colors.ink }]}>
              <View style={styles.schemeSection}>
                <Text style={[styles.schemeTitle, { color: colors.muted }]}>COLOR SCHEME</Text>
                {(Object.keys(COLOR_SCHEMES) as ColorSchemeId[]).map((scheme) => {
                  const option = COLOR_SCHEMES[scheme];
                  const selected = scheme === colorScheme;
                  return (
                    <Pressable
                      key={scheme}
                      accessibilityRole="radio"
                      accessibilityState={{ selected }}
                      onPress={() => setColorScheme(scheme)}
                      style={({ pressed }) => [
                        styles.schemeOption,
                        selected && { backgroundColor: colors.panelLight },
                        pressed && styles.menuItemPressed,
                      ]}
                    >
                      <View style={styles.swatches}>
                        {[option.colors.background, option.colors.panel, option.colors.yellow].map((color) => (
                          <View key={color} style={[styles.swatch, { backgroundColor: color, borderColor: option.colors.ink }]} />
                        ))}
                      </View>
                      <Text style={[styles.schemeName, { color: selected ? colors.yellow : colors.paper }]}>
                        {option.name.toUpperCase()}{selected ? "  ✓" : ""}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
              <View style={[styles.menuDivider, { backgroundColor: colors.ink }]} />
              <Pressable
                disabled={exporting}
                style={({ pressed }) => [
                  styles.menuItem,
                  pressed && styles.menuItemPressed,
                ]}
                onPress={() => {
                  setMenuOpen(false);
                  void onExport();
                }}
              >
                <Text style={[styles.menuItemText, { color: colors.paper }]}>
                  {exporting ? "EXPORTING..." : "EXPORT BACKUP"}
                </Text>
              </Pressable>
              <View style={[styles.menuDivider, { backgroundColor: colors.ink }]} />
              <Pressable
                disabled={importing}
                style={({ pressed }) => [
                  styles.menuItem,
                  pressed && styles.menuItemPressed,
                ]}
                onPress={() => {
                  setMenuOpen(false);
                  void onImport();
                }}
              >
                <Text style={[styles.menuItemText, styles.restoreText, { color: colors.yellow }]}>
                  {importing ? "RESTORING..." : "RESTORE BACKUP"}
                </Text>
              </Pressable>
            </View>
          ) : null}
        </View>
      </View>

      {loaded && sightings.length === 0 ? (
        <View style={styles.empty}>
          <PixelIcon name="cloud" size={48} color="#3a4a66" />
          <Text style={styles.emptyTitle}>DEX DATA EMPTY</Text>
          <Text style={styles.emptyBody}>
            Head to the Camera tab to capture and identify your first cloud.
          </Text>
        </View>
      ) : (
        <FlatList
          data={rows}
          keyExtractor={(row) => row.key}
          renderItem={({ item }) => (
            <GridRow
              row={item}
              onPressItem={(id) =>
                navigation.navigate("SightingDetail", { sightingId: id })
              }
            />
          )}
          ListHeaderComponent={
            hero ? (
              <HeroCard
                sighting={hero}
                onPress={() =>
                  navigation.navigate("SightingDetail", { sightingId: hero.id })
                }
              />
            ) : null
          }
          contentContainerStyle={styles.scroll}
          showsVerticalScrollIndicator={false}
          removeClippedSubviews
          initialNumToRender={6}
          maxToRenderPerBatch={6}
          windowSize={7}
        />
      )}
    </View>
  );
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

/** A bento row: one full-width card, or a side-by-side pair. `index` is the
 * card's position in the non-hero list, so GridCard derives the same variant
 * (tall/full/short) it did under the old flex-wrap grid. */
interface GridRowData {
  key: string;
  items: { sighting: Sighting; index: number }[];
}

/**
 * Chunks the non-hero sightings into bento rows following the repeating
 * tall·tall / full / short·short pattern: full tiles get their own row, tall and
 * short tiles pair up. A trailing odd tile renders alone (left-aligned), same as
 * the previous flex-wrap behavior.
 */
function buildRows(items: Sighting[]): GridRowData[] {
  const rows: GridRowData[] = [];
  let i = 0;
  while (i < items.length) {
    const variant = GRID_VARIANTS[i % GRID_VARIANTS.length];
    const row = [{ sighting: items[i], index: i }];
    if (variant !== "full" && i + 1 < items.length) {
      row.push({ sighting: items[i + 1], index: i + 1 });
    }
    rows.push({ key: items[i].id, items: row });
    i += row.length;
  }
  return rows;
}

function GridRow({
  row,
  onPressItem,
}: {
  row: GridRowData;
  onPressItem: (id: string) => void;
}) {
  return (
    <View style={styles.row}>
      {row.items.map(({ sighting, index }) => (
        <GridCard
          key={sighting.id}
          sighting={sighting}
          index={index}
          onPress={() => onPressItem(sighting.id)}
        />
      ))}
    </View>
  );
}

/** Bottom-of-card overlay: a cloud-type pill and a time-ago pill. */
function Pills({ sighting }: { sighting: Sighting }) {
  return (
    <View style={styles.pillRow}>
      <View style={styles.pill}>
        <Text style={styles.pillText} numberOfLines={2}>
          {formatObservation(sighting.observation)}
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
    return <PosterizedDexImage uri={uri} style={style} />;
  }
  return (
    <View style={[style, styles.placeholder]}>
      <PixelIcon name="cloud" size={24} color="#3a4a66" />
    </View>
  );
}

const createStyles = () => StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: RETRO.background,
  },
  header: {
    paddingHorizontal: 20,
    paddingBottom: 12,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-end",
    zIndex: 3,
  },
  title: {
    ...headingFont,
    color: RETRO.paper,
    fontSize: 25,
    fontWeight: "900",
    letterSpacing: 1.5,
  },
  titleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 9,
  },
  subtitle: {
    ...pixelFont,
    color: RETRO.muted,
    fontSize: 10,
    fontWeight: "700",
    letterSpacing: 1.2,
    marginTop: 4,
  },
  headerActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    position: "relative",
  },
  iconButton: {
    ...pixelButton,
    width: 38,
    height: 38,
    backgroundColor: RETRO.panel,
    alignItems: "center",
    justifyContent: "center",
  },
  pressed: {
    opacity: 0.85,
    transform: [{ translateX: 2 }, { translateY: 2 }],
  },
  scroll: {
    padding: 16,
    paddingBottom: 32,
  },
  row: {
    flexDirection: "row",
    justifyContent: "space-between",
  },
  card: {
    ...pixelPanel,
    backgroundColor: RETRO.panel,
    overflow: "hidden",
    marginBottom: 16,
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
    ...StyleSheet.absoluteFill,
    backgroundColor: "#1d2940",
  },
  menuScrim: {
    ...StyleSheet.absoluteFill,
    zIndex: 2,
  },
  overflowMenu: {
    ...pixelPanel,
    position: "absolute",
    right: 0,
    top: 46,
    width: 232,
    backgroundColor: RETRO.panel,
    zIndex: 4,
  },
  menuItem: {
    paddingHorizontal: 14,
    paddingVertical: 13,
  },
  menuItemPressed: {
    backgroundColor: RETRO.panelLight,
  },
  menuItemText: {
    ...pixelFont,
    color: RETRO.paper,
    fontSize: 12,
    fontWeight: "900",
  },
  schemeSection: {
    paddingVertical: 8,
  },
  schemeTitle: {
    ...pixelFont,
    fontSize: 9,
    fontWeight: "900",
    letterSpacing: 1,
    paddingHorizontal: 14,
    paddingTop: 2,
    paddingBottom: 6,
  },
  schemeOption: {
    minHeight: 38,
    flexDirection: "row",
    alignItems: "center",
    gap: 9,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  swatches: {
    flexDirection: "row",
  },
  swatch: {
    width: 14,
    height: 18,
    borderWidth: 1,
  },
  schemeName: {
    ...pixelFont,
    fontSize: 10,
    fontWeight: "900",
    flexShrink: 1,
  },
  restoreText: {
    color: RETRO.yellow,
  },
  menuDivider: {
    height: 2,
    backgroundColor: RETRO.ink,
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
    backgroundColor: "rgba(16, 24, 47, 0.88)",
    borderWidth: 2,
    borderColor: RETRO.paper,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 2,
    maxWidth: "100%",
  },
  pillText: {
    ...pixelFont,
    color: RETRO.paper,
    fontSize: 10,
    fontWeight: "900",
    textTransform: "capitalize",
  },
  empty: {
    ...pixelPanel,
    backgroundColor: RETRO.panel,
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 40,
    margin: 24,
    gap: 10,
  },
  emptyTitle: {
    ...pixelFont,
    color: RETRO.paper,
    fontSize: 17,
    fontWeight: "900",
    marginTop: 6,
  },
  emptyBody: {
    ...pixelFont,
    color: RETRO.muted,
    fontSize: 12,
    textAlign: "center",
    lineHeight: 20,
  },
});

let styles = createStyles();
