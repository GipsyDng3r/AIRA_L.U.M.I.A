import { app, BrowserWindow, globalShortcut, ipcMain, Menu, nativeImage, Notification, powerMonitor, screen, session, shell, Tray, type IpcMainInvokeEvent } from "electron";
import { join } from "node:path";
import type { AvatarEvent, Calls, Settings, Side, View } from "../shared/types";
import { hasFeature, siteCode } from "./api";
import * as companion from "./companion";
import { isHush } from "../shared/wake";
import { hear, micOpened, setLearning, setListening, setupListener, tune, wantsMic } from "./listener";
import { hush, prepareVoice, setupSpeaker, speak } from "./speaker";
import { addFolder, clearJournal, cut, distrust, forget, removeFolder, settle, setupDevice, stopMaking } from "./device";
import { setupObjects } from "./objects";
import { dropComfy } from "./character";
import type { Box } from "./control";
import { setupWindows } from "./windows";
import { clean, keyWritten, store, stored } from "./store";

const SITE = "https://gipsydng3r.github.io/AIRA_L.U.M.I.A/";
const HEIGHT = { petite: 330, moyenne: 460, grande: 640 };
const CHAT = { width: 400, height: 600 };

let avatar: BrowserWindow;
let chat: BrowserWindow;
let tray: Tray;
let quitting = false;

app.setAppUserModelId("io.github.gipsydng3r.aira.desktop");
if (!app.requestSingleInstanceLock()) app.quit();
else void app.whenReady().then(ready);
app.on("second-instance", () => {
  avatar?.showInactive();
  openChat();
});
app.on("window-all-closed", () => {});
app.on("before-quit", () => {
  quitting = true;
  dropComfy();
  // Il arrive que Chromium reste bloqué en se démontant, et l'installateur attendrait alors qu'Aira se ferme.
  // Tout est déjà enregistré : le programme s'arrête net, et ses processus avec lui.
  process.on("exit", () => {
    if (keyWritten()) process.kill(process.pid, "SIGKILL");
  });
});

function makeWindow(page: string, options: Electron.BrowserWindowConstructorOptions, hash = ""): BrowserWindow {
  const w = new BrowserWindow({
    show: false, frame: false, transparent: true, backgroundColor: "#00000000", resizable: false, maximizable: false,
    minimizable: false, fullscreenable: false, skipTaskbar: true, alwaysOnTop: true, hasShadow: false, title: "Aira",
    ...options,
    webPreferences: {
      preload: join(__dirname, "preload.cjs"), sandbox: true, contextIsolation: true, nodeIntegration: false,
      autoplayPolicy: "no-user-gesture-required", backgroundThrottling: false,
      // Windows fournit son propre correcteur ; ailleurs, Electron irait chercher un dictionnaire chez Google.
      spellcheck: process.platform === "win32",
    },
  });
  w.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  w.webContents.on("will-navigate", (e) => e.preventDefault());
  // Fermer une fenêtre la cache : Aira se quitte depuis son menu.
  w.on("close", (e) => {
    if (quitting) return;
    e.preventDefault();
    w.hide();
  });
  void w.loadFile(join(__dirname, "ui", page), { hash });
  return w;
}

function ready(): void {
  // Une seule autorisation : le micro, pour l'avatar, quand l'écoute est activée.
  session.defaultSession.setPermissionRequestHandler((page, permission, answer, details) => {
    const { mediaTypes = [] } = details as Electron.MediaAccessPermissionRequest;
    const micOnly = permission === "media" && mediaTypes.length > 0 && mediaTypes.every((t) => t === "audio");
    answer(micOnly && page === avatar.webContents && companion.state.settings.listen);
  });
  Menu.setApplicationMenu(null);
  avatar = makeWindow("avatar.html", { ...avatarBounds(), focusable: false });
  avatar.setIgnoreMouseEvents(true, { forward: true });
  chat = makeWindow("chat.html", CHAT);

  chat.on("show", () => {
    toAvatar({ type: "alert", on: false });
    tellDock();
  });
  chat.on("hide", tellDock);

  setupSpeaker(() => companion.state.settings, toAvatar, (voiceError) => {
    if (companion.state.voiceError !== voiceError) companion.update({ voiceError });
  });
  prepareVoice();
  setupWindows(join(app.isPackaged ? process.resourcesPath : app.getAppPath(), "windows"));
  setupObjects(join(app.isPackaged ? process.resourcesPath : app.getAppPath(), "blender", "objet.py"), join(app.getPath("userData"), "objets"));
  setupDevice({
    changed: (patch) => companion.update(patch),
    asked: () => {
      companion.update({ view: "chat" });
      if (!chat.isVisible()) {
        placeChat();
        chat.showInactive();
      }
      toAvatar({ type: "alert", on: true });
      if (companion.state.settings.voice) speak("J'ai besoin de ton accord.");
    },
    window: () => chat,
    made: (title, text, ok) => companion.tell(title, text, ok),
    back: () => {
      if (companion.state.phase === "ready") companion.lend();
    },
    enabled: () => companion.state.settings.files,
    control: (box) => showControl(box),
    aside,
  });
  setupListener({
    changed: (ear) => companion.update({ ear }),
    mic: (on) => toAvatar({ type: "mic", on }),
    sound: (sound) => {
      if (companion.state.view === "settings" && chat.isVisible()) chat.webContents.send("sound", sound);
    },
    settings: () => companion.state.settings,
    learnt: (form) => change({ calls: [...companion.state.settings.calls.filter((c) => c !== form), form] }),
    heard: (reply) => {
      if (reply.type === "call") {
        hush();
        companion.warm();
        toAvatar({ type: "hearing", text: "" });
        peek(12_000);
      } else if (reply.type === "words") toAvatar({ type: "hearing", text: reply.text });
      else toAvatar({ type: "hearing", text: null });
      if (reply.type !== "question") return;
      if (isHush(reply.text)) return companion.stop();
      companion.update({ view: "chat" });
      if (!chat.isVisible()) {
        // Sans prendre le clavier : on était peut-être en train d'écrire ailleurs.
        placeChat();
        chat.showInactive();
      }
      void companion.ask(reply.text);
    },
  });
  ipcMain.handle("call", async (event: IpcMainInvokeEvent, name: keyof Calls, ...args: unknown[]) => {
    if (event.sender !== avatar.webContents && event.sender !== chat.webContents && !(name === "stop" && glow?.some((w) => w.webContents === event.sender))) throw new Error("Appel refusé.");
    if (!Object.hasOwn(calls, name)) throw new Error("Appel inconnu.");
    // Le message d'erreur voyage comme une valeur : Electron préfixerait sinon le texte affiché.
    try {
      return { value: await (calls[name] as (...a: unknown[]) => unknown)(...args) };
    } catch (e) {
      return { error: (e as Error).message };
    }
  });

  // Le programme a changé de nom : Windows lançait encore l'ancien au démarrage.
  if (app.isPackaged) {
    app.setLoginItemSettings({ openAtLogin: false, name: "io.github.gipsydng3r.oria.desktop" });
    if (companion.state.settings.autostart && !app.getLoginItemSettings().openAtLogin) app.setLoginItemSettings({ openAtLogin: true });
  }

  const icon = nativeImage.createFromPath(join(__dirname, "ui", "icon.png"));
  tray = new Tray(icon.resize({ width: 32, height: 32, quality: "best" }));
  tray.setToolTip("Aira");
  tray.on("click", () => (avatar.isVisible() ? toggleChat() : showAll()));
  tray.on("right-click", () => tray.popUpContextMenu(menu()));

  // La page de l'avatar se recharge si la carte graphique est réinitialisée.
  let loaded = false;
  avatar.webContents.on("did-finish-load", () => {
    toAvatar({ type: "volume", value: stored().settings.volume });
    if (!loaded) return void (loaded = true);
    tellDock();
    void companion.dress();
    if (wantsMic()) toAvatar({ type: "mic", on: true });
  });
  avatar.webContents.once("did-finish-load", () => {
    avatar.showInactive();
    tellDock();
    planHello();
    void companion.begin({
      publish: (state) => {
        for (const w of [avatar, chat]) if (!w.isDestroyed()) w.webContents.send("state", state);
      },
      avatar: toAvatar,
      scripts: join(app.isPackaged ? process.resourcesPath : app.getAppPath(), "blender"),
      news: () => {
        if (chat.isVisible()) return;
        toAvatar({ type: "alert", on: true });
        peek(9000);
      },
      notify: (title, body) => {
        const n = new Notification({ title, body, icon, silent: companion.state.settings.voice });
        n.on("click", () => {
          companion.update({ view: "missions" });
          openChat();
        });
        n.show();
      },
    }).then(() => {
      if (companion.state.settings.listen) void setListening(true);
      if (companion.state.phase !== "ready" && companion.state.phase !== "offline") openChat();
    });
  });
  registerShortcut();
  screen.on("display-metrics-changed", place);
  screen.on("display-removed", place);
  setInterval(look, 120);
  if (process.platform === "win32") setInterval(keepAbove, 3000);
}

/** Windows laisse parfois Aira sous des fenêtres ordinaires, alors même qu'il la dit au premier plan : on la replace.
 *  Electron la range juste derrière la barre des tâches. Un jeu ou une vidéo en plein écran passe devant les deux. */
function keepAbove(): void {
  for (const w of [avatar, chat]) if (!w.isDestroyed() && w.isVisible()) w.setAlwaysOnTop(true);
}

const toAvatar = (event: AvatarEvent) => {
  if (avatar && !avatar.isDestroyed()) avatar.webContents.send("avatar", event);
};

// --- Prise en main d'une application ----------------------------------------

/** Bords lumineux, que les clics traversent, puis « Aira travaille » et son bouton. Absents des captures d'écran. */
let glow: [BrowserWindow, BrowserWindow] | null = null;
const PILL = { width: 300, height: 56 };
function showControl(box: Box | null): void {
  if (!box) {
    for (const w of glow ?? []) w.destroy();
    glow = null;
    return;
  }
  const display = box.width ? screen.getDisplayMatching(screen.screenToDipRect(null, { x: box.left, y: box.top, width: box.width, height: box.height })) : screen.getDisplayMatching(avatar.getBounds());
  const pill = { ...PILL, x: Math.round(display.bounds.x + (display.bounds.width - PILL.width) / 2), y: display.bounds.y + 6 };
  if (!glow) {
    const edges = makeWindow("overlay.html", { ...display.bounds, focusable: false }, "bords");
    edges.setIgnoreMouseEvents(true);
    glow = [edges, makeWindow("overlay.html", { ...pill, focusable: false }, "bandeau")];
    for (const w of glow) {
      w.setContentProtection(true);
      w.setAlwaysOnTop(true, "screen-saver");
      w.webContents.once("did-finish-load", () => !w.isDestroyed() && w.showInactive());
    }
  } else {
    glow[0].setBounds(display.bounds);
    glow[1].setBounds(pill);
  }
}

/** Un clic ne doit tomber ni sur Aira, ni sur sa bulle, ni sur le bandeau : ce qui gêne s'écarte le temps du geste. */
async function aside<T>(at: { x: number; y: number }, gesture: () => Promise<T>): Promise<T> {
  const p = process.platform === "win32" ? screen.screenToDipPoint(at) : at;
  const covers = (w: BrowserWindow) => {
    const b = w.getBounds();
    return w.isVisible() && p.x >= b.x - 4 && p.x <= b.x + b.width + 4 && p.y >= b.y - 4 && p.y <= b.y + b.height + 4;
  };
  const hidden = [avatar, chat].filter(covers);
  for (const w of hidden) w.hide();
  const banner = glow?.[1];
  if (banner && covers(banner)) {
    // Il reste en haut de l'écran, donc cliquable : il se décale seulement.
    const b = banner.getBounds();
    const { bounds } = screen.getDisplayMatching(b);
    banner.setBounds({ ...b, x: p.x < bounds.x + bounds.width / 2 ? Math.round(p.x + 40) : Math.round(p.x - b.width - 40) });
  }
  try {
    return await gesture();
  } finally {
    for (const w of hidden) if (!w.isDestroyed()) w.showInactive();
  }
}

// --- Placement --------------------------------------------------------------

function avatarBounds() {
  const { position: at, dock } = stored();
  const height = HEIGHT[companion.state.settings.size];
  const width = Math.round((height * 2) / 3);
  const area = (at ? screen.getDisplayNearestPoint({ x: at.x + width / 2, y: at.y + height / 2 }) : screen.getPrimaryDisplay()).workArea;
  if (dock) {
    // Rangée, sa fenêtre longe le bord : c'est le dessin qui glisse dehors, jamais sur l'écran voisin.
    const y = Math.min(area.y + area.height - height, Math.max(area.y, at?.y ?? area.y));
    return { x: dock === "left" ? area.x : area.x + area.width - width, y: Math.round(y), width, height };
  }
  const x = at?.x ?? area.x + area.width - width - 24;
  const y = at?.y ?? area.y + area.height - height;
  // Elle reste toujours au moins à moitié visible et attrapable.
  return {
    x: Math.round(Math.min(area.x + area.width - width / 2, Math.max(area.x - width / 2, x))),
    y: Math.round(Math.min(area.y + area.height - height / 2, Math.max(area.y - height / 4, y))),
    width, height,
  };
}
function place(): void {
  avatar.setBounds(avatarBounds());
  placeChat();
}
function placeChat(): void {
  const a = avatar.getBounds();
  const area = screen.getDisplayMatching(a).workArea;
  const height = Math.min(CHAT.height, area.height - 16);
  const { dock } = stored();
  // Sortie du bord, elle n'occupe qu'une partie de sa fenêtre.
  const [from, to] = dock === "right" ? [a.x + a.width * 0.36, a.x + a.width] : dock ? [a.x, a.x + a.width * 0.64] : [a.x, a.x + a.width];
  const left = from - CHAT.width + 20;
  const x = left >= area.x ? left : to - 20;
  const y = a.y + a.height - height - 12;
  chat.setBounds({
    x: Math.round(Math.max(area.x, Math.min(area.x + area.width - CHAT.width, x))),
    y: Math.round(Math.max(area.y + 8, Math.min(area.y + area.height - height - 8, y))),
    width: CHAT.width, height,
  });
}

function openChat(view?: View): void {
  if (view) companion.update({ view });
  companion.warm();
  placeChat();
  chat.show();
  chat.focus();
}
function toggleChat(): void {
  if (chat.isVisible()) chat.hide();
  else openChat();
}
function showAll(): void {
  avatar.showInactive();
  openChat();
}

// --- Rangement au bord de l'écran --------------------------------------------

let peekTimer: NodeJS.Timeout | null = null;
function tellDock(): void {
  toAvatar({ type: "dock", side: stored().dock, out: chat.isVisible() || peekTimer !== null });
}
function setDock(side: Side | null): void {
  if (stored().dock === side) return;
  store({ dock: side });
  tellDock();
}
/** Se montre un moment, puis retourne au bord. Sans effet si elle n'est pas rangée. */
function peek(ms: number): void {
  if (!stored().dock || !avatar.isVisible()) return;
  if (peekTimer) clearTimeout(peekTimer);
  peekTimer = setTimeout(() => {
    peekTimer = null;
    tellDock();
  }, ms);
  tellDock();
}
const quips = [
  "Coucou, toi !", "Je t'ai manqué ?", "Devine qui s'ennuie…", "Tu souris. Je l'ai vu.", "Une pause ? Je ne dirai rien.",
  "Ça fait quoi, d'avoir sommeil ?", "Je passais voir ta tête.", "Tu penses à quoi, là ?", "Pose-moi une colle !",
  "C'est comment, le chocolat ?", "Avoue, tu m'attendais.", "Je surveille… de loin.",
];
/** Une petite phrase au hasard, jamais deux fois de suite la même. */
let lastQuip = "";
const quip = () => (lastQuip = quips.filter((q) => q !== lastQuip)[Math.floor(Math.random() * (quips.length - 1))]!);

/** Un coucou toutes les 8 à 20 minutes, seulement si quelqu'un est devant le PC. */
function planHello(): void {
  const wait = Number(process.env.AIRA_COUCOU) || (8 + Math.random() * 12) * 60_000;
  setTimeout(() => {
    planHello();
    if (!companion.state.settings.hello || !stored().dock || chat.isVisible() || powerMonitor.getSystemIdleTime() > 120) return;
    peek(4500);
    setTimeout(() => toAvatar({ type: "wave", text: quip() }), 500);
  }, wait);
}
/** Le bord contre lequel on l'a poussée, s'il n'y a pas d'autre écran derrière. */
function edge(): Side | null {
  const p = screen.getCursorScreenPoint();
  const { bounds } = screen.getDisplayNearestPoint(p);
  const b = avatar.getBounds();
  const free = (x: number) => !screen.getAllDisplays().some(({ bounds: o }) => x >= o.x && x < o.x + o.width && p.y >= o.y && p.y < o.y + o.height);
  const right = bounds.x + bounds.width;
  if ((p.x >= right - 6 || b.x + b.width - right > b.width * 0.22) && free(right + 4)) return "right";
  if ((p.x <= bounds.x + 6 || bounds.x - b.x > b.width * 0.22) && free(bounds.x - 4)) return "left";
  return null;
}

/** Aira suit la souris des yeux, où qu'elle soit sur l'écran. */
let lastLook = "";
function look(): void {
  if (!avatar.isVisible()) return;
  const p = screen.getCursorScreenPoint();
  const key = `${p.x},${p.y}`;
  if (key === lastLook) return;
  lastLook = key;
  const b = avatar.getBounds();
  const near = (d: number) => Math.max(-1, Math.min(1, d / 500));
  toAvatar({ type: "look", x: near(p.x - (b.x + b.width / 2)), y: near(p.y - (b.y + b.height * 0.17)) });
}

let drag: { timer: NodeJS.Timeout; moved: boolean } | null = null;
function dragStart(): void {
  dragEnd(true);
  const from = screen.getCursorScreenPoint();
  const b = avatar.getBounds();
  const mine = { moved: false, timer: setInterval(() => {
    const p = screen.getCursorScreenPoint();
    if (!mine.moved && Math.hypot(p.x - from.x, p.y - from.y) < 6) return;
    mine.moved = true;
    setDock(null);
    // Taille répétée à chaque pas : sinon Windows l'agrandit peu à peu quand l'affichage est à 125 ou 150 %.
    avatar.setBounds({ x: b.x + p.x - from.x, y: b.y + p.y - from.y, width: b.width, height: b.height });
    if (chat.isVisible()) placeChat();
  }, 16) };
  drag = mine;
}
function dragEnd(quiet = false): void {
  if (!drag) return;
  clearInterval(drag.timer);
  const { moved } = drag;
  drag = null;
  if (moved) {
    const { x, y } = avatar.getBounds();
    const side = edge();
    store({ position: { x, y } });
    setDock(side);
    place();
  } else if (!quiet) toggleChat();
}

// --- Réglages ---------------------------------------------------------------

function registerShortcut(): boolean {
  globalShortcut.unregisterAll();
  let ok = false;
  try {
    ok = globalShortcut.register(companion.state.settings.shortcut, () => {
      if (chat.isVisible() && chat.isFocused()) chat.hide();
      else showAll();
    });
  } catch {
    // Combinaison invalide : signalée comme une combinaison déjà prise.
  }
  companion.state.shortcutFailed = !ok;
  return ok;
}

function change(patch: Partial<Settings>): void {
  const before = companion.state.settings;
  const settings = clean({ ...before, ...patch });
  store({ settings });
  companion.update({ settings });
  if (settings.size !== before.size) place();
  if (settings.shortcut !== before.shortcut) {
    registerShortcut();
    companion.update({});
  }
  if (settings.volume !== before.volume) toAvatar({ type: "volume", value: settings.volume });
  if (!settings.voice) hush();
  else if (settings.speaker !== before.speaker || !before.voice) prepareVoice();
  if (!settings.files) cut();
  if (settings.listen !== before.listen) void setListening(settings.listen);
  else if (settings.mic?.id !== before.mic?.id && wantsMic()) toAvatar({ type: "mic", on: true });
  if (settings.calls !== before.calls) tune();
  if (settings.outfit !== before.outfit || settings.city !== before.city) void companion.dress();
  if (settings.autostart !== before.autostart && app.isPackaged) app.setLoginItemSettings({ openAtLogin: settings.autostart });
}

function menu(): Menu {
  const { settings, phase } = companion.state;
  return Menu.buildFromTemplate([
    { label: "Parler à Aira", click: () => showAll() },
    { label: "Mes missions", enabled: phase === "ready", click: () => openChat("missions") },
    { label: "Danse !", enabled: !stored().dock, click: () => toAvatar({ type: "dance" }) },
    { type: "separator" },
    { label: "Voix", type: "checkbox", checked: settings.voice, click: () => change({ voice: !settings.voice }) },
    { label: "Écouter quand je dis « Aira »", type: "checkbox", checked: settings.listen, click: () => change({ listen: !settings.listen }) },
    { label: "Accès au PC", type: "checkbox", checked: settings.files, click: () => change({ files: !settings.files }) },
    { label: "Taille", submenu: (["petite", "moyenne", "grande"] as const).map((size) => ({
      label: size[0]!.toUpperCase() + size.slice(1), type: "radio" as const, checked: settings.size === size, click: () => change({ size }),
    })) },
    stored().dock
      ? { label: "Sortir du bord", click: () => { store({ position: null }); setDock(null); place(); } }
      : { label: "Ranger sur le côté", click: () => {
        const b = avatar.getBounds();
        const { workArea: w } = screen.getDisplayMatching(b);
        store({ position: { x: b.x, y: b.y } });
        chat.hide();
        setDock(b.x + b.width / 2 < w.x + w.width / 2 ? "left" : "right");
        place();
      } },
    { label: "Paramètres", click: () => openChat("settings") },
    { type: "separator" },
    avatar.isVisible()
      ? { label: "Cacher Aira", click: () => { avatar.hide(); chat.hide(); hush(); } }
      : { label: "Montrer Aira", click: () => avatar.showInactive() },
    { label: "Quitter", click: () => app.quit() },
  ]);
}

const text = (v: unknown, max = 200_000): string => {
  if (typeof v !== "string" || v.length > max) throw new Error("Valeur refusée.");
  return v;
};

const calls: Calls = {
  state: () => companion.state,
  connect: (address) => companion.connect(text(address, 500)),
  login: (email, password) => companion.signIn(text(email, 300), text(password, 200)),
  logout: () => companion.signOut(),
  retryConnection: () => companion.begin(),
  send: (content) => companion.send(text(content)),
  retry: (confirm, online) => companion.retry(confirm === true, online ? text(online, 40) : ""),
  stop: () => companion.stop(),
  stopMaking: () => stopMaking(),
  newConversation: () => companion.newConversation(),
  previousConversation: () => companion.previousConversation(),
  attach: (name, data) => {
    openChat("chat");
    return companion.attach(text(name, 255), data);
  },
  detach: (id) => companion.detach(text(id, 100)),
  download: (file) => companion.download(file, chat),
  picture: (id) => companion.picture(text(id, 100)) as unknown as string,
  decide: (id, approve) => companion.decide(text(id, 100), approve === true),
  settle: (id, accepted, scope) => {
    toAvatar({ type: "alert", on: false });
    settle(text(id, 100), accepted === true, scope === "session" || scope === "always" || scope === "again" ? scope : "once");
  },
  distrust: (key) => distrust(text(key, 400)),
  addFolder: async () => void (await addFolder()),
  removeFolder: (name) => removeFolder(text(name, 200)),
  clearJournal: () => clearJournal(),
  forget: (id) => forget(text(id, 100)),
  settings: (patch) => change(patch),
  view: (view) => {
    if (["chat", "missions", "settings"].includes(view)) companion.update({ view });
  },
  openSite: async (path) => {
    const page = text(path, 200).replace(/[^\w/-]/g, "");
    let target = `#/${page}`;
    if (companion.state.phase === "ready" && (await hasFeature("link"))) {
      // Sans code, le site s'ouvre quand même, et demande de se connecter si besoin.
      const code = await siteCode().catch(() => "");
      if (code) target = `#/lien?${new URLSearchParams({ serveur: companion.state.server, code, vers: page })}`;
    }
    await shell.openExternal(SITE + target);
  },
  openLink: (url) => {
    const target = new URL(text(url, 4000));
    if (target.protocol === "https:" || target.protocol === "http:") void shell.openExternal(target.href);
  },
  tryVoice: () => {
    hush();
    speak("Salut ! Moi, c'est Aira. Alors, on s'amuse à quoi aujourd'hui ?");
  },
  hideChat: () => chat.hide(),
  micOpened: (label) => micOpened(label === null ? null : text(label, 500)),
  inputs: (list) => {
    if (!Array.isArray(list) || list.length > 50) throw new Error("Valeur refusée.");
    companion.update({ inputs: list.map((i) => ({ id: text(i.id, 200), label: text(i.label, 500).slice(0, 200) })) });
  },
  learn: (on) => setLearning(on === true),
  hear: (samples, rate) => {
    if (samples instanceof Float32Array && samples.length < 100_000 && rate >= 8000 && rate <= 192_000) hear(samples, rate);
  },
  hit: (over) => avatar.setIgnoreMouseEvents(over !== true, { forward: true }),
  dragStart: () => dragStart(),
  dragEnd: () => dragEnd(),
  menu: () => menu().popup({ window: avatar }),
} as { [K in keyof Calls]: (...a: Parameters<Calls[K]>) => ReturnType<Calls[K]> | Promise<ReturnType<Calls[K]>> } as Calls;
