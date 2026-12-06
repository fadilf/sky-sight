import { ActivityIndicator, ScrollView, View } from "react-native";
import { getGenus } from "../../taxonomy";
import { headingFont, mix, type RetroPalette } from "../../theme/retro";
import { useAppTheme } from "../../theme/ThemeProvider";
import {
  formatPredictionWindow,
  type CloudForecastHour,
  type CloudLayer,
  type CloudPrediction,
  type GeoPoint,
} from "../../weather";
import { Text } from "../RetroText";
import { FORECAST_HOURS, useCloudForecast } from "./useCloudForecast";
import { usePlaceName } from "./usePlaceName";

const HOUR_MS = 3_600_000;
const LABEL_W = 40;
const MAX_PREDICTIONS = 4;

/** Four cover shades: clear <10, few <40, broken <70, overcast ≥70. */
const coverShades = (c: RetroPalette) => ({
  clear: c.panel,
  few: c.panelLight,
  broken: mix(c.panelLight, c.sky, 0.5),
  overcast: c.sky,
});
const shadeFor = (cover: number, s: ReturnType<typeof coverShades>) =>
  cover < 10 ? s.clear : cover < 40 ? s.few : cover < 70 ? s.broken : s.overcast;

/** "4P", "12P", "12A" — compact axis labels. */
const axisHour = (d: Date) => {
  const h = d.getHours();
  return `${h % 12 === 0 ? 12 : h % 12}${h < 12 ? "A" : "P"}`;
};

interface Props {
  point: GeoPoint | null;
  height: number;
}

/**
 * FORECAST layer panel: a 24-hour pixel heat grid of high/mid/low cloud cover
 * at the pin, the genera the rules engine expects on a shared time axis, and a
 * few current-hour conditions. Data is Open-Meteo point forecast — there is no
 * cloud-cover tile layer, so this is deliberately about ONE place.
 */
export function ForecastPanel({ point, height }: Props) {
  const { colors } = useAppTheme();
  const state = useCloudForecast(point, 600);
  const place = usePlaceName(point);

  return (
    <View
      accessibilityLabel="Cloud forecast at the pin"
      style={{
        position: "absolute",
        left: 0,
        right: 0,
        bottom: 0,
        height,
        backgroundColor: colors.background,
        borderTopWidth: 3,
        borderTopColor: colors.ink,
      }}
    >
      <ScrollView
        contentContainerStyle={{ paddingTop: 8, paddingHorizontal: 16, paddingBottom: 16, gap: 12 }}
        showsVerticalScrollIndicator={false}
      >
        <View style={{ alignSelf: "center", width: 40, height: 4, backgroundColor: colors.panelLight }} />
        <View style={{ gap: 2 }}>
          <View style={{ flexDirection: "row", alignItems: "baseline", gap: 8 }}>
            <Text
              accessibilityRole="header"
              style={{ ...headingFont, fontSize: 14, letterSpacing: 2, color: colors.paper }}
            >
              SKY · NEXT 24H
            </Text>
            <View style={{ flex: 1 }} />
            <Text style={{ fontSize: 11, color: colors.muted }}>Open-Meteo</Text>
          </View>
          <Text numberOfLines={1} style={{ fontSize: 12, color: colors.muted }}>
            {place ? `${place} · ` : ""}tap the map or drag the pin to move it
          </Text>
        </View>

        {!point || state.status === "idle" || state.status === "loading" ? (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 12 }}>
            <ActivityIndicator size="small" color={colors.sky} />
            <Text style={{ fontSize: 13, color: colors.muted }}>Reading the forecast…</Text>
          </View>
        ) : state.status === "error" ? (
          <Text style={{ fontSize: 13, color: colors.muted }}>Couldn't load the forecast here.</Text>
        ) : state.forecast.hours.length === 0 ? (
          <Text style={{ fontSize: 13, color: colors.muted }}>No forecast hours available.</Text>
        ) : (
          <>
            <CoverGrid hours={state.forecast.hours.slice(0, FORECAST_HOURS)} />
            <LikelyClouds
              predictions={state.predictions.slice(0, MAX_PREDICTIONS)}
              axisStart={state.forecast.hours[0].time.getTime()}
            />
            <Conditions hour={state.forecast.hours[0]} />
          </>
        )}
      </ScrollView>
    </View>
  );
}

function CoverGrid({ hours }: { hours: CloudForecastHour[] }) {
  const { colors } = useAppTheme();
  const shades = coverShades(colors);
  const rows: { label: string; layer: CloudLayer }[] = [
    { label: "HIGH", layer: "high" },
    { label: "MID", layer: "mid" },
    { label: "LOW", layer: "low" },
  ];
  // Pad to 24 columns so the axis stays fixed even if the API returns fewer.
  const cols = Array.from({ length: FORECAST_HOURS }, (_, i) => hours[i]);
  const ticks = [0, 6, 12, 18].map((i) => cols[i]);

  return (
    <View style={{ gap: 3 }}>
      {rows.map((row) => (
        <View key={row.layer} style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
          <Text style={{ width: LABEL_W, ...headingFont, fontSize: 10, color: colors.muted }}>
            {row.label}
          </Text>
          <View
            accessible
            accessibilityRole="image"
            accessibilityLabel={`${row.label.toLowerCase()} cloud cover, hourly, next 24 hours`}
            style={{ flex: 1, flexDirection: "row", gap: 1, height: 22 }}
          >
            {cols.map((h, i) => (
              <View
                key={i}
                style={{
                  flex: 1,
                  backgroundColor: h ? shadeFor(h.cloudCoverByLayer[row.layer], shades) : "transparent",
                  borderWidth: i === 0 ? 2 : 0,
                  borderColor: colors.yellow,
                }}
              />
            ))}
          </View>
        </View>
      ))}
      <View style={{ flexDirection: "row", gap: 4, marginTop: 2 }}>
        <View style={{ width: LABEL_W }} />
        <View style={{ flex: 1, flexDirection: "row" }}>
          {ticks.map((h, i) => (
            <Text
              key={i}
              style={{
                flex: 1,
                ...headingFont,
                fontSize: 9,
                color: i === 0 ? colors.yellow : colors.muted,
              }}
            >
              {h ? `${i === 0 ? "NOW " : ""}${axisHour(h.time)}` : ""}
            </Text>
          ))}
        </View>
      </View>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10, marginTop: 6, paddingLeft: LABEL_W + 4 }}>
        {(
          [
            ["Clear", shades.clear],
            ["Few", shades.few],
            ["Broken", shades.broken],
            ["Overcast", shades.overcast],
          ] as const
        ).map(([label, bg]) => (
          <View key={label} style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
            <View style={{ width: 10, height: 10, backgroundColor: bg }} />
            <Text style={{ fontSize: 10, color: colors.muted }}>{label}</Text>
          </View>
        ))}
      </View>
    </View>
  );
}

function LikelyClouds({
  predictions,
  axisStart,
}: {
  predictions: CloudPrediction[];
  axisStart: number;
}) {
  const { colors } = useAppTheme();
  const span = FORECAST_HOURS * HOUR_MS;
  const pct = (t: number) => Math.max(0, Math.min(1, (t - axisStart) / span)) * 100;

  return (
    <View style={{ gap: 8 }}>
      <Text
        accessibilityRole="header"
        style={{ ...headingFont, fontSize: 11, letterSpacing: 2, color: colors.paper }}
      >
        LIKELY CLOUDS
      </Text>
      {predictions.length === 0 ? (
        <Text style={{ fontSize: 12, color: colors.muted }}>
          No notable cloud types expected in the next 24 hours.
        </Text>
      ) : (
        predictions.map((p) => {
          const runs = p.runs ?? [{ ...p.window, likelihood: p.likelihood, score: 0 }];
          const label = formatPredictionWindow(p.window);
          return (
            <View key={p.genus} style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
              <Text style={{ width: LABEL_W, ...headingFont, fontSize: 12, color: colors.yellow }}>
                {getGenus(p.genus)?.abbreviation ?? ""}
              </Text>
              <View style={{ flex: 1, gap: 3 }}>
                <Text numberOfLines={1} style={{ fontSize: 12, color: colors.white }}>
                  {p.name} · {p.likelihood === "possible" ? "possible " : ""}
                  {label}
                </Text>
                <View
                  accessible
                  accessibilityLabel={`${p.name}, ${p.likelihood}, ${runs
                    .map((r) => formatPredictionWindow(r))
                    .join("; ")}`}
                  style={{ height: 10, backgroundColor: mix(colors.background, colors.panel, 0.5) }}
                >
                  {runs.map((r, i) => {
                    const left = pct(r.from.getTime());
                    const width = Math.max(pct(r.to.getTime()) - left, 100 / FORECAST_HOURS);
                    const likely = r.likelihood === "likely";
                    return (
                      <View
                        key={i}
                        style={{
                          position: "absolute",
                          top: 0,
                          bottom: 0,
                          left: `${left}%`,
                          width: `${Math.min(width, 100 - left)}%`,
                          backgroundColor: likely ? colors.sky : "transparent",
                          borderWidth: likely ? 0 : 2,
                          borderStyle: "dashed",
                          borderColor: colors.sky,
                        }}
                      />
                    );
                  })}
                </View>
              </View>
            </View>
          );
        })
      )}
    </View>
  );
}

function Conditions({ hour }: { hour: CloudForecastHour }) {
  const { colors } = useAppTheme();
  // Open-Meteo rows carry wind at runtime (used for classifier context) even
  // though CloudForecastHour doesn't declare it; other providers may not.
  const windKt = (hour as CloudForecastHour & { windSpeedKt?: number }).windSpeedKt;
  const chips: [string, string][] = [];
  if (hour.capeJkg != null) chips.push(["CAPE", `${Math.round(hour.capeJkg)} J/kg`]);
  if (hour.freezingLevelM != null)
    chips.push(["Freezing", `${(hour.freezingLevelM / 1000).toFixed(1)} km`]);
  if (windKt != null) chips.push(["Wind", `${Math.round(windKt)} kt`]);
  if (hour.relativeHumidity != null) chips.push(["RH", `${Math.round(hour.relativeHumidity)}%`]);
  if (chips.length === 0) return null;
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
      {chips.map(([k, v]) => (
        <View key={k} style={{ paddingHorizontal: 8, paddingVertical: 3, backgroundColor: colors.panel }}>
          <Text style={{ fontSize: 12, color: colors.white }}>
            <Text style={{ fontSize: 12, color: colors.muted }}>{k}</Text> {v}
          </Text>
        </View>
      ))}
    </View>
  );
}
