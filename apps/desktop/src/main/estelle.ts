/** Voix Estelle (Pocket TTS, de Kyutai) : son programme tourne sur le PC, et Aira lui parle par une adresse locale. */
import { app } from "electron";
import { spawn, type ChildProcess } from "node:child_process";
import { createServer } from "node:net";
import { join } from "node:path";

export const RATE = 24_000;
const HEADER = 44;
/** Morceaux de 0,4 s : assez courts pour commencer vite, assez longs pour ne pas hacher. */
const PIECE = RATE * 0.4;
const EXE = process.platform === "win32" ? "pocket-tts.exe" : "pocket-tts";

export const estelleFiles = [EXE, "voix.yaml", "model.safetensors", "tokenizer.json", "estelle.safetensors"];

let child: ChildProcess | null = null;
let address: Promise<string> | null = null;
/** Vitesse de calcul de la phrase précédente : 2 veut dire deux fois plus vite que la parole. */
let pace = 0;

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const probe = createServer().once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address() as { port: number };
      probe.close(() => resolve(port));
    });
  });

async function launch(folder: string): Promise<string> {
  const port = await freePort();
  // Un proxy qui ne mène nulle part : même par erreur, ce programme ne peut rien envoyer ni télécharger.
  const nowhere = "http://127.0.0.1:9";
  // Chemins relatifs, dans son dossier. Sous Windows, il s'arrête avec Aira, même si elle est tuée.
  const made = (child = spawn(join(folder, EXE), ["serve", "--host", "127.0.0.1", "--port", String(port), "--config", "voix.yaml", "--default-voice", "estelle.safetensors"], {
    cwd: folder,
    stdio: "ignore",
    windowsHide: true,
    env: { ...process.env, HTTP_PROXY: nowhere, HTTPS_PROXY: nowhere, ALL_PROXY: nowhere, NO_PROXY: "", HF_HUB_OFFLINE: "1", RAYON_NUM_THREADS: "2" },
  }));
  let gone = false;
  const end = () => {
    gone = true;
    if (child === made) [child, address] = [null, null];
  };
  made.once("error", end);
  made.once("exit", end);
  const url = `http://127.0.0.1:${port}`;
  for (const limit = Date.now() + 30_000; Date.now() < limit && !gone; await new Promise((r) => setTimeout(r, 100))) {
    if (await fetch(`${url}/health`).then((r) => r.ok, () => false)) return url;
  }
  made.kill();
  throw new Error("La voix Estelle ne démarre pas.");
}

/** Lit une phrase et donne le son au fur et à mesure. `first` : début de la phrase. */
export async function read(folder: string, text: string, signal: AbortSignal, give: (samples: Float32Array, first: boolean) => void): Promise<void> {
  const url = await (address ??= launch(folder));
  signal.throwIfAborted();
  const began = performance.now();
  const response = await fetch(`${url}/tts`, { method: "POST", body: new URLSearchParams({ text }), signal });
  if (!response.ok || !response.body) throw new Error(`Voix Estelle : ${response.status}`);
  // Un PC trop lent couperait au milieu des mots : la phrase attend alors d'être entière.
  const piece = pace > 1.3 ? PIECE : Infinity;
  let bytes = Buffer.alloc(0);
  let header = HEADER;
  let total = 0;
  const flush = (count: number) => {
    const samples = Float32Array.from({ length: count }, (_, i) => bytes.readInt16LE(i * 2) / 32768);
    bytes = bytes.subarray(count * 2);
    give(samples, total === 0);
    total += count;
  };
  for await (const chunk of response.body) {
    bytes = Buffer.concat([bytes, chunk]);
    if (header && bytes.length >= header) [bytes, header] = [bytes.subarray(header), 0];
    if (!header && bytes.length / 2 >= piece) flush(bytes.length >> 1);
  }
  if (!header && bytes.length > 1) flush(bytes.length >> 1);
  if (!total) throw new Error("Voix Estelle : aucun son.");
  pace = total / RATE / ((performance.now() - began) / 1000);
}

/** Démarre la voix d'avance, avec un mot dit en silence qui mesure la vitesse du PC : la première phrase n'attend pas. */
export const warm = (folder: string): void => void read(folder, "Bonjour.", new AbortController().signal, () => {}).catch(() => {});

app.on("before-quit", () => child?.kill());
