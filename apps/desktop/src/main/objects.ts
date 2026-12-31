/**
 * Objets 3D. Aira décrit des formes et des mesures, contrôlées ici : elle n'écrit jamais de code. Blender les assemble avec
 * le script fixe blender/objet.py, puis OrcaSlicer prépare l'impression avec les profils de l'utilisateur, sans les changer.
 */
import { spawn } from "node:child_process";
import { constants } from "node:fs";
import { access, copyFile, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, extname, join } from "node:path";
import { isSensitive, Refused } from "./files";

type Vec = [number, number, number];
export interface Part {
  shape: "box" | "cylinder" | "sphere" | "torus" | "extrude" | "lathe" | "text";
  op: "add" | "cut" | "keep";
  at: Vec;
  rotate: Vec;
  repeat: { count: number; step: Vec; turn: number };
  round: number;
  size?: Vec;
  radius?: number;
  radius_top?: number;
  tube?: number;
  height?: number;
  sides?: number;
  points?: [number, number][];
  text?: string;
  letter?: number;
}
export interface Design {
  name: string;
  soften: number;
  parts: Part[];
}
export interface Report {
  /** Un socle a été ajouté pour que la figurine tienne debout. */
  stand?: boolean;
  size: Vec;
  /** En cm³. */
  volume: number;
  pieces: number;
  closed: boolean;
  /** Morceaux rapprochés pour qu'ils tiennent. */
  joined?: number;
}

const LIMIT = 1000; // mm
const MAX_COPIES = 250;

/** Nom de fichier sûr, sans rien qui change de sens pour Windows. */
export function objectName(value: unknown): string {
  const name = typeof value === "string" ? value.replace(/[^\p{L}\p{N} '_-]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 60).trim() : "";
  if (!name || /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(name)) throw new Refused("Donne un nom simple à l'objet, avec des lettres et des chiffres.");
  if (isSensitive(name)) throw new Refused("Choisis un autre nom pour cet objet.");
  return name;
}

/** Recopie champ par champ : rien d'imprévu n'atteint Blender, et une erreur dit à Aira quoi corriger. */
export function checkDesign(args: Record<string, unknown>): Design {
  const name = objectName(args.name);
  if (!Array.isArray(args.parts) || !args.parts.length || args.parts.length > 80) throw new Refused("Donne entre 1 et 80 formes dans parts.");
  let copies = 0;
  const parts = args.parts.map((raw: unknown, i): Part => {
    const bad = (why: string) => new Refused(`Forme ${i + 1} : ${why}`);
    if (typeof raw !== "object" || raw === null) throw bad("elle est illisible.");
    const p = raw as Record<string, unknown>;
    const num = (value: unknown, what: string, min: number, max = LIMIT): number => {
      if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) throw bad(`${what} doit être un nombre entre ${min} et ${max}.`);
      return value;
    };
    const vec = (value: unknown, what: string, min: number, max = LIMIT): Vec => {
      if (!Array.isArray(value) || value.length !== 3) throw bad(`${what} doit contenir trois nombres.`);
      return [num(value[0], what, min, max), num(value[1], what, min, max), num(value[2], what, min, max)];
    };
    const points = (min: number) => {
      if (!Array.isArray(p.points) || p.points.length < 3 || p.points.length > 400) throw bad("points doit contenir entre 3 et 400 points.");
      const all = p.points.map((q: unknown): [number, number] => {
        if (!Array.isArray(q) || q.length !== 2) throw bad("chaque point contient deux nombres.");
        return [num(q[0], "points", min), num(q[1], "points", -LIMIT)];
      });
      const [first, last] = [all[0]!, all.at(-1)!];
      if (first[0] === last[0] && first[1] === last[1]) all.pop();
      if (all.length < 3) throw bad("points doit contenir au moins 3 points différents.");
      return all;
    };
    const again = (p.repeat ?? {}) as Record<string, unknown>;
    const base = {
      op: p.op === undefined ? "add" as const : (["add", "cut", "keep"] as const).find((o) => o === p.op),
      at: vec(p.at ?? [0, 0, 0], "at", -LIMIT), rotate: vec(p.rotate ?? [0, 0, 0], "rotate", -360, 360), round: num(p.round ?? 0, "round", 0, 200),
      repeat: { count: num(again.count ?? 1, "repeat.count", 1, 100), step: vec(again.step ?? [0, 0, 0], "repeat.step", -LIMIT), turn: num(again.turn ?? 0, "repeat.turn", -360, 360) },
    };
    if (!base.op) throw bad("op vaut add, cut ou keep.");
    if (i === 0 && base.op !== "add") throw bad("la première forme doit être ajoutée (add).");
    if (!Number.isInteger(base.repeat.count)) throw bad("repeat.count doit être entier.");
    copies += base.repeat.count;
    const common = { ...base, op: base.op };
    const long = (what: string, min = 0.05) => num(p[what], what, min);
    switch (p.shape) {
      case "box": return { ...common, shape: "box", size: vec(p.size, "size", 0.05) };
      case "sphere": return { ...common, shape: "sphere", size: p.size === undefined && p.radius !== undefined ? [2 * long("radius"), 2 * long("radius"), 2 * long("radius")] : vec(p.size, "size", 0.05) };
      case "cylinder": {
        const sides = num(p.sides ?? 96, "sides", 3, 256);
        if (!Number.isInteger(sides)) throw bad("sides doit être entier.");
        const radius = long("radius");
        return { ...common, shape: "cylinder", radius, radius_top: num(p.radius_top ?? radius, "radius_top", 0), height: long("height"), sides };
      }
      case "torus": {
        const [radius, tube] = [long("radius"), long("tube")];
        if (tube >= radius) throw bad("tube doit être plus petit que radius.");
        return { ...common, shape: "torus", radius, tube };
      }
      case "extrude": return { ...common, shape: "extrude", points: points(-LIMIT), height: long("height") };
      case "lathe": return { ...common, shape: "lathe", points: points(0) };
      case "text": {
        if (typeof p.text !== "string" || !p.text.trim() || p.text.length > 60 || /[\u0000-\u001f]/.test(p.text)) throw bad("text doit contenir entre 1 et 60 caractères, sur une ligne.");
        return { ...common, shape: "text", text: p.text, letter: long("letter", 1), height: long("height") };
      }
      default: throw bad("shape vaut box, cylinder, sphere, torus, extrude, lathe ou text.");
    }
  });
  if (copies > MAX_COPIES) throw new Refused(`L'objet compte ${copies} formes avec les répétitions, pour ${MAX_COPIES} au plus.`);
  const soften = args.soften ?? 0;
  if (typeof soften !== "number" || !(soften >= 0 && soften <= 10)) throw new Refused("soften doit être un nombre entre 0 et 10.");
  return { name, soften, parts };
}

const french = (n: number) => String(Math.round(n * 10) / 10).replace(".", ",");
export const measures = (r: Report) => `${r.size.map(french).join(" × ")} mm (largeur × profondeur × hauteur)`;

// --- Programmes --------------------------------------------------------------

const exists = (path: string) => access(path, constants.F_OK).then(() => true, () => false);
const programs = () => [process.env.ProgramFiles, process.env["ProgramFiles(x86)"], process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, "Programs")].filter((p): p is string => !!p);

/** Le Blender installé le plus récent, à partir de 4.2. */
export function newestBlender(folders: readonly string[]): string | null {
  const known = folders.map((f) => ({ f, v: /^Blender (\d+)\.(\d+)$/i.exec(f) })).filter((x) => x.v).map(({ f, v }) => ({ f, n: Number(v![1]) * 100 + Number(v![2]) }));
  return known.filter((x) => x.n >= 402).sort((a, b) => b.n - a.n)[0]?.f ?? null;
}
async function findBlender(): Promise<string> {
  if (process.env.AIRA_BLENDER) return process.env.AIRA_BLENDER;
  for (const root of programs()) {
    const folder = newestBlender(await readdir(join(root, "Blender Foundation")).catch(() => []));
    const path = folder && join(root, "Blender Foundation", folder, "blender.exe");
    if (path && (await exists(path))) return path;
    const steam = join(root, "Steam", "steamapps", "common", "Blender", "blender.exe");
    if (await exists(steam)) return steam;
  }
  throw new Refused("Blender 4.2 ou plus récent n'est pas installé sur ce PC. Il est gratuit sur blender.org.");
}
async function findSlicer(): Promise<string> {
  if (process.env.AIRA_ORCA) return process.env.AIRA_ORCA;
  for (const root of programs()) {
    const path = join(root, "OrcaSlicer", "orca-slicer.exe");
    if (await exists(path)) return path;
  }
  throw new Refused("OrcaSlicer n'est pas installé sur ce PC.");
}

/** Lance un programme sans fenêtre ni ligne de commande interprétée, et l'arrête si la demande s'arrête. */
async function run(exe: string, args: string[], limit: number, signal: AbortSignal): Promise<{ code: number | null; output: string }> {
  return await new Promise((done, fail) => {
    const child = spawn(exe, args, { windowsHide: true, timeout: limit, signal, stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    const keep = (d: string) => void (output = (output + d).slice(-8000));
    child.stdout.setEncoding("utf8").on("data", keep);
    child.stderr.setEncoding("utf8").on("data", keep);
    child.on("error", (e) => fail(signal.aborted ? new Refused("Demande annulée.") : e));
    child.on("close", (code) => done({ code, output }));
  });
}
async function inScratch<T>(work: (folder: string) => Promise<T>): Promise<T> {
  const folder = await mkdtemp(join(tmpdir(), "aira-3d-"));
  try {
    return await work(folder);
  } finally {
    await rm(folder, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
  }
}

// --- Atelier -----------------------------------------------------------------

let script = "";
let shelf = "";
/** `path` : le script fixe. `folder` : là où restent les objets, pour les modifier ou les imprimer plus tard. */
export function setupObjects(path: string, folder: string): void {
  script = path;
  shelf = folder;
}
const kept = (name: string, kind: "json" | "stl" | "blend") => join(shelf, `${name.toLowerCase()}.${kind}`);

export async function buildObject(design: Design, separate: boolean, signal: AbortSignal): Promise<{ report: Report; picture: string }> {
  const blender = await findBlender();
  return await inScratch(async (folder) => {
    const source = join(folder, "description.json");
    await writeFile(source, JSON.stringify({ ...design, separate }), "utf8");
    const { code, output } = await run(blender, ["--background", "--factory-startup", "--disable-autoexec", "--python-exit-code", "3", "--python", script, "--", source, folder], 240_000, signal);
    return await keepDraft(design.name, folder, code, output, design);
  });
}

/** Volume fait par ComfyUI : allégé, posé sur ses pieds et rangé avec les autres objets. */
export async function shapeCharacter(name: string, volume: string, height: number, look: string, signal: AbortSignal): Promise<{ report: Report; picture: string }> {
  const blender = await findBlender();
  return await inScratch(async (folder) => {
    const fixed = join(dirname(script), "personnage.py");
    const { code, output } = await run(blender, ["--background", "--factory-startup", "--python-exit-code", "3", "--python", fixed, "--", volume, folder, String(height)], 420_000, signal);
    return await keepDraft(name, folder, code, output, { name, personnage: look || "d'après une image de l'utilisateur", hauteur: height });
  });
}

/** Range ce que Blender a produit, et rend son aperçu et son bilan. */
async function keepDraft(name: string, folder: string, code: number | null, output: string, description: object): Promise<{ report: Report; picture: string }> {
  const text = await readFile(join(folder, "bilan.json"), "utf8").catch(() => "");
  if (code !== 0 || !text) {
    console.error("Blender :", code, output);
    throw new Refused("Blender n'a pas réussi à construire cet objet. Simplifie les formes, ou évite celles qui se touchent sans se chevaucher.");
  }
  const picture = `data:image/png;base64,${(await readFile(join(folder, "apercu.png"))).toString("base64")}`;
  await mkdir(shelf, { recursive: true });
  seen.delete(name.toLowerCase());
  await copyFile(join(folder, "objet.stl"), kept(name, "stl"));
  await copyFile(join(folder, "objet.blend"), kept(name, "blend"));
  await writeFile(kept(name, "json"), JSON.stringify(description), "utf8");
  return { report: JSON.parse(text) as Report, picture };
}

/** Copie sous un nom libre : rien n'est jamais écrasé. */
async function saveNew(sources: [string, string][], folder: string, name: string): Promise<string> {
  await mkdir(folder, { recursive: true });
  for (let i = 1; i < 1000; i++) {
    const free = i === 1 ? name : `${name} (${i})`;
    const targets = sources.map(([from, end]) => [from, join(folder, free + end)] as const);
    if ((await Promise.all(targets.map(([, to]) => exists(to)))).some(Boolean)) continue;
    for (const [from, to] of targets) await copyFile(from, to, constants.COPYFILE_EXCL);
    return free;
  }
  throw new Refused("Trop d'objets portent ce nom.");
}
export const saveObject = (name: string, folder: string) => saveNew([[kept(name, "stl"), ".stl"], [kept(name, "blend"), ".blend"]], folder, name);

/** Description d'un objet déjà fait, ou la liste des objets. */
export async function recall(wanted: string): Promise<string> {
  const names = (await readdir(shelf).catch(() => [])).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5));
  if (!wanted) return names.length ? `Objets déjà faits : ${names.join(", ")}.` : "Aucun objet n'a encore été fait.";
  return await readFile(kept(objectName(wanted), "json"), "utf8").catch(() => {
    throw new Refused(`Aucun objet ne s'appelle « ${wanted} ». ${names.length ? `Objets déjà faits : ${names.join(", ")}.` : ""}`);
  });
}

// --- Impression --------------------------------------------------------------

export interface Profiles {
  machine: string[];
  process: string[];
  filament: string[];
}
const orcaData = () => process.env.AIRA_ORCA_DATA ?? join(process.env.APPDATA ?? join(homedir(), "AppData", "Roaming"), "OrcaSlicer");

/** Profils faits par l'utilisateur. Seuls leurs noms de fichiers sont lus : une adresse ou une clé d'imprimante reste chez OrcaSlicer. */
async function profiles(): Promise<{ root: string; found: Profiles }> {
  const users = join(orcaData(), "user");
  const accounts = await readdir(users).catch(() => []);
  // « default » sert sans compte ; sinon, le dossier porte le numéro du compte.
  for (const account of [...accounts.filter((a) => a !== "default"), "default"]) {
    const names = async (kind: string) => (await readdir(join(users, account, kind)).catch(() => [])).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5));
    const found = { machine: await names("machine"), process: await names("process"), filament: await names("filament") };
    if (found.machine.length && found.process.length && found.filament.length) return { root: join(users, account), found };
  }
  throw new Refused("OrcaSlicer n'a pas de profils personnels d'imprimante, de filament et de qualité. L'utilisateur doit d'abord les enregistrer dans OrcaSlicer.");
}

const words = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().split(/[^\p{L}\p{N}.]+/u).filter(Boolean);
const MATERIALS = ["pla", "petg", "tpu", "abs", "asa", "pa", "pc", "nylon"];
const material = (name: string) => MATERIALS.find((m) => words(name).includes(m));

/** Le profil demandé, sinon le seul possible. Dans le doute, la liste revient à Aira, qui pose la question. */
function pick(names: readonly string[], wanted: string, what: string): string {
  const asked = words(wanted);
  const exact = names.find((n) => n.toLowerCase() === wanted.trim().toLowerCase());
  const found = exact ? [exact] : names.filter((n) => asked.every((w) => words(n).includes(w)));
  if (found.length === 1) return found[0]!;
  throw new Refused(`${found.length ? "Plusieurs profils conviennent" : "Aucun profil ne convient"} pour ${what}. Demande à l'utilisateur lequel prendre : ${(found.length ? found : names).join(" ; ")}.`);
}
export function pickProfiles(all: Profiles, wanted: { filament: string; quality: string; printer: string }) {
  const machine = pick(all.machine, wanted.printer, "l'imprimante");
  const filament = pick(all.filament, wanted.filament, "le filament");
  // Un réglage de qualité fait pour une autre matière ne convient pas : « PETG 0.2mm » ne sert pas au PLA.
  const kind = material(filament);
  const suited = all.process.filter((n) => !material(n) || material(n) === kind);
  const own = suited.filter((n) => material(n) === kind);
  return { machine, filament, process: pick(wanted.quality ? suited : own.length ? own : suited, wanted.quality, "la qualité") };
}

/** Réglages changés pour cette seule impression : option d'OrcaSlicer et sa valeur. */
export type Tuning = Record<string, string>;
const PATTERNS: Record<string, string> = {
  cubic: "cubique", adaptivecubic: "cubique adaptatif", gyroid: "gyroïde", grid: "grille", honeycomb: "nid d'abeille", "3dhoneycomb": "nid d'abeille 3D",
  triangles: "triangles", "tri-hexagon": "tri-hexagone", rectilinear: "rectiligne", crosshatch: "hachures croisées", concentric: "concentrique", lightning: "éclair",
};

/** Seuls ces réglages passent, avec des valeurs contrôlées : le reste vient toujours des profils de l'utilisateur. */
export function checkTuning(args: Record<string, unknown>): Tuning {
  const tuning: Tuning = {};
  const num = (key: string, min: number, max: number, whole: boolean, use: (n: number) => void) => {
    const value = args[key];
    if (value === undefined || value === null) return;
    if (typeof value !== "number" || !(value >= min && value <= max) || (whole && !Number.isInteger(value))) throw new Refused(`${key} doit être un nombre${whole ? " entier" : ""} entre ${min} et ${max}.`);
    use(value);
  };
  num("infill", 0, 100, true, (n) => (tuning.sparse_infill_density = `${n}%`));
  if (args.pattern !== undefined && args.pattern !== null) {
    if (typeof args.pattern !== "string" || !Object.hasOwn(PATTERNS, args.pattern)) throw new Refused(`pattern vaut ${Object.keys(PATTERNS).join(", ")}.`);
    tuning.sparse_infill_pattern = args.pattern;
  }
  num("walls", 1, 30, true, (n) => (tuning.wall_loops = String(n)));
  num("top_layers", 0, 50, true, (n) => (tuning.top_shell_layers = String(n)));
  num("bottom_layers", 0, 50, true, (n) => (tuning.bottom_shell_layers = String(n)));
  num("layer_height", 0.04, 1, false, (n) => (tuning.layer_height = String(n)));
  if (args.supports !== undefined && args.supports !== null) {
    if (typeof args.supports !== "boolean") throw new Refused("supports vaut true ou false.");
    tuning.enable_support = args.supports ? "1" : "0";
  }
  num("brim", 0, 50, false, (n) => {
    tuning.brim_type = n ? "outer_only" : "no_brim";
    if (n) tuning.brim_width = String(n);
  });
  return tuning;
}

/** Les réglages changés, tels que le G-code les donne : ce qui est annoncé est ce qui sera imprimé. */
export function applied(tuning: Tuning, gcode: string): string {
  const real = (key: string) => new RegExp(`^; ${key} = (.*?)\\r?$`, "m").exec(gcode)?.[1] ?? "?";
  const say: Record<string, (v: string) => string> = {
    sparse_infill_density: (v) => `remplissage ${v.replace("%", " %")}`, sparse_infill_pattern: (v) => `motif ${PATTERNS[v] ?? v}`,
    wall_loops: (v) => `${v} contour${v === "1" ? "" : "s"}`, top_shell_layers: (v) => `couches du dessus : ${v}`, bottom_shell_layers: (v) => `couches du dessous : ${v}`,
    layer_height: (v) => `couches de ${v.replace(".", ",")} mm`, enable_support: (v) => (v === "1" ? "avec supports" : "sans supports"),
    brim_type: (v) => (v === "no_brim" ? "sans bordure" : `bordure de ${real("brim_width").replace(".", ",")} mm`),
  };
  return Object.keys(tuning).filter((k) => say[k]).map((k) => say[k]!(real(k))).join(", ");
}

/** Ce qu'on imprime : un objet d'Aira, ou un fichier de l'utilisateur. */
export interface Piece {
  name: string;
  file: string;
}
/** Fichiers de l'utilisateur déjà préparés depuis le démarrage : « plutôt 100 % » ne redemande pas lequel. */
const seen = new Map<string, Piece>();
export const PRINTABLE = ["stl", "3mf", "obj"];

export function userPiece(file: string): Piece {
  if (!PRINTABLE.includes(extname(file).slice(1).toLowerCase())) throw new Refused("Aira prépare les fichiers STL, 3MF et OBJ. Un modèle SolidWorks ou STEP doit d'abord être exporté en STL.");
  let name = "Pièce";
  try {
    name = objectName(basename(file, extname(file)));
  } catch {
    // Un nom imprononçable n'empêche pas d'imprimer.
  }
  const piece = { name, file };
  seen.set(name.toLowerCase(), piece);
  return piece;
}
export async function namedPiece(wanted: string): Promise<Piece> {
  const name = objectName(wanted);
  const known = seen.get(name.toLowerCase());
  if (known) return known;
  const file = kept(name, "stl");
  if (await exists(file)) return { name, file };
  throw new Refused(`Aira n'a pas fait d'objet nommé « ${name} ». Si c'est une pièce de l'utilisateur, rappelle pc_3d_print avec les mêmes réglages mais sans name ni path : il choisira le fichier. ${await recall("")}`);
}

export interface Prepared {
  machine: string;
  filament: string;
  process: string;
  /** Réglages changés, en clair. Vide si aucun. */
  changes: string;
  time: string;
  grams: string;
  /** Range le projet et le G-code, et renvoie le nom choisi. */
  save: (folder: string) => Promise<string>;
}

/** Découpe l'objet en couches avec les profils choisis, puis confie le résultat à `use`, avant que tout soit effacé. */
export async function prepare<T>({ name, file: source }: Piece, wanted: { filament: string; quality: string; printer: string }, tuning: Tuning, signal: AbortSignal, use: (p: Prepared) => Promise<T>): Promise<T> {
  const slicer = await findSlicer();
  const { root, found } = await profiles();
  const chosen = pickProfiles(found, wanted);
  const file = (kind: keyof Profiles) => join(root, kind, `${chosen[kind]}.json`);
  if ([chosen.machine, chosen.process, chosen.filament].some((n) => n.includes(";"))) throw new Refused("Un profil contient un point-virgule dans son nom : OrcaSlicer ne peut pas l'ouvrir ainsi.");
  return await inScratch(async (folder) => {
    const end = extname(source).toLowerCase();
    const model = join(folder, `objet${end}`);
    await copyFile(source, model).catch(() => {
      throw new Refused(`Le fichier de « ${name} » n'est plus lisible.`);
    });
    const settings = ["--datadir", orcaData(), "--load-settings", `${file("machine")};${file("process")}`, "--load-filaments", file("filament"),
      // OrcaSlicer les applique par-dessus les profils, dans le projet seulement : aucun fichier de profil n'est écrit.
      ...Object.entries(tuning).map(([key, value]) => `--${key.replaceAll("_", "-")}=${value}`),
      // Un projet garde la disposition choisie par l'utilisateur.
      ...(end === ".3mf" ? [] : ["--arrange", "1"]), "--outputdir", folder];
    const sliced = await run(slicer, [...settings, "--slice", "0", "--export-3mf", "decoupe.3mf", model], 240_000, signal);
    const gcode = join(folder, "plate_1.gcode");
    if (sliced.code !== 0 || !(await exists(gcode))) {
      const why = await readFile(join(folder, "result.json"), "utf8").then((t) => String((JSON.parse(t) as { error_string?: unknown }).error_string ?? ""), () => "");
      console.error("OrcaSlicer :", sliced.code, sliced.output);
      throw new Refused(`OrcaSlicer n'a pas pu préparer l'impression. ${why ? `Il répond : ${why.slice(0, 300)}` : "Vérifie que l'objet tient sur le plateau."}`);
    }
    if (await exists(join(folder, "plate_2.gcode"))) throw new Refused("Ce projet a plusieurs plateaux. L'utilisateur doit enregistrer la pièce voulue dans un fichier à part, en STL.");
    const project = await run(slicer, [...settings, "--export-3mf", "projet.3mf", model], 120_000, signal);
    if (project.code !== 0) throw new Refused("OrcaSlicer n'a pas pu écrire le projet.");
    const text = await readFile(gcode, "latin1");
    return await use({
      ...chosen,
      changes: applied(tuning, text),
      time: /estimated printing time \(normal mode\) = (.+)/.exec(text)?.[1]?.trim() ?? "inconnue",
      grams: /total filament used \[g\] = ([\d.]+)/.exec(text)?.[1]?.replace(".", ",") ?? "?",
      save: (target) => saveNew([[join(folder, "projet.3mf"), ".3mf"], [gcode, ".gcode"]], target, name),
    });
  });
}

/** Ouvre le projet dans OrcaSlicer. L'impression se lance là-bas, par l'utilisateur. */
export async function showInSlicer(path: string): Promise<void> {
  const slicer = await findSlicer();
  await new Promise<void>((done, fail) => {
    const child = spawn(slicer, [path], { detached: true, stdio: "ignore" });
    child.on("error", fail);
    child.on("spawn", () => (child.unref(), done()));
  });
}
