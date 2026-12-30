import { expect, it } from "vitest";
import { playMusic, tell } from "../src/main/music";

const song = { status: "Playing", title: "Blinding Lights", artist: "The Weeknd" };

it("n'annonce que ce que Windows voit jouer", () => {
  expect(tell(song)).toBe("En lecture : « Blinding Lights » de The Weeknd.");
  expect(tell({ ...song, status: "Paused" })).toContain("En pause");
  expect(tell({ status: "none", title: "", artist: "" })).toBe("Aucune musique ne joue.");
  expect(tell(song, "The Weeknd")).toContain("En lecture, après la recherche");
  expect(tell({ ...song, unchanged: true }, "Daft Punk")).toContain("n'a pas changé");
  expect(tell({ ...song, other: true }, "Starboy")).toContain("pas ce titre-là");
  expect(tell({ ...song, status: "Paused" }, "Daft Punk")).toContain("n'a pas démarré");
});

it("refuse une commande inconnue ou une recherche vide", async () => {
  const { signal } = new AbortController();
  for (const [action, query] of [["buy", ""], ["constructor", ""], ["play", "  "], ["play", "a\u0008b"]]) await expect(playMusic(action!, { artist: "", title: query!, album: "" }, signal)).rejects.toThrow();
});
