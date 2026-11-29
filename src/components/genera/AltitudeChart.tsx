import { useState } from "react";
import { View } from "react-native";
import { taxonomy } from "../../taxonomy";
import type { Genus } from "../../taxonomy/types";
import { headingFont } from "../../theme/retro";
import { useAppTheme } from "../../theme/ThemeProvider";
import { Text } from "../RetroText";
import {
  bandRangeLabel,
  collectedSpecialIds,
  type EntryKey,
  type GeneraData,
  generaInBand,
  genusMatches,
  getBand,
  isGenusCollected,
  SPECIAL_KEY,
  shortSpecialName,
  specialMatches,
  verticalSpan,
} from "./model";
import { Tile, type TileMatch } from "./Tile";

const BAND_H = 118;
const TILE_H = 78;
const VERT_LABEL_H = 22;
const VERT_W = 102;
const STACKED_BANDS = ["high", "mid", "low"] as const;

type OpenFn = (key: EntryKey) => void;
type RegisterFn = (key: EntryKey) => (el: View | null) => void;

function DashedRule() {
  const { colors } = useAppTheme();
  return (
    <View
      style={{
        height: 0,
        borderTopWidth: 2,
        borderStyle: "dashed",
        borderColor: colors.panelLight,
      }}
    />
  );
}

const matchFor = (query: string, hit: boolean): TileMatch =>
  query ? (hit ? "hit" : "dim") : "none";

/** Genus name drawn top-to-bottom, sized to the space left in a vertical bar. */
function VerticalName({ name, color }: { name: string; color: string }) {
  const [box, setBox] = useState<{ w: number; h: number } | null>(null);
  const LINE = 16;
  return (
    <View
      style={{ flex: 1, alignSelf: "stretch" }}
      onLayout={(e) =>
        setBox({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })
      }
    >
      {box ? (
        <Text
          numberOfLines={1}
          style={{
            position: "absolute",
            width: box.h,
            height: LINE,
            lineHeight: LINE,
            left: box.w / 2 - box.h / 2,
            top: box.h / 2 - LINE / 2,
            fontSize: 11,
            letterSpacing: 1,
            color,
            transform: [{ rotate: "90deg" }],
          }}
        >
          {name}
        </Text>
      ) : null}
    </View>
  );
}

export function AltitudeChart({
  data,
  query,
  onOpen,
  register,
}: {
  data: GeneraData;
  query: string;
  onOpen: OpenFn;
  register: RegisterFn;
}) {
  const { colors } = useAppTheme();
  const vertical = generaInBand("vertical").sort(
    (a, b) => verticalSpan(b) - verticalSpan(a),
  );

  const renderTile = (g: Genus) => {
    const got = isGenusCollected(data, g.id);
    return (
      <Tile
        key={g.id}
        collected={got}
        label={`Open ${g.name}`}
        onPress={() => onOpen(g.id)}
        tileRef={register(g.id)}
        match={matchFor(query, genusMatches(g, query))}
        style={{ flex: 1, height: TILE_H }}
        faceStyle={{ gap: 6 }}
      >
        <Text
          style={{
            fontFamily: headingFont.fontFamily,
            fontSize: 22,
            color: got ? colors.yellow : colors.muted,
          }}
        >
          {g.abbreviation}
        </Text>
        <Text
          numberOfLines={1}
          adjustsFontSizeToFit
          style={{ fontSize: 10, color: got ? colors.white : colors.muted }}
        >
          {g.name}
        </Text>
      </Tile>
    );
  };

  return (
    <View style={{ flexDirection: "row", gap: 8 }}>
      <View style={{ flex: 1 }}>
        {STACKED_BANDS.map((bandId) => {
          const band = getBand(bandId);
          const genera = generaInBand(bandId);
          const pads = Math.max(0, 3 - (genera.length % 3 || 3));
          return (
            <View key={bandId} style={{ height: BAND_H }}>
              <DashedRule />
              <View style={{ paddingTop: 6, gap: 6, paddingBottom: 8 }}>
                <Text
                  style={{
                    fontFamily: headingFont.fontFamily,
                    fontSize: 10,
                    letterSpacing: 1,
                    color: colors.muted,
                  }}
                >
                  {bandId.toUpperCase()}{" "}
                  <Text style={{ fontFamily: headingFont.fontFamily, color: colors.sky }}>
                    {bandRangeLabel(band)}
                  </Text>
                </Text>
                <View style={{ flexDirection: "row", gap: 8 }}>
                  {genera.map(renderTile)}
                  {Array.from({ length: pads }, (_, i) => (
                    <View key={`pad${i}`} style={{ flex: 1 }} />
                  ))}
                </View>
              </View>
            </View>
          );
        })}
      </View>

      <View style={{ width: VERT_W }}>
        <DashedRule />
        <View style={{ height: VERT_LABEL_H, paddingTop: 6 }}>
          <Text
            style={{
              fontFamily: headingFont.fontFamily,
              fontSize: 10,
              letterSpacing: 1,
              color: colors.muted,
            }}
          >
            VERTICAL
          </Text>
        </View>
        <View
          style={{
            flexDirection: "row",
            gap: 6,
            height: STACKED_BANDS.length * BAND_H - VERT_LABEL_H - 2,
          }}
        >
          {vertical.map((g) => {
            const got = isGenusCollected(data, g.id);
            const span = Math.min(3, verticalSpan(g));
            const marginTop = span >= 3 ? 0 : (3 - span) * BAND_H - VERT_LABEL_H;
            return (
              <Tile
                key={g.id}
                collected={got}
                label={`Open ${g.name}`}
                onPress={() => onOpen(g.id)}
                tileRef={register(g.id)}
                match={matchFor(query, genusMatches(g, query))}
                style={{ flex: 1, marginTop }}
                faceStyle={{
                  justifyContent: "flex-start",
                  paddingVertical: 10,
                  gap: 10,
                }}
              >
                <Text
                  style={{
                    fontFamily: headingFont.fontFamily,
                    fontSize: 18,
                    color: got ? colors.yellow : colors.muted,
                  }}
                >
                  {g.abbreviation}
                </Text>
                <VerticalName name={g.name} color={got ? colors.white : colors.muted} />
              </Tile>
            );
          })}
        </View>
      </View>
    </View>
  );
}

/** Divider + full-width SPECIAL tile + hint, under the chart. */
export function SpecialSection({
  data,
  query,
  onOpen,
  register,
}: {
  data: GeneraData;
  query: string;
  onOpen: OpenFn;
  register: RegisterFn;
}) {
  const { colors } = useAppTheme();
  const specials = taxonomy.special_clouds;
  const seen = collectedSpecialIds(data);
  const got = seen.size > 0;
  const PREVIEW = 3;
  const names = specials.slice(0, PREVIEW).map((s) => shortSpecialName(s.name));
  const more = specials.length - names.length;
  const preview = `${names.join(", ")}${more > 0 ? ` +${more}` : ""}`;

  return (
    <View style={{ gap: 10 }}>
      <View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={{ flexDirection: "row", alignItems: "center", gap: 8 }}
      >
        <View style={{ flex: 1 }}>
          <DashedRule />
        </View>
        <View style={{ width: 6, height: 6, backgroundColor: colors.panelLight }} />
        <View style={{ flex: 1 }}>
          <DashedRule />
        </View>
      </View>
      <Tile
        collected={got}
        label="Open special clouds"
        onPress={() => onOpen(SPECIAL_KEY)}
        tileRef={register(SPECIAL_KEY)}
        match={matchFor(query, specialMatches(query))}
        style={{ height: 60 }}
        faceStyle={{
          flexDirection: "row",
          justifyContent: "flex-start",
          paddingHorizontal: 14,
          gap: 12,
        }}
      >
        <Text
          style={{
            fontFamily: headingFont.fontFamily,
            fontSize: 14,
            letterSpacing: 1,
            color: colors.yellow,
          }}
        >
          SPECIAL
        </Text>
        <Text numberOfLines={1} style={{ flex: 1, fontSize: 11, color: colors.muted }}>
          {preview}
        </Text>
        <Text
          style={{
            fontFamily: headingFont.fontFamily,
            fontSize: 13,
            color: colors.white,
          }}
        >
          {seen.size}
          <Text style={{ fontFamily: headingFont.fontFamily, color: colors.muted }}>
            /{specials.length}
          </Text>
        </Text>
      </Tile>
      <Text
        style={{
          marginTop: 4,
          textAlign: "center",
          fontSize: 12,
          color: colors.muted,
        }}
      >
        Tap a cloud type to open its entry
      </Text>
    </View>
  );
}
