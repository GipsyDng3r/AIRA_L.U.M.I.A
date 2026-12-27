import { create } from "zustand";
import { authStatus, initServer, isOffline, refreshSession, setSignedOutHandler, signOut } from "@/lib/api";
import type { User } from "@/lib/types";
import { queryClient } from "@/lib/query";
import { useChat } from "./chat";

type Phase = "loading" | "server" | "offline" | "signed-out" | "ready";

interface SessionState {
  phase: Phase;
  user: User | null;
  start: () => Promise<void>;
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

export const useSession = create<SessionState>((set) => ({
  phase: "loading",
  user: null,
  start: async () => {
    set({ phase: "loading" });
    if (!(await initServer())) return set({ phase: "server" });
    try {
      const user = await refreshSession();
      if (user) return set({ phase: "ready", user });
      await authStatus();
      set({ phase: "signed-out", user: null });
    } catch (e) {
      set({ phase: isOffline(e) ? "offline" : "signed-out" });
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
