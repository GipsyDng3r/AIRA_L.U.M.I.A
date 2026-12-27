import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, ApiError, normalizeServer, parseSse, setServer, setSignedOutHandler, signIn } from "./api";

const body = (...parts: string[]) => {
  const bytes = parts.map((p) => new TextEncoder().encode(p));
  return new ReadableStream<Uint8Array>({
    start(c) {
      bytes.forEach((b) => c.enqueue(b));
      c.close();
    },
  });
};
const json = (data: unknown, status = 200) => new Response(status === 204 ? null : JSON.stringify(data), { status });
const failure = (status: number, code: string) => json({ error: { code, message: code, details: {} } }, status);
const session = (n: number) => json({ access_token: `a${n}`, refresh_token: `r${n}`, user: { id: "u" } });

describe("parseSse", () => {
  it("reconstitue un événement coupé en morceaux et ignore les commentaires", async () => {
    const events = [];
    for await (const e of parseSse(body("event: del", 'ta\ndata: {"text":"a\\n', '\\nb"}\n\n: maintien\n\nid: 7\nevent: done\ndata: {}\n', "\n"))) events.push(e);
    expect(events).toEqual([
      { event: "delta", data: { text: "a\n\nb" }, id: undefined },
      { event: "done", data: {}, id: "7" },
    ]);
  });
  it("recolle un caractère accentué coupé entre deux paquets", async () => {
    const raw = new TextEncoder().encode('event: delta\ndata: {"text":"é"}\n\n');
    const cut = raw.indexOf(0xc3) + 1;
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(raw.slice(0, cut));
        c.enqueue(raw.slice(cut));
        c.close();
      },
    });
    for await (const e of parseSse(stream)) expect(e.data).toEqual({ text: "é" });
  });
});

it("normalise l'adresse du serveur", () => {
  expect(normalizeServer(" api.exemple.fr/ ")).toBe("https://api.exemple.fr");
  expect(normalizeServer("http://10.0.0.2:8000/nexus/")).toBe("http://10.0.0.2:8000/nexus");
  expect(() => normalizeServer("pas une adresse")).toThrow();
});

describe("session", () => {
  const fetchMock = vi.fn<typeof fetch>();
  beforeEach(async () => {
    localStorage.clear();
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
    fetchMock.mockResolvedValueOnce(json({ status: "ok" }));
    await setServer("https://api.test");
    fetchMock.mockResolvedValueOnce(session(1));
    await signIn("login", { email: "a@b.c", password: "x" });
    fetchMock.mockClear();
  });
  afterEach(() => vi.unstubAllGlobals());
  const urls = () => fetchMock.mock.calls.map(([u]) => String(u).replace("https://api.test/api/v1", ""));

  it("ne garde sur l'appareil que le jeton de renouvellement", () => {
    expect(JSON.stringify({ ...localStorage })).not.toContain('"a1"');
    expect(localStorage.getItem("nexus.refresh")).toBe("r1");
  });
  it("renouvelle une seule fois pour plusieurs requêtes simultanées, puis les rejoue", async () => {
    fetchMock.mockImplementation(async (url, init) => {
      if (String(url).endsWith("/auth/refresh")) return session(2);
      return new Headers(init?.headers).get("Authorization") === "Bearer a2" ? json({ ok: 1 }) : failure(401, "jeton");
    });
    await expect(Promise.all([api.get("/x"), api.get("/y")])).resolves.toEqual([{ ok: 1 }, { ok: 1 }]);
    expect(urls().filter((u) => u === "/auth/refresh")).toHaveLength(1);
  });
  it("déconnecte quand le renouvellement est refusé", async () => {
    const signedOut = vi.fn();
    setSignedOutHandler(signedOut);
    fetchMock.mockImplementation(async () => failure(401, "session_expiree"));
    await expect(api.get("/x")).rejects.toMatchObject({ code: "session_expiree" });
    expect(signedOut).toHaveBeenCalled();
    expect(localStorage.getItem("nexus.refresh")).toBeNull();
  });
  it("garde la session pendant une coupure réseau", async () => {
    fetchMock.mockRejectedValue(new TypeError("réseau"));
    await expect(api.get("/x")).rejects.toEqual(expect.objectContaining({ status: 0, code: "hors_ligne" }) as ApiError);
    expect(localStorage.getItem("nexus.refresh")).toBe("r1");
  });
});
