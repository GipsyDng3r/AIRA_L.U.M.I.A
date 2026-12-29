/**
 * « Aira » tout court. Le modèle d'écoute ne connaît pas ce prénom et l'écrit « RA », « Era » ou « Eira », presque toujours avec
 * une majuscule : c'est elle qui le distingue des mots ordinaires. « Ira », « Sara » ou « aura » ne comptent pas, et parler
 * d'elle (« je l'ai dit à Aira ») n'est pas l'appeler.
 */
const ALONE = new RegExp(
  "(?<![\\p{L}\\d'’-])(?<!(?<![\\p{L}])(?:à|de|avec|chez|que|pour|par|sans|sur|c['’]est|la|une|cette|notre|ma)\\s+)" +
    "(?:RA|R\\.\\s?A\\.?|(?:H[aeé]|[AEÉÈÊ])(?:[iïyae]|ye)?rr?ah?|(?:H[AEÉ]|[AEÉ])[IÏY]?RR?A|h?[ae][iïy]rr?ah?)(?![\\p{L}\\d'’-])",
  "u",
);
/** En tout début de phrase, ces graphies ne peuvent guère être autre chose. */
const FIRST = /^(?:r(?: a)?|ra|h?ira|a?y?era|reira|diayra)(?=[ ,.!?]|$)/;

/**
 * Reconnaît aussi « Dis Aira » et « Hé Aira » dans ce que le modèle d'écoute a transcrit. Il ne connaît pas ce prénom et l'écrit « Dit RA », « Disera »
 * ou « Dira ». Les graphies qui sont aussi des mots ne comptent qu'en début de phrase, et « il a dit… » n'est pas un appel.
 */
const NAME = "h?(?:a[aiy]?|e[iy]?|i)rr?a|ra|r(?=[ ,.]|$)";
const CALL = new RegExp(
  "(?<![a-z])(?:" +
    `(?<!\\b(?:a|ai|as|ont|avait|avais|il|elle|on|lui|me|te|qui) )(?:di(?:sent|tes|ts|s|t|x|z)[\\s,.'’-]*[sz]?|(?:he|hey|eh|ok|okay|salut|bonjour|coucou)[\\s,.!-]+)(?:${NAME})|` +
    `(?<=^\\s*|[.,;:!?…]\\s*)(?:d['’ ]?h?i(?:er?a?|[dv]e)?r?ra|dia(?=[ ,])|dire(?=,)|diserent|et (?:${NAME}))` +
    ")(?![a-z]|-t)",
);

/** Sans accents ni majuscules, mais de même longueur : les positions restent justes. */
const plain = (text: string) => Array.from(text, (c) => (c.length === 1 ? (c.normalize("NFD")[0] ?? c).toLowerCase().slice(0, 1) : c)).join("");

/** Mots trop courants pour servir d'appel, même si c'est ce que le modèle écrit quand on dit « Aira ». */
const COMMON = new Set("a ah ai alors as au aura avec bon ca ce ces c est d de des donc du elle en er est et eux il ils je l la le les leur lui ma mais me merci moi mon ne non nous on ou oui par pas pour qu que qui sa se si son sur ta te tu un une va vous voila y".split(" "));

/** Ce que le modèle a écrit quand la personne s'est entraînée à dire « Aira », ou null si ce ne serait pas un bon appel. */
export function learnable(text: string): string | null {
  const form = plain(text).replace(/[^a-z' ’-]+/g, " ").replace(/\s+/g, " ").trim();
  const words = form.split(" ");
  return form.length >= 2 && form.length <= 14 && words.length <= 2 && !words.every((w) => COMMON.has(w)) ? form : null;
}

/** Ce qui suit l'appel, ou null si elle n'est pas appelée. `learnt` : graphies apprises de cette voix, en début de phrase. */
export function afterCall(text: string, learnt: readonly string[] = []): string | null {
  const flat = plain(text);
  const own = learnt.find((form) => flat.startsWith(form) && !/^[a-z'’-]/.test(flat.slice(form.length)));
  const found = [CALL.exec(flat), ALONE.exec(text), FIRST.exec(flat)].filter((m) => m !== null);
  const calls = found.map((m) => ({ at: m.index, end: m.index + m[0].length })).concat(own ? [{ at: 0, end: own.length }] : []);
  // Le premier appel, et le plus long s'ils commencent ensemble.
  const [call] = calls.sort((x, y) => x.at - y.at || y.end - x.end);
  return call ? text.slice(call.end).replace(/^[\s,.;:!?…-]+/, "").trim() : null;
}

/** « Stop », « tais-toi » : on la fait taire, il n'y a rien à lui envoyer. */
export const isHush = (text: string) =>
  /^(?:stop|arrete(?: toi)?|tais toi|chut|silence|c est bon|laisse tomber|annule|non rien|rien|merci)$/.test(plain(text).replace(/[^a-z]+/g, " ").trim());

/** « Danse ! », « tu peux danser pour moi ? » : elle danse en plus de répondre. Une question sur la danse n'est pas une demande. */
export const wantsDance = (text: string) =>
  text.length < 60 && /^(allez |vas-y |aira,? )*(danse\b(?! (est|classique|de|du|des)\b)|(tu (peux|sais|veux bien) |peux-tu |sais-tu |fais-moi |fais |montre-moi )(une |ta )?danser?\b)/i.test(text.trim());
