/** Conversation, missions et état partagé avec les fenêtres. */
import { app, dialog, type BrowserWindow } from "electron";
import { writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { Reader } from "../shared/speech";
import type { Approval, Attachment, AvatarEvent, ChatMessage, Mission, MissionStatus, State } from "../shared/types";
import { outfitFor, type Weather } from "../shared/weather";
import { wantsDance } from "../shared/wake";
import { api, ApiError, hasFeature, isOffline, login, logout, refreshSession, setServer, setSignedOutHandler, type User } from "./api";
import { handle, loadNotes, release, startPlanned } from "./device";
import { keepLink } from "./link";
import { hush, speak } from "./speaker";
import { store, stored } from "./store";

interface Host {
  publish: (state: State) => void;
  avatar: (event: AvatarEvent) => void;
  /** Dossier des scripts fixes de Blender et de ComfyUI. */
  scripts: string;
  notify: (title: string, body: string) => void;
  /** Il y a du nouveau, que les notifications soient permises ou non. */
  news: () => void;
}
interface Conversation {
  id: string;
  title: string;
  context?: string;
  messages: ChatMessage[];
}

/** Consigne de la conversation du compagnon, visible et modifiable depuis le site. */
const CONTEXT =
  "Tu réponds depuis le compagnon Windows : tes réponses sont lues à voix haute et s'affichent dans une petite bulle. " +
  "Fais court et naturel, comme à l'oral, sauf si on te demande des détails.";
/** Fin de la consigne des premières versions, devenue fausse. */
const OUTDATED = " Tu ne peux pas agir sur le PC.";
const MAX_FILE = 25 * 1024 * 1024;
const statusLabel: Record<MissionStatus, string> = {
  queued: "En file d'attente", running: "En cours", awaiting_plan: "Plan à valider", awaiting_approval: "Action à valider",
  paused: "Suspendue", completed: "Terminée", failed: "Échec", cancelled: "Annulée",
};

let host: Host;
let user: User | null = null;
let controller: AbortController | null = null;
let linked: AbortController | null = null;
let last: { text: string; accepted: boolean; attachments: Attachment[] } | null = null;
let creating: Promise<string> | null = null;

export const state: State = {
  phase: "loading", server: "", name: "", prefersIncognito: false, title: "", messages: [], previous: null, live: null, searching: null, making: null, made: [], failure: null,
  pending: [], uploading: 0, missions: [], approvals: [], settings: stored().settings, shortcutFailed: false,
  voiceError: "", ear: { status: "off", progress: 0, message: "", using: "", learning: 0 }, inputs: [],
  folders: [...stored().folders], trusted: [...stored().trusted], journal: [...stored().journal], notes: [...stored().notes], demand: null, deviceReady: false, weather: "", view: "chat", version: app.getVersion(),
};

let scheduled: NodeJS.Timeout | null = null;
/** Regroupe les changements rapprochés : une réponse arrive par dizaines de morceaux par seconde. */
export function update(patch: Partial<State>): void {
  Object.assign(state, patch);
  scheduled ??= setTimeout(() => {
    scheduled = null;
    host.publish(state);
  }, 40);
}

const failure = (e: unknown) =>
  e instanceof ApiError ? {
    code: e.code, message: e.message,
    ...(typeof e.details.online === "string" && { online: { id: e.details.online, name: String(e.details.online_name ?? e.details.online) } }),
  } : { code: "erreur", message: "Une erreur inattendue est survenue." };

/** Le modèle de ce PC sert à Aira, depuis le PC comme depuis Android, tant que le compagnon est ouvert. */
export function lend(): void {
  linked?.abort();
  linked = new AbortController();
  void keepLink({ stream: api.stream, tell: api.tell, fetch }, linked.signal);
}

/** Prépare le modèle du PC pendant que la personne écrit ou parle. Un serveur plus ancien l'ignore. */
export function warm(): void {
  if (state.phase === "ready") void api.tell("/pc/warm", {}).catch(() => {});
}

function forget(): void {
  controller?.abort();
  linked?.abort();
  user = null;
  last = null;
  hush();
  update({ name: "", title: "", messages: [], previous: null, live: null, failure: null, pending: [], missions: [], approvals: [], view: "chat" });
}

export async function begin(h?: Host): Promise<void> {
  if (h) {
    host = h;
    setSignedOutHandler(() => {
      forget();
      update({ phase: "signed-out" });
    });
    setInterval(() => void tick(), 10_000);
    setInterval(() => void dress(), 30 * 60_000);
  }
  const { server } = stored();
  update({ server });
  if (!server) return update({ phase: "server" });
  try {
    const found = await refreshSession();
    if (found) await enter(found);
    else update({ phase: "signed-out" });
  } catch (e) {
    update({ phase: isOffline(e) ? "offline" : "signed-out" });
  }
}

async function enter(found: User): Promise<void> {
  user = found;
  update({ phase: "ready", name: found.display_name, prefersIncognito: found.settings.default_privacy === "incognito", failure: null });
  host.avatar({ type: "wave" });
  void dress();
  lend();
  void hasFeature("device").then((deviceReady) => update({ deviceReady }));
  await Promise.allSettled([reload(), watch(), loadNotes()]);
}

export async function connect(address: string): Promise<void> {
  const before = stored().server;
  await setServer(address);
  if (stored().server !== before) forget();
  update({ view: "chat" });
  await begin();
}
export const signIn = async (email: string, password: string) => enter(await login(email, password));
export async function signOut(): Promise<void> {
  await logout();
  store({ conversation: "", missions: null });
  forget();
  update({ phase: "signed-out" });
}

/** Relit la conversation enregistrée sur le serveur : c'est lui qui fait foi. */
async function reload(): Promise<void> {
  const { conversation } = stored();
  if (!conversation) return;
  try {
    const c = await api.get<Conversation>(`/conversations/${conversation}`);
    if (c.context?.endsWith(OUTDATED)) await api.patch(`/conversations/${c.id}`, { context: c.context.slice(0, -OUTDATED.length) });
    if (stored().conversation === c.id) update({ title: c.title, messages: c.messages.slice(-60) });
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) {
      store({ conversation: "" });
      update({ title: "", messages: [] });
    } else throw e;
  }
}

function ensureConversation(): Promise<string> {
  const { conversation } = stored();
  if (conversation) return Promise.resolve(conversation);
  creating ??= (async () => {
    const s = user?.settings;
    const c = await api.post<Conversation>("/conversations", {
      privacy_mode: s?.default_privacy === "local" ? "local" : "memory",
      operating_mode: s?.default_mode ?? "auto",
      strategy: s?.default_strategy ?? "balanced",
      context: CONTEXT,
    });
    store({ conversation: c.id });
    return c.id;
  })().finally(() => (creating = null));
  return creating;
}

/** L'utilisateur est revenu lui-même dans cette conversation. */
let stay = false;

export function newConversation(): void {
  controller?.abort();
  hush();
  last = null;
  store({ conversation: "" });
  update({ title: "", messages: [], previous: null, live: null, failure: null, pending: [], view: "chat" });
}

/** Revient à la conversation quittée. Le message suivant y reste, même si son sujet diffère. */
export async function previousConversation(): Promise<void> {
  const { previous } = state;
  if (!previous || state.live !== null) return;
  hush();
  last = null;
  stay = true;
  store({ conversation: previous.id });
  update({ title: previous.title, messages: [], previous: null, failure: null, view: "chat" });
  await reload();
}

export async function attach(name: string, data: ArrayBuffer): Promise<void> {
  if (state.phase !== "ready") return;
  update({ uploading: state.uploading + 1, view: "chat", failure: null });
  try {
    if (data.byteLength > MAX_FILE) throw new ApiError(400, "", `« ${name} » dépasse 25 Mo.`);
    const id = await ensureConversation();
    const doc = await api.upload<Attachment>(`/documents?conversation_id=${id}`, name, data);
    update({ pending: [...state.pending, { id: doc.id, name: doc.name, kind: doc.kind, size: doc.size }] });
  } catch (e) {
    host.avatar({ type: "mood", mood: "desolee", ms: 4000 });
    update({ failure: { code: "fichier", message: `Le fichier n'a pas été joint. ${failure(e).message}` } });
  } finally {
    update({ uploading: state.uploading - 1 });
  }
}
export const detach = (id: string) => update({ pending: state.pending.filter((f) => f.id !== id) });

export async function send(text: string): Promise<void> {
  const content = text.trim().slice(0, 100_000);
  if (!content || state.live !== null || state.phase !== "ready") return;
  const attachments = state.pending;
  if (wantsDance(content)) host.avatar({ type: "dance" });
  last = { text: content, accepted: false, attachments };
  const mine: ChatMessage = { id: `local-${Date.now()}`, role: "user", content, status: "complete", attachments };
  update({ messages: [...state.messages.filter((m) => !m.id.startsWith("local-")), mine], pending: [] });
  await answer({ content, document_ids: attachments.map((f) => f.id) });
}

/** Question posée à la voix. Elle interrompt la réponse en cours. */
export async function ask(text: string): Promise<void> {
  if (state.live !== null) stop();
  for (let i = 0; i < 50 && state.live !== null; i++) await new Promise((done) => setTimeout(done, 100));
  await send(text);
}

/** `online` : service en ligne que l'utilisateur vient d'accepter pour cette réponse. */
export async function retry(confirm: boolean, online = ""): Promise<void> {
  if (!last || state.live !== null) return;
  await answer({
    content: last.text, retry: last.accepted, confirm_over_budget: confirm, ...(online && { online }),
    ...(!last.accepted && { document_ids: last.attachments.map((f) => f.id) }),
  });
}

export function stop(): void {
  controller?.abort();
  release();
  hush();
  host.avatar({ type: "mood", mood: "calme" });
}

/** Ce qu'elle fait sur le PC, en quelques mots. */
function doing(tool: string, args: Record<string, unknown>): string {
  const name = String(args.path ?? args.folder ?? "").split("/").at(-1)!.slice(0, 80);
  if (tool === "pc_search") return `Je cherche « ${String(args.query ?? "").slice(0, 80)} » sur ton PC`;
  if (tool === "pc_list") return `Je regarde dans « ${name} »`;
  if (tool === "pc_read") return `Je lis « ${name} »`;
  if (tool === "pc_launch") return `J'ouvre l'application « ${String(args.app ?? "").slice(0, 80)} »`;
  if (tool === "pc_music") return args.action === "play" ? `Je cherche « ${[args.title, args.album, args.artist].filter(Boolean).join(", ").slice(0, 80)} » dans Amazon Music` : "Je m'occupe de la musique";
  if (tool === "pc_look") return "Je regarde la fenêtre";
  if (tool === "pc_act") return { fill: "Je remplis un champ", choose: "Je choisis dans la liste", scroll: "Je fais défiler" }[String(args.gesture)] ?? "Je clique";
  if (tool === "pc_browse") return "J'ouvre la page";
  if (tool === "pc_apps") return "Je regarde tes logiciels";
  if (tool === "pc_type") return "Je cherche la fenêtre";
  if (tool === "pc_open") return `J'ouvre « ${name} »`;
  if (tool === "pc_3d_create") return `Je modélise « ${String(args.name ?? "").slice(0, 80)} » dans Blender`;
  if (tool === "pc_character") return "Je vérifie que ComfyUI est prêt";
  if (tool === "pc_3d_read") return "Je reprends mes objets 3D";
  if (tool === "pc_3d_print") {
    const piece = name || String(args.name ?? "").slice(0, 80);
    return piece ? `Je prépare l'impression de « ${piece} »` : "Choisis la pièce à imprimer";
  }
  return "J'attends ton accord";
}

async function answer(body: Record<string, unknown>): Promise<void> {
  const mine = (controller = new AbortController());
  const reader = new Reader(state.settings.readAll);
  hush();
  host.avatar({ type: "mood", mood: "pense" });
  host.avatar({ type: "spin", on: true });
  update({ live: "", searching: null, made: [], failure: null });
  let text = "";
  let finished = false;
  let atHome = false; // le texte qui suit ne doit pas être lu par une voix en ligne
  const read = (final: boolean) => {
    if (state.settings.voice) for (const sentence of reader.feed(text, final)) speak(sentence, { conversation: stored().conversation, atHome });
  };
  const device = async (request: { id: string; tool: string; args: Record<string, unknown> }) => {
    const answer = await handle(request.tool, request.args, mine.signal);
    await api.tell(`/device/${encodeURIComponent(request.id)}`, answer).catch(() => {}); // la réponse a pu s'arrêter entre-temps
  };
  try {
    const id = await ensureConversation();
    // Un serveur plus ancien refuserait un champ inconnu.
    const hands = process.platform === "win32" && state.settings.files;
    const skills = Promise.all((["control", "music", "character"] as const).map(async (name) => (hands && (await hasFeature(name)) ? [name] : [])));
    const fromPc = hasFeature("local");
    const topics = hasFeature("topics");
    // Le serveur a pu être mis à jour depuis le lancement.
    if (state.settings.files && !state.deviceReady) update({ deviceReady: await hasFeature("device") });
    if (state.settings.files && state.deviceReady) body = { ...body, device: { folders: stored().folders.map((f) => f.name), ...((await skills).flat().length && { features: (await skills).flat() }) } };
    if (await fromPc) body = { ...body, from_pc: true };
    if (!stay && (await topics)) body = { ...body, follow_topic: true };
    stay = false;
    for await (const { event, data } of api.stream(`/conversations/${id}/messages`, body, mine.signal)) {
      if (event === "message") {
        if (last) last.accepted = true;
        const { conversation_id: now, title } = data as { conversation_id?: string; title?: string | null };
        if (now && now !== id && stored().conversation === id) {
          store({ conversation: now });
          update({ previous: { id, title: state.title }, title: title ?? "", messages: state.messages.slice(-1) });
        }
      } else if (event === "private") atHome = true;
      else if (event === "delta") {
        if (!text || state.searching !== null) {
          host.avatar({ type: "mood", mood: "calme" });
          host.avatar({ type: "spin", on: false });
          update({ searching: null });
        }
        text += (data as { text: string }).text;
        update({ live: text });
        read(false);
      } else if (event === "search") {
        host.avatar({ type: "mood", mood: "pense" });
        host.avatar({ type: "spin", on: true });
        update({ searching: `Je cherche « ${String((data as { query?: unknown }).query ?? "").slice(0, 200)} »` });
      } else if (event === "painting") {
        host.avatar({ type: "mood", mood: "pense" });
        host.avatar({ type: "spin", on: true });
        update({ searching: "Je dessine" });
      } else if (event === "file") {
        const { id: file, name, kind, size } = data as Attachment;
        update({ searching: null, made: [...state.made.filter((f) => f.id !== file), { id: file, name, kind, size }] });
      } else if (event === "device") {
        const request = data as Parameters<typeof device>[0];
        host.avatar({ type: "mood", mood: "pense" });
        host.avatar({ type: "spin", on: true });
        update({ searching: doing(request.tool, request.args) });
        void device(request);
      } else if (event === "escalation") {
        // La réponse déjà commencée est abandonnée, ce qui en a été lu aussi.
        text = (data as { text?: string }).text ?? "";
        hush();
        update({ live: text });
      } else if (event === "mission") {
        finished = true;
        if (state.settings.voice) speak("C'est parti, je m'en occupe. Je te préviens dès que c'est prêt.");
        await watch();
      } else if (event === "error") {
        const e = data as { code: string; message: string; details?: Record<string, unknown> };
        throw new ApiError(400, e.code, e.message, e.details);
      } else if (event === "done") finished = true;
    }
    if (!finished) throw new ApiError(0, "flux_coupe", "La connexion a été coupée pendant la réponse.");
    read(true);
    host.avatar({ type: "mood", mood: "joie", ms: 1800 });
  } catch (e) {
    if (mine.signal.aborted) await new Promise((done) => setTimeout(done, 500)); // le serveur enregistre la réponse partielle
    else {
      hush();
      host.avatar({ type: "mood", mood: "desolee", ms: 6000 });
      update({ failure: failure(e) });
    }
  } finally {
    if (controller === mine || !controller) release();
    if (controller === mine || !controller) host.avatar({ type: "spin", on: false });
    if (controller === mine) {
      update({ searching: null });
      await reload().catch(() => {
        if (text) update({ messages: [...state.messages, { id: `local-reply-${Date.now()}`, role: "assistant", content: text, status: "interrupted", attachments: [] }] });
      });
      if (controller === mine) {
        controller = null;
        update({ live: null, made: [] });
      }
    }
    // Une réponse arrêtée ou ratée annule ce qu'elle avait prévu.
    void startPlanned(finished && !mine.signal.aborted, host.scripts);
  }
}

/** Dit la fin d'un travail fait après la réponse. Le message reste sur ce PC : il n'est pas dans la conversation du serveur. */
export function tell(title: string, text: string, ok: boolean): void {
  update({ messages: [...state.messages, { id: `made-${Date.now()}`, role: "assistant", content: text, status: "complete", attachments: [] }] });
  host.avatar(ok ? { type: "wave" } : { type: "mood", mood: "desolee", ms: 6000 });
  if (state.settings.notifications) host.notify(title, text);
  host.news();
  if (state.settings.voice) speak(text, { atHome: true });
}

// --- Tenue ------------------------------------------------------------------

/** Tenue du jour : celle des réglages, ou celle du temps qu'il fait ici ou, sans ville, dans celle réglée sur le serveur. */
export async function dress(): Promise<void> {
  const { outfit, city } = state.settings;
  if (outfit !== "auto") {
    host.avatar({ type: "outfit", outfit });
    return update({ weather: "" });
  }
  if (state.phase !== "ready") return;
  try {
    const now = await api.get<Weather>(city ? `/weather?place=${encodeURIComponent(city)}` : "/weather");
    // Les réglages ont pu changer pendant la demande.
    if (state.settings.outfit !== "auto" || state.settings.city !== city) return;
    host.avatar({ type: "outfit", outfit: outfitFor(now) });
    update({ weather: `${now.place} : ${Math.round(now.temperature)} °C` });
  } catch (e) {
    if (state.settings.outfit !== "auto" || state.settings.city !== city) return;
    host.avatar({ type: "outfit", outfit: "robe" });
    update({ weather: !city ? "" : e instanceof ApiError && e.status === 404 ? "Météo introuvable : vérifie le nom de la ville, et que ton serveur est à jour." : "La météo ne répond pas pour le moment." });
  }
}

// --- Missions ---------------------------------------------------------------

async function tick(): Promise<void> {
  if (state.phase === "offline") return begin();
  if (state.phase === "ready") await watch().catch(() => {});
}

const worthTelling = (s: MissionStatus) => s === "completed" || s === "failed" || s === "paused" || s.startsWith("awaiting");

export async function watch(): Promise<void> {
  const missions = await api.get<Mission[]>("/missions");
  const waiting = missions.some((m) => m.status.startsWith("awaiting"));
  const approvals = waiting ? await api.get<Approval[]>("/approvals") : [];
  const before = stored().missions;
  const now = Object.fromEntries(missions.map((m) => [m.id, m.status]));
  if (JSON.stringify(before) !== JSON.stringify(now)) store({ missions: now });
  update({ missions: missions.slice(0, 30), approvals });
  if (!before) return; // première connexion : rien de nouveau à annoncer
  const news = missions.filter((m) => before[m.id] !== m.status && worthTelling(m.status));
  if (!news.length) return;
  if (state.settings.notifications) for (const m of news.slice(0, 3)) host.notify(m.title, statusLabel[m.status]);
  host.news();
  if (state.live === null) announce(news);
  // Le rapport d'une mission lancée ici s'ajoute à la conversation.
  if (state.live === null) await reload().catch(() => {});
}

function announce(news: Mission[]): void {
  const m = news[0]!;
  const sad = m.status === "failed";
  host.avatar(sad ? { type: "mood", mood: "desolee", ms: 6000 } : { type: "wave" });
  if (!state.settings.voice) return;
  if (news.length > 1) return speak(`J'ai du nouveau sur ${news.length} missions. Viens voir !`);
  const atHome = m.privacy_mode === "local";
  const title = m.title.length > 70 ? "" : `, « ${m.title} »`;
  if (m.status === "completed") speak(`Ta mission${title} est terminée !`, { atHome });
  else if (sad) speak(`Mince, ta mission${title} a échoué.`, { atHome });
  else if (m.status === "paused") speak(`Ta mission${title} est en pause.`, { atHome });
  else speak(`J'ai besoin de ton accord pour continuer ta mission${title}.`, { atHome });
}

export async function decide(id: string, approve: boolean): Promise<void> {
  await api.post(`/approvals/${encodeURIComponent(id)}`, { approve });
  await watch();
}

// --- Fichiers ---------------------------------------------------------------

export async function download(file: Attachment, parent: BrowserWindow): Promise<void> {
  // Le nom vient du serveur : seul son dernier élément sert, et l'utilisateur choisit l'emplacement.
  const name = basename(file.name.replaceAll("\\", "/")).replace(/[<>:"|?*\u0000-\u001f]/g, "_") || "fichier";
  const { filePath } = await dialog.showSaveDialog(parent, { defaultPath: join(app.getPath("downloads"), name) });
  if (!filePath) return;
  const path =
    file.mission_id && file.path
      ? `/missions/${encodeURIComponent(file.mission_id)}/files/${file.path.split("/").map(encodeURIComponent).join("/")}`
      : `/documents/${encodeURIComponent(file.id)}/${file.kind === "image" ? "image" : "file"}`;
  await writeFile(filePath, (await api.bytes(path)).data);
}

export async function picture(id: string): Promise<string> {
  const { type, data } = await api.bytes(`/documents/${encodeURIComponent(id)}/image`);
  if (!/^image\/(png|jpeg|gif|webp)$/.test(type)) throw new ApiError(400, "image", "Image illisible.");
  return `data:${type};base64,${data.toString("base64")}`;
}
