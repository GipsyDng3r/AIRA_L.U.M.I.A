import type { Outfit } from "./types";

/** Le temps qu'il fait, tel que le serveur le donne. `code` est un code météo WMO. */
export interface Weather {
  place: string;
  code: number;
  temperature: number;
  is_day: boolean;
}

/** Bruine, pluie, neige, averses et orages : tenue de pluie. Ciel dégagé en journée : tenue de plage. */
export const outfitFor = ({ code, is_day }: Weather): Outfit => (code >= 51 ? "pluie" : code <= 2 && is_day ? "soleil" : "grise");
