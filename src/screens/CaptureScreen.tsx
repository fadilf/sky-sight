import {
  useIsFocused,
  useNavigation,
  type NavigationProp,
  type NavigatorScreenParams,
} from "@react-navigation/native";
import { CameraView, useCameraPermissions, type CameraType } from "expo-camera";
import { Image } from "expo-image";
import * as ImagePicker from "expo-image-picker";
import * as Location from "expo-location";
// SDK 57 moves the function-based API used below behind the legacy bridge.
import * as MediaLibrary from "expo-media-library/legacy";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  BackHandler,
  PanResponder,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
  type GestureResponderEvent,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { getClassifier, ModelsNotReadyError, type Classifier } from "../classification";
import type {
  GeoPoint,
  SceneAnalysis,
  VariantCluster,
  WeatherContext,
} from "../classification/types";
import { AnalyzingPanel } from "../components/capture/AnalyzingPanel";
import {
  CatchPanel,
  newTaxaInOrder,
  type AddedCluster,
  type CatchSummary,
} from "../components/capture/CatchPanel";
import { MAX_SHOTS } from "../components/capture/shared";
import {
  ConfirmObservationPanel,
  type ConfirmedObservation,
} from "../components/ConfirmObservationPanel";
import { PixelIcon } from "../components/PixelIcon";
import { PixelButton } from "../components/pixel";
import { ResultPanel } from "../components/ResultPanel";
import { RetroSvgIcon } from "../components/RetroSvgIcon";
import { Text } from "../components/RetroText";
import type { DexStackParamList } from "../navigation/types";
import { addSighting, getCollectedKeys, getStats } from "../storage/collection";
import { allTaxa } from "../taxonomy";
import { headingFont, withAlpha, type RetroPalette } from "../theme/retro";
import { useAppTheme } from "../theme/ThemeProvider";
import {
  firstExifLocation,
  medianTimestamp,
  parseExifLocation,
  parseExifTimestamp,
  type Exif,
} from "../utils/exif";
import { weather } from "../weather";

/** A captured/picked photo plus whatever metadata its source attached. */
interface Shot {
  uri: string;
  source: "camera" | "library";
  exif?: Exif;
  /** Device clock at the shutter press (camera shots only). */
  takenAt?: number;
  /** GPS resolved out-of-band (MediaLibrary, or the device fix at capture). */
  location?: GeoPoint;
}

interface PendingConfirm {
  uris: string[];
  initialTime: number | null;
  initialLocation: GeoPoint | null;
  missingNote: string;
}

interface Analysis {
  uris: string[];
  observedAt?: number;
  location?: GeoPoint;
  /** undefined while the weather lookup runs; null when none was used. */
  context?: WeatherContext | null;
  result?: SceneAnalysis | { error: string };
  /** Dex taxon keys collected before this capture, for flagging new finds. */
  collectedKeys?: Set<string>;
}

type Stage = "camera" | "confirm" | "analyzing" | "results" | "catch";

interface GpsState {
  status: "unknown" | "granted" | "denied";
  fix: GeoPoint | null;
  fixAt: number;
}

/** A device fix younger than this is treated as "where the shot was taken". */
const FIX_MAX_AGE_MS = 10 * 60_000;

/** Finger-spread change (in px) that maps to the full 0→1 zoom sweep. Larger =
 * less sensitive. Tuned by feel; expect to nudge this on a real device. */
const PINCH_RANGE_PX = 220;

const clamp01 = (n: number): number => Math.min(1, Math.max(0, n));

/** Distance between the first two active touches, or null if fewer than two. */
function touchDistance(e: GestureResponderEvent): number | null {
  const touches = e.nativeEvent.touches;
  if (touches.length < 2) return null;
  const [a, b] = touches;
  return Math.hypot(a.pageX - b.pageX, a.pageY - b.pageY);
}

/**
 * Requests access to photo assets before the picker opens. Android grants
 * ACCESS_MEDIA_LOCATION with this photo-media request, allowing
 * getAssetInfoAsync to expose unredacted GPS after the user selects an asset.
 * A denial does not block picking; picker EXIF remains a best-effort fallback.
 */
async function requestPhotoMetadataAccess(): Promise<boolean> {
  try {
    const permission = await MediaLibrary.requestPermissionsAsync(false, ["photo"]);
    return permission.granted;
  } catch {
    return false;
  }
}

/**
 * Resolves embedded GPS for picked assets via MediaLibrary, keyed by assetId.
 * Android redacts GPS from the picker's own EXIF, but `getAssetInfoAsync`
 * returns the original location once `ACCESS_MEDIA_LOCATION` is granted.
 * Best-effort: an asset outside the MediaStore or one with no fix simply omits
 * that id from the map.
 */
async function resolveAssetLocations(
  assets: ImagePicker.ImagePickerAsset[]
): Promise<Map<string, GeoPoint>> {
  const ids = assets
    .map((a) => a.assetId)
    .filter((id): id is string => !!id);
  const out = new Map<string, GeoPoint>();
  if (ids.length === 0) return out;
  await Promise.all(
    ids.map(async (id) => {
      try {
        const info = await MediaLibrary.getAssetInfoAsync(id);
        if (info.location) {
          out.set(id, {
            latitude: info.location.latitude,
            longitude: info.location.longitude,
          });
        }
      } catch {
        // Asset not in the MediaStore / transient read error — skip this id.
      }
    })
  );
  return out;
}

const toGeoPoint = (pos: Location.LocationObject): GeoPoint => ({
  latitude: pos.coords.latitude,
  longitude: pos.coords.longitude,
  ...(pos.coords.altitude != null ? { altitudeM: pos.coords.altitude } : {}),
});

/** Time + place for a set of shots, and a one-line note on whatever is missing. */
function resolveShots(shots: Shot[], gps: GpsState) {
  const times = shots
    .map((s) => parseExifTimestamp(s.exif) ?? (s.source === "camera" ? s.takenAt ?? null : null))
    .filter((t): t is number => t !== null);
  const time = medianTimestamp(times);
  const hasCamera = shots.some((s) => s.source === "camera");
  const freshFix =
    gps.fix && Date.now() - gps.fixAt < FIX_MAX_AGE_MS ? gps.fix : null;
  // Prefer a location resolved out-of-band (MediaLibrary / capture-time fix)
  // over raw EXIF, since Android only hands us library GPS through that path.
  const location =
    shots.find((s) => s.location)?.location ??
    firstExifLocation(shots.map((s) => s.exif)) ??
    (hasCamera ? freshFix : null);

  const library = shots.filter((s) => s.source === "library").length;
  const allLibrary = library === shots.length;
  const whose = allLibrary
    ? library === 1
      ? "This library photo has"
      : "These library photos have"
    : "These shots have";
  let missingNote = "";
  if (!time && !location) missingNote = `${whose} no time or location.`;
  else if (!location)
    missingNote = allLibrary
      ? `${whose} no location.`
      : "No GPS fix for these shots.";
  else if (!time) missingNote = `${whose} no capture time.`;
  return { time, location, missingNote };
}

export function CaptureScreen() {
  const { colors } = useAppTheme();
  const s = useMemo(() => createStyles(colors), [colors]);
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const isFocused = useIsFocused();
  const navigation =
    useNavigation<NavigationProp<{ DexTab: NavigatorScreenParams<DexStackParamList> }>>();
  const [permission, requestPermission] = useCameraPermissions();
  const [facing, setFacing] = useState<CameraType>("back");
  const [shots, setShots] = useState<Shot[]>([]);
  const [stage, setStage] = useState<Stage>("camera");
  const [confirm, setConfirm] = useState<PendingConfirm | null>(null);
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [saving, setSaving] = useState(false);
  const [catchSummary, setCatchSummary] = useState<CatchSummary | null>(null);
  const [gps, setGps] = useState<GpsState>({ status: "unknown", fix: null, fixAt: 0 });
  const cameraRef = useRef<CameraView | null>(null);
  // Bumped on every analysis start/cancel; a stale run's results are ignored.
  const runRef = useRef(0);

  // Pinch-to-zoom. `zoom` is expo-camera's normalized 0–1 (percentage of the
  // device's max zoom). We map the change in finger spread to a zoom delta;
  // zoomRef mirrors the state so the gesture's start handler — captured once by
  // useRef — always reads the current value rather than a stale closure.
  const [zoom, setZoom] = useState(0);
  const zoomRef = useRef(0);
  const pinchStart = useRef<{ distance: number; zoom: number } | null>(null);
  const pinch = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: (e) => e.nativeEvent.touches.length === 2,
      onMoveShouldSetPanResponder: (e) => e.nativeEvent.touches.length === 2,
      onPanResponderGrant: (e) => {
        const d = touchDistance(e);
        if (d != null) pinchStart.current = { distance: d, zoom: zoomRef.current };
      },
      onPanResponderMove: (e) => {
        const start = pinchStart.current;
        const d = touchDistance(e);
        if (!start || d == null) return;
        const next = clamp01(start.zoom + (d - start.distance) / PINCH_RANGE_PX);
        zoomRef.current = next;
        setZoom(next);
      },
      onPanResponderRelease: () => {
        pinchStart.current = null;
      },
      onPanResponderTerminate: () => {
        pinchStart.current = null;
      },
    })
  ).current;

  const resetZoom = () => {
    zoomRef.current = 0;
    setZoom(0);
  };

  /**
   * Refreshes the device GPS fix. Only prompts for permission when `request`
   * (the user tapped the GPS chip); otherwise just checks the current grant so
   * opening the camera never nags.
   */
  const refreshGps = useCallback(async (request: boolean) => {
    try {
      const perm = request
        ? await Location.requestForegroundPermissionsAsync()
        : await Location.getForegroundPermissionsAsync();
      if (perm.status !== "granted") {
        setGps((g) => ({ ...g, status: perm.status === "denied" ? "denied" : "unknown" }));
        return;
      }
      setGps((g) => ({ ...g, status: "granted" }));
      const last = await Location.getLastKnownPositionAsync({ maxAge: FIX_MAX_AGE_MS });
      if (last) setGps({ status: "granted", fix: toGeoPoint(last), fixAt: last.timestamp || Date.now() });
      const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      setGps({ status: "granted", fix: toGeoPoint(pos), fixAt: Date.now() });
    } catch {
      // Services off / transient error: keep whatever fix we had.
    }
  }, []);

  useEffect(() => {
    if (isFocused) void refreshGps(false);
  }, [isFocused, refreshGps]);

  const resetFlow = useCallback(() => {
    runRef.current++;
    setStage("camera");
    setConfirm(null);
    setAnalysis(null);
    setCatchSummary(null);
    setSaving(false);
    setShots([]);
  }, []);

  const backToCamera = useCallback(() => {
    runRef.current++;
    setStage("camera");
    setConfirm(null);
    setAnalysis(null);
  }, []);

  // Android back steps out of the flow rather than leaving the tab.
  useEffect(() => {
    if (!isFocused || stage === "camera") return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      if (stage === "catch") resetFlow();
      else if (!saving) backToCamera();
      return true;
    });
    return () => sub.remove();
  }, [isFocused, stage, saving, resetFlow, backToCamera]);

  const resolved = useMemo(() => resolveShots(shots, gps), [shots, gps]);

  if (!permission) {
    return <View style={s.container} />;
  }

  if (!permission.granted) {
    return (
      <View style={[s.container, s.permissionContainer]}>
        <Text style={s.permissionTitle}>Sky Sight needs the camera</Text>
        <Text style={s.permissionBody}>
          We use your camera to photograph and identify clouds. Photos stay on
          your device unless you choose to share them.
        </Text>
        <PixelButton label="Grant permission" onPress={requestPermission} />
      </View>
    );
  }

  const full = shots.length >= MAX_SHOTS;

  const addShots = (newShots: Shot[]) => {
    if (newShots.length === 0) return;
    const room = Math.max(0, MAX_SHOTS - shots.length);
    if (newShots.length > room) {
      Alert.alert(
        `Up to ${MAX_SHOTS} photos`,
        `Only the first ${room} of the selected photos were added.`
      );
    }
    setShots((prev) => [...prev, ...newShots].slice(0, MAX_SHOTS));
  };

  const removeShot = (uri: string) =>
    setShots((prev) => prev.filter((x) => x.uri !== uri));

  const handleCapture = async () => {
    if (full) return;
    const takenAt = Date.now();
    const photo = await cameraRef.current?.takePictureAsync({
      quality: 0.7,
      exif: true,
      // Expo's Android shutter click only checks the media-volume stream, so it
      // can still play while the phone is in silent or vibrate mode. Keep the
      // visual shutter animation as feedback and leave sound entirely to the
      // device's camera policy.
      shutterSound: false,
    });
    if (!photo?.uri) return;
    const freshFix =
      gps.fix && Date.now() - gps.fixAt < FIX_MAX_AGE_MS ? gps.fix : undefined;
    addShots([
      {
        uri: photo.uri,
        source: "camera",
        exif: photo.exif,
        takenAt,
        location: parseExifLocation(photo.exif) ?? freshFix,
      },
    ]);
    // Keep the fix warm for the next shot.
    if (gps.status === "granted" && (!gps.fix || Date.now() - gps.fixAt > 2 * 60_000)) {
      void refreshGps(false);
    }
  };

  const handlePickFromGallery = async () => {
    if (full) return;
    // This permission must be requested before opening the picker. On Android it
    // includes ACCESS_MEDIA_LOCATION, which keeps the selected asset's GPS
    // available through MediaLibrary even though the picker redacts EXIF GPS.
    const canReadPhotoMetadata = await requestPhotoMetadataAccess();
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images"],
      allowsMultipleSelection: true,
      selectionLimit: MAX_SHOTS - shots.length,
      quality: 0.7,
      exif: true,
      // Android's system photo picker strips GPS from the EXIF it returns and
      // gives no resolvable asset id. The legacy ACTION_GET_CONTENT path yields
      // a MediaStore-backed assetId, which we resolve to a location below.
      legacy: true,
    });
    if (result.canceled) return;
    const locationById = canReadPhotoMetadata
      ? await resolveAssetLocations(result.assets)
      : new Map<string, GeoPoint>();
    addShots(
      result.assets.map((a) => ({
        uri: a.uri,
        source: "library" as const,
        exif: a.exif,
        location:
          (a.assetId ? locationById.get(a.assetId) : undefined) ??
          parseExifLocation(a.exif) ??
          undefined,
      }))
    );
  };

  /** Weather lookup + classifier call, ignoring results from cancelled runs. */
  const runAnalysis = async (uris: string[], observedAt?: number, location?: GeoPoint) => {
    // Resolve the classifier first: on-device needs a one-time model download.
    let classifier: Classifier;
    try {
      classifier = await getClassifier();
    } catch (e) {
      if (e instanceof ModelsNotReadyError) {
        Alert.alert(
          "Download the cloud models",
          "Sky Sight identifies clouds on your phone. The models (about 135 MB) need a one-time download first — Wi-Fi recommended. You can also use your own OpenRouter key instead.",
          [
            { text: "Not now", style: "cancel" },
            {
              text: "Open Settings",
              onPress: () => navigation.navigate("DexTab", { screen: "Settings", initial: false }),
            },
          ]
        );
        return;
      }
      throw e;
    }
    const runId = ++runRef.current;
    const isCurrent = () => runRef.current === runId;
    setConfirm(null);
    setStage("analyzing");
    setAnalysis({ uris, observedAt, location, context: location ? undefined : null });

    let context: WeatherContext | null = null;
    if (location) {
      try {
        // null = no reliable data for this capture time; classify on the photo
        // alone rather than passing stale priors.
        context = await weather.getContext(
          location,
          observedAt ? new Date(observedAt) : undefined
        );
      } catch (e) {
        if (__DEV__) console.warn("[capture] weather lookup failed:", e);
      }
      if (!isCurrent()) return;
      setAnalysis((a) => (a ? { ...a, context } : a));
    }

    try {
      // Snapshot the dex (before this sighting is added) alongside the model
      // call so the result can flag taxa that are new to the collection. A
      // failed read just hides the "new" tags rather than blocking the ID.
      const [result, collectedKeys] = await Promise.all([
        classifier.classify({
          photoUris: uris,
          context: context ?? undefined,
        }),
        getCollectedKeys().catch(() => undefined),
      ]);
      if (!isCurrent()) return;
      setAnalysis({ uris, observedAt, location, context, result, collectedKeys });
    } catch (e) {
      if (!isCurrent()) return;
      setAnalysis({
        uris,
        observedAt,
        location,
        context,
        result: { error: e instanceof Error ? e.message : "Classifier failed" },
      });
    }
    setStage("results");
  };

  // Tray → analyze. Skip the sheet when both time and place are already known.
  const handleAnalyze = () => {
    if (shots.length === 0) return;
    const uris = shots.map((x) => x.uri);
    const { time, location, missingNote } = resolved;
    if (time !== null && location) {
      void runAnalysis(uris, time, location);
      return;
    }
    setConfirm({ uris, initialTime: time, initialLocation: location, missingNote });
    setStage("confirm");
  };

  const handleConfirm = ({ observedAt, location }: ConfirmedObservation) => {
    if (confirm) void runAnalysis(confirm.uris, observedAt, location);
  };

  const handleSkip = () => {
    if (!confirm) return;
    void runAnalysis(
      confirm.uris,
      confirm.initialTime ?? undefined,
      confirm.initialLocation ?? undefined
    );
  };

  // Save every checked cluster (same record as the old per-variant add), then
  // celebrate on the catch screen.
  const handleAdd = async (clusters: VariantCluster[]) => {
    const current = analysis;
    if (!current?.result || !("clusters" in current.result) || clusters.length === 0) return;
    const modelVersion = current.result.modelVersion;
    setSaving(true);
    const [before, collectedBefore] = await Promise.all([
      getStats().catch(() => null),
      getCollectedKeys().catch(() => current.collectedKeys),
    ]);
    const fresh = newTaxaInOrder(clusters, collectedBefore);
    const added: AddedCluster[] = [];
    for (let i = 0; i < clusters.length; i++) {
      const cluster = clusters[i];
      const top = cluster.guesses[0];
      if (!top) continue;
      try {
        const sighting = await addSighting({
          observation: top.observation,
          photoUris: current.uris,
          confidence: top.confidence,
          reasoning: top.reasoning,
          guesses: cluster.guesses,
          detections: cluster.detections,
          modelVersion,
          observedAt: current.observedAt,
          latitude: current.location?.latitude,
          longitude: current.location?.longitude,
        });
        added.push({ cluster, sightingId: sighting.id, newTaxa: fresh[i] });
      } catch (e) {
        if (__DEV__) console.warn("[capture] Failed to save sighting:", e);
      }
    }
    const after = await getStats().catch(() => null);
    setSaving(false);

    if (added.length === 0) {
      Alert.alert("Couldn't save", "None of the selected clouds could be added to your Dex. Please try again.");
      return;
    }
    if (added.length < clusters.length) {
      Alert.alert(
        "Some clouds weren't saved",
        `${clusters.length - added.length} of ${clusters.length} couldn't be added to your Dex.`
      );
    }
    const uniqueBefore = before?.uniqueTaxa ?? collectedBefore?.size ?? 0;
    const gained = added.reduce((n, a) => n + a.newTaxa.length, 0);
    setCatchSummary({
      added,
      photoUris: current.uris,
      uniqueBefore,
      uniqueAfter: after?.uniqueTaxa ?? uniqueBefore + gained,
      totalTaxa: allTaxa.length,
    });
    setStage("catch");
  };

  const viewObservation = (sightingId: string) => {
    resetFlow();
    navigation.navigate("DexTab", {
      screen: "SightingDetail",
      params: { sightingId },
      // Keep the gallery underneath so Back lands in the Dex.
      initial: false,
    });
  };

  // Tray layout: thumbnails flex to leave room for the analyze button.
  const slot = Math.max(40, Math.min(52, Math.floor((width - 32 - 150 - 8 - 6 * 3) / MAX_SHOTS)));
  const timeOk = shots.length === 0 ? true : resolved.time !== null;
  const gpsOk =
    shots.length === 0
      ? gps.status === "granted" && !!gps.fix
      : !!resolved.location;

  return (
    <View style={s.container}>
      <View style={s.preview} {...pinch.panHandlers}>
        {/* Fully unmount the camera while a panel is open. Merely setting
         * `active={false}` keeps the native camera surface in the tree, and on
         * Android it composites in its own layer that bleeds through above the
         * overlay's background — the camera "peeks through" at the top. */}
        {stage === "camera" ? (
          <CameraView
            ref={cameraRef}
            facing={facing}
            style={StyleSheet.absoluteFill}
            active={isFocused}
            zoom={zoom}
          />
        ) : null}
      </View>

      {stage === "camera" ? (
        <>
          <Reticle top={insets.top + 120} bottom={260} color={colors.paper} />

          <View style={[s.topBar, { paddingTop: insets.top + 10 }]}>
            <Text accessibilityRole="header" style={s.topTitle}>
              CAMERA
            </Text>
            <StatusChip label="TIME" ok={timeOk} colors={colors} />
            <StatusChip
              label="GPS"
              ok={gpsOk}
              colors={colors}
              onPress={
                !gpsOk && gps.status !== "granted" ? () => void refreshGps(true) : undefined
              }
              accessibilityLabel={
                gpsOk
                  ? "Location available"
                  : gps.status === "granted"
                    ? "No location fix yet"
                    : "Location off. Tap to allow location access"
              }
            />
          </View>
          <View style={[s.hint, { top: insets.top + 66 }]} pointerEvents="none">
            <Text style={s.hintText}>Same sky, different angles · up to {MAX_SHOTS} shots</Text>
          </View>

          {zoom > 0.005 ? (
            <View style={[s.zoomPill, { top: insets.top + 100 }]} pointerEvents="none">
              <Text style={s.zoomPillText}>{Math.round(zoom * 100)}%</Text>
            </View>
          ) : null}

          <View style={s.bottomPanel}>
            <View style={s.trayRow}>
              {shots.map((shot, i) => (
                <View
                  key={shot.uri}
                  style={[s.thumb, { width: slot, height: slot, borderColor: colors.paper }]}
                >
                  <Image source={shot.uri} style={{ flex: 1 }} contentFit="cover" />
                  <Pressable
                    style={s.thumbRemove}
                    onPress={() => removeShot(shot.uri)}
                    hitSlop={11}
                    accessibilityRole="button"
                    accessibilityLabel={`Remove photo ${i + 1}`}
                  >
                    <PixelIcon name="close" size={12} color={colors.ink} />
                  </Pressable>
                </View>
              ))}
              {Array.from({ length: MAX_SHOTS - shots.length }, (_, i) => (
                <View
                  key={`empty-${i}`}
                  style={[s.emptySlot, { width: slot, height: slot }]}
                  accessibilityElementsHidden
                  importantForAccessibility="no-hide-descendants"
                />
              ))}
              <View style={{ flex: 1 }} />
              <PixelButton
                label={shots.length > 0 ? `Analyze ${shots.length} ›` : "Analyze ›"}
                onPress={handleAnalyze}
                disabled={shots.length === 0}
              />
            </View>
            <View style={s.controls}>
              <Pressable
                style={({ pressed }) => [s.sideButton, (pressed || full) && s.dim]}
                onPress={handlePickFromGallery}
                disabled={full}
                accessibilityRole="button"
                accessibilityLabel="Choose from library"
                accessibilityState={{ disabled: full }}
              >
                <PixelIcon name="images" size={24} color={colors.paper} />
              </Pressable>
              <Pressable
                style={({ pressed }) => [s.shutter, (pressed || full) && s.dim]}
                onPress={handleCapture}
                disabled={full}
                accessibilityRole="button"
                accessibilityLabel={full ? `Take photo, limit of ${MAX_SHOTS} reached` : "Take photo"}
                accessibilityState={{ disabled: full }}
              >
                <View style={s.shutterInner} />
              </Pressable>
              <Pressable
                style={({ pressed }) => [s.sideButton, pressed && s.dim]}
                onPress={() => {
                  resetZoom();
                  setFacing((f) => (f === "back" ? "front" : "back"));
                }}
                accessibilityRole="button"
                accessibilityLabel="Flip camera"
              >
                <RetroSvgIcon name="camera-switch" size={24} color={colors.paper} />
              </Pressable>
            </View>
          </View>
        </>
      ) : null}

      {stage === "confirm" && confirm ? (
        <ConfirmObservationPanel
          photoUris={confirm.uris}
          initialTime={confirm.initialTime}
          initialLocation={confirm.initialLocation}
          missingNote={confirm.missingNote}
          onConfirm={handleConfirm}
          onSkip={handleSkip}
          onBack={backToCamera}
        />
      ) : null}

      {stage === "analyzing" && analysis ? (
        <AnalyzingPanel
          photoUris={analysis.uris}
          weatherRequested={!!analysis.location}
          context={analysis.context}
          onCancel={backToCamera}
        />
      ) : null}

      {stage === "results" && analysis?.result ? (
        <ResultPanel
          photoUris={analysis.uris}
          result={analysis.result}
          context={analysis.context}
          collectedKeys={analysis.collectedKeys}
          saving={saving}
          onAdd={handleAdd}
          onBack={backToCamera}
          onDiscard={resetFlow}
          onRetry={() =>
            void runAnalysis(analysis.uris, analysis.observedAt, analysis.location)
          }
        />
      ) : null}

      {stage === "catch" && catchSummary ? (
        <CatchPanel
          summary={catchSummary}
          onViewObservation={viewObservation}
          onCaptureAnother={resetFlow}
        />
      ) : null}
    </View>
  );
}

function StatusChip({
  label,
  ok,
  colors,
  onPress,
  accessibilityLabel,
}: {
  label: string;
  ok: boolean;
  colors: RetroPalette;
  onPress?: () => void;
  accessibilityLabel?: string;
}) {
  const color = ok ? colors.green : colors.muted;
  const chip = (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 4,
        paddingHorizontal: 8,
        paddingVertical: 4,
        borderWidth: 2,
        borderColor: ok ? colors.green : colors.panelLight,
      }}
    >
      {ok ? <PixelIcon name="check" size={12} color={color} /> : null}
      <Text style={{ fontFamily: headingFont.fontFamily, fontSize: 10, color }}>
        {ok ? label : `! ${label}`}
      </Text>
    </View>
  );
  const a11y = accessibilityLabel ?? `${label} ${ok ? "available" : "missing"}`;
  return onPress ? (
    <Pressable
      onPress={onPress}
      hitSlop={10}
      accessibilityRole="button"
      accessibilityLabel={a11y}
    >
      {chip}
    </Pressable>
  ) : (
    <View accessible accessibilityLabel={a11y}>
      {chip}
    </View>
  );
}

/** Pixel corner brackets framing the viewfinder. */
function Reticle({ top, bottom, color }: { top: number; bottom: number; color: string }) {
  const arm = 28;
  const w = 4;
  const corner = (pos: object, edges: object) => (
    <View style={[{ position: "absolute", width: arm, height: arm, borderColor: color }, pos, edges]} />
  );
  return (
    <View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{ position: "absolute", left: 40, right: 40, top, bottom }}
    >
      {corner({ left: 0, top: 0 }, { borderLeftWidth: w, borderTopWidth: w })}
      {corner({ right: 0, top: 0 }, { borderRightWidth: w, borderTopWidth: w })}
      {corner({ left: 0, bottom: 0 }, { borderLeftWidth: w, borderBottomWidth: w })}
      {corner({ right: 0, bottom: 0 }, { borderRightWidth: w, borderBottomWidth: w })}
    </View>
  );
}

const createStyles = (c: RetroPalette) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: c.ink },
    preview: { ...StyleSheet.absoluteFill },
    topBar: {
      position: "absolute",
      top: 0,
      left: 0,
      right: 0,
      paddingHorizontal: 16,
      paddingBottom: 10,
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      backgroundColor: withAlpha(c.ink, 0.82),
    },
    topTitle: {
      flex: 1,
      fontFamily: headingFont.fontFamily,
      fontSize: 18,
      letterSpacing: 2,
      color: c.paper,
    },
    hint: { position: "absolute", left: 0, right: 0, alignItems: "center" },
    hintText: {
      paddingHorizontal: 10,
      paddingVertical: 4,
      backgroundColor: withAlpha(c.ink, 0.82),
      fontSize: 12,
      color: c.white,
    },
    zoomPill: {
      position: "absolute",
      alignSelf: "center",
      paddingHorizontal: 12,
      paddingVertical: 5,
      borderWidth: 3,
      borderColor: c.ink,
      backgroundColor: withAlpha(c.background, 0.9),
    },
    zoomPillText: { fontFamily: headingFont.fontFamily, color: c.paper, fontSize: 11 },
    bottomPanel: {
      position: "absolute",
      left: 0,
      right: 0,
      bottom: 0,
      paddingTop: 14,
      paddingHorizontal: 16,
      paddingBottom: 14,
      gap: 14,
      backgroundColor: withAlpha(c.ink, 0.88),
      borderTopWidth: 3,
      borderColor: c.ink,
    },
    trayRow: { flexDirection: "row", alignItems: "center", gap: 6 },
    thumb: { borderWidth: 3, backgroundColor: c.panel },
    thumbRemove: {
      position: "absolute",
      right: -10,
      top: -10,
      width: 22,
      height: 22,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: c.red,
      borderWidth: 2,
      borderColor: c.ink,
    },
    emptySlot: { borderWidth: 2, borderStyle: "dashed", borderColor: c.panelLight },
    controls: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 20,
    },
    sideButton: {
      width: 52,
      height: 52,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: c.panel,
      borderWidth: 3,
      borderColor: c.ink,
    },
    shutter: {
      width: 76,
      height: 76,
      padding: 6,
      backgroundColor: c.ink,
      borderWidth: 4,
      borderColor: c.paper,
    },
    shutterInner: { flex: 1, backgroundColor: c.paper },
    dim: { opacity: 0.5 },
    permissionContainer: {
      backgroundColor: c.background,
      paddingHorizontal: 32,
      alignItems: "center",
      justifyContent: "center",
    },
    permissionTitle: {
      fontFamily: headingFont.fontFamily,
      color: c.paper,
      fontSize: 19,
      marginBottom: 12,
      textAlign: "center",
    },
    permissionBody: {
      color: c.muted,
      fontSize: 14,
      lineHeight: 20,
      textAlign: "center",
      marginBottom: 24,
    },
  });
