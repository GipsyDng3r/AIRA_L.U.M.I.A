/**
 * Volume propre à la voix, de 0,2 à 2. Jusqu'à 1, un simple réglage. Au-delà, les passages forts sont retenus pendant que tout
 * monte : elle s'entend nettement mieux (7 à 9 dB de plus à 2), sans saturer.
 */
export function createLoudness(audio: BaseAudioContext) {
  const plain = new GainNode(audio);
  const [push, press, level] = [
    new GainNode(audio, { gain: 0 }),
    new DynamicsCompressorNode(audio, { threshold: -14, ratio: 12, knee: 6, attack: 0.002, release: 0.12 }),
    new GainNode(audio),
  ];
  const input = new GainNode(audio);
  input.connect(plain).connect(audio.destination);
  input.connect(push).connect(press).connect(level).connect(audio.destination);
  return {
    input,
    set(volume: number) {
      const at = audio.currentTime;
      const more = volume > 1;
      plain.gain.setTargetAtTime(more ? 0 : volume, at, 0.02);
      push.gain.setTargetAtTime(more ? 1 + (volume - 1) * 2 : 0, at, 0.02);
      // Le compresseur remonte le son de lui-même : on rattrape cet écart, pour partir du niveau normal.
      level.gain.setTargetAtTime(more ? 0.6 ** (2 - volume) : 1, at, 0.02);
    },
  };
}
