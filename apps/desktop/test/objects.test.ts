import { expect, it } from "vitest";
import { applied, checkDesign, checkTuning, newestBlender, objectName, pickProfiles, userPiece } from "../src/main/objects";

const box = { shape: "box", size: [10, 20, 30] };
const design = (...parts: unknown[]) => checkDesign({ name: "Boîte", parts });

it("complète une forme et écarte ce qui n'est pas prévu", () => {
  const { parts, soften } = design({ ...box, script: "import os" });
  expect(soften).toBe(0);
  expect(parts[0]).toEqual({ shape: "box", op: "add", at: [0, 0, 0], rotate: [0, 0, 0], round: 0, repeat: { count: 1, step: [0, 0, 0], turn: 0 }, size: [10, 20, 30] });
  expect(design({ shape: "sphere", radius: 5 }).parts[0]!.size).toEqual([10, 10, 10]);
  expect(design({ shape: "cylinder", radius: 5, height: 9 }).parts[0]).toMatchObject({ radius_top: 5, sides: 96 });
});

it("explique ce qui ne va pas", () => {
  expect(() => design()).toThrow("entre 1 et 80");
  expect(() => design({ ...box, op: "cut" })).toThrow("première forme");
  expect(() => design(box, { shape: "box", size: [1, 2] })).toThrow("Forme 2 : size");
  expect(() => design({ ...box, at: [0, 0, Infinity] })).toThrow("at doit être un nombre");
  expect(() => design({ shape: "python" })).toThrow("shape vaut");
  expect(() => design({ shape: "torus", radius: 3, tube: 4 })).toThrow("tube");
  expect(() => design({ shape: "lathe", points: [[-1, 0], [2, 0], [2, 5]] })).toThrow("points");
  expect(() => design(...Array.from({ length: 3 }, () => ({ ...box, repeat: { count: 100 } })))).toThrow("250 au plus");
});

it("garde un nom de fichier sûr", () => {
  expect(objectName("../../Marteau : été")).toBe("Marteau été");
  expect(() => objectName("..")).toThrow();
  expect(() => objectName("NUL")).toThrow();
});

it("prend le Blender le plus récent", () => {
  expect(newestBlender(["Blender 4.5", "Blender 5.0", "Blender 5.1", "autre"])).toBe("Blender 5.1");
  expect(newestBlender(["Blender 3.6"])).toBeNull();
});

const all = {
  machine: ["Creality Ender-3 V2 - Zoé"],
  filament: ["Eryone TPU - Zoé", "PLA - Zoé", "SUNLU PETG - Zoé"],
  process: ["PETG 0.2mm - Zoé", "PLA 0.12mm - Zoé", "TPU 0.2mm - Zoé"],
};
it("retrouve les profils d'OrcaSlicer, et demande dans le doute", () => {
  expect(pickProfiles(all, { filament: "PETG", quality: "", printer: "" })).toEqual({ machine: all.machine[0], filament: "SUNLU PETG - Zoé", process: "PETG 0.2mm - Zoé" });
  expect(() => pickProfiles(all, { filament: "", quality: "", printer: "" })).toThrow("Eryone TPU - Zoé ; PLA - Zoé");
  expect(() => pickProfiles(all, { filament: "PLA", quality: "PETG 0.2mm", printer: "" })).toThrow("la qualité");
  expect(() => pickProfiles({ ...all, process: [...all.process, "PLA rapide"] }, { filament: "PLA", quality: "", printer: "" })).toThrow("PLA rapide");
});

it("traduit les réglages demandés, et rien d'autre", () => {
  expect(checkTuning({ infill: 80, pattern: "cubic", walls: 6, supports: false, brim: 5, post_process: "calc.exe" })).toEqual({
    sparse_infill_density: "80%", sparse_infill_pattern: "cubic", wall_loops: "6", enable_support: "0", brim_type: "outer_only", brim_width: "5",
  });
  expect(checkTuning({ name: "Jante" })).toEqual({});
  expect(() => checkTuning({ infill: 120 })).toThrow("infill");
  expect(() => checkTuning({ walls: "6 --post-process=x" })).toThrow("walls");
  expect(() => checkTuning({ pattern: "constructor" })).toThrow("pattern vaut");
});

it("annonce les réglages lus dans le G-code", () => {
  const gcode = "; sparse_infill_density = 80%\r\n; sparse_infill_pattern = cubic\r\n; wall_loops = 5\r\n";
  expect(applied(checkTuning({ infill: 80, pattern: "cubic", walls: 6 }), gcode)).toBe("remplissage 80 %, motif cubique, 5 contours");
});

it("accepte une pièce de l'utilisateur", () => {
  expect(userPiece("/tmp/Jante chariot.STL")).toEqual({ name: "Jante chariot", file: "/tmp/Jante chariot.STL" });
  expect(() => userPiece("/tmp/jante.SLDPRT")).toThrow("exporté en STL");
});
