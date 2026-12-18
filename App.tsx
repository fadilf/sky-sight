import { createBottomTabNavigator } from "@react-navigation/bottom-tabs";
import { DarkTheme, NavigationContainer } from "@react-navigation/native";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import { StatusBar } from "expo-status-bar";
import { useFonts } from "expo-font";
import { useEffect, useMemo } from "react";
import { View } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaProvider, useSafeAreaInsets } from "react-native-safe-area-context";
import type {
  DexStackParamList,
  IndexStackParamList,
  RootTabParamList,
} from "./src/navigation/types";
import { PixelIcon, type PixelIconName } from "./src/components/PixelIcon";
import { RetroSvgIcon } from "./src/components/RetroSvgIcon";
import { SkySightLogo } from "./src/components/SkySightLogo";
import { typeStyle } from "./src/components/RetroText";
import { ToastProvider } from "./src/components/ui";
import { CloudDexOverviewScreen } from "./src/screens/CloudDexOverviewScreen";
import { CaptureScreen } from "./src/screens/CaptureScreen";
import { DexGalleryScreen } from "./src/screens/DexGalleryScreen";
import { GenusGuideScreen } from "./src/screens/GenusGuideScreen";
import { MapScreen } from "./src/screens/MapScreen";
import { SightingDetailScreen } from "./src/screens/SightingDetailScreen";
import { initCollection } from "./src/storage/collection";
import { FONT_FAMILIES } from "./src/theme/retro";
import { ThemeProvider, useAppTheme } from "./src/theme/ThemeProvider";

const Tab = createBottomTabNavigator<RootTabParamList>();
const DexStack = createNativeStackNavigator<DexStackParamList>();
const IndexStack = createNativeStackNavigator<IndexStackParamList>();

const TAB_ICONS: Record<
  keyof RootTabParamList,
  PixelIconName | null
> = {
  DexTab: "album",
  GenusTab: "book-open",
  MapTab: null,
  CameraTab: "camera",
};

function DexStackNavigator() {
  const { colors } = useAppTheme();
  return (
    <DexStack.Navigator
      screenOptions={{
        headerStyle: { backgroundColor: colors.background },
        headerTintColor: colors.paper,
        headerShadowVisible: true,
        headerTitleStyle: typeStyle(16, { heading: true }),
      }}
    >
      <DexStack.Screen
        name="DexGallery"
        component={DexGalleryScreen}
        options={{ headerShown: false }}
      />
      <DexStack.Screen
        name="SightingDetail"
        component={SightingDetailScreen}
        // The screen draws its own ScreenHeader (back + ⋯ menu).
        options={{ title: "Observation", headerShown: false }}
      />
    </DexStack.Navigator>
  );
}

function IndexStackNavigator() {
  return (
    <IndexStack.Navigator screenOptions={{ headerShown: false }}>
      <IndexStack.Screen name="IndexHome" component={GenusGuideScreen} />
      <IndexStack.Screen name="CloudDexOverview" component={CloudDexOverviewScreen} />
    </IndexStack.Navigator>
  );
}

export default function App() {
  const [fontsLoaded, fontError] = useFonts({
    ...PixelIcon.font,
    [FONT_FAMILIES.body]: require("./assets/fonts/SkyLog-Regular.ttf"),
    [FONT_FAMILIES.bodyBold]: require("./assets/fonts/SkyLog-Bold.ttf"),
    [FONT_FAMILIES.bodyItalic]: require("./assets/fonts/SkyLog-Italic.ttf"),
    [FONT_FAMILIES.bodyBoldItalic]: require("./assets/fonts/SkyLog-BoldItalic.ttf"),
    [FONT_FAMILIES.heading]: require("./assets/fonts/SkyAnvil-Regular.ttf"),
  });

  useEffect(() => {
    initCollection().catch((e) => {
      if (__DEV__) console.warn("[app] Failed to init collection:", e);
    });
  }, []);

  if (!fontsLoaded && !fontError) return null;

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <ThemeProvider>
          <ToastProvider>
            <AppNavigation />
          </ToastProvider>
        </ThemeProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

function AppNavigation() {
  const { colors } = useAppTheme();
  const insets = useSafeAreaInsets();
  const theme = useMemo(() => ({
    ...DarkTheme,
    colors: {
      ...DarkTheme.colors,
      background: colors.background,
      card: colors.background,
      border: colors.ink,
      primary: colors.yellow,
      text: colors.paper,
    },
  }), [colors]);

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <StatusBar style="light" />
      <NavigationContainer theme={theme}>
        <Tab.Navigator
          screenOptions={({ route }) => ({
            headerShown: false,
            tabBarActiveTintColor: colors.yellow,
            tabBarInactiveTintColor: colors.muted,
            tabBarLabelStyle: {
              ...typeStyle(10, { bold: true }),
              textTransform: "uppercase",
              letterSpacing: 1,
            },
            tabBarStyle: {
              backgroundColor: colors.background,
              borderTopColor: colors.ink,
              borderTopWidth: 4,
              height: 68,
              paddingTop: 6,
            },
            tabBarIcon: ({ color, size }) => {
              if (route.name === "DexTab") {
                return <SkySightLogo size={size} color={color} />;
              }
              const icon = TAB_ICONS[route.name];
              return icon ? (
                <PixelIcon name={icon} size={size} color={color} />
              ) : (
                <RetroSvgIcon name="map" size={size} color={color} />
              );
            },
          })}
        >
          <Tab.Screen
            name="DexTab"
            component={DexStackNavigator}
            options={{ title: "Log" }}
          />
          <Tab.Screen
            name="GenusTab"
            component={IndexStackNavigator}
            options={{ title: "Index" }}
          />
          <Tab.Screen
            name="MapTab"
            component={MapScreen}
            options={{ title: "Map" }}
          />
          <Tab.Screen
            name="CameraTab"
            component={CaptureScreen}
            options={{ title: "Camera" }}
          />
        </Tab.Navigator>
      </NavigationContainer>
      {/* Android draws edge-to-edge. Keep this above native camera/map surfaces
       * so switching tabs cannot leave a stale black status-bar backdrop. */}
      <View
        pointerEvents="none"
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          right: 0,
          height: insets.top,
          backgroundColor: colors.background,
        }}
      />
    </View>
  );
}
