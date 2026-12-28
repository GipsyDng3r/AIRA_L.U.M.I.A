import { expect, test } from "vitest";
import { isPage, prepare } from "./preview";

test("seules les pages et les dessins vectoriels ont un aperçu", () => {
  expect(["index.html", "a.HTM", "logo.svg"].every(isPage)).toBe(true);
  expect(["a.html.zip", "notes.md", "script.js"].some(isPage)).toBe(false);
});

test("la préparation précède les scripts et garde le mode de rendu", () => {
  const page = prepare("a.html", "<!DOCTYPE html>\n<html><head><script>jeu()</script></head></html>");
  expect(page.startsWith("<!DOCTYPE html>")).toBe(true);
  expect(page.indexOf("localStorage")).toBeLessThan(page.indexOf("jeu()"));
  // Aucune ligne ajoutée : les numéros de ligne des erreurs restent ceux du fichier.
  expect(page.split("\n")).toHaveLength(2);
  expect(prepare("a.html", "<p>x</p>").startsWith("<!doctype html>")).toBe(true);
  expect(prepare("a.svg", '<?xml version="1.0"?><svg></svg>')).toContain("</style><svg>");
});
