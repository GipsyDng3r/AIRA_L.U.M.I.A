import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { adopt } from "../src/main/adopt";

function folders() {
  const base = mkdtempSync(join(tmpdir(), "aira-reprise-"));
  const [old, folder] = [join(base, "ORIA"), join(base, "Aira")];
  mkdirSync(join(old, "ecoute"), { recursive: true });
  mkdirSync(join(old, "Code Cache"));
  for (const [name, text] of [["oria.json", '{"server":"https://a.fr"}'], ["Local State", "clé"], ["ecoute/tokens.txt", "a"], ["Code Cache/x", "x"], ["lockfile", ""]] as const) writeFileSync(join(old, name), text);
  return { old, folder };
}
const read = (...path: string[]) => readFileSync(join(...path), "utf8");

it("reprend les données de l'ancien nom, puis retire l'ancien dossier", () => {
  const { old, folder } = folders();
  adopt(old, folder);
  expect([read(folder, "aira.json"), read(folder, "Local State"), read(folder, "ecoute", "tokens.txt")]).toEqual(['{"server":"https://a.fr"}', "clé", "a"]);
  expect([existsSync(old), existsSync(join(folder, "Code Cache")), existsSync(join(folder, "lockfile")), existsSync(join(folder, "oria.json"))]).toEqual([false, false, false, false]);
});
it("reprend une copie interrompue, et n'écrase jamais des données déjà passées", () => {
  const { old, folder } = folders();
  mkdirSync(folder);
  writeFileSync(join(folder, "Local State"), "reste");
  adopt(old, folder);
  expect(read(folder, "Local State")).toBe("clé");
  const other = folders();
  mkdirSync(other.folder);
  writeFileSync(join(other.folder, "aira.json"), "{}");
  adopt(other.old, other.folder);
  expect(read(other.folder, "aira.json")).toBe("{}");
  expect(existsSync(other.old)).toBe(true);
});
