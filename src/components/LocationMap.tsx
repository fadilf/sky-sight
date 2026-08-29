import { StyleSheet, View } from "react-native";
import MapView, { Marker, type Region } from "react-native-maps";
import { pixelFont, RETRO } from "../theme/retro";
import { usePaletteStyleRefresh } from "../theme/ThemeProvider";
import { formatCoords } from "../utils/geo";
import { Text } from "./RetroText";
import { PixelIcon } from "./PixelIcon";

/**
 * A small, non-interactive map locating a single point. Used inside the
 * sighting detail accordion to show where an observation was taken. When no
 * coordinates were recorded, renders an explicit empty state instead — the
 * full, interactive map lives on the Map tab.
 */
export function LocationMap({
  latitude,
  longitude,
}: {
  latitude: number | null;
  longitude: number | null;
}) {
  usePaletteStyleRefresh(() => { styles = createStyles(); });
  if (latitude === null || longitude === null) {
    return (
      <View style={styles.empty}>
        <PixelIcon name="map-pin" size={24} color={RETRO.muted} />
        <Text style={styles.emptyText}>No location recorded for this observation.</Text>
      </View>
    );
  }

  const region: Region = {
    latitude,
    longitude,
    latitudeDelta: 0.08,
    longitudeDelta: 0.08,
  };

  return (
    <View>
      <View style={styles.mapWrap} pointerEvents="none">
        <MapView
          style={styles.map}
          initialRegion={region}
          scrollEnabled={false}
          zoomEnabled={false}
          rotateEnabled={false}
          pitchEnabled={false}
          toolbarEnabled={false}
        >
          <Marker coordinate={{ latitude, longitude }} pinColor={RETRO.red} />
        </MapView>
      </View>
      <Text style={styles.coords}>{formatCoords(latitude, longitude)}</Text>
    </View>
  );
}

const createStyles = () => StyleSheet.create({
  mapWrap: {
    height: 160,
    borderRadius: 1,
    borderWidth: 3,
    borderColor: RETRO.ink,
    overflow: "hidden",
    backgroundColor: RETRO.background,
  },
  map: {
    ...StyleSheet.absoluteFill,
  },
  coords: {
    ...pixelFont,
    color: RETRO.muted,
    fontSize: 13,
    marginTop: 8,
  },
  empty: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  emptyText: {
    ...pixelFont,
    color: RETRO.muted,
    fontSize: 13,
    flex: 1,
  },
});

let styles = createStyles();
