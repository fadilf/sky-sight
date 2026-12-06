import DateTimePicker, {
  DateTimePickerAndroid,
} from "@react-native-community/datetimepicker";
import { Image } from "expo-image";
import * as Location from "expo-location";
import { useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import type { GeoPoint } from "../classification/types";
import { headingFont, withAlpha, type RetroPalette } from "../theme/retro";
import { useAppTheme } from "../theme/ThemeProvider";
import { formatCoords } from "../utils/geo";
import { formatDateTime, OutlineButton } from "./capture/shared";
import { MapPickerModal } from "./MapPickerModal";
import { PixelButton } from "./pixel";
import { Text } from "./RetroText";

export interface ConfirmedObservation {
  observedAt?: number;
  location?: GeoPoint;
}

export interface ConfirmObservationPanelProps {
  photoUris: string[];
  /** Capture time resolved from the photos, if any. */
  initialTime: number | null;
  /** GPS fix resolved from the photos / device, if any. */
  initialLocation: GeoPoint | null;
  /** One line explaining what is missing, e.g. "One library photo had no location." */
  missingNote: string;
  onConfirm: (value: ConfirmedObservation) => void;
  /** Analyze with only what was resolved automatically (no edits). */
  onSkip: () => void;
  onBack: () => void;
}

type TimeSource = "photo" | "now" | "custom";
type LocationSource = "photo" | "current" | "map";

const TIME_SOURCE_LABEL: Record<TimeSource, string> = {
  photo: "✓ from photo",
  now: "now",
  custom: "edited",
};

const LOCATION_SOURCE_LABEL: Record<LocationSource, string> = {
  photo: "✓ from photo",
  current: "✓ current",
  map: "✓ from map",
};

/**
 * "Check details" bottom sheet shown over the camera when a capture's time or
 * place could not be resolved automatically. Each value can be edited, or
 * excluded ("Don't use") so it is neither sent to the classifier nor saved.
 */
export function ConfirmObservationPanel({
  photoUris,
  initialTime,
  initialLocation,
  missingNote,
  onConfirm,
  onSkip,
  onBack,
}: ConfirmObservationPanelProps) {
  const { colors } = useAppTheme();
  const s = useMemo(() => createStyles(colors), [colors]);

  const [timeEnabled, setTimeEnabled] = useState(true);
  const [time, setTime] = useState<number>(initialTime ?? Date.now());
  const [timeSource, setTimeSource] = useState<TimeSource>(
    initialTime ? "photo" : "now"
  );
  const [iosPickerOpen, setIosPickerOpen] = useState(false);

  const [locationEnabled, setLocationEnabled] = useState(true);
  const [location, setLocation] = useState<GeoPoint | null>(initialLocation);
  const [locationSource, setLocationSource] = useState<LocationSource | null>(
    initialLocation ? "photo" : null
  );
  const [locating, setLocating] = useState(false);
  const [mapVisible, setMapVisible] = useState(false);

  const setCustomTime = (date: Date) => {
    setTime(date.getTime());
    setTimeSource("custom");
    setTimeEnabled(true);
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

  const locationMissing = locationEnabled && !location;
  const n = photoUris.length;

  return (
    <View style={StyleSheet.absoluteFill}>
      {/* Dimmed backdrop: the first shot (the live camera is unmounted while the
       * sheet is open, as its native surface can bleed through overlays). */}
      {photoUris[0] ? (
        <Image source={photoUris[0]} style={StyleSheet.absoluteFill} contentFit="cover" />
      ) : null}
      <Pressable
        style={[StyleSheet.absoluteFill, { backgroundColor: withAlpha(colors.ink, 0.7) }]}
        onPress={onBack}
        accessibilityRole="button"
        accessibilityLabel="Close and return to camera"
      />

      <View
        accessibilityViewIsModal
        accessibilityLabel="Check observation details"
        style={[s.sheet, { paddingBottom: 16 }]}
      >
        <View style={s.grabber} />
        <ScrollView
          contentContainerStyle={{ gap: 14 }}
          showsVerticalScrollIndicator={false}
          bounces={false}
        >
          <View style={s.headRow}>
            <View style={{ flexDirection: "row" }}>
              {photoUris.slice(0, 4).map((uri, i) => (
                <View key={uri} style={[s.thumb, i > 0 && { marginLeft: -12 }]}>
                  <Image source={uri} style={{ flex: 1 }} contentFit="cover" />
                </View>
              ))}
            </View>
            <View style={{ flex: 1, gap: 3 }}>
              <Text accessibilityRole="header" style={s.title}>
                CHECK DETAILS
              </Text>
              <Text style={s.note}>{missingNote}</Text>
            </View>
          </View>

          {/* TIME */}
          <View style={s.card}>
            <View style={s.cardHead}>
              <Text style={s.cardLabel}>TIME</Text>
              <View style={s.sourceTag}>
                <Text
                  style={[
                    s.sourceTagText,
                    { color: !timeEnabled ? colors.muted : timeSource === "photo" ? colors.green : colors.muted },
                  ]}
                >
                  {timeEnabled ? TIME_SOURCE_LABEL[timeSource] : "not used"}
                </Text>
              </View>
              <View style={{ flex: 1 }} />
              <LinkButton
                label={timeEnabled ? "Don't use" : "Use"}
                onPress={() => setTimeEnabled((v) => !v)}
                a11y={timeEnabled ? "Don't use a capture time" : "Use a capture time"}
                colors={colors}
              />
              <LinkButton label="Edit" onPress={editTime} a11y="Edit capture time" colors={colors} />
            </View>
            <Text style={[s.value, !timeEnabled && { color: colors.muted, textDecorationLine: "line-through" }]}>
              {formatDateTime(time)}
            </Text>
            {iosPickerOpen && Platform.OS === "ios" ? (
              <DateTimePicker
                value={new Date(time)}
                mode="datetime"
                display="spinner"
                themeVariant="dark"
                onChange={(_e, date) => date && setCustomTime(date)}
              />
            ) : null}
          </View>

          {/* LOCATION */}
          <View style={[s.card, locationMissing && { borderColor: colors.yellow }]}>
            <View style={s.cardHead}>
              <Text style={s.cardLabel}>LOCATION</Text>
              <View style={s.sourceTag}>
                <Text
                  style={[
                    s.sourceTagText,
                    {
                      color: !locationEnabled
                        ? colors.muted
                        : location
                          ? colors.green
                          : colors.yellow,
                    },
                  ]}
                >
                  {!locationEnabled
                    ? "not used"
                    : location && locationSource
                      ? LOCATION_SOURCE_LABEL[locationSource]
                      : "! missing"}
                </Text>
              </View>
              <View style={{ flex: 1 }} />
              {location || !locationEnabled ? (
                <LinkButton
                  label={locationEnabled ? "Don't use" : "Use"}
                  onPress={() => setLocationEnabled((v) => !v)}
                  a11y={locationEnabled ? "Don't use a location" : "Use a location"}
                  colors={colors}
                />
              ) : null}
            </View>
            {location ? (
              <Text
                style={[
                  s.value,
                  !locationEnabled && { color: colors.muted, textDecorationLine: "line-through" },
                ]}
              >
                {formatCoords(location.latitude, location.longitude)}
              </Text>
            ) : null}
            <View style={s.locButtons}>
              <Pressable
                style={({ pressed }) => [s.locButton, pressed && { opacity: 0.7 }]}
                onPress={useCurrentLocation}
                disabled={locating}
                accessibilityRole="button"
                accessibilityLabel="Use current location"
              >
                {locating ? (
                  <ActivityIndicator size="small" color={colors.white} />
                ) : (
                  <Text style={s.locButtonText}>Use current</Text>
                )}
              </Pressable>
              <Pressable
                style={({ pressed }) => [s.locButton, pressed && { opacity: 0.7 }]}
                onPress={() => setMapVisible(true)}
                accessibilityRole="button"
                accessibilityLabel="Pick location on map"
              >
                <Text style={s.locButtonText}>Pick on map</Text>
              </Pressable>
            </View>
          </View>

          <Text style={s.note}>
            Time and place let Sky Sight look up the weather when you took the
            shot, which sharpens the ID. You can skip it.
          </Text>

          <View style={{ flexDirection: "row", gap: 10 }}>
            <OutlineButton
              label="Skip"
              onPress={onSkip}
              style={{ width: 110 }}
              accessibilityLabel="Skip and analyze with the details found in the photos"
            />
            <PixelButton
              label={`Analyze ${n} photo${n === 1 ? "" : "s"}`}
              onPress={handleConfirm}
              style={{ flex: 1 }}
            />
          </View>
        </ScrollView>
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

function LinkButton({
  label,
  onPress,
  a11y,
  colors,
}: {
  label: string;
  onPress: () => void;
  a11y: string;
  colors: RetroPalette;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={a11y}
      hitSlop={6}
      style={({ pressed }) => ({
        minHeight: 44,
        minWidth: 44,
        paddingHorizontal: 4,
        alignItems: "center",
        justifyContent: "center",
        opacity: pressed ? 0.6 : 1,
      })}
    >
      <Text style={{ fontSize: 13, color: colors.sky }}>{label}</Text>
    </Pressable>
  );
}

const createStyles = (c: RetroPalette) =>
  StyleSheet.create({
    sheet: {
      position: "absolute",
      left: 0,
      right: 0,
      bottom: 0,
      maxHeight: "88%",
      paddingTop: 10,
      paddingHorizontal: 16,
      backgroundColor: c.background,
      borderTopWidth: 3,
      borderColor: c.ink,
      gap: 10,
    },
    grabber: { alignSelf: "center", width: 40, height: 4, backgroundColor: c.panelLight },
    headRow: { flexDirection: "row", alignItems: "center", gap: 12 },
    thumb: {
      width: 44,
      height: 44,
      borderWidth: 3,
      borderColor: c.ink,
      overflow: "hidden",
      backgroundColor: c.panel,
    },
    title: {
      fontFamily: headingFont.fontFamily,
      fontSize: 15,
      letterSpacing: 2,
      color: c.paper,
    },
    note: { fontSize: 12, lineHeight: 17, color: c.muted },
    card: {
      padding: 12,
      paddingTop: 4,
      backgroundColor: c.panel,
      borderWidth: 3,
      borderColor: c.ink,
      gap: 6,
    },
    cardHead: { flexDirection: "row", alignItems: "center", gap: 8 },
    cardLabel: {
      fontFamily: headingFont.fontFamily,
      fontSize: 11,
      letterSpacing: 1,
      color: c.muted,
    },
    sourceTag: { paddingHorizontal: 6, paddingVertical: 1, backgroundColor: c.ink },
    sourceTagText: { fontSize: 11 },
    value: { fontSize: 16, fontWeight: "700", color: c.white },
    locButtons: { flexDirection: "row", gap: 8, marginTop: 4 },
    locButton: {
      flex: 1,
      height: 44,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: c.background,
      borderWidth: 3,
      borderColor: c.ink,
    },
    locButtonText: { fontSize: 13, fontWeight: "700", color: c.white },
  });
