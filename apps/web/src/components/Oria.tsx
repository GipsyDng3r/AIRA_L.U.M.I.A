import { useEffect, useRef, useState } from "react";
import heroine from "@/assets/aira/heroine.webp";
import boucheGrimace from "@/assets/aira/bouche-grimace.webp";
import boucheMi from "@/assets/aira/bouche-mi.webp";
import boucheOuverte from "@/assets/aira/bouche-ouverte.webp";
import bouchePense from "@/assets/aira/bouche-pense.webp";
import neons from "@/assets/aira/neons.webp";
import sourcilsHauts from "@/assets/aira/sourcils-hauts.webp";
import sourcilsTristes from "@/assets/aira/sourcils-tristes.webp";
import tete from "@/assets/aira/tete.webp";
import yeuxClos from "@/assets/aira/yeux-clos.webp";
import yeuxRieurs from "@/assets/aira/yeux-rieurs.webp";
import { cn } from "@/lib/utils";

/** Humeur d'Aira. Décorative : le texte voisin dit toujours la même chose. */
export type Mood = "calme" | "pense" | "joie" | "desolee";
/** Calques posés sur le visage d'origine : seuls les yeux, la bouche et les sourcils changent. */
const expressions: Record<Mood, string[]> = {
  calme: [],
  pense: [bouchePense, sourcilsHauts],
  joie: [yeuxRieurs, sourcilsHauts, boucheOuverte],
  desolee: [boucheGrimace, sourcilsTristes],
};

/** Yeux, bouche et sourcils. Elle cligne des yeux, et sa bouche bouge quand elle parle. */
function Expression({ mood, talking }: { mood: Mood; talking?: boolean }) {
  return (
    <>
      {Object.entries(expressions).flatMap(([m, layers]) =>
        layers.map((src) => <img key={m + src} src={src} alt="" className={cn("oria-layer transition-opacity duration-200", m !== mood && "opacity-0")} />),
      )}
      {mood !== "joie" && <img src={yeuxClos} alt="" className="oria-layer oria-blink" />}
      {talking && mood === "calme" && (
        <>
          <img src={boucheMi} alt="" className="oria-layer oria-talk-half" />
          <img src={boucheOuverte} alt="" className="oria-layer oria-talk-open" />
        </>
      )}
    </>
  );
}

/** Son visage entier dans un médaillon, à côté de ce qu'elle dit. */
export const Face = ({ mood = "calme", talking, className }: { mood?: Mood; talking?: boolean; className?: string }) => (
  <span aria-hidden className={cn("relative block size-14 shrink-0 self-start overflow-hidden rounded-full bg-[#14123a] ring-2 ring-primary/40", className)}>
    <img src={tete} alt="" width={560} height={560} className="size-full object-cover" />
    <Expression mood={mood} talking={talking} />
  </span>
);

const stars = [[25.9, 6.4], [82.8, 13.2], [18, 12], [31, 4.4], [93, 9], [5, 62], [68.2, 78], [95, 84]] as const;

/** Aira en pied, dans l'illustration complète : elle flotte, ses anneaux pulsent et les étoiles scintillent. */
export function Figure({ mood = "calme", talking, className }: { mood?: Mood; talking?: boolean; className?: string }) {
  return (
    <span aria-hidden className={cn("oria-figure relative block aspect-[2/3]", className)}>
      <img src={heroine} alt="" width={1024} height={1536} className="size-full" />
      {/* Cadrage de la tête dans l'illustration : voir HEAD dans infrastructure/illustrations/expressions.py. */}
      <span className="absolute top-[5.859%] left-[33.09%] block aspect-square w-[31.479%]"><Expression mood={mood} talking={talking} /></span>
      <img src={neons} alt="" className="oria-layer oria-neon" />
      {stars.map(([x, y], i) => <i key={x} className="oria-star" style={{ left: `${x}%`, top: `${y}%`, animationDelay: `${i * -0.7}s` }} />)}
    </span>
  );
}

/** Aira sur l'accueil : elle salue en arrivant, sourit de temps en temps et rit quand on la touche. */
export function useGreeting() {
  const [mood, setMood] = useState<Mood>("calme");
  const [talking, setTalking] = useState(true);
  const timer = useRef<number>(undefined);
  const laugh = (ms: number) => {
    window.clearTimeout(timer.current);
    setMood("joie");
    timer.current = window.setTimeout(() => setMood("calme"), ms);
  };
  useEffect(() => {
    const greeting = window.setTimeout(() => setTalking(false), 2200);
    const smile = window.setInterval(() => laugh(1800), 11000);
    return () => {
      window.clearTimeout(greeting);
      window.clearInterval(smile);
      window.clearTimeout(timer.current);
    };
  }, []);
  return { mood, talking, laugh: () => laugh(1600) };
}

/** Décor de l'accueil : Aira en pleine page, dont le ciel se prolonge jusqu'aux bords de la fenêtre. */
export const Scene = ({ mood, talking }: { mood: Mood; talking: boolean }) => (
  <div aria-hidden className="oria-scene pointer-events-none fixed inset-0 -z-10 overflow-hidden">
    <div className="oria-stage"><Figure mood={mood} talking={talking} className="w-full" /></div>
    <div className="oria-dusk absolute inset-0" />
  </div>
);

/** Le symbole d'Aira : un A, dont un anneau penché forme la barre. */
const Mark = () => (
  <>
    <path fill="var(--primary)" d="M38.6,38.6L42.4,37.0L44.7,35.9L46.7,34.8L36.1,10.2L35.7,9.5L35.2,8.8L34.5,8.2L33.7,7.8L32.9,7.6L32.0,7.5L31.1,7.6L30.3,7.8L29.5,8.2L28.8,8.8L28.3,9.5L27.9,10.2L13.2,44.1L15.6,44.1L17.8,43.9L20.1,43.6L23.5,43.1L32.0,23.4ZM46.9,57.8L47.3,58.6L47.9,59.2L48.6,59.8L49.3,60.2L50.2,60.4L51.1,60.5L51.9,60.4L52.8,60.1L53.6,59.7L54.2,59.1L54.8,58.4L55.2,57.7L55.4,56.8L55.5,55.9L55.4,55.1L55.1,54.2L50.2,42.7L46.0,44.8L42.0,46.5ZM8.9,54.2L8.6,55.1L8.5,55.9L8.6,56.8L8.8,57.7L9.2,58.4L9.8,59.1L10.4,59.7L11.2,60.1L12.1,60.4L12.9,60.5L13.8,60.4L14.7,60.2L15.4,59.8L16.1,59.2L16.7,58.6L17.1,57.8L19.5,52.4L16.1,52.7L13.7,52.8L11.4,52.7L9.6,52.5Z" />
    <path fill="var(--secondary)" d="M47.2,26.5L49.4,26.4L51.3,26.4L53.1,26.5L54.6,26.7L55.7,27.1L56.2,27.3L56.9,27.7L57.3,28.1L57.4,28.4L57.4,28.8L57.2,29.4L56.8,30.2L56.0,31.1L54.9,32.2L52.8,33.9L50.2,35.7L48.1,36.9L45.8,38.1L42.2,39.8L38.2,41.4L34.1,42.9L29.9,44.1L25.7,45.2L21.7,45.9L18.0,46.4L14.6,46.6L12.7,46.6L10.9,46.5L8.8,46.1L7.8,45.7L7.1,45.3L6.7,44.9L6.6,44.5L6.8,43.6L7.2,42.8L8.5,41.4L9.7,40.2L12.0,38.5L13.9,37.3L16.2,31.8L13.0,33.6L9.9,35.5L7.3,37.5L6.0,38.8L5.3,39.5L4.3,40.8L3.9,41.4L3.5,42.3L3.2,43.0L3.0,44.2L3.0,45.0L3.1,45.7L3.4,46.4L3.8,47.1L4.5,47.8L5.5,48.6L6.4,49.0L7.8,49.5L8.7,49.8L10.5,50.1L12.5,50.2L14.8,50.2L17.1,50.1L21.0,49.7L23.7,49.2L26.5,48.7L29.4,48.0L32.3,47.2L35.2,46.3L38.0,45.3L40.9,44.3L43.6,43.1L46.2,41.9L48.7,40.7L52.1,38.8L54.0,37.5L55.8,36.2L57.4,34.9L58.1,34.1L59.2,32.9L60.1,31.6L60.5,30.7L60.9,29.5L61.0,28.5L60.9,27.3L60.4,26.3L59.7,25.3L59.0,24.7L57.8,24.0L56.9,23.7L55.3,23.2L54.4,23.0L52.6,22.8L50.4,22.7L46.9,22.9L44.0,23.2L45.5,26.6Z" />
  </>
);

export const Logo = ({ className }: { className?: string }) => (
  <svg viewBox="0 0 64 64" className={cn("size-8", className)} aria-hidden><Mark /></svg>
);

/** Le symbole, puis le nom complet. */
export const Wordmark = ({ className }: { className?: string }) => (
  <svg viewBox="0 0 208 64" className={cn("h-9 w-auto", className)} role="img" aria-label="AIRA L.U.M.I.A">
    <Mark />
    <path fill="currentColor" d="M98.4 38Q97.6 35.6 96.4 31.9H83.8L81.9 38H72L83 7H97.5L108.5 38ZM94.1 25.2Q92.6 20.7 91.1 16.3L90.1 13.5Q88.7 17.4 86.1 25.2ZM133.9 15.5Q129.2 15.2 126.9 15.2V29.8Q129.2 29.8 133.9 29.5V38H111V29.5Q115.6 29.8 117.9 29.8V15.2Q115.6 15.2 111 15.5V7H133.9ZM160.5 27.3Q161 28 161.2 28.4L167.5 38H156.9Q155.1 34.5 151.4 28.1H145.6V38H136.4Q136.7 29.7 136.7 22.5Q136.7 15.3 136.4 7H145.6V7H153.7Q161.6 7 164.8 9.8Q167.9 12.6 167.9 17.3Q167.9 21 166.2 23.6Q164.6 26.2 160.5 27.3ZM145.6 15.2V20.1H150.9Q154.3 20.1 156 19.9Q157.7 19.6 158.4 19.1Q159 18.6 159 17.6Q159 16.7 158.4 16.2Q157.8 15.7 156 15.5Q154.3 15.2 150.9 15.2ZM196.8 38Q196 35.6 194.8 31.9H182.2L180.3 38H170.4L181.4 7H195.9L206.9 38ZM192.5 25.2Q191 20.7 189.5 16.3L188.5 13.5Q187.1 17.4 184.5 25.2Z" />
    <path fill="var(--secondary)" d="M76.4 55.4Q81.6 55.3 85 55.2Q84.7 56.1 84.7 57Q84.6 57.8 84.6 59H72Q72.1 55.5 72.1 52.5Q72.1 49.5 72 46H76.4ZM90.8 57.3Q90.8 56.5 91.3 55.9Q91.9 55.4 92.7 55.4Q93.5 55.4 94 55.9Q94.6 56.5 94.6 57.3Q94.6 58.1 94 58.6Q93.5 59.2 92.7 59.2Q91.9 59.2 91.3 58.6Q90.8 58.1 90.8 57.3ZM111 46H115.4V53.1Q115.4 55.7 113.6 57.5Q111.9 59.2 107.7 59.2Q103.5 59.2 101.9 57.5Q100.4 55.9 100.4 53.2V46H104.8V52.9Q104.8 53.7 105 54.2Q105.1 54.7 105.7 55.2Q106.3 55.6 107.8 55.6Q109.3 55.6 110 55.1Q110.7 54.7 110.9 54.2Q111 53.6 111 52.8ZM121.3 57.3Q121.3 56.5 121.8 55.9Q122.4 55.4 123.2 55.4Q123.9 55.4 124.5 55.9Q125.1 56.5 125.1 57.3Q125.1 58.1 124.5 58.6Q123.9 59.2 123.2 59.2Q122.4 59.2 121.8 58.6Q121.3 58.1 121.3 57.3ZM147.6 46 149 59H144.4L144.1 49.7L142.3 59H137.6L135.8 49.8L135.5 59H130.9L132.3 46H138.4L139.9 54.5L141.3 46ZM154.8 57.3Q154.8 56.5 155.4 55.9Q155.9 55.4 156.7 55.4Q157.5 55.4 158.1 55.9Q158.6 56.5 158.6 57.3Q158.6 58.1 158.1 58.6Q157.5 59.2 156.7 59.2Q155.9 59.2 155.4 58.6Q154.8 58.1 154.8 57.3ZM174.8 49.6Q172.7 49.5 171.7 49.4V55.6Q172.7 55.5 174.8 55.4V59H164.4V55.4Q166.5 55.5 167.6 55.6V49.4Q166.5 49.5 164.4 49.6V46H174.8ZM180.7 57.3Q180.7 56.5 181.2 55.9Q181.8 55.4 182.6 55.4Q183.3 55.4 183.9 55.9Q184.5 56.5 184.5 57.3Q184.5 58.1 183.9 58.6Q183.3 59.2 182.6 59.2Q181.8 59.2 181.2 58.6Q180.7 58.1 180.7 57.3ZM202.3 59Q202 58 201.4 56.4H195.7L194.8 59H190.3L195.3 46H201.9L206.9 59ZM200.4 53.6Q199.7 51.8 199 49.9L198.5 48.7Q197.9 50.4 196.7 53.6Z" />
  </svg>
);

/** « Aira » en katakana, tracé pour ne pas embarquer une police japonaise entière. */
export const Kana = ({ className }: { className?: string }) => (
  <svg viewBox="0 0 100 300" className={className} fill="currentColor" aria-hidden><path d="M87.7 15.4 99.3 33.5Q94.8 44.8 88.4 53.8Q82 62.7 73.3 70.4Q65.4 62.4 59.6 58.1Q57.5 63.6 54.4 67.8Q51.3 72.1 46.9 75.5Q41 80.1 31.8 83.3Q22.6 86.5 11.2 87.8Q9 79.8 6.9 74.2Q4.8 68.5 1.2 62.9Q12.6 63 20.2 61.5Q27.7 60 30.9 56.9Q33.7 54.2 35.5 49.9Q37.2 45.6 38.3 38.7H64.2Q63.6 42.8 63.2 44.9Q67.3 41.6 70.2 35.6H4.3V15.4ZM99.6 122.3Q92.8 131.3 86.2 137.2Q79.5 143 70.3 147.7V187.6H42.6V156.4Q28.7 158.9 7.1 160.4Q6.3 152.6 5.2 146.9Q4.2 141.2 1.6 135Q17.4 135.1 29.5 134Q41.6 132.9 49.4 130Q65.5 123.9 74.4 111.6ZM10.8 212.1H88.1V227.8H10.8ZM86.3 231.3 97.5 247.1Q91.2 259.9 81.7 268.1Q72.1 276.3 57.4 281.4Q42.6 286.4 20 289.6Q18 283.9 14.8 277.4Q11.5 270.9 7.6 265.7Q51.8 264.6 64.9 251.9Q28.5 251.9 7.1 252.9V231.3Z" /></svg>
);
