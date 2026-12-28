declare module "sherpa-onnx-node" {
  type Wave = { samples: Float32Array; sampleRate: number };
  export class OfflineTts {
    constructor(config: unknown);
    generate(request: unknown): Wave;
    static createAsync(config: unknown): Promise<OfflineTts>;
    generateAsync(request: unknown): Promise<Wave>;
  }
  interface Stream {
    acceptWaveform(wave: Wave): void;
  }
  export class OnlineRecognizer {
    constructor(config: unknown);
    createStream(): Stream;
    isReady(stream: Stream): boolean;
    decode(stream: Stream): void;
    isEndpoint(stream: Stream): boolean;
    reset(stream: Stream): void;
    getResult(stream: Stream): { text: string };
  }
  export function writeWave(path: string, wave: Wave): void;
}
