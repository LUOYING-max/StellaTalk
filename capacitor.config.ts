import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "com.stellatalk.app",
  appName: "樱绊",
  webDir: "dist",
  // Native credential calls contain secrets, including in debug builds.
  loggingBehavior: "none",
  server: {
    hostname: "localhost",
    androidScheme: "https",
    cleartext: false,
  },
  android: {
    allowMixedContent: false,
    adjustMarginsForEdgeToEdge: "auto",
  },
  plugins: {
    Keyboard: { resizeOnFullScreen: true },
    LocalNotifications: {
      smallIcon: "ic_stat_stellatalk",
      iconColor: "#D48A9E",
    },
  },
};

export default config;
