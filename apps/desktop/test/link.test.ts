import { expect, it } from "vitest";
import { keepLink, type Door } from "../src/main/link";
import type { SseEvent } from "../src/shared/sse";

const until = async (check: () => boolean) => {
  for (let i = 0; i < 200 && !check(); i++) await new Promise((r) => setTimeout(r, 10));
  expect(check()).toBe(true);
};
/** Serveur qui envoie `lines[n]` à la n-ième ouverture, puis garde le lien ouvert. */
function door(lines: (SseEvent[] | number)[], answer: typeof fetch) {
  const told: { path: string; part: Record<string, unknown> }[] = [];
  let opened = 0;
  const d: Door = {
    fetch: answer,
    tell: async (path, part) => void told.push({ path, part: part as Record<string, unknown> }),
    stream: async function* (_path, _body, signal) {
      const events = lines[opened++];
      if (typeof events === "number") throw Object.assign(new Error(), { status: events });
      yield* events ?? [];
      if (events?.some((e) => e.event === "renew")) return;
      await new Promise<void>((done) => signal.addEventListener("abort", () => done()));
    },
  };
  return { d, told, opened: () => opened };
}
const job = (path: string, id = "j1") => ({ event: "job", data: { id, method: "POST", path, body: '{"é":1}' } });
const encoder = new TextEncoder();

it("transmet la réponse d'Ollama en morceaux, sans couper un accent", async () => {
  const bytes = encoder.encode('{"message":"été"}\n');
  let asked: [string, RequestInit] | null = null;
  const { d, told } = door([[{ event: "ready", data: {} }, job("/api/chat")]], (async (url: string, init: RequestInit) => {
    asked = [url, init];
    return new Response(new ReadableStream({
      async start(c) {
        c.enqueue(bytes.slice(0, 13));
        await new Promise((r) => setTimeout(r, 90));
        c.enqueue(bytes.slice(13));
        c.close();
      },
    }));
  }) as unknown as typeof fetch);
  const stop = new AbortController();
  const done = keepLink(d, stop.signal, 1);
  await until(() => told.some((t) => t.part.end));
  expect(told.map((t) => t.part.text).join("")).toBe('{"message":"été"}\n');
  expect(told[0]).toMatchObject({ path: "/pc/link/j1", part: { status: 200 } });
  expect(told.filter((t) => "status" in t.part)).toHaveLength(1);
  expect(asked![0]).toBe("http://127.0.0.1:11434/api/chat");
  expect(asked![1].body).toBe('{"é":1}');
  stop.abort();
  await done;
});
it("refuse tout autre chemin, et dit qu'Ollama est fermé", async () => {
  const asked: string[] = [];
  const { d, told } = door([[job("/api/delete", "a"), job("/api/../x", "b"), job("/api/tags", "c")]], (async (url: string) => {
    asked.push(url);
    throw new TypeError("fetch failed");
  }) as unknown as typeof fetch);
  const stop = new AbortController();
  const done = keepLink(d, stop.signal, 1);
  await until(() => told.length === 3);
  expect(Object.fromEntries(told.map((t) => [t.path.at(-1), t.part.status]))).toEqual({ a: 403, b: 403, c: 502 });
  expect(asked).toEqual(["http://127.0.0.1:11434/api/tags"]);
  stop.abort();
  await done;
});
it("arrête Ollama quand la réponse n'est plus attendue", async () => {
  let aborted = false;
  const { d, told } = door([[job("/api/chat"), { event: "cancel", data: { id: "j1" } }]], ((_: string, init: RequestInit) =>
    new Promise((_done, fail) => init.signal!.addEventListener("abort", () => {
      aborted = true;
      fail(new Error("stop"));
    }))) as unknown as typeof fetch);
  const stop = new AbortController();
  const done = keepLink(d, stop.signal, 1);
  await until(() => aborted);
  expect(told).toEqual([]);
  stop.abort();
  await done;
});
it("reprend après une coupure ou un renouvellement, et s'arrête si la session est finie", async () => {
  const { d, opened } = door([0, [{ event: "renew", data: {} }], 0, 401], fetch);
  await keepLink(d, new AbortController().signal, 1);
  expect(opened()).toBe(4);
});
