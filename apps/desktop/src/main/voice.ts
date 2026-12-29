/** Voix d'Aira, dans un processus à part : le texte est lu sur le PC et n'en sort pas. */
import { OfflineTts } from "sherpa-onnx-node";

export interface SpeakRequest {
  turn: number;
  text: string;
  speaker: number;
  speed: number;
}
export type VoiceReply = { turn: number; text: string; samples: Float32Array; rate: number } | { error: string };

const port = process.parentPort;
let engine: Promise<InstanceType<typeof OfflineTts>> | null = null;
// Le dossier du modèle est le dossier courant : un nom d'utilisateur accentué dans le chemin ne gêne donc pas.
const load = () =>
  (engine ??= OfflineTts.createAsync({
    model: {
      supertonic: {
        durationPredictor: "duration_predictor.int8.onnx",
        textEncoder: "text_encoder.int8.onnx",
        vectorEstimator: "vector_estimator.int8.onnx",
        vocoder: "vocoder.int8.onnx",
        ttsJson: "tts.json",
        unicodeIndexer: "unicode_indexer.bin",
        voiceStyle: "voice.bin",
      },
      numThreads: 2,
      provider: "cpu",
    },
    maxNumSentences: 1,
  }));

let turn = 0;
const queue: SpeakRequest[] = [];
let busy = false;

async function work() {
  if (busy) return;
  busy = true;
  for (let next = queue.shift(); next; next = queue.shift()) {
    if (next.turn !== turn) continue;
    try {
      const audio = await (await load()).generateAsync({
        text: next.text,
        // Electron refuse les tampons créés hors de son moteur JavaScript.
        enableExternalBuffer: false,
        generationConfig: { sid: next.speaker, speed: next.speed, numSteps: 8, silenceScale: 0.2, extra: { lang: "fr" } },
      });
      if (next.turn === turn) port.postMessage({ turn, text: next.text, samples: audio.samples, rate: audio.sampleRate } satisfies VoiceReply);
    } catch (e) {
      engine = null;
      port.postMessage({ error: String(e) } satisfies VoiceReply);
    }
  }
  busy = false;
}

port.on("message", ({ data }: { data: SpeakRequest | { hush: number } }) => {
  if ("hush" in data) {
    turn = data.hush;
    queue.length = 0;
    return;
  }
  turn = data.turn;
  queue.push(data);
  void work();
});
