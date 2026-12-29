/**
 * Jusqu'à la version 0.6, le compagnon rangeait tout dans « ORIA ». Son contenu passe dans « Aira », avec la clé de Windows
 * (« Local State ») sans laquelle la session serait illisible. L'ancien dossier n'est retiré qu'une fois la copie vérifiée.
 */
import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import { basename, join } from "node:path";

/** Refaits par Chromium au besoin, ou propres au programme en cours. */
const SKIPPED = /^(?:.*cache.*|lockfile|singleton.*|crashpad|oria\.json(?:\.tmp)?)$/i;

export function adopt(old: string, folder: string): void {
  // `aira.json` arrive en dernier : s'il est là, tout est déjà passé.
  if (!old || existsSync(join(folder, "aira.json")) || !existsSync(join(old, "oria.json"))) return;
  try {
    const saved = readFileSync(join(old, "oria.json"));
    mkdirSync(folder, { recursive: true });
    cpSync(old, folder, { recursive: true, force: true, filter: (from) => from === old || !SKIPPED.test(basename(from)) });
    for (const name of ["Local State", "Preferences"]) {
      if (existsSync(join(old, name)) && !readFileSync(join(old, name)).equals(readFileSync(join(folder, name)))) throw new Error(`copie incomplète : ${name}`);
    }
    cpSync(join(old, "oria.json"), join(folder, "aira.json.tmp"));
    if (!readFileSync(join(folder, "aira.json.tmp")).equals(saved)) throw new Error("copie incomplète : réglages");
    renameSync(join(folder, "aira.json.tmp"), join(folder, "aira.json"));
  } catch (e) {
    // L'ancien dossier est intact : le prochain démarrage recommence.
    console.error("Reprise des anciens réglages impossible :", e);
    return;
  }
  try {
    rmSync(old, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
  } catch {
    // Un fichier encore tenu par Windows : la copie est faite, il ne sert plus à rien.
  }
}
