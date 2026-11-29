import { CommonActions, useNavigation } from "@react-navigation/native";
import type { ReactNode } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { Sighting } from "../../storage/collection";
import {
  formatObservation,
  getFeature,
  getGenus,
  getRarityTier,
  getSpecies,
  getVariety,
  taxonomy,
} from "../../taxonomy";
import { headingFont } from "../../theme/retro";
import { useAppTheme } from "../../theme/ThemeProvider";
import { formatRelativeTime } from "../../utils/time";
import { DexThumbnailImage } from "../DexThumbnailImage";
import { PixelIcon } from "../PixelIcon";
import { DitherFill, IconButton, SectionHeading, useHeaderColor } from "../pixel";
import { Text } from "../RetroText";
import {
  ALTITUDE_SEGMENTS,
  altitudeSegments,
  bandChipLabel,
  bandRangeLabel,
  collectedSpecialIds,
  COMPOSITION_LABEL,
  type EntryKey,
  type GeneraData,
  getBand,
  heroSighting,
  isGenusCollected,
  SPECIAL_KEY,
  seenSubtypes,
  sightingTime,
} from "./model";

interface CheckItem {
  id: string;
  name: string;
  seen: boolean;
}

interface Chip {
  label: string;
  accent?: boolean;
}

/** Full-page field-guide entry for a genus or for the special clouds. */
export function EntryPage({
  entryKey,
  data,
  onBack,
}: {
  entryKey: EntryKey;
  data: GeneraData;
  onBack: () => void;
}) {
  if (entryKey === SPECIAL_KEY) return <SpecialEntry data={data} onBack={onBack} />;
  return <GenusEntry genusId={entryKey} data={data} onBack={onBack} />;
}

function GenusEntry({
  genusId,
  data,
  onBack,
}: {
  genusId: string;
  data: GeneraData;
  onBack: () => void;
}) {
  const genus = getGenus(genusId);
  if (!genus) return <EntryShell title={genusId} onBack={onBack} />;
  const sightings = data.byGenus.get(genus.id) ?? [];
  const collected = isGenusCollected(data, genus.id);
  const band = getBand(genus.altitude_band);
  const seen = seenSubtypes(sightings);
  const lists: { label: string; items: CheckItem[] }[] = [
    {
      label: "Species",
      items: genus.valid_species.map((id) => ({
        id,
        name: getSpecies(id)?.name ?? id,
        seen: seen.species.has(id),
      })),
    },
    {
      label: "Varieties",
      items: genus.valid_varieties.map((id) => ({
        id,
        name: getVariety(id)?.name ?? id,
        seen: seen.varieties.has(id),
      })),
    },
    {
      label: "Features",
      items: genus.valid_features.map((id) => ({
        id,
        name: getFeature(id)?.name ?? id,
        seen: seen.features.has(id),
      })),
    },
  ];
  const chips: Chip[] = [
    { label: bandChipLabel(band), accent: true },
    { label: getRarityTier(genus.rarity)?.label ?? genus.rarity },
    { label: COMPOSITION_LABEL[genus.composition] ?? genus.composition },
  ].filter((c) => c.label);

  return (
    <EntryShell
      title={genus.name}
      badge={<BadgeText>{genus.abbreviation}</BadgeText>}
      onBack={onBack}
    >
      <Hero
        sightings={sightings}
        collected={collected}
        placeholder={<BigMark>{genus.abbreviation}</BigMark>}
      />
      <Body>
        <View style={{ gap: 10 }}>
          {genus.etymology ? <Lead>{genus.etymology}</Lead> : null}
          <Chips chips={chips} />
        </View>
        <AltitudeBar range={bandRangeLabel(band)} segments={altitudeSegments(band)} />
        <Description>{genus.description}</Description>
        {genus.weather_significance ? (
          <WeatherSign text={genus.weather_significance} />
        ) : null}
        <SightingsGrid sightings={sightings} />
        {lists
          .filter((l) => l.items.length > 0)
          .map((l) => (
            <Checklist key={l.label} label={l.label} items={l.items} />
          ))}
      </Body>
    </EntryShell>
  );
}

const SPECIAL_LEAD =
  "Clouds born of fire, waterfalls, forests, aircraft — or that form far above the weather";
const SPECIAL_DESCRIPTION =
  "Special clouds fall outside the ten genera: some form from a specific local cause (the -genitus clouds), others form in the stratosphere and mesosphere far above ordinary weather. They are named alongside a genus when one applies, or on their own.";

function SpecialEntry({ data, onBack }: { data: GeneraData; onBack: () => void }) {
  const { colors } = useAppTheme();
  const seen = collectedSpecialIds(data);
  const weight = (r: (typeof taxonomy.special_clouds)[number]["rarity"]) =>
    getRarityTier(r)?.weight ?? 0;
  const items: CheckItem[] = [...taxonomy.special_clouds]
    .sort((a, b) => weight(a.rarity) - weight(b.rarity))
    .map((s) => ({
      id: s.id,
      name: `${s.name} · ${getRarityTier(s.rarity)?.label ?? s.rarity}`,
      seen: seen.has(s.id),
    }));
  return (
    <EntryShell
      title="Special clouds"
      badge={<PixelIcon name="sparkles" size={16} color={colors.yellow} />}
      onBack={onBack}
    >
      <Hero
        sightings={data.special}
        collected={seen.size > 0}
        placeholder={<PixelIcon name="sparkles" size={40} color={colors.muted} />}
      />
      <Body>
        <View style={{ gap: 10 }}>
          <Lead>{SPECIAL_LEAD}</Lead>
          <Chips
            chips={[
              { label: `${taxonomy.special_clouds.length} types`, accent: true },
              { label: "Common to legendary" },
            ]}
          />
        </View>
        <Description>{SPECIAL_DESCRIPTION}</Description>
        <SightingsGrid sightings={data.special} />
        <Checklist label="Collected" items={items} />
      </Body>
    </EntryShell>
  );
}

// ---------------------------------------------------------------------------
// Building blocks

function EntryShell({
  title,
  badge,
  onBack,
  children,
}: {
  title: string;
  badge?: ReactNode;
  onBack: () => void;
  children?: ReactNode;
}) {
  const { colors } = useAppTheme();
  const insets = useSafeAreaInsets();
  const headerBg = useHeaderColor();
  return (
    <View style={{ flex: 1 }}>
      <View
        style={{
          paddingTop: insets.top,
          minHeight: 64 + insets.top,
          paddingLeft: 4,
          paddingRight: 16,
          flexDirection: "row",
          alignItems: "center",
          gap: 6,
          backgroundColor: headerBg,
          borderBottomWidth: 3,
          borderBottomColor: colors.ink,
        }}
      >
        <IconButton icon="chevron-left" label="Back to genera" onPress={onBack} />
        <Text
          accessibilityRole="header"
          numberOfLines={1}
          style={{
            flex: 1,
            fontFamily: headingFont.fontFamily,
            fontSize: 17,
            letterSpacing: 2,
            color: colors.paper,
          }}
        >
          {title.toUpperCase()}
        </Text>
        {badge ? (
          <View
            style={{
              paddingHorizontal: 8,
              paddingVertical: 4,
              backgroundColor: colors.ink,
            }}
          >
            {badge}
          </View>
        ) : null}
      </View>
      <ScrollView style={{ flex: 1 }}>{children}</ScrollView>
    </View>
  );
}

function BadgeText({ children }: { children: ReactNode }) {
  const { colors } = useAppTheme();
  return (
    <Text
      style={{ fontFamily: headingFont.fontFamily, fontSize: 14, color: colors.yellow }}
    >
      {children}
    </Text>
  );
}

function BigMark({ children }: { children: ReactNode }) {
  const { colors } = useAppTheme();
  return (
    <Text
      style={{ fontFamily: headingFont.fontFamily, fontSize: 40, color: colors.muted }}
    >
      {children}
    </Text>
  );
}

function HeroBadge({
  text,
  color,
  icon,
}: {
  text: string;
  color: string;
  icon?: boolean;
}) {
  const { colors } = useAppTheme();
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        paddingHorizontal: 8,
        paddingVertical: 4,
        backgroundColor: colors.ink,
      }}
    >
      {icon ? <PixelIcon name="check" size={12} color={color} /> : null}
      <Text
        style={{
          fontFamily: headingFont.fontFamily,
          fontSize: 11,
          letterSpacing: 1,
          color,
        }}
      >
        {text}
      </Text>
    </View>
  );
}

function Hero({
  sightings,
  collected,
  placeholder,
}: {
  sightings: Sighting[];
  collected: boolean;
  placeholder: ReactNode;
}) {
  const { colors } = useAppTheme();
  const hero = heroSighting(sightings);
  const n = sightings.length;
  const countLabel = `COLLECTED · ${n} ${n === 1 ? "SIGHTING" : "SIGHTINGS"}`;
  if (hero?.photoUri) {
    return (
      <View
        style={{
          height: 190,
          borderBottomWidth: 3,
          borderBottomColor: colors.ink,
          overflow: "hidden",
        }}
      >
        <DexThumbnailImage uri={hero.photoUri} style={{ flex: 1 }} />
        <View style={{ position: "absolute", left: 12, bottom: 12 }}>
          <HeroBadge text={countLabel} color={colors.green} icon />
        </View>
      </View>
    );
  }
  return (
    <View
      style={{
        height: 150,
        borderBottomWidth: 3,
        borderBottomColor: colors.ink,
        alignItems: "center",
        justifyContent: "center",
        gap: 8,
        overflow: "hidden",
      }}
    >
      <DitherFill />
      {placeholder}
      {collected ? (
        <HeroBadge text={countLabel} color={colors.green} icon />
      ) : (
        <HeroBadge text="NOT SEEN YET" color={colors.muted} />
      )}
    </View>
  );
}

function Body({ children }: { children: ReactNode }) {
  return (
    <View style={{ paddingHorizontal: 16, paddingTop: 16, paddingBottom: 28, gap: 18 }}>
      {children}
    </View>
  );
}

function Lead({ children }: { children: ReactNode }) {
  const { colors } = useAppTheme();
  return <Text style={{ fontSize: 14, color: colors.muted }}>{children}</Text>;
}

function Description({ children }: { children: ReactNode }) {
  const { colors } = useAppTheme();
  return (
    <Text style={{ fontSize: 15, lineHeight: 22, color: colors.white }}>{children}</Text>
  );
}

function Chips({ chips }: { chips: Chip[] }) {
  const { colors } = useAppTheme();
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
      {chips.map((c) => (
        <View
          key={c.label}
          style={{
            paddingHorizontal: 8,
            paddingVertical: 4,
            borderWidth: 2,
            borderColor: c.accent ? colors.sky : colors.panelLight,
          }}
        >
          <Text style={{ fontSize: 12, color: c.accent ? colors.sky : colors.white }}>
            {c.label}
          </Text>
        </View>
      ))}
    </View>
  );
}

function AltitudeBar({ range, segments }: { range: string; segments: boolean[] }) {
  const { colors } = useAppTheme();
  const small = {
    fontFamily: headingFont.fontFamily,
    fontSize: 10,
    color: colors.muted,
  } as const;
  return (
    <View style={{ gap: 6 }}>
      <Text style={{ ...small, letterSpacing: 2 }}>ALTITUDE · {range}</Text>
      <View
        accessible
        accessibilityRole="image"
        accessibilityLabel={`Altitude ${range}`}
        style={{ flexDirection: "row", gap: 2, height: 14 }}
      >
        {segments.map((on, i) => (
          <View
            key={i}
            style={{ flex: 1, backgroundColor: on ? colors.sky : colors.panel }}
          />
        ))}
      </View>
      <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
        <Text style={small}>0 km</Text>
        <Text style={small}>{ALTITUDE_SEGMENTS} km</Text>
      </View>
    </View>
  );
}

function WeatherSign({ text }: { text: string }) {
  const { colors } = useAppTheme();
  return (
    <View>
      <View
        style={{
          position: "absolute",
          left: 4,
          top: 4,
          right: -4,
          bottom: -4,
          backgroundColor: colors.ink,
        }}
      />
      <View
        style={{
          paddingHorizontal: 14,
          paddingVertical: 12,
          gap: 6,
          backgroundColor: colors.panel,
          borderWidth: 3,
          borderColor: colors.ink,
        }}
      >
        <Text
          accessibilityRole="header"
          style={{
            fontFamily: headingFont.fontFamily,
            fontSize: 11,
            letterSpacing: 2,
            color: colors.yellow,
          }}
        >
          WEATHER SIGN
        </Text>
        <Text style={{ fontSize: 14, lineHeight: 20, color: colors.white }}>{text}</Text>
      </View>
    </View>
  );
}

function SightingsGrid({ sightings }: { sightings: Sighting[] }) {
  const { colors } = useAppTheme();
  const navigation = useNavigation();
  const openSighting = (sightingId: string) =>
    navigation.dispatch(
      CommonActions.navigate({
        name: "DexTab",
        params: {
          screen: "SightingDetail",
          params: { sightingId },
          // Keep the gallery underneath so back from the detail lands in the Dex.
          initial: false,
        },
      }),
    );

  return (
    <View style={{ gap: 10 }}>
      <SectionHeading label="Your sightings" count={String(sightings.length)} />
      {sightings.length === 0 ? (
        <View
          style={{
            padding: 16,
            borderWidth: 2,
            borderStyle: "dashed",
            borderColor: colors.panelLight,
          }}
        >
          <Text style={{ fontSize: 13, lineHeight: 18, color: colors.muted }}>
            No sightings yet. Point the camera at one to add it to your dex.
          </Text>
        </View>
      ) : (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12 }}>
          {sightings.map((s) => {
            const label = formatObservation(s.observation);
            return (
              <Pressable
                key={s.id}
                onPress={() => openSighting(s.id)}
                accessibilityRole="button"
                accessibilityLabel={`Open sighting: ${label}`}
                style={({ pressed }) => ({
                  width: "47%",
                  flexGrow: 1,
                  maxWidth: "50%",
                  gap: 6,
                  opacity: pressed ? 0.75 : 1,
                })}
              >
                <View>
                  <View
                    style={{
                      position: "absolute",
                      left: 3,
                      top: 3,
                      right: -3,
                      bottom: -3,
                      backgroundColor: colors.ink,
                    }}
                  />
                  <View
                    style={{
                      aspectRatio: 4 / 3,
                      borderWidth: 3,
                      borderColor: colors.ink,
                      overflow: "hidden",
                      backgroundColor: colors.panel,
                    }}
                  >
                    {s.photoUri ? (
                      <DexThumbnailImage uri={s.photoUri} style={{ flex: 1 }} />
                    ) : (
                      <DitherFill />
                    )}
                  </View>
                </View>
                <Text style={{ fontSize: 12, lineHeight: 15, color: colors.white }}>
                  {label}
                </Text>
                <Text style={{ fontSize: 11, color: colors.muted }}>
                  {formatRelativeTime(sightingTime(s))}
                </Text>
              </Pressable>
            );
          })}
        </View>
      )}
    </View>
  );
}

function Checklist({ label, items }: { label: string; items: CheckItem[] }) {
  const { colors } = useAppTheme();
  const seenCount = items.filter((i) => i.seen).length;
  return (
    <View style={{ gap: 10 }}>
      <SectionHeading label={label} count={`${seenCount}/${items.length}`} />
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        {items.map((i) => (
          <View
            key={i.id}
            accessible
            accessibilityLabel={`${i.name}, ${i.seen ? "seen" : "not seen yet"}`}
            style={{
              minHeight: 36,
              paddingHorizontal: 10,
              flexDirection: "row",
              alignItems: "center",
              gap: 6,
              borderWidth: i.seen ? 3 : 2,
              borderStyle: i.seen ? "solid" : "dashed",
              borderColor: i.seen ? colors.ink : colors.panelLight,
              backgroundColor: i.seen ? colors.panel : "transparent",
            }}
          >
            {i.seen ? <PixelIcon name="check" size={12} color={colors.green} /> : null}
            <Text style={{ fontSize: 13, color: i.seen ? colors.white : colors.muted }}>
              {i.name}
            </Text>
          </View>
        ))}
      </View>
    </View>
  );
}
