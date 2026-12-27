import { Plus, RefreshCw, Trash2 } from "lucide-react";
import { useState } from "react";
import { Page } from "@/components/layout/Shell";
import { Button, IconButton } from "@/components/ui/button";
import { Badge, Load, Notice, Section } from "@/components/ui/display";
import { Field, Input, Select, Switch } from "@/components/ui/form";
import { Confirm, Dialog } from "@/components/ui/overlay";
import { plural, t } from "@/i18n";
import { api } from "@/lib/api";
import { useAct, useGet } from "@/lib/hooks";
import { agentLabels, risks } from "@/lib/labels";
import type { Tool } from "@/lib/types";

interface McpServer {
  id: string;
  name: string;
  url: string;
  enabled: boolean;
  last_error: string;
  has_headers: boolean;
  tools: string[];
}

function ToolRow({ tool: x }: { tool: Tool }) {
  const set = useAct((policy: string) => api.put(`/tools/${encodeURIComponent(x.name)}/permission`, { policy }), ["tools"]);
  return (
    <li className="flex flex-wrap items-start gap-x-4 gap-y-2 py-3.5">
      <div className="min-w-0 flex-1 basis-72">
        <p className="flex flex-wrap items-center gap-2 font-medium">
          {x.label}
          <Badge tone={risks[x.risk].tone}>{risks[x.risk].label}</Badge>
          {x.external && <Badge>{t("Sort du serveur")}</Badge>}
        </p>
        <p className="mt-0.5 text-sm text-muted">{x.description}</p>
        {x.conditions && <p className="mt-0.5 text-[13px] text-muted">{x.conditions}</p>}
        {x.agents.length > 0 && <p className="mt-0.5 text-[13px] text-muted">{t("Agents : {list}", { list: x.agents.map((a) => agentLabels[a] ?? a).join(", ") })}</p>}
        {x.unavailable && <p className="mt-1 text-[13px] text-warn">{t("Indisponible : {reason}", { reason: x.unavailable })}</p>}
      </div>
      <Select value={x.policy} disabled={set.isPending} onChange={(e) => set.mutate(e.target.value)} aria-label={t("Permission pour {name}", { name: x.label })} className="w-52">
        {x.risk !== "high" && <option value="allow">{t("Autoriser")}</option>}
        <option value="ask">{x.risk === "high" ? t("Toujours demander") : t("Demander")}</option>
        <option value="deny">{t("Interdire")}</option>
      </Select>
    </li>
  );
}

function AddServer({ onClose }: { onClose: () => void }) {
  const [form, setForm] = useState({ name: "", url: "", header: "Authorization", value: "" });
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [k]: e.target.value });
  const add = useAct(() => api.post("/mcp-servers", { name: form.name, url: form.url.trim(), headers: form.value ? { [form.header.trim()]: form.value } : {} }), ["mcp", "tools"], t("Serveur MCP connecté."));
  return (
    <Dialog open onOpenChange={onClose} title={t("Ajouter un serveur MCP")} description={t("Le serveur est contacté tout de suite pour lire la liste de ses outils. Chacun demandera ton accord avant d'être utilisé.")} footer={<Button type="submit" form="mcp" busy={add.isPending}>{t("Connecter")}</Button>}>
      <form id="mcp" className="space-y-4" onSubmit={(e) => {
        e.preventDefault();
        add.mutate(undefined, { onSuccess: onClose });
      }}>
        <Field label={t("Nom")}><Input value={form.name} onChange={set("name")} required maxLength={120} autoFocus /></Field>
        <Field label={t("Adresse")} hint={t("Transport HTTP « streamable » du protocole MCP.")}><Input type="url" value={form.url} onChange={set("url")} required pattern="https?://.+" placeholder="https://exemple.fr/mcp" /></Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t("En-tête d'authentification")}><Input value={form.header} onChange={set("header")} /></Field>
          <Field label={t("Valeur")} hint={t("Chiffrée sur le serveur.")}><Input type="password" value={form.value} onChange={set("value")} autoComplete="off" placeholder="Bearer …" /></Field>
        </div>
      </form>
    </Dialog>
  );
}

export default function Tools() {
  const tools = useGet<Tool[]>(["tools"], "/tools");
  const servers = useGet<McpServer[]>(["mcp"], "/mcp-servers");
  const [adding, setAdding] = useState(false);
  const refresh = useAct((id: string) => api.post(`/mcp-servers/${id}/refresh`), ["mcp", "tools"]);
  const toggle = useAct((s: McpServer) => api.patch(`/mcp-servers/${s.id}`, { enabled: !s.enabled }), ["mcp", "tools"]);
  const remove = useAct((id: string) => api.delete(`/mcp-servers/${id}`), ["mcp", "tools"], t("Serveur MCP retiré."));
  return (
    <Page title={t("Outils et intégrations")} description={t("Tu décides de ce que les agents peuvent faire. Une action à risque élevé demande ton accord à chaque fois.")}>
      <Section title={t("Outils intégrés")}>
        <Load query={tools}>{(list) => <ul className="divide-y divide-border">{list.filter((x) => !x.mcp).map((x) => <ToolRow key={x.name} tool={x} />)}</ul>}</Load>
      </Section>
      <Section title={t("Serveurs MCP")} description={t("Connecte des outils tiers : agenda, messagerie, base de données et autres services qui parlent le protocole MCP.")} action={<Button size="sm" variant="outline" onClick={() => setAdding(true)}><Plus />{t("Ajouter")}</Button>}>
        <Load query={servers}>
          {(list) => list.length ? (
            <ul className="divide-y divide-border">
              {list.map((s) => (
                <li key={s.id} className="py-3">
                  <div className="flex flex-wrap items-center gap-3">
                    <div className="min-w-0 flex-1 basis-56">
                      <p className="font-medium">{s.name}</p>
                      <p className="text-[13px] break-all text-muted">{s.url}, {plural(s.tools.length, "outil", "outils")}</p>
                    </div>
                    <Switch checked={s.enabled} onCheckedChange={() => toggle.mutate(s)} aria-label={t("Activer {name}", { name: s.name })} />
                    <IconButton label={t("Relire les outils")} busy={refresh.isPending} onClick={() => refresh.mutate(s.id)}><RefreshCw /></IconButton>
                    <Confirm title={t("Retirer {name} ?", { name: s.name })} description={t("Ses outils ne seront plus accessibles aux agents.")} action={t("Retirer")} onConfirm={() => remove.mutateAsync(s.id)}><IconButton label={t("Retirer")}><Trash2 /></IconButton></Confirm>
                  </div>
                  {s.last_error && <Notice tone="danger" className="mt-2">{s.last_error}</Notice>}
                </li>
              ))}
            </ul>
          ) : <p className="text-sm text-muted">{t("Aucun serveur connecté.")}</p>}
        </Load>
        {tools.data?.some((x) => x.mcp) && (
          <>
            <h3 className="mt-5 border-t border-border pt-4 text-sm font-medium">{t("Outils de ces serveurs")}</h3>
            <ul className="divide-y divide-border">{tools.data.filter((x) => x.mcp).map((x) => <ToolRow key={x.name} tool={x} />)}</ul>
          </>
        )}
      </Section>
      {adding && <AddServer onClose={() => setAdding(false)} />}
    </Page>
  );
}
