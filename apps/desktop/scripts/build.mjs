/** Processus principal, passerelle des fenêtres, voix et écoute. L'interface est construite par Vite. */
import { build } from "esbuild";

await build({
  entryPoints: { main: "src/main/main.ts", preload: "src/main/preload.ts", voice: "src/main/voice.ts", ear: "src/main/ear.ts" },
  outdir: "dist",
  outExtension: { ".js": ".cjs" },
  bundle: true,
  platform: "node",
  target: "node24",
  format: "cjs",
  external: ["electron", "sherpa-onnx-node"],
});
