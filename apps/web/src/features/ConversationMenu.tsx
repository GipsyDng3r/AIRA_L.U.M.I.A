import { Archive, Brain, Download, EllipsisVertical, Pin, Settings2, Trash2 } from "lucide-react";
import { useState } from "react";
import { useNavigate } from "react-router";
import { Button, IconButton } from "@/components/ui/button";
import { Field, Input, Select, Textarea } from "@/components/ui/form";
import { Dialog, Menu, MenuItem } from "@/components/ui/overlay";
import { t } from "@/i18n";
import { api } from "@/lib/api";
import { useAct, useGet } from "@/lib/hooks";
import { saveJson } from "@/lib/platform";
import type { Conversation, Project } from "@/lib/types";
import { useUi } from "@/stores/ui";

export const parseUsd = (v: string) => (v.trim() ? Number(v.replace(",", ".")) : null);

function Settings({ conversation: c, onClose }: { conversation: Conversation; onClose: () => void }) {
  const projects = useGet<Project[]>(["projects"], "/projects");
  const [form, setForm] = useState({ title: c.title, project_id: c.project_id ?? "", context: c.context, budget: c.budget_usd?.toString() ?? "" });
  const save = useAct(
    () => api.patch(`/conversations/${c.id}`, { title: form.title, project_id: form.project_id || null, context: form.context, budget_usd: parseUsd(form.budget) }),
    ["conversations", "conversation"],
  );
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm({ ...form, [k]: e.target.value });
  return (
    <Dialog open onOpenChange={onClose} title={t("Réglages de la conversation")} footer={
      <Button busy={save.isPending} disabled={!form.title.trim()} onClick={() => save.mutate(undefined, { onSuccess: onClose })}>{t("Enregistrer")}</Button>
    }>
      <div className="space-y-4">
        <Field label={t("Titre")}><Input value={form.title} onChange={set("title")} maxLength={200} /></Field>
        <Field label={t("Projet")}>
          <Select value={form.project_id} onChange={set("project_id")}>
            <option value="">{t("Aucun projet")}</option>
            {projects.data?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </Select>
        </Field>
        <Field label={t("Contexte permanent")} hint={t("Transmis au modèle à chaque message de cette conversation.")}><Textarea value={form.context} onChange={set("context")} maxLength={20000} /></Field>
        <Field label={t("Budget de cette conversation, en dollars")} hint={t("Vide : ton budget général s'applique.")}><Input value={form.budget} onChange={set("budget")} inputMode="decimal" pattern="[0-9]+([.,][0-9]+)?" /></Field>
      </div>
    </Dialog>
  );
}

export function ConversationMenu({ conversation: c, onDeleted }: { conversation: Conversation; onDeleted?: () => void }) {
  const navigate = useNavigate();
  const [dialog, setDialog] = useState<"settings" | "delete" | null>(null);
  const patch = useAct((body: Partial<Conversation>) => api.patch(`/conversations/${c.id}`, body), ["conversations", "conversation"]);
  const remove = useAct(() => api.delete(`/conversations/${c.id}`), ["conversations", "documents"], t("Conversation supprimée."));
  const exportIt = useAct(async () => saveJson(`${c.title.replace(/[^\p{L}\p{N}]+/gu, "-").slice(0, 60)}.json`, await api.get(`/conversations/${c.id}/export`)), []);
  const extract = useAct(async () => {
    const { proposed } = await api.post<{ proposed: number }>(`/conversations/${c.id}/extract-memories`);
    if (proposed) await navigate("/memoire?vue=proposed");
    else useUi.getState().toast(t("Aucun nouveau souvenir utile dans cette conversation."));
  }, ["memories", "usage"]);
  return (
    <>
      <Menu trigger={<IconButton label={t("Actions sur « {title} »", { title: c.title })}><EllipsisVertical /></IconButton>}>
        <MenuItem onSelect={() => setDialog("settings")}><Settings2 />{t("Renommer et régler")}</MenuItem>
        <MenuItem onSelect={() => patch.mutate({ pinned: !c.pinned })}><Pin />{c.pinned ? t("Détacher") : t("Épingler")}</MenuItem>
        <MenuItem onSelect={() => patch.mutate({ archived: !c.archived })}><Archive />{c.archived ? t("Désarchiver") : t("Archiver")}</MenuItem>
        <MenuItem onSelect={() => extract.mutate()}><Brain />{t("En tirer des souvenirs")}</MenuItem>
        <MenuItem onSelect={() => exportIt.mutate()}><Download />{t("Exporter")}</MenuItem>
        <MenuItem danger onSelect={() => setDialog("delete")}><Trash2 />{t("Supprimer")}</MenuItem>
      </Menu>
      {dialog === "settings" && <Settings conversation={c} onClose={() => setDialog(null)} />}
      <Dialog open={dialog === "delete"} onOpenChange={() => setDialog(null)} title={t("Supprimer cette conversation ?")} description={t("Ses messages et les fichiers joints sont effacés du serveur. Cette action est définitive.")} footer={
        <>
          <Button variant="outline" onClick={() => setDialog(null)}>{t("Annuler")}</Button>
          <Button variant="danger" busy={remove.isPending} onClick={() => remove.mutate(undefined, { onSuccess: () => {
            setDialog(null);
            onDeleted?.();
          } })}>{t("Supprimer")}</Button>
        </>
      }>{c.title}</Dialog>
    </>
  );
}
