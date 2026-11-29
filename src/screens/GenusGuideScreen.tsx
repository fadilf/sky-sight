import {
  useFocusEffect,
  useNavigation,
  useRoute,
  type NavigationProp,
  type RouteProp,
} from "@react-navigation/native";
import { useCallback, useEffect, useRef, useState } from "react";
import { AccessibilityInfo, Keyboard, ScrollView, TextInput, View } from "react-native";
import { AltitudeChart, SpecialSection } from "../components/genera/AltitudeChart";
import { EntryPage } from "../components/genera/EntryPage";
import { ExpandingOverlay, type Frame } from "../components/ExpandingOverlay";
import {
  buildGeneraData,
  collectedSpecialIds,
  EMPTY_DATA,
  type EntryKey,
  type GeneraData,
  genusMatches,
  isGenusCollected,
  SPECIAL_KEY,
  specialMatches,
} from "../components/genera/model";
import {
  IconButton,
  PixelProgressBar,
  ScreenHeader,
  useHeaderColor,
} from "../components/pixel";
import { Text } from "../components/RetroText";
import { getCollectedKeys, getSightings } from "../storage/collection";
import { taxonomy } from "../taxonomy";
import { headingFont, pixelFont } from "../theme/retro";
import { useAppTheme } from "../theme/ThemeProvider";
import type { RootTabParamList } from "../navigation/types";

interface OpenEntry {
  key: EntryKey;
  from: Frame;
  fromColor: string;
}

export function GenusGuideScreen() {
  const { colors } = useAppTheme();
  const headerBg = useHeaderColor();
  const [data, setData] = useState<GeneraData>(EMPTY_DATA);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const [entry, setEntry] = useState<OpenEntry | null>(null);
  const [closing, setClosing] = useState(false);
  const [reduceMotion, setReduceMotion] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");

  const containerRef = useRef<View>(null);
  const tiles = useRef(new Map<EntryKey, View>());
  const refCallbacks = useRef(new Map<EntryKey, (el: View | null) => void>());
  const register = useCallback((key: EntryKey) => {
    let cb = refCallbacks.current.get(key);
    if (!cb) {
      cb = (el: View | null) => {
        if (el) tiles.current.set(key, el);
        else tiles.current.delete(key);
      };
      refCallbacks.current.set(key, cb);
    }
    return cb;
  }, []);

  useFocusEffect(
    useCallback(() => {
      let active = true;
      (async () => {
        try {
          const [keys, sightings] = await Promise.all([
            getCollectedKeys(),
            getSightings(),
          ]);
          if (active) setData(buildGeneraData(keys, sightings));
        } catch (e) {
          if (__DEV__) console.warn("[genera] Failed to load collection:", e);
        }
      })();
      return () => {
        active = false;
      };
    }, []),
  );

  useEffect(() => {
    AccessibilityInfo.isReduceMotionEnabled()
      .then(setReduceMotion)
      .catch(() => {});
    const sub = AccessibilityInfo.addEventListener(
      "reduceMotionChanged",
      setReduceMotion,
    );
    return () => sub.remove();
  }, []);

  const isCollectedKey = useCallback(
    (key: EntryKey) =>
      key === SPECIAL_KEY
        ? collectedSpecialIds(data).size > 0
        : isGenusCollected(data, key),
    [data],
  );

  const openEntry = useCallback(
    (key: EntryKey) => {
      if (entry || !size) return;
      Keyboard.dismiss();
      const fromColor = isCollectedKey(key) ? colors.panel : headerBg;
      const full: Frame = { x: 0, y: 0, w: size.w, h: size.h };
      const tile = tiles.current.get(key);
      const container = containerRef.current;
      if (!tile || !container) {
        setClosing(false);
        setEntry({ key, from: full, fromColor });
        return;
      }
      container.measureInWindow((cx, cy) => {
        tile.measureInWindow((x, y, w, h) => {
          setClosing(false);
          setEntry({
            key,
            from: w > 0 && h > 0 ? { x: x - cx, y: y - cy, w, h } : full,
            fromColor,
          });
        });
      });
    },
    [entry, size, isCollectedKey, colors.panel, headerBg],
  );

  const requestClose = useCallback(() => setClosing(true), []);
  const onClosed = useCallback(() => {
    setEntry(null);
    setClosing(false);
  }, []);

  // Deep link from elsewhere (e.g. an observation's "Open … in Genera"):
  // grow the requested entry open once the screen is measured.
  const route = useRoute<RouteProp<RootTabParamList, "GenusTab">>();
  const navigation = useNavigation<NavigationProp<RootTabParamList>>();
  const pendingOpen = route.params?.open;
  useEffect(() => {
    if (!pendingOpen || !size) return;
    if (entry) {
      if (entry.key === pendingOpen) {
        navigation.setParams({ open: undefined });
      } else {
        // A different entry is open: drop it, then this effect reruns and opens.
        setEntry(null);
        setClosing(false);
      }
      return;
    }
    navigation.setParams({ open: undefined });
    const known =
      pendingOpen === SPECIAL_KEY || taxonomy.genera.some((g) => g.id === pendingOpen);
    if (known) openEntry(pendingOpen);
  }, [pendingOpen, size, entry, openEntry, navigation]);

  const q = query.trim().toLowerCase();
  const firstMatch = (): EntryKey | undefined => {
    if (!q) return undefined;
    const g = taxonomy.genera.find((x) => genusMatches(x, q));
    if (g) return g.id;
    return specialMatches(q) ? SPECIAL_KEY : undefined;
  };
  const matchCount = q
    ? taxonomy.genera.filter((x) => genusMatches(x, q)).length +
      (specialMatches(q) ? 1 : 0)
    : 0;

  const toggleSearch = () => {
    if (searchOpen) {
      setQuery("");
      Keyboard.dismiss();
    }
    setSearchOpen(!searchOpen);
  };

  const total = taxonomy.genera.length;
  const got = taxonomy.genera.filter((g) => isGenusCollected(data, g.id)).length;
  const hidden = !!entry && !closing;

  return (
    <View
      ref={containerRef}
      style={{ flex: 1, backgroundColor: colors.background }}
      onLayout={(e) =>
        setSize({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })
      }
    >
      <View
        style={{ flex: 1 }}
        importantForAccessibility={hidden ? "no-hide-descendants" : "auto"}
        accessibilityElementsHidden={hidden}
      >
        <ScreenHeader
          title="Genera"
          subtitle="Field guide · WMO Cloud Atlas"
          right={
            <IconButton
              icon={searchOpen ? "close" : "search"}
              label={searchOpen ? "Close search" : "Search genera"}
              onPress={toggleSearch}
            />
          }
        >
          <View style={{ gap: 10 }}>
            {searchOpen ? (
              <View style={{ gap: 6, paddingRight: 4 }}>
                <TextInput
                  autoFocus
                  value={query}
                  onChangeText={setQuery}
                  placeholder="Search: cirrus, Cb, nacreous…"
                  placeholderTextColor={colors.muted}
                  returnKeyType="go"
                  autoCorrect={false}
                  autoCapitalize="none"
                  accessibilityLabel="Search cloud types"
                  onSubmitEditing={() => {
                    const key = firstMatch();
                    if (key) openEntry(key);
                  }}
                  style={{
                    ...pixelFont,
                    minHeight: 44,
                    paddingHorizontal: 12,
                    fontSize: 14,
                    color: colors.paper,
                    backgroundColor: colors.ink,
                    borderWidth: 2,
                    borderColor: colors.panelLight,
                  }}
                />
                {q ? (
                  <Text style={{ fontSize: 11, color: colors.muted }}>
                    {matchCount === 0
                      ? "No matching cloud type"
                      : `${matchCount} match${matchCount === 1 ? "" : "es"} highlighted · press go to open`}
                  </Text>
                ) : null}
              </View>
            ) : null}
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 10,
                paddingRight: 4,
              }}
            >
              <PixelProgressBar
                value={got}
                total={total}
                segments={total}
                cells={taxonomy.genera.map((g) => isGenusCollected(data, g.id))}
                accessibilityLabel={`${got} of ${total} genera collected`}
                style={{ flex: 1, gap: 3 }}
              />
              <Text
                style={{
                  fontFamily: headingFont.fontFamily,
                  fontSize: 12,
                  color: colors.yellow,
                }}
              >
                {got}
                <Text style={{ fontFamily: headingFont.fontFamily, color: colors.muted }}>
                  /{total}
                </Text>
              </Text>
            </View>
          </View>
        </ScreenHeader>

        <ScrollView
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{
            paddingHorizontal: 16,
            paddingTop: 14,
            paddingBottom: 24,
            gap: 12,
          }}
        >
          <AltitudeChart data={data} query={q} onOpen={openEntry} register={register} />
          <SpecialSection data={data} query={q} onOpen={openEntry} register={register} />
        </ScrollView>
      </View>

      {entry && size ? (
        <ExpandingOverlay
          key={entry.key}
          from={entry.from}
          size={size}
          fromColor={entry.fromColor}
          closing={closing}
          reduceMotion={reduceMotion}
          onRequestClose={requestClose}
          onClosed={onClosed}
          accessibilityLabel={
            entry.key === SPECIAL_KEY
              ? "Special clouds entry"
              : `${taxonomy.genera.find((g) => g.id === entry.key)?.name ?? ""} entry`
          }
        >
          <EntryPage entryKey={entry.key} data={data} onBack={requestClose} />
        </ExpandingOverlay>
      ) : null}
    </View>
  );
}
