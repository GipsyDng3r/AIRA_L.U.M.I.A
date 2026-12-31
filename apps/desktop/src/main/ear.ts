/** Oreille d'Aira, dans un processus à part : le son du micro est lu sur le PC, n'est pas gardé et n'en sort pas. */
import { OnlineRecognizer } from "sherpa-onnx-node";
import { afterCall } from "../shared/wake";

/** `own` : Aira est en train de prononcer son propre nom, ce n'est pas un appel. */
export type EarRequest = { samples: Float32Array; rate: number; own: boolean } | { calls: string[]; learning: boolean };
export type EarReply = { type: "ready" } | { type: "call" } | { type: "heard" | "words" | "question" | "learnt"; text: string } | { type: "silence" } | { type: "error"; error: string };

const port = process.parentPort;
const tell = (reply: EarReply) => port.postMessage(reply);
/** Temps laissé pour poser sa question après l'appel, en secondes. */
const PATIENCE = 7;
/**
 * Le modèle ne rend son texte que par tranches de 1,3 seconde. Dès que la personne se tait, on complète la tranche avec du
 * silence : le dernier mot arrive aussitôt, au lieu d'attendre la tranche suivante.
 */
const HUSHED = 0.3;
const FILL = 1.4;
/** Silence réel qui termine une phrase : assez long pour respirer ou chercher un mot au milieu. */
const FINISHED = 1.4;
/** Son gardé avant le premier mot, et durée maximale d'une phrase relue, en secondes. */
const BEFORE = 1.5;
const LONGEST = 35;

function open() {
  // Le dossier du modèle est le dossier courant : voir voice.ts.
  const recognizer = new OnlineRecognizer({
    featConfig: { sampleRate: 16_000, featureDim: 80 },
    modelConfig: { transducer: { encoder: "encoder.onnx", decoder: "decoder.onnx", joiner: "joiner.onnx" }, tokens: "tokens.txt", numThreads: 1, provider: "cpu" },
    decodingMethod: "greedy_search",
    enableEndpoint: true,
    // Secours pour une pièce bruyante, où le silence ne s'entend pas : d'ordinaire, c'est `FINISHED` qui termine la phrase.
    rule1MinTrailingSilence: 3,
    rule2MinTrailingSilence: 2,
    rule3MinUtteranceLength: 30,
  });
  return { recognizer, stream: recognizer.createStream() };
}

let ear: ReturnType<typeof open>;
try {
  ear = open();
  tell({ type: "ready" });
} catch (e) {
  tell({ type: "error", error: String(e) });
}

let clock = 0;
/** Appelée : on attend la question. `named` : son nom est dans la phrase en cours. */
let called = false;
let named = false;
let deadline = 0;
let shown = "";
let calls: string[] = [];
let learning = false;
let dirty = false;
let last = "";
let changed = 0;
/** Volume des 3 dernières secondes : le plus bas est le bruit de fond de la pièce. `loud` : volume de la voix. */
let levels: { at: number; level: number }[] = [];
let loud = 0;
/** Silence en cours, en secondes. `spoken` : on a parlé depuis la dernière phrase. */
let quiet = 0;
let spoken = false;
let filled = false;
/** Moment du dernier silence ajouté dans la phrase en cours. */
let completed = -Infinity;
/** Son de la phrase en cours, gardé en mémoire le temps de la relire d'un trait. */
let kept: Float32Array[] = [];
let length = 0;

function keep(samples: Float32Array, rate: number): void {
  kept.push(samples);
  length += samples.length;
  const most = rate * (spoken ? LONGEST : BEFORE);
  while (length - kept[0]!.length > most) length -= kept.shift()!.length;
}

/** Relit la phrase entière, au même volume et sans les silences ajoutés, qui coupent les phrases et mangent des mots. */
function reread(rate: number): string {
  const { recognizer } = ear;
  let peak = 0;
  for (const part of kept) for (const s of part) peak = Math.max(peak, Math.abs(s));
  const gain = peak > 0 ? Math.min(20, 0.5 / peak) : 1;
  const stream = recognizer.createStream();
  for (const part of kept) stream.acceptWaveform({ samples: part.map((s) => s * gain), sampleRate: rate });
  stream.acceptWaveform({ samples: new Float32Array(Math.round(rate * FILL)), sampleRate: rate });
  while (recognizer.isReady(stream)) recognizer.decode(stream);
  return recognizer.getResult(stream).text.trim();
}

function listenTo(samples: Float32Array, rate: number): void {
  let sum = 0;
  for (const s of samples) sum += s * s;
  const level = Math.sqrt(sum / samples.length);
  levels = levels.filter((l) => l.at > clock - 3);
  levels.push({ at: clock, level });
  const floor = Math.min(...levels.map((l) => l.level));
  loud = Math.max(level, loud * 0.9 ** (samples.length / rate));
  // Pas de seuil fixe élevé : le micro d'une webcam posée loin donne une voix très faible.
  if (level > Math.max(5e-4, floor * 2.5, loud * 0.08)) {
    quiet = 0;
    spoken = true;
    filled = false;
  } else quiet += samples.length / rate;
}

function renew(): void {
  ear.recognizer.reset(ear.stream);
  spoken = filled = false;
  completed = -Infinity;
  kept = [];
  length = 0;
}

port.on("message", ({ data }: { data: EarRequest }) => {
  if ("calls" in data) {
    ({ calls, learning } = data);
    return;
  }
  const { samples, rate, own } = data;
  const { recognizer, stream } = ear;
  clock += samples.length / rate;
  listenTo(samples, rate);
  keep(samples, rate);
  stream.acceptWaveform({ samples, sampleRate: rate });
  if (spoken && !filled && quiet >= HUSHED) {
    filled = true;
    completed = clock;
    // Une fois appelée, le silence ajouté ne ferait plus que brouiller la question.
    if (!called) stream.acceptWaveform({ samples: new Float32Array(Math.round(rate * FILL)), sampleRate: rate });
  }
  while (recognizer.isReady(stream)) recognizer.decode(stream);
  const text = recognizer.getResult(stream).text.trim();
  if (text !== last) {
    tell({ type: "heard", text });
    last = text;
    changed = clock;
  }
  // Le silence ajouté ne compte pas : une hésitation ne doit pas couper la phrase.
  const ended = (filled && quiet >= FINISHED) || (clock - completed > 3 && recognizer.isEndpoint(stream));
  if (own) {
    if (ended) renew();
    dirty = true;
    return;
  }
  if (dirty) {
    dirty = false;
    renew();
    return;
  }
  if (learning) {
    if (!ended) return;
    renew();
    if (text) tell({ type: "learnt", text });
    return;
  }
  const rest = afterCall(text, calls);
  // Un mot en cours peut encore changer : « Ira » devient « Ira-t-il ». On attend la suite, ou un court silence.
  if (!called && rest !== null && (rest || ended || filled || clock - changed > 0.4)) {
    called = named = true;
    shown = "";
    deadline = clock + PATIENCE;
    tell({ type: "call" });
  }
  let words = !called ? "" : named ? (rest ?? "") : (rest ?? text);
  if (ended && called) {
    const whole = reread(rate);
    const after = afterCall(whole, calls);
    // Son nom peut être relu autrement : dans ce cas, on garde la première lecture.
    if (named ? after : whole) words = after ?? whole;
  }
  if (words !== shown) tell({ type: "words", text: (shown = words) });
  if (ended) {
    renew();
    named = false;
    if (words) {
      called = false;
      shown = "";
      tell({ type: "question", text: words });
    }
  }
  if (called && !words && clock > deadline) {
    called = false;
    tell({ type: "silence" });
  }
});
