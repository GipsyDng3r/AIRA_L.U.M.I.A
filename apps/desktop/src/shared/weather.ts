import type { Outfit } from "./types";

/** Le temps qu'il fait, tel que le serveur le donne. `code` est un code météo WMO. */
export interface Weather {
  place: string;
  code: number;
  temperature: number;
  is_day: boolean;
}

/** Neige, averses de neige comprises. */
const snow = (code: number) => (code >= 71 && code <= 77) || code === 85 || code === 86;

/** Bruine, pluie, averses et orages : imperméable. Ciel dégagé en journée : surf. Gris, neige ou nuit : pull. La robe est pour quand on ne sait pas. */
export const outfitFor = ({ code, is_day }: Weather): Outfit => (snow(code) ? "pull" : code >= 51 ? "pluie" : code <= 2 && is_day ? "soleil" : "pull");
