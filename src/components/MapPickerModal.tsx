import { useRef, useState } from "react";
import {
  Modal,
  Pressable,
  StyleSheet,
  View,
} from "react-native";
import { Text } from "./RetroText";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { WebView } from "react-native-webview";
import type { GeoPoint } from "../classification/types";
import { headingFont, pixelButton, pixelFont, RETRO } from "../theme/retro";
import { usePaletteStyleRefresh } from "../theme/ThemeProvider";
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
  usePaletteStyleRefresh(() => { styles = createStyles(); });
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

const createStyles = () => StyleSheet.create({
  container: { flex: 1, backgroundColor: RETRO.background },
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
    ...headingFont,
    color: RETRO.ink,
    fontSize: 13,
    fontWeight: "700",
    backgroundColor: RETRO.paper,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 1,
    borderWidth: 3,
    borderColor: RETRO.ink,
    overflow: "hidden",
  },
  footer: {
    backgroundColor: RETRO.background,
    paddingHorizontal: 16,
    paddingTop: 12,
    borderTopWidth: 4,
    borderColor: RETRO.ink,
    gap: 12,
  },
  coords: {
    ...pixelFont,
    color: RETRO.paper,
    fontSize: 15,
    fontWeight: "600",
    textAlign: "center",
  },
  buttonRow: { flexDirection: "row", gap: 12 },
  cancelButton: {
    ...pixelButton,
    flex: 1,
    paddingVertical: 13,
    alignItems: "center",
    backgroundColor: RETRO.panel,
  },
  cancelText: { ...pixelFont, color: RETRO.paper, fontWeight: "900", fontSize: 13, textTransform: "uppercase" },
  useButton: {
    ...pixelButton,
    flex: 2,
    paddingVertical: 13,
    alignItems: "center",
    backgroundColor: RETRO.yellow,
  },
  useText: { ...pixelFont, color: RETRO.ink, fontWeight: "900", fontSize: 13, textTransform: "uppercase" },
  disabled: { opacity: 0.4 },
  pressed: { transform: [{ translateX: 2 }, { translateY: 2 }] },
});

let styles = createStyles();
