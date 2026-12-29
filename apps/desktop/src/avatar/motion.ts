/**
 * Les mouvements d'Aira. Chaque articulation est un ressort attiré par une posture : elle accélère, dépasse un peu et se pose, et la
 * main suit l'avant-bras, qui suit le bras. Aucune image n'est jouée : tout est calculé, donc deux gestes ne se ressemblent jamais tout à fait.
 * Angles en radians, dans le sens des aiguilles d'une montre ; distances en pixels du dessin (1024 x 1536).
 * « L » et « R » désignent la gauche et la droite du dessin.
 */
import type { Mood } from "../shared/types";
import type { Mouth } from "./mouth";

/** Raideur (allers-retours par seconde) et amortissement (1 : sans rebond) de chaque articulation. */
const joints = {
  shoulderL: [1.9, 0.8], elbowL: [2.2, 0.72], wristL: [2.8, 0.6],
  shoulderR: [1.9, 0.8], elbowR: [2.2, 0.72], wristR: [2.8, 0.6],
  /** Doigts de la main levée : 0 écartés, 1 rassemblés. */
  fingers: [2.5, 0.9],
  chest: [1.6, 0.8], hipX: [1.7, 0.85], hipY: [2.6, 0.8], hipTilt: [1.7, 0.85],
  head: [1.9, 0.75], headX: [2.2, 0.85], headY: [2.4, 0.8],
  footLX: [2.6, 0.9], footLY: [3.4, 0.9], footRX: [2.6, 0.9], footRY: [3.4, 0.9],
  kneeL: [2.4, 0.9], kneeR: [2.4, 0.9],
  flap: [1.6, 0.9],
  glad: [4, 1],
} as const satisfies Record<string, readonly [number, number]>;
export type Joint = keyof typeof joints;
export type Posture = Record<Joint, number>;
const names = Object.keys(joints) as Joint[];
const still = Object.fromEntries(names.map((n) => [n, 0])) as Posture;

export interface Pose extends Posture {
  /** Bras croisés : 1 dessinés, 0 cachés. */
  crossed: number;
  /** Jupe et cheveux, en retard sur le corps. */
  skirt: number;
  hair: number;
  /** Paupières : 0 ouvertes, 1 fermées. */
  lids: number;
  mouth: Mouth;
  /** 0 quand elle se tait : sa bouche dessinée d'origine revient. */
  talk: number;
}

type Arms = Pick<Posture, "shoulderL" | "elbowL" | "wristL" | "shoulderR" | "elbowR" | "wristR" | "fingers">;
const arms = (shoulderL: number, elbowL: number, wristL: number, shoulderR: number, elbowR: number, wristR: number, fingers: number): Arms => ({
  shoulderL, elbowL, wristL, shoulderR, elbowR, wristR, fingers,
});
/** Bras ouverts, mais presque croisés : le passage vers les bras croisés dessinés ne se voit pas. */
const FOLD = arms(-0.28, -0.85, -0.1, 0.4, -1.95, -0.2, 1);
/** Main sur la hanche, l'autre bras le long du corps. */
const REST = arms(0, 0, 0, 0.12, 2.75, 0.1, 1);
const WAVE = arms(0, 0, 0, -0.28, 0.05, 0, 0);
const THINK = arms(-0.28, -0.75, 0, 0.06, -0.7, -0.25, 1);
/** Gestes de conversation, tenus une à trois secondes chacun. */
const GESTURES = [
  arms(0, 0, 0, 0.05, 0.75, 0.25, 0.35),
  arms(0, 0, 0, 0.2, -0.95, -0.1, 0.8),
  arms(0.3, 1.45, 0.4, -0.05, 0.95, 0.3, 0.2),
  arms(0, 0, 0, -0.1, 0.35, 0.1, 0.2),
  arms(0, 0, 0, 0.1, 1.5, 0.3, 0.5),
  arms(0, 0, 0, 0.15, -0.35, -0.15, 0.6),
];
/** Pas de danse, un par temps fort. */
const DANCE = [
  [arms(0, 0, 0, -1.7, 1.2, 0.2, 0), arms(0, 0, 0, -0.6, 0.85, 0.2, 0)],
  [arms(1.15, 1.75, 0.2, 0.05, 2.4, 0, 0.8), arms(0.4, 0.9, 0, -0.45, 1.3, 0.3, 0.2)],
  [arms(1.45, 1.75, 0.2, -1.9, 1.5, 0.25, 0), arms(1.4, 2.25, -0.2, -1.8, 2.1, -0.2, 0)],
  [arms(-0.2, -0.5, 0, 0.25, -0.9, 0, 0.6), arms(0.5, 1.1, 0.3, -0.4, 1.0, 0.3, 0.1)],
] as const;
const TEMPO = 112 / 60;

export interface Input {
  mood: Mood;
  /** Bouche du moment, ou null si elle se tait. */
  mouth: Mouth | null;
  look: { x: number; y: number };
  /** Rangée au bord de l'écran : elle garde les bras près du corps, sauf pour saluer. */
  docked: boolean;
  /** Mouvements réduits : elle garde la pose. */
  still?: boolean;
}

export function createMotion(random: () => number = Math.random) {
  const at = { ...still, ...FOLD };
  const speed = { ...still };
  const pose: Pose = { ...at, crossed: 1, skirt: 0, hair: 0, lids: 0, mouth: { open: 0, wide: 0 }, talk: 0 };
  const lag = { skirt: 0, hair: 0 };
  let now = 0;
  let waveUntil = 0;
  let danceFrom = 0;
  let danceUntil = 0;
  let flapUntil = 0;
  let nextFlap = 8;
  let nextBlink = 2;
  let blinkAt = -1;
  let gesture = 0;
  let gestureUntil = 0;
  let emphasis = 0;
  let talkedAt = -9;
  /** Au repos : bras croisés un moment, puis une main sur la hanche. */
  let relaxed = false;
  let restUntil = 9;
  let side = 1;
  let shiftAt = 0;
  let glance = { x: 0, y: 0, until: 4 };
  const between = (a: number, b: number) => a + random() * (b - a);

  function target(input: Input): { to: Posture; crossed: boolean } {
    const { mood, mouth, docked } = input;
    const to = { ...still };
    const wave = (hz: number, phase = 0) => Math.sin(now * hz * 2 * Math.PI + phase);
    // Le poids passe d'une jambe à l'autre, à intervalles irréguliers.
    if (now > shiftAt) {
      side = -side * between(0.6, 1.1);
      if (Math.abs(side) > 1.2) side = Math.sign(side);
      shiftAt = now + between(4, 8);
    }
    if (now > glance.until) glance = random() < 0.5 ? { x: 0, y: 0, until: now + between(2, 5) } : { x: between(-0.6, 0.6), y: between(-0.3, 0.3), until: now + between(0.8, 2) };
    to.hipX = side * 9 + wave(0.11) * 2;
    to.hipTilt = side * 0.022;
    to.hipY = Math.abs(side) * 2;
    to.chest = -side * 0.026 + wave(0.13, 1) * 0.008;
    to.kneeL = side > 0 ? 7 : 0;
    to.kneeR = side < 0 ? 7 : 0;
    to.head = side * 0.022 + wave(0.09, 2) * 0.012 + (input.look.x + glance.x * 0.5) * 0.04;
    to.headX = (input.look.x + glance.x) * 7;
    to.headY = (input.look.y + glance.y) * 5;
    to.flap = now < flapUntil ? 1 : 0;
    to.glad = mood === "joie" && mouth === null ? 1 : 0;
    if (input.still) return { to: { ...still, ...FOLD, glad: to.glad }, crossed: true };
    let crossed = false;

    if (now < waveUntil) {
      Object.assign(to, WAVE);
      const beat = Math.sin((waveUntil - now) * 2 * Math.PI * 1.7);
      to.elbowR += beat * 0.24;
      to.wristR += Math.sin((waveUntil - now) * 2 * Math.PI * 1.7 + 0.9) * 0.2;
      to.head += 0.07;
      to.flap = 1;
      if (!docked) to.hipX -= 5;
    } else if (now < danceUntil && !docked) {
      const beat = (now - danceFrom) * TEMPO;
      const swing = Math.sin(beat * Math.PI);
      const step = Math.floor(beat / 4) % DANCE.length;
      const [a, b] = DANCE[step]!;
      Object.assign(to, Math.floor(beat) % 2 ? b : a);
      // Les hanches vont d'un côté à l'autre, le buste compense, les genoux amortissent chaque temps.
      to.hipX = swing * 34;
      to.hipTilt = swing * 0.075;
      to.chest = -swing * 0.11;
      to.hipY = 10 + Math.cos(beat * 2 * Math.PI) * 11;
      to.head = swing * 0.09 + Math.sin(beat * Math.PI * 0.5) * 0.04;
      to.headX = swing * 6;
      to.headY = Math.cos(beat * 2 * Math.PI) * 4;
      const lift = Math.max(0, Math.sin(beat * Math.PI));
      const other = Math.max(0, -Math.sin(beat * Math.PI));
      to.footLY = -46 * lift;
      to.footLX = -14 * lift;
      to.kneeL = 8 + 30 * lift;
      to.footRY = -46 * other;
      to.footRX = 20 * other;
      to.kneeR = 8 + 30 * other;
      to.glad = mouth === null && step === 2 ? 1 : 0;
    } else if (mouth !== null || now - talkedAt < 0.9) {
      if (mouth !== null) talkedAt = now;
      if (now > gestureUntil) {
        gesture = (gesture + 1 + Math.floor(random() * (GESTURES.length - 1))) % GESTURES.length;
        gestureUntil = now + between(1.3, 2.8);
      }
      // Les syllabes fortes portent la main et la tête.
      emphasis += ((mouth?.open ?? 0) - emphasis) * 0.12;
      if (docked) {
        crossed = true;
        Object.assign(to, FOLD);
      } else {
        Object.assign(to, GESTURES[gesture]!);
        to.elbowR += wave(0.55) * 0.07 - emphasis * 0.16;
        to.shoulderR -= emphasis * 0.06;
        to.wristR += wave(0.7, 1) * 0.09;
        to.elbowL += to.elbowL > 0.3 ? wave(0.5, 2) * 0.07 + emphasis * 0.12 : 0;
      }
      to.head += wave(0.43) * 0.03 + wave(0.29, 1) * 0.02;
      to.headY += emphasis * 5;
      to.chest += wave(0.23) * 0.012;
    } else if (mood === "pense" && !docked) {
      Object.assign(to, THINK);
      to.head += 0.05;
      to.headX -= 3;
      to.headY -= 3;
      to.wristR += wave(0.6) * 0.07;
    } else {
      if (now > restUntil) {
        relaxed = !relaxed;
        restUntil = now + (relaxed ? between(9, 18) : between(12, 26));
      }
      crossed = docked || !relaxed;
      Object.assign(to, crossed ? FOLD : REST);
      if (!crossed) {
        to.elbowR += wave(0.17) * 0.05 + side * 0.03;
        to.wristR += wave(0.17, -1) * 0.06;
      }
    }
    if (mood === "desolee") {
      to.headY += 5;
      to.head -= 0.03;
    }
    return { to, crossed };
  }

  function step(dt: number, input: Input) {
    now += dt;
    if (now > nextFlap) {
      flapUntil = now + 0.9;
      nextFlap = now + between(14, 40);
    }
    const { to, crossed } = target(input);
    // Vers les bras croisés dessinés : seulement quand les bras articulés sont au même endroit.
    const near = Math.abs(at.elbowR - FOLD.elbowR) < 0.22 && Math.abs(at.elbowL - FOLD.elbowL) < 0.22 && Math.abs(at.shoulderR - FOLD.shoulderR) < 0.15;
    pose.crossed = Math.min(1, Math.max(0, pose.crossed + ((crossed && near ? 1 : -1) * dt) / 0.13));
    const before = at.hipX;
    const turned = at.head;
    for (const n of names) {
      // Tant que les bras croisés sont visibles, les bras articulés les attendent dessous.
      const goal = pose.crossed > 0.5 && n in FOLD ? FOLD[n as keyof Arms] : to[n];
      const [hz, damping] = joints[n];
      const w = hz * 2 * Math.PI;
      speed[n] += ((goal - at[n]) * w * w - 2 * damping * w * speed[n]) * dt;
      at[n] += speed[n] * dt;
    }
    for (const [n, push, hz, damping] of [["skirt", (at.hipX - before) / dt, 1.1, 0.35], ["hair", ((at.head - turned) / dt) * 90 + ((at.hipX - before) / dt) * 0.3, 1.5, 0.3]] as const) {
      const w = hz * 2 * Math.PI;
      lag[n] += ((-push * 0.12 - pose[n]) * w * w - 2 * damping * w * lag[n]) * dt;
      pose[n] += lag[n] * dt;
    }
  }

  /** Une paupière descend vite, reste close un instant et remonte plus doucement. */
  function lids(): number {
    if (now > nextBlink) {
      blinkAt = now;
      nextBlink = now + (random() < 0.18 ? 0.32 : between(2, 6));
    }
    const t = now - blinkAt;
    return t < 0.07 ? t / 0.07 : t < 0.11 ? 1 : t < 0.25 ? 1 - ((t - 0.11) / 0.14) ** 0.7 : 0;
  }

  return {
    pose,
    get time() {
      return now;
    },
    get dancing() {
      return now < danceUntil;
    },
    /** En mouvement ample : l'écran est rafraîchi plus souvent. */
    get lively() {
      return now < waveUntil + 1 || now < danceUntil + 1 || now - talkedAt < 1.5 || now < flapUntil + 0.5 || (pose.crossed > 0 && pose.crossed < 1) || (Object.keys(FOLD) as (keyof Arms)[]).some((n) => Math.abs(speed[n]) > 0.25);
    },
    wave: (seconds = 2.6) => void (waveUntil = now + seconds),
    dance(seconds = 12) {
      danceFrom = now;
      // Elle finit sur la mesure.
      danceUntil = now + Math.ceil((seconds * TEMPO) / 4) * (4 / TEMPO);
      flapUntil = now + 1;
    },
    rest: () => void (danceUntil = 0),
    flap: () => void (flapUntil = now + 1.2),
    update(dt: number, input: Input) {
      const steps = Math.max(1, Math.ceil(Math.min(dt, 0.1) * 120));
      for (let i = 0; i < steps; i++) step(Math.min(dt, 0.1) / steps, input);
      Object.assign(pose, at);
      pose.lids = lids();
      const { mouth } = input;
      const follow = 1 - Math.exp(-dt * 40);
      pose.mouth.open += ((mouth?.open ?? 0) - pose.mouth.open) * follow;
      pose.mouth.wide += ((mouth?.wide ?? 0) - pose.mouth.wide) * follow;
      pose.talk += ((mouth ? 1 : 0) - pose.talk) * (1 - Math.exp(-dt * 14));
      return pose;
    },
  };
}
