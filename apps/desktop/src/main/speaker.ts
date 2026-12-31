/** File de parole : envoie les phrases à la voix, puis le son à l'avatar. */
import { app, utilityProcess, type UtilityProcess } from "electron";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { saying, silent } from "./listener";
import { ESTELLE, SABRINA, type AvatarEvent, type Settings } from "../shared/types";
import { gather, samplesOf, type Line } from "../shared/online";
import { spell } from "../shared/spell";
import { api, ApiError } from "./api";
import { estelleFiles, RATE, read, warm } from "./estelle";
import { refreshToken } from "./store";
import type { VoiceReply } from "./voice";

let child: UtilityProcess | null = null;
let turn = 0;
let stop = new AbortController();
let queue: Promise<void> = Promise.resolve();
/** Estelle ne marche pas sur ce PC : une autre voix lit à sa place, jusqu'au prochain essai. */
let broken = false;
const BROKEN = "La voix Estelle n'a pas pu démarrer sur ce PC. Une autre voix la remplace.";
const SPARE = 1;
/** Phrases que Sabrina doit encore lire. */
let waiting: Line[] = [];
let reading = false;
/** Fin du son de Sabrina déjà envoyé à l'avatar. */
let until = 0;
/** Pourquoi Sabrina ne parle pas, et jusqu'à quand elle n'est plus demandée. */
let notice = "";
let resting = 0;
const AHEAD = 2500;
const MINUTE = 60_000;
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
      onError(broken && settings().speaker >= ESTELLE ? BROKEN : notice);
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

/** Lit une phrase. `atHome` : elle ne doit pas partir chez un service en ligne. */
export function speak(written: string, from: Omit<Line, "text"> = {}): void {
  const line = { ...from, text: spell(written) };
  if (settings().speaker !== SABRINA) return local(line.text);
  waiting.push(line);
  if (!reading) void online();
}

/** Lit la file avec Sabrina, une demande à la fois. Les phrases arrivées entre-temps partent ensemble. */
async function online(): Promise<void> {
  const [mine, { signal }] = [turn, stop];
  reading = true;
  while (mine === turn && waiting.length) {
    // La suite est demandée un peu avant la fin de ce qui se lit : assez tôt pour enchaîner, sans gaspiller les demandes.
    await new Promise((done) => setTimeout(done, Math.max(0, until - Date.now() - AHEAD)));
    await queue; // une phrase confiée à Estelle passe avant la suivante
    if (mine !== turn) return;
    const line = gather(waiting);
    // Avant la connexion, aucun serveur ne peut parler pour elle.
    if (line.atHome || Date.now() < resting || !refreshToken()) {
      local(line.text);
      continue;
    }
    try {
      const { rate, data } = await api.voice(line.text, line.conversation, AbortSignal.any([signal, AbortSignal.timeout(10_000)]));
      if (mine !== turn) return;
      const samples = samplesOf(data);
      if (!samples.length || !rate) throw new Error("Son vide.");
      notice = "";
      onError("");
      saying(line.text, samples.length / rate);
      emit({ type: "speech", samples, rate });
      until = Math.max(Date.now(), until) + (samples.length / rate) * 1000;
    } catch (e) {
      if (mine !== turn) return;
      const known = e instanceof ApiError ? e : null;
      if (known?.code !== "confidentialite") {
        const [message, pause] = why(known);
        const first = known?.code === "voix_sans_cle" && notice !== message;
        [notice, resting] = [message, Date.now() + pause];
        onError(message);
        if (first) local("Il me manque une clé OpenRouter valide pour parler avec la voix de Sabrina. Ajoute-la dans Modèles IA, sur mon site.");
      }
      local(line.text);
    }
  }
  if (mine === turn) reading = false;
}

/** Ce qui empêche Sabrina de parler, et le temps à attendre avant de réessayer. */
function why(e: ApiError | null): [string, number] {
  const spare = "Estelle la remplace.";
  if (e?.code === "voix_sans_cle") return [`${e.message} En attendant, Estelle remplace Sabrina.`, 5 * MINUTE];
  if (e?.code === "voix_limite") return [`La limite gratuite de Sabrina est atteinte pour le moment. ${spare}`, MINUTE];
  if (e?.status === 404) return [`Ton serveur Aira doit être mis à jour pour la voix de Sabrina. ${spare}`, 5 * MINUTE];
  if (e?.status === 0) return [`Le serveur d'Aira est injoignable, donc Sabrina aussi. ${spare}`, MINUTE / 2];
  return [`La voix de Sabrina ne répond pas. ${spare}`, MINUTE];
}

/** Voix calculée sur ce PC. */
function local(text: string): void {
  const { speaker, speed } = settings();
  if ((speaker !== ESTELLE && speaker !== SABRINA) || broken) return other(text, speaker, speed);
  const [mine, { signal }] = [turn, stop];
  queue = queue.then(async () => {
    if (mine !== turn) return;
    if (broken) return other(text, speaker, speed);
    let begun = false;
    try {
      await read(estelle(), text, signal, (samples, first) => {
        if (mine !== turn) return;
        begun = true;
        onError(notice);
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
  start()?.postMessage({ turn, text, speaker: speaker >= ESTELLE ? SPARE : speaker, speed });
}

/** Au lancement et à chaque choix de voix : redonne sa chance à chaque voix, et démarre Estelle d'avance, qui sert aussi de secours. */
export function prepareVoice(): void {
  broken = false;
  [notice, resting] = ["", 0];
  onError("");
  const { voice, speaker } = settings();
  if (voice && speaker >= ESTELLE && estelleFiles.every((f) => existsSync(join(estelle(), f)))) warm(estelle());
}

/** Se tait tout de suite et oublie les phrases en attente. */
export function hush(): void {
  turn++;
  stop.abort();
  stop = new AbortController();
  queue = Promise.resolve();
  [waiting, reading, until] = [[], false, 0];
  silent();
  child?.postMessage({ hush: turn });
  emit({ type: "hush" });
}
