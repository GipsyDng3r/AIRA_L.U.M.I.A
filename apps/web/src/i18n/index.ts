/**
 * Traduction façon gettext : le texte français est la clé, donc toujours lisible dans le code.
 * Pour ajouter une langue : créer locales/<code>.ts et l'inscrire dans `catalogs`.
 */
type Catalog = Record<string, string>;

const catalogs: Record<string, Catalog> = { fr: {} };
export const locale = "fr";

export function t(text: string, vars?: Record<string, string | number>): string {
  const value = catalogs[locale]?.[text] ?? text;
  return vars ? value.replace(/\{(\w+)\}/g, (all, k: string) => String(vars[k] ?? all)) : value;
}

/** Accorde un nom avec son nombre : plural(1, "appel", "appels") donne « 1 appel ». */
export const plural = (n: number, one: string, other: string) =>
  `${number(n)} ${t(new Intl.PluralRules(locale).select(n) === "one" ? one : other)}`;

const usd = (digits: number) =>
  new Intl.NumberFormat(locale, { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: digits });

/** Durée courte : 850 donne « 0,9 s ». */
export const seconds = (ms: number) => t("{n} s", { n: new Intl.NumberFormat(locale, { maximumFractionDigits: ms < 10_000 ? 1 : 0 }).format(ms / 1000) });

export function money(value: number | null | undefined): string {
  if (value == null) return t("coût inconnu");
  if (value > 0 && value < 0.0001) return "< 0,0001 $US";
  return usd(value !== 0 && Math.abs(value) < 0.1 ? 4 : 2).format(value);
}
export const number = (n: number) => new Intl.NumberFormat(locale).format(n);
export const compact = (n: number) => new Intl.NumberFormat(locale, { notation: "compact", maximumFractionDigits: 1 }).format(n);

export function when(iso: string): string {
  const date = new Date(iso);
  const minutes = Math.round((date.getTime() - Date.now()) / 60000);
  const rtf = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
  if (minutes === 0) return t("à l'instant");
  if (Math.abs(minutes) < 60) return rtf.format(minutes, "minute");
  if (Math.abs(minutes) < 1440) return rtf.format(Math.round(minutes / 60), "hour");
  if (Math.abs(minutes) < 10080) return rtf.format(Math.round(minutes / 1440), "day");
  return date.toLocaleDateString(locale, { day: "numeric", month: "short", year: "numeric" });
}
export const time = (iso: string) => new Date(iso).toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" });
