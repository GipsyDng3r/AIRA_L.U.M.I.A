import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { checkFolder, isSensitive, list, planDelete, planMove, planWrite, read, search, toShow } from "../src/main/files";

let base: string;
let docs: string;
let bin: string;
let folders: { name: string; path: string }[];
const trash = async (path: string) => renameSync(path, join(bin, `${readdirSync(bin).length}`));

beforeEach(() => {
  base = realpathSync.native(mkdtempSync(join(tmpdir(), "aira-zoé-")));
  docs = join(base, "Documents");
  bin = join(base, "corbeille");
  mkdirSync(join(docs, "Factures"), { recursive: true });
  mkdirSync(join(docs, ".ssh"));
  mkdirSync(bin);
  writeFileSync(join(docs, "Factures", "Électricité mai.txt"), "Total : 84 euros\nà régler le 12");
  writeFileSync(join(docs, "notes.md"), "Penser au rendez-vous du garagiste");
  writeFileSync(join(docs, "Mots de passe.txt"), "banque 1234");
  writeFileSync(join(docs, ".ssh", "config"), "Host x");
  writeFileSync(join(docs, "sauvegarde.txt"), "-----BEGIN OPENSSH PRIVATE KEY-----\nabc");
  writeFileSync(join(base, "dehors.txt"), "secret");
  symlinkSync(base, join(docs, "raccourci"), "junction");
  folders = [{ name: "Documents", path: docs }];
});

describe("lecture", () => {
  it("lit et liste dans le dossier autorisé, sans montrer ce qui est sensible", async () => {
    expect((await read(folders, "Documents/Factures/Électricité mai.txt")).data.toString()).toContain("84 euros");
    const seen = await list(folders, "documents");
    expect(seen).toContain("Documents/Factures/");
    expect(seen).toContain("2 éléments sensibles masqués");
    expect(seen).not.toMatch(/passe\.txt|\.ssh|raccourci/);
  });
  it("cherche dans les noms et dans le texte", async () => {
    expect(await search(folders, "electricite MAI")).toContain("Électricité mai.txt");
    expect(await search(folders, "garagiste")).toContain("Documents/notes.md");
    expect(await search(folders, "banque")).toBe("Rien trouvé.");
    expect(await search(folders, "dehors")).toBe("Rien trouvé.");
    expect(await search(folders, "OPENSSH")).toBe("Rien trouvé.");
  });
  it("ne sort jamais du dossier autorisé", async () => {
    for (const path of ["Documents/../dehors.txt", "Documents/raccourci/dehors.txt", "Documents\\..\\dehors.txt", "/etc/passwd", "C:/Windows/win.ini", "Images/a.png", "", "Documents/notes.md:flux", "Documents/notes.md."])
      await expect(read(folders, path), path).rejects.toThrow();
  });
  it("garde les fichiers sensibles fermés, même demandés par leur nom", async () => {
    for (const path of ["Documents/Mots de passe.txt", "Documents/.ssh/config", "Documents/sauvegarde.txt"]) await expect(read(folders, path), path).rejects.toThrow("protégé");
    for (const name of [".env", "id_rsa", "Login Data", "logins.json", "coffre.kdbx", "mdp perso.docx", "Clés API.txt", "Codes de récupération.pdf", "MOT_DE_PASSE.txt", "key4.db"]) expect(isSensitive(name), name).toBe(true);
    for (const name of ["Facture.pdf", "secrétariat.docx", "Passeport.pdf", "keynote notes.txt", "Clémentine.jpg", "monkey.txt"]) expect(isSensitive(name), name).toBe(false);
  });
});

describe("Explorateur", () => {
  const usual = (name: string) => (name === "home" ? base : join(base, "absent"));
  it("ouvre les dossiers habituels sans autorisation, et rien d'autre", async () => {
    for (const path of ["dossier utilisateur", "Utilisateur", "mon dossier utilisateur"]) expect(await toShow([], path, usual), path).toMatchObject({ real: base, shown: path, file: false });
    await expect(toShow([], "Téléchargements", usual)).rejects.toThrow("introuvable");
    for (const path of ["Utilisateur/AppData", "C:/Windows", base, "calc.exe", ""]) await expect(toShow([], path, usual), path).rejects.toThrow("autorisé");
  });
  it("montre un fichier autorisé sans le lancer, et garde le reste fermé", async () => {
    expect(await toShow(folders, "Documents", usual)).toMatchObject({ real: docs, file: false });
    expect(await toShow(folders, "Documents/notes.md", usual)).toMatchObject({ real: join(docs, "notes.md"), file: true });
    for (const path of ["Documents/raccourci", "Documents/.ssh", "Documents/Mots de passe.txt"]) await expect(toShow(folders, path, usual), path).rejects.toThrow();
  });
});

describe("changements", () => {
  it("n'écrit qu'une fois le changement appliqué, et garde l'ancienne version", async () => {
    const change = await planWrite(folders, "Documents/notes.md", "Nouveau", trash);
    expect(change).toMatchObject({ before: "Penser au rendez-vous du garagiste", after: "Nouveau" });
    expect(readFileSync(join(docs, "notes.md"), "utf8")).toContain("garagiste");
    await change.apply();
    expect(readFileSync(join(docs, "notes.md"), "utf8")).toBe("Nouveau");
    expect(readFileSync(join(bin, "0"), "utf8")).toContain("garagiste");
    await (await planWrite(folders, "Documents/2026/Été/liste.txt", "pain", trash)).apply();
    expect(readFileSync(join(docs, "2026", "Été", "liste.txt"), "utf8")).toBe("pain");
  });
  it("renonce si le fichier a changé pendant la demande", async () => {
    const change = await planWrite(folders, "Documents/notes.md", "Nouveau", trash);
    writeFileSync(join(docs, "notes.md"), "Modifié ailleurs");
    await expect(change.apply()).rejects.toThrow("a changé");
    const created = await planWrite(folders, "Documents/neuf.txt", "x", trash);
    writeFileSync(join(docs, "neuf.txt"), "déjà là");
    await expect(created.apply()).rejects.toThrow("a changé");
    expect(readFileSync(join(docs, "neuf.txt"), "utf8")).toBe("déjà là");
  });
  it("n'écrit ni programme, ni ailleurs, ni sous un nom protégé", async () => {
    for (const path of ["Documents/a.bat", "Documents/a.ps1", "Documents/a.lnk", "Documents/sans-extension", "Documents/raccourci/a.txt", "Documents/../a.txt", "Documents/a.pdf", "Documents/.env", "Documents"])
      await expect(planWrite(folders, path, "x", trash), path).rejects.toThrow();
  });
  it("déplace sans rien écraser", async () => {
    await (await planMove(folders, "Documents/notes.md", "Documents/Factures/notes.md")).apply();
    expect(readdirSync(join(docs, "Factures"))).toContain("notes.md");
    await expect(planMove(folders, "Documents/Factures/notes.md", "Documents/Factures/Électricité mai.txt")).rejects.toThrow("existe déjà");
    await expect(planMove(folders, "Documents/Factures", "Documents/Factures/a")).rejects.toThrow("lui-même");
    await expect(planMove(folders, "Documents/Factures/notes.md", "Documents/raccourci/notes.md")).rejects.toThrow("hors du dossier");
    await expect(planMove(folders, "Documents/Factures/notes.md", "Documents/notes.cmd")).rejects.toThrow("programme");
  });
  it("supprime par la corbeille, jamais le dossier autorisé", async () => {
    await (await planDelete(folders, "Documents/Factures", trash)).apply();
    expect(readdirSync(bin)).toHaveLength(1);
    await expect(planDelete(folders, "Documents", trash)).rejects.toThrow();
  });
});

it("refuse d'autoriser un dossier trop large ou sensible", async () => {
  const forbidden = { home: homedir(), closed: [bin] };
  // Pas dans le dossier temporaire : sous Windows, il est dans AppData, qui reste fermé.
  const own = realpathSync(mkdtempSync(join(homedir(), "essai-")));
  try {
    await expect(checkFolder(own, forbidden)).resolves.toBe(own);
  } finally {
    rmSync(own, { recursive: true });
  }
  for (const path of [homedir(), join(base, "..", "..", "..", "..", "..", ".."), bin, base, join(docs, ".ssh")]) await expect(checkFolder(path, forbidden), path).rejects.toThrow();
});
