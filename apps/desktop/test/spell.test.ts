import { expect, it } from "vitest";
import { spell } from "../src/shared/spell";
import { Reader } from "../src/shared/speech";

const all = (pairs: Record<string, string>) => {
  for (const [written, said] of Object.entries(pairs)) expect(spell(written)).toBe(said);
};

it("lit les vitesses en toutes lettres", () => {
  all({
    "Vent de 130 km/h.": "Vent de cent trente kilomètres par heure.",
    "1 km/h, 1,5 KM/H, 90km/h, 50 kmh": "un kilomètre par heure, un virgule cinq kilomètre par heure, quatre-vingt-dix kilomètres par heure, cinquante kilomètres par heure",
    "La vitesse en km/h": "La vitesse en kilomètres par heure",
    "vent jusqu'à 45,2\u202fkm/h": "vent jusqu'à quarante-cinq virgule deux kilomètres par heure",
    "10-20 km/h": "dix à vingt kilomètres par heure",
    "150 mm/s, 3 m/s, 3000 tr/min": "cent cinquante millimètres par seconde, trois mètres par seconde, trois mille tours par minute",
  });
});

it("lit les autres unités", () => {
  all({
    "Il fait -3 °C, 21,5°C demain": "Il fait moins trois degrés, vingt et un virgule cinq degrés demain",
    "humidité 80 %, 12 mm": "humidité quatre-vingts pour cent, douze millimètres",
    "12,50 € ou 1 200 €, 5 €/mois, 0,25 €/kWh": "douze euros cinquante ou mille deux cents euros, cinq euros par mois, zéro virgule vingt-cinq euro par kilowattheure",
    "8 Go, 2,4 GHz, 500 W, 3 kWh": "huit gigaoctets, deux virgule quatre gigahertz, cinq cents watts, trois kilowattheures",
    "80 × 45 × 127,5 mm": "quatre-vingts par quarante-cinq par cent vingt-sept virgule cinq millimètres",
    "180,85 cm³ et 20 m2": "cent quatre-vingts virgule quatre-vingt-cinq centimètres cubes et vingt mètres carrés",
    "6,5 L/100 km": "six virgule cinq litres aux cent kilomètres",
    "1 h, 21 min, 1 s": "une heure, vingt et une minutes, une seconde",
  });
});

it("lit les heures, les dates et les nombres", () => {
  all({
    "à 14h30, 8 h 05, 21:00 et 1h": "à quatorze heures trente, huit heures cinq, vingt et une heures et une heure",
    "2 h 30 min": "deux heures trente",
    "le 31/12/2026 et le 2027-01-01": "le trente et un décembre deux mille vingt-six et le premier janvier deux mille vingt-sept",
    "06 12 34 56 78": "zéro six, douze, trente-quatre, cinquante-six, soixante-dix-huit",
    "0, 16, 17, 70, 71, 77, 80, 81, 91, 99": "zéro, seize, dix-sept, soixante-dix, soixante et onze, soixante-dix-sept, quatre-vingts, quatre-vingt-un, quatre-vingt-onze, quatre-vingt-dix-neuf",
    "100, 200, 1000, 1998, 80000, 2300000": "cent, deux cents, mille, mille neuf cent quatre-vingt-dix-huit, quatre-vingt mille, deux millions trois cent mille",
    "le 1er, la 1re, le 2e, le 5ème, le 9e, le 21e, le 80e": "le premier, la première, le deuxième, le cinquième, le neuvième, le vingt et unième, le quatre-vingtième",
    "version 0.9.4, Aira 2.0": "version zéro point neuf point quatre, Aira deux point zéro",
    "un MP3, en 3D, note 8/10, n°7": "un MP trois, en trois D, note huit sur dix, numéro sept",
    "3 × 4 = 12 et 2 + 2 = 4": "trois fois quatre égale douze et deux plus deux égale quatre",
    "≈ 5, > 10": "environ cinq, plus de dix",
  });
});

it("lit les abréviations et laisse le reste tel quel", () => {
  all({
    "M. Martin, Mme Roy, env. 3, etc.": "Monsieur Martin, Madame Roy, environ trois, et cetera.",
    "rdv demain stp": "rendez-vous demain s'il te plaît",
    "Aujourd'hui, peut-être. Et/ou plus tard ? L'Ender ne marche pas.": "Aujourd'hui, peut-être. Et/ou plus tard ? L'Ender ne marche pas.",
  });
  expect(/\d/.test(spell("a1b2 12345678901234 1.2.3.4 007 5G 4K 1920x1080 24/7"))).toBe(false);
});

it("ne coupe pas la phrase après une abréviation", () => {
  const r = new Reader(true);
  expect(r.feed("Appelle M. ")).toEqual([]);
  expect(r.feed("Appelle M. Martin. ")).toEqual(["Appelle M. Martin."]);
});
