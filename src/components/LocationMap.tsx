import { Ionicons } from "@expo/vector-icons";
import { StyleSheet, Text, View } from "react-native";
import MapView, { Marker, type Region } from "react-native-maps";
import { formatCoords } from "../utils/geo";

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
  if (latitude === null || longitude === null) {
    return (
      <View style={styles.empty}>
        <Ionicons name="location-outline" size={22} color="#3a4a66" />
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
          <Marker coordinate={{ latitude, longitude }} pinColor="#5a86d4" />
        </MapView>
      </View>
      <Text style={styles.coords}>{formatCoords(latitude, longitude)}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  mapWrap: {
    height: 160,
    borderRadius: 12,
    overflow: "hidden",
    backgroundColor: "#0b1220",
  },
  map: {
    ...StyleSheet.absoluteFillObject,
  },
  coords: {
    color: "#8a9bb8",
    fontSize: 13,
    marginTop: 8,
  },
  empty: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  emptyText: {
    color: "#6b7a96",
    fontSize: 13,
    flex: 1,
  },
});
