import { useFocusEffect } from "@react-navigation/native";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import * as DocumentPicker from "expo-document-picker";
import { Directory } from "expo-file-system";
import { useCallback, useMemo, useRef, useState } from "react";
import {
  Alert,
  Pressable,
  SectionList,
  StyleSheet,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import { Text } from "../components/RetroText";
import { PixelIcon } from "../components/PixelIcon";
import {
  PixelButton,
  PixelPanel,
  PixelProgressBar,
  ScreenHeader,
} from "../components/pixel";
import { DexHeaderButton } from "../components/dex/DexHeaderButton";
import { DexLogTile } from "../components/dex/DexLogTile";
import {
  ExpandingOverlay,
  useReduceMotion,
  type Frame,
} from "../components/ExpandingOverlay";
import { SightingDetailView } from "./SightingDetailScreen";
import {
  BAND_FILTERS,
  buildEntries,
  filterEntries,
  groupByDay,
  pluralSightings,
  type BandFilter,
  type LogEntry,
  type LogSection,
} from "../components/dex/dexLog";
import type { DexStackParamList } from "../navigation/types";
import { allTaxa } from "../taxonomy";
import {
  getSightings,
  getStats,
  type CollectionStats,
  type Sighting,
} from "../storage/collection";
import { createBackup, restoreBackup } from "../storage/backup";
import {
  ensureBackupNotificationsEnabled,
  notifyBackupComplete,
} from "../notifications";
import { COLOR_SCHEMES, headingFont, pixelFont, type ColorSchemeId } from "../theme/retro";
import { useAppTheme } from "../theme/ThemeProvider";

type Props = NativeStackScreenProps<DexStackParamList, "DexGallery">;

const COLUMNS = 3;
const PAGE_PADDING = 16;
const COLUMN_GAP = 8;
const ROW_GAP = 12;

const isPickerCancellation = (error: unknown): boolean =>
  error instanceof Error && /cancel/i.test(error.message);

type OpenMenu = "none" | "filter" | "collection";

export function DexGalleryScreen({ navigation }: Props) {
  const { colorScheme, colors, setColorScheme } = useAppTheme();
  const { width } = useWindowDimensions();
  const [sightings, setSightings] = useState<Sighting[]>([]);
  const [stats, setStats] = useState<CollectionStats | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [importing, setImporting] = useState(false);
  const [openMenu, setOpenMenu] = useState<OpenMenu>("none");
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [band, setBand] = useState<BandFilter>("all");
  const [headerHeight, setHeaderHeight] = useState(0);
  // Observation opened in place: the tapped tile grows into the detail page.
  const [opened, setOpened] = useState<{ id: string; from: Frame } | null>(null);
  const [closing, setClosing] = useState(false);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const containerRef = useRef<View>(null);
  const tileViews = useRef(new Map<string, View>());
  const reduceMotion = useReduceMotion();

  const toggleMenu = (menu: Exclude<OpenMenu, "none">) =>
    setOpenMenu((open) => (open === menu ? "none" : menu));

  const reload = useCallback(async () => {
    const [rows, nextStats] = await Promise.all([getSightings(), getStats()]);
    setSightings(rows);
    setStats(nextStats);
  }, []);

  const onExport = useCallback(async () => {
    if (exporting) return;
    setExporting(true);
    try {
      const destination = await Directory.pickDirectoryAsync();
      Alert.alert(
        "BACKUP STARTED",
        "Keep Sky Sight open while your backup is generated.",
        [{ text: "OK" }],
        { cancelable: false }
      );
      const result = await createBackup(destination.uri);
      Alert.alert(
        "BACKUP GENERATED",
        `Saved as ${result.fileName}.`
      );

      // Notification delivery is optional and must not determine whether the
      // irreplaceable collection is actually exported.
      try {
        if (await ensureBackupNotificationsEnabled()) {
          await notifyBackupComplete(result.fileName);
        }
      } catch (e) {
        if (__DEV__) console.warn("[backup] Completion notification failed:", e);
      }

      if (__DEV__) {
        console.log(
          `[backup] ${result.sightingCount} sightings, ` +
            `${result.photoCount} photos -> ${result.fileName}`
        );
      }
    } catch (e) {
      if (!isPickerCancellation(e)) {
        Alert.alert(
          "BACKUP FAILED",
          e instanceof Error ? e.message : "Could not export your collection."
        );
      }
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
              await reload();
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
  }, [importing, reload]);

  useFocusEffect(
    useCallback(() => {
      let active = true;
      (async () => {
        try {
          const [rows, nextStats] = await Promise.all([getSightings(), getStats()]);
          if (active) {
            setSightings(rows);
            setStats(nextStats);
          }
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

  // Names, badges and first-catch (NEW) flags: computed once per load.
  const entries = useMemo(() => buildEntries(sightings), [sightings]);
  const visible = useMemo(
    () => filterEntries(entries, searchOpen ? query : "", band),
    [entries, searchOpen, query, band]
  );
  const sections = useMemo(() => groupByDay(visible, COLUMNS), [visible]);

  const tileSize = Math.floor(
    (width - PAGE_PADDING * 2 - COLUMN_GAP * (COLUMNS - 1)) / COLUMNS
  );
  const registerTile = useCallback((id: string, view: View | null) => {
    if (view) tileViews.current.set(id, view);
    else tileViews.current.delete(id);
  }, []);

  const openSighting = useCallback(
    (id: string) => {
      if (opened) return;
      const tile = tileViews.current.get(id);
      const container = containerRef.current;
      // Without a measured screen or tile, fall back to the regular push.
      if (!size || !tile || !container) {
        navigation.navigate("SightingDetail", { sightingId: id });
        return;
      }
      setOpenMenu("none");
      container.measureInWindow((cx, cy) => {
        tile.measureInWindow((x, y, w, h) => {
          setClosing(false);
          setOpened({
            id,
            from:
              w > 0 && h > 0
                ? { x: x - cx, y: y - cy, w, h }
                : { x: 0, y: 0, w: size.w, h: size.h },
          });
        });
      });
    },
    [opened, size, navigation]
  );

  const requestClose = useCallback(() => setClosing(true), []);
  const onOverlayClosed = useCallback(() => {
    setOpened(null);
    setClosing(false);
  }, []);
  const onDeleted = useCallback(() => {
    // The tile is gone, so skip the shrink and just refresh the log.
    setOpened(null);
    setClosing(false);
    void reload();
  }, [reload]);

  const total = sightings.length;
  const filtering = band !== "all" || (searchOpen && query.trim().length > 0);
  const subtitle = filtering
    ? `${visible.length} of ${pluralSightings(total)}`
    : pluralSightings(total);
  const uniqueTaxa = stats?.uniqueTaxa ?? 0;

  const clearFilters = () => {
    setBand("all");
    setQuery("");
    setSearchOpen(false);
  };

  const renderRow = useCallback(
    ({ item }: { item: LogEntry[] }) => (
      <View style={styles.row}>
        {item.map((entry) => (
          <DexLogTile
            key={entry.sighting.id}
            entry={entry}
            size={tileSize}
            onPress={openSighting}
            register={registerTile}
          />
        ))}
      </View>
    ),
    [tileSize, openSighting, registerTile]
  );

  const renderSectionHeader = useCallback(
    ({ section }: { section: LogSection }) => (
      <View accessibilityRole="header" style={styles.sectionHeader}>
        <Text style={[styles.sectionLabel, { color: colors.yellow }]}>
          {section.label}
        </Text>
        <Text style={[styles.sectionCount, { color: colors.muted }]}>
          {pluralSightings(section.count)}
        </Text>
        <View style={[styles.dashedRule, { borderColor: colors.panelLight }]} />
      </View>
    ),
    [colors]
  );

  return (
    <View
      ref={containerRef}
      collapsable={false}
      onLayout={(e) =>
        setSize({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })
      }
      style={[styles.container, { backgroundColor: colors.background }]}
    >
      <View onLayout={(e) => setHeaderHeight(e.nativeEvent.layout.height)}>
        <ScreenHeader
          title="FIELD LOG"
          subtitle={subtitle}
          right={
            <>
              <DexHeaderButton
                icon="search"
                label={searchOpen ? "Close search" : "Search sightings"}
                active={searchOpen}
                expanded={searchOpen}
                onPress={() => {
                  setOpenMenu("none");
                  if (searchOpen) setQuery("");
                  setSearchOpen((open) => !open);
                }}
              />
              <DexHeaderButton
                icon="filter"
                label="Filter by altitude"
                active={band !== "all"}
                expanded={openMenu === "filter"}
                onPress={() => toggleMenu("filter")}
              />
              <DexHeaderButton
                icon="more-vertical"
                label="Collection menu"
                expanded={openMenu === "collection"}
                onPress={() => toggleMenu("collection")}
              />
            </>
          }
        >
          <View style={styles.progressRow}>
            <PixelProgressBar
              value={uniqueTaxa}
              total={allTaxa.length}
              segments={28}
              accessibilityLabel={`${uniqueTaxa} of ${allTaxa.length} taxa collected`}
              style={styles.progressBar}
            />
            <Text style={[styles.progressCount, { color: colors.yellow }]}>
              {uniqueTaxa}
              <Text style={[styles.progressCount, { color: colors.muted }]}>
                /{allTaxa.length}
              </Text>
            </Text>
          </View>
          {searchOpen ? (
            <View
              style={[
                styles.searchRow,
                { backgroundColor: colors.panel, borderColor: colors.ink },
              ]}
            >
              <PixelIcon name="search" size={16} color={colors.muted} />
              <TextInput
                autoFocus
                value={query}
                onChangeText={setQuery}
                placeholder="Search sightings"
                placeholderTextColor={colors.muted}
                selectionColor={colors.yellow}
                returnKeyType="search"
                autoCorrect={false}
                autoCapitalize="none"
                accessibilityLabel="Search sightings by name"
                style={[styles.searchInput, { color: colors.paper }]}
              />
              {query ? (
                <DexHeaderButton
                  icon="close"
                  label="Clear search"
                  onPress={() => setQuery("")}
                />
              ) : null}
            </View>
          ) : null}
        </ScreenHeader>
      </View>

      {loaded && total === 0 ? (
        <PixelPanel style={styles.empty}>
          <PixelIcon name="cloud" size={48} color={colors.muted} />
          <Text style={[styles.emptyTitle, { color: colors.paper }]}>DEX DATA EMPTY</Text>
          <Text style={[styles.emptyBody, { color: colors.muted }]}>
            Head to the Camera tab to capture and identify your first cloud.
          </Text>
        </PixelPanel>
      ) : loaded && visible.length === 0 ? (
        <View style={styles.noMatches}>
          <Text style={[styles.emptyTitle, { color: colors.paper }]}>NO MATCHES</Text>
          <Text style={[styles.emptyBody, { color: colors.muted }]}>
            No sightings match this search or filter.
          </Text>
          <PixelButton label="Clear filters" variant="ghost" onPress={clearFilters} />
        </View>
      ) : (
        <SectionList
          sections={sections}
          keyExtractor={(row) => row[0].sighting.id}
          renderItem={renderRow}
          renderSectionHeader={renderSectionHeader}
          stickySectionHeadersEnabled={false}
          contentContainerStyle={styles.scroll}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          // Each row mounts three DexThumbnailImages (posterized on mount), so
          // keep the render window small for large collections.
          initialNumToRender={4}
          maxToRenderPerBatch={3}
          updateCellsBatchingPeriod={50}
          windowSize={5}
          removeClippedSubviews
        />
      )}

      {openMenu !== "none" ? (
        <Pressable
          accessibilityLabel="Close menu"
          style={styles.menuScrim}
          onPress={() => setOpenMenu("none")}
        />
      ) : null}

      {openMenu === "filter" ? (
        <View
          style={[
            styles.menu,
            styles.filterMenu,
            {
              top: headerHeight - 6,
              backgroundColor: colors.panel,
              borderColor: colors.ink,
              shadowColor: colors.ink,
            },
          ]}
        >
          <Text style={[styles.menuTitle, { color: colors.muted }]}>ALTITUDE</Text>
          {BAND_FILTERS.map((option) => {
            const selected = option.id === band;
            return (
              <Pressable
                key={option.id}
                accessibilityRole="radio"
                accessibilityState={{ selected }}
                onPress={() => {
                  setBand(option.id);
                  setOpenMenu("none");
                }}
                style={({ pressed }) => [
                  styles.menuOption,
                  selected && { backgroundColor: colors.panelLight },
                  pressed && { backgroundColor: colors.panelLight },
                ]}
              >
                <Text
                  style={[
                    styles.menuItemText,
                    { color: selected ? colors.yellow : colors.paper },
                  ]}
                >
                  {option.label.toUpperCase()}
                  {selected ? "  ✓" : ""}
                </Text>
              </Pressable>
            );
          })}
        </View>
      ) : null}

      {openMenu === "collection" ? (
        <View
          style={[
            styles.menu,
            styles.collectionMenu,
            {
              top: headerHeight - 6,
              backgroundColor: colors.panel,
              borderColor: colors.ink,
              shadowColor: colors.ink,
            },
          ]}
        >
          <View style={styles.menuSection}>
            <Text style={[styles.menuTitle, { color: colors.muted }]}>COLOR SCHEME</Text>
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
                    styles.menuOption,
                    selected && { backgroundColor: colors.panelLight },
                    pressed && { backgroundColor: colors.panelLight },
                  ]}
                >
                  <View style={styles.swatches}>
                    {[option.colors.background, option.colors.panel, option.colors.yellow].map((color) => (
                      <View
                        key={color}
                        style={[styles.swatch, { backgroundColor: color, borderColor: option.colors.ink }]}
                      />
                    ))}
                  </View>
                  <Text
                    style={[
                      styles.schemeName,
                      { color: selected ? colors.yellow : colors.paper },
                    ]}
                  >
                    {option.name.toUpperCase()}
                    {selected ? "  ✓" : ""}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          <View style={[styles.menuDivider, { backgroundColor: colors.ink }]} />
          <Pressable
            disabled={exporting}
            accessibilityRole="button"
            style={({ pressed }) => [
              styles.menuOption,
              pressed && { backgroundColor: colors.panelLight },
            ]}
            onPress={() => {
              setOpenMenu("none");
              void onExport();
            }}
          >
            <PixelIcon name="download" size={16} color={colors.paper} />
            <Text style={[styles.menuItemText, { color: colors.paper }]}>
              {exporting ? "EXPORTING..." : "EXPORT BACKUP"}
            </Text>
          </Pressable>
          <View style={[styles.menuDivider, { backgroundColor: colors.ink }]} />
          <Pressable
            disabled={importing}
            accessibilityRole="button"
            style={({ pressed }) => [
              styles.menuOption,
              pressed && { backgroundColor: colors.panelLight },
            ]}
            onPress={() => {
              setOpenMenu("none");
              void onImport();
            }}
          >
            <PixelIcon name="upload" size={16} color={colors.yellow} />
            <Text style={[styles.menuItemText, { color: colors.yellow }]}>
              {importing ? "RESTORING..." : "RESTORE BACKUP"}
            </Text>
          </Pressable>
        </View>
      ) : null}

      {opened && size ? (
        <ExpandingOverlay
          key={opened.id}
          from={opened.from}
          size={size}
          fromColor={colors.panelLight}
          closing={closing}
          reduceMotion={reduceMotion}
          onRequestClose={requestClose}
          onClosed={onOverlayClosed}
          accessibilityLabel="Observation"
        >
          <SightingDetailView
            sightingId={opened.id}
            onBack={requestClose}
            onDeleted={onDeleted}
          />
        </ExpandingOverlay>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  progressRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingRight: 4,
  },
  progressBar: {
    flex: 1,
  },
  progressCount: {
    fontFamily: headingFont.fontFamily,
    fontSize: 12,
  },
  searchRow: {
    marginTop: 10,
    marginRight: 4,
    minHeight: 44,
    borderWidth: 3,
    flexDirection: "row",
    alignItems: "center",
    paddingLeft: 10,
    gap: 8,
  },
  searchInput: {
    ...pixelFont,
    flex: 1,
    fontSize: 14,
    paddingVertical: 8,
  },
  scroll: {
    paddingHorizontal: PAGE_PADDING,
    paddingBottom: 32,
  },
  sectionHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingTop: 16,
    paddingBottom: ROW_GAP,
  },
  sectionLabel: {
    fontFamily: headingFont.fontFamily,
    fontSize: 13,
    letterSpacing: 2,
  },
  sectionCount: {
    fontSize: 12,
  },
  dashedRule: {
    flex: 1,
    height: 0,
    borderTopWidth: 2,
    borderStyle: "dashed",
  },
  row: {
    flexDirection: "row",
    gap: COLUMN_GAP,
    marginBottom: ROW_GAP,
    alignItems: "flex-start",
  },
  menuScrim: {
    ...StyleSheet.absoluteFill,
    zIndex: 2,
  },
  menu: {
    position: "absolute",
    right: 12,
    borderWidth: 3,
    shadowOffset: { width: 4, height: 4 },
    shadowOpacity: 1,
    shadowRadius: 0,
    elevation: 8,
    zIndex: 3,
  },
  filterMenu: {
    width: 180,
    paddingVertical: 8,
  },
  collectionMenu: {
    width: 240,
  },
  menuSection: {
    paddingVertical: 8,
  },
  menuTitle: {
    fontFamily: headingFont.fontFamily,
    fontSize: 9,
    letterSpacing: 1,
    paddingHorizontal: 14,
    paddingTop: 2,
    paddingBottom: 6,
  },
  menuOption: {
    minHeight: 44,
    flexDirection: "row",
    alignItems: "center",
    gap: 9,
    paddingHorizontal: 14,
    paddingVertical: 6,
  },
  menuItemText: {
    fontFamily: headingFont.fontFamily,
    fontSize: 11,
    letterSpacing: 1,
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
    fontFamily: headingFont.fontFamily,
    fontSize: 10,
    flexShrink: 1,
  },
  menuDivider: {
    height: 2,
  },
  empty: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 40,
    margin: 24,
    gap: 10,
  },
  noMatches: {
    alignItems: "center",
    paddingHorizontal: 40,
    paddingTop: 48,
    gap: 12,
  },
  emptyTitle: {
    fontFamily: headingFont.fontFamily,
    fontSize: 16,
    letterSpacing: 1,
    marginTop: 6,
  },
  emptyBody: {
    fontSize: 12,
    textAlign: "center",
    lineHeight: 20,
  },
});
