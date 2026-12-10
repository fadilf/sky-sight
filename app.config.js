/**
 * Native Maps reads its Android key from the generated manifest, not from the
 * JavaScript bundle. Keep the secret in .env and feed it to the config plugin
 * while Expo creates a development or production build.
 */
// APP_VARIANT=dev builds "Sky Sight Dev" under its own application ID, so it installs alongside
// the real app with its own empty sandbox. Installing it can never touch the real collection.
const isDev = process.env.APP_VARIANT === "dev";

module.exports = ({ config }) => ({
  ...config,
  ...(isDev && {
    name: "Sky Sight Dev",
    android: { ...config.android, package: `${config.android.package}.dev` },
    ios: { ...config.ios, bundleIdentifier: config.ios?.bundleIdentifier && `${config.ios.bundleIdentifier}.dev` },
  }),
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
