import { useEffect, useMemo, useState } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import type { BoundingBox, VariantCluster } from "../../classification/types";
import {
  describeObservation,
  dexNumber,
  formatDexNumber,
  formatObservation,
  observationRarity,
  taxonKey,
  type TaxonInfo,
} from "../../taxonomy";
import type { RarityTier, TaxonKind } from "../../taxonomy/types";
import { headingFont, type RetroPalette } from "../../theme/retro";
import { useAppTheme } from "../../theme/ThemeProvider";
import { PixelButton } from "../pixel";
import { Text } from "../RetroText";
import {
  OutlineButton,
  PhotoTag,
  PhotoWithBoxes,
  isNotableRarity,
  useReduceMotion,
} from "./shared";

/** One cluster that was written to the dex, with what it newly unlocked. */
export interface AddedCluster {
  cluster: VariantCluster;
  sightingId: string;
  /** Taxa this cluster added that were not collected before (cumulative across the batch). */
  newTaxa: TaxonInfo[];
}

export interface CatchSummary {
  added: AddedCluster[];
  photoUris: string[];
  uniqueBefore: number;
  uniqueAfter: number;
  totalTaxa: number;
}

const SPECIFICITY: Record<TaxonKind, number> = {
  genus: 0,
  special: 0,
  species: 1,
  variety: 2,
  feature: 3,
  accessory: 3,
};

const KIND_WORD: Record<TaxonKind, string> = {
  genus: "",
  special: "",
  species: "species",
  variety: "variety",
  feature: "feature",
  accessory: "accessory cloud",
};

const mostSpecific = (taxa: TaxonInfo[]): TaxonInfo | undefined =>
  taxa.reduce<TaxonInfo | undefined>(
    (best, t) => (!best || SPECIFICITY[t.kind] >= SPECIFICITY[best.kind] ? t : best),
    undefined
  );

/**
 * Computes, in save order, which taxa each cluster newly adds — so two clusters
 * sharing a new genus only credit it once.
 */
export function newTaxaInOrder(
  clusters: VariantCluster[],
  collectedBefore: Set<string> | undefined
): TaxonInfo[][] {
  if (!collectedBefore) return clusters.map(() => []);
  const seen = new Set(collectedBefore);
  return clusters.map((c) => {
    const top = c.guesses[0];
    if (!top) return [];
    const fresh = describeObservation(top.observation).filter(
      (t) => !seen.has(taxonKey(t.kind, t.id))
    );
    for (const t of fresh) seen.add(taxonKey(t.kind, t.id));
    return fresh;
  });
}

/** The added cluster most worth celebrating: new taxa first, then rarity, then confidence. */
function pickFeatured(added: AddedCluster[]): AddedCluster {
  const score = (a: AddedCluster) => {
    const top = a.cluster.guesses[0];
    const rarity = top ? observationRarity(top.observation)?.weight ?? 0 : 0;
    return (a.newTaxa.length > 0 ? 1e6 : 0) + rarity * 1e3 + (top?.confidence ?? 0);
  };
  return added.reduce((best, a) => (score(a) > score(best) ? a : best), added[0]);
}

/** "Catch" celebration shown after clusters are added to the dex. */
export function CatchPanel({
  summary,
  onViewObservation,
  onCaptureAnother,
}: {
  summary: CatchSummary;
  onViewObservation: (sightingId: string) => void;
  onCaptureAnother: () => void;
}) {
  const { colors } = useAppTheme();
  const s = useMemo(() => createStyles(colors), [colors]);
  const featured = pickFeatured(summary.added);
  const others = summary.added.filter((a) => a !== featured);
  const anyNew = summary.added.some((a) => a.newTaxa.length > 0);
  const top = featured.cluster.guesses[0];
  const obs = top.observation;
  const rarity: RarityTier | undefined = observationRarity(obs);
  const headline = mostSpecific(featured.newTaxa) ?? mostSpecific(describeObservation(obs));
  const num = headline ? dexNumber(headline.kind, headline.id) : undefined;
  const firstTaxon = mostSpecific(featured.newTaxa);
  const firstLine = firstTaxon
    ? `+ First ${
        KIND_WORD[firstTaxon.kind]
          ? `${firstTaxon.name.toLowerCase()} ${KIND_WORD[firstTaxon.kind]}`
          : firstTaxon.name
      }${featured.newTaxa.length > 1 ? ` (+${featured.newTaxa.length - 1} more)` : ""}`
    : "Already in your Dex";

  const detection =
    featured.cluster.detections.find((d) => summary.photoUris[d.photoIndex]) ?? undefined;
  const photoUri = summary.photoUris[detection?.photoIndex ?? 0];
  const focus: BoundingBox | undefined = detection?.box;

  return (
    <View style={s.page}>
      <Sparks colors={colors} />
      <ScrollView contentContainerStyle={s.scroll}>
        <Text style={s.kicker}>ADDED TO DEX</Text>
        <Text accessibilityRole="header" style={s.headline}>
          {anyNew ? "NEW ENTRY!" : "LOGGED!"}
        </Text>

        <View style={s.card}>
          {photoUri ? (
            <View style={s.cardPhoto}>
              <PhotoWithBoxes
                uri={photoUri}
                width={274}
                height={170}
                focus={focus}
                accessibilityLabel={`Photo of ${formatObservation(obs)}`}
              />
              {num ? (
                <PhotoTag label={formatDexNumber(num)} style={{ left: 8, top: 8 }} />
              ) : null}
              {rarity ? (
                <View
                  style={[
                    s.rarity,
                    { backgroundColor: isNotableRarity(rarity.id) ? colors.sky : colors.panelLight },
                  ]}
                >
                  <Text
                    style={{
                      fontSize: 11,
                      color: isNotableRarity(rarity.id) ? colors.ink : colors.paper,
                    }}
                  >
                    {rarity.label}
                  </Text>
                </View>
              ) : null}
            </View>
          ) : null}
          <View style={{ padding: 12, gap: 6 }}>
            <Text style={s.name}>{formatObservation(obs).toUpperCase()}</Text>
            <Text style={{ fontSize: 12, color: firstTaxon ? colors.green : colors.muted }}>
              {firstLine}
            </Text>
          </View>
        </View>

        <DexProgress
          before={summary.uniqueBefore}
          after={summary.uniqueAfter}
          total={summary.totalTaxa}
          colors={colors}
        />

        {others.length > 0 ? (
          <Text style={s.also}>
            Also logged:{" "}
            {others.map((a, i) => (
              <Text key={a.sightingId}>
                {i > 0 ? ", " : ""}
                <Text style={{ color: colors.white }}>
                  {formatObservation(a.cluster.guesses[0].observation)}
                </Text>
                {a.newTaxa.length > 0 ? " · new!" : " · already in your Dex"}
              </Text>
            ))}
          </Text>
        ) : null}

        <View style={{ flex: 1, minHeight: 12 }} />
        <View style={{ alignSelf: "stretch", gap: 10 }}>
          <PixelButton
            label="View observation"
            onPress={() => onViewObservation(featured.sightingId)}
          />
          <OutlineButton
            label="Capture another"
            tone="paper"
            onPress={onCaptureAnother}
          />
        </View>
      </ScrollView>
    </View>
  );
}

/** CloudDex bar: before → after, with the newly filled segment(s) blinking. */
function DexProgress({
  before,
  after,
  total,
  colors,
}: {
  before: number;
  after: number;
  total: number;
  colors: RetroPalette;
}) {
  const reduceMotion = useReduceMotion();
  const [flash, setFlash] = useState(true);
  useEffect(() => {
    if (reduceMotion) return;
    const id = setInterval(() => setFlash((v) => !v), 400);
    return () => clearInterval(id);
  }, [reduceMotion]);

  const SEGMENTS = 28;
  const seg = (n: number) => (total > 0 ? Math.round((n / total) * SEGMENTS) : 0);
  const filledBefore = seg(before);
  let filledAfter = seg(after);
  if (after > before && filledAfter === filledBefore) filledAfter = Math.min(SEGMENTS, filledBefore + 1);
  const hlStart = after > before ? Math.min(filledBefore, filledAfter - 1) : -1;

  return (
    <View style={{ alignSelf: "stretch", gap: 6 }}>
      <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
        <Text style={progressLabel(colors)}>CLOUDDEX</Text>
        <Text style={progressLabel(colors)}>
          {after > before ? `${before} → ` : ""}
          <Text style={{ color: colors.yellow }}>{after}</Text>/{total}
        </Text>
      </View>
      <View
        accessible
        accessibilityRole="progressbar"
        accessibilityLabel={`${after} of ${total} taxa collected${
          after > before ? `, up from ${before}` : ""
        }`}
        style={{ flexDirection: "row", gap: 2, height: 10 }}
      >
        {Array.from({ length: SEGMENTS }, (_, i) => {
          const isNew = hlStart >= 0 && i >= hlStart && i < filledAfter;
          const bg = isNew
            ? reduceMotion || flash
              ? colors.green
              : colors.yellow
            : i < filledAfter
              ? colors.yellow
              : colors.panel;
          return <View key={i} style={{ flex: 1, backgroundColor: bg }} />;
        })}
      </View>
    </View>
  );
}

const progressLabel = (c: RetroPalette) => ({
  fontFamily: headingFont.fontFamily,
  fontSize: 11,
  letterSpacing: 1,
  color: c.muted,
});

/** A few static pixel "sparkles" behind the celebration. */
function Sparks({ colors }: { colors: RetroPalette }) {
  const sparks: [string, string, number, string][] = [
    ["10%", "14%", 8, colors.yellow],
    ["87%", "11%", 6, colors.sky],
    ["77%", "24%", 8, colors.paper],
    ["15%", "36%", 6, colors.green],
    ["90%", "39%", 10, colors.yellow],
    ["6%", "25%", 4, colors.paper],
    ["83%", "5%", 4, colors.yellow],
    ["18%", "5%", 6, colors.sky],
  ];
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      {sparks.map(([left, top, size, bg], i) => (
        <View
          key={i}
          style={{ position: "absolute", left: left as `${number}%`, top: top as `${number}%`, width: size, height: size, backgroundColor: bg }}
        />
      ))}
    </View>
  );
}

const createStyles = (c: RetroPalette) =>
  StyleSheet.create({
    page: { ...StyleSheet.absoluteFill, backgroundColor: c.background },
    scroll: {
      flexGrow: 1,
      paddingTop: 48,
      paddingHorizontal: 24,
      paddingBottom: 24,
      alignItems: "center",
      gap: 20,
    },
    kicker: {
      fontFamily: headingFont.fontFamily,
      fontSize: 12,
      letterSpacing: 3,
      color: c.muted,
    },
    headline: {
      fontFamily: headingFont.fontFamily,
      fontSize: 34,
      letterSpacing: 3,
      color: c.yellow,
      textAlign: "center",
    },
    card: {
      width: 282,
      backgroundColor: c.panel,
      borderWidth: 4,
      borderColor: c.yellow,
      shadowColor: c.ink,
      shadowOffset: { width: 6, height: 6 },
      shadowOpacity: 1,
      shadowRadius: 0,
      elevation: 6,
    },
    cardPhoto: { height: 170, borderBottomWidth: 3, borderColor: c.ink, overflow: "hidden" },
    rarity: { position: "absolute", right: 8, top: 8, paddingHorizontal: 6, paddingVertical: 2 },
    name: {
      fontFamily: headingFont.fontFamily,
      fontSize: 14,
      lineHeight: 18,
      letterSpacing: 1,
      color: c.paper,
    },
    also: {
      alignSelf: "stretch",
      paddingHorizontal: 10,
      paddingVertical: 8,
      borderWidth: 2,
      borderStyle: "dashed",
      borderColor: c.panelLight,
      fontSize: 12,
      lineHeight: 17,
      color: c.muted,
    },
  });
