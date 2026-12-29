import { t } from "@/i18n";
import { deviceName, isNative, storage } from "./platform";
import type { User } from "./types";

const REFRESH_KEY = "aira.refresh";
const URL_KEY = "aira.server";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details: Record<string, unknown> = {},
  ) {
    super(message);
  }
}
/** Vrai pour une coupure réseau : l'appel peut être retenté sans risque pour une lecture. */
export const isOffline = (e: unknown) => e instanceof ApiError && e.status === 0;

let baseUrl = "";
// Jeton d'accès en mémoire seulement. Le jeton de renouvellement, à usage unique, est le seul conservé.
let accessToken: string | null = null;
let onSignedOut: () => void = () => {};

export const serverUrl = () => baseUrl;
export const setSignedOutHandler = (fn: () => void) => (onSignedOut = fn);

export async function initServer(): Promise<string> {
  baseUrl = (await storage.get(URL_KEY)) || import.meta.env.VITE_API_URL?.replace(/\/+$/, "") || "";
  return baseUrl;
}

export function normalizeServer(input: string): string {
  const text = input.trim().replace(/\/+$/, "");
  const url = new URL(/^https?:\/\//.test(text) ? text : `https://${text}`);
  return url.origin + (url.pathname === "/" ? "" : url.pathname);
}

export async function setServer(input: string): Promise<void> {
  const url = normalizeServer(input);
  if (isNative && !url.startsWith("https://")) throw new ApiError(0, "https_requis", t("L'application Android exige une adresse en https://."));
  let ok: boolean;
  try {
    const r = await fetch(`${url}/health`, { signal: AbortSignal.timeout(8000) });
    ok = r.ok && ((await r.json()) as { status?: string }).status === "ok";
  } catch {
    ok = false;
  }
  if (!ok) throw new ApiError(0, "serveur_injoignable", t("Aucun serveur Aira ne répond à cette adresse. Vérifie l'adresse et que CORS_ORIGINS autorise {origin}.", { origin: location.origin }));
  if (url !== baseUrl) await clearTokens();
  baseUrl = url;
  await storage.set(URL_KEY, url);
}

async function clearTokens() {
  accessToken = null;
  await storage.remove(REFRESH_KEY);
}

async function toError(r: Response): Promise<ApiError> {
  try {
    const { error } = (await r.json()) as { error: { code: string; message: string; details: Record<string, unknown> } };
    return new ApiError(r.status, error.code, error.message, error.details);
  } catch {
    return new ApiError(r.status, "erreur_http", t("Le serveur a répondu {status}.", { status: r.status }));
  }
}

async function rawFetch(path: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(`${baseUrl}/api/v1${path}`, init);
  } catch (e) {
    if (init.signal?.aborted) throw e;
    throw new ApiError(0, "hors_ligne", t("Le serveur est injoignable. Vérifie ta connexion."));
  }
}

interface Session {
  access_token: string;
  refresh_token: string;
  user: User;
}

async function acceptSession(s: Session): Promise<User> {
  accessToken = s.access_token;
  await storage.set(REFRESH_KEY, s.refresh_token);
  return s.user;
}

let refreshing: Promise<User | null> | null = null;

/** Renouvelle la session. Renvoie null si elle est terminée ; lève une erreur si le serveur est injoignable. */
export function refreshSession(): Promise<User | null> {
  const attempt = async (retry: boolean): Promise<User | null> => {
    const token = await storage.get(REFRESH_KEY);
    if (!token) return null;
    const r = await rawFetch("/auth/refresh", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refresh_token: token }),
    });
    if (r.ok) return acceptSession((await r.json()) as Session);
    const error = await toError(r);
    if (error.code === "renouvellement_concurrent" && retry) {
      await new Promise((done) => setTimeout(done, 400)); // un autre onglet écrit le nouveau jeton
      return attempt(false);
    }
    if (error.status === 401) {
      await clearTokens();
      return null;
    }
    throw error;
  };
  // Verrou partagé entre onglets : le jeton ne sert qu'une fois.
  refreshing ??= (navigator.locks ? navigator.locks.request("aira-refresh", () => attempt(true)) : attempt(true)).finally(
    () => (refreshing = null),
  );
  return refreshing;
}

async function authorized(path: string, init: RequestInit): Promise<Response> {
  const send = () => rawFetch(path, { ...init, headers: { ...init.headers, Authorization: `Bearer ${accessToken}` } });
  if (!accessToken && !(await refreshSession())) {
    onSignedOut();
    throw new ApiError(401, "session_expiree", t("Ta session a expiré."));
  }
  let r = await send();
  if (r.status === 401) {
    accessToken = null;
    if (!(await refreshSession())) {
      onSignedOut();
      throw new ApiError(401, "session_expiree", t("Ta session a expiré."));
    }
    r = await send();
  }
  if (!r.ok) throw await toError(r);
  return r;
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const r = await authorized(path, {
    method,
    ...(body !== undefined && { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }),
  });
  return (r.status === 204 ? undefined : await r.json()) as T;
}

export const api = {
  get: <T>(path: string) => request<T>("GET", path),
  post: <T>(path: string, body: unknown = undefined) => request<T>("POST", path, body),
  put: <T>(path: string, body: unknown) => request<T>("PUT", path, body),
  patch: <T>(path: string, body: unknown) => request<T>("PATCH", path, body),
  delete: (path: string) => request<void>("DELETE", path),
  blob: async (path: string) => (await authorized(path, { method: "GET" })).blob(),
  upload: async <T>(path: string, file: File) =>
    (await (
      await authorized(path, { method: "POST", body: file, headers: { "X-File-Name": encodeURIComponent(file.name) } })
    ).json()) as T,
};

export async function signIn(kind: "login" | "register", body: { email: string; password: string; display_name?: string }) {
  const r = await rawFetch(`/auth/${kind}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...body, device: deviceName() }),
  });
  if (!r.ok) throw await toError(r);
  return acceptSession((await r.json()) as Session);
}

/** Lien ouvert par le compagnon Windows : « #/lien?serveur=…&code=…&vers=modeles ». Le code sert une fois, pendant une minute. */
export interface Link {
  server: string;
  code: string;
}
/** Lit le lien et le retire aussitôt de l'adresse et de l'historique. */
export function takeLink(): Link | null {
  if (!location.hash.startsWith("#/lien?")) return null;
  const q = new URLSearchParams(location.hash.slice(7));
  history.replaceState(null, "", `#/${(q.get("vers") ?? "").replace(/[^\w/-]/g, "")}`);
  try {
    const server = normalizeServer(q.get("serveur") ?? "");
    const code = q.get("code");
    return code ? { server, code } : null;
  } catch {
    return null;
  }
}
export async function openLink(code: string): Promise<User> {
  const r = await rawFetch("/auth/link/open", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code, device: deviceName() }),
  });
  if (!r.ok) throw await toError(r);
  return acceptSession((await r.json()) as Session);
}

export async function authStatus() {
  const r = await rawFetch("/auth/status", {});
  if (!r.ok) throw await toError(r);
  return (await r.json()) as { first_run: boolean; registration_open: boolean };
}

export async function signOut(): Promise<void> {
  try {
    if (accessToken) await request("POST", "/auth/logout");
  } catch {
    // Hors ligne : la session locale est tout de même effacée.
  }
  await clearTokens();
}

export interface SseEvent {
  event: string;
  data: unknown;
  id?: string;
}

/** Découpe un flux SSE, y compris quand un événement arrive en plusieurs morceaux. */
export async function* parseSse(body: ReadableStream<Uint8Array>): AsyncGenerator<SseEvent> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      let end: number;
      while ((end = buffer.indexOf("\n\n")) >= 0) {
        const block = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        const fields: Record<string, string> = {};
        for (const line of block.split("\n")) {
          const i = line.indexOf(": ");
          if (i > 0) fields[line.slice(0, i)] = line.slice(i + 2);
        }
        if (fields.event && fields.data) yield { event: fields.event, data: JSON.parse(fields.data), id: fields.id };
      }
      if (done) return;
    }
  } finally {
    reader.cancel().catch(() => {});
  }
}

export async function* stream(path: string, body: unknown, signal: AbortSignal): AsyncGenerator<SseEvent> {
  const init: RequestInit =
    body === undefined
      ? { method: "GET", signal }
      : { method: "POST", signal, body: JSON.stringify(body), headers: { "Content-Type": "application/json" } };
  const r = await authorized(path, init);
  if (!r.body) throw new ApiError(0, "flux_absent", t("Ce navigateur ne prend pas en charge le streaming."));
  try {
    yield* parseSse(r.body);
  } catch (e) {
    if (signal.aborted) throw e;
    throw new ApiError(0, "flux_coupe", t("La connexion a été coupée pendant la réponse."));
  }
}
