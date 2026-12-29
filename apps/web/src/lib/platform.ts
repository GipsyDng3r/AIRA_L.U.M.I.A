/** Différences entre navigateur et Android, réunies ici. */
import { SpeechRecognition } from "@capacitor-community/speech-recognition";
import { App } from "@capacitor/app";
import { Capacitor, SystemBars, SystemBarsStyle } from "@capacitor/core";
import { Directory, Filesystem } from "@capacitor/filesystem";
import { LocalNotifications } from "@capacitor/local-notifications";
import { Preferences } from "@capacitor/preferences";
import { Share } from "@capacitor/share";
import { t } from "@/i18n";

export const isNative = Capacitor.isNativePlatform();

export const storage = {
  get: async (key: string) => {
    if (isNative) return (await Preferences.get({ key })).value;
    // Valeurs rangées sous l'ancien nom, avant la 0.11.0 : reprises une fois, pour ne pas déconnecter.
    const former = key.replace(/^aira\./, "oria.");
    const old = localStorage.getItem(former);
    if (old !== null) {
      if (localStorage.getItem(key) === null) localStorage.setItem(key, old);
      localStorage.removeItem(former);
    }
    return localStorage.getItem(key);
  },
  set: async (key: string, value: string) =>
    isNative ? Preferences.set({ key, value }) : localStorage.setItem(key, value),
  remove: async (key: string) => (isNative ? Preferences.remove({ key }) : localStorage.removeItem(key)),
};

export function deviceName(): string {
  if (isNative) return "Application Android";
  const ua = navigator.userAgent;
  const browser = /Edg/.test(ua) ? "Edge" : /Firefox/.test(ua) ? "Firefox" : /Chrome/.test(ua) ? "Chrome" : /Safari/.test(ua) ? "Safari" : "Navigateur";
  const system = /Windows/.test(ua) ? "Windows" : /Android/.test(ua) ? "Android" : /Mac/.test(ua) ? "macOS" : /Linux/.test(ua) ? "Linux" : "";
  return [browser, system].filter(Boolean).join(" · ");
}

// --- Notifications ----------------------------------------------------------

export async function requestNotifications(): Promise<boolean> {
  if (isNative) return (await LocalNotifications.requestPermissions()).display === "granted";
  if (!("Notification" in window)) return false;
  return (await Notification.requestPermission()) === "granted";
}

let nextId = Math.floor(Date.now() / 1000) % 1_000_000;

export async function notify(title: string, body: string): Promise<void> {
  try {
    if (isNative) {
      if ((await LocalNotifications.checkPermissions()).display !== "granted") return;
      await LocalNotifications.schedule({ notifications: [{ id: nextId++, title, body }] });
    } else if ("Notification" in window && Notification.permission === "granted" && document.hidden) {
      new Notification(title, { body });
    }
  } catch {
    // Une notification perdue ne doit rien bloquer : l'état reste visible dans l'application.
  }
}

// --- Dictée -----------------------------------------------------------------

interface WebRecognition {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: (e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
  onerror: (e: { error: string }) => void;
  onend: () => void;
  start(): void;
  stop(): void;
}
type Recognizer = new () => WebRecognition;
const webRecognizer = (): Recognizer | undefined => {
  const w = window as unknown as Record<string, Recognizer | undefined>;
  return w.SpeechRecognition ?? w.webkitSpeechRecognition;
};

export const dictationSupported = () => isNative || webRecognizer() !== undefined;

/** Démarre la dictée. Renvoie une fonction d'arrêt. */
export async function dictate(onText: (text: string) => void, onEnd: (error?: string) => void): Promise<() => void> {
  if (isNative) {
    const { available } = await SpeechRecognition.available();
    if (!available) throw new Error(t("La dictée n'est pas disponible sur cet appareil."));
    if ((await SpeechRecognition.requestPermissions()).speechRecognition !== "granted")
      throw new Error(t("L'accès au microphone a été refusé."));
    const partial = await SpeechRecognition.addListener("partialResults", (d: { matches: string[] }) => {
      if (d.matches[0]) onText(d.matches[0]);
    });
    const state = await SpeechRecognition.addListener("listeningState", (d: { status: string }) => {
      if (d.status === "stopped") {
        void partial.remove();
        void state.remove();
        onEnd();
      }
    });
    await SpeechRecognition.start({ language: "fr-FR", partialResults: true, popup: false });
    return () => void SpeechRecognition.stop();
  }
  const Recognizer = webRecognizer();
  if (!Recognizer) throw new Error(t("La dictée n'est pas prise en charge par ce navigateur."));
  const r = new Recognizer();
  r.lang = "fr-FR";
  r.interimResults = true;
  r.continuous = true;
  let failure: string | undefined;
  r.onresult = (e) => onText(Array.from(e.results, (x) => x[0]?.transcript ?? "").join(""));
  r.onerror = (e) => {
    failure = e.error === "not-allowed" ? t("L'accès au microphone a été refusé.") : t("La dictée s'est interrompue.");
  };
  r.onend = () => onEnd(failure);
  r.start();
  return () => r.stop();
}

/** Bouton retour d'Android : remonte dans l'historique, puis met l'application en arrière-plan. */
export function handleBackButton(): void {
  if (!isNative) return;
  void App.addListener("backButton", ({ canGoBack }) => (canGoBack ? window.history.back() : void App.minimizeApp()));
}

/** Accorde la couleur des icônes système au thème. */
export function setSystemBars(light: boolean): void {
  if (isNative) void SystemBars.setStyle({ style: light ? SystemBarsStyle.Light : SystemBarsStyle.Dark });
}

async function toBase64(content: Blob): Promise<string> {
  const reader = new FileReader();
  await new Promise((resolve, reject) => {
    reader.onload = resolve;
    reader.onerror = reject;
    reader.readAsDataURL(content);
  });
  return (reader.result as string).split(",")[1] ?? "";
}

/** Navigateur : téléchargement. Android, où une page intégrée ne peut pas télécharger : menu de partage du système. */
/** Adresse d'un contenu reçu en base64, pour en faire un fichier. */
export const fromBase64 = (data: string) => new Blob([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))]);

export async function saveFile(name: string, content: Blob): Promise<void> {
  if (isNative) {
    const { uri } = await Filesystem.writeFile({ path: name, data: await toBase64(content), directory: Directory.Cache });
    try {
      await Share.share({ title: name, files: [uri] });
    } catch {
      // Menu refermé sans choisir : ce n'est pas une erreur.
    }
    return;
  }
  const url = URL.createObjectURL(content);
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
export const saveJson = (name: string, data: unknown) =>
  saveFile(name, new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
