/** File de parole : envoie les phrases à la voix, puis le son à l'avatar. */
import { app, utilityProcess, type UtilityProcess } from "electron";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { saying, silent } from "./listener";
import { ESTELLE, type AvatarEvent, type Settings } from "../shared/types";
import { spell } from "../shared/spell";
import { estelleFiles, RATE, read, warm } from "./estelle";
import type { VoiceReply } from "./voice";

let child: UtilityProcess | null = null;
let turn = 0;
let stop = new AbortController();
let queue: Promise<void> = Promise.resolve();
/** Estelle ne marche pas sur ce PC : une autre voix lit à sa place, jusqu'au prochain essai. */
let broken = false;
const BROKEN = "La voix Estelle n'a pas pu démarrer sur ce PC. Une autre voix la remplace.";
const SPARE = 1;
let settings: () => Settings;
let emit: (event: AvatarEvent) => void;
let onError: (message: string) => void;

export function setupSpeaker(s: typeof settings, e: typeof emit, fail: typeof onError): void {
  settings = s;
  emit = e;
  onError = fail;
}

const folder = () => (app.isPackaged ? join(process.resourcesPath, "voice") : join(app.getAppPath(), "voice"));
const estelle = () => join(folder(), "estelle");

function start(): UtilityProcess | null {
  if (child) return child;
  if (!existsSync(join(folder(), "voice.bin"))) {
    onError("La voix est absente de cette installation.");
    return null;
  }
  const made = (child = utilityProcess.fork(join(__dirname, "voice.cjs"), [], { cwd: folder(), serviceName: "Voix d'Aira" }));
  made.on("message", (m: VoiceReply) => {
    if ("error" in m) onError("La voix n'a pas pu démarrer sur ce PC. Les réponses restent affichées.");
    else if (m.turn === turn) {
      onError(broken && settings().speaker === ESTELLE ? BROKEN : "");
      saying(m.text, m.samples.length / m.rate);
      emit({ type: "speech", samples: m.samples, rate: m.rate });
    }
  });
  made.on("exit", (code) => {
    if (child === made) child = null;
    if (code) onError("La voix s'est arrêtée. Les réponses restent affichées.");
  });
  return made;
}

export function speak(written: string): void {
  const text = spell(written);
  const { speaker, speed } = settings();
  if (speaker !== ESTELLE || broken) return other(text, speaker, speed);
  const [mine, { signal }] = [turn, stop];
  queue = queue.then(async () => {
    if (mine !== turn) return;
    if (broken) return other(text, speaker, speed);
    let begun = false;
    try {
      await read(estelle(), text, signal, (samples, first) => {
        if (mine !== turn) return;
        begun = true;
        onError("");
        saying(text, samples.length / RATE);
        emit({ type: "speech", samples, rate: RATE, more: !first });
      });
    } catch {
      if (mine !== turn) return;
      broken = true;
      onError(BROKEN);
      // Une phrase déjà commencée n'est pas relue depuis le début par une autre voix.
      if (!begun) other(text, speaker, speed);
    }
  });
}

function other(text: string, speaker: number, speed: number): void {
  start()?.postMessage({ turn, text, speaker: speaker === ESTELLE ? SPARE : speaker, speed });
}

/** Au lancement et à chaque choix de voix : redonne sa chance à Estelle, et la démarre d'avance. */
export function prepareVoice(): void {
  broken = false;
  const { voice, speaker } = settings();
  if (voice && speaker === ESTELLE && estelleFiles.every((f) => existsSync(join(estelle(), f)))) warm(estelle());
}

/** Se tait tout de suite et oublie les phrases en attente. */
export function hush(): void {
  turn++;
  stop.abort();
  stop = new AbortController();
  queue = Promise.resolve();
  silent();
  child?.postMessage({ hush: turn });
  emit({ type: "hush" });
}
