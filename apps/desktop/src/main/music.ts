/** Musique du PC : Amazon Music cherche et joue, Windows met en pause ou passe au morceau suivant. */
import { Refused } from "./files";
import { cleanText, listApps, run } from "./windows";

export interface Playing {
  status: string;
  title: string;
  artist: string;
  /** Titre demandé, mais c'est un autre morceau de la même page qui joue. */
  other?: boolean;
  /** Lecture demandée, mais le morceau est resté le même. */
  unchanged?: boolean;
}
const STEPS: Record<string, string> = { resume: "play", pause: "pause", next: "next", previous: "previous", now: "now" };

/** Ce que Windows voit jouer, sans rien supposer de plus. */
export function tell(p: Playing, wanted = ""): string {
  const piece = p.title ? `« ${p.title} »${p.artist ? ` de ${p.artist}` : ""}` : "un morceau sans nom";
  if (p.status !== "Playing") return wanted ? `La lecture de « ${wanted} » n'a pas démarré : dis-le.` : p.title ? `En pause : ${piece}.` : "Aucune musique ne joue.";
  if (!wanted) return `En lecture : ${piece}.`;
  if (p.other) return `En lecture : ${piece}. C'est la page demandée, mais pas ce titre-là : dis-le.`;
  return p.unchanged ? `Le morceau n'a pas changé : ${piece} joue toujours. Dis que « ${wanted} » n'a peut-être pas été lancé.` : `En lecture, après la recherche « ${wanted} » : ${piece}. Si ce n'est pas ce qui était demandé, dis-le.`;
}

export async function playMusic(action: string, { artist, title, album }: { artist: string; title: string; album: string }, signal: AbortSignal): Promise<string> {
  const ask = (request: Record<string, unknown>) => run<Playing>(request, signal, "music.ps1");
  if (action !== "play") {
    if (!Object.hasOwn(STEPS, action)) throw new Refused("Commande de musique inconnue.");
    return tell(await ask({ do: "media", action: STEPS[action] }));
  }
  const wanted = cleanText(`${title || album} ${artist}`).replace(/\s+/g, " ").trim();
  // L'identifiant vient de Windows, jamais d'Aira.
  const found = (await listApps()).find((a) => /^AmazonMobileLLC\.AmazonMusic_/i.test(a.id));
  if (!found) throw new Refused("Amazon Music n'est pas installé sur ce PC. C'est le seul lecteur où Aira sait chercher.");
  return tell(await ask({ do: "search", id: found.id, query: wanted, artist: artist.trim(), title: title.trim(), album: title.trim() ? "" : album.trim() }), wanted);
}
