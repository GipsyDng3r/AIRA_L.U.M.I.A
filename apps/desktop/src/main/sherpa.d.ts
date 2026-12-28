declare module "sherpa-onnx-node" {
  export class OfflineTts {
    static createAsync(config: unknown): Promise<OfflineTts>;
    generateAsync(request: unknown): Promise<{ samples: Float32Array; sampleRate: number }>;
  }
}
