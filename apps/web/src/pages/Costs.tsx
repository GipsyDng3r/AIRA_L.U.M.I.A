import { useState } from "react";
import { Page } from "@/components/layout/Shell";
import { Button } from "@/components/ui/button";
import { Card, Empty, Load, Meter, Notice, Section } from "@/components/ui/display";
import { Field, Input, Select } from "@/components/ui/form";
import { CostChart } from "@/features/CostChart";
import { compact, money, number, plural, t } from "@/i18n";
import { api } from "@/lib/api";
import { useAct, useGet } from "@/lib/hooks";
import { agentLabels, providerLabels, scopes } from "@/lib/labels";
import type { BudgetState, UsageRow, UsageSummary } from "@/lib/types";
import { useChat } from "@/stores/chat";

type Budget = Record<"monthly_usd" | "daily_usd" | "conversation_usd" | "mission_usd", number | null> & { on_limit: BudgetState["policy"]; state: BudgetState };
interface Alert {
  id: string;
  scope: string;
  threshold: number;
  spent: number;
  limit_usd: number;
}

const policies: Record<BudgetState["policy"], string> = {
  block: t("Bloquer les appels payants"),
  confirm: t("Demander confirmation à chaque fois"),
  downgrade: t("Passer à des modèles moins chers"),
  local_only: t("N'utiliser que les modèles locaux"),
};

const Stat = ({ label, value, hint }: { label: string; value: string; hint?: string }) => (
  <Card>
    <p className="text-sm text-muted">{label}</p>
    <p className="mt-1 text-xl font-extrabold tracking-tight sm:text-2xl">{value}</p>
    {hint && <p className="mt-1 text-[13px] text-muted">{hint}</p>}
  </Card>
);

function Breakdown({ title, rows, name }: { title: string; rows: UsageRow[]; name: (key: string) => string }) {
  const top = Math.max(...rows.map((r) => r.cost_usd), 0);
  return (
    <Section title={title}>
      <ul className="space-y-3">
        {rows.slice(0, 8).map((r) => (
          <li key={r.key}>
            <div className="flex justify-between gap-4 text-sm">
              <span className="min-w-0 truncate">{name(r.key)}</span>
              <span className="shrink-0 text-muted tabular-nums">{`${money(r.cost_usd)}, ${plural(r.calls, "appel", "appels")}`}</span>
            </div>
            <div className="mt-1 h-1.5"><div className="h-full rounded-r bg-primary" style={{ width: `${top ? Math.max(0.5, (r.cost_usd / top) * 100) : 0}%` }} /></div>
          </li>
        ))}
      </ul>
      {rows.length > 8 && <p className="mt-3 text-[13px] text-muted">{t("et {n} autres", { n: rows.length - 8 })}</p>}
    </Section>
  );
}

function BudgetForm({ budget }: { budget: Budget }) {
  const text = (v: number | null) => (v == null ? "" : String(v).replace(".", ","));
  const [form, setForm] = useState({ monthly_usd: text(budget.monthly_usd), daily_usd: text(budget.daily_usd), conversation_usd: text(budget.conversation_usd), mission_usd: text(budget.mission_usd) });
  const [policy, setPolicy] = useState(budget.on_limit);
  const save = useAct(async () => {
    const values = Object.fromEntries(Object.entries(form).map(([k, v]) => [k, v.trim() ? Number(v.replace(",", ".")) : null]));
    await api.put("/budget", { ...values, on_limit: policy });
    useChat.setState({ budget: null });
  }, ["usage"], t("Budget enregistré."));
  const input = (k: keyof typeof form, label: string) => (
    <Field label={label}><Input value={form[k]} onChange={(e) => setForm({ ...form, [k]: e.target.value })} inputMode="decimal" pattern="[0-9]+([.,][0-9]+)?" placeholder={t("Sans limite")} /></Field>
  );
  return (
    <form className="space-y-4" onSubmit={(e) => {
      e.preventDefault();
      save.mutate();
    }}>
      <div className="grid gap-3 sm:grid-cols-2">
        {input("monthly_usd", t("Par mois, en dollars"))}
        {input("daily_usd", t("Par jour, en dollars"))}
        {input("conversation_usd", t("Par conversation, en dollars"))}
        {input("mission_usd", t("Par mission, en dollars"))}
      </div>
      <Field label={t("Quand une limite est atteinte")}>
        <Select value={policy} onChange={(e) => setPolicy(e.target.value as BudgetState["policy"])}>{Object.entries(policies).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
      </Field>
      <Button type="submit" busy={save.isPending}>{t("Enregistrer")}</Button>
    </form>
  );
}

export default function Costs() {
  const [days, setDays] = useState("30");
  const usage = useGet<UsageSummary>(["usage", days], `/usage?days=${days}`);
  const budget = useGet<Budget>(["usage", "budget"], "/budget");
  const alerts = useGet<Alert[]>(["alerts"], "/alerts");
  const ack = useAct((id: string) => api.post(`/alerts/${id}/ack`), ["alerts"]);
  return (
    <Page title={t("Statistiques et coûts")} description={t("Un coût confirmé vient du fournisseur. Un coût estimé est calculé à partir des tokens et du dernier tarif relevé.")} action={
      <Select value={days} onChange={(e) => setDays(e.target.value)} aria-label={t("Période")} className="w-44">
        {[7, 30, 90].map((n) => <option key={n} value={n}>{t("{n} derniers jours", { n })}</option>)}
      </Select>
    }>
      {alerts.data?.map((a) => (
        <Notice key={a.id} tone={a.threshold >= 100 ? "danger" : "warn"} action={<Button size="sm" variant="outline" onClick={() => ack.mutate(a.id)}>{t("J'ai vu")}</Button>}>
          {t("{scope} : {n} % du budget atteint, soit {a} sur {b}.", { scope: scopes[a.scope] ?? a.scope, n: a.threshold, a: money(a.spent), b: money(a.limit_usd) })}
        </Notice>
      ))}
      <Load query={usage}>
        {(u) => (
          <>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Stat label={t("Ce mois-ci")} value={money(u.month.spent_usd)} hint={u.month.forecast_reliable ? t("Prévision : {x}", { x: money(u.month.forecast_usd) }) : t("Prévision disponible après cinq jours")} />
              <Stat label={t("Sur la période")} value={money(u.total.cost_usd)} hint={t("{a} confirmés, {b} estimés", { a: money(u.total.confirmed_usd), b: money(u.total.estimated_usd) })} />
              <Stat label={t("Appels")} value={number(u.total.calls)} hint={u.total.unknown_price_calls ? t("{n} sans tarif connu", { n: u.total.unknown_price_calls }) : undefined} />
              <Stat label={t("Tokens")} value={compact(u.total.input_tokens + u.total.output_tokens)} hint={t("{a} lus, {b} écrits", { a: compact(u.total.input_tokens), b: compact(u.total.output_tokens) })} />
            </div>
            {u.total.calls > 0 ? (
              <>
                <Section title={t("Coût par jour")}><CostChart days={u.series} /></Section>
                <div className="grid gap-5 lg:grid-cols-2">
                  <Breakdown title={t("Par modèle")} rows={u.by_model} name={(k) => k} />
                  <div className="space-y-5">
                    <Breakdown title={t("Par fournisseur")} rows={u.by_provider} name={(k) => providerLabels[k] ?? k} />
                    <Breakdown title={t("Par agent")} rows={u.by_agent} name={(k) => agentLabels[k] ?? k} />
                  </div>
                </div>
              </>
            ) : <Empty mood="joie" title={t("Aucun appel sur cette période")}>{t("Les coûts apparaîtront dès ta première conversation.")}</Empty>}
          </>
        )}
      </Load>
      <Section title={t("Budgets")} description={t("Une réserve est prise avant chaque appel, pour que la limite ne soit pas dépassée. Alertes à 50, 80 et 100 %.")}>
        <Load query={budget}>
          {(b) => (
            <div className="space-y-5">
              {b.state.scopes.map((s) => (
                <div key={s.scope}>
                  <div className="mb-1.5 flex justify-between text-sm"><span>{scopes[s.scope]}</span><span className="text-muted tabular-nums">{money(s.spent_usd)} / {money(s.limit_usd)}</span></div>
                  <Meter percent={s.percent} label={scopes[s.scope]!} />
                </div>
              ))}
              <BudgetForm budget={b} />
            </div>
          )}
        </Load>
      </Section>
    </Page>
  );
}
