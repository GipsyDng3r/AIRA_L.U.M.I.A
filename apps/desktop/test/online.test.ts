import { expect, it } from "vitest";
import { gather, samplesOf, type Line } from "../src/shared/online";

it("regroupe les phrases qui attendent, sans mêler ce qui doit rester sur le PC", () => {
  const waiting: Line[] = [
    { text: "Voici trois idées", conversation: "a" }, { text: "Un film.", conversation: "a" },
    { text: "Tu as un mail.", conversation: "a", atHome: true }, { text: "Il est court.", conversation: "a", atHome: true },
    { text: "Autre sujet.", conversation: "a" }, { text: "Encore.", conversation: "b" }, { text: "x".repeat(399), conversation: "b" },
  ];
  const said = [];
  while (waiting.length) said.push(gather(waiting).text);
  expect(said).toEqual(["Voici trois idées. Un film.", "Tu as un mail.", "Il est court.", "Autre sujet.", "Encore.", "x".repeat(399)]);
});

it("lit le son brut, même décalé en mémoire ou coupé au milieu d'un échantillon", () => {
  const data = new Uint8Array([9, 0, 0, 0, 0x40, 0, 0x80, 7]).subarray(1);
  expect([...samplesOf(data)]).toEqual([0, 0.5, -1]);
});
