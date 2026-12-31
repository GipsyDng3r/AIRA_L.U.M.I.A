/**
 * Écrit en toutes lettres ce qu'une voix lit mal : nombres, heures, dates, unités, abréviations.
 * Estelle ne sait lire aucun chiffre ; les autres voix butent surtout sur les unités, comme « km/h ».
 */
const ONES = ["zéro", "un", "deux", "trois", "quatre", "cinq", "six", "sept", "huit", "neuf", "dix", "onze", "douze", "treize", "quatorze", "quinze", "seize"];
const TENS = ["", "", "vingt", "trente", "quarante", "cinquante", "soixante", "soixante", "quatre-vingt", "quatre-vingt"];
const MONTHS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];

/** `last` : rien ne suit dans le nombre, donc « quatre-vingts » et « deux cents » prennent un s. */
function below1000(n: number, last: boolean): string {
  if (n >= 100) {
    const [hundreds, rest] = [Math.floor(n / 100), n % 100];
    const head = hundreds > 1 ? `${ONES[hundreds]} cent${!rest && last ? "s" : ""}` : "cent";
    return rest ? `${head} ${below1000(rest, last)}` : head;
  }
  if (n < 17) return ONES[n]!;
  if (n < 20) return `dix-${ONES[n - 10]}`;
  const ten = Math.floor(n / 10);
  const unit = n - (ten === 7 || ten === 9 ? ten - 1 : ten) * 10;
  if (!unit) return TENS[ten]! + (n === 80 && last ? "s" : "");
  return TENS[ten]! + ((unit === 1 || unit === 11) && ten < 8 ? " et " : "-") + below1000(unit, false);
}

function integer(digits: string): string {
  // Les zéros de tête se disent, et au-delà du millier de milliards on épelle.
  const zeros = /^0+(?=\d)/.exec(digits)?.[0].length ?? 0;
  if (digits.length > 12) return [...digits].map((d) => ONES[Number(d)]).join(" ");
  let n = Number(digits);
  const out: string[] = Array<string>(zeros).fill("zéro");
  if (n || !zeros) {
    for (const [size, name] of [[1e9, "milliard"], [1e6, "million"]] as const) {
      const count = Math.floor(n / size);
      if (count) out.push(below1000(count, true), count > 1 ? `${name}s` : name);
      n %= size;
    }
    const thousands = Math.floor(n / 1000);
    if (thousands) out.push(...(thousands > 1 ? [below1000(thousands, false)] : []), "mille");
    n %= 1000;
    if (n || out.length === zeros) out.push(below1000(n, true));
  }
  return out.join(" ");
}

/** « 21,5 » : « vingt et un virgule cinq ». */
function number(text: string, feminine = false): string {
  const [whole, part] = text.split(/[.,]/) as [string, string?];
  const head = integer(whole);
  if (part) return `${head} ${text.includes(".") && /^0+$/.test(part) ? "point" : "virgule"} ${integer(part)}`;
  return feminine ? head.replace(/\bun$/, "une") : head;
}

function ordinal(digits: string): string {
  return integer(digits).replace(/(vingt|cent)s$/, "$1").replace(/cinq$/, "cinqu").replace(/neuf$/, "neuv").replace(/e$/, "") + "ième";
}

/** Symbole : singulier, pluriel. Un « une » en tête marque le féminin. */
const metric = (symbol: string, name: string, prefixes: string): [string, string, string][] =>
  prefixes.split(" ").map((p) => {
    const [short, long] = p.split(":") as [string, string?];
    return [short.replace("-", "") + symbol, (long ?? "") + name, `${(long ?? "") + name}s`];
  });
const UNITS = new Map<string, [string, string]>(
  (
    [
      ...metric("m", "mètre", "- k:kilo c:centi m:milli d:déci µ:micro μ:micro n:nano"),
      ...metric("g", "gramme", "- k:kilo m:milli µ:micro"),
      ...["L", "l"].flatMap((s) => metric(s, "litre", "- c:centi m:milli d:déci h:hecto")),
      ...metric("W", "watt", "- k:kilo M:méga G:giga"),
      ...metric("Wh", "wattheure", "- k:kilo M:méga"),
      ...metric("V", "volt", "- k:kilo m:milli"),
      ...metric("A", "ampère", "- m:milli"),
      ...metric("Ah", "ampère-heure", "- m:milli"),
      ...metric("Hz", "hertz", "- k:kilo M:méga G:giga").map(([s, one]) => [s, one, one] as [string, string, string]),
      ...metric("o", "octet", "k:kilo K:kilo M:méga G:giga T:téra"),
      ...metric("bit", "bit", "- k:kilo M:méga G:giga"),
      ...metric("b", "bit", "k:kilo M:méga G:giga"),
      ...metric("Pa", "pascal", "- k:kilo h:hecto M:méga"),
      ...metric("J", "joule", "- k:kilo"),
      ...["m", "cm", "mm", "km", "dm"].flatMap((s) => {
        const name = { m: "mètre", cm: "centimètre", mm: "millimètre", km: "kilomètre", dm: "décimètre" }[s]!;
        return [["²", "carré"], ["2", "carré"], ["³", "cube"], ["3", "cube"]].map(([p, w]) => [s + p, `${name} ${w}`, `${name}s ${w}s`] as [string, string, string]);
      }),
      ["h", "une heure", "heures"], ["min", "une minute", "minutes"], ["s", "une seconde", "secondes"], ["ms", "une milliseconde", "millisecondes"],
      ["t", "une tonne", "tonnes"], ["ha", "hectare", "hectares"], ["tr", "tour", "tours"], ["kcal", "une kilocalorie", "kilocalories"],
      ["°C", "degré", "degrés"], ["°F", "degré Fahrenheit", "degrés Fahrenheit"], ["°", "degré", "degrés"], ["dB", "décibel", "décibels"], ["N·m", "newton-mètre", "newtons-mètres"],
      ["€", "euro", "euros"], ["EUR", "euro", "euros"], ["$", "dollar", "dollars"], ["£", "une livre", "livres"], ["k€", "millier d'euros", "milliers d'euros"], ["M€", "million d'euros", "millions d'euros"],
      ["%", "pour cent", "pour cent"], ["‰", "pour mille", "pour mille"], ["px", "pixel", "pixels"], ["i/s", "une image par seconde", "images par seconde"], ["fps", "une image par seconde", "images par seconde"],
    ] as [string, string, string][]
  ).map(([symbol, one, many]) => [symbol, [one, many]]),
);
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const any = [...UNITS.keys()].sort((a, b) => b.length - a.length).map(escape).join("|");
const PER = "h|heure|min|minute|s|seconde|j|jour|semaine|mois|an|personne|pièce|kg|g|km|m|m²|m2|m³|m3|cm²|cm2|cm³|cm3|L|l|kWh";
const EDGE = "(?![\\p{L}\\p{N}])";
const NUMBER = "\\d+(?:[.,]\\d+)?";
const WITH_UNIT = new RegExp(`(?<![\\p{L}\\d.,])(${NUMBER})[  ]?(${any})(?:[  ]?/[  ]?(${PER}))?${EDGE}`, "gu");
/** Sans nombre devant, seulement les vitesses, débits et prix qui ne peuvent rien vouloir dire d'autre. */
const BARE = new RegExp(`(?<![\\p{L}\\p{N}/])(km|m|cm|mm|tr|[kMG]o|[kMG]bit|[kMG]b|mg|kg|g|L|€|kWh)/(${PER})${EDGE}`, "gu");
const strip = (name: string) => name.replace(/^une /, "");
const per = (symbol?: string) => (symbol ? ` par ${symbol === "j" ? "jour" : strip(UNITS.get(symbol)?.[0] ?? symbol)}` : "");

const time = (h: string, m = "") => `${number(String(Number(h)), true)} heure${Number(h) > 1 ? "s" : ""}${Number(m) ? ` ${number(String(Number(m)), true)}` : ""}`;
const date = (d: string, m: string, y: string, all: string) => {
  const month = MONTHS[Number(m) - 1];
  return month && Number(d) >= 1 && Number(d) <= 31 ? `${Number(d) === 1 ? "premier" : integer(String(Number(d)))} ${month} ${integer(y)}` : all;
};

export function spell(text: string): string {
  return (
    text
      .replace(/[\u00a0\u202f\u2009]/g, " ")
      // Abréviations
      .replace(/\bM\. (?=\p{Lu})/gu, "Monsieur ")
      .replace(/\bMme\b\.?/g, "Madame")
      .replace(/\bMlle\b\.?/g, "Mademoiselle")
      .replace(/\bDr\b\.? (?=\p{Lu})/gu, "Docteur ")
      .replace(/\benv\. /g, "environ ")
      .replace(/\b(?:p\. ?ex\.|par ex\.)/g, "par exemple")
      .replace(/\bc\.?-?à-?d\.?(?!\p{L})/gu, "c'est-à-dire")
      .replace(/\betc\b(?:…|\.{3})?/g, "et cetera")
      .replace(/\b(?:svp|SVP|stp|STP)\b/g, (s) => (/^s[tv]p$/i.test(s) && s[1]!.toLowerCase() === "t" ? "s'il te plaît" : "s'il vous plaît"))
      .replace(/\b(?:RDV|rdv)\b/g, "rendez-vous")
      .replace(/\bvs\b\.?/g, "contre")
      .replace(/(?:\b[Nn]°|#) ?(?=\d)/g, "numéro ")
      // Dates, téléphones et heures
      .replace(/\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/g, (all, d: string, m: string, y: string) => date(d, m, y, all))
      .replace(/\b(\d{4})-(\d{2})-(\d{2})\b/g, (all, y: string, m: string, d: string) => date(d, m, y, all))
      .replace(/(?<![\d.,])0\d(?:[ .]?\d\d){4}(?![\d.,]\d|\d)/g, (all) => all.replace(/\D/g, "").match(/\d\d/g)!.map(integer).join(", "))
      .replace(/(?<![\d.,:])([01]?\d|2[0-4]) ?[hH] ?([0-5]\d)(?: ?min)?(?![\p{L}\d])/gu, (_, h: string, m: string) => time(h, m))
      .replace(/(?<![\d.,:/])([01]?\d|2[0-3]):([0-5]\d)(?![\d:])/g, (_, h: string, m: string) => time(h, m))
      // Versions et adresses : 0.9.4
      .replace(/\d+(?:\.\d+){2,}/g, (v) => v.split(".").map(integer).join(" point "))
      // Milliers : 1 200
      .replace(/(?<![\d.,])\d{1,3}(?: \d{3})+(?!\d)/g, (n) => n.replaceAll(" ", ""))
      // Signes
      .replace(/(\d) ?[×x] ?(?=\d)([^=\n]{0,40}=)?/g, (_, n: string, rest = "") => `${n} ${rest ? "fois" : "par"} ${rest}`)
      .replace(/(\d) ?[–—] ?(?=\d)|(\d)-(?=\d)/g, (_, a: string, b: string) => `${a ?? b} à `)
      .replace(/(\d) [-−] (?=\d)/g, "$1 moins ")
      .replace(/(?<![\p{L}\d])[-−](?=\d)/gu, "moins ")
      .replace(/±|\+\/-/g, " plus ou moins ")
      .replace(/ ?\+ ?(?=\d)/g, " plus ")
      .replace(/ = /g, " égale ")
      .replace(/[≈~] ?(?=\d)/g, "environ ")
      .replace(/< ?(?=\d)/g, "moins de ")
      .replace(/> ?(?=\d)/g, "plus de ")
      .replace(/≤ ?(?=\d)/g, "au plus ")
      .replace(/≥ ?(?=\d)/g, "au moins ")
      .replace(/ ?(?:→|⇒|->) ?/g, ", ")
      .replace(/ & /g, " et ")
      // Unités
      .replace(/(?<!\p{L})(?:km ?\/ ?h|kmh)(?!\p{L})/giu, "km/h")
      .replace(/\b[Ll]\/100 ?km\b/g, "litres aux 100 kilomètres")
      .replace(/([$£€]) ?(\d+(?:[.,]\d+)?)(?! ?[$£€])/g, "$2 $1")
      .replace(/(?<![\d.,])(\d+),(\d\d) ?€(?!\/)/g, (_, e: string, c: string) => `${integer(e)} euro${Number(e) > 1 ? "s" : ""}${Number(c) ? ` ${integer(String(Number(c)))}` : ""}`)
      .replace(WITH_UNIT, (_, n: string, unit: string, by?: string) => {
        const [one, many] = UNITS.get(unit)!;
        return `${number(n, one.startsWith("une "))} ${Number(n.replace(",", ".")) < 2 ? strip(one) : many}${per(by)}`;
      })
      .replace(BARE, (_, unit: string, by: string) => UNITS.get(unit)![1] + per(by))
      .replace(new RegExp(`(?<=\\p{L})/(heure|minute|seconde|jour|semaine|mois|an|personne|pièce)${EDGE}`, "gu"), " par $1")
      // Rangs, puis tous les nombres qui restent, même collés à des lettres : MP3, 3D
      .replace(/\b1er\b/g, "premier")
      .replace(/\b1(?:re|ère)(?!\p{L})/gu, "première")
      .replace(/\b(\d+)(?:e|è?me|ᵉ)(?!\p{L})/gu, (_, n: string) => ordinal(n))
      .replace(/(\d) ?\/ ?(?=\d)/g, "$1 sur ")
      .replace(/(?<=\p{L})(?=\d)/gu, " ")
      .replace(/\d+(?:[.,]\d+)?/g, (n, at: number, all: string) => number(n) + (/\p{L}/u.test(all[at + n.length] ?? "") ? " " : ""))
      .replace(/ {2,}/g, " ")
      .trim()
  );
}
