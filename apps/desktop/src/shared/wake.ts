/**
 * Reconnaît « Dis Aira » dans ce que le modèle d'écoute a transcrit. Il ne connaît pas ce prénom et l'écrit « Dit RA », « Disera »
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

/** Ce qui suit l'appel, ou null si elle n'est pas appelée. */
export function afterCall(text: string): string | null {
  const found = CALL.exec(plain(text));
  return found && text.slice(found.index + found[0].length).replace(/^[\s,.;:!?…-]+/, "").trim();
}

/** « Stop », « tais-toi » : on la fait taire, il n'y a rien à lui envoyer. */
export const isHush = (text: string) =>
  /^(?:stop|arrete(?: toi)?|tais toi|chut|silence|c est bon|laisse tomber|annule|non rien|rien|merci)$/.test(plain(text).replace(/[^a-z]+/g, " ").trim());
