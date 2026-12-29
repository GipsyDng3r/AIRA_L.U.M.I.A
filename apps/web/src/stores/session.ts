import { create } from "zustand";
import { authStatus, initServer, isOffline, openLink, refreshSession, setServer, setSignedOutHandler, signOut, takeLink, type Link } from "@/lib/api";
import type { User } from "@/lib/types";
import { queryClient } from "@/lib/query";
import { useChat } from "./chat";

type Phase = "loading" | "link" | "server" | "offline" | "signed-out" | "ready";

interface SessionState {
  phase: Phase;
  user: User | null;
  /** Lien du compagnon vers un serveur que ce navigateur ne connaît pas : à confirmer. */
  link: Link | null;
  start: () => Promise<void>;
  follow: () => Promise<void>;
  enter: (user: User) => void;
  setUser: (user: User) => void;
  leave: () => Promise<void>;
  changeServer: () => void;
}

/** Efface de la mémoire vive tout ce qui appartient au compte précédent. */
function forget() {
  queryClient.clear();
  useChat.getState().reset();
}

export const useSession = create<SessionState>((set, get) => ({
  phase: "loading",
  user: null,
  link: null,
  start: async () => {
    const link = takeLink();
    set({ phase: "loading", link: null });
    const known = await initServer();
    // Un lien piégé ne doit pas brancher ce navigateur sur un autre serveur sans que cela se voie.
    if (link && link.server !== known) return set({ phase: "link", link });
    if (!known) return set({ phase: "server" });
    try {
      const user = await refreshSession();
      if (user) return set({ phase: "ready", user });
      if (link) {
        try {
          return set({ phase: "ready", user: await openLink(link.code) });
        } catch (e) {
          if (isOffline(e)) throw e; // sinon, code expiré : connexion habituelle
        }
      }
      await authStatus();
      set({ phase: "signed-out", user: null });
    } catch (e) {
      set({ phase: isOffline(e) ? "offline" : "signed-out" });
    }
  },
  follow: async () => {
    const { link } = get();
    if (!link) return;
    await setServer(link.server);
    set({ link: null });
    try {
      const user = await openLink(link.code);
      forget();
      set({ phase: "ready", user });
    } catch {
      set({ phase: "signed-out", user: null });
    }
  },
  enter: (user) => {
    forget();
    set({ phase: "ready", user });
  },
  setUser: (user) => set({ user }),
  leave: async () => {
    await signOut();
    forget();
    set({ phase: "signed-out", user: null });
  },
  changeServer: () => set({ phase: "server" }),
}));

setSignedOutHandler(() => {
  forget();
  useSession.setState({ phase: "signed-out", user: null });
});
