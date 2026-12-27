import { fileURLToPath } from "node:url";
import tailwind from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";
import pkg from "./package.json" with { type: "json" };

// GitHub Pages sert le site sous /<dépôt>/ ; l'application Android le charge depuis la racine.
const android = process.env.NEXUS_TARGET === "android";
const repository = process.env.GITHUB_REPOSITORY?.split("/")[1];
const base = process.env.VITE_BASE_PATH ?? (repository && !android ? `/${repository}/` : "/");

// L'adresse du serveur est choisie par l'utilisateur : connect-src reste ouvert, mais aucun script étranger ne s'exécute.
const csp = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' blob: data:",
  "font-src 'self'",
  "connect-src 'self' https: http:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join("; ");

export default defineConfig({
  base,
  plugins: [
    react(),
    tailwind(),
    {
      name: "csp",
      apply: "build",
      transformIndexHtml: () => [{ tag: "meta", attrs: { "http-equiv": "Content-Security-Policy", content: csp }, injectTo: "head-prepend" }],
    },
  ],
  define: { __APP_VERSION__: JSON.stringify(process.env.NEXUS_VERSION ?? pkg.version) },
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  build: { target: "es2022", sourcemap: false },
  test: { include: ["src/**/*.test.{ts,tsx}"], environment: "jsdom", globals: true, setupFiles: "./src/test/setup.ts", restoreMocks: true },
});
