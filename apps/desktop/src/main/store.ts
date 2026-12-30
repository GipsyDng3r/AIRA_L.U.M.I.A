/** Réglages et session, dans le dossier de l'utilisateur Windows. */
import { app, safeStorage } from "electron";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { adopt } from "./adopt";
import { defaults, VOICES, type Folder, type JournalEntry, type MissionStatus, type Note, type Settings, type Side, type Trust } from "../shared/types";
import { learnable } from "../shared/wake";

interface Saved {
  server: string;
  /** Jeton de renouvellement, chiffré par Windows pour cet utilisateur. */
  session: string;
  conversation: string;
  /** Sessions des autres serveurs, chiffrées de même, pour y revenir sans mot de passe. */
  others: Record<string, { session: string; conversation: string }>;
  position: { x: number; y: number } | null;
  dock: Side | null;
  settings: Settings;
  /** 2 : Estelle a été proposée. Avant, tout le monde passe une fois à elle. */
  voices: number;
  folders: readonly Folder[];
  /** Applications autorisées pour toujours. */
  trusted: readonly Trust[];
  /** Ce qu'elle a ouvert ou changé sur le PC, du plus récent au plus ancien. */
  journal: readonly JournalEntry[];
  notes: readonly Note[];
  /** Dernier état annoncé de chaque mission, pour prévenir aussi de ce qui s'est fini PC éteint. */
  missions: Record<string, MissionStatus> | null;
}

// Ici, car les réglages sont lus dès le chargement des modules.
const folder = process.env.AIRA_DATA ?? join(app.getPath("appData"), "Aira");
adopt(process.env.AIRA_ANCIEN ?? (process.env.AIRA_DATA ? "" : join(app.getPath("appData"), "ORIA")), folder);
app.setPath("userData", folder);

const file = () => join(app.getPath("userData"), "aira.json");
let volatileToken: string | null = null;

function read(): Saved {
  const empty: Saved = { server: "", session: "", conversation: "", others: {}, position: null, dock: null, folders: [], trusted: [], journal: [], notes: [], settings: defaults, voices: 2, missions: null };
  try {
    const saved = JSON.parse(readFileSync(file(), "utf8")) as Partial<Saved>;
    const settings = clean({ ...defaults, ...saved.settings });
    if (saved.voices !== 2) settings.speaker = defaults.speaker;
    return { ...empty, ...saved, voices: 2, settings };
  } catch {
    return empty;
  }
}

/** Ne garde que des réglages connus et valides. */
export function clean(s: Settings): Settings {
  const bool = (k: keyof Settings) => (typeof s[k] === "boolean" ? s[k] : defaults[k]) as boolean;
  return {
    size: ["petite", "moyenne", "grande"].includes(s.size) ? s.size : defaults.size,
    shortcut: typeof s.shortcut === "string" && s.shortcut.length < 60 ? s.shortcut : defaults.shortcut,
    speaker: VOICES.some((v) => v.id === s.speaker) ? s.speaker : defaults.speaker,
    speed: Number.isFinite(s.speed) ? Math.min(1.4, Math.max(0.8, s.speed)) : defaults.speed,
    volume: Number.isFinite(s.volume) ? Math.min(2, Math.max(0.2, s.volume)) : defaults.volume,
    voice: bool("voice"),
    readAll: bool("readAll"),
    notifications: bool("notifications"),
    hello: bool("hello"),
    autostart: bool("autostart"),
    listen: bool("listen"),
    files: bool("files"),
    mic: s.mic && typeof s.mic.id === "string" && typeof s.mic.label === "string" ? { id: s.mic.id.slice(0, 200), label: s.mic.label.slice(0, 200) } : null,
    calls: Array.isArray(s.calls) ? s.calls.filter((c) => typeof c === "string" && learnable(c) === c).slice(-8) : [],
    // « grise » : la robe, avant la 0.11.
    outfit: (s.outfit as string) === "grise" ? "robe" : ["auto", "robe", "soleil", "pull", "pluie"].includes(s.outfit) ? s.outfit : defaults.outfit,
    city: typeof s.city === "string" ? s.city.trim().slice(0, 80) : defaults.city,
  };
}

let saved: Saved | null = null;
export const stored = (): Readonly<Saved> => (saved ??= read());

export function store(patch: Partial<Saved>): void {
  saved = { ...stored(), ...patch };
  mkdirSync(app.getPath("userData"), { recursive: true });
  // Écriture puis renommage : une coupure ne laisse pas un fichier à moitié écrit.
  writeFileSync(`${file()}.tmp`, JSON.stringify(saved, null, 2), { mode: 0o600 });
  renameSync(`${file()}.tmp`, file());
}

export function refreshToken(): string | null {
  if (volatileToken) return volatileToken;
  const { session } = stored();
  if (!session) return null;
  try {
    return safeStorage.decryptString(Buffer.from(session, "base64"));
  } catch {
    return null;
  }
}

/** Passe à un autre serveur, en gardant de quoi revenir au précédent. */
export function changeServer(server: string): void {
  const { server: before, session, conversation, others } = stored();
  const { [server]: back, ...rest } = others;
  volatileToken = null;
  store({
    server, session: back?.session ?? "", conversation: back?.conversation ?? "", missions: null,
    others: before && session ? { ...rest, [before]: { session, conversation } } : rest,
  });
}

export function setRefreshToken(token: string | null): void {
  const safe = safeStorage.isEncryptionAvailable();
  // Sans chiffrement disponible, la session dure le temps que l'application reste ouverte.
  volatileToken = token && !safe ? token : null;
  store({ session: token && safe ? safeStorage.encryptString(token).toString("base64") : "" });
}

/**
 * Chromium n'écrit la clé qui protège la session (« Local State ») que quelques secondes après le premier démarrage.
 * Tant qu'elle n'y est pas, il faut le laisser se fermer jusqu'au bout, sinon la session deviendrait illisible.
 */
export function keyWritten(): boolean {
  if (process.platform !== "win32") return true;
  try {
    return readFileSync(join(app.getPath("userData"), "Local State"), "utf8").includes('"encrypted_key"');
  } catch {
    return false;
  }
}
