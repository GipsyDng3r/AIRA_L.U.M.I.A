import type { Bridge } from "../shared/types";

/** Présent dans Chromium, absent des types de TypeScript. */
declare const MediaStreamTrackProcessor: new (init: { track: MediaStreamTrack; maxBufferSize: number }) => { readable: ReadableStream<AudioData> };

/** Windows ajoute à la liste ces deux raccourcis vers un micro déjà présent. */
const ALIASES = ["default", "communications"];
const RETRY = 5000;

/** Ouvre le micro et envoie le son au processus principal, par dixièmes de seconde. */
export function createMic(oria: Bridge, shown: (on: boolean) => void) {
  let track: MediaStreamTrack | null = null;
  let turn = 0;
  let wanted = false;
  /** Le micro choisi était absent : un autre le remplace en attendant. */
  let replaced = false;
  let retry: ReturnType<typeof setTimeout> | undefined;

  /** Micros branchés, et celui que la personne a choisi s'il est là. Son numéro peut changer : son nom le retrouve. */
  async function look() {
    const all = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "audioinput" && d.deviceId && !ALIASES.includes(d.deviceId));
    const list = all.map((d, i) => ({ id: d.deviceId, label: d.label || `Micro ${i + 1}` }));
    void oria.call("inputs", list);
    const { mic } = (await oria.call("state")).settings;
    return { mic, chosen: mic && (list.find((i) => i.id === mic.id) ?? list.find((i) => i.label === mic.label)) };
  }
  navigator.mediaDevices.addEventListener("devicechange", () => {
    void look().then(({ chosen }) => {
      if (wanted && (!track || (replaced && chosen))) void listen(true);
    });
  });
  void look();

  async function open(): Promise<MediaStreamTrack> {
    const { mic, chosen } = await look();
    const get = async (id?: string) => {
      // L'annulation d'écho retire du micro la voix d'Aira elle-même.
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true, ...(id && { deviceId: { exact: id } }) },
      });
      return stream.getAudioTracks()[0]!;
    };
    replaced = !!mic && !chosen;
    if (!chosen) return get();
    try {
      return await get(chosen.id);
    } catch {
      replaced = true;
      return get();
    }
  }
  /** Aucun micro : on le dit, plutôt que de laisser croire qu'elle écoute, et on réessaie. */
  function lost(mine: number) {
    if (mine !== turn) return;
    track = null;
    shown(false);
    void oria.call("micOpened", null);
    retry = setTimeout(() => void listen(true), RETRY);
  }

  async function listen(on: boolean): Promise<void> {
    const mine = ++turn;
    wanted = on;
    clearTimeout(retry);
    track?.stop();
    track = null;
    shown(false);
    if (!on) return;
    let opened: MediaStreamTrack;
    try {
      opened = await open();
    } catch {
      return lost(mine);
    }
    if (mine !== turn) return opened.stop();
    track = opened;
    shown(true);
    void oria.call("micOpened", opened.label);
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
    // Micro débranché : un autre prend le relais s'il y en a un.
    if (mine === turn) void listen(true);
  }
  return listen;
}
