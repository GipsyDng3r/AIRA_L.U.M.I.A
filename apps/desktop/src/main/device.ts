/** Demandes d'Aira sur le PC, fichiers, applications, saisie et objets 3D : contrôle, accord affiché, journal et coupure. */
import { app, dialog, nativeImage, shell, type BrowserWindow } from "electron";
import { basename, join, sep } from "node:path";
import type { Demand, Folder, JournalEntry, Note, Scope, Trust } from "../shared/types";
import { checkFolder, list, locate, planDelete, planMove, planWrite, read, Refused, search, toShow, type Change } from "./files";
import { api, ApiError } from "./api";
import { act, delicate, describe, gestures, heavy, judge, lookAt, mayControl, trustable, type Box, type Gesture, type Item, type View } from "./control";
import { store, stored } from "./store";
import { buildObject, checkDesign, checkTuning, measures, namedPiece, prepare, PRINTABLE, recall, saveObject, showInSlicer, userPiece, type Piece } from "./objects";
import { checkReady, checkWish, makeCharacter, type Wish } from "./character";
import { rest } from "./link";
import { playMusic } from "./music";
import { cleanText, findApp, findWindow, launchApp, listApps, matching, typeInto, webPage, type Pane } from "./windows";

export interface DeviceAnswer {
  text?: string;
  error?: string;
  name?: string;
  data_b64?: string;
}
interface Host {
  changed: (patch: { making?: string | null; folders?: Folder[]; trusted?: Trust[]; journal?: JournalEntry[]; notes?: Note[]; demand?: Demand | null }) => void;
  /** Une demande s'affiche : la bulle doit être visible. */
  asked: () => void;
  /** Création finie ou ratée : ce qu'il faut en dire. */
  made: (title: string, text: string, ok: boolean) => void;
  /** Le modèle du PC est revenu : le serveur doit le redemander. */
  back: () => void;
  window: () => BrowserWindow;
  enabled: () => boolean;
  /** Bords de l'écran allumés et bouton Arrêter, sur l'écran de cette fenêtre. Null les éteint. */
  control: (box: Box | null) => void;
  /** Écarte Aira et sa bulle de cet endroit, en pixels de l'écran, pendant un geste. */
  aside: <T>(at: { x: number; y: number }, gesture: () => Promise<T>) => Promise<T>;
}
let host: Host;
export const setupDevice = (h: Host) => void (host = h);

let waiting: { demand: Demand; settle: (accepted: boolean, scope?: Scope) => void } | null = null;

function log(action: string, path: string, ok = true): void {
  const journal = [{ at: new Date().toISOString(), action, path, ok }, ...stored().journal].slice(0, 200);
  store({ journal });
  host.changed({ journal });
}
export function clearJournal(): void {
  store({ journal: [] });
  host.changed({ journal: [] });
}

// --- Notes sur les logiciels ---------------------------------------------------

/** Elles sont avec les souvenirs du serveur. Celles des versions 0.6 y sont envoyées, puis effacées du PC une fois reçues. */
export async function loadNotes(): Promise<Note[]> {
  for (const n of stored().notes) {
    try {
      await api.put("/memories/software", { app: n.app, note: n.text, replace: false });
    } catch {
      break; // serveur ancien ou injoignable : la note reste ici jusqu'à la prochaine fois
    }
    store({ notes: stored().notes.filter((o) => o.id !== n.id) });
  }
  let notes = [...stored().notes];
  try {
    const { items } = await api.get<{ items: { id: string; app: string; note: string }[] }>("/memories/software");
    notes = [...items.map((n) => ({ id: n.id, app: n.app, text: n.note })), ...notes.filter((o) => !items.some((n) => n.app === o.app))];
  } catch {
    // Un ancien serveur ne connaît pas ces notes.
  }
  host.changed({ notes });
  return notes;
}

export async function forget(id: string): Promise<void> {
  if (stored().notes.some((n) => n.id === id)) store({ notes: stored().notes.filter((n) => n.id !== id) });
  else await api.delete(`/memories/${encodeURIComponent(id)}`);
  await loadNotes();
}

// --- Accords durables ---------------------------------------------------------

/** Accordés jusqu'à la fermeture du compagnon, ou jusqu'à la coupure de l'accès au PC. */
let session: Trust[] = [];
const trusts = () => [...stored().trusted, ...session];
const trusted = (pane: Pane) => {
  const app = trustable(pane);
  return !!app && trusts().some((t) => t.key === app.key);
};
function trust(app: { key: string; name: string }, always: boolean): void {
  session = session.filter((t) => t.key !== app.key);
  if (always) store({ trusted: [...stored().trusted.filter((t) => t.key !== app.key), { ...app, always }] });
  else session.push({ ...app, always });
  log(always ? "Toujours autorisée" : "Autorisée pour la session", app.name);
  host.changed({ trusted: trusts() });
}
export function distrust(key: string): void {
  const gone = trusts().find((t) => t.key === key);
  if (!gone) return;
  session = session.filter((t) => t.key !== key);
  store({ trusted: stored().trusted.filter((t) => t.key !== key) });
  log("Autorisation retirée", gone.name);
  host.changed({ trusted: trusts() });
}

/** Le dernier clic demandait une autre image. */
let again = false;

/** Affiche une demande et attend le clic. L'arrêt de la réponse, ou la coupure de l'accès, vaut refus. */
async function ask(demand: Omit<Demand, "id" | "app">, signal: AbortSignal, lasting: { key: string; name: string } | null = null): Promise<boolean> {
  waiting?.settle(false);
  const shown: Demand = { ...demand, ...(lasting && { app: lasting.name }), id: crypto.randomUUID() };
  try {
    return await new Promise<boolean>((done) => {
      waiting = {
        demand: shown,
        settle: (accepted, scope = "once") => {
          again = accepted && scope === "again";
          if (accepted && lasting && (scope === "session" || scope === "always")) trust(lasting, scope === "always");
          done(accepted);
        },
      };
      signal.addEventListener("abort", () => done(false), { once: true });
      if (signal.aborted) return done(false);
      host.changed({ demand: shown });
      host.asked();
    });
  } finally {
    if (waiting?.demand.id === shown.id) {
      waiting = null;
      host.changed({ demand: null });
    }
  }
}

/** Le numéro évite qu'un clic parti sur une demande en valide une autre, arrivée entre-temps. */
export function settle(id: string, accepted: boolean, scope: Scope): void {
  if (waiting?.demand.id === id) waiting.settle(accepted, scope);
}
export function cut(): void {
  waiting?.settle(false);
  stopMaking();
  release();
  session = [];
  host.changed({ trusted: trusts() });
}

// --- Prise en main d'une application -------------------------------------------

/** Fenêtre qu'elle tient, telle qu'elle vient de la voir. `base` est celle d'avant une boîte de dialogue. */
let hand: { base: Pane; view: View } | null = null;
export function release(): void {
  hand = null;
  host.control(null);
}

const own = () => app.getAppMetrics().map((m) => m.pid);
const whole = (v: unknown, max: number) => (typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= max ? Math.round(v) : null);

async function control(tool: "pc_look" | "pc_act", args: Record<string, unknown>, signal: AbortSignal, open: () => unknown): Promise<DeviceAnswer> {
  const wanted = typeof args.window === "string" ? args.window.slice(0, 200) : "";
  const picture = args.picture === true;
  const show = (view: View, base: Pane): DeviceAnswer => {
    open();
    mayControl(view.window); // une boîte de dialogue a pu prendre sa place
    hand = { base, view };
    host.control(view);
    return { text: describe(view), ...(view.picture && { name: "fenetre.jpg", data_b64: view.picture }) };
  };
  if (tool === "pc_look") {
    const base = wanted || !hand ? await findWindow(wanted, own, signal, mayControl) : hand.base;
    open();
    host.control(hand?.view ?? { left: 0, top: 0, width: 0, height: 0 });
    // Une boîte de dialogue se referme : on revient alors à la fenêtre d'où elle venait.
    const first = !wanted && hand && hand.view.window.id !== base.id ? hand.view.window : base;
    const view = await lookAt(first, picture, signal).catch((e: unknown) => (first === base ? Promise.reject(e) : lookAt(base, picture, signal)));
    log("Regard", view.window.title);
    return show(view, base);
  }
  if (!hand) throw new Refused("Regarde d'abord la fenêtre avec pc_look.");
  const { base, view } = hand;
  const gesture = gestures.find((g) => g === args.gesture) as Gesture | undefined;
  if (!gesture) throw new Refused("Geste inconnu.");
  const text = gesture === "fill" || gesture === "choose" ? cleanText(field(args, "text", 2000)) : "";
  const change = typeof args.change === "string" ? args.change.trim().slice(0, 300) : "";
  let item: Item | null = null;
  let point: { x: number; y: number } | null = null;
  const number = whole(args.item, view.items.length - 1);
  if (number !== null) item = view.items[number]!;
  else {
    const [x, y] = [whole(args.x, view.width * view.scale), whole(args.y, view.height * view.scale)];
    if (x !== null && y !== null) point = { x: Math.round(view.left + x / view.scale), y: Math.round(view.top + y / view.scale) };
    else if (gesture === "scroll") point = { x: Math.round(view.left + view.width / 2), y: Math.round(view.top + view.height / 2) };
    else throw new Refused("Donne le numéro d'un élément de la fenêtre, ou x et y dans l'image.");
  }
  const place = point ?? { x: item!.x + item!.w / 2, y: item!.y + item!.h / 2 };
  // Un point de l'image peut tomber sur un élément que Windows connaît : les mêmes règles s'y appliquent.
  const at = point && gesture !== "scroll" ? ((await host.aside(place, () => lookAt(view.window, false, signal, point!))).at ?? null) : null;
  const named = at && !["Pane", "Window", "Custom", "Document", "Image"].includes(at.type) ? at : null;
  const why = judge(gesture, item ?? named ?? (at?.password ? at : null), view.items, text, change);
  open();
  const always = heavy(gesture, item ?? named, view, text, change);
  if (why && (always || !trusted(view.window))) {
    const crop = view.picture && nativeImage.createFromBuffer(Buffer.from(view.picture, "base64"));
    const [x, y] = [(place.x - view.left) * view.scale, (place.y - view.top) * view.scale];
    const { width = 0, height = 0 } = crop ? crop.getSize() : {};
    const [w, h] = [Math.min(320, width), Math.min(160, height)];
    const spot = crop && w && h ? crop.crop({ x: Math.round(Math.max(0, Math.min(width - w, x - w / 2))), y: Math.round(Math.max(0, Math.min(height - h, y - h / 2))), width: w, height: h }).toDataURL() : undefined;
    if (!item && !named && !spot) throw new Refused("Demande d'abord l'image avec pc_look et picture : l'utilisateur doit voir l'endroit avant d'accepter.");
    const detail = `${why}${change ? ` Aira précise : ${change}` : ""}`;
    if (!(await ask({ kind: "change", path: view.window.title, detail, ...(gesture === "fill" && { after: text }), ...(spot && !item && { picture: spot }) }, signal, always ? null : trustable(view.window)))) throw new Refused("L'utilisateur a refusé ce changement.");
    open();
  }
  const aim = item ? { target: item } : { ...point!, expect: `${at?.type ?? ""} ${at?.name ?? ""}` };
  const notches = gesture === "scroll" ? (args.direction === "up" ? 5 : -5) : undefined;
  const next = await host.aside(place, () => act(view.window, gesture, aim, { text, picture, ...(notches && { notches }) }, signal));
  log({ click: "Clic", fill: "Saisie", choose: "Choix", scroll: "Défilement" }[gesture], `${view.window.title}${item?.name || named?.name ? ` : ${item?.name || named?.name}` : ""}${gesture === "choose" ? ` → ${text}` : ""}`);
  return show(next, base);
}

// --- Dossiers autorisés ------------------------------------------------------

const usual: [RegExp, Parameters<typeof app.getPath>[0]][] = [
  [/t[ée]l[ée]charg|download/i, "downloads"], [/bureau|desktop/i, "desktop"], [/image|photo|picture/i, "pictures"],
  [/musique|music/i, "music"], [/vid[ée]o/i, "videos"],
];

/** Ouvre le sélecteur de Windows. Null si l'utilisateur renonce. */
export async function addFolder(hint = ""): Promise<Folder | null> {
  const start = usual.find(([r]) => r.test(hint))?.[1] ?? "documents";
  const { filePaths } = await dialog.showOpenDialog(host.window(), {
    title: "Choisis le dossier qu'Aira pourra ouvrir", buttonLabel: "Autoriser ce dossier", defaultPath: app.getPath(start), properties: ["openDirectory"],
  });
  if (!filePaths[0]) return null;
  const env = process.env;
  const closed = [env.SystemRoot, env.ProgramFiles, env["ProgramFiles(x86)"], env.ProgramData, env.APPDATA, env.LOCALAPPDATA, app.getPath("userData")];
  const path = await checkFolder(filePaths[0], { home: app.getPath("home"), closed: closed.filter((p) => p !== undefined) });
  const { folders } = stored();
  const known = folders.find((f) => f.path === path);
  if (known) return known;
  // Le nom sert de racine aux chemins d'Aira : il est unique et sans caractère qui prêterait à confusion.
  const base = (basename(path) || path.split(sep).at(-1) || "Dossier").replace(/[^\p{L}\p{N} .()&'+_-]/gu, " ").trim().slice(0, 70) || "Dossier";
  let name = base;
  for (let i = 2; folders.some((f) => f.name.toLowerCase() === name.toLowerCase()); i++) name = `${base} (${i})`;
  const folder = { name, path };
  store({ folders: [...folders, folder] });
  host.changed({ folders: stored().folders as Folder[] });
  log("Dossier autorisé", name);
  return folder;
}

export function removeFolder(name: string): void {
  if (!stored().folders.some((f) => f.name === name)) return;
  store({ folders: stored().folders.filter((f) => f.name !== name) });
  host.changed({ folders: stored().folders as Folder[] });
  log("Dossier retiré", name);
}

/** L'utilisateur désigne sa pièce : ce choix ne donne accès qu'à ce fichier. */
async function choosePiece(): Promise<Piece> {
  const { filePaths } = await dialog.showOpenDialog(host.window(), {
    title: "Choisis la pièce à préparer pour l'impression", buttonLabel: "Préparer cette pièce", properties: ["openFile"], filters: [{ name: "Pièces 3D", extensions: PRINTABLE }],
  });
  if (!filePaths[0]) throw new Refused("L'utilisateur n'a choisi aucune pièce.");
  return userPiece(filePaths[0]);
}

/** Dossier de Documents où vont les objets 3D. Aira ne peut pas en choisir un autre. */
const OBJECTS = "Aira 3D";

// --- Personnages 3D ------------------------------------------------------------

/** Demandé pendant la réponse en cours. Le modèle qui l'écrit occupe encore la carte graphique : le travail commence après. */
let planned: Wish | null = null;
let making: AbortController | null = null;
export function stopMaking(): void {
  planned = null;
  making?.abort();
}

/** À la fin d'une réponse. Si elle a été arrêtée, rien ne commence. `scripts` : dossier des scripts fixes. */
export async function startPlanned(kept: boolean, scripts: string): Promise<void> {
  const wish = planned;
  planned = null;
  if (!wish || !kept || making || !host.enabled()) return;
  const { signal } = (making = new AbortController());
  const title = `Personnage « ${wish.name} »`;
  try {
    const made = await makeCharacter(wish, {
      signal, script: join(scripts, "detourage.py"),
      step: (text) => host.changed({ making: text }),
      choose: async (picture, own) => {
        const detail = own ? "La sculpture prend environ quatre minutes. L'image doit être ton propre dessin ou ta propre photo."
          : "Regarde bien la silhouette : ce qui manque ici manquera en 3D. La sculpture prend environ quatre minutes.";
        const accepted = await ask({ kind: "sketch", path: wish.name, picture, detail, again: !own }, AbortSignal.any([signal, AbortSignal.timeout(15 * 60_000)]));
        return !accepted ? "no" : again ? "again" : "yes";
      },
      pick: async () => {
        const { filePaths } = await dialog.showOpenDialog(host.window(), {
          title: "Choisis l'image de ton personnage, de face, sur un fond uni", buttonLabel: "Prendre cette image", properties: ["openFile"], filters: [{ name: "Images", extensions: ["png", "jpg", "jpeg", "webp"] }],
        });
        return filePaths[0] ?? "";
      },
      rest: async () => {
        const wake = await rest(signal);
        return () => wake().then(host.back);
      },
    });
    if (!made) return host.made(title, signal.aborted ? "J'ai arrêté la création." : "D'accord, je laisse ce personnage de côté.", true);
    const { report, picture } = made;
    const facts = `${measures(report)}.${report.stand ? " J'ai ajouté un socle pour que la figurine tienne debout." : ""}${report.closed ? "" : " Attention : la surface n'est pas fermée, l'impression peut échouer."}`;
    host.changed({ making: null });
    const detail = `${facts} Prévois des supports. Les fichiers STL et Blender iront dans Documents, dossier ${OBJECTS}.`;
    if (!(await ask({ kind: "object", path: wish.name, picture, detail }, signal))) return host.made(title, "Je ne l'ai pas enregistré. Décris-moi ce qu'il faut changer, et je recommence.", true);
    const name = await saveObject(wish.name, join(app.getPath("documents"), OBJECTS));
    log("Personnage 3D", `${OBJECTS}/${name}.stl`);
    host.made(title, `C'est enregistré dans Documents, dossier ${OBJECTS} : ${name}.stl. Pour l'imprimer, demande-moi de préparer « ${wish.name} ».`, true);
  } catch (e) {
    log("Personnage 3D", wish.name, false);
    host.made(title, signal.aborted ? "J'ai arrêté la création." : `Je n'ai pas réussi. ${e instanceof Refused ? e.message : "Une erreur inattendue est survenue sur le PC."}`, signal.aborted);
  } finally {
    making = null;
    host.changed({ making: null });
  }
}

// --- Demandes du serveur -----------------------------------------------------

const field = (args: Record<string, unknown>, name: string, max = 1000): string => {
  const value = args[name];
  if (typeof value !== "string" || value.length > max) throw new Refused("Demande incomplète.");
  return value;
};

export async function handle(tool: string, args: Record<string, unknown>, signal: AbortSignal): Promise<DeviceAnswer> {
  const label = { pc_access: "Accès", pc_search: "Recherche", pc_list: "Liste", pc_read: "Lecture", pc_write: "Écriture", pc_move: "Déplacement", pc_delete: "Corbeille", pc_open: "Ouverture", pc_launch: "Lancement", pc_music: "Musique", pc_type: "Saisie", pc_browse: "Page Web", pc_look: "Regard", pc_act: "Geste", pc_share: "Envoi", pc_apps: "Logiciels", pc_learn: "Mémoire", pc_3d_create: "Objet 3D", pc_3d_read: "Objet 3D relu", pc_3d_print: "Impression 3D", pc_character: "Personnage 3D" }[tool];
  const subject = String(args.path ?? args.url ?? args.provider ?? args.query ?? args.folder ?? args.app ?? args.window ?? args.name ?? "").slice(0, 300);
  // Les dossiers sont relus à chaque étape : en retirer un pendant une demande prend effet tout de suite.
  const open = () => {
    if (!host.enabled()) throw new Refused("L'utilisateur a coupé l'accès à son PC.");
    if (signal.aborted) throw new Refused("Demande annulée.");
    return stored().folders;
  };
  try {
    if (!label) throw new Refused("Cette action n'existe pas dans cette version du compagnon.");
    open();
    if (tool === "pc_access") {
      const accepted = await ask({ kind: "access", path: field(args, "folder", 120), detail: field(args, "reason", 300) }, signal);
      if (!accepted) throw new Refused("L'utilisateur a refusé.");
      open();
      const folder = await addFolder(field(args, "folder", 120));
      return folder ? { text: `Dossier autorisé : ${folder.name}` } : { error: "L'utilisateur n'a choisi aucun dossier." };
    }
    if (tool === "pc_list" || tool === "pc_search") {
      const text = tool === "pc_list" ? await list(open(), field(args, "path"))
        : await search(open(), field(args, "query", 200), typeof args.folder === "string" && args.folder ? args.folder : undefined);
      open();
      log(label, subject);
      return { text: text.slice(0, 60_000) };
    }
    if (tool === "pc_read") {
      const { name, data, shown } = await read(open(), field(args, "path"));
      open();
      log(label, shown);
      return { name, data_b64: data.toString("base64") };
    }
    if (tool === "pc_open") {
      const { real, shown, file } = await toShow(open(), field(args, "path"), (name) => app.getPath(name as Parameters<typeof app.getPath>[0]));
      open();
      // La barre finale désigne le dossier, même si un programme du même nom se trouve à côté.
      if (file) shell.showItemInFolder(real);
      else if (await shell.openPath(real.endsWith(sep) ? real : real + sep)) throw new Refused("Windows n'a pas pu ouvrir ce dossier.");
      log(label, shown);
      return { text: file ? `L'Explorateur montre « ${shown} » dans son dossier.` : `« ${shown} » est ouvert dans l'Explorateur, devant l'utilisateur.` };
    }
    if (tool === "pc_launch") {
      const found = await findApp(field(args, "app", 120));
      open();
      await launchApp(found);
      log(label, found.name);
      return { text: `« ${found.name} » se lance.` };
    }
    if (tool === "pc_music") {
      const text = await playMusic(field(args, "action", 20), { artist: String(args.artist ?? "").slice(0, 80), title: String(args.title ?? "").slice(0, 80), album: String(args.album ?? "").slice(0, 80) }, signal);
      open();
      log(label, [args.title, args.album, args.artist].filter(Boolean).join(", ").slice(0, 200) || String(args.action));
      return { text };
    }
    if (tool === "pc_browse") {
      const url = webPage(field(args, "url", 2000));
      await shell.openExternal(url);
      log(label, url);
      return { text: "La page est ouverte dans le navigateur, devant l'utilisateur." };
    }
    if (tool === "pc_share") {
      const provider = field(args, "provider", 80);
      const detail = `Pour te répondre, ${provider} recevrait ce qu'Aira lit sur ton PC. Ce fournisseur n'est pas vérifié pour le RGPD. Ton accord vaut pour lui seul, dans cette conversation.`;
      if (!(await ask({ kind: "share", path: provider, detail }, signal))) throw new Refused("L'utilisateur a refusé.");
      open();
      log(label, provider);
      return { text: "Accepté" };
    }
    if (tool === "pc_apps") {
      const query = typeof args.query === "string" ? args.query.slice(0, 120) : "";
      const names = matching(await listApps(), query).map((a) => a.name);
      const notes = (await loadNotes()).filter((n) => !query || matching([{ name: n.app, id: "note" }], query).length || names.includes(n.app));
      open();
      log(label, query || "Liste entière");
      return {
        text: [
          names.length ? `Installés : ${names.slice(0, 400).join(", ")}` : `Aucun logiciel installé ne correspond à « ${query} ».`,
          ...(query ? notes.map((n) => `Déjà appris sur ${n.app} : ${n.text}`) : notes.length ? [`Déjà appris, à relire avec le nom du logiciel : ${notes.map((n) => n.app).join(", ")}`] : []),
        ].join("\n").slice(0, 60_000),
      };
    }
    if (tool === "pc_learn") {
      const { name } = await findApp(field(args, "app", 120));
      const text = cleanText(field(args, "note", 3000));
      const before = (await loadNotes()).find((n) => n.app === name)?.text;
      if (!(await ask({ kind: "learn", path: name, ...(before !== undefined && { before }), after: text, detail: "Cette note ira dans tes souvenirs, sur ton serveur. Aira la relira quand tu parleras de ce logiciel : le modèle utilisé à ce moment-là la recevra, quel que soit son fournisseur." }, signal))) throw new Refused("L'utilisateur a refusé.");
      open();
      try {
        await api.put("/memories/software", { app: name, note: text });
      } catch (e) {
        throw new Refused(e instanceof ApiError && [404, 405, 422].includes(e.status) ? "Aira Server doit être mis à jour pour retenir cette note." : "Le serveur n'a pas pu garder cette note.");
      }
      store({ notes: stored().notes.filter((n) => n.app !== name) });
      await loadNotes();
      log(label, name);
      return { text: `Retenu pour « ${name} ».` };
    }
    if (tool === "pc_type") {
      const text = cleanText(field(args, "text", 5000));
      const pane = await findWindow(typeof args.window === "string" ? args.window.slice(0, 200) : "", () => app.getAppMetrics().map((m) => m.pid), signal);
      const always = delicate(text);
      const accepted = (!always && trusted(pane)) || await ask({ kind: "type", path: pane.title, after: text, detail: "Le texte ira là où se trouve le curseur dans cette fenêtre. Aira n'appuie pas sur Entrée." }, signal, always ? null : trustable(pane));
      if (!accepted) throw new Refused("L'utilisateur a refusé.");
      open();
      await typeInto(pane, text);
      log(label, pane.title);
      return { text: `Texte saisi dans « ${pane.title} ». La touche Entrée n'a pas été pressée : l'utilisateur envoie ou enregistre lui-même.` };
    }
    if (tool === "pc_look" || tool === "pc_act") return await control(tool, args, signal, open);
    if (tool === "pc_3d_read") {
      const text = await recall(typeof args.name === "string" ? args.name : "");
      open();
      log(label, subject || "Liste");
      return { text };
    }
    if (tool === "pc_3d_create") {
      const design = checkDesign(args);
      const { report, picture } = await buildObject(design, args.separate === true, signal);
      open();
      // Un petit écart a déjà été comblé. Un morceau resté loin est presque toujours une erreur de mesure.
      if (report.pieces > 1 && args.separate !== true)
        throw new Refused(`L'objet est en ${report.pieces} morceaux qui ne se touchent pas. Calcule at pour que chaque forme en chevauche une autre : la distance entre deux centres doit être plus petite que la somme de leurs demi-tailles. Puis renvoie tout.`);
      const facts = `${measures(report)}, ${String(report.volume).replace(".", ",")} cm³.${report.pieces > 1 ? ` En ${report.pieces} morceaux séparés.` : ""}${report.joined ? " J'ai rapproché des formes qui ne se touchaient pas." : ""}${report.closed ? "" : " Attention : la surface n'est pas fermée, l'impression peut échouer."}`;
      // Refuser l'enregistrement n'efface pas le brouillon : « plus grand » repart de lui.
      if (!(await ask({ kind: "object", path: design.name, picture, detail: `${facts} Les fichiers STL et Blender iront dans Documents, dossier ${OBJECTS}.` }, signal)))
        throw new Refused(`L'utilisateur a vu l'aperçu (${facts}) et n'a pas enregistré l'objet. Demande-lui ce qu'il faut changer.`);
      open();
      const name = await saveObject(design.name, join(app.getPath("documents"), OBJECTS));
      log(label, `${OBJECTS}/${name}.stl`);
      return { text: `Objet enregistré dans Documents/${OBJECTS} : ${name}.stl et ${name}.blend. ${facts}` };
    }
    if (tool === "pc_character") {
      if (planned || making) throw new Refused("Un personnage est déjà en cours de création. L'utilisateur doit attendre, ou l'arrêter.");
      const wish = checkWish(args);
      await checkReady(wish);
      open();
      planned = wish;
      return { text: `Le compagnon commence « ${wish.name} » dès la fin de ta réponse : rien n'est encore créé. ${wish.ownPicture ? "L'utilisateur choisira son image" : "Il dessinera d'abord le personnage et montrera l'image"}, puis la sculpture prendra environ quatre minutes. Pendant ce temps, le modèle de ce PC ne peut pas répondre. Annonce-le en deux phrases courtes, sans appeler d'autre outil.` };
    }
    if (tool === "pc_3d_print") {
      const word = (key: string) => (typeof args[key] === "string" ? args[key].slice(0, 120) : "");
      const tuning = checkTuning(args);
      const piece = word("name") ? await namedPiece(word("name")) : typeof args.path === "string" && args.path ? userPiece((await locate(open(), field(args, "path"))).real) : await choosePiece();
      open();
      return await prepare(piece, { filament: word("filament"), quality: word("quality"), printer: word("printer") }, tuning, signal, async (p) => {
        open();
        const facts = `Durée estimée : ${p.time}. Il faudra ${p.grams} g de filament.`;
        const detail = `${p.changes ? `Réglages pour cette pièce : ${p.changes}. ` : ""}${facts} Imprimante : ${p.machine}. Filament : ${p.filament}. Qualité : ${p.process}. OrcaSlicer s'ouvrira avec l'objet : c'est toi qui lances l'impression.`;
        if (!(await ask({ kind: "print", path: piece.name, detail }, signal))) throw new Refused("L'utilisateur a refusé.");
        open();
        const folder = join(app.getPath("documents"), OBJECTS);
        const name = await p.save(folder);
        await showInSlicer(join(folder, `${name}.3mf`));
        log(label, `${OBJECTS}/${name}.3mf`);
        return { text: `OrcaSlicer s'ouvre avec ${name}.3mf, réglé avec les profils « ${p.machine} », « ${p.filament} » et « ${p.process} ». ${p.changes ? `Réglages appliqués à ce projet, sans changer les profils : ${p.changes}.${piece.file.toLowerCase().endsWith(".3mf") ? " Un réglage propre à un objet de ce projet garde la priorité." : ""} ` : ""}Nom à redonner pour changer un réglage : « ${piece.name} ». ${facts} Le G-code est aussi dans Documents/${OBJECTS}. Rien n'est lancé : l'utilisateur vérifie l'aperçu, découpe et imprime lui-même depuis OrcaSlicer.` };
      });
    }
    const trash = (path: string) => shell.trashItem(path);
    const change: Change = tool === "pc_write" ? await planWrite(open(), field(args, "path"), field(args, "content", 200_000), trash)
      : tool === "pc_move" ? await planMove(open(), field(args, "path"), field(args, "to")) : await planDelete(open(), field(args, "path"), trash);
    const { apply, ...demand } = change;
    if (!(await ask(demand, signal))) throw new Refused("L'utilisateur a refusé.");
    open();
    const text = await apply();
    log(label, change.to ? `${change.path} vers ${change.to}` : change.path);
    return { text };
  } catch (e) {
    if (label) log(label, subject, false);
    // Un message du système pourrait contenir l'emplacement réel, donc le nom du compte Windows.
    return { error: e instanceof Refused ? e.message : "Le PC n'a pas pu faire cette action." };
  }
}
