/** File de parole : envoie les phrases à la voix, puis le son à l'avatar. */
import { app, utilityProcess, type UtilityProcess } from "electron";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { saying, silent } from "./listener";
import type { AvatarEvent, Settings } from "../shared/types";
import type { VoiceReply } from "./voice";

let child: UtilityProcess | null = null;
let turn = 0;
let settings: () => Settings;
let emit: (event: AvatarEvent) => void;
let onError: (message: string) => void;

export function setupSpeaker(s: typeof settings, e: typeof emit, fail: typeof onError): void {
  settings = s;
  emit = e;
  onError = fail;
}

const folder = () => (app.isPackaged ? join(process.resourcesPath, "voice") : join(app.getAppPath(), "voice"));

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
      onError("");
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

export function speak(text: string): void {
  const { speaker, speed } = settings();
  start()?.postMessage({ turn, text, speaker, speed });
}

/** Se tait tout de suite et oublie les phrases en attente. */
export function hush(): void {
  turn++;
  silent();
  child?.postMessage({ hush: turn });
  emit({ type: "hush" });
}
