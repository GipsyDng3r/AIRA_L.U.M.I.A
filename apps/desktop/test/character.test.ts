import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { checkWish, installs, makeCharacter, pictureGraph, shapeGraph, type Studio } from "../src/main/character";
import { keepLink, rest } from "../src/main/link";
import { setupObjects } from "../src/main/objects";

it("contrôle la demande", () => {
  expect(checkWish({ name: "Noisette", look: "round brown hedgehog (green scarf:9)\n<lora:x>" })).toEqual({ name: "Noisette", look: "round brown hedgehog green scarf 9 lora x", ownPicture: false, height: 80 });
  expect(checkWish({ name: "Moi", own_picture: true, height: 50 })).toMatchObject({ ownPicture: true, height: 50 });
  expect(() => checkWish({ name: "Noisette" })).toThrow("look");
  expect(() => checkWish({ name: "Noisette", look: "small red dragon", height: 900 })).toThrow("height");
  expect(() => checkWish({ name: "..", look: "small red dragon" })).toThrow("nom simple");
});

it("choisit l'installation terminée la plus récemment ouverte", () => {
  const one = { sourceId: "standalone", status: "installed", installPath: "A", modelDirsPrimary: "M", lastLaunchedAt: "2026-12-01T00:00:00Z" };
  expect(installs([one, { ...one, installPath: "B", lastLaunchedAt: "2026-12-20T00:00:00Z" }, { ...one, status: "installing" }, { sourceId: "cloud" }, null])).toEqual([{ path: "B", models: "M" }, { path: "A", models: "M" }]);
  expect(installs({})).toEqual([]);
});

it("n'emploie que TripoSG pour le volume", () => {
  expect(Object.values(shapeGraph("a.png")).map((n) => n.class_type)).toEqual(["TripoSGLoaderROCm", "LoadImage", "TripoSGImageToMeshROCm", "SaveGLB", "InvertMask"]);
  expect(pictureGraph("x.safetensors", "small red dragon", 1)[2]!.inputs.text).toContain("original character, small red dragon");
});

it("met le modèle en pause, puis le ramène tel qu'il était", async () => {
  const sent: { path: string; body: Record<string, unknown> }[] = [];
  let loaded = [{ model: "qwen", context_length: 8192 }];
  const ollama = (async (url: string, init?: RequestInit) => {
    if (url.endsWith("/api/ps")) return Response.json({ models: loaded });
    const body = JSON.parse(String(init!.body));
    sent.push({ path: new URL(url).pathname, body });
    loaded = body.keep_alive ? [{ model: "qwen", context_length: 8192 }] : [];
    return Response.json({});
  }) as typeof fetch;
  const wake = await rest(new AbortController().signal, ollama, 1);
  expect(sent).toEqual([{ path: "/api/generate", body: { model: "qwen", keep_alive: 0 } }]);
  // Pendant la pause, aucune question ne recharge le modèle.
  const told: unknown[] = [];
  const stop = new AbortController();
  const asked = vi.fn();
  void keepLink({
    fetch: asked, tell: async (_, part) => void told.push(part),
    stream: async function* (_p, _b, signal) {
      yield { event: "job", data: { id: "j", method: "POST", path: "/api/chat", body: "{}" } };
      await new Promise<void>((done) => signal.addEventListener("abort", () => done()));
    },
  }, stop.signal, 1);
  await vi.waitFor(() => expect(told).toEqual([{ status: 503, end: true }]));
  expect(asked).not.toHaveBeenCalled();
  stop.abort();
  await wake();
  expect(sent.at(-1)!.body).toEqual({ model: "qwen", keep_alive: 600, options: { num_ctx: 8192 } });
});

// Un faux ComfyUI et un faux Blender, lancés comme les vrais. Windows ne lance pas un script sous le nom de python.exe.
const unix = it.skipIf(process.platform === "win32");
const PYTHON = `#!/usr/bin/env node
const { createServer } = require("node:http"), fs = require("node:fs"), path = require("node:path");
const args = process.argv.slice(2);
if (args[0] === "-I") { fs.copyFileSync(args[2], args[3]); process.exit(0); }
const at = (n) => args[args.indexOf(n) + 1];
fs.appendFileSync(process.env.TRACE, "ouvert " + at("--listen") + " " + process.env.HF_HUB_OFFLINE + "\\n");
const jobs = {}; let n = 0;
createServer((q, r) => {
  let body = ""; q.on("data", (d) => body += d).on("end", () => {
    const send = (o) => r.end(JSON.stringify(o));
    if (q.url === "/system_stats") return send({});
    if (q.url === "/prompt") {
      const graph = JSON.parse(body).prompt, kinds = Object.values(graph).map((x) => x.class_type), id = "p" + ++n;
      const file = kinds.includes("SaveGLB") ? "volume.glb" : "dessin" + n + ".png";
      if (process.env.CRASH && file.endsWith("glb")) process.exit(9);
      fs.appendFileSync(process.env.TRACE, file + "\\n");
      fs.writeFileSync(path.join(at("--output-directory"), file), file);
      jobs[id] = { status: { status_str: "success" }, outputs: { 7: { images: [{ filename: file, subfolder: "", type: "output" }] } } };
      return send({ prompt_id: id });
    }
    send(jobs[q.url.split("/")[2]] ? { [q.url.split("/")[2]]: jobs[q.url.split("/")[2]] } : {});
  });
}).listen(Number(at("--port")), "127.0.0.1");
`;
const BLENDER = `#!/usr/bin/env node
const fs = require("node:fs"), path = require("node:path"), a = process.argv.slice(process.argv.indexOf("--") + 1);
for (const f of ["objet.stl", "objet.blend", "apercu.png"]) fs.writeFileSync(path.join(a[1], f), fs.readFileSync(a[0]));
fs.writeFileSync(path.join(a[1], "bilan.json"), JSON.stringify({ size: [40, 30, Number(a[2])], volume: 20, pieces: 1, closed: true, stand: true }));
`;
let home = "";
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "aira-test-"));
  const comfy = join(home, "Comfy (1)", "ComfyUI");
  for (const d of [join(comfy, ".venv", "Scripts"), join(comfy, "custom_nodes", "ComfyUI-3D-rocm"), join(home, "models", "checkpoints")]) await mkdir(d, { recursive: true });
  await writeFile(join(comfy, "main.py"), "");
  await writeFile(join(home, "models", "checkpoints", "animagine-xl-4.0-opt.safetensors"), "");
  await writeFile(join(home, "trace"), "");
  for (const [path, code] of [[join(comfy, ".venv", "Scripts", "python.exe"), PYTHON], [join(home, "blender"), BLENDER]] as const) {
    await writeFile(path, code);
    await chmod(path, 0o755);
  }
  await writeFile(join(home, "installations.json"), JSON.stringify([{ sourceId: "standalone", status: "installed", installPath: join(home, "Comfy (1)"), modelDirsPrimary: join(home, "models") }]));
  vi.stubEnv("AIRA_COMFY_DATA", home);
  vi.stubEnv("AIRA_BLENDER", join(home, "blender"));
  vi.stubEnv("TRACE", join(home, "trace"));
  setupObjects(join(home, "objet.py"), join(home, "objets"));
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(home, { recursive: true, force: true });
});
const wish = { name: "Noisette", look: "round brown hedgehog, green scarf", ownPicture: false, height: 80 };
function studio(...choices: ("yes" | "again" | "no")[]) {
  const events: string[] = [];
  const stop = new AbortController();
  const s: Studio = {
    signal: stop.signal, script: "detourage.py", step: () => {}, pick: async () => join(home, "trace"),
    choose: async (picture) => {
      events.push(`montre ${Buffer.from(picture.split(",")[1]!, "base64")}`);
      return choices.shift() ?? "no";
    },
    rest: async () => {
      events.push("pause");
      return async () => void events.push("retour");
    },
  };
  return { s, events, stop };
}
const trace = async () => (await readFile(join(home, "trace"), "utf8")).trim().split("\n");

unix("dessine, attend l'accord, sculpte, puis rend la carte", async () => {
  const { s, events } = studio("again", "yes");
  const made = await makeCharacter(wish, s);
  expect(made!.report).toMatchObject({ size: [40, 30, 80], stand: true });
  expect(events).toEqual(["pause", "montre dessin1.png", "montre dessin2.png", "retour"]);
  expect(await trace()).toEqual(["ouvert 127.0.0.1 1", "dessin1.png", "dessin2.png", "volume.glb"]);
  expect(await readFile(join(home, "objets", "noisette.stl"), "utf8")).toBe("volume.glb");
}, 30_000);

unix("ne sculpte rien sans accord, et rend toujours la carte", async () => {
  const no = studio("no");
  expect(await makeCharacter(wish, no.s)).toBeNull();
  expect(no.events.at(-1)).toBe("retour");
  expect(await trace()).not.toContain("volume.glb");

  vi.stubEnv("CRASH", "1");
  const crash = studio("yes");
  await expect(makeCharacter(wish, crash.s)).rejects.toThrow("arrêté tout seul");
  expect(crash.events.at(-1)).toBe("retour");
}, 30_000);

unix("s'arrête quand on le demande", async () => {
  const { s, events, stop } = studio();
  s.choose = async () => (stop.abort(), "no");
  await expect(makeCharacter(wish, s)).rejects.toThrow("annulée");
  expect(events).toEqual(["pause", "retour"]);
}, 30_000);

unix("dit ce qui manque avant de commencer", async () => {
  await rm(join(home, "Comfy (1)", "ComfyUI", "custom_nodes", "ComfyUI-3D-rocm"), { recursive: true });
  const { s, events } = studio("yes");
  await expect(makeCharacter(wish, s)).rejects.toThrow("l'extension ComfyUI-3D-rocm");
  expect(events).toEqual([]);
});
