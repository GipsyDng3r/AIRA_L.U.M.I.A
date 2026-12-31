/**
 * Applications et fenêtres de Windows. Aira choisit un nom dans ce qui est installé ou ouvert : elle ne donne jamais de
 * commande, d'argument ni de chemin. L'accord se demande dans device.ts.
 */
import { spawn } from "node:child_process";
import { join } from "node:path";
import { Refused } from "./files";

export interface App {
  name: string;
  id: string;
}
export interface Pane {
  id: string;
  pid: number;
  title: string;
  class: string;
  process: string;
  /** Faux si Windows cache son programme : il tourne en administrateur. */
  open: boolean;
  minimised: boolean;
}

export const plain = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const holds = (text: string, words: string) => ` ${plain(text)}`.includes(` ${words}`);

/** Vraies applications, sans liens Web ni désinstalleurs, dont le nom contient ces mots. */
export const matching = (apps: readonly App[], query: string): App[] =>
  apps.filter((a) => a.id && !/^\w{2,}:\/\//.test(a.id) && !/uninstall|desinstall/.test(plain(a.name)) && holds(a.name, plain(query)));

/** Application du menu Démarrer qui porte ce nom. Dans le doute, la liste revient à Aira. */
export function pickApp(apps: readonly App[], wanted: string): App {
  const words = plain(wanted);
  const real = matching(apps, "");
  const exact = real.filter((a) => plain(a.name) === words);
  const found = exact.length ? exact : words ? real.filter((a) => holds(a.name, words)) : [];
  if (exact.length || found.length === 1) return found[0]!;
  if (found.length) throw new Refused(`Plusieurs applications correspondent : ${found.slice(0, 12).map((a) => a.name).join(", ")}. Rappelle l'outil avec le nom exact.`);
  throw new Refused(`Aucune application installée ne s'appelle « ${wanted} ». Essaie son autre nom, français ou anglais (Bloc-notes, Notepad).`);
}

/** Là où du texte peut devenir une commande, ou ouvrir un coffre. */
const CLOSED = /^(cmd|powershell(_ise)?|pwsh|windowsterminal|wt|conhost|openconsole|bash|sh|zsh|wsl.*|mintty|git-bash|ubuntu.*|debian|kali|putty.*|kitty.*|plink|alacritty|wezterm.*|hyper|tabby|mobaxterm.*|termius|cmder|conemu.*|python.*|node|regedit|mmc|taskmgr|mstsc|msrdc|vmconnect|explorer|searchhost|searchapp|startmenuexperiencehost|shellexperiencehost|powertoys.*|lockapp|logonui|consent|credentialuibroker|keepass.*|1password.*|bitwarden.*|dashlane.*|lastpass.*)$/i;
const CLOSED_CLASS = /^(consolewindowclass|cascadia_hosting_window_class|pseudoconsolewindow|mintty|putty|progman|workerw|shell_traywnd|#32770)$/i;

function mayType(p: Pane): void {
  if (CLOSED.test(p.process) || CLOSED_CLASS.test(p.class)) throw new Refused("Aira n'écrit pas dans cette fenêtre : terminaux, boîtes de dialogue, réglages de Windows et coffres de mots de passe restent fermés.");
  if (!p.open) throw new Refused("Cette fenêtre tourne en administrateur : Aira ne peut pas y écrire.");
}

/** Fenêtre visée : la première qui porte ce nom, sinon celle où l'utilisateur travaillait. Null si elle n'est pas encore là. */
export function pickWindow(panes: readonly Pane[], own: readonly number[], wanted = "", check = mayType): Pane | null {
  const words = plain(wanted);
  const others = panes.filter((p) => !own.includes(p.pid) && !/^(progman|workerw|shell_traywnd)$/i.test(p.class));
  // Les refus ne citent pas le titre : il peut contenir l'objet d'un message, et rien n'a encore été accepté.
  const pane = words ? others.find((p) => holds(p.title, words) || holds(p.process, words)) : others.find((p) => !p.minimised);
  if (!pane) return null;
  check(pane);
  return pane;
}

/** Texte montré tel qu'il sera saisi : rien d'invisible, aucune touche cachée. */
export function cleanText(text: string): string {
  const clean = text.replace(/\r\n?/g, "\n");
  if (!clean.trim()) throw new Refused("Il n'y a rien à saisir.");
  if (/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u00ad\u200b\u200e\u200f\u2028-\u202e\u2060-\u206f\ufeff]/.test(clean)) throw new Refused("Ce texte contient des caractères invisibles : écris-le sans eux.");
  return clean;
}

/** Une vraie page Web : ni fichier, ni programme, ni identifiants cachés dans l'adresse. */
export function webPage(address: string): string {
  const url = URL.canParse(address) ? new URL(address) : null;
  if (!url || !/^https?:$/.test(url.protocol) || url.username || url.password) throw new Refused("Cette adresse n'est pas une page Web.");
  return url.href;
}

// --- Windows -----------------------------------------------------------------

const system = () => process.env.SystemRoot ?? "C:\\Windows";
let folder = "";
export const setupWindows = (path: string) => void (folder = path);

export async function run<T>(request: Record<string, unknown>, signal?: AbortSignal, script = "pc.ps1"): Promise<T> {
  if (process.platform !== "win32") throw new Refused("Cette action n'existe que sous Windows.");
  const out = await new Promise<string>((done, fail) => {
    const shell = join(system(), "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
    const child = spawn(shell, ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", join(folder, script)], { windowsHide: true, timeout: 90_000, signal });
    let text = "";
    let trouble = "";
    child.stdout.setEncoding("utf8").on("data", (d: string) => (text += d));
    child.stderr.setEncoding("utf8").on("data", (d: string) => (trouble += d));
    child.stdin.on("error", () => {});
    child.on("error", fail);
    child.on("close", (code) => (code === 0 ? done(text) : fail(new Error(trouble.slice(0, 2000) || `PowerShell : ${code}`))));
    child.stdin.end(`${Buffer.from(JSON.stringify(request)).toString("base64")}\n`);
  });
  const answer = JSON.parse(out) as T & { refused?: string };
  if (answer.refused) throw new Refused(answer.refused);
  return answer;
}

export const listApps = async () => (await run<{ apps: App[] }>({ do: "apps" })).apps;
export const findApp = async (name: string) => pickApp(await listApps(), name);

/** L'identifiant vient de Windows, jamais d'Aira. */
export const launchApp = (app: App) => run<{ done: true }>({ do: "launch", id: app.id });

/** Une application lancée à l'instant met quelques secondes à montrer sa fenêtre. */
export async function findWindow(wanted: string, own: () => number[], signal: AbortSignal, check = mayType): Promise<Pane> {
  for (let i = 0; i < (wanted ? 6 : 1) && !signal.aborted; i++) {
    if (i) await new Promise((done) => setTimeout(done, 1000));
    const pane = pickWindow((await run<{ windows: Pane[] }>({ do: "windows" })).windows, own(), wanted, check);
    if (pane) return pane;
  }
  throw new Refused(wanted ? `Aucune fenêtre ouverte ne correspond à « ${wanted} ».` : "Aucune fenêtre n'est ouverte.");
}

export const typeInto = (pane: Pane, text: string) => run<{ done: true }>({ do: "type", id: pane.id, pid: pane.pid, title: pane.title, text });
