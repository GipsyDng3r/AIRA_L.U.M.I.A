import { Download, FileImage, FileText, Trash2, Upload } from "lucide-react";
import { useDeferredValue, useRef, useState } from "react";
import { Page } from "@/components/layout/Shell";
import { Button, IconButton } from "@/components/ui/button";
import { Badge, Empty, Load } from "@/components/ui/display";
import { Input, Select, Switch } from "@/components/ui/form";
import { Confirm, Dialog } from "@/components/ui/overlay";
import { number, t, when } from "@/i18n";
import { api } from "@/lib/api";
import { useAct, useGet } from "@/lib/hooks";
import { saveFile } from "@/lib/platform";
import type { Doc, Project } from "@/lib/types";
import { bytes } from "@/lib/utils";
import { toastError } from "@/stores/ui";

interface Chunk {
  position: number;
  location: string;
  content: string;
}
type Hit = Chunk & { document_id: string; document: string };
const PAGE = 20;

function Reader({ id, name, start, onClose }: { id: string; name: string; start: number; onClose: () => void }) {
  const [offset, setOffset] = useState(start);
  const doc = useGet<Doc & { chunks: Chunk[] }>(["documents", id, offset], `/documents/${id}?offset=${offset}`);
  return (
    <Dialog wide open onOpenChange={onClose} title={name} footer={
      <>
        <Button size="sm" variant="outline" disabled={!offset} onClick={() => setOffset(Math.max(0, offset - PAGE))}>{t("Précédent")}</Button>
        <Button size="sm" variant="outline" disabled={(doc.data?.chunks.length ?? 0) < PAGE} onClick={() => setOffset(offset + PAGE)}>{t("Suivant")}</Button>
      </>
    }>
      <Load query={doc}>
        {(d) => d.chunks.length ? (
          <div className="space-y-4">
            {d.chunks.map((c) => (
              <div key={c.position}>
                {c.location && <p className="mb-1 text-xs text-muted">{c.location}</p>}
                <p className="text-sm break-words whitespace-pre-wrap">{c.content}</p>
              </div>
            ))}
          </div>
        ) : <p className="text-sm text-muted">{d.kind === "image" ? t("Une image n'a pas de texte à lire. Elle est transmise aux modèles capables de la voir.") : t("Fin du document.")}</p>}
      </Load>
    </Dialog>
  );
}

export default function Documents() {
  const [q, setQ] = useState("");
  const query = useDeferredValue(q.trim());
  const [project, setProject] = useState("");
  const [localOnly, setLocalOnly] = useState(false);
  const [reading, setReading] = useState<{ id: string; name: string; start: number } | null>(null);
  const [progress, setProgress] = useState("");
  const picker = useRef<HTMLInputElement>(null);
  const projects = useGet<Project[]>(["projects"], "/projects");
  const scope = project ? `project_id=${project}` : "";
  const docs = useGet<Doc[]>(["documents", project], `/documents?${scope}`);
  const hits = useGet<Hit[]>(["documents", "search", query, project], `/documents/search?q=${encodeURIComponent(query)}&${scope}`, { enabled: query.length > 1 });
  const remove = useAct((id: string) => api.delete(`/documents/${id}`), ["documents"], t("Document supprimé."));
  const download = useAct(async (d: Doc) => saveFile(d.name, await api.blob(`/documents/${d.id}/file`)), []);
  const upload = useAct(async (files: File[]) => {
    for (const [i, f] of files.entries()) {
      setProgress(t("Lecture de {name} ({i} sur {n})", { name: f.name, i: i + 1, n: files.length }));
      try {
        await api.upload(`/documents?local_only=${localOnly}&${scope}`, f);
      } catch (e) {
        toastError(new Error(`${f.name} : ${(e as Error).message}`));
      }
    }
    setProgress("");
  }, ["documents"]);

  return (
    <Page title={t("Bibliothèque documentaire")} description={t("PDF, Word, PowerPoint, tableurs, CSV, Markdown, texte, code et images. Leur contenu peut être cité dans les réponses.")} action={
      <>
        <input ref={picker} type="file" multiple hidden onChange={(e) => {
          if (e.target.files?.length) upload.mutate([...e.target.files]);
          e.target.value = "";
        }} />
        <Button busy={upload.isPending} onClick={() => picker.current?.click()}><Upload />{t("Importer des fichiers")}</Button>
      </>
    }>
      <label className="flex items-center gap-3 text-sm"><Switch checked={localOnly} onCheckedChange={setLocalOnly} />{t("Réserver les prochains fichiers aux modèles locaux")}</label>
      {progress && <p role="status" className="text-sm text-muted">{progress}</p>}
      <div className="flex flex-wrap gap-3">
        <Input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("Chercher dans le contenu")} aria-label={t("Chercher dans le contenu")} className="min-w-0 flex-1 basis-64" />
        <Select value={project} onChange={(e) => setProject(e.target.value)} aria-label={t("Projet")} className="basis-52">
          <option value="">{t("Tous les projets")}</option>
          {projects.data?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </Select>
      </div>
      {query.length > 1 ? (
        <Load query={hits}>
          {(list) => list.length ? (
            <ul className="space-y-3">
              {list.map((h) => (
                <li key={`${h.document_id}-${h.position}`}>
                  <button type="button" onClick={() => setReading({ id: h.document_id, name: h.document, start: h.position })} className="w-full panel rounded-xl p-4 text-left hover:border-primary">
                    <span className="text-sm font-medium">{h.document}</span> <span className="text-[13px] text-muted">{h.location}</span>
                    <span className="mt-1 line-clamp-3 text-sm text-muted">{h.content}</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : <Empty mood="pense" title={t("Aucun passage trouvé")} />}
        </Load>
      ) : (
        <Load query={docs}>
          {(list) => list.length ? (
            <ul className="panel divide-y divide-border rounded-xl">
              {list.map((d) => (
                <li key={d.id} className="flex items-center gap-2 pr-2 hover:bg-raised/50">
                  <button type="button" onClick={() => setReading({ id: d.id, name: d.name, start: 0 })} className="flex min-w-0 flex-1 items-center gap-3 px-4 py-3 text-left">
                    {d.kind === "image" ? <FileImage className="size-4 shrink-0 text-muted" aria-hidden /> : <FileText className="size-4 shrink-0 text-muted" aria-hidden />}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{d.name}</span>
                      <span className="block text-[13px] text-muted">{[bytes(d.size), d.char_count > 0 && t("{n} caractères", { n: number(d.char_count) }), when(d.created_at)].filter(Boolean).join(", ")}</span>
                    </span>
                    {d.local_only && <Badge tone="good">{t("Local")}</Badge>}
                  </button>
                  {d.stored && <IconButton label={t("Télécharger {name}", { name: d.name })} onClick={() => download.mutate(d)}><Download /></IconButton>}
                  <Confirm title={t("Supprimer ce document ?")} description={t("« {name} » et son index sont effacés du serveur.", { name: d.name })} action={t("Supprimer")} onConfirm={() => remove.mutateAsync(d.id)}>
                    <IconButton label={t("Supprimer {name}", { name: d.name })}><Trash2 /></IconButton>
                  </Confirm>
                </li>
              ))}
            </ul>
          ) : <Empty title={t("Aucun document")}>{t("Les fichiers joints à une conversation et ceux créés par ORIA apparaissent aussi ici.")}</Empty>}
        </Load>
      )}
      {reading && <Reader {...reading} onClose={() => setReading(null)} />}
    </Page>
  );
}
