/**
 * Anime le dessin d'Aira sans le redessiner : une grille souple posée sur l'image respire, tourne la tête, bat des ailes,
 * balance les mèches et les voiles. Les expressions du site se posent sur le visage, les anneaux sont calculés.
 */
import boucheGrimace from "../../../web/src/assets/aira/bouche-grimace.webp";
import boucheMi from "../../../web/src/assets/aira/bouche-mi.webp";
import boucheOuverte from "../../../web/src/assets/aira/bouche-ouverte.webp";
import bouchePense from "../../../web/src/assets/aira/bouche-pense.webp";
import sourcilsHauts from "../../../web/src/assets/aira/sourcils-hauts.webp";
import sourcilsTristes from "../../../web/src/assets/aira/sourcils-tristes.webp";
import yeuxClos from "../../../web/src/assets/aira/yeux-clos.webp";
import yeuxRieurs from "../../../web/src/assets/aira/yeux-rieurs.webp";
import ailes from "../assets/ailes.webp";
import pluieLeve from "../assets/pluie-leve.webp";
import pluieRepos from "../assets/pluie-repos.webp";
import pluie from "../assets/pluie.webp";
import robeLeve from "../assets/robe-leve.webp";
import robeRepos from "../assets/robe-repos.webp";
import robe from "../assets/robe.webp";
import soleil from "../assets/soleil.webp";
import type { Mood, Outfit } from "../shared/types";

const W = 1024;
const H = 1536;
const FACE = 560;
/** Calques, du fond vers l'avant. Le bras est dessiné deux fois, au repos et levé : il passe de l'un à l'autre en chemin. */
const [BACK, WINGS, SKIRT, REST, RAISED, BODY, FRONT] = [0, 1, 2, 3, 4, 5, 6];

const vertex = `
attribute vec2 p; varying vec2 uv;
uniform mediump int part; uniform float t, split, wave, talk, arm, flap, flip, slide, lean; uniform vec2 look;
const vec2 shoulder = vec2(612., 384.);
vec2 turn(vec2 q, vec2 c, float a) { q -= c; return c + vec2(q.x * cos(a) - q.y * sin(a), q.x * sin(a) + q.y * cos(a)); }
void main() {
  uv = p / vec2(${W}., ${H}.);
  vec2 q = p, o = p;
  bool ring = part == ${BACK} || part == ${FRONT};
  if (part == ${REST}) {
    float fore = smoothstep(-30., 50., dot(p - vec2(664., 585.), vec2(.66, .75)));
    q = turn(q, vec2(664., 585.), fore * (sin(t * 1.3 - .6) * .035 - min(arm, .5) * 1.7 - talk * .07 * sin(t * 2.6)));
    q = turn(q, shoulder, -min(arm, .5) * .5 + sin(t * 1.3) * .012);
    o = shoulder;
  }
  if (part == ${RAISED}) {
    float fore = smoothstep(-30., 40., dot(p - vec2(730., 305.), vec2(.35, -.94)));
    q = turn(q, vec2(730., 305.), fore * (wave * sin(t * 9.) * .2 + (1. - arm) * .7));
    q = turn(q, shoulder, (1. - arm) * 1.5 + sin(t * 1.3) * .012);
    o = shoulder;
  }
  if (part == ${WINGS}) {
    // Chaque aile tourne autour de sa racine, le bout suit avec du retard.
    float side = p.x < 525. ? -1. : 1.;
    vec2 root = vec2(525. + side * 50., 500.);
    float far = length(p - root);
    float beat = sin(t * 1.15 - far * .0022) * .022 + flap * (sin(t * 10. - far * .004) * .1 - .05);
    q.x = root.x + (q.x - root.x) * (1. - .03 * sin(t * 1.15 - .5) - flap * .07 * (1. + sin(t * 10. + 1.)));
    q = turn(q, root, side * beat * smoothstep(0., 260., far));
    o = root;
  }
  if (!ring) {
    // Respiration : le buste se soulève, les pieds ne bougent pas.
    float breath = sin(t * 1.7);
    q.y -= breath * 3.6 * (1. - smoothstep(420., 930., o.y));
    q.x += (o.x - 545.) * .006 * breath * exp(-pow((o.y - 470.) / 120., 2.)) * (1. - smoothstep(80., 150., abs(o.x - 545.)));
    // Balancement léger du corps entier autour des pieds.
    q.x += sin(t * .62) * 6. * (1. - smoothstep(250., 1410., o.y));
  }
  if (part == ${BODY}) {
    // La tête suit la souris et accompagne la parole.
    float head = 1. - smoothstep(.8, 1.4, length((p - vec2(512., 232.)) / vec2(175., 140.)));
    float nod = sin(t * .9) * .013 + look.x * .035 + talk * sin(t * 5.3) * .014;
    q = mix(q, turn(q, vec2(512., 360.), nod), head);
    q += head * vec2(look.x * 6., look.y * 5. + talk * sin(t * 7.) * 1.8);
    // Mèches : la longue à gauche, celle de droite, et les rubans.
    float lock = smoothstep(265., 385., p.y) * smoothstep(350., 385., p.x) * (1. - smoothstep(425., 455., p.x)) * (1. - smoothstep(390., 420., p.y));
    q.x += lock * (sin(t * 1.7 - .8) * 7. - look.x * 4.);
    float ribbon = smoothstep(195., 235., p.y) * (1. - smoothstep(245., 270., p.y)) * smoothstep(100., 125., abs(p.x - 512.));
    q.x += ribbon * sin(t * 2.1 + p.x) * 2.5;
  }
  if (part == ${SKIRT}) {
    // Volants et voiles, d'autant plus libres qu'ils sont loin des jambes.
    float low = clamp((p.y - 850.) / 350., 0., 1.);
    float free = max(1. - smoothstep(-70., -8., p.x - mix(385., 312., low)), smoothstep(8., 70., p.x - mix(645., 685., low)));
    float veil = smoothstep(max(700., split), 1050., p.y) * free * (1. - smoothstep(1190., 1250., p.y));
    q += veil * vec2(sin(t * 1.25 + p.y * .008) * 13., sin(t * 1.6 + p.x * .01) * 7.);
  }
  // Rangée au bord de l'écran, elle se penche ; à droite, elle se retourne pour garder la main du côté libre.
  q = turn(q, vec2(${W / 2}., ${H}.), lean);
  q.x = ${W / 2}. + (q.x - ${W / 2}.) * flip + slide * ${W}.;
  gl_Position = vec4(q.x / ${W}. * 2. - 1., 1. - q.y / ${H}. * 2., 0., 1.);
}`;

const fragment = `
precision highp float;
varying vec2 uv; uniform sampler2D layer, face; uniform float t, energy, spin, alert, arm, split; uniform mediump int part;

/** Un anneau de lumière vu de biais : c son centre, r ses demi-axes, a son inclinaison. Sa moitié basse passe devant Aira. */
vec4 ring(vec2 p, vec2 c, vec2 r, float a, vec3 from, vec3 to, float way) {
  p -= c;
  vec2 q = vec2(p.x * cos(a) + p.y * sin(a), p.y * cos(a) - p.x * sin(a));
  bool front = q.y > 0.;
  if (front != (part == ${FRONT})) return vec4(0.);
  float f = length(q / r);
  float d = abs(f * (f - 1.) / length(q / (r * r)));
  float near = clamp(q.y / r.y, -1., 1.); // -1 au plus loin, 1 au plus près
  float size = 1. + near * .3;
  float at = atan(q.y / r.y, q.x / r.x) / 6.2832;
  // La lumière court le long de l'anneau. Pendant une recherche, deux comètes en font le tour.
  float run = .5 + .5 * sin(t * 2. * way + at * 12.566);
  vec2 behind = fract(vec2(-way * at + t * .75, -way * at + t * .75 + .5));
  vec2 trail = pow(1. - behind, vec2(4., 7.)) * smoothstep(0., .04, behind);
  float comet = max(trail.x, trail.y * .7);
  float beat = pow(.5 + .5 * sin(t * 5.), 3.); // une nouvelle à lire : tout bat ensemble
  float power = (.5 + energy * .45 * run) * (1. - .55 * spin) * (.75 + .25 * near) + spin * comet * 1.5 + alert * beat * .9;
  vec3 color = mix(from, to, smoothstep(-.8, .8, p.x / r.x)) + alert * beat * .15;
  float core = 1. - smoothstep(2.8 * size, 5. * size + power, d);
  float glow = exp(-d / (9. * size + 6. * power)) * .62 + exp(-d / 30.) * .12;
  float light = clamp(core * (.55 + power * .5) + glow * power, 0., 1.);
  return vec4(mix(color, vec3(1.), core * clamp(.35 + power * .5, 0., .95)) * light, light);
}

void main() {
  if (part == ${BACK} || part == ${FRONT}) {
    vec2 p = uv * vec2(${W}., ${H}.);
    vec4 one = ring(p, vec2(512., 640.), vec2(570., 128. + sin(t * .5) * 12.), .75 + sin(t * .37) * .035, vec3(.3, .62, 1.), vec3(.72, .32, 1.), 1.);
    vec4 two = ring(p, vec2(518., 596.), vec2(490., 112. + sin(t * .43 + 2.) * 12.), -.53 + sin(t * .41 + 1.) * .035, vec3(.36, .7, 1.), vec3(.95, .42, .92), -1.);
    gl_FragColor = one + two * (1. - one.a);
    return;
  }
  vec4 c = texture2D(layer, uv);
  float y = uv.y * ${H}.;
  if (part == ${SKIRT}) c *= step(split, y);
  if (part == ${BODY}) {
    c *= 1. - step(split, y);
    // Cadrage de la tête : HEAD dans infrastructure/illustrations/expressions.py.
    vec2 h = (uv * vec2(${W}., ${H}.) - vec2(338.8, 89.96)) / 322.3;
    if (h.x > 0. && h.x < 1. && h.y > 0. && h.y < 1.) { vec4 f = texture2D(face, h); c = vec4(f.rgb * c.a + c.rgb * (1. - f.a), c.a); }
  }
  if (part == ${REST}) c *= 1. - smoothstep(.44, .54, arm);
  if (part == ${RAISED}) c *= smoothstep(.38, .48, arm);
  gl_FragColor = c;
}`;

const expressions: Record<Mood, string[]> = {
  calme: [], pense: [bouchePense, sourcilsHauts], joie: [yeuxRieurs, sourcilsHauts], desolee: [boucheGrimace, sourcilsTristes],
};
export type Mouth = "ouverte" | "mi" | "fermee";
export interface Pose {
  mood: Mood;
  blink: boolean;
  /** Bouche pendant la parole ; null quand elle se tait. */
  mouth: Mouth | null;
  look: { x: number; y: number };
  /** Bras : 0 le long du corps, 1 levé. */
  arm: number;
  /** Salut de la main, de 0 à 1. */
  wave: number;
  /** Anneaux : recherche en cours, et nouvelle à lire, de 0 à 1. */
  spin: number;
  alert: number;
  /** Battement d'ailes vif, de 0 à 1. */
  flap: number;
  /** Rangement : retournement (1 ou -1), décalage en largeurs de fenêtre, inclinaison en radians. */
  flip: number;
  slide: number;
  lean: number;
  talk: number;
}

/** Corps sans le bras gauche, bras au repos, bras levé. Sous `split`, le bras passe devant la tenue. */
const outfits: Record<Outfit, { images: [string, string, string]; split: number }> = {
  grise: { images: [robe, robeRepos, robeLeve], split: 545 },
  soleil: { images: [soleil, robeRepos, robeLeve], split: 700 },
  pluie: { images: [pluie, pluieRepos, pluieLeve], split: 830 },
};

const load = async (src: string) => {
  const img = new Image();
  img.src = src;
  await img.decode();
  return img;
};

export async function createStage(canvas: HTMLCanvasElement) {
  const layers = [boucheOuverte, boucheMi, yeuxClos, ...new Set(Object.values(expressions).flat())];
  const [wings, ...faces] = await Promise.all([ailes, ...layers].map(load));
  const picture = new Map(layers.map((src, i) => [src, faces[i]!]));

  const gl = canvas.getContext("webgl", { alpha: true, premultipliedAlpha: true, antialias: true });
  if (!gl) throw new Error("WebGL indisponible");
  // Carte graphique réinitialisée (veille, pilote mis à jour) : on repart d'une page neuve.
  canvas.addEventListener("webglcontextlost", () => window.setTimeout(() => location.reload(), 1000));
  const program = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, source);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? "shader");
    gl.attachShader(program, s);
  }
  gl.bindAttribLocation(program, 0, "p");
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) ?? "programme");
  gl.useProgram(program);
  const at = (name: string) => gl.getUniformLocation(program, name);
  const numbers = ["arm", "wave", "talk", "flap", "spin", "alert", "flip", "slide", "lean"] as const;
  const u = Object.fromEntries(["t", "look", "energy", "layer", "part", "split", ...numbers].map((name) => [name, at(name)]));

  // Grille de 52 x 78 cases.
  const [cols, rows] = [52, 78];
  const points: number[] = [];
  const index: number[] = [];
  for (let y = 0; y <= rows; y++) for (let x = 0; x <= cols; x++) points.push((x / cols) * W, (y / rows) * H);
  for (let y = 0; y < rows; y++)
    for (let x = 0; x < cols; x++) {
      const a = y * (cols + 1) + x;
      index.push(a, a + 1, a + cols + 1, a + 1, a + cols + 2, a + cols + 1);
    }
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(points), gl.STATIC_DRAW);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(index), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  const texture = (unit: number, name: string, source?: TexImageSource) => {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    for (const [k, v] of [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_MIN_FILTER, gl.LINEAR]] as const)
      gl.texParameteri(gl.TEXTURE_2D, k, v);
    if (source) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    if (name) gl.uniform1i(at(name), unit);
  };
  const face = Object.assign(document.createElement("canvas"), { width: FACE, height: FACE });
  const pen = face.getContext("2d")!;
  texture(0, "layer"); // corps
  texture(1, "", wings);
  texture(2, "face", face);
  texture(3, ""); // bras au repos
  texture(4, ""); // bras levé
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

  // Silhouette réduite, pour savoir si la souris touche Aira ou le vide autour d'elle.
  const small = Object.assign(document.createElement("canvas"), { width: W / 4, height: H / 4 });
  const smallPen = small.getContext("2d", { willReadFrequently: true })!;
  let alpha: Uint8ClampedArray;
  let worn: Outfit | null = null;

  async function wear(outfit: Outfit) {
    if (outfit === worn) return;
    worn = outfit;
    const { images, split } = outfits[outfit];
    const [body, rest, raised] = (await Promise.all(images.map(load))) as [HTMLImageElement, HTMLImageElement, HTMLImageElement];
    if (worn !== outfit) return; // changée entre-temps
    for (const [unit, image] of [[0, body], [3, rest], [4, raised]] as const) {
      gl!.activeTexture(gl!.TEXTURE0 + unit);
      gl!.texImage2D(gl!.TEXTURE_2D, 0, gl!.RGBA, gl!.RGBA, gl!.UNSIGNED_BYTE, image);
    }
    gl!.uniform1f(u.split!, split);
    smallPen.clearRect(0, 0, small.width, small.height);
    for (const image of [wings!, body, rest]) smallPen.drawImage(image, 0, 0, small.width, small.height);
    alpha = smallPen.getImageData(0, 0, small.width, small.height).data;
  }
  await wear("grise");

  let shown = "";
  let place = { flip: 1, slide: 0, lean: 0 };
  return {
    wear,
    /** x et y vont de 0 à 1 dans la fenêtre. */
    touches(x: number, y: number): boolean {
      // Le chemin inverse du dessin : décalage, retournement, puis inclinaison.
      const dx = ((x - place.slide - 0.5) / (place.flip || 1)) * W;
      const dy = (y - 1) * H;
      const [c, s] = [Math.cos(-place.lean), Math.sin(-place.lean)];
      const px = Math.floor((dx * c - dy * s + W / 2) / 4);
      const py = Math.floor((dx * s + dy * c + H) / 4);
      return px >= 0 && py >= 0 && px < small.width && py < small.height && alpha[(py * small.width + px) * 4 + 3]! > 60;
    },
    draw(t: number, pose: Pose) {
      const { mood, blink, mouth } = pose;
      place = { flip: pose.flip, slide: pose.slide, lean: pose.lean };
      const talking = mouth !== null && mood !== "desolee" ? (mouth === "mi" ? boucheMi : mouth === "ouverte" ? boucheOuverte : null) : undefined;
      const sources = [
        // Une bouche qui parle remplace celle de l'humeur.
        ...expressions[mood].filter((src) => mouth === null || mood === "desolee" || src !== bouchePense),
        ...(talking ? [talking] : []),
        ...(blink && mood !== "joie" ? [yeuxClos] : []),
      ];
      const key = `:${sources.map((s) => layers.indexOf(s)).join()}`;
      if (key !== shown) {
        shown = key;
        pen.clearRect(0, 0, FACE, FACE);
        for (const src of sources) pen.drawImage(picture.get(src)!, 0, 0, FACE, FACE);
        gl.activeTexture(gl.TEXTURE2);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, face);
      }
      const ratio = window.devicePixelRatio;
      const [w, h] = [Math.round(canvas.clientWidth * ratio), Math.round(canvas.clientHeight * ratio)];
      if (canvas.width !== w || canvas.height !== h) [canvas.width, canvas.height] = [w, h];
      gl.viewport(0, 0, w, h);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.uniform1f(u.t!, t);
      for (const name of numbers) gl.uniform1f(u[name]!, pose[name]);
      gl.uniform2f(u.look!, pose.look.x * Math.sign(pose.flip || 1), pose.look.y);
      gl.uniform1f(u.energy!, mood === "pense" ? 1.3 : mood === "desolee" ? 0.3 : 0.7);
      // Le bras passe derrière le buste et devant la jupe.
      for (const [part, unit] of [[BACK, 0], [WINGS, 1], [SKIRT, 0], [REST, 3], [RAISED, 4], [BODY, 0], [FRONT, 0]] as const) {
        gl.uniform1i(u.part!, part);
        gl.uniform1i(u.layer!, unit);
        gl.drawElements(gl.TRIANGLES, index.length, gl.UNSIGNED_SHORT, 0);
      }
    },
  };
}
