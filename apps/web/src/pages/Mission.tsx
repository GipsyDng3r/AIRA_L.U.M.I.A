import { ArrowLeft, Download, FileText, Pause, Play, Settings2, Square, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { Face } from "@/components/Oria";
import { Page } from "@/components/layout/Shell";
import { Button, IconButton } from "@/components/ui/button";
import { Badge, Load, Notice, Section } from "@/components/ui/display";
import { Field, Input } from "@/components/ui/form";
import { Confirm, Dialog } from "@/components/ui/overlay";
import { Markdown } from "@/features/chat/Markdown";
import { parseUsd } from "@/features/ConversationMenu";
import { ApprovalCard } from "@/features/MissionCard";
import { money, t, time } from "@/i18n";
import { api, ApiError, stream } from "@/lib/api";
import { useAct, useGet } from "@/lib/hooks";
import { agentLabels, isFinal, missionStatus, taskStatus } from "@/lib/labels";
import { saveFile } from "@/lib/platform";
import { queryClient } from "@/lib/query";
import type { Mission as MissionT, MissionDetail, MissionEvent } from "@/lib/types";
import { bytes } from "@/lib/utils";
import { defaultLimits, LimitFields } from "./Missions";

/** Journal en direct. Après une coupure, reprend au dernier événement reçu. */
function useJournal(id: string) {
  const [events, setEvents] = useState<MissionEvent[]>([]);
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    let last = 0;
    let timer: ReturnType<typeof setTimeout>;
    const follow = async (delay: number) => {
      try {
        for await (const { event, data } of stream(`/missions/${id}/events?after=${last}`, undefined, controller.signal)) {
          setError("");
          delay = 1000;
          if (event === "event") {
            const e = data as MissionEvent;
            last = e.id;
            setEvents((all) => [...all, e]);
          } else if (event === "mission") {
            queryClient.setQueryData<MissionDetail>(["mission", id], (old) => old && { ...old, ...(data as MissionT) });
            for (const k of ["mission", "missions"]) void queryClient.invalidateQueries({ queryKey: [k] });
          } else if (event === "end") return;
        }
      } catch (e) {
        if (controller.signal.aborted) return;
        if (e instanceof ApiError && e.status >= 400 && e.status < 500) return setError(e.message);
        setError(t("Suivi en direct interrompu, nouvelle tentative en cours."));
      }
      if (!controller.signal.aborted) timer = setTimeout(() => void follow(Math.min(delay * 2, 30_000)), delay);
    };
    void follow(1000);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [id]);
  return { events, error };
}

function Limits({ mission: m, onClose }: { mission: MissionT; onClose: () => void }) {
  const [limits, setLimits] = useState({ ...defaultLimits, ...m.limits });
  const [budget, setBudget] = useState(m.budget_usd?.toString() ?? "");
  const save = useAct(() => api.patch(`/missions/${m.id}`, { limits, budget_usd: parseUsd(budget) }), ["mission", "missions"]);
  return (
    <Dialog open onOpenChange={onClose} title={t("Budget et limites")} footer={<Button busy={save.isPending} onClick={() => save.mutate(undefined, { onSuccess: onClose })}>{t("Enregistrer")}</Button>}>
      <div className="space-y-4">
        <Field label={t("Budget de la mission, en dollars")} hint={t("Vide : ton budget général s'applique.")}><Input value={budget} onChange={(e) => setBudget(e.target.value)} inputMode="decimal" /></Field>
        <LimitFields limits={limits} onChange={setLimits} />
      </div>
    </Dialog>
  );
}

function View({ mission: m }: { mission: MissionDetail }) {
  const navigate = useNavigate();
  const { events, error } = useJournal(m.id);
  const [editing, setEditing] = useState(false);
  const command = useAct((name: "pause" | "resume" | "cancel") => api.post(`/missions/${m.id}/${name}`), ["mission", "missions", "approvals"]);
  const remove = useAct(() => api.delete(`/missions/${m.id}`), ["missions", "approvals"], t("Mission supprimée."));
  const download = useAct(async (path: string) => saveFile(path.split("/").pop()!, await api.blob(`/missions/${m.id}/files/${path.split("/").map(encodeURIComponent).join("/")}`)), []);
  const final = isFinal(m.status);
  const pending = m.approvals.filter((a) => a.status === "pending");
  const stoppable = m.status === "queued" || m.status === "running";
  const limits = { ...defaultLimits, ...m.limits };
  return (
    <Page
      title={m.title}
      description={<Link to={m.conversation_id ? `/c/${m.conversation_id}` : "/missions"} className="inline-flex items-center gap-1.5 hover:text-foreground"><ArrowLeft className="size-3.5" aria-hidden />{m.conversation_id ? t("Retour à la conversation") : t("Toutes les missions")}</Link>}
      action={
        <>
          {stoppable && m.control === "none" && <Button size="sm" variant="outline" onClick={() => command.mutate("pause")}><Pause />{t("Suspendre")}</Button>}
          {(m.status === "paused" || m.control === "pause") && <Button size="sm" onClick={() => command.mutate("resume")}><Play />{t("Reprendre")}</Button>}
          {!final && m.status !== "running" && <Button size="sm" variant="outline" onClick={() => setEditing(true)}><Settings2 />{t("Budget et limites")}</Button>}
          {!final && m.control !== "cancel" && (
            <Confirm title={t("Annuler cette mission ?")} description={t("Le travail en cours s'arrête. Les fichiers déjà produits restent disponibles.")} action={t("Annuler la mission")} onConfirm={() => command.mutateAsync("cancel")}>
              <Button size="sm" variant="danger"><Square />{t("Arrêter")}</Button>
            </Confirm>
          )}
          {final && (
            <Confirm title={t("Supprimer cette mission ?")} description={t("Le rapport, le journal et les fichiers sont effacés définitivement.")} action={t("Supprimer")} onConfirm={() => remove.mutateAsync().then(() => navigate("/missions"))}>
              <Button size="sm" variant="danger"><Trash2 />{t("Supprimer")}</Button>
            </Confirm>
          )}
        </>
      }
    >
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm text-muted">
        <Badge tone={missionStatus[m.status].tone}>{missionStatus[m.status].label}</Badge>
        {m.control === "pause" && <span>{t("Suspension après l'étape en cours")}</span>}
        {m.control === "cancel" && !final && <span>{t("Annulation en cours")}</span>}
        {m.status === "running" && m.current_agent && <span>{t("Agent : {x}", { x: agentLabels[m.current_agent] ?? m.current_agent })}</span>}
        <span>{t("Dépensé : {x}", { x: money(m.spent_usd) })}{m.budget_usd != null && ` / ${money(m.budget_usd)}`}</span>
        {!final && m.estimated_cost != null && <span>{t("Total estimé : {x}", { x: money(m.estimated_cost) })}</span>}
        <span>{t("Étapes : {a} / {b}. Appels de modèle : {c} / {d}", { a: m.steps, b: limits.max_steps, c: m.model_calls, d: limits.max_model_calls })}</span>
        {m.privacy_mode === "local" && <Badge tone="good">{t("100 % local")}</Badge>}
      </div>
      {m.error && <Notice tone={m.status === "failed" ? "danger" : "warn"}>{m.error}</Notice>}
      {!final && pending.map((a) => <ApprovalCard key={a.id} approval={a} />)}
      {m.report && <Section title={t("Rapport")} action={<Face mood={m.status === "completed" ? "joie" : "desolee"} />}><Markdown>{m.report}</Markdown></Section>}
      {m.files.length > 0 && (
        <Section title={t("Fichiers produits")}>
          <ul className="divide-y divide-border">
            {m.files.map((f) => (
              <li key={f.path} className="flex items-center gap-3 py-2 text-sm">
                <FileText className="size-4 shrink-0 text-muted" aria-hidden />
                <span className="min-w-0 flex-1 break-all">{f.path}</span>
                <span className="text-muted">{bytes(f.size)}</span>
                <IconButton label={t("Télécharger {name}", { name: f.path })} onClick={() => download.mutate(f.path)}><Download /></IconButton>
              </li>
            ))}
          </ul>
        </Section>
      )}
      <Section title={t("Objectif")}><p className="break-words whitespace-pre-wrap">{m.objective}</p></Section>
      {m.plan.length > 0 && (
        <Section title={t("Plan")}>
          <ol className="space-y-3">
            {m.plan.map((x, i) => (
              <li key={x.id} className="flex gap-3">
                <span className="w-5 shrink-0 text-right text-muted tabular-nums">{i + 1}</span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2"><span className="font-medium">{x.title}</span><Badge tone={taskStatus[x.status].tone}>{taskStatus[x.status].label}</Badge></div>
                  <p className="text-sm text-muted">{t("{agent}. Réussie si : {c}", { agent: agentLabels[x.agent] ?? x.agent, c: x.criterion })}</p>
                  {x.issues?.map((issue, j) => <p key={j} className="text-sm text-warn">{issue}</p>)}
                </div>
              </li>
            ))}
          </ol>
        </Section>
      )}
      <Section title={t("Journal")}>
        {error && <p className="mb-2 text-sm text-warn">{error}</p>}
        <ol aria-live="polite" className="space-y-1.5 text-sm">
          {events.map((e) => (
            <li key={e.id} className="flex gap-3">
              <time dateTime={e.created_at} className="shrink-0 text-muted tabular-nums">{time(e.created_at)}</time>
              <span className="min-w-0 break-words"><span className="font-medium">{agentLabels[e.agent] ?? e.agent}</span> <span className="text-muted">{e.summary}</span></span>
            </li>
          ))}
        </ol>
        {!events.length && !error && <p className="text-sm text-muted">{t("La mission n'a pas encore commencé.")}</p>}
      </Section>
      {editing && <Limits mission={m} onClose={() => setEditing(false)} />}
    </Page>
  );
}

export default function Mission() {
  const { id = "" } = useParams();
  const mission = useGet<MissionDetail>(["mission", id], `/missions/${id}`);
  return mission.data ? <View key={id} mission={mission.data} /> : <Page title={t("Mission")}><Load query={mission}>{() => null}</Load></Page>;
}
