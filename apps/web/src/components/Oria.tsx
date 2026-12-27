import { useId } from "react";
import calme from "@/assets/oria/calme.webp";
import calmeVisage from "@/assets/oria/calme-visage.webp";
import desolee from "@/assets/oria/desolee.webp";
import desoleeVisage from "@/assets/oria/desolee-visage.webp";
import joie from "@/assets/oria/joie.webp";
import joieVisage from "@/assets/oria/joie-visage.webp";
import pense from "@/assets/oria/pense.webp";
import penseVisage from "@/assets/oria/pense-visage.webp";
import { cn } from "@/lib/utils";

/** Humeur d'ORIA. Décorative : le texte voisin dit toujours la même chose. */
export type Mood = "calme" | "pense" | "joie" | "desolee";
const busts: Record<Mood, string> = { calme, pense, joie, desolee };
const faces: Record<Mood, string> = { calme: calmeVisage, pense: penseVisage, joie: joieVisage, desolee: desoleeVisage };

/** Son visage dans une petite case, à côté de ce qu'elle dit. */
export const Face = ({ mood = "calme", className }: { mood?: Mood; className?: string }) => (
  <span className={cn("halo block size-12 shrink-0 overflow-hidden rounded-lg border-2 border-ink", className)}>
    <img src={faces[mood]} alt="" width={144} height={144} className="size-full object-cover object-top" />
  </span>
);

/** Son buste, posé sur le bord bas du conteneur. */
export const Bust = ({ mood = "calme", className }: { mood?: Mood; className?: string }) => (
  <img src={busts[mood]} alt="" width={480} height={471} loading="lazy" className={cn("block h-auto w-48", className)} />
);

/** Le O d'ORIA : une planète avec sa mèche rebelle, et l'orbite de sa broche. */
function Planet() {
  const id = useId();
  return (
    <>
      <mask id={id} maskUnits="userSpaceOnUse" x="0" y="0" width="64" height="64">
        <path d="M0 0H64V64H0Z" fill="#fff" />
        <path d="M11.5 45.5C3 53.5 4 58 15 54.5C28 50.3 47.5 37.5 55.5 28.5C61.5 21.7 59.5 18.5 51.5 21.5" fill="none" stroke="#000" strokeWidth="9" />
      </mask>
      <g mask={`url(#${id})`} fill="var(--primary)">
        <path d="M27.6 23C21.5 14.5 25 4 42.5 1C35 7 32.8 14.5 37.8 22.5Z" />
        <circle cx="32" cy="37" r="16.5" fill="none" stroke="var(--primary)" strokeWidth="9" />
      </g>
      <path d="M11.5 45.5C3 53.5 4 58 15 54.5C28 50.3 47.5 37.5 55.5 28.5C61.5 21.7 59.5 18.5 51.5 21.5" fill="none" stroke="var(--secondary)" strokeWidth="4" strokeLinecap="round" />
    </>
  );
}

export const Logo = ({ className }: { className?: string }) => (
  <svg viewBox="0 0 64 64" className={cn("size-8", className)} aria-hidden><Planet /></svg>
);

/** Le nom complet, dont le symbole forme la première lettre. */
export const Wordmark = ({ className }: { className?: string }) => (
  <svg viewBox="0 0 196 64" className={cn("h-9 w-auto", className)} role="img" aria-label="ORIA">
    <Planet />
    <path transform="translate(61 3.8) scale(.54 .62)" fill="currentColor" d="M65.5 63Q66.7 64.6 67.2 65.5L83.4 88H56.2Q51.8 79.8 42.3 64.8H27.6V88H4Q4.8 68.6 4.8 51.7Q4.8 34.8 4 15.4H27.6V15.5H48.1Q68.3 15.5 76.3 22Q84.3 28.5 84.3 39.6Q84.3 48.3 80.1 54.3Q75.8 60.3 65.5 63ZM27.6 34.7V46.1H41.1Q49.6 46.1 54 45.5Q58.3 45 60 43.8Q61.7 42.6 61.7 40.3Q61.7 38.1 60.1 36.9Q58.5 35.7 54.1 35.2Q49.7 34.7 41.1 34.7ZM150.4 35.3Q138.5 34.7 132.8 34.6V68.8Q138.6 68.7 150.4 68.1V88H92.3V68.1Q103.8 68.7 109.8 68.8V34.6Q103.8 34.7 92.3 35.3V15.4H150.4ZM221.5 88Q219.6 82.3 216.4 73.7H184.5L179.5 88H154.4L182.4 15.4H219.2L247.4 88ZM210.7 58.1Q206.9 47.6 202.9 37.1L200.5 30.6Q197 39.7 190.2 58.1Z" />
  </svg>
);

/** « Oria » en katakana, tracé pour ne pas embarquer une police japonaise entière. */
export const Kana = ({ className }: { className?: string }) => (
  <svg viewBox="0 0 100 300" className={className} fill="currentColor" aria-hidden><path d="M96 19.3V41.5H88.9V70.5Q88.9 78.1 85.8 81.7Q82.7 85.2 74.5 86.5Q66.3 87.8 49 87.8Q48 82.3 47 78.3Q46 74.3 44 70.4Q30.8 80 13.6 88Q11.4 80.2 8.9 74.8Q6.3 69.5 1.7 62.5Q16 59.7 25.2 54.7Q34.3 49.7 42.5 41.5H5.7V19.3H63.3V13.4H88.9V19.3ZM49 41.5 63.3 51.5V41.5ZM56.2 66.8Q59.3 66.8 60.8 66Q62.3 65.2 62.8 63.4Q63.3 61.6 63.3 58.1V52.5Q58 59.3 49.3 66.3Q54 66.8 56.2 66.8ZM10.8 165.2H15.5Q35.9 165.2 46.5 162.6Q57.2 160.1 61 155.1Q64.8 150 64.8 141.3Q64.8 137.7 63.5 130.5Q62.2 123.4 59.5 114.3H89.1Q90.9 123.8 91.7 129.3Q92.4 134.9 92.4 140.3Q92.4 157.6 84.4 167.8Q76.4 178 61.2 182.9Q46 187.9 22 189.8Q19.6 183 17.1 177.3Q14.5 171.6 10.8 165.2ZM8.4 114.6H36.1V158.9H8.4ZM87.7 215.4 99.3 233.5Q94.8 244.8 88.4 253.8Q82 262.7 73.3 270.4Q65.4 262.4 59.6 258.1Q57.5 263.6 54.4 267.9Q51.3 272.1 46.9 275.5Q41 280.1 31.8 283.3Q22.6 286.5 11.2 287.8Q9 279.8 6.9 274.1Q4.8 268.5 1.2 262.9Q12.6 263 20.2 261.5Q27.7 260 30.9 256.9Q33.7 254.2 35.5 249.9Q37.2 245.6 38.3 238.7H64.2Q63.6 242.8 63.2 244.9Q67.3 241.6 70.2 235.6H4.3V215.4Z" /></svg>
);
