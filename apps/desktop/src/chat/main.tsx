import "@fontsource-variable/inter";
import "@fontsource-variable/outfit";
import { createRoot } from "react-dom/client";
import type { Bridge } from "../shared/types";
import { App } from "./App";
import "./chat.css";

declare global {
  interface Window {
    oria: Bridge;
  }
}
createRoot(document.getElementById("root")!).render(<App />);
