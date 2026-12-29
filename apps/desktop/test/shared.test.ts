import { describe, expect, it } from "vitest";
import { createMotion, type Input, type Joint, type Pose } from "../src/avatar/motion";
import { mouthAt, mouthTrack } from "../src/avatar/mouth";
import { Reader, speakable } from "../src/shared/speech";
import { parseSse } from "../src/shared/sse";
import { afterCall, isHush, learnable, wantsDance } from "../src/shared/wake";
import { outfitFor } from "../src/shared/weather";

describe("speakable", () => {
  it("retire ce qui ne se lit pas", () => {
    expect(speakable("## Titre\n\nVoici **un** [lien](https://a.fr) 🎉 et `code`.\n```js\nx\n```\n| a | b |\n|---|---|\nFin.")).toBe("Titre\n\nVoici un lien et code.\n\n\nFin.");
  });
  it("garde les mots composés et les apostrophes", () => {
    expect(speakable("Aujourd'hui, peut-être 3 * 4 et nom_de_fichier")).toBe("Aujourd'hui, peut-être 3 4 et nom_de_fichier");
  });
});

describe("Reader", () => {
  const stream = (text: string, all = true) => {
    const r = new Reader(all);
    const out: string[] = [];
    for (let i = 1; i <= text.length; i++) out.push(...r.feed(text.slice(0, i)));
    return [...out, ...r.feed(text, true)];
  };
  it("parle dès qu'une phrase est finie, sans rien répéter ni perdre", () => {
    expect(stream("Salut ! Ça va ? Il fait 3.5 degrés. Bon")).toEqual(["Salut !", "Ça va ?", "Il fait 3.5 degrés.", "Bon"]);
  });
  it("ne lit ni le code ni les numéros de liste", () => {
    expect(stream("Voici :\n1. Un. \n2. Deux.\n```js\nlet a = 1. \nb\n```\nFini.")).toEqual(["Voici :", "Un.", "Deux.", "Fini."]);
  });
  it("s'arrête sur les longues réponses, sauf si on veut tout", () => {
    const long = "Une phrase assez longue pour compter dans le total. ".repeat(30);
    const short = stream(long, false);
    expect(short.at(-1)).toBe("Je t'ai mis la suite à l'écran.");
    expect(short.length).toBeLessThan(13);
    expect(stream(long)).toHaveLength(30);
  });
});

it("parseSse recolle les événements et les accents coupés", async () => {
  const bytes = new TextEncoder().encode('event: delta\ndata: {"text": "été"}\n\n: maintien\n\nevent: done\ndata: {}\n\n');
  async function* chunks() {
    for (const b of bytes) yield Uint8Array.of(b);
  }
  const events = [];
  for await (const e of parseSse(chunks())) events.push(e);
  expect(events).toEqual([{ event: "delta", data: { text: "été" } }, { event: "done", data: {} }]);
});

describe("la bouche", () => {
  const rate = 24000;
  /** Une seconde de son grave, clair ou soufflé, puis une de silence. */
  const voice = (sound: (t: number) => number) => mouthTrack(Float32Array.from({ length: rate * 2 }, (_, i) => (i < rate ? sound(i / rate) : 0)), rate);
  const tone = (hz: number) => (t: number) => Math.sin(t * hz * 2 * Math.PI) * 0.3;
  it("s'ouvre avec le son et se ferme dans le silence", () => {
    const track = voice(tone(500));
    expect(mouthAt(track, 0.5).open).toBeGreaterThan(0.8);
    expect(mouthAt(track, 1.6).open).toBeLessThan(0.02);
    expect(mouthAt(track, 9)).toEqual({ open: 0, wide: 0 });
  });
  it("s'arrondit sur un son sourd et s'étire sur un son clair", () => {
    expect(mouthAt(voice(tone(300)), 0.5).wide).toBeLessThan(-0.4);
    expect(mouthAt(voice(tone(2300)), 0.5).wide).toBeGreaterThan(0.4);
  });
  it("ne saute jamais d'une forme à l'autre", () => {
    const track = voice((t) => tone(400)(t) * (Math.floor(t * 8) % 2));
    for (let t = 0; t < 2; t += 1 / 60) expect(Math.abs(mouthAt(track, t + 1 / 60).open - mouthAt(track, t).open)).toBeLessThan(0.75);
  });
});

describe("les mouvements", () => {
  const calm: Input = { mood: "calme", mouth: null, look: { x: 0, y: 0 }, docked: false };
  const play = (seconds: number, input: Input, start?: (m: ReturnType<typeof createMotion>) => void) => {
    let seed = 7;
    const motion = createMotion(() => (seed = (seed * 16807) % 2147483647) / 2147483647);
    start?.(motion);
    const frames: Pose[] = [];
    for (let i = 0; i < seconds * 60; i++) frames.push(structuredClone(motion.update(1 / 60, input)));
    return frames;
  };
  const range = (frames: Pose[], joint: Joint) => Math.max(...frames.map((f) => f[joint])) - Math.min(...frames.map((f) => f[joint]));
  it("la danse engage les bras, les jambes, les hanches et la tête, sans à-coup", () => {
    const frames = play(10, calm, (m) => m.dance(9));
    for (const joint of ["shoulderL", "shoulderR", "elbowL", "elbowR"] as const) expect(range(frames, joint), joint).toBeGreaterThan(1);
    for (const joint of ["hipX", "footLY", "footRY"] as const) expect(range(frames, joint), joint).toBeGreaterThan(20);
    expect(range(frames, "head")).toBeGreaterThan(0.1);
    for (let i = 1; i < frames.length; i++) expect(Math.abs(frames[i]!.elbowR - frames[i - 1]!.elbowR)).toBeLessThan(0.5);
  });
  it("elle décroise les bras pour saluer, puis les recroise", () => {
    const frames = play(6, calm, (m) => m.wave());
    expect(frames[90]!.crossed).toBe(0);
    expect(frames.at(-1)!.crossed).toBe(1);
  });
  it("rangée au bord ou en mouvements réduits, elle garde les bras croisés", () => {
    for (const input of [{ ...calm, docked: true }, { ...calm, still: true }]) expect(Math.min(...play(20, input, (m) => m.dance()).map((f) => f.crossed))).toBe(1);
  });
});

it("reconnaît quand on lui demande de danser", () => {
  for (const text of ["Danse !", "danse pour moi", "Tu peux danser ?", "Aira, danse", "allez danse", "Fais-moi une danse"]) expect(wantsDance(text), text).toBe(true);
  for (const text of ["C'est quoi la danse classique ?", "Danse classique : quels sont les bienfaits ?", "Trouve un cours de danse", "bonjour"]) expect(wantsDance(text), text).toBe(false);
});

describe("afterCall", () => {
  it("reconnaît son nom, comme le modèle l'écrit", () => {
    for (const call of ["Dis Aira", "Dit RA", "Dira", "Disera", "Disèrent", "Dit Era", "Diérara", "Dit erra", "Bon, je finis ça, Dira", "Bon je finis ça dis aira", "Hé Aira", "Et RA", "Salut, Aira", "Aira", "RA", "Era", "Eira", "Ra", "Ira", "Haïra", "R", "R à", "Bon voilà, RA", "Bon, voilà, Ayera"])
      expect(afterCall(`${call}, quel temps fait-il à Nîmes ?`), call).toBe("quel temps fait-il à Nîmes ?");
    for (const call of ["Dis Aira.", "Dit R", "Dira"]) expect(afterCall(call), call).toBe("");
  });
  it("ne se déclenche pas sur une phrase voisine", () => {
    for (const text of ["Dis, on ira à la plage", "Il a dit : ira bien qui rira", "elle dira oui", "On dira ce qu'on veut", "Dira-t-on que c'est loin", "Dirait-on", "Dis à Irène de venir", "Je désire aller voir la mer", "Dit, ça ira comme ça", "elle aura peur", "Dix aérateurs", "Dire que c'est fini", "Le dialogue continue", "je l'ai dit à Aira", "c'est Aira qui parle", "Et ira-t-il au marché", "Ira-t-il au marché", "Sarah arrive avec la caméra et Samira", "L'opéra ouvre", "Elle aura fini", "Raphaël arrive", "Une aire de repos", "Il faut aérer", "C'est rare", "Hier, elle errait"])
      expect(afterCall(text), text).toBeNull();
  });
  it("retient comment l'écoute écrit son nom pour une voix", () => {
    expect(["est rare.", "Perra", "Leur", "Alors,", "Je voudrais une pizza"].map(learnable)).toEqual(["est rare", "perra", null, null, null]);
    expect(afterCall("Perra, ouvre Spotify", ["perra"])).toBe("ouvre Spotify");
    expect(afterCall("Est rare", ["est rare"])).toBe("");
    for (const text of ["Perrache est loin", "On a vu Perra hier"]) expect(afterCall(text, ["perra"]), text).toBeNull();
  });
  it("comprend quand on la fait taire", () => {
    expect(["Stop.", "Tais-toi !", "Arrête", "C’est bon"].every(isHush)).toBe(true);
    expect(isHush("arrête la mission")).toBe(false);
  });
});

describe("outfitFor", () => {
  it("suit le temps", () => {
    const at = (code: number, is_day = true) => outfitFor({ place: "", code, temperature: 10, is_day });
    expect([at(0), at(2), at(3), at(45), at(0, false)]).toEqual(["soleil", "soleil", "pull", "pull", "pull"]);
    expect([at(51), at(61), at(80), at(95)]).toEqual(["pluie", "pluie", "pluie", "pluie"]);
    expect([at(73), at(86)]).toEqual(["pull", "pull"]);
  });
});
