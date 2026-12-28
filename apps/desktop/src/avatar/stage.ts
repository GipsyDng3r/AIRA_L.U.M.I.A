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
import pluieCoucou from "../assets/pluie-coucou.webp";
import pluie from "../assets/pluie.webp";
import robeCoucou from "../assets/robe-coucou.webp";
import robe from "../assets/robe.webp";
import soleilCoucou from "../assets/soleil-coucou.webp";
import soleil from "../assets/soleil.webp";
import type { Mood, Outfit } from "../shared/types";

const W = 1024;
const H = 1536;
const FACE = 560;
/** Calques, du fond vers l'avant. */
const [BACK, WINGS, BODY, FRONT] = [0, 1, 2, 3];

/** Les deux anneaux : centre, demi-axes et inclinaison. */
const RINGS = [
  { c: [512, 650], r: [497, 112], a: 0.75 },
  { c: [517, 608], r: [428, 99], a: -0.53 },
] as const;
const f1 = (n: number) => n.toFixed(2);
const oval = ({ c, r, a }: (typeof RINGS)[number], k: number) =>
  `vec2(${c.map(f1).join()}), vec2(${f1(r[0])}, ${f1(r[1])} + sin(t * ${f1(0.5 - k * 0.07)}) * 12.), ${f1(a)} + sin(t * ${f1(0.37 + k * 0.04)}) * .035`;

const vertex = `
attribute vec2 p; varying vec2 uv;
uniform mediump int part; uniform float t, wave, talk, arm, flap, flip, slide, lean; uniform vec2 look;
vec2 turn(vec2 q, vec2 c, float a) { q -= c; return c + vec2(q.x * cos(a) - q.y * sin(a), q.x * sin(a) + q.y * cos(a)); }
void main() {
  uv = p / vec2(${W}., ${H}.);
  vec2 q = p, o = p;
  if (part == ${WINGS}) {
    // Chaque aile tourne autour de sa racine, le bout suit avec du retard.
    float side = p.x < 528. ? -1. : 1.;
    vec2 root = vec2(528. + side * 28., 470.);
    float far = length(p - root);
    float beat = sin(t * 1.15 - far * .0022) * .02 + flap * (sin(t * 10. - far * .004) * .07 - .03);
    q.x = root.x + (q.x - root.x) * (1. - .02 * sin(t * 1.15 - .5) - flap * .06 * (1. + sin(t * 10. + 1.)));
    q = turn(q, root, side * beat * smoothstep(0., 260., far));
    o = root;
  }
  if (part == ${BODY}) {
    // En coucou, l'avant-bras salue autour du coude.
    vec2 elbow = vec2(686., 634.);
    float fore = smoothstep(-10., 90., dot(p - elbow, vec2(.25, -.97))) * smoothstep(666., 696., p.x) * step(340., p.y) * smoothstep(.4, .5, arm);
    q = turn(q, elbow, fore * (wave * sin(t * 9.) * .17 + (1. - arm) * .6));
    // La tête suit la souris et accompagne la parole.
    float head = 1. - smoothstep(.82, 1.4, length((p - vec2(543., 265.)) / vec2(165., 146.)));
    head *= 1. - fore;
    float nod = sin(t * .9) * .013 + look.x * .035 + talk * sin(t * 5.3) * .014;
    q = mix(q, turn(q, vec2(540., 402.), nod), head);
    q += head * vec2(look.x * 6., look.y * 5. + talk * sin(t * 7.) * 1.8);
    // Mèches et rubans.
    float lock = smoothstep(330., 425., p.y) * (1. - smoothstep(436., 462., p.y)) * smoothstep(425., 442., p.x) * (1. - smoothstep(472., 492., p.x));
    q.x += lock * (sin(t * 1.7 - .8) * 6. - look.x * 3.);
    float ribbon = smoothstep(190., 240., p.y) * (1. - smoothstep(275., 310., p.y)) * smoothstep(85., 115., abs(p.x - 543.)) * (1. - fore);
    q.x += ribbon * sin(t * 2.1 + p.x) * 2.5;
    // Volants et traîne, d'autant plus libres qu'ils sont loin des jambes.
    float veil = smoothstep(720., 1150., p.y) * smoothstep(8., 100., abs(p.x - 495.) - 118.);
    q += veil * vec2(sin(t * 1.25 + p.y * .008) * 11., sin(t * 1.6 + p.x * .01) * 6.);
  }
  if (part == ${WINGS} || part == ${BODY}) {
    // Respiration : le buste se soulève, les pieds ne bougent pas.
    float breath = sin(t * 1.7);
    q.y -= breath * 3.4 * (1. - smoothstep(450., 960., o.y));
    // Balancement léger du corps entier autour des pieds.
    q.x += sin(t * .62) * 6. * (1. - smoothstep(250., 1410., o.y));
  }
  // Rangée au bord de l'écran, elle se penche ; à droite, elle se retourne pour garder la main du côté libre.
  q = turn(q, vec2(${W / 2}., ${H}.), lean);
  q.x = ${W / 2}. + (q.x - ${W / 2}.) * flip + slide * ${W}.;
  gl_Position = vec4(q.x / ${W}. * 2. - 1., 1. - q.y / ${H}. * 2., 0., 1.);
}`;

const fragment = `
precision highp float;
varying vec2 uv; uniform sampler2D layer, greeting, face; uniform float t, energy, spin, alert, arm; uniform mediump int part;

/** Un anneau de lumière vu de biais : c son centre, r ses demi-axes, a son inclinaison. Sa moitié basse passe devant Aira. */
vec4 ring(vec2 p, vec2 c, vec2 r, float a, vec3 from, vec3 to, float way) {
  p -= c;
  vec2 q = vec2(p.x * cos(a) + p.y * sin(a), p.y * cos(a) - p.x * sin(a));
  bool front = q.y > 0.;
  if (front != (part == ${FRONT})) return vec4(0.);
  float f = length(q / r);
  float d = abs(f * (f - 1.) / length(q / (r * r)));
  if (d > 90.) return vec4(0.);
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
    vec4 one = ring(p, ${oval(RINGS[0], 0)}, vec3(.3, .62, 1.), vec3(.72, .32, 1.), 1.);
    vec4 two = ring(p, ${oval(RINGS[1], 1)}, vec3(.36, .7, 1.), vec3(.95, .42, .92), -1.);
    gl_FragColor = one + two * (1. - one.a);
    return;
  }
  vec4 c = texture2D(layer, uv);
  if (part == ${BODY}) {
    // Des bras croisés au coucou : seuls les bras diffèrent d'un dessin à l'autre.
    float open = smoothstep(.36, .56, arm);
    if (open > 0.) c = mix(c, texture2D(greeting, uv), open);
    // Cadrage de la tête : HEAD dans infrastructure/illustrations/expressions.py, reporté dans tenues/origine.webp.
    vec2 h = (uv * vec2(${W}., ${H}.) - vec2(383.6, 126.8)) / 296.4;
    if (h.x > 0. && h.x < 1. && h.y > 0. && h.y < 1.) { vec4 f = texture2D(face, h); c = vec4(f.rgb * c.a + c.rgb * (1. - f.a), c.a); }
  }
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
  /** Bras : 0 croisés, 1 levé. */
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

/** Chaque tenue, bras croisés puis en coucou. */
const outfits: Record<Outfit, [string, string]> = {
  grise: [robe, robeCoucou],
  soleil: [soleil, soleilCoucou],
  pluie: [pluie, pluieCoucou],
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

  const gl = canvas.getContext("webgl2", { alpha: true, premultipliedAlpha: true, antialias: true });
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
  const u = Object.fromEntries(["t", "look", "energy", "layer", "part", ...numbers].map((name) => [name, at(name)]));

  // Grille de 52 x 78 cases.
  const [cols, rows] = [52, 78];
  const points: number[] = [];
  for (let y = 0; y <= rows; y++) for (let x = 0; x <= cols; x++) points.push((x / cols) * W, (y / rows) * H);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(points), gl.STATIC_DRAW);
  /** Triangles des seules cases utiles d'un calque : le vide autour d'elle ne coûte rien à dessiner. */
  const mesh = (useful: (x: number, y: number) => boolean) => {
    const index: number[] = [];
    for (let y = 0; y < rows; y++)
      for (let x = 0; x < cols; x++) {
        if (!useful(x, y)) continue;
        const a = y * (cols + 1) + x;
        index.push(a, a + 1, a + cols + 1, a + 1, a + cols + 2, a + cols + 1);
      }
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(index), gl.STATIC_DRAW);
    return { buffer, count: index.length };
  };
  /** Cases où l'un des dessins n'est pas vide, voisines comprises. */
  const drawn = (...images: HTMLImageElement[]) => {
    const tiny = Object.assign(document.createElement("canvas"), { width: cols * 4, height: rows * 4 });
    const brush = tiny.getContext("2d", { willReadFrequently: true })!;
    for (const image of images) brush.drawImage(image, 0, 0, tiny.width, tiny.height);
    const { data } = brush.getImageData(0, 0, tiny.width, tiny.height);
    return mesh((x, y) => {
      for (let v = Math.max(0, y * 4 - 1); v < Math.min(tiny.height, y * 4 + 5); v++)
        for (let h = Math.max(0, x * 4 - 1); h < Math.min(tiny.width, x * 4 + 5); h++) if (data[(v * tiny.width + h) * 4 + 3]) return true;
      return false;
    });
  };
  /** Cases que les anneaux et leur lueur peuvent toucher, d'un côté ou de l'autre. */
  const ringed = (front: boolean) =>
    mesh((x, y) =>
      RINGS.some(({ c, r, a }) => {
        const [px, py] = [((x + 0.5) / cols) * W - c[0], ((y + 0.5) / rows) * H - c[1]];
        const [qx, qy] = [px * Math.cos(a) + py * Math.sin(a), py * Math.cos(a) - px * Math.sin(a)];
        if (front ? qy < -50 : qy > 50) return false;
        const inside = (grow: number) => (qx / (r[0] + grow)) ** 2 + (qy / (r[1] + grow)) ** 2 < 1;
        return inside(95) && !inside(-85);
      }),
    );
  const meshes = [ringed(false), drawn(wings!), mesh(() => false), ringed(true)];
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  /** Avec ses réductions : les traits fins restent nets quand elle est affichée en petit. */
  const fill = (source: TexImageSource) => {
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    gl.generateMipmap(gl.TEXTURE_2D);
  };
  const texture = (unit: number, name: string, source?: TexImageSource) => {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    for (const [k, v] of [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR]] as const)
      gl.texParameteri(gl.TEXTURE_2D, k, v);
    if (source) fill(source);
    if (name) gl.uniform1i(at(name), unit);
  };
  const face = Object.assign(document.createElement("canvas"), { width: FACE, height: FACE });
  const pen = face.getContext("2d")!;
  texture(0, "layer"); // corps, bras croisés
  texture(1, "", wings);
  texture(2, "face", face);
  texture(3, "greeting");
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
    const [body, greeting] = (await Promise.all(outfits[outfit].map(load))) as [HTMLImageElement, HTMLImageElement];
    if (worn !== outfit) return; // changée entre-temps
    for (const [unit, image] of [[0, body], [3, greeting]] as const) {
      gl!.activeTexture(gl!.TEXTURE0 + unit);
      fill(image);
    }
    gl!.deleteBuffer(meshes[BODY]!.buffer);
    meshes[BODY] = drawn(body, greeting);
    smallPen.clearRect(0, 0, small.width, small.height);
    for (const image of [wings!, body]) smallPen.drawImage(image, 0, 0, small.width, small.height);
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
        fill(face);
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
      for (const [part, unit] of [[BACK, 0], [WINGS, 1], [BODY, 0], [FRONT, 0]] as const) {
        gl.uniform1i(u.part!, part);
        gl.uniform1i(u.layer!, unit);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, meshes[part]!.buffer);
        gl.drawElements(gl.TRIANGLES, meshes[part]!.count, gl.UNSIGNED_SHORT, 0);
      }
    },
  };
}
