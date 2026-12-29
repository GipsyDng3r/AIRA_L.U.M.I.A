/**
 * Le visage, redessiné à chaque image sur la peau d'origine : paupières qui descendent, sourcils et bouche aux formes continues.
 * Repère : le carré FACE du dessin, en 560 x 560.
 */
import type { Pose } from "./motion";

/** Place du visage dans le dessin : FACE dans infrastructure/illustrations/decoupe.py. */
export const FACE = { x: 383.6, y: 126.8, side: 296.4 };
const SIZE = 560;
const LASH = "#3a1f22";

/** Chaque œil : le cadre qui l'entoure, le bas de la paupière et son inclinaison, puis les deux coins de l'œil. */
const EYES = [
  { box: [134, 322, 112, 92], x: 194, y: 392, tilt: 0.12, half: 41 },
  { box: [268, 288, 114, 90], x: 326, y: 357, tilt: -0.3, half: 41 },
] as const;
const MOUTH = { x: 281, y: 440, tilt: -0.195, box: [240, 416, 84, 56] } as const;
const clamp = (v: number, low = 0, high = 1) => Math.min(high, Math.max(low, v));

export function createFace(source: HTMLImageElement) {
  const canvas = Object.assign(document.createElement("canvas"), { width: SIZE, height: SIZE });
  const pen = canvas.getContext("2d")!;
  /** Un morceau de l'image : la peau nue à gauche, les yeux seuls à droite. */
  const stamp = ([x, y, w, h]: readonly [number, number, number, number], eyes = false) => pen.drawImage(source, x + (eyes ? SIZE : 0), y, w, h, x, y, w, h);

  /** Trait effilé aux deux bouts, comme à la plume. */
  function stroke(x0: number, y0: number, cx: number, cy: number, x1: number, y1: number, width: number, colour: string) {
    pen.fillStyle = colour;
    pen.beginPath();
    pen.moveTo(x0, y0);
    pen.quadraticCurveTo(cx, cy - width, x1, y1);
    pen.quadraticCurveTo(cx, cy + width, x0, y0);
    pen.fill();
  }

  function eye(e: (typeof EYES)[number], shut: number, glad: number) {
    if (shut < 0.02) return;
    stamp(e.box);
    pen.save();
    pen.translate(e.x, e.y);
    pen.rotate(e.tilt);
    const line = clamp((shut - 0.72) / 0.2);
    if (line < 1) {
      // L'œil d'origine s'écrase vers la paupière du bas : l'iris disparaît sous les cils.
      pen.save();
      pen.globalAlpha = 1 - line;
      pen.scale(1, 1 - shut * 0.9);
      pen.rotate(-e.tilt);
      pen.translate(-e.x, -e.y);
      stamp(e.box, true);
      pen.restore();
    }
    if (line > 0) {
      pen.globalAlpha = line;
      // Fermé, l'œil dessine un arc vers le bas ; rieur, vers le haut.
      const bend = 13 - glad * 34;
      const rise = -9 + glad * 4;
      stroke(-e.half, rise, 0, rise + bend, e.half, rise, 5.2, LASH);
      const out = e.x < SIZE / 2 ? -1 : 1;
      stroke(out * (e.half - 3), rise, out * (e.half + 3), rise + 1, out * (e.half + 7), rise + (glad > 0.5 ? 3 : -3), 2.4, LASH);
    }
    pen.restore();
  }

  function mouth({ mouth: { open, wide }, talk, mood }: Pose & { mood: string }) {
    const sad = mood === "desolee";
    const shown = clamp(talk * 1.6);
    if (shown < 0.02 && !sad) return;
    pen.save();
    pen.globalAlpha = sad ? 1 : shown;
    stamp(MOUTH.box);
    pen.translate(MOUTH.x, MOUTH.y);
    pen.rotate(MOUTH.tilt);
    // Un « i » étire la bouche, un « ou » l'arrondit ; grande ouverte, elle se resserre un peu.
    const half = clamp(19 + wide * 5 - open * 2.5, 13, 24);
    const drop = open * (17 - wide * 3);
    const corner = sad ? 2.5 : -1.5 - Math.max(0, wide) * 1.2;
    const top = 2.2 - open * 3.4 - (sad ? 5 : 0);
    const low = top + drop;
    if (drop > 1.1) {
      const lips = new Path2D();
      lips.moveTo(-half, corner);
      lips.bezierCurveTo(-half * 0.45, top - 0.5, half * 0.45, top - 0.5, half, corner);
      const round = half * (0.86 - Math.min(0, wide) * 0.2);
      lips.bezierCurveTo(round, low + drop * 0.42, -round, low + drop * 0.42, -half, corner);
      const inside = pen.createLinearGradient(0, top, 0, low + drop * 0.3);
      inside.addColorStop(0, "#6b2430");
      inside.addColorStop(1, "#a8474f");
      pen.save();
      pen.clip(lips);
      pen.fillStyle = inside;
      pen.fillRect(-30, -20, 60, 60);
      pen.fillStyle = "#e08a86"; // langue
      pen.beginPath();
      pen.ellipse(1, low + drop * 0.42, half * 0.62, drop * 0.52, 0, 0, 7);
      pen.fill();
      if (drop > 5) {
        pen.fillStyle = "#fff6f2"; // dents du haut
        pen.globalAlpha *= clamp((drop - 5) / 3);
        pen.beginPath();
        pen.ellipse(0, top - 1.5, half * 0.8, 1.6 + drop * 0.17, 0, 0, 7);
        pen.fill();
      }
      pen.restore();
      pen.strokeStyle = "#8a4540";
      pen.lineWidth = 1.5;
      pen.lineJoin = "round";
      pen.stroke(lips);
    }
    // Lèvre du haut, plus marquée aux coins, comme dans le dessin.
    stroke(-half - 1, corner, 0, top * 1.6 - corner * 0.6, half + 1, corner, sad ? 1.9 : drop > 1.1 ? 1.3 : 1.0, "#6d352f");
    for (const s of sad ? [] : [-1, 1]) {
      pen.fillStyle = "#5a2a28";
      pen.beginPath();
      pen.ellipse(s * half, corner, 2.3, 1.1, s * -0.35, 0, 7);
      pen.fill();
    }
    pen.restore();
  }

  let shown = "";
  return {
    canvas,
    /** Vrai si le visage a changé. */
    draw(pose: Pose & { mood: string }): boolean {
      const glad = clamp(pose.glad);
      const shut = Math.max(pose.lids, glad);
      const key = [shut, glad, pose.talk, pose.talk > 0.01 ? pose.mouth.open : 0, pose.talk > 0.01 ? pose.mouth.wide : 0].map((v) => v.toFixed(2)).join() + pose.mood;
      if (key === shown) return false;
      shown = key;
      pen.clearRect(0, 0, SIZE, SIZE);
      for (const e of EYES) eye(e, shut, glad);
      mouth(pose);
      return true;
    },
  };
}
