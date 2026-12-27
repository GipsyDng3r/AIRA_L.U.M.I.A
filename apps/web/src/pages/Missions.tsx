import { Plus } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { Page } from "@/components/layout/Shell";
import { Button } from "@/components/ui/button";
import { Badge, Empty, Load } from "@/components/ui/display";
import { Field, Input, Select, SwitchRow, Textarea } from "@/components/ui/form";
import { Dialog } from "@/components/ui/overlay";
import { ModelPicker } from "@/features/chat/pickers";
import { parseUsd } from "@/features/ConversationMenu";
import { ApprovalCard } from "@/features/MissionCard";
import { money, t, when } from "@/i18n";
import { api } from "@/lib/api";
import { useAct, useGet } from "@/lib/hooks";
import { missionStatus, strategies } from "@/lib/labels";
import type { Approval, Limits, Mission, PrivacyStatus, Project, Strategy } from "@/lib/types";
import { useSession } from "@/stores/session";

export const defaultLimits: Limits = { max_steps: 60, max_model_calls: 40, timeout_seconds: 1800, max_corrections: 2 };

export function LimitFields({ limits, onChange }: { limits: Limits; onChange: (l: Limits) => void }) {
  const input = (key: keyof Limits, label: string, min: number, max: number, scale = 1) => (
    <Field label={label}>
      <Input type="number" min={min} max={max} required value={limits[key] / scale} onChange={(e) => onChange({ ...limits, [key]: Number(e.target.value) * scale })} />
    </Field>
  );
  return (
    <div className="grid grid-cols-2 gap-3">
      {input("max_steps", t("Étapes au maximum"), 3, 300)}
      {input("max_model_calls", t("Appels de modèle au maximum"), 2, 200)}
      {input("timeout_seconds", t("Durée maximale, en minutes"), 1, 240, 60)}
      {input("max_corrections", t("Corrections par tâche"), 0, 4)}
    </div>
  );
}

function NewMission({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate();
  const settings = useSession((s) => s.user!.settings);
  const projects = useGet<Project[]>(["projects"], "/projects");
  const privacy = useGet<PrivacyStatus>(["privacy"], "/privacy/status");
  const [objective, setObjective] = useState("");
  const [strategy, setStrategy] = useState<Strategy>(settings.default_strategy);
  const [local, setLocal] = useState(false);
  const [validate, setValidate] = useState(true);
  const [project, setProject] = useState("");
  const [budget, setBudget] = useState("");
  const [model, setModel] = useState<string | null>(null);
  const [limits, setLimits] = useState(defaultLimits);
  const create = useAct(
    () => api.post<Mission>("/missions", {
      objective, strategy, limits, forced_model: model, privacy_mode: local ? "local" : "memory",
      require_plan_approval: validate, project_id: project || null, budget_usd: parseUsd(budget),
    }),
    ["missions"],
  );
  return (
    <Dialog open onOpenChange={onClose} title={t("Nouvelle mission")} description={t("Décris le résultat attendu. Les agents préparent un plan, l'exécutent, le vérifient et rédigent un rapport.")} footer={
      <Button type="submit" form="mission" busy={create.isPending} disabled={objective.trim().length < 5}>{t("Lancer la mission")}</Button>
    }>
      <form id="mission" className="space-y-4" onSubmit={(e) => {
        e.preventDefault();
        create.mutate(undefined, { onSuccess: (m) => void navigate(`/missions/${m.id}`) });
      }}>
        <Field label={t("Objectif")}><Textarea value={objective} onChange={(e) => setObjective(e.target.value)} maxLength={20000} className="min-h-32" autoFocus /></Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t("Stratégie de coût")}>
            <Select value={strategy} onChange={(e) => setStrategy(e.target.value as Strategy)}>{strategies.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}</Select>
          </Field>
          <Field label={t("Budget, en dollars")}><Input value={budget} onChange={(e) => setBudget(e.target.value)} inputMode="decimal" pattern="[0-9]+([.,][0-9]+)?" placeholder={t("Budget général")} /></Field>
        </div>
        <Field label={t("Projet")}>
          <Select value={project} onChange={(e) => setProject(e.target.value)}>
            <option value="">{t("Aucun projet")}</option>
            {projects.data?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </Select>
        </Field>
        <div className="divide-y divide-border border-y border-border">
          <SwitchRow label={t("Valider le plan avant l'exécution")} hint={t("Les actions sensibles demandent ton accord dans tous les cas.")} checked={validate} onCheckedChange={setValidate} />
          <SwitchRow label={t("100 % local")} hint={privacy.data?.local.ready === false ? privacy.data.local.reason : t("Aucun appel externe, donc pas de recherche sur le Web.")} disabled={!privacy.data?.local.ready} checked={local} onCheckedChange={(v) => {
            setLocal(v);
            setModel(null);
          }} />
        </div>
        <details>
          <summary className="text-sm font-medium">{t("Modèle et limites")}</summary>
          <div className="mt-3 space-y-3">
            <ModelPicker value={model} localOnly={local} onChange={setModel} />
            <LimitFields limits={limits} onChange={setLimits} />
          </div>
        </details>
      </form>
    </Dialog>
  );
}

export default function Missions() {
  const [params, setParams] = useSearchParams();
  const creating = params.has("nouvelle");
  const missions = useGet<Mission[]>(["missions"], "/missions", { refetchInterval: 5_000 });
  const approvals = useGet<Approval[]>(["approvals"], "/approvals", { refetchInterval: 5_000 });
  const open = () => setParams({ nouvelle: "1" });
  return (
    <Page title={t("Missions")} description={t("Les missions continuent sur le serveur même si tu fermes l'application.")} action={<Button onClick={open}><Plus />{t("Nouvelle mission")}</Button>}>
      {!!approvals.data?.length && (
        <section className="space-y-3">
          <h2 className="font-semibold">{t("En attente de ton accord")}</h2>
          {approvals.data.map((a) => <ApprovalCard key={a.id} approval={a} showMission />)}
        </section>
      )}
      <Load query={missions}>
        {(list) => list.length ? (
          <ul className="panel divide-y divide-border rounded-xl">
            {list.map((m) => (
              <li key={m.id}>
                <Link to={`/missions/${m.id}`} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 hover:bg-raised/50">
                  <span className="min-w-0 flex-1 basis-60 truncate font-medium">{m.title}</span>
                  <Badge tone={missionStatus[m.status].tone}>{missionStatus[m.status].label}</Badge>
                  <span className="text-[13px] text-muted tabular-nums">{money(m.spent_usd)}</span>
                  <span className="text-[13px] text-muted">{when(m.created_at)}</span>
                </Link>
              </li>
            ))}
          </ul>
        ) : <Empty mood="joie" title={t("Aucune mission")} action={<Button onClick={open}>{t("Créer une mission")}</Button>}>{t("Une mission découpe un objectif en tâches confiées à plusieurs agents : recherche, développement, analyse, vérification.")}</Empty>}
      </Load>
      {creating && <NewMission onClose={() => setParams({})} />}
    </Page>
  );
}
