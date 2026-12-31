/** Faux Aira Server : juste ce que le compagnon appelle, avec les mêmes formes de réponses. */
import { createServer, type IncomingMessage } from "node:http";

const user = { id: "u", email: "a@b.fr", display_name: "Ludo", settings: { default_privacy: "memory", default_mode: "auto", default_strategy: "balanced" } };
export const reply = "Bien sûr ! Voici **trois idées** pour ce soir.\n\n1. Une balade au coucher du soleil.\n2. Un film d'animation.\n3. Une soupe maison, avec du pain grillé.\n\n```js\nconsole.log('non lu')\n```\n\nLaquelle te tente ?";

const PIXEL = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

export async function startServer() {
  const seen: { method: string; path: string; body: string }[] = [];
  let refresh = 0;
  let stored: { id: string; role: string; content: string; status: string; attachments: unknown[] }[] = [];
  const documents: { id: string; name: string; kind: string }[] = [];
  const mission = { id: "m1", title: "Comparer trois aspirateurs", status: "running", report: "", error: "", created_at: "" };
  const fail = { next: "" };
  /** Actions demandées au PC pendant la prochaine réponse, et ce qu'il en dit. */
  type Call = [string, Record<string, unknown>];
  let wake = () => {};
  const device = {
    calls: [] as Call[], answers: [] as Record<string, string>[],
    /** La réponse reste ouverte et attend d'autres gestes, donnés un à un par `more`. */
    hold: false,
    more: (...calls: Call[]) => { device.calls.push(...calls); wake(); },
  };
  /** Notes sur les logiciels, gardées par le serveur. */
  const notes: { id: string; app: string; note: string }[] = [];
  const voice = { keyless: false };
  const paint = { next: false };
  let answered = () => {};
  const read = async (r: IncomingMessage) => {
    const parts: Buffer[] = [];
    for await (const c of r) parts.push(c as Buffer);
    return Buffer.concat(parts).toString("utf8");
  };
  const server = createServer(async (req, res) => {
    const path = req.url!.replace("/api/v1", "");
    const body = await read(req);
    seen.push({ method: req.method!, path, body });
    const json = (value: unknown, status = 200) => res.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(value));
    const session = () => json({ access_token: "acces", refresh_token: `r${++refresh}`, user });
    if (path === "/health") return json({ status: "ok", features: ["device", "control", "topics", "link"] });
    if (path === "/auth/link") return json({ code: "code-une-fois", expires_in: 60 });
    if (path === "/auth/login") return JSON.parse(body).password === "motdepasse1" ? session() : json({ error: { code: "identifiants_invalides", message: "Adresse ou mot de passe incorrect.", details: {} } }, 401);
    if (path === "/auth/refresh") return JSON.parse(body).refresh_token === `r${refresh}` ? session() : json({ error: { code: "x", message: "x" } }, 401);
    if (req.headers.authorization !== "Bearer acces") return json({ error: { code: "x", message: "x" } }, 401);
    if (path === "/conversations" && req.method === "POST") return json({ id: "c1", title: "Nouvelle conversation", messages: [] }, 201);
    if (path === "/conversations/c1") return json({ id: "c1", title: "Idées pour ce soir", messages: stored });
    if (path.startsWith("/documents?")) {
      const doc = { id: `d${documents.length + 1}`, name: decodeURIComponent(String(req.headers["x-file-name"])), kind: "text", size: body.length };
      documents.push(doc);
      return json(doc, 201);
    }
    if (path === "/voice") {
      if (voice.keyless) return json({ error: { code: "voix_sans_cle", message: "Il manque la clé OpenRouter sur le serveur d'Aira.", details: {} } }, 400);
      const tone = Buffer.alloc(264_600);
      for (let i = 0; i < 132_300; i++) tone.writeInt16LE(Math.round(9000 * Math.sin(i / 20)), i * 2);
      return void res.writeHead(200, { "Content-Type": "audio/pcm", "X-Sample-Rate": "44100" }).end(tone);
    }
    if (path === "/weather?place=Toulouse") return json({ place: "Toulouse, France", code: 63, temperature: 8.4, is_day: true });
    if (path === "/documents/f2/image") return void res.writeHead(200, { "Content-Type": "image/png" }).end(Buffer.from(PIXEL, "base64"));
    if (path === "/missions") return json([mission]);
    if (path === "/memories/software" && req.method === "GET") return json({ items: notes });
    if (path === "/memories/software") {
      const { app, note, replace = true } = JSON.parse(body);
      const known = notes.find((n) => n.app === app);
      if (!known) notes.push({ id: `n${notes.length + 1}`, app, note });
      else if (replace) known.note = note;
      return json({});
    }
    if (path.startsWith("/memories/") && req.method === "DELETE") {
      notes.splice(notes.findIndex((n) => path.endsWith(n.id)), 1);
      return void res.writeHead(204).end();
    }
    if (path === "/approvals") return json([]);
    if (path.startsWith("/device/")) {
      device.answers.push(JSON.parse(body));
      answered();
      return void res.writeHead(204).end();
    }
    if (path === "/conversations/c2") return json({ id: "c2", title: "Un cube", messages: [{ id: "q0", role: "user", content: "Dessine un cube", status: "complete", attachments: [] }, { id: "a0", role: "assistant", content: "Voilà ton cube.", status: "complete", attachments: [] }] });
    if (path === "/conversations/c1/messages" && JSON.parse(body).follow_topic && JSON.parse(body).content === "Dessine un cube") {
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      for (const [event, data] of [["message", { id: "q0", conversation_id: "c2", title: "Un cube" }], ["delta", { text: "Voilà ton cube." }], ["done", { id: "a0", meta: {}, budget: {} }]] as const) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      return res.end();
    }
    if (path === "/conversations/c1/messages") {
      const { content, document_ids = [], retry } = JSON.parse(body);
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      const send = (event: string, data: unknown) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      if (!retry) stored = [...stored, { id: `q${stored.length}`, role: "user", content, status: "complete", attachments: documents.filter((d) => document_ids.includes(d.id)) }];
      send("message", { id: "q" });
      await new Promise((r) => setTimeout(r, 700));
      send("search", { query: "idées soirée" });
      await new Promise((r) => setTimeout(r, 1500));
      while (device.calls.length || device.hold) {
        if (!device.calls.length) {
          await new Promise<void>((done) => (wake = done));
          continue;
        }
        const [tool, args] = device.calls.shift()!;
        const reply = new Promise<void>((done) => (answered = done));
        send("device", { id: `r${device.answers.length}`, tool, args });
        await reply;
      }
      if (fail.next) {
        send("error", { code: fail.next, message: "Limite de budget atteinte." });
        fail.next = "";
        return res.end();
      }
      const drawn = paint.next ? [{ id: "f2", name: "plage.png", kind: "image", size: 70 }] : [];
      if (paint.next) {
        paint.next = false;
        send("painting", {});
        await new Promise((r) => setTimeout(r, 1000));
        send("file", drawn[0]);
        await new Promise((r) => setTimeout(r, 1000));
      }
      for (const word of reply.split(/(?<= )/)) {
        send("delta", { text: word });
        await new Promise((r) => setTimeout(r, 25));
      }
      stored = [...stored, { id: `a${stored.length}`, role: "assistant", content: reply, status: "complete", attachments: [{ id: "f1", name: "idées.pdf", kind: "pdf", size: 1200 }, ...drawn] as unknown[] }];
      send("done", { id: "a", meta: {}, budget: {} });
      return res.end();
    }
    json({ error: { code: "introuvable", message: "Introuvable" } }, 404);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address() as { port: number };
  return { url: `http://127.0.0.1:${port}`, seen, notes, mission, fail, device, paint, voice, close: () => { server.closeAllConnections(); server.close(); } };
}
