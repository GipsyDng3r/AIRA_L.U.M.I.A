import { Check, X } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";
import { Button } from "@/components/ui/button";
import { Badge, Card } from "@/components/ui/display";
import { Input } from "@/components/ui/form";
import { money, t } from "@/i18n";
import { api } from "@/lib/api";
import { useAct, useGet } from "@/lib/hooks";
import { agentLabels, missionStatus, risks } from "@/lib/labels";
import type { Approval, Mission, Task, Tool } from "@/lib/types";

export function PlanList({ plan }: { plan: Task[] }) {
  return (
    <ol className="space-y-2">
      {plan.map((x, i) => (
        <li key={x.id} className="flex gap-3 text-sm">
          <span className="w-4 shrink-0 text-right text-muted tabular-nums">{i + 1}</span>
          <span className="min-w-0">
            <span className="font-medium">{x.title}</span> <span className="text-muted">({agentLabels[x.agent] ?? x.agent})</span>
            <span className="block text-muted">{x.criterion}</span>
          </span>
        </li>
      ))}
    </ol>
  );
}

/** Demande de validation. Les paramètres exacts de l'action sont affichés : l'accord ne vaut que pour eux. */
export function ApprovalCard({ approval: a, showMission }: { approval: Approval; showMission?: boolean }) {
  const [note, setNote] = useState("");
  const tools = useGet<Tool[]>(["tools"], "/tools");
  const decide = useAct((approve: boolean) => api.post(`/approvals/${a.id}`, { approve, note }), ["approvals", "missions", "mission"]);
  const isPlan = a.kind === "plan";
  const tool = tools.data?.find((x) => x.name === a.tool);
  return (
    <Card className="border-warn/45">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="font-semibold">{isPlan ? t("Valider le plan ?") : t("Autoriser : {tool} ?", { tool: tool?.label ?? a.tool })}</h3>
        {!isPlan && <Badge tone={risks[a.risk].tone}>{risks[a.risk].label}</Badge>}
      </div>
      {showMission && <Link to={`/missions/${a.mission_id}`} className="mt-1 block truncate text-sm text-secondary underline underline-offset-3">{a.mission_title}</Link>}
      <div className="mt-3">
        {isPlan ? <PlanList plan={(a.args.plan ?? []) as Task[]} /> : (
          <dl className="space-y-2 text-sm">
            {Object.entries(a.args).map(([k, v]) => (
              <div key={k}>
                <dt className="text-muted">{tool?.parameters.properties?.[k]?.description ?? k}</dt>
                <dd className="mt-0.5 max-h-48 overflow-auto rounded-lg bg-raised px-3 py-2 font-mono text-[13px] break-words whitespace-pre-wrap">{typeof v === "string" ? v : JSON.stringify(v, null, 2)}</dd>
              </div>
            ))}
          </dl>
        )}
      </div>
      <Input className="mt-3" value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} placeholder={t("Consigne facultative pour l'agent")} aria-label={t("Consigne facultative pour l'agent")} />
      <div className="mt-3 flex gap-2">
        <Button size="sm" busy={decide.isPending} onClick={() => decide.mutate(true)}><Check />{isPlan ? t("Valider le plan") : t("Autoriser une fois")}</Button>
        <Button size="sm" variant="outline" disabled={decide.isPending} onClick={() => decide.mutate(false)}><X />{t("Refuser")}</Button>
      </div>
    </Card>
  );
}

/** Suivi d'une mission à l'intérieur de sa conversation. */
export function MissionCard({ mission: m }: { mission: Mission }) {
  const approvals = useGet<Approval[]>(["approvals"], "/approvals", { refetchInterval: 5_000 });
  const pending = approvals.data?.filter((a) => a.mission_id === m.id) ?? [];
  const done = m.plan.filter((x) => x.status !== "pending" && x.status !== "running").length;
  return (
    <div className="space-y-3">
      <Link to={`/missions/${m.id}`} className="block panel rounded-xl p-4 transition-colors hover:border-primary">
        <span className="flex flex-wrap items-center gap-2">
          <Badge tone={missionStatus[m.status].tone}>{missionStatus[m.status].label}</Badge>
          <span className="min-w-0 truncate font-medium">{m.title}</span>
        </span>
        <span className="mt-1.5 block text-[13px] text-muted">
          {[
            m.plan.length > 1 && t("{a} tâches sur {b}", { a: done, b: m.plan.length }),
            m.current_agent && agentLabels[m.current_agent],
            money(m.spent_usd),
          ].filter(Boolean).join(", ")}
        </span>
      </Link>
      {pending.map((a) => <ApprovalCard key={a.id} approval={a} />)}
    </div>
  );
}
