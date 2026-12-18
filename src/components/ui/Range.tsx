import { useState } from "react";
import { View, type GestureResponderEvent } from "react-native";
import { useAppTheme } from "../../theme/ThemeProvider";
import { mix } from "../../theme/retro";
import { Text } from "../RetroText";
import { headingText, TYPE } from "./tokens";

/**
 * Stepped slider drawn as pixel segments. Tap or drag along it; screen readers get
 * increment and decrement actions.
 */
export function Slider({
  value,
  onValueChange,
  min = 0,
  max,
  step = 1,
  accessibilityLabel,
  startLabel,
  endLabel,
  valueLabel,
}: {
  value: number;
  onValueChange: (value: number) => void;
  min?: number;
  max: number;
  step?: number;
  accessibilityLabel: string;
  startLabel?: string;
  endLabel?: string;
  valueLabel?: string;
}) {
  const { colors } = useAppTheme();
  const [width, setWidth] = useState(0);
  const steps = Math.round((max - min) / step);
  const index = Math.round((value - min) / step);
  const pick = (e: GestureResponderEvent) => {
    if (!width) return;
    const i = Math.max(0, Math.min(steps, Math.round((e.nativeEvent.locationX / width) * steps)));
    const next = min + i * step;
    if (next !== value) onValueChange(next);
  };
  const past = mix(colors.panelLight, colors.sky, 0.5);

  return (
    <View style={{ gap: 6 }}>
      <View
        onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
        onStartShouldSetResponder={() => true}
        onMoveShouldSetResponder={() => true}
        onResponderGrant={pick}
        onResponderMove={pick}
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={accessibilityLabel}
        accessibilityValue={{ min, max, now: value, text: valueLabel }}
        accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
        onAccessibilityAction={(e) => {
          const next = e.nativeEvent.actionName === "increment" ? value + step : value - step;
          if (next >= min && next <= max) onValueChange(next);
        }}
        style={{ height: 44, flexDirection: "row", alignItems: "center", gap: 3 }}
      >
        {Array.from({ length: steps + 1 }, (_, i) => (
          <View
            key={i}
            pointerEvents="none"
            style={{ flex: 1, height: 24, backgroundColor: i === index ? colors.yellow : i < index ? past : colors.panel }}
          />
        ))}
      </View>
      {startLabel || endLabel || valueLabel ? (
        <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
          <Text style={headingText(TYPE.small, colors.muted)}>{startLabel ?? ""}</Text>
          <Text style={headingText(TYPE.small, colors.yellow)}>{valueLabel ?? ""}</Text>
          <Text style={headingText(TYPE.small, colors.muted)}>{endLabel ?? ""}</Text>
        </View>
      ) : null}
    </View>
  );
}

/** Segmented progress bar. */
export function Progress({
  value,
  max = 100,
  segments = 20,
  accessibilityLabel,
  height = 12,
}: {
  value: number;
  max?: number;
  segments?: number;
  accessibilityLabel: string;
  height?: number;
}) {
  const { colors } = useAppTheme();
  const on = Math.round((Math.max(0, Math.min(value, max)) / max) * segments);
  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={accessibilityLabel}
      accessibilityValue={{ min: 0, max, now: value }}
      style={{ height, flexDirection: "row", gap: 3 }}
    >
      {Array.from({ length: segments }, (_, i) => (
        <View key={i} style={{ flex: 1, backgroundColor: i < on ? colors.yellow : colors.panel }} />
      ))}
    </View>
  );
}
