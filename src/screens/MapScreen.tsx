import {
  CommonActions,
  useFocusEffect,
  useNavigation,
} from "@react-navigation/native";
import * as Location from "expo-location";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Platform,
  Pressable,
  StyleSheet,
  View,
  type LayoutChangeEvent,
} from "react-native";
import MapView, {
  PROVIDER_GOOGLE,
  UrlTile,
  type MapPressEvent,
  type Region,
} from "react-native-maps";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ForecastPanel } from "../components/map/ForecastPanel";
import { ForecastPin } from "../components/map/ForecastPin";
import { LayerSwitch, type MapLayer } from "../components/map/LayerSwitch";
import { RADAR_PANEL_HEIGHT, RadarPanel } from "../components/map/RadarPanel";
import { SIGHTING_CARD_HEIGHT, SightingCard } from "../components/map/SightingCard";
import {
  clusterSightings,
  type LocatedSighting,
  type SightingCluster,
} from "../components/map/clusters";
import { PixelIcon } from "../components/PixelIcon";
import { PREDICTION_PEEK_HEIGHT, PredictionCard } from "../components/PredictionCard";
import { Text } from "../components/RetroText";
import { RetroSvgIcon } from "../components/RetroSvgIcon";
import {
  MarkerSnapshot,
  SightingMarker,
  markerImageKey,
} from "../components/SightingMarker";
import { getSightings, type Sighting } from "../storage/collection";
import { formatObservation, observationToTaxa, taxonKey } from "../taxonomy";
import { headingFont, withAlpha, type RetroPalette } from "../theme/retro";
import { useAppTheme } from "../theme/ThemeProvider";
import { getRadarFrames, type GeoPoint, type RadarTimeline } from "../weather";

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

const hasCoords = (s: Sighting): s is LocatedSighting =>
  s.latitude != null && s.longitude != null;

/** Fallback when we have neither a user fix nor any located sightings. */
const DEFAULT_REGION: Region = {
  latitude: 20,
  longitude: 0,
  latitudeDelta: 60,
  longitudeDelta: 60,
};

/** Radar frames go stale quickly; refetch the index after this long. */
const RADAR_STALE_MS = 10 * 60_000;
/** Radar loop speed. */
const RADAR_FRAME_MS = 500;
/** Ignore a map press this soon after a marker press (iOS fires both). */
const MARKER_PRESS_GRACE_MS = 350;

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

/**
 * Sighting ids that first put some taxon into the dex (earliest recorded
 * sighting carrying it). Drives the "New to Dex" tag on the map card.
 */
const firstCatches = (all: Sighting[]): Set<string> => {
  const seen = new Set<string>();
  const out = new Set<string>();
  for (const s of [...all].sort((a, b) => a.createdAt - b.createdAt)) {
    for (const ref of observationToTaxa(s.observation)) {
      const k = taxonKey(ref.kind, ref.id);
      if (!seen.has(k)) {
        seen.add(k);
        out.add(s.id);
      }
    }
  }
  return out;
};

const clusterLabel = (c: SightingCluster) =>
  c.sightings.length > 1
    ? `${c.sightings.length} sightings here`
    : formatObservation(c.sightings[0].observation);

export function MapScreen() {
  const { colors, colorScheme } = useAppTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const insets = useSafeAreaInsets();
  const navigation = useNavigation();

  const [layer, setLayer] = useState<MapLayer>("sightings");
  const [sightings, setSightings] = useState<LocatedSighting[]>([]);
  const [firstCatchIds, setFirstCatchIds] = useState<Set<string>>(() => new Set());
  // Initial camera (null until the first load decides the framing).
  const [initialRegion, setInitialRegion] = useState<Region | null>(null);
  // Latest visible region, for clustering and the "map centre" pin default.
  const [mapRegion, setMapRegion] = useState<Region | null>(null);
  const [userPoint, setUserPoint] = useState<GeoPoint | null>(null);
  // Map bearing in degrees clockwise from north; drives the align button.
  const [heading, setHeading] = useState(0);
  const [containerHeight, setContainerHeight] = useState(0);

  // SIGHTINGS: the tapped marker's members (ids, captured at tap time so a
  // re-cluster on zoom doesn't change what the card steps through).
  const [selection, setSelection] = useState<{ ids: string[]; index: number } | null>(null);
  const lastMarkerPress = useRef(0);

  // FORECAST: the placeable pin.
  const [pin, setPin] = useState<GeoPoint | null>(null);

  // RADAR: frame timeline + scrubber.
  const [radar, setRadar] = useState<RadarTimeline | null>(null);
  const [radarLoading, setRadarLoading] = useState(false);
  const [frameIndex, setFrameIndex] = useState(0);
  const [playing, setPlaying] = useState(false);

  // Marker images, keyed by markerImageKey(photo, count).
  const [markerImages, setMarkerImages] = useState<Record<string, string>>({});
  const [failedMarkerKeys, setFailedMarkerKeys] = useState<Set<string>>(() => new Set());

  const mapRef = useRef<MapView>(null);
  // The framing is computed once, from the first load, so revisiting the tab
  // doesn't yank the camera back from wherever the user has panned.
  const framedRef = useRef(false);

  // Snapshots bake in palette colours; re-render them when the scheme changes.
  useEffect(() => {
    setMarkerImages({});
    setFailedMarkerKeys(new Set());
  }, [colorScheme]);

  // A GPS fix can take seconds, so it must NOT gate the first paint. We resolve
  // it in the background: it powers the blue dot + forecast peek, and recenters
  // the map only when asked (no sightings to frame on, or the locate button).
  const resolveLocation = useCallback(async (recenter: boolean) => {
    try {
      const { status } = await Location.getForegroundPermissionsAsync();
      const granted =
        status === "granted"
          ? true
          : (await Location.requestForegroundPermissionsAsync()).status === "granted";
      if (!granted) return null;
      const pos = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.Balanced,
      });
      const point = { latitude: pos.coords.latitude, longitude: pos.coords.longitude };
      setUserPoint(point);
      if (recenter) {
        mapRef.current?.animateToRegion({ ...point, latitudeDelta: 0.5, longitudeDelta: 0.5 });
      }
      return point;
    } catch {
      // No location — the map still works framed on sightings alone.
      return null;
    }
  }, []);

  const load = useCallback(async () => {
    const all = await getSightings();
    const located = all.filter(hasCoords);
    setSightings(located);
    setFirstCatchIds(firstCatches(all));

    // Frame and paint immediately from the (fast, local) sightings — don't wait
    // on the location fix.
    if (!framedRef.current) {
      framedRef.current = true;
      const region = regionForPoints(
        located.map((s) => ({ latitude: s.latitude, longitude: s.longitude }))
      );
      setInitialRegion(region);
      setMapRegion(region);
      void resolveLocation(located.length === 0);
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

  // ---------------------------------------------------------------- sightings
  const clusters = useMemo(() => clusterSightings(sightings, mapRegion), [sightings, mapRegion]);
  const byId = useMemo(() => new Map(sightings.map((s) => [s.id, s])), [sightings]);
  const selectedSightings = useMemo(
    () =>
      (selection?.ids ?? [])
        .map((id) => byId.get(id))
        .filter((s): s is LocatedSighting => s != null),
    [byId, selection]
  );
  const selectedId = selectedSightings.length
    ? selectedSightings[Math.min(selection?.index ?? 0, selectedSightings.length - 1)].id
    : null;

  // Drop a selection whose sightings have all disappeared (e.g. deleted).
  useEffect(() => {
    if (selection && selectedSightings.length === 0) setSelection(null);
  }, [selection, selectedSightings.length]);

  const pendingSnapshot = useMemo(() => {
    for (const c of clusters) {
      if (!c.coverPhotoUri) continue;
      const key = markerImageKey(c.coverPhotoUri, c.sightings.length);
      if (!markerImages[key] && !failedMarkerKeys.has(key)) {
        return { key, photoUri: c.coverPhotoUri, count: c.sightings.length };
      }
    }
    return null;
  }, [clusters, failedMarkerKeys, markerImages]);

  const rememberMarkerImage = useCallback((key: string, uri: string) => {
    setMarkerImages((current) => (current[key] === uri ? current : { ...current, [key]: uri }));
  }, []);

  const rememberMarkerFailure = useCallback((key: string) => {
    setFailedMarkerKeys((current) => {
      if (current.has(key)) return current;
      const next = new Set(current);
      next.add(key);
      return next;
    });
  }, []);

  const selectCluster = useCallback((c: SightingCluster) => {
    lastMarkerPress.current = Date.now();
    setSelection({ ids: c.sightings.map((s) => s.id), index: 0 });
  }, []);

  const openObservation = useCallback(
    (sightingId: string) => {
      navigation.dispatch(
        CommonActions.navigate({
          name: "DexTab",
          params: { screen: "SightingDetail", params: { sightingId }, initial: false },
        })
      );
    },
    [navigation]
  );

  // ----------------------------------------------------------------- forecast
  const enterForecast = useCallback(() => {
    setSelection(null);
    setLayer("forecast");
    if (pin) return;
    const fallback =
      userPoint ??
      (mapRegion ? { latitude: mapRegion.latitude, longitude: mapRegion.longitude } : null);
    if (!fallback) return;
    setPin(fallback);
    mapRef.current?.animateCamera({ center: fallback });
  }, [mapRegion, pin, userPoint]);

  // ------------------------------------------------------------------- radar
  const loadRadar = useCallback(async () => {
    setRadarLoading(true);
    const timeline = await getRadarFrames();
    setRadarLoading(false);
    if (!timeline) return;
    setRadar(timeline);
    setFrameIndex(timeline.frames.length - 1);
  }, []);

  useEffect(() => {
    if (layer !== "radar") {
      setPlaying(false);
      return;
    }
    const stale = !radar || Date.now() - radar.fetchedAt.getTime() > RADAR_STALE_MS;
    if (stale && !radarLoading) void loadRadar();
    // Only react to entering the layer; loadRadar handles its own state.
  }, [layer]);

  const frameCount = radar?.frames.length ?? 0;
  useEffect(() => {
    if (!playing || frameCount < 2) return;
    const t = setInterval(() => setFrameIndex((i) => (i + 1) % frameCount), RADAR_FRAME_MS);
    return () => clearInterval(t);
  }, [playing, frameCount]);

  const radarIndex = Math.min(frameIndex, Math.max(frameCount - 1, 0));
  const radarFrame = radar?.frames[radarIndex];

  // ------------------------------------------------------------- layer switch
  const changeLayer = useCallback(
    (next: MapLayer) => {
      if (next === "forecast") {
        enterForecast();
        return;
      }
      setSelection(null);
      setLayer(next);
    },
    [enterForecast]
  );

  const handleMapPress = useCallback(
    (e: MapPressEvent) => {
      if (layer === "forecast") {
        setPin(e.nativeEvent.coordinate);
        return;
      }
      if (layer === "sightings") {
        if (e.nativeEvent.action === "marker-press") return;
        if (Date.now() - lastMarkerPress.current < MARKER_PRESS_GRACE_MS) return;
        setSelection(null);
      }
    },
    [layer]
  );

  const locate = useCallback(async () => {
    const point = userPoint ?? (await resolveLocation(false));
    if (!point) return;
    const delta = mapRegion
      ? { latitudeDelta: mapRegion.latitudeDelta, longitudeDelta: mapRegion.longitudeDelta }
      : { latitudeDelta: 0.5, longitudeDelta: 0.5 };
    mapRef.current?.animateToRegion({ ...point, ...delta });
    if (layer === "forecast") setPin(point);
  }, [layer, mapRegion, resolveLocation, userPoint]);

  const onLayout = useCallback((e: LayoutChangeEvent) => {
    setContainerHeight(e.nativeEvent.layout.height);
  }, []);

  // ------------------------------------------------------------------ render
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

  if (!initialRegion) {
    return (
      <View style={[styles.container, styles.center]}>
        <ActivityIndicator color={colors.sky} />
      </View>
    );
  }

  const forecastHeight = Math.round((containerHeight || 700) * 0.6);
  const panelHeight =
    layer === "forecast"
      ? forecastHeight
      : layer === "radar"
        ? RADAR_PANEL_HEIGHT
        : selectedSightings.length
          ? SIGHTING_CARD_HEIGHT
          : PREDICTION_PEEK_HEIGHT;
  const topBarHeight = insets.top + 12 + 50;

  return (
    <View style={styles.container} onLayout={onLayout}>
      <MapView
        ref={mapRef}
        style={styles.map}
        provider={PROVIDER_GOOGLE}
        initialRegion={initialRegion}
        mapPadding={{ top: topBarHeight, right: 0, bottom: panelHeight, left: 0 }}
        showsUserLocation={userPoint != null}
        showsMyLocationButton={false}
        showsCompass={false}
        toolbarEnabled={false}
        moveOnMarkerPress={false}
        onRegionChangeComplete={handleRegionChangeComplete}
        onPress={handleMapPress}
      >
        {layer === "radar" && radar && (
          Platform.OS === "android"
            // Updating a tile's URL clears its native cache. Keep one overlay
            // per frame and switch opacity so playback can reuse loaded tiles.
            ? radar.frames.map((frame, index) => (
                <UrlTile
                  key={frame.urlTemplate}
                  urlTemplate={frame.urlTemplate}
                  tileSize={radar.tileSize}
                  maximumZ={19}
                  maximumNativeZ={radar.maxZoom}
                  opacity={index === radarIndex ? 0.75 : 0}
                  zIndex={1}
                />
              ))
            // Google Maps on iOS doesn't support UrlTile opacity or overzoom.
            : radarFrame && (
                <UrlTile
                  key={radarFrame.urlTemplate}
                  urlTemplate={radarFrame.urlTemplate}
                  tileSize={radar.tileSize}
                  maximumZ={radar.maxZoom}
                  zIndex={1}
                />
              )
        )}

        {layer !== "forecast" &&
          clusters.map((c) => {
            const count = c.sightings.length;
            const key = c.coverPhotoUri ? markerImageKey(c.coverPhotoUri, count) : null;
            const image = key ? markerImages[key] : undefined;
            const isSelected = selectedId != null && c.sightings.some((s) => s.id === selectedId);
            const dimmed = selectedId != null && !isSelected;
            return (
              <SightingMarker
                key={`${c.key}:${layer}:${image ?? "pending"}`}
                coordinate={{ latitude: c.latitude, longitude: c.longitude }}
                photoUri={c.coverPhotoUri}
                markerImageUri={image}
                count={count}
                variant={layer === "radar" ? "dot" : "photo"}
                accessibilityLabel={clusterLabel(c)}
                opacity={dimmed ? 0.7 : 1}
                zIndex={isSelected ? 5 : 2}
                onPress={layer === "sightings" ? () => selectCluster(c) : undefined}
              />
            );
          })}

        {layer === "forecast" && pin ? <ForecastPin point={pin} onMove={setPin} /> : null}
      </MapView>

      {pendingSnapshot ? (
        <MarkerSnapshot
          key={pendingSnapshot.key}
          photoUri={pendingSnapshot.photoUri}
          count={pendingSnapshot.count}
          imageKey={pendingSnapshot.key}
          onReady={rememberMarkerImage}
          onError={rememberMarkerFailure}
        />
      ) : null}

      {/* Layer switch (top-left) + pin count. */}
      <View style={[styles.topBar, { top: insets.top + 12 }]} pointerEvents="box-none">
        <LayerSwitch value={layer} onChange={changeLayer} />
        <View style={{ flex: 1 }} pointerEvents="none" />
        {layer === "sightings" && sightings.length > 0 ? (
          <View style={styles.pinCount} pointerEvents="none">
            <Text style={styles.pinCountText}>
              {sightings.length} <Text style={styles.pinCountLabel}>PINS</Text>
            </Text>
          </View>
        ) : null}
      </View>

      {/* Map controls, bottom-right above whichever panel is showing. */}
      <View style={[styles.controls, { bottom: panelHeight + 12 }]} pointerEvents="box-none">
        {Math.abs(heading) > 1 ? (
          <Pressable
            onPress={alignNorth}
            accessibilityRole="button"
            accessibilityLabel="Align map to north"
            style={styles.iconButton}
          >
            <RetroSvgIcon
              name="compass"
              size={22}
              color={colors.paper}
              style={{ transform: [{ rotate: `${-heading}deg` }] }}
            />
          </Pressable>
        ) : null}
        <Pressable
          onPress={locate}
          accessibilityRole="button"
          accessibilityLabel={
            layer === "forecast" ? "Move the forecast pin to my location" : "Center on my location"
          }
          style={styles.iconButton}
        >
          <PixelIcon name="gps" size={22} color={colors.paper} />
        </Pressable>
      </View>

      {layer === "sightings" ? (
        selectedSightings.length && selection ? (
          <SightingCard
            sightings={selectedSightings}
            index={Math.min(selection.index, selectedSightings.length - 1)}
            onIndexChange={(index) => setSelection((s) => (s ? { ...s, index } : s))}
            onClose={() => setSelection(null)}
            onOpen={openObservation}
            firstCatchIds={firstCatchIds}
          />
        ) : (
          <PredictionCard point={userPoint} onPress={enterForecast} />
        )
      ) : null}

      {layer === "forecast" ? <ForecastPanel point={pin} height={forecastHeight} /> : null}

      {layer === "radar" ? (
        <RadarPanel
          timeline={radar}
          loading={radarLoading}
          index={radarIndex}
          onIndexChange={(i) => {
            setPlaying(false);
            setFrameIndex(i);
          }}
          playing={playing}
          onTogglePlay={() => setPlaying((p) => !p)}
          onRetry={loadRadar}
        />
      ) : null}

      {/* Keep the status bar legible over the map tiles. */}
      <View style={[styles.statusBarScrim, { height: insets.top }]} pointerEvents="none" />
    </View>
  );
}

const createStyles = (c: RetroPalette) =>
  StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: c.background,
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
      color: c.paper,
      fontSize: 16,
      textTransform: "uppercase",
    },
    placeholderBody: {
      color: c.muted,
      fontSize: 14,
      textAlign: "center",
      lineHeight: 20,
    },
    map: {
      flex: 1,
    },
    topBar: {
      position: "absolute",
      left: 16,
      right: 16,
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
    },
    pinCount: {
      paddingVertical: 6,
      paddingHorizontal: 8,
      backgroundColor: c.ink,
    },
    pinCountText: {
      ...headingFont,
      fontSize: 11,
      color: c.muted,
    },
    pinCountLabel: {
      ...headingFont,
      fontSize: 11,
      color: c.paper,
    },
    controls: {
      position: "absolute",
      right: 16,
      gap: 10,
      alignItems: "flex-end",
    },
    iconButton: {
      width: 44,
      height: 44,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: c.panel,
      borderWidth: 3,
      borderColor: c.ink,
      shadowColor: c.ink,
      shadowOffset: { width: 3, height: 3 },
      shadowOpacity: 1,
      shadowRadius: 0,
      elevation: 4,
    },
    statusBarScrim: {
      position: "absolute",
      top: 0,
      left: 0,
      right: 0,
      backgroundColor: withAlpha(c.ink, 0.4),
    },
  });
