import { Ionicons } from "@expo/vector-icons";
import { StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

export function MapScreen() {
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      <View style={styles.center}>
        <Ionicons name="map-outline" size={64} color="#3a4a66" />
        <Text style={styles.title}>Map &amp; Radar</Text>
        <Text style={styles.body}>
          Coming soon — live radar for your location, plus suggestions for which
          clouds you might be able to spot right now.
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#0b1220",
  },
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 40,
    gap: 12,
  },
  title: {
    color: "#e6edf7",
    fontSize: 22,
    fontWeight: "700",
    marginTop: 8,
  },
  body: {
    color: "#8a9bb8",
    fontSize: 14,
    lineHeight: 20,
    textAlign: "center",
  },
});
