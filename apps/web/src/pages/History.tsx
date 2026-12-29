import { FolderPlus, Pencil, Pin, Trash2, Upload } from "lucide-react";
import { useDeferredValue, useRef, useState } from "react";
import { Link } from "react-router";
import { Page } from "@/components/layout/Shell";
import { Button, IconButton } from "@/components/ui/button";
import { Badge, Empty, Load, Tabs } from "@/components/ui/display";
import { Field, Input, Select, Textarea } from "@/components/ui/form";
import { Confirm, Dialog } from "@/components/ui/overlay";
import { ConversationMenu } from "@/features/ConversationMenu";
import { t, when } from "@/i18n";
import { api } from "@/lib/api";
import { useAct, useGet } from "@/lib/hooks";
import type { Conversation, Project } from "@/lib/types";

function ProjectDialog({ project, onClose }: { project: Project | null; onClose: () => void }) {
  const [form, setForm] = useState({ name: project?.name ?? "", description: project?.description ?? "" });
  const save = useAct(() => (project ? api.put(`/projects/${project.id}`, form) : api.post("/projects", form)), ["projects"]);
  return (
    <Dialog open onOpenChange={onClose} title={project ? t("Modifier le projet") : t("Nouveau projet")} footer={
      <Button busy={save.isPending} disabled={!form.name.trim()} onClick={() => save.mutate(undefined, { onSuccess: onClose })}>{t("Enregistrer")}</Button>
    }>
      <div className="space-y-4">
        <Field label={t("Nom")}><Input value={form.name} maxLength={120} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
        <Field label={t("Description")}><Textarea value={form.description} maxLength={5000} onChange={(e) => setForm({ ...form, description: e.target.value })} /></Field>
      </div>
    </Dialog>
  );
}

const PAGE = 50;

export default function History() {
  const [q, setQ] = useState("");
  const query = useDeferredValue(q.trim());
  const [view, setView] = useState("active");
  const [project, setProject] = useState("");
  const [limit, setLimit] = useState(PAGE);
  const [editing, setEditing] = useState<Project | "new" | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const projects = useGet<Project[]>(["projects"], "/projects");
  const params = new URLSearchParams({ q: query, archived: String(view === "archived"), limit: String(limit), ...(project && { project_id: project }) });
  const list = useGet<{ total: number; items: Conversation[] }>(["conversations", params.toString()], `/conversations?${params}`);
  const importIt = useAct(async (file: File) => {
    let data: { format?: string; title?: string; privacy_mode?: string; messages?: { role: string; content: string }[] };
    try {
      data = JSON.parse(await file.text());
    } catch {
      throw new Error(t("Ce fichier n'est pas un export de conversation Aira."));
    }
    if (!/^(aira|oria)-conversation-v1$/.test(data.format ?? "") || !data.messages) throw new Error(t("Ce fichier n'est pas un export de conversation Aira."));
    return api.post("/conversations/import", { format: data.format, title: data.title, privacy_mode: data.privacy_mode, messages: data.messages.map(({ role, content }) => ({ role, content })) });
  }, ["conversations"], t("Conversation importée."));
  const removeProject = useAct((id: string) => api.delete(`/projects/${id}`), ["projects", "conversations"], t("Projet supprimé."));
  const selected = projects.data?.find((p) => p.id === project);

  return (
    <Page title={t("Historique")} action={
      <>
        <input ref={picker} type="file" accept="application/json,.json" hidden onChange={(e) => {
          if (e.target.files?.[0]) importIt.mutate(e.target.files[0]);
          e.target.value = "";
        }} />
        <Button variant="outline" size="sm" busy={importIt.isPending} onClick={() => picker.current?.click()}><Upload />{t("Importer")}</Button>
        <Button variant="outline" size="sm" onClick={() => setEditing("new")}><FolderPlus />{t("Nouveau projet")}</Button>
      </>
    }>
      <div className="flex flex-wrap gap-3">
        <Input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("Chercher dans les titres et les messages")} aria-label={t("Chercher dans les titres et les messages")} className="min-w-0 flex-1 basis-64" />
        <Select value={project} onChange={(e) => setProject(e.target.value)} aria-label={t("Projet")} className="basis-52">
          <option value="">{t("Tous les projets")}</option>
          {projects.data?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </Select>
      </div>
      {selected && (
        <div className="flex items-center gap-2 text-sm">
          <p className="min-w-0 flex-1 text-muted">{selected.description || t("Ce projet n'a pas de description.")}</p>
          <IconButton label={t("Modifier le projet")} onClick={() => setEditing(selected)}><Pencil /></IconButton>
          <Confirm title={t("Supprimer le projet « {name} » ?", { name: selected.name })} description={t("Les conversations et documents qu'il contient sont conservés, sans projet.")} action={t("Supprimer")} onConfirm={() => removeProject.mutateAsync(selected.id).then(() => setProject(""))}>
            <IconButton label={t("Supprimer le projet")}><Trash2 /></IconButton>
          </Confirm>
        </div>
      )}
      <Tabs tabs={[{ id: "active", label: t("Conversations") }, { id: "archived", label: t("Archives") }]} value={view} onChange={setView} />
      <Load query={list}>
        {({ items, total }) =>
          items.length ? (
            <>
              <ul className="panel divide-y divide-border rounded-xl">
                {items.map((c) => (
                  <li key={c.id} className="flex items-center gap-2 pr-2 hover:bg-raised/50">
                    <Link to={`/c/${c.id}`} className="flex min-h-14 min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-0.5 px-4 py-2.5">
                      <span className="flex min-w-0 flex-1 basis-56 items-center gap-2 font-medium">
                        {c.pinned && <Pin className="size-3.5 shrink-0 text-primary" aria-label={t("Épinglée")} />}
                        <span className="truncate">{c.title}</span>
                      </span>
                      {c.privacy_mode === "local" && <Badge tone="good">{t("100 % local")}</Badge>}
                      {c.project_id && !project && <Badge>{projects.data?.find((p) => p.id === c.project_id)?.name}</Badge>}
                      <span className="text-[13px] text-muted">{when(c.updated_at)}</span>
                    </Link>
                    <ConversationMenu conversation={c} />
                  </li>
                ))}
              </ul>
              {total > items.length && <Button variant="outline" onClick={() => setLimit(Math.min(limit + PAGE, 200))} disabled={limit >= 200}>{limit >= 200 ? t("{n} autres : précise ta recherche", { n: total - items.length }) : t("Afficher plus")}</Button>}
            </>
          ) : (
            <Empty mood={query ? "pense" : "calme"} title={query ? t("Aucun résultat") : view === "archived" ? t("Aucune archive") : t("Aucune conversation")} action={!query && view === "active" ? <Button asChild><Link to="/">{t("Commencer une conversation")}</Link></Button> : undefined}>
              {query ? t("Essaie d'autres mots.") : t("Les sessions incognito n'apparaissent jamais ici.")}
            </Empty>
          )
        }
      </Load>
      {editing && <ProjectDialog project={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
    </Page>
  );
}
