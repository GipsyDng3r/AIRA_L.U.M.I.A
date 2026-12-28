/** Télécharge la voix d'Aira (Supertonic 3, environ 130 Mo) et vérifie son empreinte. */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const NAME = "sherpa-onnx-supertonic-3-tts-int8-2026-05-11";
const URL_ = `https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/${NAME}.tar.bz2`;
const SHA256 = "82fa96f91c4ef8abaae3a14a3f4153facf88bed821d1f7331cec2700f432c427";
const target = join(dirname(fileURLToPath(import.meta.url)), "..", "voice");

if (existsSync(join(target, "voice.bin"))) {
  console.log("Voix déjà présente.");
} else {
  const response = await fetch(URL_);
  if (!response.ok) throw new Error(`Téléchargement de la voix refusé : ${response.status}`);
  const data = Buffer.from(await response.arrayBuffer());
  const sum = createHash("sha256").update(data).digest("hex");
  if (sum !== SHA256) throw new Error(`Empreinte inattendue pour la voix : ${sum}`);
  mkdirSync(target, { recursive: true });
  writeFileSync(join(target, "voice.tar.bz2"), data);
  // Chemins relatifs : le tar de Windows prend « D: » pour un nom de machine.
  execFileSync("tar", ["-xjf", "voice.tar.bz2", "--strip-components=1"], { cwd: target, stdio: "inherit" });
  rmSync(join(target, "voice.tar.bz2"));
  readFileSync(join(target, "voice.bin"));
  console.log("Voix installée.");
}
