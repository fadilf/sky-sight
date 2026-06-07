import { Ionicons } from "@expo/vector-icons";
import { createBottomTabNavigator } from "@react-navigation/bottom-tabs";
import { DarkTheme, NavigationContainer } from "@react-navigation/native";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import { StatusBar } from "expo-status-bar";
import { useEffect } from "react";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaProvider } from "react-native-safe-area-context";
import type { DexStackParamList, RootTabParamList } from "./src/navigation/types";
import { CaptureScreen } from "./src/screens/CaptureScreen";
import { DexGalleryScreen } from "./src/screens/DexGalleryScreen";
import { GenusGuideScreen } from "./src/screens/GenusGuideScreen";
import { MapScreen } from "./src/screens/MapScreen";
import { SightingDetailScreen } from "./src/screens/SightingDetailScreen";
import { initCollection } from "./src/storage/collection";

const Tab = createBottomTabNavigator<RootTabParamList>();
const DexStack = createNativeStackNavigator<DexStackParamList>();

const theme = {
  ...DarkTheme,
  colors: {
    ...DarkTheme.colors,
    background: "#0b1220",
    card: "#0b1220",
    border: "#1d2940",
    primary: "#5a86d4",
    text: "#e6edf7",
  },
};

const TAB_ICONS: Record<
  keyof RootTabParamList,
  keyof typeof Ionicons.glyphMap
> = {
  DexTab: "albums",
  MapTab: "map",
  CameraTab: "camera",
};

function DexStackNavigator() {
  return (
    <DexStack.Navigator
      screenOptions={{
        headerStyle: { backgroundColor: "#0b1220" },
        headerTintColor: "#e6edf7",
        headerShadowVisible: false,
      }}
    >
      <DexStack.Screen
        name="DexGallery"
        component={DexGalleryScreen}
        options={{ headerShown: false }}
      />
      <DexStack.Screen
        name="GenusGuide"
        component={GenusGuideScreen}
        options={{ title: "Cloud Genera" }}
      />
      <DexStack.Screen
        name="SightingDetail"
        component={SightingDetailScreen}
        options={{ title: "Observation" }}
      />
    </DexStack.Navigator>
  );
}

export default function App() {
  useEffect(() => {
    initCollection().catch((e) => {
      if (__DEV__) console.warn("[app] Failed to init collection:", e);
    });
  }, []);

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <StatusBar style="light" />
        <NavigationContainer theme={theme}>
        <Tab.Navigator
          screenOptions={({ route }) => ({
            headerShown: false,
            tabBarActiveTintColor: "#5a86d4",
            tabBarInactiveTintColor: "#8a9bb8",
            tabBarStyle: {
              backgroundColor: "#0b1220",
              borderTopColor: "#1d2940",
            },
            tabBarIcon: ({ color, size }) => (
              <Ionicons
                name={TAB_ICONS[route.name]}
                size={size}
                color={color}
              />
            ),
          })}
        >
          <Tab.Screen
            name="DexTab"
            component={DexStackNavigator}
            options={{ title: "Dex" }}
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
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
