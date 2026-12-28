/**
 * Anime le dessin d'ORIA sans le redessiner : une grille souple posée sur l'image respire, tourne la tête,
 * balance la tresse et le manteau. Les expressions du site se posent sur le visage.
 */
import boucheFermee from "../../../web/src/assets/oria/bouche-fermee.webp";
import boucheGrimace from "../../../web/src/assets/oria/bouche-grimace.webp";
import boucheMi from "../../../web/src/assets/oria/bouche-mi.webp";
import bouchePense from "../../../web/src/assets/oria/bouche-pense.webp";
import neons from "../../../web/src/assets/oria/neons.webp";
import sourcilsHauts from "../../../web/src/assets/oria/sourcils-hauts.webp";
import sourcilsTristes from "../../../web/src/assets/oria/sourcils-tristes.webp";
import yeuxClos from "../../../web/src/assets/oria/yeux-clos.webp";
import yeuxRieurs from "../../../web/src/assets/oria/yeux-rieurs.webp";
import anneauGrise from "../assets/grise/anneau.webp";
import brasGrise from "../assets/grise/bras.webp";
import corpsGrise from "../assets/grise/oria.webp";
import anneauPluie from "../assets/pluie/anneau.webp";
import brasPluie from "../assets/pluie/bras.webp";
import corpsPluie from "../assets/pluie/oria.webp";
import anneauSoleil from "../assets/soleil/anneau.webp";
import brasSoleil from "../assets/soleil/bras.webp";
import corpsSoleil from "../assets/soleil/oria.webp";
import type { Mood, Outfit } from "../shared/types";

const W = 832;
const H = 1248;
const FACE = 560;
/** Bras levé dans le dessin : épaule, coude, et angles (en radians) qui l'amènent le long du corps. */
const SHOULDER = [533, 312] as const;
const ELBOW = [592, 280] as const;
const REST = { shoulder: 1.95, elbow: 0.42 };
const f2 = (v: readonly number[]) => `vec2(${v.map((n) => n.toFixed(1)).join()})`;

const vertex = `
attribute vec2 p; varying vec2 uv;
uniform float t, wave, talk, arm, flip, slide, lean; uniform vec2 look; uniform bool limb;
vec2 turn(vec2 q, vec2 c, float a) { q -= c; return c + vec2(q.x * cos(a) - q.y * sin(a), q.x * sin(a) + q.y * cos(a)); }
void main() {
  uv = p / vec2(${W}., ${H}.);
  vec2 q = p, o = p;
  if (limb) {
    // Le bras plie à l'épaule et au coude, puis suit les mouvements de l'épaule.
    float down = 1. - arm;
    float fore = smoothstep(-20., 24., dot(p - ${f2(ELBOW)}, normalize(vec2(.62, -.78))));
    q = turn(q, ${f2(ELBOW)}, fore * (down * ${REST.elbow} + sin(t * 1.3 - .6) * .03 + wave * sin(t * 9.) * .2));
    q = turn(q, ${f2(SHOULDER)}, down * ${REST.shoulder} + sin(t * 1.3) * .02 - talk * .1 * sin(t * 2.1) * down);
    o = ${f2(SHOULDER)};
  }
  // Respiration : le buste se soulève, les pieds ne bougent pas.
  float breath = sin(t * 1.7);
  float above = 1. - smoothstep(330., 760., o.y);
  q.y -= breath * 3.2 * above;
  q.x += (o.x - 470.) * .006 * breath * exp(-pow((o.y - 420.) / 130., 2.)) * (1. - smoothstep(90., 170., abs(o.x - 470.)));
  // Balancement léger du corps entier autour des pieds.
  q.x += sin(t * .62) * 5. * (1. - smoothstep(200., 1150., o.y));
  // La tête suit la souris et accompagne la parole.
  float head = limb ? 0. : 1. - smoothstep(.8, 1.45, length((o - vec2(432., 195.)) / vec2(135., 130.)));
  float nod = sin(t * .9) * .013 + look.x * .035 + talk * sin(t * 5.3) * .014;
  q = mix(q, turn(q, vec2(432., 300.), nod), head);
  q += head * vec2(look.x * 5., look.y * 4. + talk * sin(t * 7.) * 1.5);
  // Mèche rebelle.
  q.x += sin(t * 2.3) * 4. * (1. - smoothstep(62., 104., o.y)) * (1. - smoothstep(20., 45., abs(o.x - 405.)));
  // Tresse, attachée derrière la nuque.
  float braid = smoothstep(262., 390., o.y) * (1. - smoothstep(385., 430., o.y)) * smoothstep(505., 545., o.x) * (1. - smoothstep(606., 640., o.x));
  q.x += braid * (sin(t * 1.7 - .8) * 7. - look.x * 3.);
  // Pans du manteau, d'autant plus libres qu'ils sont loin des jambes.
  float coat = smoothstep(600., 1000., o.y) * smoothstep(185., 290., abs(o.x - 430.));
  q += coat * vec2(sin(t * 1.25 + o.y * .008) * 11., sin(t * 1.6 + o.x * .01) * 6.);
  // Rangée au bord de l'écran, elle se penche ; à droite, elle se retourne pour garder la main du côté libre.
  q = turn(q, vec2(${W / 2}., ${H}.), lean);
  q.x = ${W / 2}. + (q.x - ${W / 2}.) * flip + slide * ${W}.;
  gl_Position = vec4(q.x / ${W}. * 2. - 1., 1. - q.y / ${H}. * 2., 0., 1.);
}`;

const fragment = `
precision highp float;
varying vec2 uv; uniform sampler2D body, face, neon; uniform float t, energy, spin, alert; uniform bool front;
void main() {
  vec4 c = texture2D(body, uv);
  if (!front) { gl_FragColor = c; return; }
  // Cadrage de la tête : HEAD dans infrastructure/illustrations/expressions.py.
  vec2 h = (uv * vec2(${W}., ${H}.) - vec2(312., 60.)) / 280.;
  if (h.x > 0. && h.x < 1. && h.y > 0. && h.y < 1.) { vec4 f = texture2D(face, h); c = vec4(f.rgb * c.a + c.rgb * (1. - f.a), c.a); }
  // La lumière court le long des anneaux.
  float run = .5 + .5 * sin(t * 2.4 - uv.x * 9. + uv.y * 7.);
  vec3 n = texture2D(neon, uv).rgb;
  // Pendant une recherche, deux comètes tournent en sens contraires, une par anneau.
  float turnAt = atan(uv.y * ${H}. - 530., uv.x * ${W}. - 418.) / 6.2832;
  float lap = (n.r > n.g ? turnAt : -turnAt) + t * .75;
  vec2 behind = fract(vec2(lap, lap + .5));
  vec2 trail = pow(1. - behind, vec2(5., 9.)) * smoothstep(0., .05, behind);
  float comet = max(trail.x, trail.y * .7);
  // Une nouvelle à lire : les deux anneaux battent ensemble.
  float beat = pow(.5 + .5 * sin(t * 5.), 3.);
  vec3 glow = n * (.15 + energy * (.35 + .75 * run * run) * (1. - .7 * spin) + spin * 2.4 * comet + alert * 1.1 * beat);
  glow += dot(n, vec3(.333)) * (spin * comet * comet * .9 + alert * beat * .25);
  float light = max(glow.r, max(glow.g, glow.b));
  gl_FragColor = vec4(min(c.rgb + glow, 1.), min(1., max(c.a, c.a * .5 + light)));
  gl_FragColor.rgb = min(gl_FragColor.rgb, vec3(gl_FragColor.a));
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
  /** Rangement : retournement (1 ou -1), décalage en largeurs de fenêtre, inclinaison en radians. */
  flip: number;
  slide: number;
  lean: number;
  talk: number;
}

/** Calques de chaque tenue : corps, bras, bout d'anneau que le bras cachait. */
const outfits: Record<Outfit, string[]> = {
  grise: [corpsGrise, brasGrise, anneauGrise],
  pluie: [corpsPluie, brasPluie, anneauPluie],
  soleil: [corpsSoleil, brasSoleil, anneauSoleil],
};

const load = async (src: string) => {
  const img = new Image();
  img.src = src;
  await img.decode();
  return img;
};

export async function createStage(canvas: HTMLCanvasElement) {
  const layers = [boucheFermee, boucheMi, yeuxClos, ...new Set(Object.values(expressions).flat())];
  const [neonImage, ...faces] = await Promise.all([neons, ...layers].map(load));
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
  const numbers = ["arm", "wave", "talk", "spin", "alert", "flip", "slide", "lean"] as const;
  const u = Object.fromEntries(["t", "look", "energy", "body", "limb", "front", ...numbers].map((name) => [name, at(name)]));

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
  texture(0, "body");
  texture(1, "neon", neonImage!);
  texture(3, "");
  texture(4, "");
  texture(2, "face", face);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

  // Silhouette réduite, pour savoir si la souris touche ORIA ou le vide autour d'elle.
  const small = Object.assign(document.createElement("canvas"), { width: W / 4, height: H / 4 });
  const smallPen = small.getContext("2d", { willReadFrequently: true })!;
  let alpha: Uint8ClampedArray;
  let worn: Outfit | null = null;

  async function wear(outfit: Outfit) {
    if (outfit === worn) return;
    worn = outfit;
    const [body, arm, ring] = (await Promise.all(outfits[outfit].map(load))) as [HTMLImageElement, HTMLImageElement, HTMLImageElement];
    if (worn !== outfit) return; // changée entre-temps
    for (const [unit, image] of [[0, body], [3, arm], [4, ring]] as const) {
      gl!.activeTexture(gl!.TEXTURE0 + unit);
      gl!.texImage2D(gl!.TEXTURE_2D, 0, gl!.RGBA, gl!.RGBA, gl!.UNSIGNED_BYTE, image);
    }
    smallPen.setTransform(0.25, 0, 0, 0.25, 0, 0);
    smallPen.clearRect(0, 0, W, H);
    smallPen.drawImage(ring, 0, 0);
    smallPen.drawImage(body, 0, 0);
    smallPen.translate(...SHOULDER);
    smallPen.rotate(REST.shoulder + REST.elbow / 2);
    smallPen.translate(-SHOULDER[0], -SHOULDER[1]);
    smallPen.drawImage(arm, 0, 0);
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
      const talking = mouth !== null && mood !== "desolee" ? (mouth === "mi" ? boucheMi : mouth === "fermee" ? boucheFermee : null) : undefined;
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
      // Du fond vers l'avant : bout d'anneau, bras, corps.
      for (const [unit, limb, front] of [[4, 0, 0], [3, 1, 0], [0, 0, 1]] as const) {
        gl.uniform1i(u.body!, unit);
        gl.uniform1i(u.limb!, limb);
        gl.uniform1i(u.front!, front);
        gl.drawElements(gl.TRIANGLES, index.length, gl.UNSIGNED_SHORT, 0);
      }
    },
  };
}
