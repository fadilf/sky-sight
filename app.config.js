/**
 * Native Maps reads its Android key from the generated manifest, not from the
 * JavaScript bundle. Keep the secret in .env and feed it to the config plugin
 * while Expo creates a development or production build.
 */
module.exports = ({ config }) => ({
  ...config,
  plugins: [
    ...config.plugins,
    [
      "react-native-maps",
      {
        androidGoogleMapsApiKey: process.env.EXPO_PUBLIC_GOOGLE_MAPS_API_KEY,
      },
    ],
  ],
});
