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
/** Silence réel qui termine une phrase. */
const FINISHED = 1;

function open() {
  // Le dossier du modèle est le dossier courant : voir voice.ts.
  const recognizer = new OnlineRecognizer({
    featConfig: { sampleRate: 16_000, featureDim: 80 },
    modelConfig: { transducer: { encoder: "encoder.onnx", decoder: "decoder.onnx", joiner: "joiner.onnx" }, tokens: "tokens.txt", numThreads: 1, provider: "cpu" },
    decodingMethod: "greedy_search",
    enableEndpoint: true,
    rule1MinTrailingSilence: 2.4,
    rule2MinTrailingSilence: 1.3,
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
/** Bruit de fond de la pièce, et silence en cours, en secondes. `spoken` : on a parlé depuis la dernière phrase. */
let floor = 1;
let quiet = 0;
let spoken = false;
let filled = false;
/** Moment du dernier silence ajouté dans la phrase en cours. */
let completed = -Infinity;

function listenTo(samples: Float32Array, rate: number): void {
  let sum = 0;
  for (const s of samples) sum += s * s;
  const level = Math.sqrt(sum / samples.length);
  floor = Math.min(Math.max(level, 1e-4), floor * 1.01);
  if (level > Math.max(0.004, floor * 3)) {
    quiet = 0;
    spoken = true;
    filled = false;
  } else quiet += samples.length / rate;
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
  stream.acceptWaveform({ samples, sampleRate: rate });
  if (spoken && !filled && quiet >= HUSHED) {
    filled = true;
    completed = clock;
    stream.acceptWaveform({ samples: new Float32Array(Math.round(rate * FILL)), sampleRate: rate });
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
  if (ended) {
    spoken = filled = false;
    completed = -Infinity;
  }
  if (own) {
    if (ended) recognizer.reset(stream);
    dirty = true;
    return;
  }
  if (dirty) {
    dirty = false;
    recognizer.reset(stream);
    return;
  }
  if (learning) {
    if (!ended) return;
    recognizer.reset(stream);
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
  const words = !called ? "" : named ? (rest ?? "") : (rest ?? text);
  if (words !== shown) tell({ type: "words", text: (shown = words) });
  if (ended) {
    recognizer.reset(stream);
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
