/** Télécharge les voix d'Aira (Estelle, environ 250 Mo, et Supertonic 3, environ 130 Mo) et vérifie leurs empreintes. */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const target = join(here, "..", "voice");
const estelle = join(target, "estelle");
mkdirSync(estelle, { recursive: true });

async function download(url, sha256, file) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Téléchargement de la voix refusé : ${response.status} ${url}`);
  const data = Buffer.from(await response.arrayBuffer());
  const sum = createHash("sha256").update(data).digest("hex");
  if (sum !== sha256) throw new Error(`Empreinte inattendue pour ${url} : ${sum}`);
  writeFileSync(file, data);
}
const windows = process.platform === "win32";
/** Le tar de Windows, qui lit aussi les zip ; celui de Git, parfois trouvé en premier, ne le sait pas. */
const tar = windows ? join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe") : "tar";
const unpack = (archive, cwd) => {
  execFileSync(tar, ["-xf", archive, "--strip-components=1"], { cwd, stdio: "inherit" });
  rmSync(join(cwd, archive));
};

if (!existsSync(join(target, "voice.bin"))) {
  const name = "sherpa-onnx-supertonic-3-tts-int8-2026-05-11";
  await download(
    `https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/${name}.tar.bz2`,
    "82fa96f91c4ef8abaae3a14a3f4153facf88bed821d1f7331cec2700f432c427",
    join(target, "voice.tar.bz2"),
  );
  unpack("voice.tar.bz2", target);
}

// Le programme de Pocket TTS. La version 4.0.2 publie des fichiers nommés 4.0.1.
const program = windows ? "pocket-tts.exe" : "pocket-tts";
if (!existsSync(join(estelle, program))) {
  if (!windows && !(process.platform === "linux" && process.arch === "x64")) throw new Error("La voix Estelle n'est prévue que pour Windows et Linux x64.");
  const archive = windows ? "pocket.zip" : "pocket.tar.gz";
  await download(
    `https://github.com/kyutai-labs/pocket-tts/releases/download/v4.0.2/pocket-tts-4.0.1-x86_64-${windows ? "pc-windows-msvc.zip" : "unknown-linux-gnu.tar.gz"}`,
    windows ? "db301fa2fc146f9e7c05a2e14338ff7080cd0a6fd0611a7e80d3915f33726623" : "f89e1d3c85d5290796eb732407f3ef563243504f01473caf2c8640e5402ba79f",
    join(estelle, archive),
  );
  unpack(archive, estelle);
}

// Le modèle français et la voix, chacun à une version fixe.
const MODEL = "https://huggingface.co/kyutai/pocket-tts-without-voice-cloning/resolve";
for (const [file, revision, path, sha256] of [
  ["tokenizer.json", "8843db76457a91db32077edf8dfcd1c0e3e755fd", "tokenizer.json", "6211acffe9cb95172f71f0051f18e26ea305b2b32ea00b331ee976551c70887f"],
  ["estelle.safetensors", "a7056f505a4a8ca72d8b5fb1440071d6f1a35739", "embeddings/estelle.safetensors", "d9efd55657f74ba9483caec23f9fd1d155e121b058feef86af3760d54ea8aa15"],
  ["model.safetensors", "1e08e6a23401048648a9fdcfde2f89348215c2a7", "model.safetensors", "56366cfed6c25bfcd3bf4c61e66e06efaf52e78a5d06e1dcade1c588495bc699"],
]) {
  if (existsSync(join(estelle, file))) continue;
  await download(`${MODEL}/${revision}/languages/french/${path}`, sha256, join(estelle, `${file}.tmp`));
  renameSync(join(estelle, `${file}.tmp`), join(estelle, file));
}
copyFileSync(join(here, "estelle.yaml"), join(estelle, "voix.yaml"));
console.log("Voix installées.");
