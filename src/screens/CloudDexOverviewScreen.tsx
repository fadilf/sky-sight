/**
 * CloudDex overview: the one 56-taxon progress number broken down by kind and
 * rarity, forecast-based "up next" hints, nearest goals and milestones from
 * data/achievements.json. Opened by tapping the split bar on the Index tab.
 */
import { useFocusEffect } from "@react-navigation/native";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import * as Location from "expo-location";
import { useCallback, useMemo, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, View } from "react-native";
import { SplitBar } from "../components/CloudDexBar";
import { PixelIcon } from "../components/PixelIcon";
import { PixelPanel, ScreenHeader, SectionHeading, Tag } from "../components/pixel";
import { Text } from "../components/RetroText";
import type { IndexStackParamList } from "../navigation/types";
import {
  closestGoals,
  evaluateMilestones,
  type Milestone,
  type TierId,
} from "../progress/achievements";
import {
  computeProgress,
  kindColor,
  rarityColor,
  remainingRareOrRarer,
  type DexProgress,
} from "../progress/progress";
import { getCollectedKeys, getSightings, type Sighting } from "../storage/collection";
import { getGenus, resolve, taxonKey } from "../taxonomy";
import type { TaxonKind } from "../taxonomy/types";
import { headingFont, type RetroPalette } from "../theme/retro";
import { useAppTheme } from "../theme/ThemeProvider";
import {
  formatPredictionWindow,
  predictClouds,
  weather,
  type CloudPrediction,
  type GeoPoint,
} from "../weather";

type Props = NativeStackScreenProps<IndexStackParamList, "CloudDexOverview">;

interface UpNext {
  prediction: CloudPrediction;
  genusNew: boolean;
  targets: { kind: TaxonKind; id: string; name: string }[];
}

type ForecastState =
  | { status: "loading" }
  | { status: "none"; reason: string }
  | { status: "ready"; place: string; items: UpNext[] };

const MILESTONE_PREVIEW = 8;

const KIND_WORD: Record<TaxonKind, string> = {
  genus: "genus",
  species: "species",
  variety: "variety",
  feature: "feature",
  accessory: "accessory",
  special: "special",
};

const tierColor = (c: RetroPalette, t: TierId) =>
  t === "bronze" ? c.red : t === "silver" ? c.paper : t === "gold" ? c.yellow : c.sky;

/** Where to forecast: the device (if already permitted), else the latest located sighting. */
async function forecastPoint(
  sightings: Sighting[]
): Promise<{ point: GeoPoint; place: string } | null> {
  try {
    const perm = await Location.getForegroundPermissionsAsync();
    if (perm.granted) {
      const pos =
        (await Location.getLastKnownPositionAsync({ maxAge: 30 * 60_000 })) ??
        (await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }));
      if (pos) {
        return {
          point: { latitude: pos.coords.latitude, longitude: pos.coords.longitude },
          place: "your location",
        };
      }
    }
  } catch {
    // fall through to the last sighting
  }
  const last = [...sightings]
    .filter((s) => s.latitude != null && s.longitude != null)
    .sort((a, b) => (b.observedAt ?? b.createdAt) - (a.observedAt ?? a.createdAt))[0];
  return last
    ? {
        point: { latitude: last.latitude as number, longitude: last.longitude as number },
        place: "your last sighting",
      }
    : null;
}

/** New dex entries a predicted genus could bring, from its valid sub-taxa. */
function targetsFor(genusId: string, collected: Set<string>): UpNext["targets"] {
  const g = getGenus(genusId);
  if (!g) return [];
  const pools: [TaxonKind, string[]][] = [
    ["species", g.valid_species],
    ["variety", g.valid_varieties],
    ["feature", g.valid_features],
    ["accessory", g.valid_accessories],
  ];
  const out: UpNext["targets"] = [];
  for (const [kind, ids] of pools) {
    for (const id of ids) {
      if (collected.has(taxonKey(kind, id))) continue;
      out.push({ kind, id, name: resolve({ kind, id })?.name ?? id });
    }
  }
  return out;
}

export function CloudDexOverviewScreen({ navigation }: Props) {
  const { colors } = useAppTheme();
  const [collected, setCollected] = useState<Set<string> | null>(null);
  const [sightings, setSightings] = useState<Sighting[]>([]);
  const [forecast, setForecast] = useState<ForecastState>({ status: "loading" });
  const [openKind, setOpenKind] = useState<TaxonKind | null>(null);
  const [showAllMilestones, setShowAllMilestones] = useState(false);

  useFocusEffect(
    useCallback(() => {
      let active = true;
      (async () => {
        try {
          const [keys, rows] = await Promise.all([getCollectedKeys(), getSightings()]);
          if (!active) return;
          setCollected(keys);
          setSightings(rows);
          const where = await forecastPoint(rows);
          if (!where) {
            if (active) setForecast({ status: "none", reason: "Turn on location or log a sighting with a location to get forecast hints." });
            return;
          }
          const fc = await weather.getForecast(where.point, { hours: 24 });
          const items = predictClouds(fc)
            .slice(0, 3)
            .map((p) => ({
              prediction: p,
              genusNew: !keys.has(taxonKey("genus", p.genus)),
              targets: targetsFor(p.genus, keys),
            }));
          if (active) setForecast({ status: "ready", place: where.place, items });
        } catch (e) {
          if (__DEV__) console.warn("[overview] load failed:", e);
          if (active) setForecast({ status: "none", reason: "Couldn't load the forecast right now." });
        }
      })();
      return () => {
        active = false;
      };
    }, [])
  );

  const progress: DexProgress | null = useMemo(
    () => (collected ? computeProgress(collected) : null),
    [collected]
  );
  const milestones = useMemo(
    () => (collected ? evaluateMilestones(sightings, collected) : []),
    [sightings, collected]
  );

  const header = <ScreenHeader title="CloudDex" onBack={() => navigation.goBack()} />;
  if (!progress) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.background }}>
        {header}
        <ActivityIndicator color={colors.sky} style={{ marginTop: 40 }} />
      </View>
    );
  }

  const left = progress.total - progress.got;
  const pct = Math.round((progress.got / progress.total) * 100);
  const earned = milestones.filter((m) => m.status === "earned");
  const ordered = [
    ...earned,
    ...milestones.filter((m) => m.status === "locked"),
    ...milestones.filter((m) => m.status === "untracked"),
  ];
  const shownMilestones = showAllMilestones ? ordered : ordered.slice(0, MILESTONE_PREVIEW);
  const closest = closestGoals(milestones);
  const rareLeft = remainingRareOrRarer(progress);

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      {header}
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 40, gap: 26 }}>
        {/* Summary */}
        <PixelPanel style={{ padding: 16, gap: 12 }}>
          <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 10 }}>
            <Text style={{ fontFamily: headingFont.fontFamily, fontSize: 44, lineHeight: 48, color: colors.yellow }}>
              {progress.got}
            </Text>
            <Text style={{ fontFamily: headingFont.fontFamily, fontSize: 22, lineHeight: 34, color: colors.muted }}>
              / {progress.total}
            </Text>
            <View style={{ flex: 1, alignItems: "flex-end" }}>
              <Text style={{ fontSize: 13, color: colors.muted }}>{pct}% catalogued</Text>
              <Text style={{ fontSize: 13, color: colors.white }}>
                {left === 0 ? "Complete!" : `${left} to find`}
              </Text>
            </View>
          </View>
          <View style={{ flexDirection: "row" }}>
            <SplitBar progress={progress} height={16} emptyColor={colors.background} />
          </View>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12, rowGap: 6 }}>
            {progress.groups.map((g) => (
              <View key={g.kind} style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
                <View style={{ width: 10, height: 10, backgroundColor: kindColor(colors, g.kind) }} />
                <Text style={{ fontSize: 11, color: colors.muted }}>{g.label}</Text>
              </View>
            ))}
          </View>
        </PixelPanel>

        {/* By kind */}
        <View style={{ gap: 8 }}>
          <SectionHeading label="By kind" />
          {progress.groups.map((g) => {
            const open = openKind === g.kind;
            const color = kindColor(colors, g.kind);
            return (
              <View key={g.kind} style={{ backgroundColor: colors.panel, borderWidth: 3, borderColor: colors.ink }}>
                <Pressable
                  onPress={() => setOpenKind(open ? null : g.kind)}
                  accessibilityRole="button"
                  accessibilityState={{ expanded: open }}
                  accessibilityLabel={`${g.label}, ${g.got} of ${g.total}`}
                  style={({ pressed }) => ({
                    minHeight: 52,
                    paddingVertical: 8,
                    paddingHorizontal: 12,
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 10,
                    opacity: pressed ? 0.8 : 1,
                  })}
                >
                  <View style={{ width: 6, alignSelf: "stretch", backgroundColor: color }} />
                  <View style={{ flex: 1, gap: 6 }}>
                    <View style={{ flexDirection: "row", alignItems: "baseline", gap: 8 }}>
                      <Text style={{ fontSize: 15, fontWeight: "700", color: colors.white }}>{g.label}</Text>
                      <Text style={{ fontFamily: headingFont.fontFamily, fontSize: 12, color: colors.yellow }}>
                        {g.got}
                        <Text style={{ fontFamily: headingFont.fontFamily, fontSize: 12, color: colors.muted }}>/{g.total}</Text>
                      </Text>
                      <Text style={{ fontSize: 11, color: colors.muted }}>
                        {g.total - g.got === 0 ? "complete" : `${g.total - g.got} left`}
                      </Text>
                    </View>
                    <View style={{ flexDirection: "row", gap: 2, height: 8, width: `${Math.round((g.total / 15) * 100)}%` }}>
                      {g.items.map((it) => (
                        <View key={it.id} style={{ flex: 1, backgroundColor: it.got ? color : colors.background }} />
                      ))}
                    </View>
                  </View>
                  <PixelIcon name={open ? "chevron-up" : "chevron-down"} size={18} color={colors.muted} />
                </Pressable>
                {open ? (
                  <View
                    style={{
                      padding: 12,
                      paddingTop: 10,
                      borderTopWidth: 2,
                      borderTopColor: colors.ink,
                      flexDirection: "row",
                      flexWrap: "wrap",
                      gap: 6,
                    }}
                  >
                    {g.items.map((it) => (
                      <View
                        key={it.id}
                        style={{
                          minHeight: 30,
                          paddingHorizontal: 8,
                          justifyContent: "center",
                          borderWidth: 2,
                          borderStyle: it.got ? "solid" : "dashed",
                          borderColor: it.got ? colors.ink : colors.panelLight,
                          backgroundColor: it.got ? colors.background : "transparent",
                        }}
                      >
                        <Text style={{ fontSize: 12, color: it.got ? colors.white : colors.muted }}>
                          {it.got ? "✓ " : ""}
                          {it.name}
                        </Text>
                      </View>
                    ))}
                  </View>
                ) : null}
              </View>
            );
          })}
        </View>

        {/* Rarity */}
        <View style={{ gap: 10 }}>
          <SectionHeading label="What's left, by rarity" />
          {left > 0 ? (
            <Text style={{ fontSize: 13, color: colors.muted }}>
              <Text style={{ fontSize: 13, color: colors.white }}>
                {rareLeft} of your {left}
              </Text>{" "}
              remaining {left === 1 ? "entry is" : "entries are"} rare or rarer.
            </Text>
          ) : null}
          {progress.rarity.map((r) => (
            <View key={r.id} style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
              <Text style={{ width: 82, fontSize: 13, color: rarityColor(colors, r.id) }}>{r.label}</Text>
              <View style={{ flex: 1, flexDirection: "row", gap: 1, height: 12 }}>
                {Array.from({ length: r.total }, (_, i) => (
                  <View
                    key={i}
                    style={{
                      flex: 1,
                      maxWidth: 12,
                      backgroundColor: i < r.got ? rarityColor(colors, r.id) : colors.panel,
                    }}
                  />
                ))}
              </View>
              <Text style={{ width: 54, textAlign: "right", fontSize: 12, color: colors.white }}>
                {r.total - r.got === 0 ? "done" : `${r.total - r.got} left`}
              </Text>
            </View>
          ))}
        </View>

        {/* Up next */}
        <View style={{ gap: 10 }}>
          <SectionHeading label="Up next · forecast" />
          {forecast.status === "loading" ? (
            <ActivityIndicator color={colors.sky} />
          ) : forecast.status === "none" ? (
            <Text style={{ fontSize: 13, color: colors.muted }}>{forecast.reason}</Text>
          ) : forecast.items.length === 0 ? (
            <Text style={{ fontSize: 13, color: colors.muted }}>
              No cloud types stand out in the next 24 hours near {forecast.place}.
            </Text>
          ) : (
            <>
              <Text style={{ fontSize: 12, color: colors.muted }}>
                Next 24 hours near {forecast.place}. Forecasts predict the cloud type; the entries listed are ones it can come with that you haven't logged.
              </Text>
              {forecast.items.map(({ prediction: p, genusNew, targets }) => (
                <View
                  key={p.genus}
                  style={{ padding: 12, gap: 8, backgroundColor: colors.panel, borderWidth: 3, borderColor: colors.ink }}
                >
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                    <Text style={{ fontFamily: headingFont.fontFamily, fontSize: 14, color: colors.yellow }}>
                      {getGenus(p.genus)?.abbreviation ?? ""}
                    </Text>
                    <Text style={{ flex: 1, fontSize: 14, fontWeight: "700", color: colors.white }}>{p.name}</Text>
                    <Tag label={p.likelihood === "likely" ? "Likely" : "Possible"} tone={p.likelihood === "likely" ? "sky" : "muted"} />
                  </View>
                  <Text style={{ fontSize: 12, color: colors.muted }}>{formatPredictionWindow(p.window)}</Text>
                  {genusNew ? (
                    <Text style={{ fontSize: 13, color: colors.green }}>New genus for your dex!</Text>
                  ) : null}
                  {targets.length > 0 ? (
                    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                      {targets.slice(0, 6).map((t) => (
                        <View
                          key={`${t.kind}:${t.id}`}
                          style={{ paddingHorizontal: 8, paddingVertical: 2, borderWidth: 2, borderStyle: "dashed", borderColor: colors.panelLight }}
                        >
                          <Text style={{ fontSize: 12, color: colors.white }}>
                            {t.name}
                            <Text style={{ fontSize: 12, color: colors.muted }}> · {KIND_WORD[t.kind]}</Text>
                          </Text>
                        </View>
                      ))}
                      {targets.length > 6 ? (
                        <Text style={{ fontSize: 12, color: colors.muted, alignSelf: "center" }}>
                          +{targets.length - 6} more
                        </Text>
                      ) : null}
                    </View>
                  ) : !genusNew ? (
                    <Text style={{ fontSize: 12, color: colors.muted }}>You've logged everything this type can bring.</Text>
                  ) : null}
                </View>
              ))}
            </>
          )}
        </View>

        {/* Closest */}
        {closest.length > 0 ? (
          <View style={{ gap: 10 }}>
            <SectionHeading label="Closest to complete" />
            {closest.map((m) => (
              <GoalRow key={m.id} m={m} colors={colors} />
            ))}
          </View>
        ) : null}

        {/* Milestones */}
        <View style={{ gap: 10 }}>
          <SectionHeading label="Milestones" count={`${earned.length}/${milestones.length}`} />
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            {shownMilestones.map((m) => (
              <MilestoneCard key={m.id} m={m} colors={colors} />
            ))}
          </View>
          {ordered.length > MILESTONE_PREVIEW ? (
            <Pressable
              onPress={() => setShowAllMilestones((v) => !v)}
              accessibilityRole="button"
              style={{ minHeight: 44, justifyContent: "center", alignSelf: "flex-start" }}
            >
              <Text style={{ fontFamily: headingFont.fontFamily, fontSize: 11, letterSpacing: 1, color: colors.sky }}>
                {showAllMilestones ? "SHOW FEWER" : `ALL ${milestones.length} MILESTONES ›`}
              </Text>
            </Pressable>
          ) : null}
        </View>
      </ScrollView>
    </View>
  );
}

function GoalRow({ m, colors }: { m: Milestone; colors: RetroPalette }) {
  const p = m.progress!;
  return (
    <View style={{ padding: 10, gap: 6, borderWidth: 2, borderColor: colors.panel }}>
      <View style={{ flexDirection: "row", alignItems: "baseline", gap: 8 }}>
        <Text style={{ flex: 1, fontSize: 14, fontWeight: "700", color: colors.white }}>{m.name}</Text>
        <Text style={{ fontFamily: headingFont.fontFamily, fontSize: 12, color: colors.yellow }}>
          {p.got}/{p.total}
        </Text>
      </View>
      <View style={{ flexDirection: "row", gap: 2, height: 8 }}>
        {Array.from({ length: p.total }, (_, i) => (
          <View key={i} style={{ flex: 1, backgroundColor: i < p.got ? colors.yellow : colors.panel }} />
        ))}
      </View>
      <Text style={{ fontSize: 12, color: colors.muted }}>
        {p.left.length === 0
          ? `${p.total - p.got} more to go`
          : p.left.length <= 4
            ? `${p.left.join(", ")} left`
            : `${p.left.length} left`}
      </Text>
    </View>
  );
}

function MilestoneCard({ m, colors }: { m: Milestone; colors: RetroPalette }) {
  const earned = m.status === "earned";
  return (
    <View
      accessible
      accessibilityLabel={`${m.name}, ${m.tierLabel}. ${m.description} ${
        earned ? "Earned." : m.status === "untracked" ? "Not tracked yet." : "Not yet earned."
      }`}
      style={{
        flexBasis: "47%",
        flexGrow: 1,
        minHeight: 76,
        paddingVertical: 8,
        paddingHorizontal: 10,
        gap: 4,
        borderWidth: earned ? 3 : 2,
        borderStyle: earned ? "solid" : "dashed",
        borderColor: earned ? colors.ink : colors.panelLight,
        backgroundColor: earned ? colors.panel : "transparent",
      }}
    >
      <Text style={{ fontFamily: headingFont.fontFamily, fontSize: 9, letterSpacing: 1, color: tierColor(colors, m.tier) }}>
        {m.tierLabel.toUpperCase()}
      </Text>
      <Text style={{ fontSize: 13, fontWeight: "700", color: earned ? colors.white : colors.muted }}>
        {earned ? "✓ " : ""}
        {m.name}
      </Text>
      <Text style={{ fontSize: 11, lineHeight: 14, color: colors.muted }}>{m.description}</Text>
      {m.status === "untracked" ? (
        <Text style={{ fontSize: 10, color: colors.muted }}>Not tracked yet</Text>
      ) : m.status === "locked" && m.progress && m.progress.total > 1 ? (
        <Text style={{ fontSize: 10, color: colors.yellow }}>
          {m.progress.got}/{m.progress.total}
        </Text>
      ) : null}
    </View>
  );
}
