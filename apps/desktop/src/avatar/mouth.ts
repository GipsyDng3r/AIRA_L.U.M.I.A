import type { Mouth } from "./stage";

const STEP = 0.07;

/** Ouverture de la bouche toutes les 70 ms, d'après la force du son. */
export function mouthTrack(samples: Float32Array, rate: number): Mouth[] {
  const size = Math.round(rate * STEP);
  const levels: number[] = [];
  for (let i = 0; i < samples.length; i += size) {
    let sum = 0;
    const end = Math.min(samples.length, i + size);
    for (let j = i; j < end; j++) sum += samples[j]! ** 2;
    levels.push(Math.sqrt(sum / (end - i)));
  }
  const loud = levels.toSorted((a, b) => a - b)[Math.floor(levels.length * 0.9)] || 1;
  return levels.map((l) => (l > loud * 0.62 ? "ouverte" : l > loud * 0.22 ? "mi" : "fermee"));
}
export const mouthAt = (track: Mouth[], seconds: number): Mouth => track[Math.floor(seconds / STEP)] ?? "fermee";
