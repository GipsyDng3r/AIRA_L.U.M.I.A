/** Ce que les fenêtres voient de l'application. Les jetons de session n'en font jamais partie. */
export type Mood = "calme" | "pense" | "joie" | "desolee";
/** Sa tenue suit le temps qu'il fait. */
export type Outfit = "robe" | "soleil" | "pull" | "pluie";
export type Phase = "loading" | "server" | "offline" | "signed-out" | "ready";
export type MissionStatus =
  | "queued" | "running" | "awaiting_plan" | "awaiting_approval" | "paused" | "completed" | "failed" | "cancelled";

export interface Settings {
  size: "petite" | "moyenne" | "grande";
  shortcut: string;
  voice: boolean;
  /** Numéro de la voix dans le modèle : voir VOICES. */
  speaker: number;
  speed: number;
  readAll: boolean;
  notifications: boolean;
  /** Rangée au bord de l'écran, elle en sort de temps en temps pour faire coucou. */
  hello: boolean;
  autostart: boolean;
  /** Micro ouvert : elle répond à « Dis Aira ». */
  listen: boolean;
  /** Tenue imposée, ou « auto » pour suivre la météo de `city`. */
  outfit: "auto" | Outfit;
  city: string;
  /** Aira peut demander des fichiers de ce PC. Coupé, tout est refusé. */
  files: boolean;
}
export const defaults: Settings = {
  size: "moyenne", shortcut: "Control+Shift+Space", voice: true, speaker: 1, speed: 1.05, readAll: false,
  notifications: true, hello: true, autostart: false, listen: false, outfit: "auto", city: "", files: true,
};
export const VOICES = [
  { id: 1, label: "Vive et enjouée" },
  { id: 3, label: "Assurée" },
  { id: 0, label: "Posée" },
  { id: 2, label: "Claire" },
  { id: 4, label: "Douce" },
];

export interface Attachment {
  id: string;
  name: string;
  kind: string;
  size?: number;
  mission_id?: string;
  path?: string;
}
export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  status: string;
  attachments: Attachment[];
}
export interface Mission {
  id: string;
  title: string;
  status: MissionStatus;
  report: string;
  error: string;
  created_at: string;
}
export interface Approval {
  id: string;
  mission_id: string;
  mission_title?: string;
  kind: "tool" | "plan";
  tool: string;
  risk: "low" | "medium" | "high";
  args: Record<string, unknown>;
}
export interface Failure {
  code: string;
  message: string;
}
/** Dossier que l'utilisateur a autorisé. Aira n'en connaît que le nom. */
export interface Folder {
  name: string;
  path: string;
}
export interface JournalEntry {
  at: string;
  action: string;
  path: string;
  ok: boolean;
}
export interface Note {
  id: string;
  app: string;
  text: string;
}
/** Action sur le PC qui attend un accord. */
export interface Demand {
  id: string;
  kind: "access" | "write" | "move" | "delete" | "type" | "change" | "share" | "learn" | "object" | "print";
  path: string;
  to?: string;
  before?: string;
  after?: string;
  /** Aperçu d'un objet 3D, en data:image/png. */
  picture?: string;
  detail: string;
}
export interface Ear {
  status: "off" | "download" | "start" | "on" | "error";
  /** Téléchargement, en pourcentage. */
  progress: number;
  message: string;
}
/** Bord de l'écran où elle est rangée. */
export type Side = "left" | "right";
export type View = "chat" | "missions" | "settings";

export interface State {
  phase: Phase;
  server: string;
  name: string;
  /** Le compte est réglé sur incognito par défaut, ce que le compagnon ne sait pas faire. */
  prefersIncognito: boolean;
  title: string;
  messages: ChatMessage[];
  /** Réponse en cours d'écriture, ou null. */
  live: string | null;
  /** Ce qu'elle cherche sur Internet en ce moment, ou null. */
  searching: string | null;
  /** Fichiers et images reçus pendant la réponse en cours. */
  made: Attachment[];
  failure: Failure | null;
  pending: Attachment[];
  uploading: number;
  missions: Mission[];
  approvals: Approval[];
  settings: Settings;
  shortcutFailed: boolean;
  voiceError: string;
  ear: Ear;
  folders: Folder[];
  journal: JournalEntry[];
  /** Ce qu'elle a appris des logiciels du PC. */
  notes: Note[];
  demand: Demand | null;
  /** Le serveur sait demander des fichiers. */
  deviceReady: boolean;
  /** Météo de la ville choisie, ou pourquoi elle manque. */
  weather: string;
  view: View;
  version: string;
}

/** Messages du processus principal vers l'avatar. */
export type AvatarEvent =
  | { type: "mood"; mood: Mood; ms?: number }
  | { type: "speech"; samples: Float32Array; rate: number }
  | { type: "hush" }
  /** `text` : petite phrase affichée, sans être dite. */
  | { type: "wave"; text?: string }
  | { type: "dance" }
  | { type: "spin"; on: boolean }
  | { type: "alert"; on: boolean }
  | { type: "dock"; side: Side | null; out: boolean }
  | { type: "outfit"; outfit: Outfit }
  | { type: "mic"; on: boolean }
  /** Ce qu'elle entend après « Dis Aira », ou null quand elle n'écoute plus de question. */
  | { type: "hearing"; text: string | null }
  | { type: "look"; x: number; y: number };

/** Appels possibles depuis une fenêtre. Chaque argument est revérifié par le processus principal. */
export interface Calls {
  state: () => State;
  connect: (address: string) => void;
  login: (email: string, password: string) => void;
  logout: () => void;
  retryConnection: () => void;
  send: (text: string) => void;
  retry: (confirmOverBudget: boolean) => void;
  stop: () => void;
  newConversation: () => void;
  attach: (name: string, data: ArrayBuffer) => void;
  detach: (id: string) => void;
  download: (file: Attachment) => void;
  picture: (id: string) => string;
  decide: (id: string, approve: boolean) => void;
  settle: (id: string, accepted: boolean) => void;
  addFolder: () => void;
  removeFolder: (name: string) => void;
  clearJournal: () => void;
  forget: (id: string) => void;
  settings: (patch: Partial<Settings>) => void;
  view: (view: View) => void;
  openSite: (path: string) => void;
  openLink: (url: string) => void;
  tryVoice: () => void;
  hideChat: () => void;
  micOpened: (ok: boolean) => void;
  hear: (samples: Float32Array, rate: number) => void;
  hit: (over: boolean) => void;
  dragStart: () => void;
  dragEnd: () => void;
  menu: () => void;
}
export interface Bridge {
  call: <K extends keyof Calls>(name: K, ...args: Parameters<Calls[K]>) => Promise<ReturnType<Calls[K]>>;
  onState: (fn: (state: State) => void) => void;
  onAvatar: (fn: (event: AvatarEvent) => void) => void;
}
