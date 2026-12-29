/** Dessine, avec le visage du compagnon, les bouches et les yeux posés sur Aira par le site et l'application Android. */
import { build } from "esbuild";
import { writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const root = fileURLToPath(new URL("..", import.meta.url));
const { outputFiles } = await build({
  stdin: {
    resolveDir: root,
    contents: `
      import { createFace } from "./src/avatar/face";
      import source from "./src/assets/visage.webp";
      window.draw = async (pose) => {
        const image = Object.assign(new Image(), { src: source });
        await image.decode();
        const face = createFace(image);
        face.draw({ lids: 0, glad: 0, talk: 0, mouth: { open: 0, wide: 0 }, mood: "calme", ...pose });
        return face.canvas.toDataURL("image/webp", 0.92).split(",")[1];
      };`,
  },
  bundle: true, write: false, format: "iife", loader: { ".webp": "dataurl" },
});
const poses = {
  "yeux-clos": { lids: 1 }, "yeux-rieurs": { glad: 1 },
  "bouche-mi": { talk: 1, mouth: { open: 0.38, wide: 0.2 } }, "bouche-ouverte": { talk: 1, mouth: { open: 0.95, wide: 0 } },
  "bouche-pense": { talk: 1, mouth: { open: 0, wide: -1 } }, "bouche-grimace": { mood: "desolee" },
};
const browser = await chromium.launch();
const page = await browser.newPage();
await page.addScriptTag({ content: outputFiles[0].text });
for (const [name, pose] of Object.entries(poses)) {
  const data = await page.evaluate((p) => window.draw(p), pose);
  await writeFile(`${root}/../web/src/assets/aira/${name}.webp`, Buffer.from(data, "base64"));
}
await browser.close();
