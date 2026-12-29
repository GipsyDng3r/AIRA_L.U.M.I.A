/** Forme de la bouche : ouverture, et largeur de -1 (« ou ») à 1 (« i »). */
export interface Mouth {
  open: number;
  wide: number;
}
const STEP = 0.01;

/**
 * Suit la voix toutes les 10 ms. L'ouverture vient de la force du son ; la largeur, du partage entre graves et aigus :
 * un « ou » est sourd, un « i » est clair. Un « s » ou un « f », presque sans graves, garde les dents serrées.
 */
export function mouthTrack(samples: Float32Array, rate: number): Mouth[] {
  const size = Math.max(1, Math.round(rate * STEP));
  const pole = (hz: number) => 1 - Math.exp((-2 * Math.PI * hz) / rate);
  const [kLow, kMid] = [pole(700), pole(2600)];
  let low = 0;
  let mid = 0;
  const bands: [number, number, number][] = [];
  for (let i = 0; i < samples.length; i += size) {
    const sum: [number, number, number] = [0, 0, 0];
    const end = Math.min(samples.length, i + size);
    for (let j = i; j < end; j++) {
      const s = samples[j]!;
      low += (s - low) * kLow;
      mid += (s - mid) * kMid;
      sum[0] += low ** 2;
      sum[1] += (mid - low) ** 2;
      sum[2] += (s - mid) ** 2;
    }
    bands.push(sum.map((v) => Math.sqrt(v / (end - i))) as [number, number, number]);
  }
  const force = bands.map(([l, m, h]) => l + m * 0.9 + h * 0.15);
  const loud = force.toSorted((a, b) => a - b)[Math.floor(force.length * 0.92)] || 1;
  const raw = bands.map(([l, m, h], i) => {
    const level = Math.min(1, Math.max(0, force[i]! / loud - 0.1) / 0.85);
    const hiss = h > (l + m) * 1.1 ? 0.35 : 1;
    const bright = m / (l + m + 1e-6);
    return { open: level ** 0.8 * hiss, wide: level < 0.04 ? 0 : Math.max(-1, Math.min(1, (bright - 0.36) * 4.5)) };
  });
  // Lissage dans les deux sens : la bouche s'ouvre un peu avant le son, comme une vraie, et se referme plus lentement.
  const smooth = (key: keyof Mouth, up: number, down: number) => {
    const values = raw.map((m) => m[key]);
    let v = 0;
    for (let i = 0; i < values.length; i++) values[i] = v += (values[i]! - v) * (values[i]! > v ? up : down);
    v = 0;
    for (let i = values.length; i--; ) values[i] = v += (values[i]! - v) * 0.3;
    return values;
  };
  const [open, wide] = [smooth("open", 0.5, 0.2), smooth("wide", 0.12, 0.12)];
  return open.map((o, i) => ({ open: Math.min(1, o * 1.15), wide: wide[i]! }));
}

export function mouthAt(track: Mouth[], seconds: number): Mouth {
  const at = seconds / STEP;
  const a = track[Math.floor(at)];
  const b = track[Math.floor(at) + 1] ?? { open: 0, wide: 0 };
  if (!a) return { open: 0, wide: 0 };
  const share = at % 1;
  return { open: a.open + (b.open - a.open) * share, wide: a.wide + (b.wide - a.wide) * share };
}
