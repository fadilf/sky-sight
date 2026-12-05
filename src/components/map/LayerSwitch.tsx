import { Pressable, View } from "react-native";
import { headingFont } from "../../theme/retro";
import { useAppTheme } from "../../theme/ThemeProvider";
import { Text } from "../RetroText";

export type MapLayer = "sightings" | "forecast" | "radar";

const LAYERS: { id: MapLayer; label: string }[] = [
  { id: "sightings", label: "SIGHTINGS" },
  { id: "forecast", label: "FORECAST" },
  { id: "radar", label: "RADAR" },
];

/** Pixel segmented control for the map's three layers; yellow = active. */
export function LayerSwitch({
  value,
  onChange,
}: {
  value: MapLayer;
  onChange: (layer: MapLayer) => void;
}) {
  const { colors } = useAppTheme();
  return (
    <View
      accessibilityRole="tablist"
      accessibilityLabel="Map layers"
      style={{
        flexDirection: "row",
        borderWidth: 3,
        borderColor: colors.ink,
        backgroundColor: colors.ink,
        shadowColor: colors.ink,
        shadowOffset: { width: 3, height: 3 },
        shadowOpacity: 1,
        shadowRadius: 0,
        elevation: 4,
      }}
    >
      {LAYERS.map((layer, i) => {
        const active = layer.id === value;
        return (
          <Pressable
            key={layer.id}
            onPress={() => onChange(layer.id)}
            accessibilityRole="tab"
            accessibilityLabel={`${layer.label.toLowerCase()} layer`}
            accessibilityState={{ selected: active }}
            hitSlop={{ top: 4, bottom: 4 }}
            style={({ pressed }) => ({
              height: 44,
              paddingHorizontal: 10,
              alignItems: "center",
              justifyContent: "center",
              marginLeft: i === 0 ? 0 : 3,
              backgroundColor: active ? colors.yellow : colors.panel,
              opacity: pressed && !active ? 0.8 : 1,
            })}
          >
            <Text
              style={{
                ...headingFont,
                fontSize: 11,
                letterSpacing: 1,
                color: active ? colors.ink : colors.white,
              }}
            >
              {layer.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}
