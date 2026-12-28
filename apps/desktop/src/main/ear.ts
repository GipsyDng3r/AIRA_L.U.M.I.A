/** Oreille d'Aira, dans un processus à part : le son du micro est lu sur le PC, n'est pas gardé et n'en sort pas. */
import { OnlineRecognizer } from "sherpa-onnx-node";
import { afterCall } from "../shared/wake";

export type EarRequest = { samples: Float32Array; rate: number };
export type EarReply = { type: "ready" } | { type: "call" } | { type: "words" | "question"; text: string } | { type: "silence" } | { type: "error"; error: string };

const port = process.parentPort;
const tell = (reply: EarReply) => port.postMessage(reply);
/** Temps laissé pour poser sa question après l'appel, en secondes. */
const PATIENCE = 7;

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

port.on("message", ({ data: { samples, rate } }: { data: EarRequest }) => {
  const { recognizer, stream } = ear;
  clock += samples.length / rate;
  stream.acceptWaveform({ samples, sampleRate: rate });
  while (recognizer.isReady(stream)) recognizer.decode(stream);
  const text = recognizer.getResult(stream).text.trim();
  const rest = afterCall(text);
  if (!called && rest !== null) {
    called = named = true;
    shown = "";
    deadline = clock + PATIENCE;
    tell({ type: "call" });
  }
  const words = !called ? "" : named ? (rest ?? "") : (rest ?? text);
  if (words !== shown) tell({ type: "words", text: (shown = words) });
  if (recognizer.isEndpoint(stream)) {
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
