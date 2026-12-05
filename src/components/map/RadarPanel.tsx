import { ActivityIndicator, Pressable, View } from "react-native";
import { headingFont, mix } from "../../theme/retro";
import { useAppTheme } from "../../theme/ThemeProvider";
import { formatClockHour, type RadarTimeline } from "../../weather";
import { PixelIcon } from "../PixelIcon";
import { Text } from "../RetroText";

export const RADAR_PANEL_HEIGHT = 220;

/**
 * Legend swatches approximating RainViewer colour scheme 2 ("Universal Blue").
 * Fixed constants: they describe the tiles, not the app palette.
 */
const RADAR_LEGEND: [string, string][] = [
  ["Light", "#88ddee"],
  ["Moderate", "#0099cc"],
  ["Heavy", "#ffaa00"],
  ["Snow", "#e6f3ff"],
];

interface Props {
  timeline: RadarTimeline | null;
  loading: boolean;
  index: number;
  onIndexChange: (index: number) => void;
  playing: boolean;
  onTogglePlay: () => void;
  onRetry: () => void;
}

/** "−2H", "−1H50" — offset of the oldest frame from the newest. */
const offsetLabel = (ms: number) => {
  const mins = Math.round(ms / 60_000);
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h === 0) return `−${m}M`;
  return m === 0 ? `−${h}H` : `−${h}H${String(m).padStart(2, "0")}`;
};

/** RADAR layer panel: honesty note, play/pause + frame scrubber, legend. */
export function RadarPanel({
  timeline,
  loading,
  index,
  onIndexChange,
  playing,
  onTogglePlay,
  onRetry,
}: Props) {
  const { colors } = useAppTheme();
  const frames = timeline?.frames ?? [];
  const selected = frames[index];
  const first = frames[0];
  const last = frames[frames.length - 1];

  return (
    <View
      accessibilityLabel="Radar timeline"
      style={{
        position: "absolute",
        left: 0,
        right: 0,
        bottom: 0,
        height: RADAR_PANEL_HEIGHT,
        paddingTop: 12,
        paddingHorizontal: 16,
        gap: 12,
        backgroundColor: colors.background,
        borderTopWidth: 3,
        borderTopColor: colors.ink,
      }}
    >
      <View
        style={{
          paddingVertical: 8,
          paddingHorizontal: 10,
          borderWidth: 2,
          borderStyle: "dashed",
          borderColor: colors.panelLight,
        }}
      >
        <Text style={{ fontSize: 12, lineHeight: 16, color: colors.muted }}>
          Radar shows <Text style={{ fontSize: 12, color: colors.white }}>rain and snow</Text>, not
          cloud cover. Dry clouds won't appear here.
        </Text>
      </View>

      {loading && frames.length === 0 ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10, height: 44 }}>
          <ActivityIndicator size="small" color={colors.sky} />
          <Text style={{ fontSize: 13, color: colors.muted }}>Loading radar frames…</Text>
        </View>
      ) : frames.length === 0 ? (
        <Pressable
          onPress={onRetry}
          accessibilityRole="button"
          accessibilityLabel="Retry loading radar"
          style={{ height: 44, justifyContent: "center" }}
        >
          <Text style={{ fontSize: 13, color: colors.muted }}>
            Couldn't load radar. <Text style={{ fontSize: 13, color: colors.yellow }}>Tap to retry</Text>
          </Text>
        </Pressable>
      ) : (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
          <Pressable
            onPress={onTogglePlay}
            accessibilityRole="button"
            accessibilityLabel={playing ? "Pause radar loop" : "Play radar loop"}
            style={({ pressed }) => ({
              width: 44,
              height: 44,
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: colors.yellow,
              borderWidth: 3,
              borderColor: colors.ink,
              shadowColor: colors.ink,
              shadowOffset: { width: 3, height: 3 },
              shadowOpacity: 1,
              shadowRadius: 0,
              elevation: 4,
              transform: pressed ? [{ translateX: 2 }, { translateY: 2 }] : [],
            })}
          >
            {playing ? (
              <View style={{ flexDirection: "row", gap: 4 }}>
                <View style={{ width: 4, height: 14, backgroundColor: colors.ink }} />
                <View style={{ width: 4, height: 14, backgroundColor: colors.ink }} />
              </View>
            ) : (
              <PixelIcon name="play" size={20} color={colors.ink} />
            )}
          </Pressable>
          <View style={{ flex: 1, gap: 6 }}>
            <View
              accessibilityLabel="Radar frames, past two hours"
              style={{ flexDirection: "row", gap: 3, height: 24 }}
            >
              {frames.map((f, i) => (
                <Pressable
                  key={f.time.getTime()}
                  onPress={() => onIndexChange(i)}
                  accessibilityRole="button"
                  accessibilityLabel={`Frame ${formatClockHour(f.time)}`}
                  accessibilityState={{ selected: i === index }}
                  // Ticks are narrow; extend the touch target vertically.
                  hitSlop={{ top: 10, bottom: 10 }}
                  style={{
                    flex: 1,
                    backgroundColor:
                      i === index
                        ? colors.yellow
                        : i < index
                          ? mix(colors.panelLight, colors.sky, 0.5)
                          : colors.panelLight,
                  }}
                />
              ))}
            </View>
            <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
              <Text style={{ ...headingFont, fontSize: 10, color: colors.muted }}>
                {first && last ? offsetLabel(last.time.getTime() - first.time.getTime()) : ""}
              </Text>
              <Text style={{ ...headingFont, fontSize: 10, color: colors.yellow }}>
                {selected ? formatClockHour(selected.time) : ""}
              </Text>
              <Text style={{ ...headingFont, fontSize: 10, color: colors.muted }}>NOW</Text>
            </View>
          </View>
        </View>
      )}

      <View style={{ flexDirection: "row", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        {RADAR_LEGEND.map(([label, bg]) => (
          <View key={label} style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
            <View style={{ width: 12, height: 12, backgroundColor: bg }} />
            <Text style={{ fontSize: 11, color: colors.muted }}>{label}</Text>
          </View>
        ))}
        <View style={{ flex: 1 }} />
        <Text style={{ fontSize: 11, color: colors.muted }}>
          Radar: {timeline?.attribution ?? "RainViewer"}
        </Text>
      </View>
    </View>
  );
}
