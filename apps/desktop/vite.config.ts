import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  root: "src",
  base: "./",
  plugins: [react()],
  build: {
    outDir: "../dist/ui",
    emptyOutDir: true,
    // Les dessins sont lus par WebGL : intégrés à la page, ils échappent aux limites des adresses file://.
    assetsInlineLimit: (path) => /\.(webp|png)$/.test(path),
    chunkSizeWarningLimit: 1500,
    rolldownOptions: { input: ["src/avatar.html", "src/chat.html", "src/overlay.html"] },
  },
  test: { root: "." },
} as Parameters<typeof defineConfig>[0]);
