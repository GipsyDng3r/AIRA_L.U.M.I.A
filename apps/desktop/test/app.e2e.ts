/**
 * Parcours complet dans la vraie application, contre un faux serveur.
 * AIRA_EXE : application installée à essayer, à la place du dossier de développement.
 */
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { OfflineTts, writeWave } from "sherpa-onnx-node";
import { _electron, type ElectronApplication, type Page } from "playwright";
import { afterAll, beforeAll, expect, it } from "vitest";
import { startServer } from "./fake-server";

const shots = join(import.meta.dirname, "..", "test-results");
let server: Awaited<ReturnType<typeof startServer>>;
let app: ElectronApplication;
let avatar: Page;
let chat: Page;
// Un nom accentué, comme peut l'être celui d'un compte Windows.
const data = mkdtempSync(join(tmpdir(), "aira-zoé-"));

/** Réglages d'OrcaSlicer, à la place de ceux du compte. */
const orca = mkdtempSync(join(tmpdir(), "aira-orca-"));

/** Ce que le faux micro entend : la voix d'Aira fait la question, puis se tait. Chromium veut un chemin sans accent. */
const question = join(mkdtempSync(join(tmpdir(), "aira-micro-")), "question.wav");
function record() {
  const voice = new OfflineTts({
    model: {
      supertonic: {
        durationPredictor: "voice/duration_predictor.int8.onnx", textEncoder: "voice/text_encoder.int8.onnx",
        vectorEstimator: "voice/vector_estimator.int8.onnx", vocoder: "voice/vocoder.int8.onnx",
        ttsJson: "voice/tts.json", unicodeIndexer: "voice/unicode_indexer.bin", voiceStyle: "voice/voice.bin",
      },
      numThreads: 2,
    },
    maxNumSentences: 1,
  });
  const { samples, sampleRate } = voice.generate({
    text: "Aira, quel temps fait-il demain à Toulouse ?",
    generationConfig: { sid: 3, speed: 1, numSteps: 8, silenceScale: 0.2, extra: { lang: "fr" } },
  });
  // Une seconde de silence avant, trois après.
  const padded = new Float32Array(samples.length + 4 * sampleRate);
  padded.set(samples, sampleRate);
  writeWave(question, { samples: padded, sampleRate });
}

async function launch() {
  const exe = process.env.AIRA_EXE;
  const mic = ["--use-fake-device-for-media-stream", `--use-file-for-fake-audio-capture=${question}%noloop`];
  app = await _electron.launch({
    ...(exe ? { executablePath: exe, args: mic } : { args: [".", ...mic, ...(process.platform === "linux" ? ["--no-sandbox"] : [])] }),
    env: { ...(process.env as Record<string, string>), AIRA_DATA: data, AIRA_ORCA_DATA: orca, AIRA_COUCOU: "13000" },
  });
  const find = async (name: string) => {
    for (;;) {
      const page = app.windows().find((w) => w.url().includes(name));
      if (page) return page;
      await new Promise((r) => setTimeout(r, 100));
    }
  };
  [avatar, chat] = [await find("avatar.html"), await find("chat.html")];
  for (const p of [avatar, chat]) p.on("pageerror", (e) => console.error("Erreur de page :", e));
}
const windows = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => ({ url: w.webContents.getURL(), visible: w.isVisible(), bounds: w.getBounds() })));
const chatVisible = async () => (await windows()).find((w) => w.url.includes("chat"))!.visible;

beforeAll(async () => {
  mkdirSync(shots, { recursive: true });
  record();
  // Hors de Windows, un modèle déjà téléchargé peut servir : AIRA_ECOUTE donne son dossier.
  if (process.env.AIRA_ECOUTE) cpSync(process.env.AIRA_ECOUTE, join(data, "ecoute"), { recursive: true });
  server = await startServer();
  // Une note des versions 0.6, gardée sur le PC.
  writeFileSync(join(data, "aira.json"), JSON.stringify({ notes: [{ id: "vieille", app: "Blender", text: "F12 calcule l'image." }] }));
  await launch();
}, 60_000);
afterAll(async () => {
  await app?.close();
  server?.close();
}, 40_000);

it("se connecte au serveur", async () => {
  await expect.poll(chatVisible).toBe(true);
  await chat.getByLabel("Adresse d'Aira Server").fill("http://exemple.fr");
  await chat.getByRole("button", { name: "Continuer" }).click();
  await chat.getByText("doit commencer par https://").waitFor();
  await chat.getByLabel("Adresse d'Aira Server").fill(server.url);
  await chat.getByRole("button", { name: "Continuer" }).click();
  await chat.getByLabel("Adresse e-mail").fill("a@b.fr");
  await chat.getByLabel("Mot de passe").fill("mauvais-mdp");
  await chat.getByRole("button", { name: "Se connecter" }).click();
  await chat.getByText("Adresse ou mot de passe incorrect.").waitFor();
  await chat.getByLabel("Mot de passe").fill("motdepasse1");
  await chat.getByRole("button", { name: "Se connecter" }).click();
  await chat.getByText("Salut Ludo !").waitFor();
  await expect.poll(() => server.notes).toEqual([{ id: "n1", app: "Blender", note: "F12 calcule l'image." }]);
  await expect.poll(() => JSON.parse(readFileSync(join(data, "aira.json"), "utf8")).notes).toEqual([]);
}, 30_000);

it("dessine Aira, sur un fond transparent", async () => {
  const look = async () => {
    const png = await avatar.screenshot({ path: join(shots, "avatar.png"), omitBackground: true });
    return avatar.evaluate(async (src) => {
      const img = new Image();
      img.src = src;
      await img.decode();
      const pen = Object.assign(document.createElement("canvas"), { width: img.width, height: img.height }).getContext("2d")!;
      pen.drawImage(img, 0, 0);
      return [[0.56, 0.6], [0.02, 0.02]].map(([x, y]) => pen.getImageData(img.width * x!, img.height * y!, 1, 1).data[3]!);
    }, `data:image/png;base64,${png.toString("base64")}`);
  };
  // Les dessins en haute définition mettent un instant à se lire.
  await expect.poll(async () => (await look())[0], { timeout: 15_000 }).toBeGreaterThan(250);
  const corner = (await look())[1];
  expect(corner).toBe(0);
});

it("envoie un fichier et une question, affiche la réponse et la lit à voix haute", async () => {
  // Le son produit par la voix est compté à son arrivée dans l'avatar.
  await avatar.evaluate(() => {
    const w = window as unknown as { spoken: { rate: number; seconds: number; peak: number }[] };
    w.spoken = [];
    window.aira.onAvatar((e) => {
      if (e.type !== "speech") return;
      const part = { rate: e.rate, seconds: e.samples.length / e.rate, peak: e.samples.reduce((a, b) => Math.max(a, Math.abs(b)), 0) };
      // Estelle envoie chaque phrase en plusieurs morceaux.
      const last = e.more ? w.spoken.at(-1) : undefined;
      if (last) Object.assign(last, { seconds: last.seconds + part.seconds, peak: Math.max(last.peak, part.peak) });
      else w.spoken.push(part);
    });
  });
  await chat.locator("input[type=file]").setInputFiles({ name: "été.txt", mimeType: "text/plain", buffer: Buffer.from("bonjour") });
  await chat.getByText("été.txt").waitFor();
  await chat.getByLabel("Message").fill("Une idée pour ce soir ?");
  await chat.getByLabel("Message").press("Enter");
  await chat.getByLabel("Aira réfléchit").waitFor();
  await chat.getByText("Je cherche « idées soirée »…").waitFor();
  await avatar.screenshot({ path: join(shots, "avatar-cherche.png"), omitBackground: true });
  await chat.getByRole("button", { name: "idées.pdf" }).waitFor();
  await chat.screenshot({ path: join(shots, "chat.png"), omitBackground: true });
  const spoken = () => avatar.evaluate(() => (window as unknown as { spoken: { rate: number; seconds: number; peak: number }[] }).spoken);
  await expect.poll(async () => (await spoken()).length, { timeout: 30_000 }).toBeGreaterThanOrEqual(2);
  const all = await spoken();
  expect(all.every((s) => s.peak > 0.05 && s.seconds > 0.3)).toBe(true);
  // 44,1 kHz : c'est bien la voix du serveur. Les phrases qui attendent partent ensemble.
  expect(all.every((s) => s.rate === 44_100)).toBe(true);
  const asked = () => server.seen.filter((r) => r.path === "/voice").map((r) => JSON.parse(r.body) as { text: string; conversation_id: string });
  await expect.poll(() => asked().map((a) => a.text).join(" "), { timeout: 20_000 }).toContain("Laquelle te tente ?");
  expect(asked().length).toBeLessThan(5);
  expect(asked()[0]).toMatchObject({ text: "Bien sûr !", conversation_id: "c1" });
  await avatar.screenshot({ path: join(shots, "avatar-parle.png"), omitBackground: true });
  // Le bureau entier, tel qu'on le voit : fenêtres transparentes comprises.
  if (process.platform === "win32") {
    const file = join(shots, "bureau.png").replaceAll("'", "''");
    execFileSync("powershell", ["-NoProfile", "-Command", `Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $b=[Windows.Forms.SystemInformation]::VirtualScreen; $i=New-Object Drawing.Bitmap $b.Width,$b.Height; [Drawing.Graphics]::FromImage($i).CopyFromScreen($b.Location,[Drawing.Point]::Empty,$b.Size); $i.Save('${file}')`]);
  }
  const sent = server.seen.find((r) => r.path === "/conversations/c1/messages")!;
  expect(JSON.parse(sent.body)).toMatchObject({ content: "Une idée pour ce soir ?", document_ids: ["d1"] });
}, 180_000);

it("dit que la clé manque, et parle avec Estelle", async () => {
  server.voice.keyless = true;
  await avatar.evaluate(() => void ((window as unknown as { spoken: unknown[] }).spoken = []));
  const before = server.seen.filter((r) => r.path === "/voice").length;
  await chat.evaluate(() => window.aira.call("tryVoice"));
  await chat.getByText("Il manque la clé OpenRouter sur le serveur d'Aira.").first().waitFor();
  const rates = () => avatar.evaluate(() => (window as unknown as { spoken: { rate: number }[] }).spoken.map((s) => s.rate));
  // L'explication, puis la phrase, sans redemander au serveur.
  await expect.poll(rates, { timeout: 100_000 }).toEqual([24_000, 24_000]);
  expect(server.seen.filter((r) => r.path === "/voice").length).toBe(before + 1);
  server.voice.keyless = false;
}, 120_000);

it("propose de continuer quand le budget est atteint", async () => {
  server.fail.next = "confirmation_budget";
  await chat.getByLabel("Message").fill("Encore une ?");
  await chat.getByRole("button", { name: "Envoyer" }).click();
  await chat.getByText("Limite de budget atteinte.").waitFor();
  await chat.getByRole("button", { name: "Continuer quand même" }).click();
  await expect.poll(() => JSON.parse(server.seen.filter((r) => r.path.endsWith("/messages")).at(-1)!.body)).toMatchObject({ retry: true, confirm_over_budget: true });
  await chat.getByRole("button", { name: "Envoyer" }).waitFor();
}, 30_000);

it("suit la réponse dans une nouvelle conversation, et revient à la précédente", async () => {
  await chat.getByLabel("Message").fill("Dessine un cube");
  await chat.getByRole("button", { name: "Envoyer" }).click();
  await chat.getByText("Voilà ton cube.").waitFor();
  await expect.poll(() => chat.locator(".title").textContent()).toBe("Un cube");
  await expect.poll(() => chat.locator(".messages article").count()).toBe(2);
  await chat.getByRole("button", { name: /^Revenir à/ }).click();
  await expect.poll(() => chat.locator(".title").textContent()).toBe("Idées pour ce soir");
  expect(await chat.getByText("Nouveau sujet").count()).toBe(0);
}, 30_000);

it("prévient quand une mission se termine", async () => {
  await app.evaluate(({ Notification }) => {
    const g = globalThis as unknown as { shown: string[] };
    g.shown = [];
    const show = Notification.prototype.show;
    Notification.prototype.show = function () {
      g.shown.push(`${this.title} : ${this.body}`);
      show.call(this);
    };
  });
  Object.assign(server.mission, { status: "completed", report: "## Verdict\n\nLe deuxième est le meilleur." });
  await expect.poll(() => app.evaluate(() => (globalThis as unknown as { shown: string[] }).shown), { timeout: 20_000 }).toEqual(["Comparer trois aspirateurs : Terminée"]);
  await chat.getByRole("button", { name: "Missions" }).click();
  await chat.getByRole("button", { name: /Comparer trois aspirateurs/ }).click();
  await chat.getByText("Le deuxième est le meilleur.").waitFor();
  await chat.screenshot({ path: join(shots, "mission.png"), omitBackground: true });
}, 40_000);

it("laisse passer les clics autour d'Aira et ouvre la bulle quand on la touche", async () => {
  const size = await avatar.evaluate(() => ({ w: innerWidth, h: innerHeight }));
  await app.evaluate(({ BrowserWindow }) => {
    const g = globalThis as unknown as { through: boolean };
    const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes("avatar"))!;
    const set = w.setIgnoreMouseEvents.bind(w);
    w.setIgnoreMouseEvents = (ignore, o) => {
      g.through = ignore;
      set(ignore, o);
    };
  });
  const through = () => app.evaluate(() => (globalThis as unknown as { through: boolean }).through);
  await avatar.mouse.move(size.w * 0.5, size.h * 0.45);
  await expect.poll(through).toBe(false);
  await avatar.mouse.move(size.w * 0.04, size.h * 0.03);
  await expect.poll(through).toBe(true);
  await avatar.mouse.move(size.w * 0.5, size.h * 0.45);
  for (const visible of [false, true]) {
    await avatar.mouse.down();
    await avatar.mouse.up();
    await expect.poll(chatVisible).toBe(visible);
  }
});

it.runIf(process.platform === "win32")("revient au premier plan quand Windows l'en a retirée", async () => {
  const handle = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes("avatar"))!.getNativeWindowHandle().readBigUInt64LE().toString());
  // Une fenêtre ordinaire agrandie, Aira envoyée tout en bas, puis une fenêtre en plein écran.
  const script = `
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Windows.Forms
Add-Type @"
using System; using System.Runtime.InteropServices;
public static class Z {
  [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr w, uint c);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr w, IntPtr after, int x, int y, int cx, int cy, uint f);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr w);
  public static bool Above(IntPtr a, IntPtr b) { for (var w = GetWindow(b, 3); w != IntPtr.Zero; w = GetWindow(w, 3)) if (w == a) return true; return false; }
}
"@
$aira = [IntPtr]::new([long]${handle})
function Wait($s) { $until = (Get-Date).AddSeconds($s); while ((Get-Date) -lt $until) { [Windows.Forms.Application]::DoEvents(); Start-Sleep -Milliseconds 50 } }
$f = New-Object Windows.Forms.Form
$f.WindowState = "Maximized"; $f.Show(); [void][Z]::SetForegroundWindow($f.Handle); Wait 1
[void][Z]::SetWindowPos($aira, [IntPtr]1, 0, 0, 0, 0, 0x13)
"perdue=" + [Z]::Above($f.Handle, $aira)
Wait 7
"revenue=" + [Z]::Above($aira, $f.Handle)
$f.WindowState = "Normal"; $f.FormBorderStyle = "None"; $f.Bounds = [Windows.Forms.Screen]::PrimaryScreen.Bounds
$f.Activate(); [void][Z]::SetForegroundWindow($f.Handle); Wait 8
"plein-ecran-devant=" + [Z]::Above($f.Handle, $aira)
$f.Close(); Wait 7
"fini"`;
  const seen = execFileSync("powershell", ["-NoProfile", "-STA", "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64")]).toString();
  process.stderr.write(`[premier plan] ${seen.replace(/\s+/g, " ")}\n`);
  expect(seen).toContain("perdue=True");
  expect(seen).toContain("revenue=True");
}, 90_000);

it("règle la taille, la voix et le raccourci", async () => {
  await chat.evaluate(() => window.aira.call("view", "settings"));
  await chat.getByLabel("Taille d'Aira").selectOption("grande");
  await expect.poll(async () => (await windows()).find((w) => w.url.includes("avatar"))!.bounds.height).toBe(640);
  await chat.getByRole("button", { name: /Ctrl/ }).click();
  await chat.keyboard.press("Control+Alt+KeyJ");
  await chat.getByRole("button", { name: "Ctrl + Alt + J" }).waitFor();
  await chat.screenshot({ path: join(shots, "reglages.png"), omitBackground: true });
  await avatar.screenshot({ path: join(shots, "avatar-grande.png"), omitBackground: true });
});

it("monte sa voix sans toucher au volume du PC", async () => {
  // Tout ce qui part vers les haut-parleurs passe aussi par une mesure.
  await avatar.addInitScript(() => {
    const connect = AudioNode.prototype.connect as (this: AudioNode, to: AudioNode) => AudioNode;
    const w = window as unknown as { meter?: AnalyserNode };
    AudioNode.prototype.connect = function (this: AudioNode, to: AudioNode) {
      if (to instanceof AudioDestinationNode) connect.call(this, (w.meter ??= new AnalyserNode(to.context, { fftSize: 32768 })));
      return connect.call(this, to);
    } as typeof AudioNode.prototype.connect;
  });
  await avatar.reload();
  await avatar.waitForFunction(() => "meter" in window);
  const heard = async (volume: number) => {
    await chat.evaluate((v) => window.aira.call("settings", { volume: v }), volume);
    await chat.evaluate(() => window.aira.call("tryVoice"));
    return avatar.evaluate(async () => {
      const { meter } = window as unknown as { meter: AnalyserNode };
      const wave = new Float32Array(32768);
      const levels: number[] = [];
      let peak = 0;
      for (const end = Date.now() + 60_000; Date.now() < end && levels.length < 25; ) {
        meter.getFloatTimeDomainData(wave);
        const rms = Math.sqrt(wave.reduce((a, b) => a + b * b, 0) / wave.length);
        peak = wave.reduce((a, b) => Math.max(a, Math.abs(b)), peak);
        if (rms > 0.003) levels.push(rms);
        await new Promise((r) => setTimeout(r, 100));
      }
      return { level: levels.sort((a, b) => a - b).at(-3) ?? 0, peak };
    });
  };
  const [low, normal, loud] = [await heard(0.4), await heard(1), await heard(2)];
  console.log("Niveaux de la voix", low, normal, loud);
  expect(low.level).toBeLessThan(normal.level * 0.7);
  expect(loud.level).toBeGreaterThan(normal.level * 1.6);
  expect(loud.peak).toBeLessThanOrEqual(1);
  await chat.evaluate(() => window.aira.call("settings", { volume: 1 }));
}, 240_000);

it("se range au bord de l'écran, en sort pour faire coucou et quand on ouvre la bulle", async () => {
  /** Colonnes de la fenêtre où Aira est dessinée, de 0 à 1. */
  const drawn = async (name: string) => {
    const png = await avatar.screenshot({ path: join(shots, `${name}.png`), omitBackground: true });
    return avatar.evaluate(async (src) => {
      const img = new Image();
      img.src = src;
      await img.decode();
      const pen = Object.assign(document.createElement("canvas"), { width: img.width, height: img.height }).getContext("2d")!;
      pen.drawImage(img, 0, 0);
      const { data } = pen.getImageData(0, 0, img.width, img.height);
      const columns = Array.from({ length: img.width }, (_, x) => x).filter((x) => {
        for (let y = 0; y < img.height; y++) if (data[(y * img.width + x) * 4 + 3]! > 128) return true;
        return false;
      });
      return [columns[0]! / img.width, (columns.at(-1)! + 1) / img.width];
    }, `data:image/png;base64,${png.toString("base64")}`);
  };
  const choose = async (label: string) => {
    await app.evaluate(({ Menu }) => {
      Menu.prototype.popup = function () {
        (globalThis as unknown as { opened: Electron.Menu }).opened = this;
      };
    });
    await avatar.evaluate(() => window.aira.call("menu"));
    await app.evaluate((_, l) => (globalThis as unknown as { opened: Electron.Menu }).opened.items.find((i) => i.label === l)!.click(), label);
  };
  await choose("Ranger sur le côté");
  await expect.poll(chatVisible).toBe(false);
  const area = await app.evaluate(({ screen }) => screen.getPrimaryDisplay().workArea);
  const at = (await windows()).find((w) => w.url.includes("avatar"))!.bounds;
  expect(at.x + at.width).toBe(area.x + area.width);
  // Seuls une aile et ses anneaux dépassent…
  await expect.poll(async () => (await drawn("rangee"))[0], { timeout: 15_000 }).toBeGreaterThan(0.8);
  // … puis elle vient saluer (si quelqu'un est devant le PC : le poste d'essai ne bouge pas la souris).
  await app.evaluate(({ powerMonitor }) => void (powerMonitor.getSystemIdleTime = () => 0));
  await expect.poll(async () => (await drawn("coucou"))[0], { timeout: 40_000 }).toBeLessThan(0.45);
  await expect.poll(() => avatar.locator("#quip").textContent()).toBeTruthy();
  await expect.poll(async () => (await drawn("rangee"))[0], { timeout: 25_000 }).toBeGreaterThan(0.8);
  await avatar.evaluate(() => (window.aira.call("dragStart"), window.aira.call("dragEnd")));
  await expect.poll(chatVisible).toBe(true);
  await expect.poll(async () => (await drawn("sortie"))[0], { timeout: 15_000 }).toBeLessThan(0.5);
  await choose("Sortir du bord");
  await expect.poll(async () => (await drawn("libre"))[1], { timeout: 15_000 }).toBeLessThan(0.97);
}, 150_000);

it("ouvre les fichiers du PC, avec un accord pour chaque changement", async () => {
  const folder = mkdtempSync(join(homedir(), "aira-essai-"));
  const notes = join(folder, "été.txt");
  writeFileSync(notes, "Ancien texte");
  writeFileSync(join(folder, "mots de passe.txt"), "1234");
  const name = folder.split(/[\\/]/).at(-1)!;
  try {
    await chat.evaluate(() => (window as unknown as Window).aira.call("view", "chat"));
    await app.evaluate(({ dialog }, path) => void (dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [path] })) as unknown as typeof dialog.showOpenDialog), folder);
    server.device.calls = [
      ["pc_list", { path: "Documents" }],
      ["pc_access", { folder: "Documents", reason: "Pour retrouver tes notes." }],
      ["pc_read", { path: `${name}/été.txt` }],
      ["pc_read", { path: `${name}/mots de passe.txt` }],
      ["pc_write", { path: `${name}/été.txt`, content: "Nouveau texte" }],
      ["pc_delete", { path: `${name}/été.txt` }],
    ];
    await chat.getByRole("textbox", { name: "Message" }).fill("Range mes notes");
    await chat.keyboard.press("Enter");
    const card = chat.getByRole("alertdialog");
    await card.getByText("Pour retrouver tes notes.").waitFor();
    await card.getByRole("button", { name: "Choisir le dossier" }).click();
    await card.getByText("Nouveau texte").waitFor();
    await chat.screenshot({ path: join(shots, "accord.png"), omitBackground: true });
    expect(readFileSync(notes, "utf8")).toBe("Ancien texte");
    await card.getByRole("button", { name: "Autoriser", exact: true }).click();
    await card.getByText("Le fichier ira dans la corbeille").waitFor();
    expect(readFileSync(notes, "utf8")).toBe("Nouveau texte");
    await card.getByRole("button", { name: "Refuser" }).click();
    await expect.poll(() => server.device.answers.length).toBe(6);
    const [listed, access, read, secret, written, deleted] = server.device.answers;
    expect(listed!.error).toContain("Aucun dossier autorisé");
    expect(access!.text).toContain(name);
    expect(Buffer.from(read!.data_b64!, "base64").toString()).toBe("Ancien texte");
    expect(secret!.error).toContain("protégé");
    expect(written!.text).toContain("Écrit");
    expect(deleted!.error).toContain("refusé");
    expect(existsSync(notes)).toBe(true);
    await chat.getByRole("button", { name: "Envoyer" }).waitFor();

    // Coupé d'un geste, l'accès est refusé sans rien afficher.
    await chat.evaluate(() => (window as unknown as Window).aira.call("view", "settings"));
    await chat.getByText("Ce qu'Aira a ouvert ou changé").click();
    await chat.getByText("Lecture refusée").waitFor();
    await chat.getByText("Ce qu'Aira a ouvert ou changé").scrollIntoViewIfNeeded();
    await chat.screenshot({ path: join(shots, "fichiers.png"), omitBackground: true });
    await chat.getByRole("button", { name: `Retirer ${name}` }).click();
    await expect.poll(() => chat.getByRole("button", { name: `Retirer ${name}` }).count()).toBe(0);
    await chat.evaluate(() => (window as unknown as Window).aira.call("settings", { files: false }));
    server.device.calls = [["pc_read", { path: `${name}/été.txt` }]];
    await chat.evaluate(() => (window as unknown as Window).aira.call("send", "Relis mes notes"));
    await expect.poll(() => server.device.answers.at(-1)!.error, { timeout: 8000 }).toContain("coupé");
    await chat.evaluate(() => (window as unknown as Window).aira.call("settings", { files: true }));
    await chat.evaluate(() => (window as unknown as Window).aira.call("view", "chat"));
    await chat.getByRole("button", { name: "Envoyer" }).waitFor();
    // Elle lit encore ses réponses : la suite a besoin de calme, surtout sans carte graphique.
    await chat.evaluate(() => (window as unknown as Window).aira.call("stop"));
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}, 60_000);

it("ouvre un dossier dans l'Explorateur, et montre l'image qu'elle dessine", async () => {
  const folder = mkdtempSync(join(homedir(), "aira-montre-"));
  const name = folder.split(/[\\/]/).at(-1)!;
  const windows = process.platform === "win32";
  const start = Date.now();
  const say = (what: string) => process.stderr.write(`[dossier ${Math.round((Date.now() - start) / 1000)} s] ${what}\n`);
  /** Emplacements ouverts : les vraies fenêtres sous Windows, l'appel ailleurs. */
  const shown = async () => windows
    ? execFileSync("powershell", ["-NoProfile", "-Command", "(New-Object -ComObject Shell.Application).Windows() | ForEach-Object { $_.Document.Folder.Self.Path }"]).toString()
    : app.evaluate(() => ((globalThis as { shownPaths?: string[] }).shownPaths ?? []).join("\n"));
  if (!windows) await app.evaluate(({ shell }) => void (shell.openPath = async (path) => (((globalThis as { shownPaths?: string[] }).shownPaths ??= []).push(path), "")));
  try {
    await app.evaluate(({ dialog }, path) => void (dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [path] })) as unknown as typeof dialog.showOpenDialog), folder);
    await chat.evaluate(() => (window as unknown as Window).aira.call("addFolder"));
    const from = server.device.answers.length;
    server.device.calls = [["pc_open", { path: "dossier utilisateur" }], ["pc_open", { path: name }], ["pc_open", { path: "C:/Windows/System32/calc.exe" }]];
    server.paint.next = true;
    await chat.evaluate(() => (window as unknown as Window).aira.call("view", "chat"));
    const drawing = (async () => {
      await chat.getByText("Je dessine…").waitFor();
      await chat.getByAltText("plage.png").waitFor();
      return chat.getByRole("button", { name: "Envoyer" }).count();
    })();
    await chat.evaluate(() => (window as unknown as Window).aira.call("send", "Ouvre mon dossier utilisateur"));
    await expect.poll(() => server.device.answers.length, { timeout: 60_000 }).toBe(from + 3);
    say("ouverts");
    const [home, own, program] = server.device.answers.slice(from);
    expect(home).toMatchObject({ text: expect.stringContaining("est ouvert") });
    expect(home!.text).not.toContain(homedir());
    expect(own).toMatchObject({ text: expect.stringContaining("est ouvert") });
    expect(program!.error).toContain("autorisé");
    await expect.poll(async () => (await shown()).split(/\r?\n/).map((p) => p.replace(/[\\/]$/, "")), { timeout: 60_000 }).toEqual(expect.arrayContaining([homedir(), folder]));

    say("fenêtres vues");
    expect(await drawing).toBe(0); // la réponse n'est pas finie
    await chat.getByRole("button", { name: "Envoyer" }).waitFor();
    await chat.getByAltText("plage.png").waitFor();
    await chat.evaluate(() => (window as unknown as Window).aira.call("stop"));
  } finally {
    say("image vue, ou essai arrêté");
    if (windows) execFileSync("powershell", ["-NoProfile", "-Command", "@((New-Object -ComObject Shell.Application).Windows()) | ForEach-Object { $_.Quit() }"]);
    await chat.evaluate((n) => (window as unknown as Window).aira.call("removeFolder", n), name);
    rmSync(folder, { recursive: true, force: true });
  }
}, 240_000);

it("ouvre les réglages du serveur dans le navigateur, déjà connecté", async () => {
  await app.evaluate(({ shell }) => void (shell.openExternal = async (url) => void ((globalThis as { page?: string }).page = url)));
  await chat.evaluate(() => (window as unknown as Window).aira.call("view", "settings"));
  await chat.getByRole("button", { name: "Clés API et modèles" }).click();
  await expect.poll(() => app.evaluate(() => (globalThis as { page?: string }).page)).toContain("#/lien?");
  const page = (await app.evaluate(() => (globalThis as { page?: string }).page))!;
  expect(Object.fromEntries(new URLSearchParams(page.split("?")[1]))).toEqual({ serveur: server.url, code: "code-une-fois", vers: "modeles" });
  await chat.evaluate(() => (window as unknown as Window).aira.call("view", "chat"));
});

it("ouvre une page dans le navigateur, et demande avant d'envoyer des données du PC", async () => {
  await app.evaluate(({ shell }) => void (shell.openExternal = async (url) => void ((globalThis as { page?: string }).page = url)));
  const from = server.device.answers.length;
  server.device.calls = [["pc_browse", { url: "https://lampes.fr/a?ref=1" }], ["pc_browse", { url: "file:///C:/Windows/notepad.exe" }], ["pc_share", { provider: "OpenRouter" }], ["pc_share", { provider: "OpenAI" }]];
  await chat.evaluate(() => void (window as unknown as Window).aira.call("send", "Trouve-moi une lampe"));
  const card = chat.getByRole("alertdialog");
  await card.getByText("OpenRouter recevrait").waitFor();
  await chat.screenshot({ path: join(shots, "envoi.png"), omitBackground: true });
  await card.getByRole("button", { name: "Envoyer à ce fournisseur" }).click();
  await card.getByText("OpenAI recevrait").waitFor();
  await card.getByRole("button", { name: "Refuser" }).click();
  await expect.poll(() => server.device.answers.length).toBe(from + 4);
  const [page, file, yes, no] = server.device.answers.slice(from);
  expect(page!.text).toContain("ouverte");
  expect(await app.evaluate(() => (globalThis as { page?: string }).page)).toBe("https://lampes.fr/a?ref=1");
  expect(file!.error).toContain("pas une page Web");
  expect([yes!.text, no!.error]).toEqual(["Accepté", "L'utilisateur a refusé."]);
  await chat.evaluate(() => (window as unknown as Window).aira.call("stop"));
  await chat.getByRole("button", { name: "Envoyer" }).waitFor();
}, 40_000);

/** Demande un vrai Blender et un vrai OrcaSlicer. AIRA_3D donne le dossier d'OrcaSlicer, dont viennent les profils de base. */
it.runIf(process.env.AIRA_3D)("construit un objet dans Blender et prépare son impression", async () => {
  const documents = mkdtempSync(join(tmpdir(), "aira-3d-"));
  const usual = await app.evaluate(({ app }) => app.getPath("documents"));
  await app.evaluate(({ app }, path) => app.setPath("documents", path), documents);
  cpSync(join(process.env.AIRA_3D!, "resources", "profiles"), join(orca, "system"), { recursive: true });
  const profile = (kind: string, name: string, inherits: string, more = {}) => {
    mkdirSync(join(orca, "user", "default", kind), { recursive: true });
    writeFileSync(join(orca, "user", "default", kind, `${name}.json`), JSON.stringify({ name, inherits, from: "User", version: "2.3.2.75", ...more }));
  };
  profile("machine", "Ender - Zoé", "Creality Ender-3 V2 0.4 nozzle", { printer_settings_id: "Ender - Zoé" });
  profile("process", "PLA fin - Zoé", "0.12mm Fine @Creality Ender3V2", { print_settings_id: "PLA fin - Zoé", layer_height: "0.16" });
  profile("process", "PETG - Zoé", "0.12mm Fine @Creality Ender3V2", { print_settings_id: "PETG - Zoé" });
  profile("filament", "PLA - Zoé", "Generic PLA @Creality", { filament_settings_id: ["PLA - Zoé"], filament_flow_ratio: ["0.85"] });
  const card = chat.getByRole("alertdialog");
  const act = async (tool: string, args: Record<string, unknown>, click?: string, shot?: string) => {
    const [from, start] = [server.device.answers.length, Date.now()];
    server.device.calls = [[tool, args]];
    // Sans attendre : l'appel ne revient qu'à la fin de la réponse, donc après la carte.
    await chat.evaluate(() => void (window as unknown as Window).aira.call("send", "Fais-moi un marteau en 3D"));
    if (click) {
      await card.waitFor({ timeout: 240_000 });
      if (shot) await chat.screenshot({ path: join(shots, shot), omitBackground: true });
      await card.getByRole("button", { name: click, exact: true }).click();
    }
    await expect.poll(() => server.device.answers.length, { timeout: 240_000 }).toBe(from + 1);
    await chat.evaluate(() => (window as unknown as Window).aira.call("stop"));
    await chat.getByRole("button", { name: "Envoyer" }).waitFor();
    const { text, error } = server.device.answers.at(-1)!;
    process.stderr.write(`[${tool} ${Math.round((Date.now() - start) / 1000)} s] ${(error ?? text)!.slice(0, 160)}\n`);
    return error ?? text;
  };
  const hammer = { name: "Marteau", parts: [
    { shape: "box", size: [80, 45, 45], at: [0, 0, 100], round: 5 }, { shape: "cylinder", radius: 9, height: 90, at: [0, 0, 40] },
    { shape: "torus", radius: 9, tube: 2, at: [0, 0, 10], repeat: { count: 5, step: [0, 0, 14] } },
    { shape: "text", op: "cut", text: "AIRA", letter: 14, height: 4, at: [0, -22.5, 100], rotate: [90, 0, 0] },
  ] };
  try {
    await chat.evaluate(() => (window as unknown as Window).aira.call("view", "chat"));
    expect(await act("pc_3d_create", { name: "Marteau", parts: [{ shape: "box" }] })).toContain("Forme 1 : size");
    const cube = { shape: "box", size: [10, 10, 10] };
    expect(await act("pc_3d_create", { name: "Dés", parts: [cube, { ...cube, at: [200, 0, 0] }] })).toContain("2 morceaux");
    expect(await act("pc_3d_create", hammer, "Refuser")).toContain("n'a pas enregistré");
    expect(existsSync(join(documents, "Aira 3D"))).toBe(false);
    expect(await act("pc_3d_create", hammer, "Enregistrer", "objet.png")).toContain("80 × 45 × 127,5 mm");
    const made = readFileSync(join(documents, "Aira 3D", "Marteau.stl"));
    expect(made.readUInt32LE(80)).toBeGreaterThan(1000);
    expect(existsSync(join(documents, "Aira 3D", "Marteau.blend"))).toBe(true);
    expect(JSON.parse((await act("pc_3d_read", { name: "marteau" }))!)).toMatchObject({ name: "Marteau", soften: 0 });

    expect(await act("pc_3d_print", { name: "Marteau", filament: "TPU" })).toContain("PLA - Zoé");
    expect(await act("pc_3d_print", { name: "Marteau", filament: "PLA" }, "Ouvrir OrcaSlicer", "impression.png")).toContain("PLA fin - Zoé");
    const gcode = readFileSync(join(documents, "Aira 3D", "Marteau.gcode"), "utf8");
    expect(gcode).toMatch(/; layer_height = 0\.16\r?\n/);
    expect(gcode).toMatch(/; filament_flow_ratio = 0\.85\r?\n/);
    expect(existsSync(join(documents, "Aira 3D", "Marteau.3mf"))).toBe(true);

    // Une pièce de l'utilisateur, choisie dans la fenêtre de Windows, avec des réglages pour elle seule.
    const wheel = join(documents, "Jante été.stl");
    writeFileSync(wheel, made);
    await app.evaluate(({ dialog }, path) => void (dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [path] })) as unknown as typeof dialog.showOpenDialog), wheel);
    const mine = join(orca, "user", "default", "process", "PLA fin - Zoé.json");
    const before = readFileSync(mine, "utf8");
    expect(await act("pc_3d_print", { filament: "PLA", infill: 80, pattern: "cubic", walls: 6 }, "Ouvrir OrcaSlicer", "reglages.png")).toContain("remplissage 80 %, motif cubique, 6 contours");
    const tuned = readFileSync(join(documents, "Aira 3D", "Jante été.gcode"), "utf8");
    expect(tuned).toMatch(/; sparse_infill_density = 80%\r?\n/);
    expect(tuned).toMatch(/; wall_loops = 6\r?\n/);
    expect(tuned).toMatch(/; layer_height = 0\.16\r?\n/);
    expect(readFileSync(mine, "utf8")).toBe(before);
    expect(await act("pc_3d_print", { name: "jante été", filament: "PLA", infill: 100 }, "Refuser")).toContain("refusé");
  } finally {
    if (process.platform === "win32") execFileSync("powershell", ["-NoProfile", "-Command", "Start-Sleep 2; Get-Process orca-slicer -ErrorAction SilentlyContinue | Stop-Process -Force; exit 0"]);
    await app.evaluate(({ app }, path) => app.setPath("documents", path), usual);
    rmSync(documents, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
  }
}, 900_000);

it.runIf(process.platform === "win32")("lance une application et saisit du texte, jamais un mot de passe", async () => {
  const folder = mkdtempSync(join(tmpdir(), "aira-saisie-"));
  const ps = (command: string) => execFileSync("powershell", ["-NoProfile", "-Command", `[Console]::OutputEncoding = [Text.Encoding]::UTF8; ${command}`], { timeout: 90_000 }).toString();
  const card = chat.getByRole("alertdialog");
  /** Demande une action, répond à la carte s'il en vient une, et rend ce que le PC a dit. */
  const act = async (tool: string, args: Record<string, unknown>, click?: "Autoriser" | "Refuser") => {
    const [from, start] = [server.device.answers.length, Date.now()];
    server.device.calls = [[tool, args]];
    await chat.evaluate(() => void (window as unknown as Window).aira.call("send", "Écris dans le Bloc-notes"));
    if (click) {
      await card.waitFor({ timeout: 120_000 });
      if (tool === "pc_type") await chat.screenshot({ path: join(shots, "saisie.png"), omitBackground: true });
      await card.getByRole("button", { name: click, exact: true }).click();
    }
    await expect.poll(() => server.device.answers.length, { timeout: 120_000 }).toBe(from + 1);
    await chat.evaluate(() => (window as unknown as Window).aira.call("stop"));
    await chat.getByRole("button", { name: "Envoyer" }).waitFor();
    const { text, error } = server.device.answers.at(-1)!;
    process.stderr.write(`[${tool} ${Math.round((Date.now() - start) / 1000)} s] ${(error ?? text)!.slice(0, 100)}\n`);
    return error ?? text;
  };
  /** Une vraie page dans Edge, qui recopie dans son titre ce qu'elle reçoit. */
  const page = (name: string, field: string) => {
    const file = join(folder, `${name}.html`);
    writeFileSync(file, `<meta charset="utf-8"><title>${name}</title><form onsubmit="document.title='ENVOI';return false">${field}</form><script>const f=document.forms[0][0];f.focus();f.oninput=()=>document.title='${name} '+JSON.stringify(f.value)</script>`);
    ps(`Start-Process msedge -ArgumentList '--no-first-run','--user-data-dir=${join(folder, "edge")}','--app=file:///${file.replaceAll("\\", "/")}'`);
  };
  const titles = () => ps("(Get-Process | Where-Object MainWindowTitle).MainWindowTitle -join [char]10");
  try {
    expect(await act("pc_launch", { app: "cmd.exe /c calc" })).toContain("Aucune application");
    expect(await act("pc_launch", { app: "Notepad" })).toContain("se lance");
    expect(await act("pc_type", { window: "Notepad", text: "Été à Toulouse 😀" }, "Autoriser")).toContain("Texte saisi");
    expect(ps(`Add-Type -Name Lu -Namespace Essai -MemberDefinition '[DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern IntPtr FindWindowEx(IntPtr p, IntPtr a, string c, string t); [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern IntPtr SendMessage(IntPtr w, int m, IntPtr n, System.Text.StringBuilder s);'
      $w = (Get-Process notepad | Where-Object MainWindowTitle)[0].MainWindowHandle
      $s = New-Object Text.StringBuilder 200; [void][Essai.Lu]::SendMessage([Essai.Lu]::FindWindowEx($w, 0, 'Edit', [NullString]::Value), 13, 200, $s); $s.ToString()`)).toContain("Été à Toulouse 😀");

    page("Lettre", "<textarea></textarea>");
    expect(await act("pc_type", { window: "Lettre", text: "Bonjour,\nà demain" }, "Autoriser")).toContain("Texte saisi");
    await expect.poll(titles, { timeout: 40_000 }).toContain('Lettre "Bonjour,\\nà demain"');
    page("Recherche", "<input>");
    expect(await act("pc_type", { window: "Recherche", text: "deux\nlignes" }, "Autoriser")).toContain("Texte saisi");
    await expect.poll(titles, { timeout: 40_000 }).toContain('Recherche "');
    page("Connexion", '<input type="password">');
    expect(await act("pc_type", { window: "Connexion", text: "secret" }, "Autoriser")).toContain("mot de passe");
    expect(titles()).not.toMatch(/ENVOI|Connexion "/);

    expect(await act("pc_apps", {})).toMatch(/Installés : .*Notepad/);
    expect(await act("pc_learn", { app: "Notepad", note: "F5 insère la date." }, "Refuser")).toContain("refusé");
    expect(await act("pc_apps", { query: "notepad" })).not.toContain("F5");
    expect(await act("pc_learn", { app: "Notepad", note: "F5 insère la date." }, "Autoriser")).toContain("Retenu");
    expect(await act("pc_apps", { query: "notepad" })).toContain("F5 insère la date.");
    await chat.evaluate(() => (window as unknown as Window).aira.call("view", "settings"));
    await chat.getByText("Ce qu'Aira a appris de tes logiciels").click();
    await chat.screenshot({ path: join(shots, "logiciels.png"), omitBackground: true });
    await chat.getByRole("button", { name: "Oublier Notepad" }).click();
    await expect.poll(() => server.notes.map((n) => n.app)).toEqual(["Blender"]);
    await expect.poll(() => chat.getByRole("button", { name: "Oublier Notepad" }).count()).toBe(0);
    await chat.evaluate(() => (window as unknown as Window).aira.call("view", "chat"));
  } finally {
    // Pas d'invite de commandes ici : ouverte dans la console de la machine d'essai, elle la fige. Voir windows.test.ts.
    ps("Get-Process notepad,msedge -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue; exit 0");
    rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
  }
}, 600_000);

it.runIf(process.platform === "win32")("prend la main dans une application, avec les bords allumés, et la rend", async () => {
  const folder = mkdtempSync(join(tmpdir(), "aira-main-"));
  const [exe, result] = [join(folder, "essai-aira.exe"), join(folder, "resultat.txt")];
  const ps = (command: string) => execFileSync("powershell", ["-NoProfile", "-Command", command], { timeout: 60_000 }).toString();
  ps(`Add-Type -Path '${join(process.cwd(), "test", "reglages.cs")}' -ReferencedAssemblies System.Windows.Forms, System.Drawing -OutputType WindowsApplication -OutputAssembly '${exe}'; Start-Process '${exe}' -ArgumentList '"${result}"'`);
  const card = chat.getByRole("alertdialog");
  const answers = server.device.answers;
  const saved = () => (existsSync(result) ? readFileSync(result, "utf8") : "");
  const overlays = async () => (await windows()).filter((w) => w.url.includes("overlay") && w.visible).length;
  /** Une seule réponse d'Aira, plusieurs gestes : elle garde la main de l'un à l'autre. */
  const step = async (tool: string, args: Record<string, unknown>, click?: "Autoriser" | "Pour cette session" | "Toujours autoriser" | "Refuser") => {
    const from = answers.length;
    server.device.more([tool, args]);
    if (click) {
      await card.waitFor({ timeout: 30_000 });
      await chat.screenshot({ path: join(shots, "changement.png"), omitBackground: true });
      await card.getByRole("button", { name: click, exact: true }).click();
    }
    await expect.poll(() => answers.length, { timeout: 40_000 }).toBe(from + 1);
    const { text, error, data_b64 } = answers.at(-1)!;
    const said = error ?? text!;
    console.log(`${tool} ${JSON.stringify(args)}\n${said.slice(0, 900)}`);
    return { said, picture: data_b64, item: (name: string) => Number(new RegExp(`\\[(\\d+)\\] [^\\n]*« ${name} »`).exec(said)?.[1] ?? 9999) };
  };
  try {
    server.device.hold = true;
    await chat.evaluate(() => void (window as unknown as Window).aira.call("send", "Vérifie le micro dans Essai Aira"));
    let view = await step("pc_look", { window: "Essai Aira" });
    expect(view.said).toContain("Rien à régler ici");
    await expect.poll(overlays).toBe(2);
    ps(`Add-Type -AssemblyName System.Windows.Forms, System.Drawing; $b = [Windows.Forms.Screen]::PrimaryScreen.Bounds; $i = New-Object Drawing.Bitmap $b.Width, $b.Height; $g = [Drawing.Graphics]::FromImage($i); $g.CopyFromScreen(0, 0, 0, 0, $i.Size); $i.Save('${join(shots, "ecran-sans-effet.png")}')`);
    view = await step("pc_act", { gesture: "click", item: view.item("Audio") });
    expect(view.said).toContain("« Micro » = Entrée 1");
    expect(view.said).not.toContain("secret-42");
    expect(saved()).toBe("");

    // Refusé, rien ne change ; accepté, si.
    expect((await step("pc_act", { gesture: "click", item: view.item("Réduction du bruit"), change: "Active la réduction du bruit." }, "Refuser")).said).toContain("refusé");
    expect(saved()).toBe("");
    view = await step("pc_act", { gesture: "click", item: view.item("Réduction du bruit") }, "Autoriser");
    expect(view.said).toMatch(/Réduction du bruit » \(activé\)/);
    // Accordé pour la session : plus de carte, jusqu'à ce qu'on retire l'accord.
    view = await step("pc_act", { gesture: "click", item: view.item("Réduction du bruit") }, "Pour cette session");
    expect(view.said).toMatch(/Réduction du bruit » \(désactivé\)/);
    view = await step("pc_act", { gesture: "click", item: view.item("Réduction du bruit") });
    expect(view.said).toMatch(/Réduction du bruit » \(activé\)/);
    const trusted = async () => ((await chat.evaluate(() => (window as unknown as Window).aira.call("state"))) as { trusted: { key: string; always: boolean }[] }).trusted;
    expect(await trusted()).toEqual([{ key: "essai-aira", name: "essai-aira", always: false }]);
    expect(JSON.parse(readFileSync(join(data, "aira.json"), "utf8")).trusted).toEqual([]);
    expect((await step("pc_act", { gesture: "click", item: view.item("Avancé…"), change: "Supprime les réglages." }, "Refuser")).said).toContain("refusé");
    await chat.evaluate(() => (window as unknown as Window).aira.call("distrust", "essai-aira"));
    expect(await trusted()).toEqual([]);
    view = await step("pc_act", { gesture: "choose", item: view.item("Micro"), text: "Casque" }, "Toujours autoriser");
    expect(view.said).toContain("« Micro » = Casque");
    expect(JSON.parse(readFileSync(join(data, "aira.json"), "utf8")).trusted).toMatchObject([{ key: "essai-aira", always: true }]);
    view = await step("pc_act", { gesture: "fill", item: view.item("Nom affiché"), text: "Zoé 😀" });
    expect(saved()).toBe("Casque|True|Zoé 😀|secret-42");
    expect((await step("pc_act", { gesture: "fill", item: view.item("Code"), text: "x" })).said).toContain("mots de passe");

    // Une boîte de dialogue s'ouvre, puis se referme.
    view = await step("pc_act", { gesture: "click", item: view.item("Avancé…") });
    expect(view.said).toContain("Tampon : 512");
    await step("pc_act", { gesture: "click", item: view.item("Annuler") });
    view = await step("pc_look", { picture: true });
    expect(view.said).toContain("« Micro » = Casque");
    writeFileSync(join(shots, "fenetre.jpg"), Buffer.from(view.picture!, "base64"));

    // Un endroit que Windows ne sait pas nommer : la carte montre l'image de cet endroit.
    const spot = await app.evaluate(({ nativeImage }, data) => {
      const image = nativeImage.createFromBuffer(Buffer.from(data, "base64"));
      const { width, height } = image.getSize();
      const pixels = image.toBitmap();
      const blue: [number, number][] = [];
      for (let y = 0; y < height; y += 4) for (let x = 0; x < width; x += 4) {
        const [b, g, r] = pixels.subarray((y * width + x) * 4);
        if (Math.abs(b! - 180) < 12 && Math.abs(g! - 130) < 12 && Math.abs(r! - 70) < 12) blue.push([x, y]);
      }
      return blue[Math.floor(blue.length / 2)];
    }, view.picture!);
    expect(spot).toBeTruthy();
    view = await step("pc_act", { gesture: "click", x: spot![0], y: spot![1] }, "Autoriser");
    expect(view.said).toContain("Zone cliquée");

    expect((await step("pc_look", { window: "introuvable" })).said).toContain("Aucune fenêtre");
    // Arrêter, d'un clic sur le bandeau.
    const banner = app.windows().find((w) => w.url().endsWith("#bandeau"))!;
    await banner.screenshot({ path: join(shots, "bandeau.png"), omitBackground: true });
    await app.windows().find((w) => w.url().endsWith("#bords"))!.screenshot({ path: join(shots, "bords.png"), omitBackground: true });
    await banner.getByRole("button", { name: "Arrêter" }).click();
    await expect.poll(overlays).toBe(0);
    await chat.getByRole("button", { name: "Envoyer" }).waitFor();
    expect(saved()).toBe("Casque|True|Zoé 😀|secret-42");
  } finally {
    server.device.hold = false;
    server.device.more();
    ps("Get-Process essai-aira -ErrorAction SilentlyContinue | Stop-Process -Force; exit 0");
    await chat.evaluate(() => (window as unknown as Window).aira.call("stop"));
    rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
  }
}, 280_000);

it("change de tenue avec la météo", async () => {
  /** Rouge moyen d'un carré, à la hanche ou là où se dresse la planche de surf : robe noire, imperméable gris, pull et planche blancs. */
  const red = async (name: string, x = 0.585, y = 0.505) => {
    const png = await avatar.screenshot({ path: join(shots, `${name}.png`), omitBackground: true });
    return avatar.evaluate(async ([src, x, y]) => {
      const img = new Image();
      img.src = src;
      await img.decode();
      const pen = Object.assign(document.createElement("canvas"), { width: img.width, height: img.height }).getContext("2d")!;
      pen.drawImage(img, 0, 0);
      const { data } = pen.getImageData(img.width * x, img.height * y, 12, 12);
      return data.reduce((sum, v, i) => (i % 4 === 0 ? sum + v : sum), 0) / 144;
    }, [`data:image/png;base64,${png.toString("base64")}`, x, y] as const);
  };
  await chat.evaluate(() => (window as unknown as Window).aira.call("view", "settings"));
  await expect.poll(() => red("tenue-robe"), { timeout: 6000 }).toBeLessThan(75);
  await chat.getByLabel("Ma ville").fill("Toulouse");
  await chat.getByLabel("Ma ville").press("Enter");
  await chat.getByText("Toulouse, France : 8 °C").waitFor();
  await expect.poll(() => red("tenue-pluie"), { timeout: 6000 }).toBeGreaterThan(95);
  expect(await red("tenue-pluie")).toBeLessThan(155);
  await chat.getByLabel("Tenue d'Aira").selectOption("Pull et jupe");
  await expect.poll(() => red("tenue-pull"), { timeout: 6000 }).toBeGreaterThan(165);
  await chat.getByLabel("Tenue d'Aira").selectOption("Surf");
  await expect.poll(() => red("tenue-surf"), { timeout: 6000 }).toBeLessThan(95);
  expect(await red("tenue-surf", 0.762, 0.495)).toBeGreaterThan(200);
  await chat.getByLabel("Tenue d'Aira").selectOption("Selon la météo");
}, 30_000);

it("répond à « Aira », avec le micro choisi", async () => {
  await chat.evaluate(() => (window as unknown as Window).aira.call("view", "settings"));
  await chat.getByLabel("Répondre quand je dis").click();
  await chat.getByText("Un micro reste affiché").waitFor();
  const badge = avatar.locator("#ear");
  await badge.waitFor({ timeout: 90_000 });
  await avatar.screenshot({ path: join(shots, "ecoute.png"), omitBackground: true });
  await avatar.locator("#ear.hearing").getByText("quel temps").waitFor({ timeout: 20_000 });
  await avatar.screenshot({ path: join(shots, "ecoute-question.png"), omitBackground: true });
  await expect.poll(() => server.seen.filter((r) => r.path === "/conversations/c1/messages").at(-1)?.body, { timeout: 10_000 }).toMatch(/"content":"quel temps/i);
  await chat.getByText(/quel temps/i).last().waitFor();
  // Ce qu'elle entend se voit dans les options, et un autre micro s'y choisit.
  await chat.evaluate(() => (window as unknown as Window).aira.call("view", "settings"));
  await chat.getByRole("combobox", { name: "Micro" }).selectOption({ label: "Fake Audio Input 2" });
  await expect.poll(async () => Number(await chat.getByRole("meter").getAttribute("aria-valuenow")), { timeout: 20_000 }).toBeGreaterThan(30);
  await chat.getByText(/Dernière phrase entendue : .*temps/).waitFor({ timeout: 20_000 });
  await chat.getByRole("meter").scrollIntoViewIfNeeded();
  await chat.screenshot({ path: join(shots, "micro.png") });
  expect(await chat.evaluate(async () => (await (window as unknown as Window).aira.call("state")).ear.using)).toBe("Fake Audio Input 2");
  expect(JSON.parse(readFileSync(join(data, "aira.json"), "utf8")).settings.mic.label).toBe("Fake Audio Input 2");
  // Entraînement à son nom : l'essai compte, et l'écoute ordinaire reprend quand on l'arrête.
  await chat.getByRole("button", { name: "Lui apprendre ma voix" }).click();
  await chat.getByText("encore 3 fois").waitFor();
  await chat.getByRole("combobox", { name: "Micro" }).selectOption({ label: "Fake Audio Input 1" });
  await chat.getByText("encore 2 fois").waitFor({ timeout: 20_000 });
  await chat.getByRole("button", { name: "Arrêter" }).click();
  // Débranché : le micro de Windows prend le relais, et le choix est gardé.
  await chat.evaluate(() => (window as unknown as Window).aira.call("settings", { mic: { id: "parti", label: "Micro parti" } }));
  await chat.getByText("Micro parti est absent").waitFor({ timeout: 20_000 });
  await chat.evaluate(() => (window as unknown as Window).aira.call("settings", { listen: false, mic: null }));
  await expect.poll(() => badge.isVisible()).toBe(false);
}, 130_000);

it("retrouve la session et la conversation au redémarrage", async () => {
  const saved = readFileSync(join(data, "aira.json"), "utf8");
  expect(saved).not.toMatch(/motdepasse1|"r\d+"/);
  if (!JSON.parse(saved).session) return; // pas de coffre système sur ce poste d'essai
  await app.close();
  await launch();
  await expect.poll(() => chat.evaluate(async () => ((await window.aira.call("state")) as { phase: string }).phase), { timeout: 20_000 }).toBe("ready");
  await chat.evaluate(() => window.aira.call("view", "chat"));
  // Lancé seul, cet essai n'a pas de conversation à retrouver.
  if (server.seen.some((r) => r.path === "/conversations/c1/messages")) await chat.getByText("Une idée pour ce soir ?").waitFor();
}, 60_000);

it("change de serveur depuis les réglages, même hors ligne, et revient sans mot de passe", async () => {
  const phase = () => chat.evaluate(async () => ((await window.aira.call("state")) as { phase: string }).phase);
  const settings = () => chat.evaluate(() => window.aira.call("view", "settings"));
  const move = async (url: string) => {
    await settings();
    await chat.getByRole("button", { name: "Changer de serveur" }).click();
    await chat.getByLabel("Adresse d'Aira Server").fill(url);
    await chat.getByRole("button", { name: "Continuer" }).click();
  };
  const login = async () => {
    await chat.getByLabel("Adresse e-mail").fill("a@b.fr");
    await chat.getByLabel("Mot de passe").fill("motdepasse1");
    await chat.getByRole("button", { name: "Se connecter" }).click();
    await expect.poll(phase).toBe("ready");
  };
  const other = await startServer();
  try {
    await move(other.url);
    // Le même choix, fait cette fois depuis la page de connexion.
    await chat.getByRole("button", { name: "Changer de serveur" }).click();
    await chat.getByRole("button", { name: "Continuer" }).click();
    await login();
    expect(server.seen.some((r) => r.path === "/auth/logout")).toBe(false);
    const kept = JSON.parse(readFileSync(join(data, "aira.json"), "utf8")).others[server.url]?.session;
    await move(server.url);
    if (kept) await expect.poll(phase).toBe("ready");
    else await login();
    await move(other.url);
    if (kept) await expect.poll(phase).toBe("ready");
    else await login();
    if (!kept) return; // sans coffre système, la session ne survit pas au redémarrage
    // Serveur éteint au démarrage : le choix reste dans les réglages.
    other.close();
    await app.close();
    await launch();
    await expect.poll(phase, { timeout: 30_000 }).toBe("offline");
    await settings();
    await chat.getByRole("button", { name: "Se déconnecter" }).waitFor();
    await move(server.url);
    await expect.poll(phase).toBe("ready");
  } finally {
    other.close();
  }
}, 90_000);
