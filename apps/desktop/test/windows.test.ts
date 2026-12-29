import { describe, expect, it } from "vitest";
import { cleanText, matching, pickApp, pickWindow, webPage, type Pane } from "../src/main/windows";

const apps = ["Bloc-notes", "Excel", "Paint", "Paint 3D", "Spotify", "Désinstaller Spotify", "Spotify Web"].map((name) => ({ name, id: name === "Spotify Web" ? "https://spotify.com" : `id-${name}` }));
const pane = (title: string, process: string, more: Partial<Pane> = {}): Pane => ({ id: title, pid: 10, title, class: "Window", process, open: true, minimised: false, ...more });

describe("applications", () => {
  it("trouve une application installée par son nom", () => {
    for (const [wanted, name] of [["bloc notes", "Bloc-notes"], ["PAINT", "Paint"], ["spotify", "Spotify"], ["exc", "Excel"]]) expect(pickApp(apps, wanted!).name).toBe(name);
  });
  it("liste les logiciels, sans liens ni désinstalleurs", () => {
    expect(matching(apps, "").map((a) => a.name)).toEqual(["Bloc-notes", "Excel", "Paint", "Paint 3D", "Spotify"]);
    expect(matching(apps, "paint")).toHaveLength(2);
  });
  it("n'invente rien et ne prend ni commande ni chemin", () => {
    for (const wanted of ["cmd /c calc", "C:\\Windows\\System32\\cmd.exe", "Excel /e", "", "..", "https://spotify.com", "Désinstaller Spotify"]) expect(() => pickApp(apps, wanted), wanted).toThrow();
    expect(() => pickApp([...apps, { name: "Bloc de dessin", id: "x" }], "bloc")).toThrow("Bloc-notes, Bloc de dessin");
  });
});

describe("fenêtre visée", () => {
  it("prend la dernière fenêtre utilisée, ou celle qui porte le nom", () => {
    const all = [pane("Aira", "Aira", { pid: 1 }), pane("Cachée", "x", { minimised: true }), pane("Lettre - Word", "WINWORD"), pane("Sans titre – Bloc-notes", "Notepad")];
    expect(pickWindow(all, [1])!.title).toBe("Lettre - Word");
    expect(pickWindow(all, [1], "bloc-notes")!.process).toBe("Notepad");
    expect(pickWindow(all, [1], "notepad")!.process).toBe("Notepad");
    expect(pickWindow(all, [1], "Excel")).toBeNull();
    expect(pickWindow(all, [1], "Aira")).toBeNull();
  });
  it("garde fermés terminaux, boîtes de dialogue, coffres et programmes en administrateur", () => {
    for (const p of [pane("Invite", "cmd"), pane("PowerShell", "WindowsTerminal"), pane("x", "autre", { class: "ConsoleWindowClass" }), pane("Exécuter", "explorer", { class: "#32770" }), pane("Coffre", "KeePassXC"), pane("Outil", "outil", { open: false })])
      expect(() => pickWindow([p, pane("Word", "WINWORD")], []), p.title).toThrow();
  });
});

it("ne saisit que ce qui se voit", () => {
  expect(cleanText("Bonjour,\r\nça va 👩‍🚀 ?")).toBe("Bonjour,\nça va 👩‍🚀 ?");
  for (const text of ["  ", "a\u0008b", "a\u001bb", "a\u202eb", "a\u200bb"]) expect(() => cleanText(text)).toThrow();
});

it("n'ouvre que de vraies pages Web", () => {
  expect(webPage("https://exemple.fr/a?b=1")).toBe("https://exemple.fr/a?b=1");
  for (const url of ["file:///C:/a.html", "C:\\a.exe", "ms-settings:display", "javascript:alert(1)", "https://nom:code@exemple.fr", "exemple.fr"]) expect(() => webPage(url), url).toThrow();
});
