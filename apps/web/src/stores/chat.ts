/** Réponses en cours et conversation incognito. Rien ici n'est écrit sur l'appareil. */
import { create } from "zustand";
import { t } from "@/i18n";
import { ApiError, stream } from "@/lib/api";
import { queryClient } from "@/lib/query";
import type { Attachment, BudgetState, ConversationDetail, Message, MessageMeta, Mode, Privacy, Routing, Strategy } from "@/lib/types";

export const INCOGNITO = "incognito";

export interface Live {
  text: string;
  routing: Routing | null;
  notes: string[];
  files: Attachment[];
  /** Une image est en cours de création. */
  painting: boolean;
  searching: string;
  /** Le modèle réfléchit avant d'écrire. */
  thinking: boolean;
  controller: AbortController;
  accepted: boolean;
}
export interface Failure {
  code: string;
  message: string;
  alternative?: { id: string; name: string } | null;
  /** Service en ligne qui peut répondre à la place du PC, si l'utilisateur l'accepte. */
  online?: string;
  onlineName?: string;
  /** Question à renvoyer. `accepted` : le serveur l'a déjà enregistrée, il suffit de la reprendre. */
  content: string;
  options: SendOptions;
  accepted: boolean;
}
/** Réglages de la prochaine conversation, avant son premier message. */
export interface Draft {
  privacy: Privacy;
  mode: Mode;
  strategy: Strategy;
  forced_model: string | null;
  project_id: string | null;
}
export interface IncognitoFile {
  name: string;
  kind: string;
  text?: string;
  mime?: string;
  data_b64?: string;
}
interface Incognito {
  messages: Message[];
  files: IncognitoFile[];
  mode: Extract<Mode, "chat" | "auto">;
  strategy: Strategy;
  forced_model: string | null;
}
interface ChatState {
  live: Record<string, Live>;
  failures: Record<string, Failure | undefined>;
  budget: BudgetState | null;
  draft: Draft | null;
  setDraft: (draft: Draft | null) => void;
  incognito: Incognito;
  setIncognito: (patch: Partial<Incognito>) => void;
  send: (id: string, content: string, options?: SendOptions) => Promise<void>;
  sendIncognito: (content: string, options?: Pick<SendOptions, "retry" | "confirm_over_budget" | "online">) => Promise<void>;
  /** Reprend la question qui a échoué, en l'envoyant de nouveau seulement si le serveur ne l'a jamais reçue. */
  retry: (id: string, agreed?: Pick<SendOptions, "confirm_over_budget" | "online">) => Promise<void>;
  stop: (id: string) => void;
  clearFailure: (id: string) => void;
  /** Dernier fichier reçu par conversation, gardé jusqu'à ce que l'écran l'ait vu, même si la réponse est déjà finie. */
  arrived: Record<string, Attachment | undefined>;
  see: (id: string) => void;
  clearIncognito: () => void;
  reset: () => void;
}
export interface SendOptions {
  document_ids?: string[];
  attachments?: Message["attachments"];
  retry?: boolean;
  confirm_over_budget?: boolean;
  /** Service en ligne accepté pour cette réponse, quand le modèle du PC ne peut pas répondre. */
  online?: string;
}

const emptyIncognito = (): Incognito => ({ messages: [], files: [], mode: "auto", strategy: "balanced", forced_model: null });

export const localMessage = (role: Message["role"], content: string, extra: Partial<Message> = {}): Message => ({
  id: `local-${crypto.randomUUID()}`,
  role,
  content,
  status: "complete",
  attachments: [],
  meta: {},
  created_at: new Date().toISOString(),
  ...extra,
});

function lastQuestion(id: string): string {
  const c = queryClient.getQueryData<ConversationDetail>(["conversation", id]);
  return c?.messages.findLast((m) => m.role === "user")?.content ?? "";
}

export const useChat = create<ChatState>((set, get) => {
  const patchLive = (id: string, patch: Partial<Live>) => {
    const live = get().live[id];
    if (live) set({ live: { ...get().live, [id]: { ...live, ...patch } } });
  };
  const finish = (id: string) => {
    const live = { ...get().live };
    delete live[id];
    set({ live });
  };
  const fail = (id: string, e: unknown, content: string, options: SendOptions) => {
    const request = { content, options, accepted: options.retry || (get().live[id]?.accepted ?? false) };
    const failure: Failure =
      e instanceof ApiError
        ? { ...request, code: e.code, message: e.message, alternative: e.details.alternative as Failure["alternative"], online: e.details.online as string | undefined, onlineName: e.details.online_name as string | undefined }
        : { ...request, code: "erreur", message: t("Une erreur inattendue est survenue.") };
    set({ failures: { ...get().failures, [id]: failure } });
  };

  /** Lit le flux commun aux deux types de conversation. Renvoie la réponse finale, ou null si interrompue. */
  async function consume(id: string, path: string, body: unknown): Promise<{ text: string; meta: MessageMeta; files: Attachment[] } | null> {
    const controller = new AbortController();
    set({
      live: { ...get().live, [id]: { text: "", routing: null, notes: [], files: [], painting: false, searching: "", thinking: false, controller, accepted: false } },
      failures: { ...get().failures, [id]: undefined },
    });
    let text = "";
    let files: Attachment[] = [];
    for await (const { event, data } of stream(path, body, controller.signal)) {
      const notes = get().live[id]?.notes ?? [];
      if (event === "file") {
        files = [...files.filter((f) => f.name !== (data as Attachment).name), data as Attachment];
        patchLive(id, { files, painting: false });
        set({ arrived: { ...get().arrived, [id]: data as Attachment } });
      } else if (event === "painting") {
        patchLive(id, { painting: true });
      } else if (event === "search") {
        patchLive(id, { searching: (data as { query: string }).query });
      } else if (event === "delta") {
        text += (data as { text: string }).text;
        patchLive(id, { text, painting: false, searching: "", thinking: false });
      } else if (event === "thinking") {
        patchLive(id, { thinking: true });
      } else if (event === "routing") patchLive(id, { routing: data as Routing });
      else if (event === "memory")
        patchLive(id, { notes: [...notes, t("{n} souvenir(s) consulté(s)", { n: (data as { count: number }).count })] });
      else if (event === "building")
        patchLive(id, { notes: [...notes, t("Aira construit la page, cela peut prendre une minute")] });
      else if (event === "summarizing")
        patchLive(id, { notes: [...notes, t("Aira résume le début de la conversation")] });
      else if (event === "sources")
        patchLive(id, { searching: "", notes: [...notes, t("{n} source(s) Web", { n: (data as { urls: string[] }).urls.length })] });
      else if (event === "escalation") {
        const e = data as { reason: string; from: string; routing: Routing; text?: string };
        text = e.text ?? "";
        patchLive(id, { text, thinking: false, routing: e.routing, notes: [...notes, t("{model} remplacé : {reason}", { model: e.from, reason: e.reason })] });
      } else if (event === "message") {
        patchLive(id, { accepted: true });
        void queryClient.invalidateQueries({ queryKey: ["conversations"] });
      } else if (event === "error") {
        const e = data as { code: string; message: string; details: Record<string, unknown> };
        throw new ApiError(400, e.code, e.message, e.details);
      } else if (event === "done") {
        const d = data as { meta: MessageMeta; budget: BudgetState };
        set({ budget: d.budget });
        return { text, meta: d.meta, files };
      }
    }
    return null;
  }

  return {
    live: {},
    failures: {},
    budget: null,
    draft: null,
    setDraft: (draft) => set({ draft }),
    incognito: emptyIncognito(),
    setIncognito: (patch) => set({ incognito: { ...get().incognito, ...patch } }),
    arrived: {},
    see: (id) => set({ arrived: { ...get().arrived, [id]: undefined } }),
    clearFailure: (id) => set({ failures: { ...get().failures, [id]: undefined } }),
    retry: (id, agreed = {}) => {
      const failure = get().failures[id];
      if (id === INCOGNITO) return get().sendIncognito("", { retry: true, ...agreed });
      const known = failure && !failure.accepted;
      return known
        ? get().send(id, failure.content, { ...failure.options, ...agreed })
        : get().send(id, failure?.content || lastQuestion(id), { retry: true, ...agreed });
    },
    stop: (id) => get().live[id]?.controller.abort(),

    send: async (id, content, options = {}) => {
      if (get().live[id]) return;
      const { attachments = [], ...rest } = options;
      const key = ["conversation", id];
      queryClient.setQueryData<ConversationDetail>(key, (c) => {
        if (!c) return c;
        if (!options.retry) {
          // Un envoi resté local après une coupure est remplacé, pas doublé.
          const saved = c.messages.filter((m) => !m.id.startsWith("local-"));
          return { ...c, messages: [...saved, localMessage("user", content, { attachments })] };
        }
        const last = c.messages.findLastIndex((m) => m.role === "user");
        return { ...c, messages: c.messages.slice(0, last + 1) };
      });
      try {
        await consume(id, `/conversations/${id}/messages`, { content, ...rest });
      } catch (e) {
        if (!get().live[id]?.controller.signal.aborted) fail(id, e, content, options);
        // Le serveur enregistre la réponse partielle juste après la coupure.
        else await new Promise((done) => setTimeout(done, 500));
      } finally {
        await queryClient.invalidateQueries({ queryKey: key });
        finish(id);
        for (const k of ["conversations", "usage", "alerts", "missions"]) void queryClient.invalidateQueries({ queryKey: [k] });
      }
    },

    sendIncognito: async (content, options = {}) => {
      if (get().live[INCOGNITO]) return;
      let { messages } = get().incognito;
      if (options.retry) {
        const last = messages.findLastIndex((m) => m.role === "user");
        content = messages[last]?.content ?? content;
        messages = messages.slice(0, last);
      }
      const history = messages.filter((m) => m.content).map(({ role, content }) => ({ role, content }));
      const shown = [...messages, localMessage("user", content)];
      get().setIncognito({ messages: shown });
      const { files, mode, strategy, forced_model } = get().incognito;
      const session = shown[0]?.id;
      const append = (m: Message) => {
        // La session a pu être effacée pendant la réponse : ne rien y remettre.
        if (get().incognito.messages[0]?.id === session) get().setIncognito({ messages: [...get().incognito.messages, m] });
      };
      try {
        const result = await consume(INCOGNITO, "/incognito/messages", {
          content,
          history,
          texts: files.filter((f) => f.text).map((f) => ({ name: f.name, text: f.text })),
          images: files.filter((f) => f.data_b64).map((f) => ({ mime: f.mime, data_b64: f.data_b64 })),
          operating_mode: mode,
          strategy,
          forced_model,
          confirm_over_budget: options.confirm_over_budget ?? false,
          ...(options.online && { online: options.online }),
        });
        if (result) append(localMessage("assistant", result.text, { meta: result.meta, attachments: result.files }));
      } catch (e) {
        const live = get().live[INCOGNITO];
        if (live?.controller.signal.aborted) {
          if (live.text || live.files.length) append(localMessage("assistant", live.text, { attachments: live.files, status: "interrupted", meta: { routing: live.routing } }));
        } else fail(INCOGNITO, e, content, options);
      } finally {
        finish(INCOGNITO);
        void queryClient.invalidateQueries({ queryKey: ["usage"] });
      }
    },

    clearIncognito: () => {
      get().live[INCOGNITO]?.controller.abort();
      set({ incognito: emptyIncognito(), failures: { ...get().failures, [INCOGNITO]: undefined } });
    },
    reset: () => {
      for (const l of Object.values(get().live)) l.controller.abort();
      set({ live: {}, failures: {}, arrived: {}, budget: null, draft: null, incognito: emptyIncognito() });
    },
  };
});
