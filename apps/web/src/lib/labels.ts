import type { Tone } from "@/components/ui/display";
import { t } from "@/i18n";
import type { Approval, MissionStatus, Mode, Privacy, Strategy, Task } from "./types";

export const modes: { id: Mode; label: string; hint: string }[] = [
  { id: "chat", label: t("Chat rapide"), hint: t("Réponse directe, sans routage avancé vers des outils.") },
  { id: "auto", label: t("Automatique"), hint: t("Aira analyse la demande et choisit le modèle.") },
  { id: "agent", label: t("Agent"), hint: t("Un agent utilise les outils que tu as autorisés.") },
  { id: "mission", label: t("Mission autonome"), hint: t("Plan, plusieurs agents, vérification et rapport.") },
];
export const strategies: { id: Strategy; label: string; hint: string }[] = [
  { id: "economy", label: t("Économique"), hint: t("Le modèle suffisant le moins cher.") },
  { id: "balanced", label: t("Équilibrée"), hint: t("Compromis entre qualité et coût.") },
  { id: "quality", label: t("Qualité"), hint: t("Le meilleur modèle dans la limite du budget.") },
];
export const privacies: { id: Privacy; label: string; hint: string }[] = [
  { id: "memory", label: t("Mémoire"), hint: t("Conversation enregistrée, souvenirs utiles consultés.") },
  { id: "incognito", label: t("Incognito"), hint: t("Rien n'est enregistré par Aira, sauf le coût.") },
  { id: "local", label: t("100 % local"), hint: t("Modèles de ton serveur uniquement, aucun appel externe.") },
];
export const categories: Record<string, string> = {
  personnelle: t("Personnelle"),
  technique: t("Technique"),
  projets: t("Projets"),
  conversationnelle: t("Conversationnelle"),
  agentique: t("Agentique"),
  preferences: t("Préférences"),
  logiciels: t("Logiciels du PC"),
  competences: t("Compétences d'Aira"),
};
export const agentLabels: Record<string, string> = {
  orchestrateur: t("Orchestrateur"),
  planificateur: t("Planificateur"),
  recherche: t("Recherche"),
  developpeur: t("Développeur"),
  analyste: t("Analyste"),
  verificateur: t("Vérificateur"),
  utilisateur: t("Toi"),
  assistant: t("Conversation"),
  resume: t("Résumé des conversations"),
};
export const missionStatus: Record<MissionStatus, { label: string; tone: Tone }> = {
  queued: { label: t("En file d'attente"), tone: "neutral" },
  running: { label: t("En cours"), tone: "primary" },
  awaiting_plan: { label: t("Plan à valider"), tone: "warn" },
  awaiting_approval: { label: t("Action à valider"), tone: "warn" },
  paused: { label: t("Suspendue"), tone: "warn" },
  completed: { label: t("Terminée"), tone: "good" },
  failed: { label: t("Échec"), tone: "danger" },
  cancelled: { label: t("Annulée"), tone: "neutral" },
};
export const taskStatus: Record<Task["status"], { label: string; tone: Tone }> = {
  pending: { label: t("À faire"), tone: "neutral" },
  running: { label: t("En cours"), tone: "primary" },
  done: { label: t("Vérifiée"), tone: "good" },
  unverified: { label: t("Non vérifiée"), tone: "warn" },
  non_compliant: { label: t("Non conforme"), tone: "danger" },
};
export const risks: Record<Approval["risk"], { label: string; tone: Tone }> = {
  low: { label: t("Risque faible"), tone: "neutral" },
  medium: { label: t("Risque moyen"), tone: "warn" },
  high: { label: t("Risque élevé"), tone: "danger" },
};
export const providerLabels: Record<string, string> = {
  openrouter: "OpenRouter",
  onemin: "1minAI",
  mistral: "Mistral",
  anthropic: "Anthropic",
  openai: "OpenAI",
  gemini: "Google Gemini",
  ollama: "Ollama",
};
export const scopes: Record<string, string> = {
  monthly: t("Ce mois-ci"),
  daily: t("Aujourd'hui"),
  conversation: t("Cette conversation"),
  mission: t("Cette mission"),
};
export const isFinal = (s: MissionStatus) => s === "completed" || s === "failed" || s === "cancelled";
