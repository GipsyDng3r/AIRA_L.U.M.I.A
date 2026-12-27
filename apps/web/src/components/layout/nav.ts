import { Bot, Brain, ChartColumn, Cpu, History, Library, Plug, Settings, SquarePen, Target } from "lucide-react";
import { t } from "@/i18n";

export const nav = [
  { to: "/", label: t("Nouvelle conversation"), icon: SquarePen },
  { to: "/historique", label: t("Historique"), icon: History },
  { to: "/agents", label: t("Agents"), icon: Bot },
  { to: "/missions", label: t("Missions"), icon: Target },
  { to: "/memoire", label: t("Mémoire"), icon: Brain },
  { to: "/documents", label: t("Bibliothèque documentaire"), icon: Library },
  { to: "/modeles", label: t("Modèles IA"), icon: Cpu },
  { to: "/outils", label: t("Outils et intégrations"), icon: Plug },
  { to: "/couts", label: t("Statistiques et coûts"), icon: ChartColumn },
  { to: "/parametres", label: t("Paramètres"), icon: Settings },
];
