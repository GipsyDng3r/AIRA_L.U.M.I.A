/**
 * Prise en main d'une application : Aira lit la fenêtre, puis clique, choisit ou remplit un élément à la fois.
 * C'est ce fichier qui décide de ce qui demande un accord, d'après l'élément visé, jamais le modèle seul.
 */
import { Refused } from "./files";
import { type Pane, plain, run } from "./windows";

export interface Item {
  id: string;
  type: string;
  name: string;
  value: string;
  state: "" | "on" | "off" | "mixed" | "selected" | "collapsed" | "expanded";
  x: number;
  y: number;
  w: number;
  h: number;
  password: boolean;
  enabled: boolean;
}
export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}
export interface View extends Box {
  window: Pane;
  items: Item[];
  scale: number;
  at?: Item | null;
  /** JPEG en base64. */
  picture?: string;
}
export const gestures = ["click", "fill", "choose", "scroll"] as const;
export type Gesture = (typeof gestures)[number];

// --- Ce qui est permis -------------------------------------------------------

/** Les navigateurs aussi : une page montre comptes, messages et paiements, et peut contenir des consignes piégées. */
const CLOSED = /^(cmd|powershell(_ise)?|pwsh|windowsterminal|wt|conhost|openconsole|bash|sh|zsh|wsl.*|mintty|git-bash|ubuntu.*|debian|kali|putty.*|kitty.*|plink|alacritty|wezterm.*|hyper|tabby|mobaxterm.*|termius|cmder|conemu.*|python.*|node|regedit|mmc|taskmgr|mstsc|msrdc|vmconnect|explorer|searchhost|searchapp|startmenuexperiencehost|shellexperiencehost|powertoys.*|lockapp|logonui|consent|credentialuibroker|sechealthui|keepass.*|1password.*|bitwarden.*|dashlane.*|lastpass.*|protonpass.*|enpass.*|nordpass.*)$/i;
const BROWSER = /^(chrome|msedge|firefox|brave|opera.*|vivaldi|chromium|iexplore|librewolf|waterfox|zen|arc|floorp|thorium|duckduckgo)$/i;
const VAULT = /\b(securite windows|windows security|gestionnaire d identification|credential manager)\b/;

export function mayControl(p: Pane): void {
  if (BROWSER.test(p.process)) throw new Refused("Aira ne prend pas la main dans un navigateur : tes comptes et tes paiements y sont ouverts. Elle peut chercher sur Internet et ouvrir une page.");
  if (CLOSED.test(p.process) || VAULT.test(plain(p.title))) throw new Refused("Aira ne prend pas la main ici : terminaux, Explorateur, outils système et coffres de mots de passe restent fermés.");
  if (!p.open) throw new Refused("Cette fenêtre tourne en administrateur : Windows empêche Aira d'y agir.");
}

const SECRET = /\b(mots? de passe|passwords?|passcode|passphrase|code (pin|secret|de securite)|secrets?|cle (api|privee|de recuperation)|(api|private|recovery) key|token|jeton)\b/;
const PAYMENT = /\b(paye[rz]?|paiements?|pay|payments?|achet\w*|achats?|buy|purchases?|commander|checkout|place order|abonne\w*|subscribe|(carte|numero de carte|card) (bancaire|number)|credit card|cvv|cvc|iban|virements?)\b/;
/** Même un élément de navigation : ces mots annoncent un effet. */
const EFFECT = /\b(supprim\w*|delete|remove|retirer|effac\w*|erase|clear|vider|format\w*|reinitial\w*|reset|restaurer|restore|desinstall\w*|uninstall|envoy\w*|send|publi\w*|post|partag\w*|share|deconnect\w*|disconnect|sign out|log out|enregistrer|save|appliqu\w*|apply|quitter|quit|exit|fermer|close|redemarr\w*|restart|eteindre|imprim\w*|print|appel\w*|call|rejoindre|join|accept\w*|autoris\w*|allow|install\w*|mettre a jour|update)\b/;
/** Boutons qui ne font que montrer autre chose. Le nom entier doit correspondre. */
const SHOWS = /^(parametres?|reglages?|settings|options?|preferences?|configuration|suivant|next|precedent|previous|retour|back|avancee?s?|advanced|menu|plus|more|plus d options|more options|details?|afficher plus|show more|voir plus|annuler|cancel|affichage|view|aide|help|a propos|about|general|developper|expand|reduire|collapse|outils|tools|edition|edit|fichier|file|accueil|home)$/;

/** Ce qui se rattrape mal. Demandé à chaque fois, même dans une application autorisée. */
const HEAVY = /\b(supprim\w*|delete|remove|retir\w*|effac\w*|erase|clear|vide[rz]?|corbeille|trash|format(e[rz]?|age)?|reinitial\w*|reset|restaur\w*|restore|desinstall\w*|uninstall|env(oy|oi)\w*|send|publi\w*|post|partag\w*|share|repond\w*|reply|deconnect\w*|disconnect|sign out|log out|redemarr\w*|restart|etei(nd|n[st])\w*|shut down|imprim\w*|print|appel\w*|call|rejoin\w*|join|accept\w*|autoris\w*|allow|install\w*|(mettre|mets|met) a jour|update)\b/;
/** Boutons qui ne disent pas ce qu'ils font : la question posée au-dessus compte autant que leur nom. */
const VAGUE = /^(|ok|oui|yes|continuer|continue|confirm\w*|valider|d accord|proceed|terminer|finish|done|suivant|next)$/;

/** Vrai si un accord durable ne suffit pas pour ce geste. */
export function heavy(gesture: Gesture, item: Item | null, view: Pick<View, "items" | "window">, text: string, change: string): boolean {
  const said = plain(change);
  if (HEAVY.test(said) || PAYMENT.test(said) || SECRET.test(said)) return true;
  if (gesture === "fill") return false;
  if (!item) return !said; // un endroit sans nom, et rien pour dire à quoi il sert
  const name = words(item);
  if (HEAVY.test(name) || (gesture === "choose" && HEAVY.test(plain(text)))) return true;
  if (!VAGUE.test(name)) return false;
  return [view.window.title, ...view.items.filter((i) => ["Text", "Document", "Pane", "Window"].includes(i.type)).map((i) => i.name)].some((t) => HEAVY.test(plain(t)) || PAYMENT.test(plain(t)));
}

/** Programmes qui en hébergent d'autres : leur nom seul désignerait plusieurs applications. */
const HOST = /^(applicationframehost|javaw?|electron|rundll32|dllhost|mshta|wwahost)$/i;

/** Ce qu'un accord durable désigne. Null là où elle demande à chaque fois : navigateurs, et fenêtres où elle ne prend pas la main. */
export function trustable(p: Pane): { key: string; name: string } | null {
  try {
    mayControl(p);
  } catch {
    return null;
  }
  if (!p.process || (HOST.test(p.process) && !plain(p.title))) return null;
  return HOST.test(p.process) ? { key: `${p.process.toLowerCase()}:${plain(p.title)}`.slice(0, 400), name: p.title.slice(0, 80) } : { key: p.process.toLowerCase(), name: p.process };
}

/** Un achat, une clé ou un numéro de carte dans un texte à saisir. */
export const delicate = (text: string) => PAYMENT.test(plain(text)) || SECRET.test(plain(text)) || /(?:\d[ -]?){13,19}/.test(text);

const words = (i: Item) => plain(i.name);

/** Null si le geste ne fait que naviguer. Sinon, ce qu'il faut montrer à l'utilisateur. Ce qui est interdit est refusé ici. */
export function judge(gesture: Gesture, item: Item | null, items: readonly Item[], text: string, change: string): string | null {
  if (item?.password || (item && SECRET.test(words(item)))) throw new Refused("Aira ne touche ni aux mots de passe ni aux clés : l'utilisateur doit le faire lui-même.");
  if ((item && PAYMENT.test(words(item))) || PAYMENT.test(plain(text)) || /(?:\d[ -]?){13,19}/.test(text)) throw new Refused("Aira ne touche pas aux achats ni aux paiements : l'utilisateur doit le faire lui-même.");
  if (gesture === "choose" && SECRET.test(plain(text))) throw new Refused("Aira ne touche ni aux mots de passe ni aux clés.");
  if (gesture === "scroll") return null;
  const what = item ? `${kind(item)} « ${item.name || "sans nom"} »` : "l'endroit montré au centre de l'image, que Windows ne sait pas nommer";
  if (gesture === "fill") return `Remplacer ${what} par le texte ci-dessous.`;
  if (gesture === "choose") return `Choisir « ${text} » dans ${what}.`;
  const ask = `Cliquer sur ${what}${item?.state === "on" ? ", activé en ce moment" : item?.state === "off" ? ", désactivé en ce moment" : ""}.`;
  if (!item || change || ["on", "off", "mixed"].includes(item.state)) return ask;
  const name = words(item);
  if (EFFECT.test(name)) return ask;
  if (["Tab", "TabItem", "TreeItem", "ComboBox", "MenuBar", "Edit", "Document", "Header", "HeaderItem"].includes(item.type)) return null;
  if (item.state === "collapsed" || item.state === "expanded") return null;
  // Le contenu d'une liste ouverte est un choix, celui d'une liste ordinaire une rubrique ou un élément à afficher.
  if (item.type === "ListItem") return items.some((i) => i.type === "ComboBox" && i.state === "expanded") ? ask : null;
  if (["Button", "MenuItem", "SplitButton", "Hyperlink", "Group"].includes(item.type) && (SHOWS.test(name) || /(…|\.\.\.)$/.test(item.name))) return null;
  return ask;
}

// --- Ce qu'elle voit ---------------------------------------------------------

const KINDS: Record<string, string> = {
  Button: "bouton", CheckBox: "case à cocher", RadioButton: "option", ComboBox: "liste déroulante", Edit: "champ", ListItem: "élément de liste", MenuItem: "menu", TabItem: "onglet",
  TreeItem: "élément d'arborescence", Slider: "curseur", Spinner: "compteur", Hyperlink: "lien", Text: "texte", Document: "texte", SplitButton: "bouton à menu", DataItem: "ligne", ProgressBar: "progression", Group: "groupe",
};
const kind = (i: Item) => KINDS[i.type] ?? "élément";
const STATES: Record<Item["state"], string> = { "": "", on: "activé", off: "désactivé", mixed: "partiel", selected: "sélectionné", collapsed: "replié", expanded: "déplié" };
const QUIET = ["Pane", "Window", "Custom", "TitleBar", "ScrollBar", "Thumb", "Separator", "List", "Tree", "Tab", "Table", "DataGrid", "ToolBar", "StatusBar", "Menu", "MenuBar", "Header", "Image", "ToolTip", "SemanticZoom"];

/** Texte donné au modèle. Le numéro d'un élément est sa place dans `items`. */
export function describe(v: View): string {
  const seen = new Set<string>();
  const lines: string[] = [];
  let length = 0;
  let more = 0;
  v.items.forEach((i, n) => {
    if (QUIET.includes(i.type) && !(i.type === "Custom" && i.name && i.state)) return;
    if (!i.name && !i.value && ["Text", "Group", "Button", "Document"].includes(i.type)) return;
    // Le texte d'un bouton est souvent répété juste en dessous de lui.
    if (i.type === "Text" && seen.has(i.name)) return;
    seen.add(i.name);
    const hidden = i.password || SECRET.test(words(i));
    const facts = [STATES[i.state], i.password && "mot de passe, interdit", !i.enabled && "grisé"].filter(Boolean).join(", ");
    const line = `[${n}] ${kind(i)}${i.name ? ` « ${i.name} »` : ""}${i.value && i.value !== i.name ? ` = ${hidden ? "(masqué)" : i.value}` : ""}${facts ? ` (${facts})` : ""}`;
    if (length > 14_000) return void more++;
    length += line.length + 1;
    lines.push(line);
  });
  const size = v.picture ? `Image jointe : ${Math.round(v.width * v.scale)} × ${Math.round(v.height * v.scale)} pixels. ` : "";
  const poor = lines.length < 6 ? "Cette application décrit mal son contenu : demande l'image avec pc_look et picture, puis vise avec x et y. " : "";
  return [`Fenêtre « ${v.window.title} ». ${size}${poor}`.trim(), ...lines, ...(more ? [`… et ${more} autres éléments : fais défiler ou ouvre une rubrique.`] : [])].join("\n");
}

// --- Gestes ------------------------------------------------------------------

/** Laisse le numéro et le titre de Windows faire foi : Aira ne donne qu'un numéro d'élément ou un point de l'image. */
export const lookAt = (p: Pane, picture: boolean, signal: AbortSignal, point?: { x: number; y: number }) =>
  run<View>({ do: "look", id: p.id, pid: p.pid, picture, ...(point && { point }) }, signal);

export const act = (p: Pane, gesture: Gesture, aim: { target: Item } | { x: number; y: number; expect: string }, more: { text?: string; notches?: number; picture: boolean }, signal: AbortSignal) =>
  run<View>({ do: "act", id: p.id, pid: p.pid, gesture, ...aim, ...("target" in aim && { target: { id: aim.target.id, type: aim.target.type, name: aim.target.name } }), ...more }, signal);
