import { useFocusEffect } from "@react-navigation/native";
import * as Location from "expo-location";
import { useCallback, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  View,
} from "react-native";
import { Text } from "../components/RetroText";
import MapView, {
  PROVIDER_GOOGLE,
  UrlTile,
  type Region,
} from "react-native-maps";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { formatObservation } from "../taxonomy";
import { getSightings, type Sighting } from "../storage/collection";
import { formatRelativeTime } from "../utils/time";
import { getLatestRadar, type GeoPoint, type RadarOverlay } from "../weather";
import { PredictionCard } from "../components/PredictionCard";
import { RetroSvgIcon } from "../components/RetroSvgIcon";
import { headingFont, pixelButton, pixelFont, RETRO } from "../theme/retro";
import { useAppTheme, usePaletteStyleRefresh } from "../theme/ThemeProvider";
import {
  CircularMarkerSnapshot,
  SightingMarker,
} from "../components/SightingMarker";

/**
 * react-native-maps renders through Google Maps on Android, whose native view
 * throws `IllegalStateException: API key not found` the instant it mounts when
 * no `com.google.android.geo.API_KEY` is in the manifest — a native crash a JS
 * error boundary cannot catch. We gate the <MapView> behind this flag so the
 * tab degrades to a placeholder instead of taking down the whole app. Set both
 * this env var (so JS knows a key exists) and the manifest meta-data (so Google
 * Maps can read it) to enable the real map. iOS uses Apple Maps and needs no key.
 */
const GOOGLE_MAPS_KEY = process.env.EXPO_PUBLIC_GOOGLE_MAPS_API_KEY?.trim();

/** A sighting that actually carries coordinates, so lat/lng are non-null. */
type LocatedSighting = Sighting & { latitude: number; longitude: number };

const hasCoords = (s: Sighting): s is LocatedSighting =>
  s.latitude != null && s.longitude != null;

/** Fallback when we have neither a user fix nor any located sightings. */
const DEFAULT_REGION: Region = {
  latitude: 20,
  longitude: 0,
  latitudeDelta: 60,
  longitudeDelta: 60,
};

/** A region that frames every supplied point, with a little breathing room. */
const regionForPoints = (
  points: { latitude: number; longitude: number }[]
): Region => {
  if (points.length === 0) return DEFAULT_REGION;
  if (points.length === 1) {
    return { ...points[0], latitudeDelta: 0.5, longitudeDelta: 0.5 };
  }
  let minLat = points[0].latitude;
  let maxLat = points[0].latitude;
  let minLng = points[0].longitude;
  let maxLng = points[0].longitude;
  for (const p of points) {
    minLat = Math.min(minLat, p.latitude);
    maxLat = Math.max(maxLat, p.latitude);
    minLng = Math.min(minLng, p.longitude);
    maxLng = Math.max(maxLng, p.longitude);
  }
  return {
    latitude: (minLat + maxLat) / 2,
    longitude: (minLng + maxLng) / 2,
    latitudeDelta: Math.max((maxLat - minLat) * 1.4, 0.1),
    longitudeDelta: Math.max((maxLng - minLng) * 1.4, 0.1),
  };
};

export function MapScreen() {
  usePaletteStyleRefresh(() => { styles = createStyles(); });
  const { colors } = useAppTheme();
  const insets = useSafeAreaInsets();
  const [sightings, setSightings] = useState<LocatedSighting[]>([]);
  const [mapRegion, setMapRegion] = useState<Region | null>(null);
  const [userLocated, setUserLocated] = useState(false);
  // User's coordinates, kept for the "what you might see" forecast card.
  const [userPoint, setUserPoint] = useState<GeoPoint | null>(null);
  // Map bearing in degrees clockwise from north; drives the align button.
  const [heading, setHeading] = useState(0);
  // Radar overlay: toggled by the user, fetched lazily on first enable.
  const [radarOn, setRadarOn] = useState(false);
  const [radar, setRadar] = useState<RadarOverlay | null>(null);
  const [radarLoading, setRadarLoading] = useState(false);
  const [markerImages, setMarkerImages] = useState<Record<string, string>>({});
  const [failedMarkerUris, setFailedMarkerUris] = useState<Set<string>>(
    () => new Set()
  );
  const mapRef = useRef<MapView>(null);
  // The framing is computed once, from the first load, so revisiting the tab
  // doesn't yank the camera back from wherever the user has panned.
  const framedRef = useRef(false);

  // A GPS fix can take seconds, so it must NOT gate the first paint. We resolve
  // it in the background: it powers the blue dot + forecast card, and recenters
  // the map only when there were no sightings to frame on.
  const resolveLocation = useCallback(async (hadSightings: boolean) => {
    try {
      const { status } = await Location.getForegroundPermissionsAsync();
      const granted =
        status === "granted"
          ? true
          : (await Location.requestForegroundPermissionsAsync()).status ===
            "granted";
      if (!granted) return;
      const pos = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.Balanced,
      });
      const point = {
        latitude: pos.coords.latitude,
        longitude: pos.coords.longitude,
      };
      setUserLocated(true);
      setUserPoint(point);
      // Empty map framed on the world default → ease over to the user instead.
      if (!hadSightings) {
        const userRegion = {
          ...point,
          latitudeDelta: 0.5,
          longitudeDelta: 0.5,
        };
        setMapRegion(userRegion);
        mapRef.current?.animateToRegion(userRegion);
      }
    } catch {
      // No location — the map still works framed on sightings alone.
    }
  }, []);

  const load = useCallback(async () => {
    const located = (await getSightings()).filter(hasCoords);
    setSightings(located);

    // Frame and paint immediately from the (fast, local) sightings — don't wait
    // on the location fix.
    if (!framedRef.current) {
      framedRef.current = true;
      setMapRegion(
        regionForPoints(
          located.map((s) => ({ latitude: s.latitude, longitude: s.longitude }))
        )
      );
      void resolveLocation(located.length > 0);
    }
  }, [resolveLocation]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  // Native compass is hidden; mirror its behavior with a tracked heading so the
  // custom button only shows (and points) once the map has been rotated.
  const syncHeading = useCallback(async () => {
    const cam = await mapRef.current?.getCamera();
    if (cam) setHeading(cam.heading ?? 0);
  }, []);

  const alignNorth = useCallback(() => {
    mapRef.current?.animateCamera({ heading: 0, pitch: 0 });
    setHeading(0);
  }, []);

  const handleRegionChangeComplete = useCallback(
    (region: Region) => {
      setMapRegion(region);
      void syncHeading();
    },
    [syncHeading]
  );

  // Toggle the radar layer. Frames go stale after ~10 min, so refetch the latest
  // every time it's switched on rather than caching across the session.
  const toggleRadar = useCallback(async () => {
    if (radarOn) {
      setRadarOn(false);
      return;
    }
    setRadarLoading(true);
    const overlay = await getLatestRadar();
    setRadarLoading(false);
    if (!overlay) return; // Fetch failed — leave the toggle off, no overlay.
    setRadar(overlay);
    setRadarOn(true);
  }, [radarOn]);

  const photoUris = useMemo(
    () =>
      Array.from(
        new Set(
          sightings
            .map((s) => s.photoUri)
            .filter(
              (uri): uri is string =>
                uri != null &&
                !markerImages[uri] &&
                !failedMarkerUris.has(uri)
            )
        )
      ),
    [failedMarkerUris, markerImages, sightings]
  );
  const nextMarkerPhotoUri = photoUris[0];

  const rememberMarkerImage = useCallback(
    (photoUri: string, markerImageUri: string) => {
      setMarkerImages((current) => {
        if (current[photoUri] === markerImageUri) return current;
        return { ...current, [photoUri]: markerImageUri };
      });
    },
    []
  );

  const rememberMarkerFailure = useCallback((photoUri: string) => {
    setFailedMarkerUris((current) => {
      if (current.has(photoUri)) return current;
      const next = new Set(current);
      next.add(photoUri);
      return next;
    });
  }, []);

  // Without a Maps key, mounting <MapView> would crash the app natively, so show
  // a placeholder instead. The dex still records each sighting's coordinates;
  // only the on-map view is unavailable until a key is configured.
  if (!GOOGLE_MAPS_KEY) {
    return (
      <View style={[styles.container, styles.center, styles.placeholder]}>
        <RetroSvgIcon name="map" size={48} color={colors.sky} />
        <Text style={styles.placeholderTitle}>Map unavailable</Text>
        <Text style={styles.placeholderBody}>
          The map needs a Google Maps API key. Add one to enable it — your
          sightings and their locations are still saved in the Dex.
        </Text>
      </View>
    );
  }

  if (!mapRegion) {
    return (
      <View style={[styles.container, styles.center]}>
        <ActivityIndicator color={colors.sky} />
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <MapView
        ref={mapRef}
        style={styles.map}
        provider={PROVIDER_GOOGLE}
        region={mapRegion}
        showsUserLocation={userLocated}
        showsMyLocationButton={userLocated}
        showsCompass={false}
        toolbarEnabled={false}
        onRegionChangeComplete={handleRegionChangeComplete}
      >
        {radarOn && radar && (
          <UrlTile
            urlTemplate={radar.urlTemplate}
            maximumZ={radar.maxZoom}
            tileSize={radar.tileSize}
            opacity={0.6}
            zIndex={1}
          />
        )}
        {sightings.map((s) => (
          <SightingMarker
            key={`${s.id}:${s.photoUri ? markerImages[s.photoUri] ?? "pending" : "dot"}`}
            coordinate={{ latitude: s.latitude, longitude: s.longitude }}
            photoUri={s.photoUri}
            markerImageUri={s.photoUri ? markerImages[s.photoUri] : undefined}
            title={formatObservation(s.observation)}
            description={formatRelativeTime(s.observedAt ?? s.createdAt)}
          />
        ))}
      </MapView>
      {nextMarkerPhotoUri ? (
        <CircularMarkerSnapshot
          key={nextMarkerPhotoUri}
          photoUri={nextMarkerPhotoUri}
          onReady={rememberMarkerImage}
          onError={rememberMarkerFailure}
        />
      ) : null}
      {Math.abs(heading) > 1 && (
        <Pressable
          onPress={alignNorth}
          accessibilityLabel="Align map to north"
          style={[styles.compass, { bottom: insets.bottom + 66 }]}
        >
          <RetroSvgIcon
            name="compass"
            size={24}
            color={colors.paper}
            style={{ transform: [{ rotate: `${-heading}deg` }] }}
          />
        </Pressable>
      )}

      {/* Radar layer toggle, top-right below the status bar. */}
      <Pressable
        onPress={toggleRadar}
        accessibilityLabel="Toggle weather radar"
        accessibilityState={{ selected: radarOn }}
        style={[
          styles.radarToggle,
          { top: insets.top + 12 },
          radarOn && styles.radarToggleOn,
        ]}
      >
        {radarLoading ? (
          <ActivityIndicator size="small" color={colors.paper} />
        ) : (
          <RetroSvgIcon
            name="radar"
            size={24}
            color={radarOn ? colors.ink : colors.paper}
          />
        )}
      </Pressable>
      {radarOn && radar && (
        <View style={[styles.radarCaption, { top: insets.top + 12 }]}>
          <Text style={styles.radarCaptionText}>
            {radar.attribution} · {formatRelativeTime(radar.frameTime.getTime())}
          </Text>
        </View>
      )}

      <PredictionCard point={userPoint} bottomInset={insets.bottom} />

      {/* Keep the status bar legible over the map tiles. */}
      <View style={[styles.statusBarScrim, { height: insets.top }]} />
    </View>
  );
}

const createStyles = () => StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: RETRO.background,
  },
  center: {
    alignItems: "center",
    justifyContent: "center",
  },
  placeholder: {
    paddingHorizontal: 32,
    gap: 12,
  },
  placeholderTitle: {
    ...headingFont,
    color: RETRO.paper,
    fontSize: 16,
    fontWeight: "900",
    textTransform: "uppercase",
  },
  placeholderBody: {
    ...pixelFont,
    color: RETRO.muted,
    fontSize: 14,
    textAlign: "center",
    lineHeight: 20,
  },
  map: {
    flex: 1,
  },
  compass: {
    ...pixelButton,
    position: "absolute",
    right: 16,
    width: 48,
    height: 48,
    borderRadius: 2,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: withAlpha(RETRO.background, 0.92),
  },
  radarToggle: {
    ...pixelButton,
    position: "absolute",
    right: 16,
    width: 48,
    height: 48,
    borderRadius: 2,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: withAlpha(RETRO.background, 0.92),
  },
  radarToggleOn: {
    backgroundColor: RETRO.yellow,
    borderColor: RETRO.ink,
  },
  radarCaption: {
    ...pixelButton,
    position: "absolute",
    right: 72,
    height: 48,
    justifyContent: "center",
    paddingHorizontal: 12,
    borderRadius: 2,
    backgroundColor: withAlpha(RETRO.background, 0.92),
  },
  radarCaptionText: {
    ...pixelFont,
    color: RETRO.paper,
    fontSize: 10,
  },
  statusBarScrim: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    backgroundColor: withAlpha(RETRO.ink, 0.4),
  },
});

let styles = createStyles();

function withAlpha(hex: string, alpha: number) {
  const value = hex.replace("#", "");
  const channels = value.length === 3
    ? value.split("").map((part) => parseInt(part + part, 16))
    : [value.slice(0, 2), value.slice(2, 4), value.slice(4, 6)].map((part) => parseInt(part, 16));
  return `rgba(${channels.join(", ")}, ${alpha})`;
}
