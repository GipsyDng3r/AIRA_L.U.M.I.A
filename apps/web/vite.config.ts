import { fileURLToPath } from "node:url";
import tailwind from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";
import pkg from "./package.json" with { type: "json" };

// GitHub Pages sert le site sous /<dépôt>/ ; l'application Android le charge depuis la racine.
const android = process.env.NEXUS_TARGET === "android";
const repository = process.env.GITHUB_REPOSITORY?.split("/")[1];
const base = process.env.VITE_BASE_PATH ?? (repository && !android ? `/${repository}/` : "/");

export default defineConfig({
  base,
  plugins: [react(), tailwind()],
  define: { __APP_VERSION__: JSON.stringify(process.env.NEXUS_VERSION ?? pkg.version) },
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  build: { target: "es2022", sourcemap: false },
  test: { environment: "jsdom", globals: true, setupFiles: "./src/test/setup.ts", restoreMocks: true },
});
