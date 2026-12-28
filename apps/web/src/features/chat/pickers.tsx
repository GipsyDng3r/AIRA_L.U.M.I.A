import { Brain, Check, ChevronDown, Cpu, EyeOff, HardDrive, SlidersHorizontal } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Link } from "react-router";
import { Input } from "@/components/ui/form";
import { Popover } from "@/components/ui/overlay";
import { t } from "@/i18n";
import { useGet } from "@/lib/hooks";
import { modes, privacies, providerLabels, strategies } from "@/lib/labels";
import type { Mode, Model, Privacy, PrivacyStatus, Strategy } from "@/lib/types";
import { cn } from "@/lib/utils";

const trigger = (icon: ReactNode, name: string, value: string, tone?: string) => (
  <button type="button" aria-label={`${name} : ${value}`} className={cn("inline-flex h-8 max-w-44 shrink-0 items-center gap-1.5 rounded-lg px-2 text-[13px] text-muted transition-colors hover:bg-raised hover:text-foreground [&_svg]:size-3.5 [&_svg]:shrink-0", tone)}>
    {icon}
    <span className="truncate">{value}</span>
    <ChevronDown aria-hidden />
  </button>
);

function Option({ selected, label, hint, disabled, onSelect }: { selected: boolean; label: string; hint?: ReactNode; disabled?: boolean; onSelect: () => void }) {
  return (
    <button type="button" aria-pressed={selected} disabled={disabled} onClick={onSelect} className="flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm hover:bg-raised disabled:opacity-50">
      <Check className={cn("mt-0.5 size-4 shrink-0 text-primary", !selected && "invisible")} aria-hidden />
      <span className="min-w-0 flex-1">
        <span className="block font-medium break-words">{label}</span>
        {hint && <span className="block text-[13px] text-muted">{hint}</span>}
      </span>
    </button>
  );
}
const Heading = ({ children }: { children: ReactNode }) => <h3 className="px-2.5 pt-2 pb-1 text-xs font-medium text-muted">{children}</h3>;

export function ModePicker({ mode, strategy, incognito, onChange }: { mode: Mode; strategy: Strategy; incognito: boolean; onChange: (p: { mode?: Mode; strategy?: Strategy }) => void }) {
  return (
    <Popover trigger={trigger(<SlidersHorizontal aria-hidden />, t("Mode"), modes.find((m) => m.id === mode)?.label ?? mode)}>
      <Heading>{t("Mode")}</Heading>
      {modes.map((m) => {
        const blocked = incognito && (m.id === "agent" || m.id === "mission");
        return <Option key={m.id} selected={m.id === mode} label={m.label} hint={blocked ? t("Indisponible en incognito : une mission doit être enregistrée.") : m.hint} disabled={blocked} onSelect={() => onChange({ mode: m.id })} />;
      })}
      <Heading>{t("Stratégie de coût")}</Heading>
      {strategies.map((s) => <Option key={s.id} selected={s.id === strategy} label={s.label} hint={s.hint} onSelect={() => onChange({ strategy: s.id })} />)}
    </Popover>
  );
}

const million = (v: number) => (v < 1 ? v.toFixed(2) : v.toFixed(v < 10 ? 1 : 0)).replace(".", ",");
export function priceText(m: Model): string {
  if (m.is_local) return t("Local, gratuit");
  if (m.input_per_million == null || m.output_per_million == null) return t("Tarif inconnu");
  if (!m.input_per_million && !m.output_per_million) return t("Gratuit");
  if (m.provider === "onemin") return t("Payé en crédits 1minAI, équivalent à {a} $ lus, {b} $ écrits par million de tokens", { a: million(m.input_per_million), b: million(m.output_per_million) });
  return t("{a} $ lus, {b} $ écrits par million de tokens", { a: million(m.input_per_million), b: million(m.output_per_million) });
}

export interface ModelList {
  items: Model[];
  local_ready: boolean;
  age_minutes: number | null;
}
export const useModels = () => useGet<ModelList>(["models"], "/models");
const SHOWN = 40;

export function ModelPicker({ value, localOnly, onChange }: { value: string | null; localOnly: boolean; onChange: (id: string | null) => void }) {
  const models = useModels();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const usable = (models.data?.items ?? []).filter((m) => m.enabled && (!localOnly || m.is_local));
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const found = usable.filter((m) => words.every((w) => `${m.name} ${m.id}`.toLowerCase().includes(w)));
  const current = models.data?.items.find((m) => m.id === value);
  const choose = (id: string | null) => {
    onChange(id);
    setOpen(false);
  };
  return (
    <Popover open={open} onOpenChange={setOpen} trigger={trigger(<Cpu aria-hidden />, t("Modèle"), value ? (current?.name ?? value) : t("Choix automatique"))}>
      <div className="p-1"><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("Chercher un modèle")} aria-label={t("Chercher un modèle")} /></div>
      {!q && <Option selected={!value} label={t("Choix automatique")} hint={t("Le routeur choisit et explique son choix.")} onSelect={() => choose(null)} />}
      {found.slice(0, SHOWN).map((m) => (
        <Option key={m.id} selected={m.id === value} label={m.name} hint={`${providerLabels[m.provider] ?? m.provider}. ${priceText(m)}`} onSelect={() => choose(m.id)} />
      ))}
      {found.length > SHOWN && <p className="px-2.5 py-2 text-[13px] text-muted">{t("{n} autres modèles : précise ta recherche.", { n: found.length - SHOWN })}</p>}
      {models.data && !found.length && (
        <p className="px-2.5 py-3 text-sm text-muted">
          {usable.length ? t("Aucun modèle ne correspond.") : <>{t("Aucun modèle disponible.")} <Link to="/modeles" className="text-secondary underline">{t("Configurer")}</Link></>}
        </p>
      )}
    </Popover>
  );
}

const privacyIcon = { memory: <Brain aria-hidden />, incognito: <EyeOff aria-hidden />, local: <HardDrive aria-hidden /> };
export function PrivacyPicker({ value, locked, onChange }: { value: Privacy; locked?: Partial<Record<Privacy, string>>; onChange: (p: Privacy) => void }) {
  const status = useGet<PrivacyStatus>(["privacy"], "/privacy/status");
  const local = status.data?.local;
  return (
    <Popover trigger={trigger(privacyIcon[value], t("Confidentialité"), privacies.find((p) => p.id === value)!.label, value === "memory" ? "" : "text-primary")}>
      <Heading>{t("Confidentialité")}</Heading>
      {privacies.map((p) => {
        const unavailable = p.id === "local" && !local?.ready ? (local?.reason ?? t("Vérification en cours.")) : undefined;
        const blocked = p.id !== value ? (locked?.[p.id] ?? unavailable) : undefined;
        return <Option key={p.id} selected={p.id === value} label={p.label} hint={blocked ?? p.hint} disabled={!!blocked} onSelect={() => onChange(p.id)} />;
      })}
    </Popover>
  );
}
