import { Ionicons } from "@expo/vector-icons";
import DateTimePicker, {
  DateTimePickerAndroid,
} from "@react-native-community/datetimepicker";
import * as Location from "expo-location";
import { useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Image,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { GeoPoint } from "../classification/types";
import { formatCoords } from "../utils/geo";
import { MapPickerModal } from "./MapPickerModal";

export interface ConfirmedObservation {
  observedAt?: number;
  location?: GeoPoint;
}

export interface ConfirmObservationPanelProps {
  photoUris: string[];
  /** Median EXIF capture time across the photos, if any carried one. */
  initialTime: number | null;
  /** GPS fix read from photo EXIF, if any. */
  initialLocation: GeoPoint | null;
  onConfirm: (value: ConfirmedObservation) => void;
  onBack: () => void;
}

type TimeSource = "photo" | "now" | "custom";
type LocationSource = "photo" | "current" | "map";

const TIME_SOURCE_LABEL: Record<TimeSource, string> = {
  photo: "From photo",
  now: "Current time",
  custom: "Custom",
};

const LOCATION_SOURCE_LABEL: Record<LocationSource, string> = {
  photo: "From photo",
  current: "Current location",
  map: "Picked on map",
};

const formatDateTime = (ms: number): string =>
  new Date(ms).toLocaleString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });

export function ConfirmObservationPanel({
  photoUris,
  initialTime,
  initialLocation,
  onConfirm,
  onBack,
}: ConfirmObservationPanelProps) {
  const insets = useSafeAreaInsets();

  const [timeEnabled, setTimeEnabled] = useState(true);
  const [time, setTime] = useState<number>(initialTime ?? Date.now());
  const [timeSource, setTimeSource] = useState<TimeSource>(
    initialTime ? "photo" : "now"
  );
  const [iosPickerOpen, setIosPickerOpen] = useState(false);

  const [locationEnabled, setLocationEnabled] = useState(!!initialLocation);
  const [location, setLocation] = useState<GeoPoint | null>(initialLocation);
  const [locationSource, setLocationSource] = useState<LocationSource | null>(
    initialLocation ? "photo" : null
  );
  const [locating, setLocating] = useState(false);
  const [mapVisible, setMapVisible] = useState(false);

  const setCustomTime = (date: Date) => {
    setTime(date.getTime());
    setTimeSource("custom");
  };

  const editTime = () => {
    if (Platform.OS === "android") {
      DateTimePickerAndroid.open({
        value: new Date(time),
        mode: "date",
        onChange: (_e, date) => {
          if (!date) return;
          DateTimePickerAndroid.open({
            value: date,
            mode: "time",
            onChange: (_e2, dt) => dt && setCustomTime(dt),
          });
        },
      });
    } else {
      setIosPickerOpen((open) => !open);
    }
  };

  const useNow = () => {
    setTime(Date.now());
    setTimeSource("now");
  };

  const useCurrentLocation = async () => {
    setLocating(true);
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== "granted") {
        Alert.alert(
          "Location permission needed",
          "Allow location access to use your current position, or pick a spot on the map instead."
        );
        return;
      }
      const pos = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.Balanced,
      });
      setLocation({
        latitude: pos.coords.latitude,
        longitude: pos.coords.longitude,
        ...(pos.coords.altitude != null ? { altitudeM: pos.coords.altitude } : {}),
      });
      setLocationSource("current");
      setLocationEnabled(true);
    } catch {
      Alert.alert(
        "Couldn't get location",
        "We couldn't read your current position. Try again or pick a spot on the map."
      );
    } finally {
      setLocating(false);
    }
  };

  const handleConfirm = () => {
    onConfirm({
      observedAt: timeEnabled ? time : undefined,
      location: locationEnabled && location ? location : undefined,
    });
  };

  return (
    <View style={[styles.overlay, { paddingTop: insets.top }]}>
      <View style={styles.header}>
        <Pressable onPress={onBack} hitSlop={10} style={styles.backButton}>
          <Ionicons name="chevron-back" size={24} color="#e6edf7" />
        </Pressable>
        <Text style={styles.headerTitle}>Confirm observation</Text>
        <View style={styles.backButton} />
      </View>

      <ScrollView
        contentContainerStyle={styles.scroll}
        showsVerticalScrollIndicator={false}
      >
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.photoStrip}
        >
          {photoUris.map((uri) => (
            <Image key={uri} source={{ uri }} style={styles.photo} />
          ))}
        </ScrollView>

        {/* Time */}
        <View style={styles.section}>
          <View style={styles.sectionHeader}>
            <View style={styles.sectionTitleRow}>
              <Ionicons name="time-outline" size={18} color="#5a86d4" />
              <Text style={styles.sectionTitle}>Time</Text>
            </View>
            <Switch
              value={timeEnabled}
              onValueChange={setTimeEnabled}
              trackColor={{ false: "#1d2940", true: "#5a86d4" }}
              thumbColor="#e6edf7"
            />
          </View>
          {timeEnabled ? (
            <>
              <Pressable style={styles.valueRow} onPress={editTime}>
                <Text style={styles.value}>{formatDateTime(time)}</Text>
                <View style={styles.sourceChip}>
                  <Text style={styles.sourceChipText}>
                    {TIME_SOURCE_LABEL[timeSource]}
                  </Text>
                </View>
              </Pressable>
              <View style={styles.actionRow}>
                <Pressable style={styles.action} onPress={editTime}>
                  <Ionicons name="create-outline" size={15} color="#9fb0cc" />
                  <Text style={styles.actionText}>Edit</Text>
                </Pressable>
                {timeSource !== "now" ? (
                  <Pressable style={styles.action} onPress={useNow}>
                    <Ionicons name="refresh-outline" size={15} color="#9fb0cc" />
                    <Text style={styles.actionText}>Use now</Text>
                  </Pressable>
                ) : null}
              </View>
              {iosPickerOpen && Platform.OS === "ios" ? (
                <DateTimePicker
                  value={new Date(time)}
                  mode="datetime"
                  display="spinner"
                  themeVariant="dark"
                  onChange={(_e, date) => date && setCustomTime(date)}
                />
              ) : null}
            </>
          ) : (
            <Text style={styles.disabledHint}>
              No time will be saved for this observation.
            </Text>
          )}
        </View>

        {/* Location */}
        <View style={styles.section}>
          <View style={styles.sectionHeader}>
            <View style={styles.sectionTitleRow}>
              <Ionicons name="location-outline" size={18} color="#5a86d4" />
              <Text style={styles.sectionTitle}>Location</Text>
            </View>
            <Switch
              value={locationEnabled}
              onValueChange={(v) => {
                setLocationEnabled(v);
                if (!v) return;
                if (!location) void useCurrentLocation();
              }}
              trackColor={{ false: "#1d2940", true: "#5a86d4" }}
              thumbColor="#e6edf7"
            />
          </View>
          {locationEnabled ? (
            <>
              {location ? (
                <View style={styles.valueRow}>
                  <Text style={styles.value}>
                    {formatCoords(location.latitude, location.longitude)}
                  </Text>
                  {locationSource ? (
                    <View style={styles.sourceChip}>
                      <Text style={styles.sourceChipText}>
                        {LOCATION_SOURCE_LABEL[locationSource]}
                      </Text>
                    </View>
                  ) : null}
                </View>
              ) : (
                <Text style={styles.disabledHint}>
                  Use your current location or pick a spot on the map.
                </Text>
              )}
              <View style={styles.actionRow}>
                <Pressable
                  style={styles.action}
                  onPress={useCurrentLocation}
                  disabled={locating}
                >
                  {locating ? (
                    <ActivityIndicator size="small" color="#9fb0cc" />
                  ) : (
                    <Ionicons name="navigate-outline" size={15} color="#9fb0cc" />
                  )}
                  <Text style={styles.actionText}>Current</Text>
                </Pressable>
                <Pressable style={styles.action} onPress={() => setMapVisible(true)}>
                  <Ionicons name="map-outline" size={15} color="#9fb0cc" />
                  <Text style={styles.actionText}>Pick on map</Text>
                </Pressable>
              </View>
            </>
          ) : (
            <Text style={styles.disabledHint}>
              No location will be saved for this observation.
            </Text>
          )}
        </View>
      </ScrollView>

      <View style={[styles.footer, { paddingBottom: insets.bottom + 12 }]}>
        <Pressable
          style={({ pressed }) => [styles.confirmButton, pressed && styles.pressed]}
          onPress={handleConfirm}
        >
          <Text style={styles.confirmText}>Confirm &amp; analyze</Text>
        </Pressable>
      </View>

      <MapPickerModal
        visible={mapVisible}
        initial={location}
        onCancel={() => setMapVisible(false)}
        onPick={(point) => {
          setLocation(point);
          setLocationSource("map");
          setLocationEnabled(true);
          setMapVisible(false);
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "#0b1220",
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  backButton: { width: 32, alignItems: "flex-start" },
  headerTitle: { color: "#e6edf7", fontSize: 17, fontWeight: "700" },
  scroll: { paddingHorizontal: 20, paddingBottom: 16 },
  photoStrip: { gap: 8, paddingVertical: 8 },
  photo: {
    width: 84,
    height: 84,
    borderRadius: 10,
    backgroundColor: "#1d2940",
  },
  section: {
    backgroundColor: "#141d2f",
    borderRadius: 14,
    padding: 16,
    marginTop: 16,
  },
  sectionHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  sectionTitleRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  sectionTitle: { color: "#e6edf7", fontSize: 16, fontWeight: "700" },
  valueRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginTop: 14,
  },
  value: { color: "#e6edf7", fontSize: 16, fontWeight: "600", flexShrink: 1 },
  sourceChip: {
    backgroundColor: "#1d2940",
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 4,
    marginLeft: 8,
  },
  sourceChipText: {
    color: "#9fb0cc",
    fontSize: 11,
    fontWeight: "600",
  },
  actionRow: { flexDirection: "row", gap: 18, marginTop: 14 },
  action: { flexDirection: "row", alignItems: "center", gap: 6 },
  actionText: { color: "#9fb0cc", fontSize: 14, fontWeight: "600" },
  disabledHint: { color: "#6b7a96", fontSize: 13, marginTop: 12, lineHeight: 18 },
  footer: {
    paddingHorizontal: 20,
    paddingTop: 12,
    borderTopWidth: 1,
    borderColor: "#1d2940",
  },
  confirmButton: {
    backgroundColor: "#5a86d4",
    paddingVertical: 15,
    borderRadius: 12,
    alignItems: "center",
  },
  confirmText: { color: "#0b1220", fontWeight: "700", fontSize: 16 },
  pressed: { opacity: 0.7 },
});
