/**
 * Aira est une marionnette : ses dessins d'origine, découpés en parties (infrastructure/illustrations/decoupe.py), se plient aux
 * articulations. Chaque partie est une grille souple : la peau suit l'os sans se déchirer. Les anneaux sont calculés.
 */
import ailes from "../assets/ailes.webp";
import places from "../assets/membres.json";
import pluie from "../assets/pluie.webp";
import pluieMembres from "../assets/pluie-membres.webp";
import pull from "../assets/pull.webp";
import pullMembres from "../assets/pull-membres.webp";
import robe from "../assets/robe.webp";
import robeMembres from "../assets/robe-membres.webp";
import soleil from "../assets/soleil.webp";
import soleilMembres from "../assets/soleil-membres.webp";
import visage from "../assets/visage.webp";
import type { Mood, Outfit } from "../shared/types";
import { createFace, FACE } from "./face";
import type { Pose } from "./motion";

const W = 1024;
const H = 1536;
/** Grandes familles de calques, pour les programmes graphiques. */
const [BACK, WINGS, BODY, FRONT, ARM, LEG, PROP] = [0, 1, 2, 3, 4, 5, 6];
type Piece = keyof (typeof places)["soleil"];

/** Une articulation : pivot, direction de l'os, puis distances entre lesquelles la peau passe de fixe à entraînée. */
type Hinge = [x: number, y: number, dx: number, dy: number, from: number, to: number];
const hinges = {
  shoulderL: [437, 440, -0.67, 0.75, 0, 75],
  elbowL: [334, 556, 0, 0, 0, 0],
  wristL: [388, 662, 0.4, 0.92, -14, 26],
  shoulderR: [634, 446, 0.75, 0.66, 5, 85],
  elbowR: [686, 612, 0, 0, 0, 0],
  wristR: [716, 468, 0.22, -0.98, -14, 26],
} satisfies Record<string, Hinge>;
type HingeName = keyof typeof hinges;
/** De la main vers l'épaule : l'avant-bras suit le bras d'un bloc. Le bras est tenu par l'épaule : `base` dit quel point du buste il suit. */
const limbs: Partial<Record<Piece, HingeName[]>> = {
  "bras-g": ["shoulderL"], "avant-g": ["wristL", "elbowL", "shoulderL"], "bras-d": ["shoulderR"], "avant-d": ["wristR", "elbowR", "shoulderR"],
};
/** Ordre des calques, du fond vers l'avant. La traîne de la robe passe derrière les jambes, les autres jupes devant. */
const legs = ["jambe-ar", "jambe-av"] as const;
const front = ["bras-d", "avant-g", "avant-d", "croises"] as const;
const order: Record<Outfit, readonly (Piece | "corps")[]> = {
  robe: ["bras-g", "corps", ...legs, ...front],
  soleil: ["planche", "bras-g", "corps", ...legs, ...front],
  pull: [...legs, "bras-g", "corps", ...front],
  pluie: [...legs, "bras-g", "corps", ...front],
};
/** Hauteur où la jambe commence à plier, et bas du tissu qui flotte. */
const cloth: Record<Outfit, { knee: number; hem: number }> = {
  robe: { knee: 905, hem: 1300 }, soleil: { knee: 905, hem: 3000 }, pull: { knee: 920, hem: 1500 }, pluie: { knee: 920, hem: 1500 },
};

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
uniform mediump int part; uniform float t, flap, flip, slide, lean, chest, hipTilt, head, skirt, hair, jaw, fingers, knee, kneeTop, hem, footTurn;
uniform vec2 hip, face, foot, base, lift; uniform vec4 map;
uniform int count; uniform vec2 pivot[3]; uniform vec4 bone[3]; uniform float angle[3];
vec2 turn(vec2 q, vec2 c, float a) { q -= c; return c + vec2(q.x * cos(a) - q.y * sin(a), q.x * sin(a) + q.y * cos(a)); }

/** Buste et bassin. r : le point du corps que l'on suit. */
vec2 trunk(vec2 q, vec2 r) {
  float up = 1. - smoothstep(540., 740., r.y);
  q.y -= sin(t * 1.7) * 3.2 * (1. - smoothstep(450., 760., r.y)); // respiration
  q = turn(q, vec2(512., 700.), chest * up);
  return turn(q, vec2(508., 770.), hipTilt) + hip;
}
void main() {
  uv = p * map.xy + map.zw;
  vec2 q = p;
  if (part == ${WINGS}) {
    // Chaque aile tourne autour de sa racine, le bout suit avec du retard.
    float side = p.x < 528. ? -1. : 1.;
    vec2 root = vec2(528. + side * 28., 428.);
    float far = length(p - root);
    float beat = sin(t * 1.15 - far * .0022) * .02 + flap * (sin(t * 10. - far * .004) * .07 - .03);
    q.x = root.x + (q.x - root.x) * (1. - .02 * sin(t * 1.15 - .5) - flap * .06 * (1. + sin(t * 10. + 1.)));
    q = turn(q, root, side * beat * smoothstep(0., 260., far) + hair * .0012 * smoothstep(0., 400., far));
    q = trunk(q, vec2(528., 428.));
  }
  if (part == ${ARM}) {
    if (fingers > 0.) { // les doigts se rassemblent autour de l'axe de la main
      vec2 axis = vec2(.22, -.975), from = q - vec2(716., 468.);
      float along = dot(from, axis), across = dot(from, vec2(.975, .22));
      q -= vec2(.975, .22) * (across - 8.) * fingers * .42 * smoothstep(20., 95., along);
    }
    for (int i = 0; i < 3; i++) {
      if (i >= count) break;
      float w = bone[i].w > bone[i].z ? smoothstep(bone[i].z, bone[i].w, dot(p - pivot[i], bone[i].xy)) : 1.;
      q = turn(q, pivot[i], angle[i] * w);
    }
    q = trunk(q + lift, base);
  }
  if (part == ${BODY}) {
    // Tête : elle s'incline, et le visage glisse un peu devant les cheveux quand elle regarde de côté.
    float w = 1. - smoothstep(.82, 1.4, length((p - vec2(543., 265.)) / vec2(165., 146.)));
    float mask = 1. - smoothstep(.25, 1., length((p - vec2(527., 320.)) / vec2(95., 80.)));
    q.y += jaw * 3.2 * (1. - smoothstep(.2, 1., length((p - vec2(536., 382.)) / vec2(48., 24.)))); // le menton suit la bouche
    q += mask * face * .55;
    // Mèches et rubans, en retard sur la tête.
    float lock = smoothstep(330., 425., p.y) * (1. - smoothstep(436., 462., p.y)) * smoothstep(425., 442., p.x) * (1. - smoothstep(472., 492., p.x));
    float lock2 = smoothstep(320., 400., p.y) * (1. - smoothstep(405., 430., p.y)) * smoothstep(572., 584., p.x) * (1. - smoothstep(600., 612., p.x));
    q.x += (lock + lock2 * .7) * (sin(t * 1.7 - .8) * 4. + clamp(hair, -14., 14.));
    float ribbon = smoothstep(190., 240., p.y) * (1. - smoothstep(275., 310., p.y)) * smoothstep(85., 115., abs(p.x - 543.));
    q.x += ribbon * (sin(t * 2.1 + p.x) * 2. + clamp(hair, -10., 10.) * .5);
    q = mix(q, turn(q, vec2(540., 402.), head) + face * .45, w);
    // Volants et traîne, d'autant plus libres qu'ils sont loin des hanches.
    float low = smoothstep(740., hem, p.y);
    float veil = smoothstep(720., 1150., p.y) * smoothstep(8., 100., abs(p.x - 495.) - 118.);
    q += veil * vec2(sin(t * 1.25 + p.y * .008) * 9., sin(t * 1.6 + p.x * .01) * 5.);
    q.x += low * low * skirt * 3.4 + low * sin(t * 1.1 + p.y * .01) * 1.5;
    vec2 moved = trunk(q, p);
    // La traîne frôle le sol : elle suit moins les hanches.
    q = mix(moved, q + hip * vec2(.45, .2), smoothstep(900., 1500., p.y));
  }
  if (part == ${LEG}) {
    // Du bassin au pied posé : la jambe se penche, et le genou sort quand le pied se lève.
    float s = smoothstep(0., 1., clamp((p.y - kneeTop) / (1330. - kneeTop), 0., 1.));
    vec2 top = turn(p, vec2(508., 770.), hipTilt) + hip;
    vec2 end = turn(p, vec2(foot.x, 1400.), footTurn * smoothstep(1290., 1390., p.y)) + lift;
    q = mix(top, end, s);
    q.x += knee * sin(3.1416 * clamp((p.y - kneeTop) / (1400. - kneeTop), 0., 1.));
  }
  // Rangée au bord de l'écran, elle se penche ; à droite, elle se retourne pour garder la main du côté libre.
  q = turn(q, vec2(${W / 2}., ${H}.), lean);
  q.x = ${W / 2}. + (q.x - ${W / 2}.) * flip + slide * ${W}.;
  gl_Position = vec4(q.x / ${W}. * 2. - 1., 1. - q.y / ${H}. * 2., 0., 1.);
}`;

const fragment = `
precision highp float;
varying vec2 uv; uniform sampler2D layer, visage; uniform float t, energy, spin, alert, alpha; uniform mediump int part; uniform bool whole;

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
  if (part == ${BODY} && whole) {
    vec2 h = (uv * vec2(${W}., ${H}.) - vec2(${FACE.x}, ${FACE.y})) / ${FACE.side};
    if (h.x > 0. && h.x < 1. && h.y > 0. && h.y < 1.) { vec4 f = texture2D(visage, h); c = vec4(f.rgb * c.a + c.rgb * (1. - f.a), c.a); }
  }
  gl_FragColor = c * alpha;
}`;

/** Ce que l'image montre en plus de la posture. */
export interface Look extends Pose {
  mood: Mood;
  /** Anneaux : recherche en cours, et nouvelle à lire, de 0 à 1. */
  spin: number;
  alert: number;
  /** Rangement : retournement (1 ou -1), décalage en largeurs de fenêtre, inclinaison en radians. */
  flip: number;
  slide: number;
  lean: number;
}

const outfits: Record<Outfit, { body: string; limbs: string; places: Partial<Record<Piece, number[]>> }> = {
  robe: { body: robe, limbs: robeMembres, places: places.robe },
  soleil: { body: soleil, limbs: soleilMembres, places: places.soleil },
  pull: { body: pull, limbs: pullMembres, places: places.pull },
  pluie: { body: pluie, limbs: pluieMembres, places: places.pluie },
};

const load = async (src: string) => {
  const img = new Image();
  img.src = src;
  await img.decode();
  return img;
};

export async function createStage(canvas: HTMLCanvasElement) {
  const [wings, skin] = (await Promise.all([ailes, visage].map(load))) as [HTMLImageElement, HTMLImageElement];
  const face = createFace(skin);

  const gl = canvas.getContext("webgl2", { alpha: true, premultipliedAlpha: true, antialias: true });
  if (!gl) throw new Error("WebGL indisponible");
  const info = gl.getExtension("WEBGL_debug_renderer_info");
  /** Sans carte graphique, c'est le processeur qui dessine : chaque image coûte cher à tout le PC. */
  const software = /swiftshader|basic render|llvmpipe/i.test(String(gl.getParameter(info?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER)));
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
  const numbers = ["flap", "spin", "alert", "flip", "slide", "lean", "chest", "hipTilt", "head", "skirt", "hair"] as const;
  const others = ["t", "energy", "layer", "part", "alpha", "hip", "face", "jaw", "fingers", "knee", "kneeTop", "hem", "foot", "footTurn", "base", "lift", "map", "count", "whole", "pivot", "bone", "angle"] as const;
  const u = Object.fromEntries([...numbers, ...others].map((name) => [name, at(name)])) as Record<(typeof numbers)[number] | (typeof others)[number], WebGLUniformLocation | null>;

  // Grille de 128 x 192 cases, assez fine pour plier un coude sans angle visible.
  const [cols, rows] = [128, 192];
  const points: number[] = [];
  for (let y = 0; y <= rows; y++) for (let x = 0; x <= cols; x++) points.push((x / cols) * W, (y / rows) * H);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(points), gl.STATIC_DRAW);
  interface Mesh {
    buffer: WebGLBuffer;
    count: number;
  }
  /** Triangles des seules cases utiles d'un calque : le vide autour d'elle ne coûte rien à dessiner. */
  const mesh = (useful: (x: number, y: number) => boolean): Mesh => {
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
  /** Cases où le dessin n'est pas vide, voisines comprises. */
  const drawn = (paint: (brush: CanvasRenderingContext2D, scale: number) => void) => {
    const [w, h] = [cols * 2, rows * 2];
    const brush = Object.assign(document.createElement("canvas"), { width: w, height: h }).getContext("2d", { willReadFrequently: true })!;
    paint(brush, w / W);
    const { data } = brush.getImageData(0, 0, w, h);
    return mesh((x, y) => {
      for (let v = Math.max(0, y * 2 - 1); v < Math.min(h, y * 2 + 3); v++)
        for (let k = Math.max(0, x * 2 - 1); k < Math.min(w, x * 2 + 3); k++) if (data[(v * w + k) * 4 + 3]) return true;
      return false;
    });
  };
  /** Pixels par unité du dessin : les planches ont toutes la largeur du dessin. */
  const density = (sheet: HTMLImageElement) => sheet.naturalWidth / W;
  /** Pose un morceau de la planche à sa place dans le dessin. */
  const put = (brush: CanvasRenderingContext2D, sheet: HTMLImageElement, [x, y, w, h, x0, y0]: number[], k: number) =>
    brush.drawImage(sheet, x! * density(sheet), y! * density(sheet), w! * density(sheet), h! * density(sheet), x0! * k, y0! * k, w! * k, h! * k);
  /** Cases que les anneaux et leur lueur peuvent toucher, d'un côté ou de l'autre. */
  const ringed = (near: boolean) =>
    mesh((x, y) =>
      RINGS.some(({ c, r, a }) => {
        const [px, py] = [((x + 0.5) / cols) * W - c[0], ((y + 0.5) / rows) * H - c[1]];
        const [qx, qy] = [px * Math.cos(a) + py * Math.sin(a), py * Math.cos(a) - px * Math.sin(a)];
        if (near ? qy < -50 : qy > 50) return false;
        const inside = (grow: number) => (qx / (r[0] + grow)) ** 2 + (qy / (r[1] + grow)) ** 2 < 1;
        return inside(95) && !inside(-85);
      }),
    );
  const ringMesh = { back: ringed(false), front: ringed(true) };
  const wingMesh = drawn((brush, k) => brush.drawImage(wings, 0, 0, W * k, H * k));
  let body = new Map<Piece | "corps", Mesh>();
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
  texture(0, "layer"); // corps
  texture(1, "", wings);
  texture(2, "visage", face.canvas);
  texture(3, ""); // bras et jambes
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

  // Silhouette réduite, pour savoir si la souris touche Aira ou le vide autour d'elle.
  const small = Object.assign(document.createElement("canvas"), { width: W / 4, height: H / 4 });
  const smallPen = small.getContext("2d", { willReadFrequently: true })!;
  let alpha: Uint8ClampedArray;
  let worn: Outfit = "robe";
  /** Hauteur de la planche des membres, dans les unités du dessin. */
  let tall = H;
  let wanted: Outfit | null = null;

  async function wear(outfit: Outfit) {
    if (outfit === wanted) return;
    wanted = outfit;
    const { body: trunk, limbs: members, places: where } = outfits[outfit];
    const [image, sheet] = (await Promise.all([trunk, members].map(load))) as [HTMLImageElement, HTMLImageElement];
    if (wanted !== outfit) return; // changée entre-temps
    worn = outfit;
    tall = sheet.naturalHeight / density(sheet);
    for (const [unit, source] of [[0, image], [3, sheet]] as const) {
      gl!.activeTexture(gl!.TEXTURE0 + unit);
      fill(source);
    }
    for (const { buffer } of body.values()) gl!.deleteBuffer(buffer);
    const pieces = Object.entries(where) as [Piece, number[]][];
    body = new Map([["corps", drawn((brush, k) => brush.drawImage(image, 0, 0, W * k, H * k))], ...pieces.map(([name, place]) => [name, drawn((brush, k) => put(brush, sheet, place, k))] as const)]);
    smallPen.clearRect(0, 0, small.width, small.height);
    for (const whole of [wings, image]) smallPen.drawImage(whole, 0, 0, small.width, small.height);
    for (const [name, place] of pieces) if (!(name in limbs) && name !== "planche") put(smallPen, sheet, place, small.width / W);
    alpha = smallPen.getImageData(0, 0, small.width, small.height).data;
  }
  await wear("robe");

  let place = { flip: 1, slide: 0, lean: 0 };
  return {
    software,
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
    draw(t: number, pose: Look) {
      place = { flip: pose.flip, slide: pose.slide, lean: pose.lean };
      if (face.draw(pose)) {
        gl.activeTexture(gl.TEXTURE2);
        fill(face.canvas);
      }
      const ratio = window.devicePixelRatio;
      const [w, h] = [Math.round(canvas.clientWidth * ratio), Math.round(canvas.clientHeight * ratio)];
      if (canvas.width !== w || canvas.height !== h) [canvas.width, canvas.height] = [w, h];
      gl.viewport(0, 0, w, h);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.uniform1f(u.t, t);
      for (const name of numbers) gl.uniform1f(u[name], pose[name]);
      const facing = Math.sign(pose.flip || 1);
      gl.uniform2f(u.hip, pose.hipX, pose.hipY);
      gl.uniform2f(u.face, pose.headX * facing, pose.headY);
      gl.uniform1f(u.jaw, pose.mouth.open * pose.talk);
      gl.uniform1f(u.kneeTop, cloth[worn].knee);
      gl.uniform1f(u.hem, cloth[worn].hem);
      gl.uniform1f(u.energy, pose.mood === "pense" ? 1.3 : pose.mood === "desolee" ? 0.3 : 0.7);
      const paint = (part: number, unit: number, { buffer, count }: Mesh, [mx, my, mz, mw]: [number, number, number, number] = [1 / W, 1 / H, 0, 0], opacity = 1) => {
        gl.uniform1i(u.part, part);
        gl.uniform1i(u.layer, unit);
        gl.uniform4f(u.map, mx, my, mz, mw);
        gl.uniform1f(u.alpha, opacity);
        gl.uniform1i(u.whole, unit === 0 ? 1 : 0);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, buffer);
        gl.drawElements(gl.TRIANGLES, count, gl.UNSIGNED_SHORT, 0);
      };
      paint(BACK, 0, ringMesh.back);
      paint(WINGS, 1, wingMesh);
      for (const name of order[worn]) {
        const shape = body.get(name)!;
        if (name === "corps") {
          paint(BODY, 0, shape);
          continue;
        }
        const chain = limbs[name];
        if (chain ? pose.crossed >= 1 : name === "croises" && pose.crossed <= 0) continue;
        const [x, y, , , x0, y0] = outfits[worn].places[name] as [number, number, number, number, number, number];
        const map: [number, number, number, number] = [1 / W, 1 / tall, (x - x0) / W, (y - y0) / tall];
        gl.uniform2f(u.lift, 0, 0);
        if (chain) {
          const bones = chain.map((n) => hinges[n]);
          gl.uniform1i(u.count, chain.length);
          gl.uniform2fv(u.pivot, bones.flatMap(([px, py]) => [px, py]));
          gl.uniform4fv(u.bone, bones.flatMap(([, , dx, dy, from, to], i) => (chain.length > 1 && i > 0 ? [0, 0, 0, 0] : [dx, dy, from, to])));
          gl.uniform1fv(u.angle, chain.map((n) => pose[n]));
          gl.uniform1f(u.fingers, name === "avant-d" ? pose.fingers : 0);
          gl.uniform2f(u.base, 540, 440);
          paint(ARM, 3, shape, map);
        } else if (name === "croises") {
          // Les bras croisés font corps avec le buste.
          paint(BODY, 3, shape, map, pose.crossed);
        } else if (name === "planche") {
          // La planche de surf est plantée là. Au bord de l'écran, il n'y a plus de place pour elle.
          const room = 1 - Math.min(1, (Math.abs(pose.slide) + Math.abs(pose.lean)) * 6);
          if (room) paint(PROP, 3, shape, map, room);
        } else {
          const left = name === "jambe-ar";
          gl.uniform1f(u.knee, left ? -pose.kneeL : pose.kneeR);
          gl.uniform2f(u.lift, left ? pose.footLX : pose.footRX, left ? pose.footLY : pose.footRY);
          gl.uniform2f(u.foot, left ? 485 : 535, 1400);
          gl.uniform1f(u.footTurn, (left ? pose.footLY : -pose.footRY) * -0.006);
          paint(LEG, 3, shape, map);
        }
      }
      paint(FRONT, 0, ringMesh.front);
    },
  };
}
