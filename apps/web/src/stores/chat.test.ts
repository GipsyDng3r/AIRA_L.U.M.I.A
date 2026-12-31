import { beforeEach, expect, it, vi } from "vitest";
import { ApiError, stream as realStream } from "@/lib/api";
import { queryClient } from "@/lib/query";
import type { ConversationDetail } from "@/lib/types";
import { INCOGNITO, useChat } from "./chat";

vi.mock("@/lib/api", async (original) => ({ ...(await original<object>()), stream: vi.fn() }));
const script = (...events: ([string, unknown] | Error)[]) =>
  async function* () {
    for (const e of events) {
      if (e instanceof Error) throw e;
      yield { event: e[0], data: e[1] };
    }
  };
const stream = vi.mocked(realStream);
const done: [string, unknown] = ["done", { meta: { cost_status: "confirmed", cost_usd: 0.1 }, budget: { scopes: [] } }];
const messages = () => queryClient.getQueryData<ConversationDetail>(["conversation", "c1"])!.messages;

beforeEach(() => {
  stream.mockReset();
  localStorage.clear();
  useChat.getState().reset();
  queryClient.clear();
  queryClient.setQueryData(["conversation", "c1"], { id: "c1", messages: [] } as unknown as ConversationDetail);
});

it("incognito : renvoie tout le contexte au serveur et n'écrit rien sur l'appareil", async () => {
  stream.mockImplementation(script(["delta", { text: "Bon" }], ["delta", { text: "jour" }], done));
  await useChat.getState().sendIncognito("Secret 1");
  await useChat.getState().sendIncognito("Secret 2");
  expect(stream.mock.calls[1]![1]).toMatchObject({
    content: "Secret 2",
    history: [{ role: "user", content: "Secret 1" }, { role: "assistant", content: "Bonjour" }],
  });
  expect(useChat.getState().incognito.messages).toHaveLength(4);
  expect(JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage })).not.toContain("Secret");
});

it("incognito : une session effacée pendant la réponse ne réapparaît pas", async () => {
  stream.mockImplementation(async function* () {
    yield { event: "delta", data: { text: "x" } };
    useChat.getState().clearIncognito();
    yield { event: done[0], data: done[1] };
  });
  await useChat.getState().sendIncognito("Secret");
  expect(useChat.getState().incognito.messages).toEqual([]);
});

it("coupure avant réception : la question est renvoyée une seule fois", async () => {
  stream.mockImplementationOnce(script(new ApiError(0, "hors_ligne", "x")));
  await useChat.getState().send("c1", "Bonjour", { document_ids: ["d"] });
  expect(useChat.getState().failures.c1).toMatchObject({ code: "hors_ligne", accepted: false });
  stream.mockImplementationOnce(script(["message", {}], done));
  await useChat.getState().retry("c1");
  expect(stream.mock.calls[1]![1]).toMatchObject({ content: "Bonjour", document_ids: ["d"] });
  expect(stream.mock.calls[1]![1]).not.toHaveProperty("retry");
  expect(messages().filter((m) => m.role === "user")).toHaveLength(1);
});

it("échec après réception : reprend la question déjà enregistrée, avec l'accord de dépassement", async () => {
  stream.mockImplementationOnce(script(["message", {}], ["error", { code: "confirmation_budget", message: "x", details: {} }]));
  await useChat.getState().send("c1", "Bonjour");
  expect(useChat.getState().failures.c1).toMatchObject({ code: "confirmation_budget", accepted: true });
  stream.mockImplementationOnce(script(done));
  await useChat.getState().retry("c1", { confirm_over_budget: true });
  expect(stream.mock.calls[1]![1]).toEqual({ content: "Bonjour", retry: true, confirm_over_budget: true });
  expect(useChat.getState().failures.c1).toBeUndefined();
});

it("escalade : le texte du premier modèle est effacé et la raison est notée", async () => {
  let seen: unknown;
  stream.mockImplementation(async function* () {
    yield { event: "delta", data: { text: "brouillon" } };
    yield { event: "escalation", data: { from: "petit", reason: "réponse vide", routing: { model_name: "grand" } } };
    seen = useChat.getState().live[INCOGNITO];
    yield { event: "delta", data: { text: "final" } };
    yield { event: done[0], data: done[1] };
  });
  await useChat.getState().sendIncognito("x");
  expect(seen).toMatchObject({ text: "", routing: { model_name: "grand" }, notes: ["petit remplacé : réponse vide"] });
  expect(useChat.getState().incognito.messages.at(-1)?.content).toBe("final");
});
