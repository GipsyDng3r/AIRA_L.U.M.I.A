/** Lit le micro hors du fil d'affichage : une image lente à dessiner ne fait ainsi perdre aucun mot. */
export type MicBlock = { samples: Float32Array; rate: number } | null;

/** Travailleur dédié : sa portée n'est pas celle d'une fenêtre, et TypeScript ne connaît ici que cette dernière. */
const port = self as unknown as { onmessage: (e: MessageEvent<ReadableStream<AudioData>>) => void; postMessage: (block: MicBlock, transfer?: Transferable[]) => void };

port.onmessage = async ({ data }) => {
  const reader = data.getReader();
  let parts: Float32Array[] = [];
  let length = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return port.postMessage(null);
    const part = new Float32Array(value.numberOfFrames);
    value.copyTo(part, { planeIndex: 0, format: "f32-planar" });
    const rate = value.sampleRate;
    value.close();
    parts.push(part);
    length += part.length;
    if (length < rate / 10) continue;
    const samples = new Float32Array(length);
    let at = 0;
    for (const p of parts) {
      samples.set(p, at);
      at += p.length;
    }
    parts = [];
    length = 0;
    port.postMessage({ samples, rate }, [samples.buffer]);
  }
};
