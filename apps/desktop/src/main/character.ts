/**
 * Personnages 3D. Le ComfyUI de l'utilisateur dessine un personnage original, l'utilisateur choisit l'image, TripoSG en fait un
 * volume et Blender le prépare pour l'impression. Rien n'est téléchargé ni installé, et ComfyUI n'écoute que ce PC.
 *
 * La carte graphique ne porte pas ComfyUI et le modèle d'Aira à la fois : `rest` met ce modèle en pause, puis le ramène.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { constants } from "node:fs";
import { access, copyFile, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { Refused } from "./files";
import { objectName, shapeCharacter, type Report } from "./objects";

export interface Wish {
  name: string;
  /** Description en anglais, comprise par le modèle d'images. Vide si l'utilisateur donne son propre dessin. */
  look: string;
  ownPicture: boolean;
  /** Hauteur en mm. */
  height: number;
}
export function checkWish(args: Record<string, unknown>): Wish {
  const name = objectName(args.name);
  const ownPicture = args.own_picture === true;
  const look = typeof args.look === "string" ? args.look.replace(/[^\p{L}\p{N} ,.'-]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 600) : "";
  if (!ownPicture && look.length < 10) throw new Refused("Décris le personnage dans look, en anglais : espèce, couleurs, tenue, pose.");
  const height = args.height ?? 80;
  if (typeof height !== "number" || !(height >= 20 && height <= 250)) throw new Refused("height doit être un nombre entre 20 et 250, en mm.");
  return { name, look, ownPicture, height };
}

// --- ComfyUI -------------------------------------------------------------------

export interface Comfy {
  python: string;
  main: string;
  folder: string;
  models: string;
  checkpoint: string;
}
const exists = (path: string) => access(path, constants.F_OK).then(() => true, () => false);
const text = (value: unknown) => (typeof value === "string" ? value : "");

/** Installations terminées de Comfy Desktop, la plus récemment ouverte d'abord. */
export function installs(raw: unknown): { path: string; models: string }[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((i): i is Record<string, unknown> => typeof i === "object" && i !== null)
    .filter((i) => i.sourceId === "standalone" && i.status === "installed" && text(i.installPath))
    .sort((a, b) => (new Date(b.lastLaunchedAt as string).getTime() || 0) - (new Date(a.lastLaunchedAt as string).getTime() || 0))
    .map((i) => ({ path: text(i.installPath), models: text(i.modelDirsPrimary) }));
}

/** Fichiers sans lesquels TripoSG irait se télécharger : 8 Go ne partent jamais sans que l'utilisateur l'ait voulu. */
async function complete(folder: string): Promise<boolean> {
  const weights = await readdir(folder, { recursive: true }).catch(() => []);
  let size = 0;
  for (const f of weights) if (f.endsWith(".safetensors")) size += (await stat(join(folder, f))).size;
  return size > 6e9;
}

export async function findComfy(): Promise<Comfy> {
  const settings = join(process.env.AIRA_COMFY_DATA ?? join(process.env.APPDATA ?? join(homedir(), "AppData", "Roaming"), "Comfy Desktop"), "installations.json");
  const raw = await readFile(settings, "utf8").then((t) => JSON.parse(t) as unknown, () => null);
  let lacking = "";
  for (const { path, models: chosen } of installs(raw)) {
    const folder = join(path, "ComfyUI");
    const comfy = { folder, main: join(folder, "main.py"), python: join(folder, ".venv", "Scripts", "python.exe") };
    if (!(await exists(comfy.main)) || !(await exists(comfy.python))) continue;
    const models = chosen || join(folder, "models");
    if (!(await exists(join(folder, "custom_nodes", "ComfyUI-3D-rocm")))) lacking ||= "l'extension ComfyUI-3D-rocm";
    else if (!process.env.AIRA_COMFY_DATA && !(await complete(join(models, "triposg", "TripoSG")))) lacking ||= "le modèle TripoSG";
    else {
      const checkpoint = (await readdir(join(models, "checkpoints")).catch(() => [])).find((f) => /^animagine-xl.*\.safetensors$/i.test(f)) ?? "";
      return { ...comfy, models, checkpoint };
    }
  }
  throw new Refused(lacking ? `Il manque ${lacking} dans ComfyUI. L'utilisateur doit l'ajouter avant de créer un personnage.` : "ComfyUI n'est pas installé sur ce PC avec Comfy Desktop.");
}

type Graph = Record<string, { class_type: string; inputs: Record<string, unknown> }>;
const STYLE = "standing, facing viewer, front view, (full body, wide margin, far away, small in frame:1.3), centered, arms slightly spread, 3d toy figurine, smooth simple shapes, open round eyes, flat even lighting, (plain white background:1.3), simple background, masterpiece, high score, great score";
const AVOID = "(cropped, out of frame, close-up:1.4), closed eyes, (ground shadow, floor, pedestal, platform, stand:1.4), light rays, lens flare, multiple views, text, watermark, logo, scenery, lowres, bad anatomy, extra limbs, worst quality, low quality";

export const pictureGraph = (checkpoint: string, look: string, seed: number): Graph => ({
  1: { class_type: "CheckpointLoaderSimple", inputs: { ckpt_name: checkpoint } },
  2: { class_type: "CLIPTextEncode", inputs: { clip: ["1", 1], text: `solo, original character, ${look}, ${STYLE}` } },
  3: { class_type: "CLIPTextEncode", inputs: { clip: ["1", 1], text: AVOID } },
  4: { class_type: "EmptyLatentImage", inputs: { width: 768, height: 768, batch_size: 1 } },
  5: { class_type: "KSampler", inputs: { model: ["1", 0], positive: ["2", 0], negative: ["3", 0], latent_image: ["4", 0], seed, steps: 28, cfg: 5, sampler_name: "euler_ancestral", scheduler: "normal", denoise: 1 } },
  6: { class_type: "VAEDecode", inputs: { samples: ["5", 0], vae: ["1", 2] } },
  7: { class_type: "SaveImage", inputs: { images: ["6", 0], filename_prefix: "dessin" } },
});
export const shapeGraph = (image: string): Graph => ({
  1: { class_type: "TripoSGLoaderROCm", inputs: { precision: "fp16" } },
  2: { class_type: "LoadImage", inputs: { image } },
  5: { class_type: "InvertMask", inputs: { mask: ["2", 1] } },
  3: { class_type: "TripoSGImageToMeshROCm", inputs: { model: ["1", 0], image: ["2", 0], mask: ["5", 0], steps: 25, guidance: 7, seed: 42, octree_depth: 8, attention: "auto", keep_loaded: false } },
  4: { class_type: "SaveGLB", inputs: { mesh: ["3", 0], filename_prefix: "volume" } },
});

const pause = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((done) => {
    const timer = setTimeout(done, ms);
    signal?.addEventListener("abort", () => (clearTimeout(timer), done()), { once: true });
  });
const cancelled = (signal: AbortSignal) => {
  if (signal.aborted) throw new Refused("Création annulée.");
};
const freePort = () =>
  new Promise<number>((done, fail) => {
    const probe = createServer().on("error", fail).listen(0, "127.0.0.1", () => {
      const { port } = probe.address() as { port: number };
      probe.close(() => done(port));
    });
  });

/** Un ComfyUI déjà ouvert occupe la carte graphique, et l'utilisateur y travaille peut-être : Aira n'y touche pas. */
async function comfyOpen(): Promise<boolean> {
  const answers = [8188, 8000].map((port) => fetch(`http://127.0.0.1:${port}/system_stats`, { signal: AbortSignal.timeout(1500) }).then((r) => r.ok, () => false));
  return (await Promise.all(answers)).some(Boolean);
}

/** Le Python d'un environnement virtuel en lance un second : l'arrêt vise toute la famille. */
async function end(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null || !child.pid) return;
  const closed = new Promise<void>((done) => child.once("close", () => done()));
  if (process.platform === "win32") spawn("taskkill", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" }).on("error", () => child.kill());
  else child.kill("SIGKILL");
  await Promise.race([closed, pause(10_000)]);
}

/** Lance un ComfyUI à part, avec ses propres dossiers : ni les images ni les réglages de l'utilisateur ne changent. */
async function open(comfy: Comfy, folder: string, signal: AbortSignal) {
  const port = await freePort();
  const paths = join(folder, "modeles.yaml");
  const quoted = comfy.models.replaceAll("'", "''");
  await writeFile(paths, `aira:\n  base_path: '${quoted}'\n  checkpoints: 'checkpoints/'\n  triposg: 'triposg/'\n  vae_approx: 'vae_approx/'\n`, "utf8");
  for (const name of ["in", "out", "tmp", "user"]) await mkdir(join(folder, name), { recursive: true });
  const at = (name: string) => join(folder, name);
  const child = spawn(comfy.python, [
    comfy.main, "--listen", "127.0.0.1", "--port", String(port), "--disable-auto-launch", "--extra-model-paths-config", paths, "--input-directory", at("in"),
    "--output-directory", at("out"), "--temp-directory", at("tmp"), "--user-directory", at("user"), "--database-url", "sqlite:///:memory:",
  ], { cwd: comfy.folder, windowsHide: true, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, HF_HUB_OFFLINE: "1", TRANSFORMERS_OFFLINE: "1", PYTHONIOENCODING: "utf-8" } });
  running = child;
  let output = "";
  let dead = false;
  for (const stream of [child.stdout, child.stderr]) stream.setEncoding("utf8").on("data", (d: string) => void (output = (output + d).slice(-6000)));
  child.on("error", () => (dead = true)).on("close", () => (dead = true));
  const check = () => {
    cancelled(signal);
    if (!dead) return;
    console.error("ComfyUI :", output);
    throw new Refused("ComfyUI s'est arrêté tout seul.");
  };
  /** Pendant un calcul, ComfyUI reste parfois muet des minutes : un silence n'est pas une panne, seul un arrêt du programme en est une. */
  const ask = async (path: string, body?: unknown): Promise<unknown> => {
    const r = await fetch(`http://127.0.0.1:${port}${path}`, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)]), ...(body !== undefined && { method: "POST", body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }),
    });
    if (!r.ok) throw new Refused(`ComfyUI a refusé ce travail (${r.status}).`);
    return await r.json();
  };
  const until = async <T>(limit: number, late: string, look: () => Promise<T | null>): Promise<T> => {
    for (const stop = Date.now() + limit; Date.now() < stop; await pause(1000, signal)) {
      check();
      const found = await look().catch((e: unknown) => (e instanceof Refused ? Promise.reject(e) : null));
      if (found !== null) return found;
    }
    check();
    throw new Refused(late);
  };
  const run = async (graph: Graph, limit: number): Promise<string> => {
    const { prompt_id: id } = (await ask("/prompt", { prompt: graph }).catch(async (e: unknown) => {
      await pause(300); // le temps de savoir si le programme vient de s'arrêter
      check();
      throw e instanceof Refused ? e : new Refused("ComfyUI ne répond pas.");
    })) as { prompt_id: string };
    const done = await until(limit, "ComfyUI a mis trop de temps.", async () => {
      const entry = ((await ask(`/history/${encodeURIComponent(id)}`)) as Record<string, { status?: { status_str?: string }; outputs?: Record<string, Record<string, unknown>> }>)[id];
      return entry ?? null;
    });
    const files = Object.values(done.outputs ?? {}).flatMap((o) => Object.values(o)).flat().filter((f): f is { filename: string; subfolder?: string } => typeof (f as { filename?: unknown })?.filename === "string");
    const file = files[0];
    if (done.status?.status_str === "error" || !file || /[\\/]|\.\./.test(file.filename + (file.subfolder ?? ""))) throw new Refused("ComfyUI n'a pas réussi ce calcul. La mémoire de la carte graphique a pu manquer.");
    return join(at("out"), file.subfolder ?? "", file.filename);
  };
  await until(180_000, "ComfyUI n'a pas démarré.", async () => ((await ask("/system_stats")) ? true : null));
  return { run, input: at("in"), close: () => end(child) };
}

let running: ChildProcess | null = null;
/** À la fermeture d'Aira : ComfyUI ne doit pas rester seul sur la carte graphique. */
export function dropComfy(): void {
  if (running) void end(running);
}

/** Détoure le personnage sur un fond uni. Le script est fixe, et ne reçoit que deux chemins. */
async function cutOut(comfy: Comfy, script: string, from: string, to: string, signal: AbortSignal): Promise<boolean> {
  return await new Promise((done) => {
    const child = spawn(comfy.python, ["-I", script, from, to], { windowsHide: true, timeout: 60_000, signal, stdio: "ignore" });
    child.on("error", () => done(false)).on("close", (code) => done(code === 0));
  });
}

// --- Création --------------------------------------------------------------------

export interface Studio {
  signal: AbortSignal;
  /** Script de détourage, à côté de ceux de Blender. */
  script: string;
  step: (text: string) => void;
  /** Montre l'image avant quatre minutes de calcul. */
  choose: (picture: string, own: boolean) => Promise<"yes" | "again" | "no">;
  /** Fichier choisi par l'utilisateur, ou "". */
  pick: () => Promise<string>;
  /** Met le modèle d'Aira en pause et rend de quoi le ramener. */
  rest: () => Promise<() => Promise<void>>;
}
const TRIES = 6;

export async function checkReady(wish: Wish): Promise<Comfy> {
  const comfy = await findComfy();
  if (!wish.ownPicture && !comfy.checkpoint) throw new Refused("Il manque un modèle d'images Animagine XL dans ComfyUI.");
  if (await comfyOpen()) throw new Refused("ComfyUI est déjà ouvert et occupe la carte graphique. L'utilisateur doit le fermer d'abord.");
  return comfy;
}

/** Rend l'aperçu et les mesures. Null si l'utilisateur n'a gardé aucune image. */
export async function makeCharacter(wish: Wish, studio: Studio): Promise<{ report: Report; picture: string } | null> {
  const { signal, step } = studio;
  const comfy = await checkReady(wish);
  const folder = await mkdtemp(join(tmpdir(), "aira-perso-"));
  let engine: Awaited<ReturnType<typeof open>> | null = null;
  let wake: (() => Promise<void>) | null = null;
  try {
    const own = wish.ownPicture ? await studio.pick() : "";
    if (wish.ownPicture && !own) return null;
    const clean = join(folder, "detoure.png");
    const shown = async () => `data:image/png;base64,${(await readFile(clean)).toString("base64")}`;
    if (own) {
      if (!(await cutOut(comfy, studio.script, own, clean, signal))) throw new Refused("Je n'arrive pas à détacher le personnage du fond. Il faut une image nette, sur un fond uni.");
      if ((await studio.choose(await shown(), true)) !== "yes") return null;
    }
    step("Je prépare la carte graphique");
    wake = await studio.rest();
    cancelled(signal);
    step("J'ouvre ComfyUI");
    engine = await open(comfy, folder, signal);
    for (let i = 1; !own; i++) {
      step(i === 1 ? `Je dessine « ${wish.name} », une à deux minutes` : `Je redessine « ${wish.name} » (${i} sur ${TRIES})`);
      const drawn = await engine.run(pictureGraph(comfy.checkpoint, wish.look, Math.floor(Math.random() * 2 ** 32)), 900_000);
      if (await cutOut(comfy, studio.script, drawn, clean, signal)) {
        step("Choisis l'image");
        const choice = await studio.choose(await shown(), false);
        cancelled(signal);
        if (choice === "yes") break;
        if (choice === "no") return null;
      }
      if (i >= TRIES) throw new Refused(`Après ${TRIES} essais, aucune image ne convient. Une description plus simple aide souvent.`);
    }
    await copyFile(clean, join(engine.input, "personnage.png"));
    step(`Je sculpte « ${wish.name} », environ quatre minutes`);
    const volume = await engine.run(shapeGraph("personnage.png"), 1_500_000);
    // La suite se fait sur le processeur : le modèle d'Aira retrouve la carte sans attendre.
    await engine.close();
    engine = null;
    step("Je remets mon modèle en place");
    await wake();
    wake = null;
    step("Je prépare la pièce pour l'impression");
    return await shapeCharacter(wish.name, volume, wish.height, wish.look, signal);
  } finally {
    await engine?.close();
    if (running) await end(running);
    running = null;
    await wake?.();
    await rm(folder, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
  }
}
