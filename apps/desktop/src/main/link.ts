/** Prête à AIRA Server le modèle de ce PC. Le compagnon appelle le serveur : aucun port n'est ouvert, et seul Ollama est joint. */
import type { SseEvent } from "../shared/sse";

const OLLAMA = "http://127.0.0.1:11434";
const PATHS = new Set(["/api/version", "/api/ps", "/api/tags", "/api/show", "/api/chat", "/api/embed"]);
const SILENCE = 30_000; // le serveur se manifeste toutes les cinq secondes
const PACE = 60;

/** Réponses du modèle en cours, et pause demandée par un travail qui a besoin de toute la carte graphique. */
let chats = 0;
let resting = false;

/** Met en pause les modèles chargés, une fois la réponse en cours finie. Rend de quoi les ramener.
 *  Pendant ce temps, le serveur trouve le PC occupé, comme s'il était éteint : rien ne part en ligne sans l'accord habituel. */
export async function rest(signal: AbortSignal, ask: typeof fetch = fetch, step = 500): Promise<() => Promise<void>> {
  type Loaded = { model: string; context_length?: number };
  resting = true;
  const post = (body: object, limit: number) => ask(`${OLLAMA}/api/generate`, { method: "POST", body: JSON.stringify(body), headers: { "Content-Type": "application/json" }, signal: AbortSignal.timeout(limit) });
  const loaded = async (): Promise<Loaded[]> => {
    try {
      const r = await ask(`${OLLAMA}/api/ps`, { signal: AbortSignal.timeout(5000) });
      return r.ok ? (((await r.json()) as { models?: Loaded[] }).models ?? []) : [];
    } catch {
      return []; // Ollama fermé : rien n'occupe la carte
    }
  };
  let before: Loaded[] = [];
  const wake = async () => {
    // Un modèle qui ne revient pas ici sera chargé à la prochaine question.
    for (const m of before) await post({ model: m.model, keep_alive: 600, ...(m.context_length && { options: { num_ctx: m.context_length } }) }, 120_000).catch(() => {});
    resting = false;
  };
  for (let i = 0; i < 120 && chats && !signal.aborted; i++) await pause(step, signal);
  if (!signal.aborted) {
    before = await loaded();
    for (const m of before) await post({ model: m.model, keep_alive: 0 }, 30_000).catch(() => {});
    for (let i = 0; i < 40 && !signal.aborted && (await loaded()).length; i++) await pause(step, signal);
  }
  return wake;
}

interface Job {
  id: string;
  method: string;
  path: string;
  body: string;
}
export interface Door {
  stream: (path: string, body: unknown, signal: AbortSignal) => AsyncIterable<SseEvent>;
  tell: (path: string, body: unknown) => Promise<void>;
  fetch: typeof fetch;
}
const pause = (ms: number, signal: AbortSignal) =>
  new Promise<void>((done) => {
    if (signal.aborted) return done();
    const end = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", end);
      done();
    };
    const timer = setTimeout(end, ms);
    signal.addEventListener("abort", end);
  });

/** Transmet une demande à Ollama, et sa réponse par petits morceaux, dans l'ordre. */
async function relay(door: Door, job: Job, stop: AbortController): Promise<void> {
  const post = (part: object) => door.tell(`/pc/link/${job.id}`, part);
  let started = false;
  const chat = job.path === "/api/chat" && !resting;
  if (chat) chats++;
  try {
    if (resting) return await post({ status: 503, end: true });
    if (!PATHS.has(job.path)) return await post({ status: 403, end: true });
    const r = await door.fetch(OLLAMA + job.path, {
      method: job.method, signal: stop.signal, redirect: "error",
      ...(job.method === "POST" && { body: job.body, headers: { "Content-Type": "application/json" } }),
    });
    let waiting = "";
    let over = false;
    let broken = false;
    let wake = () => {};
    const reading = (async () => {
      const decoder = new TextDecoder();
      try {
        for await (const chunk of (r.body ?? []) as AsyncIterable<Uint8Array>) {
          waiting += decoder.decode(chunk, { stream: true });
          wake();
        }
        waiting += decoder.decode();
      } catch {
        broken = true;
      }
      over = true;
      wake();
    })();
    while (!stop.signal.aborted) {
      if (!waiting && !over) await new Promise<void>((done) => (wake = done));
      const [text, end] = [waiting, over];
      waiting = "";
      await post({ ...(!started && { status: r.status }), text, ...(end && (broken ? { error: true } : { end: true })) });
      started = true;
      if (end) break;
      await pause(PACE, stop.signal);
    }
    await reading;
  } catch {
    // Ollama fermé, ou serveur qui n'attend plus cette réponse.
    const cancelled = stop.signal.aborted;
    stop.abort();
    if (!cancelled) await post(started ? { error: true } : { status: 502, end: true }).catch(() => {});
  } finally {
    if (chat) chats--;
  }
}

/** Garde le lien ouvert jusqu'à l'arrêt de `signal`. Un compte sans droit ou un ancien serveur n'est redemandé que rarement. */
export async function keepLink(door: Door, signal: AbortSignal, wait = 2_000): Promise<void> {
  const running = new Map<string, AbortController>();
  signal.addEventListener("abort", () => running.forEach((c) => c.abort()));
  let delay = wait;
  while (!signal.aborted) {
    const line = new AbortController();
    const close = () => line.abort();
    signal.addEventListener("abort", close);
    let quiet = setTimeout(close, SILENCE);
    let next = 0;
    try {
      for await (const { event, data } of door.stream("/pc/link", {}, line.signal)) {
        clearTimeout(quiet);
        quiet = setTimeout(close, SILENCE);
        delay = wait;
        if (event === "job") {
          const job = data as Job;
          const stop = new AbortController();
          running.set(job.id, stop);
          void relay(door, job, stop).finally(() => running.delete(job.id));
        } else if (event === "cancel") running.get((data as { id: string }).id)?.abort();
        else if (event === "replaced") next = 30 * wait; // un autre PC a pris le relais
        else if (event === "renew") next = -1;
      }
    } catch (e) {
      const { status } = e as { status?: number };
      if (status === 401) return; // la session est finie : le lien reprendra à la prochaine connexion
      if (status === 403 || status === 404) next = 300 * wait;
    } finally {
      clearTimeout(quiet);
      signal.removeEventListener("abort", close);
    }
    if (next >= 0) await pause(next || delay, signal);
    if (!next) delay = Math.min(delay * 2, 30 * wait);
  }
}
