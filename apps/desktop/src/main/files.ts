/**
 * Fichiers du PC vus par Aira. Tout chemin commence par le nom d'un dossier autorisé, et son emplacement réel est vérifié à
 * chaque accès : un raccourci ou un « .. » ne permet pas d'en sortir. Les fichiers sensibles restent invisibles.
 */
import { createHash, randomBytes } from "node:crypto";
import type { Stats } from "node:fs";
import { lstat, mkdir, open, readdir, readFile, realpath, rename, stat } from "node:fs/promises";
import { basename, dirname, extname, isAbsolute, join, relative, sep } from "node:path";
import type { Folder } from "../shared/types";

/** Refus expliqué à Aira, et par elle à l'utilisateur. */
export class Refused extends Error {}

const MAX_FILE = 10 * 1024 * 1024;
const TEXT = /\.(txt|md|markdown|csv|tsv|json|xml|ya?ml|ini|log|html?|css|srt|rtf|tex|py|ts|tsx|jsx|sql|ics|vcf)$/i;
/** Ce qui s'exécute ou change Windows d'un double-clic : Aira ne l'écrit pas, et ne renomme rien ainsi. */
const RUNNABLE = /\.(exe|com|scr|pif|bat|cmd|ps1|psm1|vbs?|vbe|jse?|wsf|wsh|hta|msi|msix|appx|reg|lnk|url|scf|inf|cpl|dll|sys|jar|application|settingcontent-ms|library-ms|search-ms|chm|iso|img|vhdx?|xll|docm|xlsm|pptm|dotm|xltm)$/i;

const SENSITIVE = [
  // Clés, certificats et coffres de mots de passe.
  /\.(pem|key|pfx|p12|p8|ppk|jks|keystore|kdbx?|opvault|1pif|agilekeychain|asc|gpg|pgp|ovpn|rdp|wallet|dat\.bak)$/i,
  /^(id_(rsa|dsa|ecdsa|ed25519).*|authorized_keys|known_hosts|wallet\.dat|ntuser\..*|\.?netrc|_netrc|\.npmrc|\.pypirc|\.git-credentials|\.htpasswd|\.env(\..*)?|.*\.env)$/i,
  // Données des navigateurs et des messageries.
  /^(login data.*|web data.*|cookies.*|logins\.json|key[34]\.db|cert9\.db|signons\.sqlite|formhistory\.sqlite|local state|user data)$/i,
  /\.(ost|pst)$/i,
  // Noms qui annoncent des secrets.
  /mots?[ _.-]*de[ _.-]*passe|mdp(?![a-z])|passwords?|passwd|passphrase|credentials?|identifiants|secrets?(?![a-z])|codes?[ _.-]*(de[ _.-]*)?(secours|r[eé]cup[eé]ration|pin)|recovery[ _.-]*(codes?|keys?|phrase)|seed[ _.-]*phrase|cl[eé]s?[ _.-]*(api|priv[eé]e?s?)|api[ _.-]*keys?|private[ _.-]*keys?|bitwarden|keepass|1password|lastpass|dashlane/i,
  // Dossiers techniques.
  /^(\.ssh|\.gnupg|\.aws|\.azure|\.kube|\.docker|\.git|\.config|\.password-store|appdata|\.mozilla|\$recycle\.bin|system volume information)$/i,
];
const PRIVATE_KEY = /-----BEGIN [A-Z ]*PRIVATE KEY-----/;
const SKIPPED = /^(node_modules|\.venv|__pycache__)$/i;

const plain = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
export const isSensitive = (name: string) => SENSITIVE.some((r) => r.test(name) || r.test(plain(name)));

const inside = (root: string, path: string) => {
  const way = relative(root, path);
  return way === "" || (!isAbsolute(way) && way !== ".." && !way.startsWith(`..${sep}`));
};

/** Un dossier trop large, ou qui contient Windows et les réglages des applications, ne s'autorise pas. */
export async function checkFolder(path: string, forbidden: { home: string; closed: string[] }): Promise<string> {
  const real = await realpath(path);
  if (dirname(real) === real) throw new Refused("Un disque entier ne peut pas être autorisé. Choisis un dossier précis.");
  const home = await realpath(forbidden.home);
  if (inside(real, home)) throw new Refused("Ce dossier contient tout ton compte Windows. Choisis un dossier plus précis, comme Documents.");
  for (const closed of forbidden.closed) {
    const place = await realpath(closed).catch(() => null);
    if (place && (inside(place, real) || inside(real, place))) throw new Refused("Ce dossier appartient à Windows ou aux applications : il reste fermé.");
  }
  if (real.split(sep).some(isSensitive)) throw new Refused("Ce dossier semble contenir des mots de passe ou des clés : il reste fermé.");
  if (/^\\\\/.test(real)) throw new Refused("Un dossier du réseau ne peut pas être autorisé.");
  return real;
}

export interface Place {
  /** Emplacement réel sur le PC. */
  real: string;
  /** Chemin tel qu'Aira le connaît. */
  shown: string;
  root: string;
}

/** Retrouve l'emplacement réel d'un chemin d'Aira. `fresh` : le dernier élément peut ne pas exister encore. */
export async function locate(folders: readonly Folder[], path: string, fresh = false): Promise<Place> {
  const parts = path.replaceAll("\\", "/").split("/").filter((p) => p && p !== ".");
  const folder = folders.find((f) => f.name.toLowerCase() === parts[0]?.toLowerCase());
  if (!folder) throw new Refused(`Aucun dossier autorisé ne s'appelle « ${parts[0] ?? ""} ». Demande-le avec pc_access.`);
  const rest = parts.slice(1);
  // « nom:flux », noms réservés, points et espaces en fin de nom : Windows les lirait autrement qu'ils ne s'affichent.
  if (rest.some((p) => p === ".." || /[<>:"|?*\u0000-\u001f]/.test(p) || /[. ]$/.test(p) || /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(p)))
    throw new Refused("Ce chemin n'est pas valide.");
  const root = await realpath(folder.path).catch(() => {
    throw new Refused(`Le dossier « ${folder.name} » n'est pas accessible en ce moment.`);
  });
  const missing = () => new Refused(`« ${path} » n'existe pas.`);
  const wanted = join(root, ...rest);
  let real: string;
  try {
    real = await realpath(wanted);
  } catch {
    if (!fresh || !rest.length) throw missing();
    // Lien cassé : écrire dessus créerait un fichier à l'endroit qu'il désigne.
    if (await lstat(wanted).catch(() => null)) throw missing();
    let parent = dirname(wanted);
    const made = [basename(wanted)];
    for (;;) {
      const found = await realpath(parent).catch(() => null);
      if (found) {
        real = join(found, ...made);
        break;
      }
      made.unshift(basename(parent));
      parent = dirname(parent);
    }
  }
  if (!inside(root, real)) throw new Refused(`« ${path} » mène hors du dossier autorisé.`);
  const way = relative(root, real).split(sep).filter(Boolean);
  if ([...rest, ...way].some(isSensitive)) throw new Refused(`« ${path} » est protégé : Aira n'ouvre pas les mots de passe, les clés ni les données des navigateurs.`);
  return { real, root, shown: [folder.name, ...way].join("/") };
}

const USUAL: [RegExp, string][] = [
  [/^((mon |le )?dossier )?(utilisateur|personnel|perso|user|home|profil|compte)$/, "home"], [/^(bureau|desktop)$/, "desktop"], [/^(mes )?documents?$/, "documents"],
  [/^(mes )?(telechargements?|downloads?)$/, "downloads"], [/^(mes )?(images?|photos?|pictures?)$/, "pictures"], [/^(ma )?(musiques?|music)$/, "music"], [/^(mes )?videos?$/, "videos"],
];

/**
 * Ce que l'Explorateur doit montrer. Les dossiers habituels s'ouvrent sans être autorisés : l'utilisateur les voit, Aira n'en
 * apprend rien. Un fichier est montré dans son dossier, jamais lancé.
 */
export async function toShow(folders: readonly Folder[], path: string, usual: (name: string) => string): Promise<Place & { file: boolean }> {
  const wanted = plain(path).replace(/^[\s/\\]+|[\s/\\]+$/g, "");
  const known = USUAL.find(([r]) => r.test(wanted))?.[1];
  if (known && !folders.some((f) => plain(f.name) === wanted)) {
    const real = await realpath(usual(known)).catch(() => {
      throw new Refused("Ce dossier est introuvable sur ce PC.");
    });
    return { real, root: real, shown: path.trim(), file: false };
  }
  const place = await locate(folders, path);
  const file = !(await stat(place.real)).isDirectory();
  // « Nom.{identifiant} » : Windows y verrait un composant du système, pas un dossier.
  if (!file && place.real.split(sep).some((p) => p.includes(".{"))) throw new Refused("Ce dossier ne peut pas être ouvert ainsi.");
  return { ...place, file };
}

const size = (n: number) => (n < 1024 ? `${n} o` : n < 1024 ** 2 ? `${Math.round(n / 1024)} Ko` : `${(n / 1024 ** 2).toFixed(1).replace(".", ",")} Mo`);
const line = (shown: string, s: Stats) => (s.isDirectory() ? `${shown}/` : `${shown} (${size(s.size)}, ${s.mtime.toISOString().slice(0, 10)})`);

export async function list(folders: readonly Folder[], path: string): Promise<string> {
  const { real, shown } = await locate(folders, path);
  if (!(await stat(real)).isDirectory()) throw new Refused(`« ${shown} » est un fichier : lis-le avec pc_read.`);
  const entries = (await readdir(real, { withFileTypes: true })).filter((e) => !e.isSymbolicLink());
  const visible = entries.filter((e) => !isSensitive(e.name) && !/^(desktop\.ini|thumbs\.db|~\$.*)$/i.test(e.name));
  const lines = await Promise.all(visible.slice(0, 300).map(async (e) => line(`${shown}/${e.name}`, await stat(join(real, e.name))).toString()).map((p) => p.catch(() => "")));
  const hidden = entries.filter((e) => isSensitive(e.name)).length;
  return [
    ...lines.filter(Boolean),
    ...(visible.length > 300 ? [`… et ${visible.length - 300} autres`] : []),
    ...(hidden ? [`(${hidden} élément${hidden > 1 ? "s" : ""} sensible${hidden > 1 ? "s" : ""} masqué${hidden > 1 ? "s" : ""})`] : []),
    ...(entries.length ? [] : ["(dossier vide)"]),
  ].join("\n");
}

/** Cherche tous les mots dans le chemin, sinon dans le texte des petits fichiers. */
export async function search(folders: readonly Folder[], query: string, folder?: string, limit = 15_000): Promise<string> {
  const words = plain(query).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  if (!words.length) throw new Refused("La recherche est vide.");
  const starts = folder ? [await locate(folders, folder)] : (await Promise.all(folders.map((f) => locate(folders, f.name).catch(() => null)))).filter((p) => p !== null);
  if (!starts.length) throw new Refused("Aucun dossier n'est autorisé. Demande-en un avec pc_access.");
  const end = Date.now() + limit;
  const named: string[] = [];
  const written: string[] = [];
  let seen = 0;
  let complete = true;
  const queue = starts.map((p) => ({ real: p.real, shown: p.shown }));
  for (let at = queue.shift(); at; at = queue.shift()) {
    const entries = await readdir(at.real, { withFileTypes: true }).catch(() => []);
    for (const e of entries) {
      if (++seen > 40_000 || Date.now() > end || named.length >= 40) {
        complete = false;
        queue.length = 0;
        break;
      }
      if (e.isSymbolicLink() || isSensitive(e.name) || SKIPPED.test(e.name)) continue;
      const real = join(at.real, e.name);
      const shown = `${at.shown}/${e.name}`;
      if (e.isDirectory()) queue.push({ real, shown });
      const path = plain(shown);
      const info = await stat(real).catch(() => null);
      if (!info) continue;
      if (words.every((w) => path.includes(w)) && words.some((w) => plain(e.name).includes(w))) named.push(line(shown, info));
      else if (e.isFile() && TEXT.test(e.name) && info.size < 1024 ** 2 && written.length < 20) {
        const text = await readFile(real, "utf8").catch(() => "");
        const flat = plain(text);
        if (!words.every((w) => flat.includes(w)) || PRIVATE_KEY.test(text)) continue;
        const extract = text.split(/\r?\n/).find((l) => plain(l).includes(words[0]!))?.trim().slice(0, 160) ?? "";
        written.push(`${line(shown, info)} : ${extract}`);
      }
    }
  }
  const found = [...named, ...written];
  if (!found.length) return complete ? "Rien trouvé." : "Rien trouvé avant la limite de temps : précise le dossier.";
  return found.join("\n") + (complete ? "" : "\n(recherche arrêtée avant la fin : précise le dossier ou les mots)");
}

export async function read(folders: readonly Folder[], path: string): Promise<{ name: string; data: Buffer; shown: string }> {
  const { real, shown } = await locate(folders, path);
  // Le contrôle et la lecture portent sur le même fichier ouvert.
  const file = await open(real, "r");
  try {
    const info = await file.stat();
    if (info.isDirectory()) throw new Refused(`« ${shown} » est un dossier : liste-le avec pc_list.`);
    if (info.size > MAX_FILE) throw new Refused(`« ${shown} » dépasse 10 Mo.`);
    const data = await file.readFile();
    if (PRIVATE_KEY.test(data.toString("latin1"))) throw new Refused(`« ${shown} » contient une clé privée : il est protégé.`);
    return { name: basename(real), data, shown };
  } finally {
    await file.close();
  }
}

/** Changement préparé, à montrer avant de l'appliquer. */
export interface Change {
  kind: "write" | "move" | "delete";
  path: string;
  to?: string;
  /** Texte actuel et futur d'un fichier. */
  before?: string;
  after?: string;
  detail: string;
  apply: () => Promise<string>;
}
type Trash = (path: string) => Promise<void>;
const print = (data: Buffer) => createHash("sha256").update(data).digest("hex");
const changed = () => new Refused("Le fichier a changé pendant la demande : rien n'a été fait.");

export async function planWrite(folders: readonly Folder[], path: string, content: string, trash: Trash): Promise<Change> {
  const place = await locate(folders, path, true);
  const { real, shown } = place;
  if (real === place.root) throw new Refused("Donne aussi un nom de fichier.");
  if (!extname(real) || RUNNABLE.test(real)) throw new Refused("Aira n'écrit que des fichiers texte, avec leur extension, jamais un programme ou un script Windows.");
  if (/\.(docx?|xlsx?|pptx?|pdf|odt|ods|zip|7z|rar|png|jpe?g|gif|webp|mp[34]|mkv|avi)$/i.test(real))
    throw new Refused("Ce format n'est pas du texte. Crée le fichier avec file_create : l'utilisateur pourra l'enregistrer depuis la bulle.");
  const old = await readFile(real).catch((e: NodeJS.ErrnoException) => {
    if (e.code === "ENOENT") return null;
    throw new Refused(`« ${shown} » ne peut pas être modifié.`);
  });
  if (old && (old.length > MAX_FILE || old.includes(0))) throw new Refused(`« ${shown} » n'est pas un fichier texte.`);
  return {
    kind: "write", path: shown, after: content, ...(old && { before: old.toString("utf8") }),
    detail: old ? "L'ancienne version ira dans la corbeille." : "Le fichier sera créé.",
    apply: async () => {
      const again = await locate(folders, path, true);
      if (again.real !== real) throw changed();
      const now = await readFile(real).catch(() => null);
      if (old ? !now || print(now) !== print(old) : now) throw changed();
      await mkdir(dirname(real), { recursive: true });
      const temporary = join(dirname(real), `.oria-${randomBytes(6).toString("hex")}.tmp`);
      const file = await open(temporary, "wx");
      try {
        await file.writeFile(content, "utf8");
      } finally {
        await file.close();
      }
      if (old) await trash(real);
      await rename(temporary, real);
      return `Écrit : ${shown}`;
    },
  };
}

export async function planMove(folders: readonly Folder[], path: string, to: string): Promise<Change> {
  const from = await locate(folders, path);
  const target = await locate(folders, to, true);
  if (from.real === from.root) throw new Refused("Un dossier autorisé ne se déplace pas.");
  const info = await stat(from.real);
  if (info.isDirectory() && inside(from.real, target.real)) throw new Refused("Un dossier ne se déplace pas dans lui-même.");
  if (extname(from.real).toLowerCase() !== extname(target.real).toLowerCase() && RUNNABLE.test(target.real))
    throw new Refused("Aira ne transforme pas un fichier en programme.");
  const free = async () => {
    // « Photo.jpg » en « photo.jpg » : pour Windows, la place est déjà prise par le fichier lui-même.
    if (from.real.toLowerCase() === target.real.toLowerCase() && from.real !== target.real) return;
    if (await lstat(target.real).catch(() => null)) throw new Refused(`« ${target.shown} » existe déjà.`);
  };
  await free();
  return {
    kind: "move", path: from.shown, to: target.shown, detail: info.isDirectory() ? "Tout le contenu du dossier suivra." : "",
    apply: async () => {
      if ((await locate(folders, path)).real !== from.real || (await locate(folders, to, true)).real !== target.real) throw changed();
      await free();
      await mkdir(dirname(target.real), { recursive: true });
      await rename(from.real, target.real).catch((e: NodeJS.ErrnoException) => {
        throw new Refused(e.code === "EXDEV" ? "Aira ne déplace pas un fichier d'un disque à l'autre." : `Le déplacement a échoué : un programme utilise peut-être « ${from.shown} ».`);
      });
      return `Déplacé : ${from.shown} vers ${target.shown}`;
    },
  };
}

export async function planDelete(folders: readonly Folder[], path: string, trash: Trash): Promise<Change> {
  const { real, root, shown } = await locate(folders, path);
  if (real === root) throw new Refused("Un dossier autorisé ne se supprime pas.");
  const folder = (await stat(real)).isDirectory();
  const count = folder ? (await readdir(real)).length : 0;
  return {
    kind: "delete", path: shown, detail: folder ? `Ce dossier contient ${count} élément${count > 1 ? "s" : ""}. Il ira dans la corbeille.` : "Le fichier ira dans la corbeille.",
    apply: async () => {
      if ((await locate(folders, path)).real !== real) throw changed();
      await trash(real);
      return `Mis à la corbeille : ${shown}`;
    },
  };
}
