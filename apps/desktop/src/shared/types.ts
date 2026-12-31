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
  /** Volume propre à sa voix : 1 est le niveau normal, 2 le plus fort. */
  volume: number;
  readAll: boolean;
  notifications: boolean;
  /** Rangée au bord de l'écran, elle en sort de temps en temps pour faire coucou. */
  hello: boolean;
  autostart: boolean;
  /** Micro ouvert : elle répond à son nom. */
  listen: boolean;
  /** Micro choisi, ou null pour celui de Windows. Le nom sert à le retrouver si son numéro change. */
  mic: Input | null;
  /** Façons dont l'écoute écrit « Aira » quand cette personne le dit. */
  calls: string[];
  /** Tenue imposée, ou « auto » pour suivre la météo de `city`. */
  outfit: "auto" | Outfit;
  city: string;
  /** Aira peut demander des fichiers de ce PC. Coupé, tout est refusé. */
  files: boolean;
}
export const defaults: Settings = {
  size: "moyenne", shortcut: "Control+Shift+Space", voice: true, speaker: 11, speed: 1.05, volume: 1, readAll: false,
  notifications: true, hello: true, autostart: false, listen: false, mic: null, calls: [], outfit: "auto", city: "", files: true,
};
/** Estelle a son propre moteur, plus rapide, qui n'a pas de réglage de vitesse. */
export const ESTELLE = 10;
/** Sabrina est produite en ligne, par le serveur d'Aira. Estelle la remplace quand ce n'est pas possible. */
export const SABRINA = 11;
export const VOICES = [
  { id: SABRINA, label: "Sabrina (en ligne)" },
  { id: ESTELLE, label: "Estelle (sur ce PC)" },
  { id: 1, label: "Vive et enjouée" },
  { id: 3, label: "Assurée" },
  { id: 0, label: "Posée" },
  { id: 2, label: "Claire" },
  { id: 4, label: "Douce" },
];

export interface Input {
  id: string;
  label: string;
}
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
  privacy_mode?: string;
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
  /** Service en ligne qui peut répondre à la place du modèle de ce PC, si l'utilisateur l'accepte. */
  online?: { id: string; name: string };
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
/** Application où Aira agit sans redemander. `always` : aussi après un redémarrage du compagnon. */
export interface Trust {
  key: string;
  name: string;
  always: boolean;
}
/** `again` : une autre image du même personnage. */
export type Scope = "once" | "session" | "always" | "again";
/** Action sur le PC qui attend un accord. */
export interface Demand {
  id: string;
  kind: "access" | "write" | "move" | "delete" | "type" | "change" | "share" | "learn" | "object" | "print" | "sketch";
  path: string;
  to?: string;
  before?: string;
  after?: string;
  /** Aperçu d'un objet 3D, en data:image/png. */
  picture?: string;
  detail: string;
  /** Propose aussi une autre image. */
  again?: boolean;
  /** Application pour laquelle l'accord peut durer. Absent, il ne vaut que pour cette fois. */
  app?: string;
}
export interface Ear {
  status: "off" | "download" | "start" | "on" | "error";
  /** Téléchargement, en pourcentage. */
  progress: number;
  message: string;
  /** Micro ouvert en ce moment. */
  using: string;
  /** Entraînement à son nom : nombre d'essais restants. */
  learning: number;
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
  /** Conversation quittée parce que le sujet a changé, où l'on peut revenir. */
  previous: { id: string; title: string } | null;
  /** Réponse en cours d'écriture, ou null. */
  live: string | null;
  /** Ce qu'elle cherche sur Internet en ce moment, ou null. */
  searching: string | null;
  /** Personnage 3D en cours de création : ce qu'elle fait, ou null. */
  making: string | null;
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
  /** Micros branchés. */
  inputs: Input[];
  folders: Folder[];
  trusted: Trust[];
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
  /** `more` : suite de la même phrase, à enchaîner sans pause. */
  | { type: "speech"; samples: Float32Array; rate: number; more?: boolean }
  | { type: "volume"; value: number }
  | { type: "hush" }
  /** `text` : petite phrase affichée, sans être dite. */
  | { type: "wave"; text?: string }
  | { type: "dance" }
  | { type: "spin"; on: boolean }
  | { type: "alert"; on: boolean }
  | { type: "dock"; side: Side | null; out: boolean }
  | { type: "outfit"; outfit: Outfit }
  | { type: "mic"; on: boolean }
  /** Ce qu'elle entend après « Aira », ou null quand elle n'écoute plus de question. */
  | { type: "hearing"; text: string | null }
  | { type: "look"; x: number; y: number };

/** Ce que le micro capte, montré dans les options. `level` va de 0 à 1. */
export type Sound = { level: number } | { text: string };

/** Appels possibles depuis une fenêtre. Chaque argument est revérifié par le processus principal. */
export interface Calls {
  state: () => State;
  connect: (address: string) => void;
  login: (email: string, password: string) => void;
  logout: () => void;
  retryConnection: () => void;
  send: (text: string) => void;
  retry: (confirmOverBudget: boolean, online?: string) => void;
  stop: () => void;
  stopMaking: () => void;
  newConversation: () => void;
  previousConversation: () => Promise<void>;
  attach: (name: string, data: ArrayBuffer) => void;
  detach: (id: string) => void;
  download: (file: Attachment) => void;
  picture: (id: string) => string;
  decide: (id: string, approve: boolean) => void;
  settle: (id: string, accepted: boolean, scope?: Scope) => void;
  distrust: (key: string) => void;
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
  /** Micro ouvert, avec son nom, ou null s'il n'y en a pas d'accessible. */
  micOpened: (label: string | null) => void;
  inputs: (list: Input[]) => void;
  learn: (on: boolean) => void;
  hear: (samples: Float32Array, rate: number) => void;
  hit: (over: boolean) => void;
  dragStart: () => void;
  dragEnd: () => void;
  menu: () => void;
}
export interface Bridge {
  call: <K extends keyof Calls>(name: K, ...args: Parameters<Calls[K]>) => Promise<ReturnType<Calls[K]>>;
  onState: (fn: (state: State) => void) => void;
  onSound: (fn: (sound: Sound) => void) => () => void;
  onAvatar: (fn: (event: AvatarEvent) => void) => void;
}
