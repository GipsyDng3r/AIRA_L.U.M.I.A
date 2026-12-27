import { QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactElement } from "react";
import { MemoryRouter } from "react-router";
import { beforeEach, expect, it, vi } from "vitest";
import { api } from "@/lib/api";
import { queryClient } from "@/lib/query";
import type { Approval } from "@/lib/types";
import { costText } from "./chat/MessageView";
import { Composer } from "./chat/Composer";
import { Markdown } from "./chat/Markdown";
import { PrivacyPicker } from "./chat/pickers";
import { niceMax } from "./CostChart";
import { ApprovalCard } from "./MissionCard";

const show = (ui: ReactElement) => render(<QueryClientProvider client={queryClient}><MemoryRouter>{ui}</MemoryRouter></QueryClientProvider>);
beforeEach(() => queryClient.clear());

it("ne confond jamais coût estimé, confirmé et inconnu", () => {
  expect(costText(0.5, "confirmed")).toMatch(/confirmé/);
  expect(costText(0.5, "estimated")).toMatch(/estimé/);
  expect(costText(null, "unknown")).toBe("coût inconnu");
  expect(costText(0, "local")).toMatch(/local/);
});

it("n'exécute ni HTML, ni lien javascript, ni image distante venus d'un modèle", () => {
  const { container } = show(<Markdown>{'<img src=x onerror=alert(1)> [clic](javascript:alert(1)) ![p](https://traceur.example/p.png)'}</Markdown>);
  expect(container.querySelector("img, script")).toBeNull();
  for (const a of container.querySelectorAll("a")) expect(a.getAttribute("href") ?? "").not.toMatch(/^javascript/);
});

it("une demande de validation montre les paramètres exacts, puis transmet la décision", async () => {
  vi.spyOn(api, "get").mockResolvedValue([]);
  const post = vi.spyOn(api, "post").mockResolvedValue({});
  const approval: Approval = { id: "a1", mission_id: "m", kind: "tool", tool: "email_send", risk: "high", status: "pending", args: { to: "ada@example.com", body: "Bonjour" } };
  show(<ApprovalCard approval={approval} />);
  expect(screen.getByText("ada@example.com")).toBeVisible();
  expect(screen.getByText("Risque élevé")).toBeVisible();
  await userEvent.type(screen.getByLabelText(/Consigne/), "Non");
  await userEvent.click(screen.getByRole("button", { name: "Refuser" }));
  expect(post).toHaveBeenCalledWith("/approvals/a1", { approve: false, note: "Non" });
});

it("le mode local n'est pas proposé quand aucun modèle local ne répond", async () => {
  vi.spyOn(api, "get").mockResolvedValue({ local: { ready: false, reason: "Ollama n'est pas configuré", models: [] } });
  show(<PrivacyPicker value="memory" onChange={() => {}} />);
  await userEvent.click(screen.getByRole("button", { name: /Confidentialité/ }));
  expect(await screen.findByText("Ollama n'est pas configuré")).toBeVisible();
  expect(screen.getByRole("button", { name: /100 % local/ })).toBeDisabled();
});

it("rend le texte et le fichier quand l'envoi n'a pas pu commencer", async () => {
  const onSend = vi.fn().mockResolvedValue(false);
  show(<Composer running={false} localOnly={false} maxFiles={5} onSend={onSend} onStop={() => {}}>{null}</Composer>);
  await userEvent.type(screen.getByLabelText("Ta demande"), "Bonjour");
  await userEvent.click(screen.getByRole("button", { name: "Envoyer" }));
  await waitFor(() => expect(screen.getByLabelText("Ta demande")).toHaveValue("Bonjour"));
  expect(onSend).toHaveBeenCalledWith("Bonjour", []);
});

it("choisit un haut d'axe rond", () => {
  expect([0, 0.0084, 0.03, 7, 120].map(niceMax).map((n) => Number(n.toPrecision(3)))).toEqual([1, 0.01, 0.05, 10, 200]);
});
