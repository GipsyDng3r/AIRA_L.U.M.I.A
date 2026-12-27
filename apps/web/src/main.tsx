import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { handleBackButton } from "@/lib/platform";
import { initTheme } from "@/stores/ui";
import { App } from "./App";
import "./index.css";

void initTheme();
handleBackButton();
createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
