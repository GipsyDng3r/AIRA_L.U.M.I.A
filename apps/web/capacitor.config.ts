import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "io.github.gipsydng3r.nexusai",
  appName: "NEXUS AI",
  webDir: "dist",
  android: { path: "../android" },
  // Origine de l'application : https://localhost. Elle doit figurer dans CORS_ORIGINS.
  server: { androidScheme: "https" },
  plugins: {
    SystemBars: { insetsHandling: "css" },
    LocalNotifications: { smallIcon: "ic_notification", iconColor: "#7C4DFF" },
  },
};
export default config;
