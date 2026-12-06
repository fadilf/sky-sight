import { View } from "react-native";
import { Marker } from "react-native-maps";
import { useAppTheme } from "../../theme/ThemeProvider";
import { PixelIcon } from "../PixelIcon";
import type { GeoPoint } from "../../weather";
import { useBriefTracking } from "./useBriefTracking";

const W = 28;
const STEM = 10;

/** The FORECAST layer's draggable pin: yellow cloud tile on a short ink stem. */
export function ForecastPin({
  point,
  onMove,
}: {
  point: GeoPoint;
  onMove: (point: GeoPoint) => void;
}) {
  const { colors } = useAppTheme();
  const tracking = useBriefTracking(colors.yellow, 800);
  return (
    <Marker
      coordinate={point}
      draggable
      onDragEnd={(e) => onMove(e.nativeEvent.coordinate)}
      anchor={{ x: 0.5, y: 1 }}
      tracksViewChanges={tracking}
      zIndex={10}
      accessibilityLabel="Forecast pin. Drag to move."
    >
      <View style={{ alignItems: "center", width: W, height: W + STEM }}>
        <View
          style={{
            width: W,
            height: W,
            backgroundColor: colors.yellow,
            borderWidth: 3,
            borderColor: colors.ink,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <PixelIcon name="cloud" size={14} color={colors.ink} />
        </View>
        <View style={{ width: 6, height: STEM, backgroundColor: colors.ink }} />
      </View>
    </Marker>
  );
}
