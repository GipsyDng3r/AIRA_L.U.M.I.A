/** Écoute de « Aira » : installe le modèle à la première activation, puis relie le micro à l'oreille. */
import { app, net, utilityProcess, type UtilityProcess } from "electron";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import type { Ear, Settings, Sound } from "../shared/types";
import { afterCall, learnable } from "../shared/wake";
import type { EarReply, EarRequest } from "./ear";

/**
 * Modèle français de Kroko ASR, 57 Mo. Il est gratuit pour un usage non commercial : Aira ne le redistribue pas,
 * chaque PC le télécharge chez son diffuseur.
 */
const MODEL = "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-streaming-zipformer-fr-kroko-2025-08-06.tar.bz2";
const SHA256 = "e6ffd3dc43725cd6c8137b05c739f15607d0df946b9b90eb141e10059efca024";

interface Host {
  changed: (ear: Ear) => void;
  /** Ouvre ou ferme le micro. */
  mic: (on: boolean) => void;
  heard: (reply: EarReply) => void;
  /** Niveau et texte pour les options, ou rien si elles ne sont pas affichées. */
  sound: (sound: Sound) => void;
  settings: () => Settings;
  /** Une façon de dire son nom a été apprise. */
  learnt: (form: string) => void;
}
let host: Host;
let wanted = false;
let child: UtilityProcess | null = null;
let installing: Promise<void> | null = null;

export const setupListener = (h: Host) => void (host = h);
let using = "";
let learning = 0;
/** Moments où elle prononce son propre nom, en millisecondes. */
let named: { from: number; to: number }[] = [];
let talk = 0;
let now: Pick<Ear, "status" | "progress" | "message"> = { status: "off", progress: 0, message: "" };
const publish = () => host.changed({ ...now, using, learning });
const tell = (status: Ear["status"], progress = 0, message = "") => {
  now = { status, progress, message };
  publish();
};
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
    using = "";
    learning = 0;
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
  const made = (child = utilityProcess.fork(join(__dirname, "ear.cjs"), [], { cwd: folder(), serviceName: "Écoute d'Aira" }));
  made.on("message", (reply: EarReply) => {
    if (child !== made) return;
    if (reply.type === "ready") {
      tune();
      host.mic(true);
    } else if (reply.type === "heard") host.sound({ text: reply.text });
    else if (reply.type === "learnt") learn(reply.text);
    else if (reply.type === "error") fail("L'écoute n'a pas pu démarrer sur ce PC.");
    else host.heard(reply);
  });
  made.on("exit", () => {
    if (child === made) fail("L'écoute s'est arrêtée. Désactive-la puis réactive-la pour la relancer.");
  });
}

/** Transmet à l'oreille ce qu'elle a appris de cette voix. */
export const tune = () => child?.postMessage({ calls: host.settings().calls, learning: learning > 0 } satisfies EarRequest);

/** Entraînement : la personne dit « Aira » trois fois, et l'écoute retient comment elle l'écrit. */
export function setLearning(on: boolean): void {
  if (!child) return;
  learning = on ? 3 : 0;
  tune();
  publish();
}
function learn(text: string): void {
  if (!learning) return;
  const form = learnable(text);
  // Déjà reconnu : rien à retenir. Trop courant ou trop long : l'essai ne compte pas.
  if (afterCall(text, host.settings().calls) === null) {
    if (!form) return host.sound({ text: `« ${text} » : redis seulement « Aira »` });
    host.learnt(form);
  }
  learning--;
  tune();
  publish();
}

/** Le micro est ouvert, ou aucun n'est accessible. La page réessaie d'elle-même : un micro rebranché suffit. */
export function micOpened(label: string | null): void {
  if (!child) return;
  using = label ?? "";
  if (label !== null) tell("on");
  else tell("error", 0, "Aucun micro n'est accessible. Vérifie qu'il est branché, et que Windows l'autorise : Paramètres, Confidentialité et sécurité, Microphone, applications de bureau. Aira réessaie toute seule.");
}
/** Le micro doit être ouvert, par exemple après un rechargement de la page. */
export const wantsMic = () => child !== null && now.status !== "start";

function fail(message: string): void {
  const old = child;
  child = null;
  old?.kill();
  using = "";
  learning = 0;
  host.mic(false);
  tell("error", 0, message);
}

/** Elle va dire cette phrase, à la suite des précédentes. Son propre nom dans sa bouche ne doit pas l'appeler. */
export function saying(text: string, seconds: number): void {
  const from = Math.max(Date.now(), talk);
  talk = from + seconds * 1000;
  if (/\b(?:aira|a[iï]ra)\b/i.test(text)) named.push({ from, to: talk + 1000 });
}
export function silent(): void {
  talk = 0;
  named = [];
}

let peak = 0;
let since = 0;
export function hear(samples: Float32Array, rate: number): void {
  if (!child) return;
  for (const s of samples) peak = Math.max(peak, Math.abs(s));
  if ((since += samples.length / rate) >= 0.1) {
    // Échelle en décibels : une voix normale remplit environ les deux tiers de la barre.
    host.sound({ level: Math.min(1, Math.max(0, 1 + Math.log10(peak + 1e-6) / 3)) });
    peak = since = 0;
  }
  const at = Date.now();
  named = named.filter((n) => n.to > at);
  child.postMessage({ samples, rate, own: named.some((n) => n.from <= at) } satisfies EarRequest);
}
