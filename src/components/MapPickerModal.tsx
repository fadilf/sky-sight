import { useRef, useState } from "react";
import {
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { WebView } from "react-native-webview";
import type { GeoPoint } from "../classification/types";
import { formatCoords } from "../utils/geo";

export interface MapPickerModalProps {
  visible: boolean;
  /** Where to center the map initially (and an initial marker, if provided). */
  initial?: GeoPoint | null;
  onPick: (point: GeoPoint) => void;
  onCancel: () => void;
}

/** Default view (roughly mid-Atlantic) when we have no hint where the user is. */
const FALLBACK = { latitude: 20, longitude: 0, zoom: 2 };

/**
 * A tap-to-pick map backed by Leaflet + OpenStreetMap inside a WebView. This
 * avoids a native maps dependency so the app keeps running in Expo Go; it does
 * require a network connection to load map tiles.
 */
export function MapPickerModal({
  visible,
  initial,
  onPick,
  onCancel,
}: MapPickerModalProps) {
  const insets = useSafeAreaInsets();
  const webRef = useRef<WebView | null>(null);
  const [selected, setSelected] = useState<GeoPoint | null>(initial ?? null);

  const center = initial ?? FALLBACK;
  const zoom = initial ? 12 : FALLBACK.zoom;
  const markerJs = initial
    ? `marker = L.marker([${initial.latitude}, ${initial.longitude}]).addTo(map);`
    : "";

  const html = `<!DOCTYPE html>
<html>
<head>
<meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no" />
<link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" />
<style>html,body,#map{height:100%;margin:0;padding:0;background:#0b1220;}</style>
</head>
<body>
<div id="map"></div>
<script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
<script>
  var map = L.map('map').setView([${center.latitude}, ${center.longitude}], ${zoom});
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '© OpenStreetMap'
  }).addTo(map);
  var marker;
  ${markerJs}
  map.on('click', function (e) {
    if (marker) { marker.setLatLng(e.latlng); } else { marker = L.marker(e.latlng).addTo(map); }
    window.ReactNativeWebView.postMessage(JSON.stringify({
      latitude: e.latlng.lat, longitude: e.latlng.lng
    }));
  });
</script>
</body>
</html>`;

  const handleMessage = (raw: string) => {
    try {
      const data = JSON.parse(raw);
      if (typeof data.latitude === "number" && typeof data.longitude === "number") {
        setSelected({ latitude: data.latitude, longitude: data.longitude });
      }
    } catch {
      // ignore malformed messages
    }
  };

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onCancel}>
      <View style={styles.container}>
        <WebView
          ref={webRef}
          originWhitelist={["*"]}
          source={{ html }}
          onMessage={(e) => handleMessage(e.nativeEvent.data)}
          style={styles.web}
        />
        <View style={[styles.header, { paddingTop: insets.top + 8 }]}>
          <Text style={styles.headerText}>Tap the map to set the location</Text>
        </View>
        <View style={[styles.footer, { paddingBottom: insets.bottom + 12 }]}>
          <Text style={styles.coords}>
            {selected
              ? formatCoords(selected.latitude, selected.longitude)
              : "No point selected"}
          </Text>
          <View style={styles.buttonRow}>
            <Pressable
              style={({ pressed }) => [styles.cancelButton, pressed && styles.pressed]}
              onPress={onCancel}
            >
              <Text style={styles.cancelText}>Cancel</Text>
            </Pressable>
            <Pressable
              disabled={!selected}
              style={({ pressed }) => [
                styles.useButton,
                !selected && styles.disabled,
                pressed && styles.pressed,
              ]}
              onPress={() => selected && onPick(selected)}
            >
              <Text style={styles.useText}>Use this location</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#0b1220" },
  web: { flex: 1 },
  header: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    paddingHorizontal: 16,
    paddingBottom: 8,
    alignItems: "center",
  },
  headerText: {
    color: "#0b1220",
    fontSize: 13,
    fontWeight: "700",
    backgroundColor: "rgba(230,237,247,0.92)",
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 14,
    overflow: "hidden",
  },
  footer: {
    backgroundColor: "#0b1220",
    paddingHorizontal: 16,
    paddingTop: 12,
    borderTopWidth: 1,
    borderColor: "#1d2940",
    gap: 12,
  },
  coords: {
    color: "#e6edf7",
    fontSize: 15,
    fontWeight: "600",
    textAlign: "center",
  },
  buttonRow: { flexDirection: "row", gap: 12 },
  cancelButton: {
    flex: 1,
    paddingVertical: 13,
    borderRadius: 10,
    alignItems: "center",
    backgroundColor: "#141d2f",
  },
  cancelText: { color: "#c1cbdd", fontWeight: "700", fontSize: 15 },
  useButton: {
    flex: 2,
    paddingVertical: 13,
    borderRadius: 10,
    alignItems: "center",
    backgroundColor: "#5a86d4",
  },
  useText: { color: "#0b1220", fontWeight: "700", fontSize: 15 },
  disabled: { opacity: 0.4 },
  pressed: { opacity: 0.7 },
});
