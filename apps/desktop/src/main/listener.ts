/** Écoute de « Dis ORIA » : installe le modèle à la première activation, puis relie le micro à l'oreille. */
import { app, net, utilityProcess, type UtilityProcess } from "electron";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import type { Ear } from "../shared/types";
import type { EarReply } from "./ear";

/**
 * Modèle français de Kroko ASR, 57 Mo. Il est gratuit pour un usage non commercial : ORIA ne le redistribue pas,
 * chaque PC le télécharge chez son diffuseur.
 */
const MODEL = "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-streaming-zipformer-fr-kroko-2025-08-06.tar.bz2";
const SHA256 = "e6ffd3dc43725cd6c8137b05c739f15607d0df946b9b90eb141e10059efca024";

interface Host {
  changed: (ear: Ear) => void;
  /** Ouvre ou ferme le micro. */
  mic: (on: boolean) => void;
  heard: (reply: EarReply) => void;
}
let host: Host;
let wanted = false;
let child: UtilityProcess | null = null;
let installing: Promise<void> | null = null;

export const setupListener = (h: Host) => void (host = h);
const tell = (status: Ear["status"], progress = 0, message = "") => host.changed({ status, progress, message });
const folder = () => join(app.getPath("userData"), "ecoute");

async function install(): Promise<void> {
  const temporary = `${folder()}.tmp`;
  tell("download");
  const response = await net.fetch(MODEL);
  if (!response.ok || !response.body) throw new Error(`téléchargement refusé (${response.status})`);
  const size = Number(response.headers.get("content-length")) || 57_220_361;
  const parts: Uint8Array[] = [];
  let received = 0;
  let percent = 0;
  for await (const part of response.body as unknown as AsyncIterable<Uint8Array>) {
    parts.push(part);
    received += part.length;
    const now = Math.min(99, Math.floor((received / size) * 100));
    if (now !== percent && wanted) tell("download", (percent = now));
  }
  const data = Buffer.concat(parts);
  if (createHash("sha256").update(data).digest("hex") !== SHA256) throw new Error("fichier abîmé pendant le téléchargement");
  await rm(temporary, { recursive: true, force: true });
  await mkdir(temporary, { recursive: true });
  await writeFile(join(temporary, "modele.tar.bz2"), data);
  // Le tar de Windows, par son chemin complet : un autre tar du PATH pourrait passer devant.
  const tar = process.platform === "win32" ? join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe") : "tar";
  await promisify(execFile)(tar, ["-xjf", "modele.tar.bz2", "--strip-components=1"], { cwd: temporary, windowsHide: true });
  await rm(join(temporary, "modele.tar.bz2"));
  await rename(temporary, folder());
}

export async function setListening(on: boolean): Promise<void> {
  wanted = on;
  if (!on) {
    host.mic(false);
    child?.kill();
    child = null;
    return tell("off");
  }
  if (child) return;
  try {
    if (!existsSync(folder())) await (installing ??= install().finally(() => (installing = null)));
  } catch (e) {
    if (wanted) tell("error", 0, `L'écoute n'a pas pu s'installer : ${(e as Error).message}. Désactive-la puis réactive-la pour réessayer.`);
    return;
  }
  if (wanted && !child) start();
}

function start(): void {
  tell("start");
  const made = (child = utilityProcess.fork(join(__dirname, "ear.cjs"), [], { cwd: folder(), serviceName: "Écoute d'ORIA" }));
  made.on("message", (reply: EarReply) => {
    if (child !== made) return;
    if (reply.type === "ready") host.mic(true);
    else if (reply.type === "error") fail("L'écoute n'a pas pu démarrer sur ce PC.");
    else host.heard(reply);
  });
  made.on("exit", () => {
    if (child === made) fail("L'écoute s'est arrêtée. Désactive-la puis réactive-la pour la relancer.");
  });
}

/** Le micro est ouvert, ou refusé par Windows. */
export function micOpened(ok: boolean): void {
  if (!child) return;
  if (ok) tell("on");
  else fail("Le micro n'est pas accessible. Vérifie qu'il est branché, et que Windows l'autorise : Paramètres, Confidentialité et sécurité, Microphone, applications de bureau.");
}
function fail(message: string): void {
  const old = child;
  child = null;
  old?.kill();
  host.mic(false);
  tell("error", 0, message);
}

export const hear = (samples: Float32Array, rate: number) => child?.postMessage({ samples, rate });
