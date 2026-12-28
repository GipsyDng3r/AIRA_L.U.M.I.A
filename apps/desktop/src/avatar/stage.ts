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
import corps from "../assets/oria.webp";
import type { Mood } from "../shared/types";

const W = 832;
const H = 1248;
const FACE = 560;

const vertex = `
attribute vec2 p; varying vec2 uv;
uniform float t, wave, talk; uniform vec2 look;
vec2 turn(vec2 q, vec2 c, float a) { q -= c; return c + vec2(q.x * cos(a) - q.y * sin(a), q.x * sin(a) + q.y * cos(a)); }
void main() {
  uv = p / vec2(${W}., ${H}.);
  vec2 q = p;
  // Respiration : le buste se soulève, les pieds ne bougent pas.
  float breath = sin(t * 1.7);
  float above = 1. - smoothstep(330., 760., p.y);
  q.y -= breath * 3.2 * above;
  q.x += (p.x - 470.) * .006 * breath * exp(-pow((p.y - 420.) / 130., 2.)) * (1. - smoothstep(90., 170., abs(p.x - 470.)));
  // Balancement léger du corps entier autour des pieds.
  q.x += sin(t * .62) * 5. * (1. - smoothstep(200., 1150., p.y));
  // La tête suit la souris et accompagne la parole.
  float head = 1. - smoothstep(.8, 1.45, length((p - vec2(432., 195.)) / vec2(135., 130.)));
  float nod = sin(t * .9) * .013 + look.x * .035 + talk * sin(t * 5.3) * .014;
  q = mix(q, turn(q, vec2(432., 300.), nod), head);
  q += head * vec2(look.x * 5., look.y * 4. + talk * sin(t * 7.) * 1.5);
  // Mèche rebelle.
  q.x += sin(t * 2.3) * 4. * (1. - smoothstep(62., 104., p.y)) * (1. - smoothstep(20., 45., abs(p.x - 405.)));
  // Tresse, attachée derrière la nuque.
  float braid = smoothstep(262., 390., p.y) * (1. - smoothstep(385., 430., p.y)) * smoothstep(505., 545., p.x) * (1. - smoothstep(606., 640., p.x));
  q.x += braid * (sin(t * 1.7 - .8) * 7. - look.x * 3.);
  // Main levée : elle fait signe.
  float hand = smoothstep(560., 650., p.x) * (1. - smoothstep(190., 265., p.y)) * (1. - smoothstep(735., 790., p.x));
  q = mix(q, turn(q, vec2(610., 235.), sin(t * 1.3) * .03 + wave * sin(t * 9.) * .16), hand);
  // Pans du manteau, d'autant plus libres qu'ils sont loin des jambes.
  float coat = smoothstep(600., 1000., p.y) * smoothstep(185., 290., abs(p.x - 430.));
  q += coat * vec2(sin(t * 1.25 + p.y * .008) * 11., sin(t * 1.6 + p.x * .01) * 6.);
  gl_Position = vec4(q.x / ${W}. * 2. - 1., 1. - q.y / ${H}. * 2., 0., 1.);
}`;

const fragment = `
precision highp float;
varying vec2 uv; uniform sampler2D body, face, neon; uniform float t, energy;
void main() {
  vec4 c = texture2D(body, uv);
  // Cadrage de la tête : HEAD dans infrastructure/illustrations/expressions.py.
  vec2 h = (uv * vec2(${W}., ${H}.) - vec2(312., 60.)) / 280.;
  if (h.x > 0. && h.x < 1. && h.y > 0. && h.y < 1.) { vec4 f = texture2D(face, h); c = vec4(f.rgb * c.a + c.rgb * (1. - f.a), c.a); }
  // La lumière court le long des anneaux.
  float run = .5 + .5 * sin(t * 2.4 - uv.x * 9. + uv.y * 7.);
  vec3 glow = texture2D(neon, uv).rgb * (.15 + energy * (.35 + .75 * run * run));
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
  /** Salut de la main, de 0 à 1. */
  wave: number;
  talk: number;
}

const load = async (src: string) => {
  const img = new Image();
  img.src = src;
  await img.decode();
  return img;
};

export async function createStage(canvas: HTMLCanvasElement) {
  const layers = [boucheFermee, boucheMi, yeuxClos, ...new Set(Object.values(expressions).flat())];
  const [bodyImage, neonImage, ...faces] = await Promise.all([corps, neons, ...layers].map(load));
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
  const u = { t: at("t"), wave: at("wave"), talk: at("talk"), look: at("look"), energy: at("energy") };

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
  const texture = (unit: number, name: string, source: TexImageSource) => {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    for (const [k, v] of [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_MIN_FILTER, gl.LINEAR]] as const)
      gl.texParameteri(gl.TEXTURE_2D, k, v);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    gl.uniform1i(at(name), unit);
  };
  const face = Object.assign(document.createElement("canvas"), { width: FACE, height: FACE });
  const pen = face.getContext("2d")!;
  texture(0, "body", bodyImage!);
  texture(1, "neon", neonImage!);
  texture(2, "face", face);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

  // Silhouette réduite, pour savoir si la souris touche ORIA ou le vide autour d'elle.
  const small = Object.assign(document.createElement("canvas"), { width: W / 4, height: H / 4 });
  const smallPen = small.getContext("2d", { willReadFrequently: true })!;
  smallPen.drawImage(bodyImage!, 0, 0, small.width, small.height);
  const alpha = smallPen.getImageData(0, 0, small.width, small.height).data;

  let shown = "";
  return {
    /** x et y vont de 0 à 1 dans la fenêtre. */
    touches(x: number, y: number): boolean {
      const [px, py] = [Math.floor(x * small.width), Math.floor(y * small.height)];
      return px >= 0 && py >= 0 && px < small.width && py < small.height && alpha[(py * small.width + px) * 4 + 3]! > 60;
    },
    draw(t: number, pose: Pose) {
      const { mood, blink, mouth } = pose;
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
      gl.uniform1f(u.t, t);
      gl.uniform1f(u.wave, pose.wave);
      gl.uniform1f(u.talk, pose.talk);
      gl.uniform2f(u.look, pose.look.x, pose.look.y);
      gl.uniform1f(u.energy, mood === "pense" ? 1.3 : mood === "desolee" ? 0.3 : 0.7);
      gl.drawElements(gl.TRIANGLES, index.length, gl.UNSIGNED_SHORT, 0);
    },
  };
}
