import { Archive, ArchiveRestore, Check, Download, Pencil, Plus, Trash2, Upload } from "lucide-react";
import { useDeferredValue, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { Page } from "@/components/layout/Shell";
import { Button, IconButton } from "@/components/ui/button";
import { Badge, Empty, Load, Notice, Tabs } from "@/components/ui/display";
import { Field, Input, Select, SwitchRow, Textarea } from "@/components/ui/form";
import { Confirm, Dialog } from "@/components/ui/overlay";
import { t, when } from "@/i18n";
import { api } from "@/lib/api";
import { useAct, useGet } from "@/lib/hooks";
import { categories } from "@/lib/labels";
import { saveJson } from "@/lib/platform";
import type { Memory as MemoryT } from "@/lib/types";
import { useSession } from "@/stores/session";
import { useUi } from "@/stores/ui";

function Editor({ memory, onClose }: { memory: MemoryT | null; onClose: () => void }) {
  const [form, setForm] = useState({
    content: memory?.content ?? "",
    category: memory?.category ?? "personnelle",
    sensitivity: memory?.sensitivity ?? "normal",
    local_only: memory?.local_only ?? false,
  });
  const save = useAct(() => (memory ? api.patch(`/memories/${memory.id}`, form) : api.post("/memories", form)), ["memories"]);
  return (
    <Dialog open onOpenChange={onClose} title={memory ? t("Modifier le souvenir") : t("Nouveau souvenir")} footer={<Button busy={save.isPending} disabled={!form.content.trim()} onClick={() => save.mutate(undefined, { onSuccess: onClose })}>{t("Enregistrer")}</Button>}>
      <div className="space-y-4">
        <Field label={t("À retenir")}><Textarea value={form.content} maxLength={4000} onChange={(e) => setForm({ ...form, content: e.target.value })} autoFocus /></Field>
        <Field label={t("Catégorie")}>
          <Select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>{Object.entries(categories).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
        </Field>
        <div className="divide-y divide-border border-y border-border">
          <SwitchRow label={t("Information sensible")} hint={t("N'est pas envoyée à un modèle externe, sauf si tu l'autorises dans les paramètres.")} checked={form.sensitivity === "sensitive"} onCheckedChange={(v) => setForm({ ...form, sensitivity: v ? "sensitive" : "normal" })} />
          <SwitchRow label={t("Réservé au mode 100 % local")} hint={t("N'est jamais envoyé à un modèle externe.")} checked={form.local_only} onCheckedChange={(v) => setForm({ ...form, local_only: v })} />
        </div>
      </div>
    </Dialog>
  );
}

export default function Memory() {
  const [params, setParams] = useSearchParams();
  const view = params.get("vue") ?? "active";
  const [q, setQ] = useState("");
  const query = useDeferredValue(q.trim());
  const [category, setCategory] = useState("");
  const [editing, setEditing] = useState<MemoryT | "new" | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const settings = useSession((s) => s.user!.settings);
  const search = new URLSearchParams({ status: view, ...(category && { category }), ...(query && view === "active" && { q: query }) });
  const list = useGet<{ items: MemoryT[]; semantic: boolean }>(["memories", search.toString()], `/memories?${search}`);
  const proposed = useGet<{ items: MemoryT[] }>(["memories", "proposed-count"], "/memories?status=proposed");
  const patch = useAct(({ id, ...body }: Partial<MemoryT> & { id: string }) => api.patch(`/memories/${id}`, body), ["memories"]);
  const remove = useAct((id: string) => api.delete(`/memories/${id}`), ["memories"]);
  const exportAll = useAct(async () => saveJson("oria-memoire.json", await api.get("/memories/export")), []);
  const importAll = useAct(async (file: File) => {
    let memories: unknown;
    try {
      memories = (JSON.parse(await file.text()) as { memories?: unknown }).memories;
    } catch {
      memories = null;
    }
    if (!Array.isArray(memories)) throw new Error(t("Ce fichier n'est pas un export de mémoire ORIA."));
    const r = await api.post<{ imported: number; skipped: number }>("/memories/import", { memories });
    useUi.getState().toast(t("{a} souvenirs importés, {b} déjà connus.", { a: r.imported, b: r.skipped }), "good");
  }, ["memories"]);
  const waiting = proposed.data?.items.length ?? 0;

  return (
    <Page title={t("Mémoire")} description={t("Ce qu'ORIA sait de toi. Tu peux tout lire, corriger et effacer.")} action={
      <>
        <input ref={picker} type="file" accept="application/json,.json" hidden onChange={(e) => {
          if (e.target.files?.[0]) importAll.mutate(e.target.files[0]);
          e.target.value = "";
        }} />
        <Button size="sm" variant="outline" busy={importAll.isPending} onClick={() => picker.current?.click()}><Upload />{t("Importer")}</Button>
        <Button size="sm" variant="outline" busy={exportAll.isPending} onClick={() => exportAll.mutate()}><Download />{t("Exporter")}</Button>
        <Button size="sm" onClick={() => setEditing("new")}><Plus />{t("Ajouter")}</Button>
      </>
    }>
      {!settings.use_memory && <Notice tone="warn" action={<Button size="sm" variant="outline" asChild><Link to="/parametres">{t("Paramètres")}</Link></Button>}>{t("La mémoire est désactivée : ces souvenirs ne sont pas utilisés dans les conversations.")}</Notice>}
      <Tabs value={view} onChange={(vue) => setParams({ vue })} tabs={[
        { id: "active", label: t("Souvenirs") },
        { id: "proposed", label: waiting ? t("À valider ({n})", { n: waiting }) : t("À valider") },
        { id: "archived", label: t("Archives") },
      ]} />
      {view === "active" && (
        <div className="flex flex-wrap gap-3">
          <Input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("Chercher un souvenir")} aria-label={t("Chercher un souvenir")} className="min-w-0 flex-1 basis-64" />
          <Select value={category} onChange={(e) => setCategory(e.target.value)} aria-label={t("Catégorie")} className="basis-52">
            <option value="">{t("Toutes les catégories")}</option>
            {Object.entries(categories).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </Select>
        </div>
      )}
      <Load query={list}>
        {({ items, semantic }) => (
          <>
            {items.length ? (
              <ul className="panel divide-y divide-border rounded-xl">
                {items.map((m) => (
                  <li key={m.id} className="flex flex-wrap items-start gap-x-4 gap-y-2 px-4 py-3">
                    <div className="min-w-0 flex-1 basis-64">
                      <p className="break-words whitespace-pre-wrap">{m.content}</p>
                      <p className="mt-1.5 flex flex-wrap items-center gap-2 text-[13px] text-muted">
                        <Badge>{categories[m.category] ?? m.category}</Badge>
                        {m.sensitivity === "sensitive" && <Badge tone="warn">{t("Sensible")}</Badge>}
                        {m.local_only && <Badge tone="good">{t("Local uniquement")}</Badge>}
                        {when(m.updated_at)}
                      </p>
                    </div>
                    <div className="flex gap-1">
                      {view === "proposed" && <Button size="sm" onClick={() => patch.mutate({ id: m.id, status: "active" })}><Check />{t("Retenir")}</Button>}
                      <IconButton label={t("Modifier")} onClick={() => setEditing(m)}><Pencil /></IconButton>
                      {view === "active" && <IconButton label={t("Archiver")} onClick={() => patch.mutate({ id: m.id, status: "archived" })}><Archive /></IconButton>}
                      {view === "archived" && <IconButton label={t("Réactiver")} onClick={() => patch.mutate({ id: m.id, status: "active" })}><ArchiveRestore /></IconButton>}
                      <Confirm title={t("Supprimer ce souvenir ?")} description={m.content.slice(0, 200)} action={t("Supprimer")} onConfirm={() => remove.mutateAsync(m.id)}><IconButton label={t("Supprimer")}><Trash2 /></IconButton></Confirm>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <Empty mood={query ? "pense" : view === "proposed" ? "joie" : "calme"} title={query ? t("Aucun résultat") : view === "proposed" ? t("Rien à valider") : view === "archived" ? t("Aucune archive") : t("Aucun souvenir")}>
                {view === "active" && !query && t("Ajoute un souvenir, ou valide ceux qu'ORIA propose après tes conversations.")}
              </Empty>
            )}
            {view === "active" && !semantic && <p className="text-[13px] text-muted">{t("Recherche par mots uniquement : aucun modèle d'indexation sémantique n'est configuré sur le serveur.")}</p>}
          </>
        )}
      </Load>
      {editing && <Editor memory={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
    </Page>
  );
}
