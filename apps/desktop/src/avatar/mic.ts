import type { Bridge } from "../shared/types";

/** Présent dans Chromium, absent des types de TypeScript. */
declare const MediaStreamTrackProcessor: new (init: { track: MediaStreamTrack; maxBufferSize: number }) => { readable: ReadableStream<AudioData> };

/** Ouvre le micro et envoie le son au processus principal, par dixièmes de seconde. */
export function createMic(oria: Bridge, shown: (on: boolean) => void) {
  let track: MediaStreamTrack | null = null;
  let turn = 0;

  return async function listen(on: boolean): Promise<void> {
    const mine = ++turn;
    track?.stop();
    track = null;
    shown(false);
    if (!on) return;
    let opened: MediaStreamTrack;
    try {
      // L'annulation d'écho retire du micro la voix d'ORIA elle-même.
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      opened = stream.getAudioTracks()[0]!;
    } catch {
      if (mine === turn) void oria.call("micOpened", false);
      return;
    }
    if (mine !== turn) return opened.stop();
    track = opened;
    shown(true);
    void oria.call("micOpened", true);
    // Dix secondes d'avance : sinon, un PC occupé perdrait des mots.
    const reader = new MediaStreamTrackProcessor({ track: opened, maxBufferSize: 1000 }).readable.getReader();
    let parts: Float32Array[] = [];
    let length = 0;
    for (;;) {
      const { value, done } = await reader.read();
      if (done || mine !== turn) {
        value?.close();
        break;
      }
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
      void oria.call("hear", samples, rate);
    }
    // Micro débranché : on le dit, plutôt que de laisser croire qu'elle écoute.
    if (mine === turn) {
      shown(false);
      void oria.call("micOpened", false);
    }
  };
}
