import { create } from "zustand";
import { setSystemBars, storage } from "@/lib/platform";

export type Theme = "dark" | "light" | "system";
export interface Toast {
  id: number;
  text: string;
  tone: "info" | "error" | "good";
}
interface UiState {
  theme: Theme;
  toasts: Toast[];
  sidebarOpen: boolean;
  setTheme: (t: Theme) => void;
  setSidebar: (open: boolean) => void;
  toast: (text: string, tone?: Toast["tone"]) => void;
  dismiss: (id: number) => void;
}

const media = window.matchMedia("(prefers-color-scheme: light)");
export function applyTheme(theme: Theme) {
  const light = theme === "light" || (theme === "system" && media.matches);
  document.documentElement.classList.toggle("dark", !light);
  setSystemBars(light);
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", light ? "#f3f2fa" : "#0a0a18");
}

let toastId = 0;
export const useUi = create<UiState>((set, get) => ({
  theme: "dark",
  toasts: [],
  sidebarOpen: false,
  setTheme: (theme) => {
    applyTheme(theme);
    void storage.set("aira.theme", theme);
    set({ theme });
  },
  setSidebar: (sidebarOpen) => set({ sidebarOpen }),
  toast: (text, tone = "info") => {
    const id = ++toastId;
    set({ toasts: [...get().toasts.slice(-3), { id, text, tone }] });
    setTimeout(() => get().dismiss(id), tone === "error" ? 8000 : 4000);
  },
  dismiss: (id) => set({ toasts: get().toasts.filter((x) => x.id !== id) }),
}));

export async function initTheme() {
  const saved = (await storage.get("aira.theme")) as Theme | null;
  const theme = saved ?? "dark";
  applyTheme(theme);
  useUi.setState({ theme });
  media.addEventListener("change", () => applyTheme(useUi.getState().theme));
}

export const toastError = (e: unknown) => useUi.getState().toast(e instanceof Error ? e.message : String(e), "error");
