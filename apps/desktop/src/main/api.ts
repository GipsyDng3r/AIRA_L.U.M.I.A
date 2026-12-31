/** Échanges avec Aira Server. Ils passent par ici, jamais par les fenêtres, qui ne voient donc aucun jeton. */
import { net } from "electron";
import { parseSse, type SseEvent } from "../shared/sse";
import { changeServer, refreshToken, setRefreshToken, stored } from "./store";

export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly details: Record<string, unknown> = {}) {
    super(message);
  }
}
export const isOffline = (e: unknown) => e instanceof ApiError && e.status === 0;

export interface User {
  display_name: string;
  settings: { default_privacy: string; default_mode: string; default_strategy: string };
}
interface Session {
  access_token: string;
  refresh_token: string;
  user: User;
}

let accessToken: string | null = null;
let refreshing: Promise<User | null> | null = null;
let onSignedOut = () => {};
export const setSignedOutHandler = (fn: () => void) => (onSignedOut = fn);

const isLocal = (url: URL) => ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);

export function normalizeServer(input: string): string {
  const text = input.trim().replace(/\/+$/, "");
  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    throw new ApiError(400, "adresse_invalide", "Cette adresse n'est pas valide.");
  }
  if (url.protocol !== "https:" && !isLocal(url)) throw new ApiError(400, "https_requis", "L'adresse doit commencer par https://.");
  return url.origin + (url.pathname === "/" ? "" : url.pathname);
}

export async function setServer(input: string): Promise<void> {
  const url = normalizeServer(input);
  let ok = false;
  try {
    const r = await net.fetch(`${url}/health`, { signal: AbortSignal.timeout(8000) });
    ok = r.ok && ((await r.json()) as { status?: string }).status === "ok";
  } catch {
    // Traité comme une absence de réponse.
  }
  if (!ok) throw new ApiError(0, "serveur_injoignable", "Aucun serveur Aira ne répond à cette adresse. Vérifie l'adresse, et que Tailscale est connecté sur ce PC.");
  if (url !== stored().server) {
    await refreshing?.catch(() => null); // sa réponse vaut pour l'ancien serveur
    accessToken = null;
    changeServer(url);
  }
}

/** Ce que ce serveur sait faire. Un serveur plus ancien n'annonce rien. */
export async function hasFeature(name: string): Promise<boolean> {
  try {
    const r = await net.fetch(`${stored().server}/health`, { signal: AbortSignal.timeout(8000) });
    const { features } = (await r.json()) as { features?: unknown };
    return Array.isArray(features) && features.includes(name);
  } catch {
    return false;
  }
}

export function forgetSession(): void {
  accessToken = null;
  setRefreshToken(null);
}

async function raw(path: string, init: RequestInit = {}): Promise<Response> {
  try {
    return await net.fetch(`${stored().server}/api/v1${path}`, init);
  } catch (e) {
    if (init.signal?.aborted) throw e;
    throw new ApiError(0, "hors_ligne", "Le serveur est injoignable. Vérifie ta connexion et Tailscale.");
  }
}

async function toError(r: Response): Promise<ApiError> {
  try {
    const { error } = (await r.json()) as { error: { code: string; message: string } };
    return new ApiError(r.status, error.code, error.message);
  } catch {
    return new ApiError(r.status, "erreur_http", `Le serveur a répondu ${r.status}.`);
  }
}

const json = (method: string, body: unknown): RequestInit => ({
  method, body: JSON.stringify(body), headers: { "Content-Type": "application/json" },
});

function accept(s: Session): User {
  accessToken = s.access_token;
  setRefreshToken(s.refresh_token);
  return s.user;
}

/** Null si la session est finie. Un seul renouvellement à la fois : le jeton ne sert qu'une fois. */
export function refreshSession(): Promise<User | null> {
  const attempt = async () => {
    const token = refreshToken();
    if (!token) return null;
    const r = await raw("/auth/refresh", { ...json("POST", { refresh_token: token }), signal: AbortSignal.timeout(15_000) });
    if (r.ok) return accept((await r.json()) as Session);
    if (r.status !== 401) throw await toError(r);
    forgetSession();
    return null;
  };
  return (refreshing ??= attempt().finally(() => (refreshing = null)));
}

export async function login(email: string, password: string): Promise<User> {
  const r = await raw("/auth/login", json("POST", { email, password, device: "Compagnon Windows" }));
  if (!r.ok) throw await toError(r);
  return accept((await r.json()) as Session);
}

/** Code à usage unique, valable une minute, pour ouvrir le site déjà connecté. */
export const siteCode = async () => (await api.post<{ code: string }>("/auth/link", {})).code;

export async function logout(): Promise<void> {
  try {
    if (accessToken) await authorized("/auth/logout", { method: "POST", signal: AbortSignal.timeout(5000) });
  } catch {
    // Hors ligne : la session locale est tout de même effacée.
  }
  await refreshing?.catch(() => null);
  forgetSession();
}

async function authorized(path: string, init: RequestInit = {}): Promise<Response> {
  const expired = () => {
    onSignedOut();
    return new ApiError(401, "session_expiree", "Ta session a expiré.");
  };
  const send = () => raw(path, { ...init, headers: { ...init.headers, Authorization: `Bearer ${accessToken}` } });
  if (!accessToken && !(await refreshSession())) throw expired();
  let r = await send();
  if (r.status === 401) {
    accessToken = null;
    if (!(await refreshSession())) throw expired();
    r = await send();
  }
  if (!r.ok) throw await toError(r);
  return r;
}

export const api = {
  get: async <T>(path: string) => (await (await authorized(path)).json()) as T,
  post: async <T>(path: string, body: unknown) => (await (await authorized(path, json("POST", body))).json()) as T,
  patch: async <T>(path: string, body: unknown) => (await (await authorized(path, json("PATCH", body))).json()) as T,
  put: async <T>(path: string, body: unknown) => (await (await authorized(path, json("PUT", body))).json()) as T,
  delete: async (path: string) => void (await authorized(path, { method: "DELETE" })),
  /** Pour une réponse vide. */
  tell: async (path: string, body: unknown) => void (await authorized(path, json("POST", body))),
  bytes: async (path: string) => {
    const r = await authorized(path);
    return { type: r.headers.get("content-type") ?? "", data: Buffer.from(await r.arrayBuffer()) };
  },
  /** Son brut d'une phrase : un canal, 16 bits. */
  voice: async (text: string, conversation_id: string | undefined, signal: AbortSignal) => {
    const r = await authorized("/voice", { ...json("POST", { text, ...(conversation_id && { conversation_id }) }), signal });
    return { rate: Number(r.headers.get("x-sample-rate")), data: Buffer.from(await r.arrayBuffer()) };
  },
  upload: async <T>(path: string, name: string, data: ArrayBuffer) =>
    (await (await authorized(path, { method: "POST", body: data, headers: { "X-File-Name": encodeURIComponent(name) } })).json()) as T,
  stream: async function* (path: string, body: unknown, signal: AbortSignal): AsyncGenerator<SseEvent> {
    const r = await authorized(path, { ...json("POST", body), signal });
    try {
      yield* parseSse(r.body as unknown as AsyncIterable<Uint8Array>);
    } catch (e) {
      if (signal.aborted || e instanceof ApiError) throw e;
      throw new ApiError(0, "flux_coupe", "La connexion a été coupée pendant la réponse.");
    }
  },
};
