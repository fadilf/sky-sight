import { useIsFocused } from "@react-navigation/native";
import { CameraView, useCameraPermissions, type CameraType } from "expo-camera";
import * as ImagePicker from "expo-image-picker";
// SDK 57 moves the function-based API used below behind the legacy bridge.
import * as MediaLibrary from "expo-media-library/legacy";
import { useRef, useState } from "react";
import {
  Image,
  PanResponder,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  type GestureResponderEvent,
} from "react-native";
import { Text } from "../components/RetroText";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { classifier } from "../classification";
import type {
  GeoPoint,
  SceneAnalysis,
  VariantCluster,
  WeatherContext,
} from "../classification/types";
import {
  ConfirmObservationPanel,
  type ConfirmedObservation,
} from "../components/ConfirmObservationPanel";
import { ResultPanel } from "../components/ResultPanel";
import { PixelIcon } from "../components/PixelIcon";
import { RetroSvgIcon } from "../components/RetroSvgIcon";
import { addSighting, getCollectedKeys } from "../storage/collection";
import { weather } from "../weather";
import { headingFont, pixelButton, pixelFont, pixelPanel, RETRO } from "../theme/retro";
import { usePaletteStyleRefresh } from "../theme/ThemeProvider";
import {
  firstExifLocation,
  medianTimestamp,
  parseExifLocation,
  parseExifTimestamp,
  type Exif,
} from "../utils/exif";

type PendingResult = SceneAnalysis | "pending" | { error: string };

/** A captured/picked photo plus whatever EXIF the source attached. */
interface Shot {
  uri: string;
  exif?: Exif;
  /** GPS resolved out-of-band (e.g. via MediaLibrary) when EXIF lacks it. */
  location?: GeoPoint;
}

interface PendingConfirm {
  uris: string[];
  initialTime: number | null;
  initialLocation: GeoPoint | null;
}

interface ActiveCapture {
  uris: string[];
  observedAt?: number;
  location?: GeoPoint;
  context?: WeatherContext | null;
  result: PendingResult;
  /** Dex taxon keys collected before this capture, for flagging new finds. */
  collectedKeys?: Set<string>;
}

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

export function CaptureScreen() {
  usePaletteStyleRefresh(() => { styles = createStyles(); });
  const insets = useSafeAreaInsets();
  const isFocused = useIsFocused();
  const [permission, requestPermission] = useCameraPermissions();
  const [facing, setFacing] = useState<CameraType>("back");
  const [shots, setShots] = useState<Shot[]>([]);
  const [confirm, setConfirm] = useState<PendingConfirm | null>(null);
  const [capture, setCapture] = useState<ActiveCapture | null>(null);
  // Cluster letters already saved from the current result, so several variants
  // can be added from one scene and each card reflects its done state.
  const [added, setAdded] = useState<Set<string>>(new Set());
  const cameraRef = useRef<CameraView | null>(null);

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
        // PINCH_RANGE_PX = finger-spread change (px) for the full 0→1 sweep.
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

  if (!permission) {
    return <View style={styles.container} />;
  }

  if (!permission.granted) {
    return (
      <View style={[styles.container, styles.permissionContainer]}>
        <Text style={styles.permissionTitle}>Sky Sight needs the camera</Text>
        <Text style={styles.permissionBody}>
          We use your camera to photograph and identify clouds. Photos stay on
          your device unless you choose to share them.
        </Text>
        <Pressable style={styles.primaryButton} onPress={requestPermission}>
          <Text style={styles.primaryButtonText}>Grant permission</Text>
        </Pressable>
      </View>
    );
  }

  const addShots = (newShots: Shot[]) => {
    if (newShots.length > 0) setShots((prev) => [...prev, ...newShots]);
  };

  const removeShot = (uri: string) =>
    setShots((prev) => prev.filter((s) => s.uri !== uri));

  const handleCapture = async () => {
    const photo = await cameraRef.current?.takePictureAsync({
      quality: 0.7,
      exif: true,
      // Expo's Android shutter click only checks the media-volume stream, so it
      // can still play while the phone is in silent or vibrate mode. Keep the
      // visual shutter animation as feedback and leave sound entirely to the
      // device's camera policy.
      shutterSound: false,
    });
    if (photo?.uri) addShots([{ uri: photo.uri, exif: photo.exif }]);
  };

  const handlePickFromGallery = async () => {
    // This permission must be requested before opening the picker. On Android it
    // includes ACCESS_MEDIA_LOCATION, which keeps the selected asset's GPS
    // available through MediaLibrary even though the picker redacts EXIF GPS.
    const canReadPhotoMetadata = await requestPhotoMetadataAccess();
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images"],
      allowsMultipleSelection: true,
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
        exif: a.exif,
        location:
          (a.assetId ? locationById.get(a.assetId) : undefined) ??
          parseExifLocation(a.exif) ??
          undefined,
      }))
    );
  };

  // Step 1: move from the photo tray to the confirm screen, seeding time and
  // location from EXIF when the photos carry it.
  const handleReview = () => {
    if (shots.length === 0) return;
    const times = shots
      .map((s) => parseExifTimestamp(s.exif))
      .filter((t): t is number => t !== null);
    // Prefer a location resolved out-of-band (MediaLibrary) over raw EXIF, since
    // Android only hands us GPS through that path.
    const resolvedLocation =
      shots.find((s) => s.location)?.location ??
      firstExifLocation(shots.map((s) => s.exif));
    setConfirm({
      uris: shots.map((s) => s.uri),
      initialTime: medianTimestamp(times),
      initialLocation: resolvedLocation,
    });
  };

  // Step 2: run the classifier with the confirmed (optional) time + location.
  const handleConfirm = async ({ observedAt, location }: ConfirmedObservation) => {
    const pending = confirm;
    if (!pending) return;
    const uris = pending.uris;
    setConfirm(null);
    setAdded(new Set());
    setCapture({ uris, observedAt, location, result: "pending" });
    let context: WeatherContext | undefined;
    try {
      // Fetch weather priors when we have a location; failure to do so must not
      // block classification — the photo alone is still a valid input.
      if (location) {
        try {
          // null = no reliable data for this capture time; classify on the photo
          // alone rather than passing stale priors. classify wants undefined, not
          // null, for "no context", so coalesce.
          context =
            (await weather.getContext(
              location,
              observedAt ? new Date(observedAt) : undefined
            )) ?? undefined;
        } catch (e) {
          if (__DEV__) console.warn("[capture] weather lookup failed:", e);
        }
      }
      // Snapshot the dex (before this sighting is added) alongside the model
      // call so the result can flag taxa that are new to the collection. A
      // failed read just hides the "new" badge rather than blocking the ID.
      const [result, collectedKeys] = await Promise.all([
        classifier.classify({
          photoUris: uris,
          capturedAt: observedAt ? new Date(observedAt) : undefined,
          location,
          context,
        }),
        getCollectedKeys().catch(() => undefined),
      ]);
      setCapture({
        uris,
        observedAt,
        location,
        context: context ?? null,
        result,
        collectedKeys,
      });
    } catch (e) {
      setCapture({
        uris,
        observedAt,
        location,
        context: context ?? null,
        result: { error: e instanceof Error ? e.message : "Classifier failed" },
      });
    }
  };

  // Add one detected variant to the dex. The panel stays open so several
  // variants from the same scene can be collected; `added` tracks which.
  const handleAddVariant = async (cluster: VariantCluster) => {
    const current = capture;
    const top = cluster.guesses[0];
    if (!top) return;
    const modelVersion =
      current && typeof current.result === "object" && "modelVersion" in current.result
        ? current.result.modelVersion
        : undefined;
    try {
      await addSighting({
        observation: top.observation,
        photoUris: current?.uris,
        confidence: top.confidence,
        reasoning: top.reasoning,
        guesses: cluster.guesses,
        detections: cluster.detections,
        modelVersion,
        observedAt: current?.observedAt,
        latitude: current?.location?.latitude,
        longitude: current?.location?.longitude,
      });
      setAdded((prev) => new Set(prev).add(cluster.letter));
    } catch (e) {
      if (__DEV__) console.warn("[capture] Failed to save sighting:", e);
    }
  };

  // Close the result panel and reset the capture tray for the next scene.
  const dismissCapture = () => {
    setCapture(null);
    setAdded(new Set());
    setShots([]);
  };

  return (
    <View style={styles.container}>
      <View style={styles.preview} {...pinch.panHandlers}>
        {/* Fully unmount the camera while a panel is open. Merely setting
         * `active={false}` keeps the native camera surface in the tree, and on
         * Android it composites in its own layer that bleeds through above the
         * overlay's background — the camera "peeks through" at the top. */}
        {!capture && !confirm ? (
          <CameraView
            ref={cameraRef}
            facing={facing}
            style={StyleSheet.absoluteFill}
            active={isFocused}
            zoom={zoom}
          />
        ) : null}
      </View>

      {zoom > 0.005 ? (
        <View style={[styles.zoomPill, { top: insets.top + 48 }]} pointerEvents="none">
          <Text style={styles.zoomPillText}>{Math.round(zoom * 100)}%</Text>
        </View>
      ) : null}

      <View style={[styles.topBar, { paddingTop: insets.top + 8 }]}>
        <Text style={styles.topTitle}>Camera</Text>
        {shots.length > 0 ? (
          <Text style={styles.topCount}>
            {shots.length} photo{shots.length === 1 ? "" : "s"}
          </Text>
        ) : null}
      </View>

      {shots.length > 0 ? (
        <View style={styles.tray}>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.trayContent}
          >
            {shots.map((shot) => (
              <View key={shot.uri} style={styles.thumbWrap}>
                <Image source={{ uri: shot.uri }} style={styles.thumb} />
                <Pressable
                  style={styles.thumbRemove}
                  onPress={() => removeShot(shot.uri)}
                  hitSlop={8}
                >
                  <PixelIcon name="close" size={12} color="#fff" />
                </Pressable>
              </View>
            ))}
          </ScrollView>
          <Pressable
            style={({ pressed }) => [
              styles.analyzeButton,
              pressed && styles.pressed,
            ]}
            onPress={handleReview}
          >
            <Text style={styles.analyzeButtonText}>
              Analyze {shots.length} photo{shots.length === 1 ? "" : "s"}
            </Text>
          </Pressable>
        </View>
      ) : (
        <View style={styles.hint} pointerEvents="none">
          <Text style={styles.hintText}>
            Capture one or more shots of the same sky, then analyze them
            together.
          </Text>
        </View>
      )}

      <View
        style={[styles.bottomBar, { paddingBottom: insets.bottom + 16 }]}
        pointerEvents="box-none"
      >
        <Pressable
          style={styles.sideButton}
          onPress={handlePickFromGallery}
          accessibilityLabel="Pick from gallery"
        >
          <PixelIcon name="images" size={24} color="#e6edf7" />
        </Pressable>
        <Pressable
          style={({ pressed }) => [
            styles.shutter,
            pressed && styles.shutterPressed,
          ]}
          onPress={handleCapture}
          accessibilityLabel="Capture photo"
        >
          <View style={styles.shutterInner} />
        </Pressable>
        <Pressable
          style={styles.sideButton}
          onPress={() => {
            resetZoom();
            setFacing((f) => (f === "back" ? "front" : "back"));
          }}
          accessibilityLabel="Flip camera"
        >
          <RetroSvgIcon name="camera-switch" size={24} color="#e6edf7" />
        </Pressable>
      </View>

      {confirm ? (
        <ConfirmObservationPanel
          photoUris={confirm.uris}
          initialTime={confirm.initialTime}
          initialLocation={confirm.initialLocation}
          onConfirm={handleConfirm}
          onBack={() => setConfirm(null)}
        />
      ) : null}

      {capture ? (
        <ResultPanel
          photoUris={capture.uris}
          result={capture.result}
          context={capture.context}
          collectedKeys={capture.collectedKeys}
          addedLetters={added}
          onAddVariant={handleAddVariant}
          onDiscard={dismissCapture}
        />
      ) : null}
    </View>
  );
}

const createStyles = () => StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#000",
  },
  preview: {
    ...StyleSheet.absoluteFill,
  },
  topBar: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    paddingHorizontal: 20,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  topTitle: {
    ...headingFont,
    color: RETRO.paper,
    fontSize: 16,
    fontWeight: "900",
    letterSpacing: 1,
    textShadowColor: "rgba(0,0,0,0.6)",
    textShadowRadius: 4,
  },
  topCount: {
    ...pixelFont,
    color: RETRO.yellow,
    fontSize: 12,
    fontWeight: "900",
    textShadowColor: "rgba(0,0,0,0.6)",
    textShadowRadius: 4,
  },
  zoomPill: {
    ...pixelPanel,
    position: "absolute",
    alignSelf: "center",
    backgroundColor: "rgba(24, 36, 66, 0.9)",
    paddingHorizontal: 12,
    paddingVertical: 5,
  },
  zoomPillText: {
    ...pixelFont,
    color: RETRO.paper,
    fontSize: 11,
    fontWeight: "900",
  },
  tray: {
    position: "absolute",
    bottom: 130,
    left: 0,
    right: 0,
    paddingHorizontal: 16,
    gap: 10,
  },
  trayContent: {
    gap: 8,
    paddingVertical: 4,
  },
  thumbWrap: {
    width: 64,
    height: 64,
  },
  thumb: {
    width: 64,
    height: 64,
    borderRadius: 2,
    borderWidth: 3,
    borderColor: RETRO.ink,
    backgroundColor: RETRO.panel,
  },
  thumbRemove: {
    position: "absolute",
    top: -6,
    right: -6,
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: "rgba(11,18,32,0.9)",
    alignItems: "center",
    justifyContent: "center",
  },
  analyzeButton: {
    ...pixelButton,
    backgroundColor: RETRO.yellow,
    paddingVertical: 13,
    alignItems: "center",
  },
  analyzeButtonText: {
    ...pixelFont,
    color: RETRO.ink,
    fontWeight: "900",
    fontSize: 13,
    textTransform: "uppercase",
  },
  hint: {
    position: "absolute",
    bottom: 140,
    left: 24,
    right: 24,
    alignItems: "center",
  },
  hintText: {
    color: "rgba(255,255,255,0.85)",
    fontSize: 13,
    textAlign: "center",
    textShadowColor: "rgba(0,0,0,0.6)",
    textShadowRadius: 4,
  },
  bottomBar: {
    position: "absolute",
    bottom: 0,
    left: 0,
    right: 0,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-around",
    paddingHorizontal: 24,
    paddingTop: 12,
  },
  sideButton: {
    ...pixelButton,
    width: 52,
    height: 52,
    borderRadius: 2,
    backgroundColor: "rgba(24, 36, 66, 0.88)",
    alignItems: "center",
    justifyContent: "center",
  },
  shutter: {
    width: 78,
    height: 78,
    borderRadius: 4,
    backgroundColor: RETRO.red,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 4,
    borderColor: RETRO.ink,
  },
  shutterPressed: {
    backgroundColor: "rgba(255,255,255,0.5)",
  },
  shutterInner: {
    width: 56,
    height: 56,
    borderRadius: 2,
    backgroundColor: RETRO.paper,
  },
  pressed: {
    opacity: 0.7,
  },
  permissionContainer: {
    backgroundColor: RETRO.background,
    paddingHorizontal: 32,
    alignItems: "center",
    justifyContent: "center",
  },
  permissionTitle: {
    ...headingFont,
    color: RETRO.paper,
    fontSize: 19,
    fontWeight: "900",
    marginBottom: 12,
    textAlign: "center",
  },
  permissionBody: {
    ...pixelFont,
    color: RETRO.muted,
    fontSize: 14,
    lineHeight: 20,
    textAlign: "center",
    marginBottom: 24,
  },
  primaryButton: {
    ...pixelButton,
    backgroundColor: RETRO.yellow,
    paddingVertical: 12,
    paddingHorizontal: 24,
  },
  primaryButtonText: {
    ...pixelFont,
    color: RETRO.ink,
    fontWeight: "900",
    fontSize: 12,
  },
});

let styles = createStyles();
