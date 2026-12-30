import { describe as group, expect, it } from "vitest";
import { delicate, describe, heavy, judge, mayControl, trustable, type Item, type View } from "../src/main/control";
import type { Pane } from "../src/main/windows";

const item = (type: string, name: string, more: Partial<Item> = {}): Item => ({ id: "1", type, name, value: "", state: "", x: 0, y: 0, w: 10, h: 10, password: false, enabled: true, ...more });
const pane = (title: string, process: string, more: Partial<Pane> = {}): Pane => ({ id: "1", pid: 1, title, class: "Window", process, open: true, minimised: false, ...more });
const click = (i: Item | null, items: Item[] = [], change = "") => judge("click", i, items, "", change);

it("navigue sans accord", () => {
  for (const i of [item("TabItem", "Impression"), item("TreeItem", "Audio"), item("ListItem", "Système"), item("ComboBox", "Micro"), item("Button", "Paramètres"), item("Button", "Avancé…"), item("MenuItem", "Fichier", { state: "collapsed" }), item("Button", "Annuler"), item("Edit", "Largeur")])
    expect(click(i), `${i.type} ${i.name}`).toBeNull();
  expect(judge("scroll", null, [], "", "")).toBeNull();
});

it("demande un accord pour tout ce qui change ou pourrait changer quelque chose", () => {
  for (const i of [item("CheckBox", "Mode sombre", { state: "off" }), item("RadioButton", "PETG"), item("Button", "Enregistrer"), item("Button", "Supprimer…"), item("Button", "Annuler la commande"), item("Button", ""), item("Button", "OK"), item("MenuItem", "Vider le cache"), item("Button", "Muet", { state: "on" }), item("ListItem", "Quitter"), item("Hyperlink", "Se déconnecter"), item("Text", "Couper"), null])
    expect(click(i), i?.name).toBeTruthy();
  const open = [item("ComboBox", "Micro", { state: "expanded" })];
  expect(click(item("ListItem", "Casque"), open)).toContain("Casque");
  expect(click(item("TabItem", "Audio"), [], "Active le micro")).toBeTruthy();
  expect(judge("fill", item("Edit", "Largeur"), [], "0,42", "")).toContain("Largeur");
  expect(judge("choose", item("ComboBox", "Micro"), [], "Casque", "")).toContain("Casque");
});

it("refuse mots de passe et paiements, même avec un accord", () => {
  for (const i of [item("Edit", "Code", { password: true }), item("Edit", "Mot de passe"), item("Button", "Afficher le mot de passe"), item("Edit", "API key"), item("Button", "Payer 12 €"), item("Button", "Acheter maintenant"), item("Edit", "CVV")])
    for (const g of ["click", "fill"] as const) expect(() => judge(g, i, [], "a", ""), i.name).toThrow();
  expect(() => judge("fill", item("Edit", "Champ"), [], "4970 1012 3456 7890", "")).toThrow("paiements");
  expect(click(item("Button", "Affichage"))).toBeNull(); // « pay » et « display » ne se confondent pas
  expect(click(item("TabItem", "Display"))).toBeNull();
});

it("redemande ce qui se rattrape mal, même dans une application autorisée", () => {
  const view = (items: Item[] = [], title = "Réglages") => ({ items, window: pane(title, "app") });
  const risky = (i: Item | null, change = "", items: Item[] = [], title?: string) => heavy("click", i, view(items, title), "", change);
  for (const i of [item("CheckBox", "Mode sombre", { state: "off" }), item("RadioButton", "PETG"), item("Button", "Enregistrer"), item("Button", "Appliquer"), item("Button", "OK"), item("Button", "Fermer")]) expect(risky(i), i.name).toBe(false);
  for (const i of [item("Button", "Supprimer…"), item("Button", "Envoyer"), item("MenuItem", "Vider le cache"), item("Button", "Désinstaller"), item("Button", "Imprimer")]) expect(risky(i), i.name).toBe(true);
  expect(risky(item("Button", "Oui"), "", [item("Text", "Supprimer ce projet ?")])).toBe(true);
  expect(risky(item("Button", ""), "", [], "Effacer les données")).toBe(true);
  expect(risky(item("Button", "Icône"), "Envoie le message")).toBe(true);
  expect(risky(null)).toBe(true);
  expect(risky(null, "Active le mode sombre")).toBe(false);
  expect(heavy("choose", item("ComboBox", "Action"), view(), "Supprimer", "")).toBe(true);
  expect(heavy("fill", item("Edit", "Largeur"), view(), "0,42", "")).toBe(false);
  expect(delicate("4970 1012 3456 7890")).toBe(true);
  expect(delicate("Bonjour, à demain")).toBe(false);
});

it("n'accorde durablement qu'une application précise", () => {
  expect(trustable(pane("Projet A", "orca-slicer"))).toEqual({ key: "orca-slicer", name: "orca-slicer" });
  // Ces programmes affichent plusieurs applications : le titre les distingue.
  expect(trustable(pane("Paramètres", "ApplicationFrameHost"))!.key).not.toBe(trustable(pane("Courrier", "ApplicationFrameHost"))!.key);
  for (const p of [pane("Ma banque", "chrome"), pane("x", "cmd"), pane("", "electron"), pane("x", "")]) expect(trustable(p), p.process).toBeNull();
});

it("ne prend pas la main sur un navigateur, un terminal, un coffre ou un programme en administrateur", () => {
  for (const p of [pane("Ma banque", "chrome"), pane("x", "msedge"), pane("x", "WindowsTerminal"), pane("Exécuter", "explorer"), pane("Coffre", "KeePassXC"), pane("Sécurité Windows", "ApplicationFrameHost"), pane("Outil", "outil", { open: false })])
    expect(() => mayControl(p), p.process).toThrow();
  for (const p of [pane("Discord", "Discord"), pane("Paramètres", "ApplicationFrameHost"), pane("Options", "orca-slicer", { class: "#32770" })]) expect(() => mayControl(p), p.process).not.toThrow();
});

group("texte donné au modèle", () => {
  const view = (items: Item[], more: Partial<View> = {}): View => ({ window: pane("Réglages", "app"), left: 0, top: 0, width: 800, height: 600, scale: 1, items, ...more });
  it("numérote les éléments utiles, avec leur valeur et leur état", () => {
    const text = describe(view([item("Pane", ""), item("ComboBox", "Micro", { value: "Casque", state: "collapsed" }), item("CheckBox", "Écho", { state: "on" }), item("Text", "Écho"), item("Button", "Tester", { enabled: false })]));
    expect(text).toContain("[1] liste déroulante « Micro » = Casque (replié)");
    expect(text).toContain("[2] case à cocher « Écho » (activé)");
    expect(text).toContain("[4] bouton « Tester » (grisé)");
    expect(text).not.toMatch(/\[0\]|\[3\]/);
  });
  it("ne donne jamais la valeur d'un secret et reste court", () => {
    expect(describe(view([item("Edit", "Clé API", { value: "sk-123" }), item("Edit", "Code", { password: true, value: "abc" })]))).not.toMatch(/sk-123|abc/);
    const long = describe(view(Array.from({ length: 1500 }, (_, i) => item("Text", `Ligne numéro ${i}`))));
    expect(long.length).toBeLessThan(15_000);
    expect(long).toContain("autres éléments");
  });
});
