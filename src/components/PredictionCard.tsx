import type { ReactNode } from "react";
import { ActivityIndicator, Pressable, View } from "react-native";
import { getGenus } from "../taxonomy";
import { headingFont } from "../theme/retro";
import { useAppTheme } from "../theme/ThemeProvider";
import {
  formatPredictionWindow,
  type CloudPrediction,
  type GeoPoint,
  type Likelihood,
} from "../weather";
import { useCloudForecast } from "./map/useCloudForecast";
import { Text } from "./RetroText";

/** Height of the map's default bottom strip (matches the design). */
export const PREDICTION_PEEK_HEIGHT = 160;

interface Props {
  /** User's location; null until a fix is available. */
  point: GeoPoint | null;
  /** Extra space below the strip (e.g. a safe-area inset). Default 0. */
  bottomInset?: number;
  /** Tapping the strip — the Map tab uses it to open the FORECAST layer. */
  onPress?: () => void;
}

/**
 * "NEXT 24H HERE" — the Map tab's bottom peek: up to three WMO genera the local
 * forecast says the user may see, with their time window and likelihood. The
 * full hour-by-hour view lives in the FORECAST layer (ForecastPanel).
 */
export function PredictionCard({ point, bottomInset = 0, onPress }: Props) {
  const { colors } = useAppTheme();
  const state = useCloudForecast(point);

  let body: ReactNode;
  if (!point) {
    body = <Muted>Waiting for your location… tap to pick a spot instead.</Muted>;
  } else if (state.status === "idle" || state.status === "loading") {
    body = (
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
        <ActivityIndicator size="small" color={colors.sky} />
        <Muted>Reading the forecast…</Muted>
      </View>
    );
  } else if (state.status === "error") {
    body = <Muted>Couldn't load the forecast.</Muted>;
  } else if (state.predictions.length === 0) {
    body = <Muted>Clear skies expected — no notable cloud types in the next 24 hours.</Muted>;
  } else {
    body = (
      <View style={{ flexDirection: "row", gap: 10 }}>
        {state.predictions.slice(0, 3).map((p) => (
          <PredictionTile key={p.genus} prediction={p} />
        ))}
      </View>
    );
  }

  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel="Cloud forecast for your location. Opens the forecast layer."
      style={{
        position: "absolute",
        left: 0,
        right: 0,
        bottom: 0,
        height: PREDICTION_PEEK_HEIGHT + bottomInset,
        paddingTop: 8,
        paddingBottom: bottomInset,
        paddingHorizontal: 16,
        gap: 8,
        backgroundColor: colors.background,
        borderTopWidth: 3,
        borderTopColor: colors.ink,
      }}
    >
      <View
        style={{ alignSelf: "center", width: 40, height: 4, backgroundColor: colors.panelLight }}
      />
      <View style={{ flexDirection: "row", alignItems: "baseline", gap: 8 }}>
        <Text
          accessibilityRole="header"
          style={{ ...headingFont, fontSize: 12, letterSpacing: 2, color: colors.paper }}
        >
          NEXT 24H HERE
        </Text>
        <View style={{ flex: 1 }} />
        <Text style={{ fontSize: 11, color: colors.muted }}>Open-Meteo · tap for timeline</Text>
      </View>
      {body}
    </Pressable>
  );
}

function Muted({ children }: { children: ReactNode }) {
  const { colors } = useAppTheme();
  return <Text style={{ fontSize: 13, color: colors.muted, lineHeight: 18 }}>{children}</Text>;
}

/** One genus tile in the peek strip: "Cs Cirrostratus / 4 PM – 3 AM / Likely". */
export function PredictionTile({ prediction }: { prediction: CloudPrediction }) {
  const { colors } = useAppTheme();
  const abbr = getGenus(prediction.genus)?.abbreviation ?? "";
  return (
    <View
      style={{
        flex: 1,
        minWidth: 0,
        paddingVertical: 8,
        paddingHorizontal: 8,
        gap: 4,
        backgroundColor: colors.panel,
        borderWidth: 3,
        borderColor: colors.ink,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        {abbr ? (
          <Text style={{ ...headingFont, fontSize: 14, color: colors.yellow }}>{abbr}</Text>
        ) : null}
        <Text
          numberOfLines={1}
          style={{ flexShrink: 1, fontSize: 13, fontWeight: "700", color: colors.white }}
        >
          {prediction.name}
        </Text>
      </View>
      <Text numberOfLines={2} style={{ fontSize: 12, color: colors.white }}>
        {formatPredictionWindow(prediction.window)}
      </Text>
      <LikelihoodTag likelihood={prediction.likelihood} />
    </View>
  );
}

/** "Likely" (filled sky) / "Possible" (sky outline). */
export function LikelihoodTag({ likelihood }: { likelihood: Likelihood }) {
  const { colors } = useAppTheme();
  const likely = likelihood === "likely";
  return (
    <View
      style={{
        alignSelf: "flex-start",
        paddingHorizontal: 6,
        paddingVertical: 1,
        borderWidth: 2,
        borderColor: colors.sky,
        backgroundColor: likely ? colors.sky : "transparent",
      }}
    >
      <Text style={{ fontSize: 11, color: likely ? colors.ink : colors.sky }}>
        {likely ? "Likely" : "Possible"}
      </Text>
    </View>
  );
}
