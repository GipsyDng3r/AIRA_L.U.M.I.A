import { useQuery } from "@tanstack/react-query";
import { AppWindow, Brush, Play, ChevronDown, Download, FoldVertical, FileArchive, FileCode, FileSpreadsheet, FileText, Globe, Info, Presentation, LoaderCircle, RotateCcw } from "lucide-react";
import { useContext, useEffect, useMemo, useState } from "react";
import { Link } from "react-router";
import { Face, type Mood } from "@/components/Oria";
import { Button, IconButton } from "@/components/ui/button";
import { Badge } from "@/components/ui/display";
import { Dialog, Popover } from "@/components/ui/overlay";
import { money, number, t, time, seconds } from "@/i18n";
import { api } from "@/lib/api";
import { useAct } from "@/lib/hooks";
import { providerLabels } from "@/lib/labels";
import type { Attachment, CostStatus, Message, MessageMeta, Routing } from "@/lib/types";
import { fromBase64, saveFile } from "@/lib/platform";
import type { Live } from "@/stores/chat";
import { bytes, cn } from "@/lib/utils";
import { fileUrl } from "./files";
import { CopyButton, Markdown } from "./Markdown";
import { isPage, PreviewContext } from "./preview";

export function costText(cost: number | null | undefined, status: CostStatus | undefined): string {
  if (status === "local") return t("gratuit, modèle local");
  if (cost == null || status === "unknown") return t("coût inconnu");
  return status === "confirmed" ? t("{x} confirmé", { x: money(cost) }) : t("{x} estimé", { x: money(cost) });
}

/** Adresse affichable d'une image, lue sur le serveur ou reçue directement en session incognito. */
function useImage(file: Attachment): string | null {
  const { data } = useQuery({
    queryKey: ["image", file.id],
    queryFn: () => (file.data_b64 ? fromBase64(file.data_b64) : api.blob(`/documents/${file.id}/image`)),
    staleTime: Infinity,
    // Une image incognito ne survit pas à son affichage dans le cache de l'application.
    ...(file.data_b64 && { gcTime: 0 }),
  });
  const url = useMemo(() => (data ? URL.createObjectURL(data) : null), [data]);
  useEffect(() => () => void (url && URL.revokeObjectURL(url)), [url]);
  return url;
}

function ImageAttachment({ file }: { file: Attachment }) {
  const url = useImage(file);
  return url ? <img src={url} alt={file.name} className="max-h-60 max-w-full rounded-lg border border-border" /> : <FileChip name={file.name} />;
}

export const FileChip = ({ name, children }: { name: string; children?: React.ReactNode }) => (
  <span className="inline-flex max-w-full items-center gap-2 rounded-lg border border-border bg-surface px-2.5 py-1.5 text-[13px]">
    <FileText className="size-3.5 shrink-0 text-muted" aria-hidden />
    <span className="truncate">{name}</span>
    {children}
  </span>
);

const fileIcons: Record<string, typeof FileText> = { xlsx: FileSpreadsheet, csv: FileSpreadsheet, pptx: Presentation, zip: FileArchive, code: FileCode };

/** Fichier créé par Aira. Sur Android, le toucher ouvre le menu de partage : enregistrer, ouvrir, envoyer. */
function CreatedFile({ file }: { file: Attachment }) {
  const open = useAct(async () => saveFile(file.name, file.data_b64 ? fromBase64(file.data_b64) : await api.blob(fileUrl(file))), []);
  const preview = useContext(PreviewContext);
  const ext = file.name.split(".").pop()!.toLowerCase();
  const Icon = fileIcons[ext] ?? fileIcons[file.kind] ?? FileText;
  if (preview && isPage(file.name))
    return (
      <div className="panel flex w-full max-w-sm items-center gap-3.5 rounded-xl p-3">
        <span className="fill grid size-11 shrink-0 place-items-center rounded-lg"><AppWindow className="size-5" aria-hidden /></span>
        <span className="min-w-0 flex-1 truncate font-medium">{file.name}</span>
        <IconButton label={t("Télécharger {name}", { name: file.name })} disabled={open.isPending} onClick={() => open.mutate(undefined)}><Download /></IconButton>
        <Button size="sm" aria-label={t("Voir {name}", { name: file.name })} onClick={() => preview.open(file.name)}><Play aria-hidden />{t("Voir")}</Button>
      </div>
    );
  return (
    <button type="button" disabled={open.isPending} onClick={() => open.mutate(undefined)} aria-label={t("Télécharger {name}", { name: file.name })} className="panel flex w-full max-w-sm items-center gap-3.5 rounded-xl p-3 text-left transition-colors hover:border-primary disabled:opacity-60">
      <span className="fill grid size-11 shrink-0 place-items-center rounded-lg"><Icon className="size-5" aria-hidden /></span>
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium">{file.name}</span>
        <span className="block text-[13px] text-muted">{[ext.toUpperCase(), file.size != null && bytes(file.size)].filter(Boolean).join(", ")}</span>
      </span>
      {open.isPending ? <LoaderCircle className="mr-1 size-5 shrink-0 animate-spin text-primary" aria-hidden /> : <Download className="mr-1 size-5 shrink-0 text-primary" aria-hidden />}
    </button>
  );
}

/** Image créée par Aira : la toucher l'agrandit. */
function CreatedImage({ file }: { file: Attachment }) {
  const [open, setOpen] = useState(false);
  const url = useImage(file);
  const save = useAct(async () => saveFile(file.name, file.data_b64 ? fromBase64(file.data_b64) : await api.blob(fileUrl(file))), []);
  if (!url) return <Painting />;
  const title = file.name.replace(/\.\w+$/, "");
  const download = <Button variant="outline" size="sm" busy={save.isPending} aria-label={t("Télécharger {name}", { name: file.name })} onClick={() => save.mutate(undefined)}><Download aria-hidden />{t("Enregistrer")}</Button>;
  return (
    <figure className="w-fit max-w-full">
      <button type="button" onClick={() => setOpen(true)} aria-label={t("Agrandir {name}", { name: title })} className="block overflow-hidden rounded-2xl border border-border shadow-[var(--lift)]">
        <img src={url} alt={title} className="max-h-[60dvh] max-w-full animate-in" />
      </button>
      <figcaption className="mt-2 flex items-center justify-between gap-3 text-[13px] text-muted"><span className="min-w-0 truncate">{title}</span>{download}</figcaption>
      <Dialog open={open} onOpenChange={setOpen} title={title} wide footer={download}>
        <img src={url} alt={title} className="mx-auto max-h-[68dvh] rounded-xl" />
      </Dialog>
    </figure>
  );
}
const Painting = () => (
  <div role="status" className="oria-canvas grid aspect-square w-64 max-w-full place-items-center rounded-2xl border border-border text-sm text-muted">
    <span className="flex items-center gap-2"><Brush className="size-4 text-primary" aria-hidden />{t("Aira dessine…")}</span>
  </div>
);
const CreatedFiles = ({ files, painting }: { files: Attachment[]; painting?: boolean }) =>
  (files.length > 0 || painting) && (
    <div className="mt-3 space-y-3">
      {files.map((f) => (f.kind === "image" ? <CreatedImage key={f.id} file={f} /> : <CreatedFile key={f.id} file={f} />))}
      {painting && <Painting />}
    </div>
  );

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-4 py-0.5">
      <dt className="text-muted">{label}</dt>
      <dd className="text-right break-words">{children}</dd>
    </div>
  );
}

const webSources = (meta: MessageMeta) => (meta.web_sources ?? []).filter((u) => /^https?:\/\//.test(u));
const site = (url: string) => new URL(url).hostname.replace(/^www\./, "");

function Details({ meta, routing }: { meta: MessageMeta; routing: Routing }) {
  const sources = meta.document_sources ?? [];
  const web = webSources(meta);
  const time = meta.timing;
  return (
    <div className="space-y-3 p-2 text-[13px]">
      <dl>
        <Row label={t("Modèle")}>{routing.model_name}</Row>
        <Row label={t("Fournisseur")}>{providerLabels[routing.provider] ?? routing.provider}</Row>
        <Row label={t("Demande reconnue")}>{routing.task_label}</Row>
        <Row label={t("Coût")}>{costText(meta.cost_usd, meta.cost_status)}</Row>
        {meta.input_tokens != null && <Row label={t("Tokens")}>{t("{a} lus, {b} écrits", { a: number(meta.input_tokens), b: number(meta.output_tokens ?? 0) })}</Row>}
        {time && (
          <>
            <Row label={t("Premier mot")}>{time.first_ms == null ? t("aucun texte") : seconds(time.first_ms)}</Row>
            <Row label={t("Réponse complète")}>{seconds(time.total_ms)}</Row>
            <Row label={t("Dont préparation par ton serveur")}>{seconds(time.prepare_ms)}</Row>
            {time.tools_ms > 0 && <Row label={t("Dont recherche et outils")}>{seconds(time.tools_ms)}</Row>}
          </>
        )}
        {!!meta.memories?.length && <Row label={t("Souvenirs utilisés")}><Link to="/memoire" className="text-secondary underline">{meta.memories.length}</Link></Row>}
      </dl>
      <div>
        <h3 className="mb-1 font-medium">{routing.forced ? t("Modèle choisi par toi") : t("Pourquoi ce modèle")}</h3>
        <ul className="list-disc space-y-0.5 pl-4 text-muted">{routing.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
      </div>
      {(meta.attempts?.length ?? 0) > 1 && (
        <div>
          <h3 className="mb-1 font-medium">{t("Tentatives")}</h3>
          <ul className="space-y-0.5 text-muted">
            {meta.attempts!.map((a, i) => <li key={i}>{a.model} : {a.reason ?? t("réponse retenue")} ({money(a.cost_usd)}{a.ms != null && `, ${seconds(a.ms)}`})</li>)}
          </ul>
        </div>
      )}
      {sources.length > 0 && (
        <div>
          <h3 className="mb-1 font-medium">{t("Documents consultés")}</h3>
          <ul className="space-y-0.5 text-muted">{sources.map((s, i) => <li key={i}>{[s.document, s.location].filter(Boolean).join(", ")}</li>)}</ul>
        </div>
      )}
      {web.length > 0 && (
        <div>
          <h3 className="mb-1 font-medium">{t("Sources Web")}</h3>
          <ul className="space-y-0.5">{web.map((u) => <li key={u} className="truncate"><a href={u} target="_blank" rel="noopener noreferrer" className="text-secondary underline">{u}</a></li>)}</ul>
        </div>
      )}
    </div>
  );
}

/** Une prise de parole d'Aira. Sur téléphone, son portrait passe au-dessus pour laisser toute la largeur au texte. */
export const Spoken = ({ mood, talking, className, children, ...props }: { mood: Mood; talking?: boolean } & React.ComponentProps<"article">) => (
  <article className={cn("gap-3.5 sm:flex", className)} {...props}>
    <Face mood={mood} talking={talking} className="mb-2" />
    <div className="min-w-0 flex-1 sm:pt-1.5">{children}</div>
  </article>
);

export function MessageView({ message: m, onRetry, onAnswer }: { message: Message; onRetry?: () => void; onAnswer?: (text: string) => void }) {
  if (m.role === "user")
    return (
      <article aria-label={t("Ta question")} className="flex flex-col items-end gap-2">
        {m.attachments.length > 0 && (
          <div className="flex max-w-full flex-wrap justify-end gap-2">
            {m.attachments.map((a) => (a.kind === "image" ? <ImageAttachment key={a.id} file={a} /> : <FileChip key={a.id} name={a.name} />))}
          </div>
        )}
        <div className="bubble mb-3 max-w-[88%] px-4 py-2.5 break-words whitespace-pre-wrap">{m.content}</div>
      </article>
    );
  const routing = m.meta.routing;
  const web = webSources(m.meta);
  return (
    <Spoken mood={m.status === "error" ? "desolee" : "calme"} aria-label={t("Réponse")}>
      {m.content && <Markdown>{m.content}</Markdown>}
      <CreatedFiles files={m.attachments} />
      {onAnswer && m.meta.proposal && !m.meta.proposal.mission_id && (
        <div className="mt-3 flex flex-wrap gap-2">
          <Button size="sm" onClick={() => onAnswer(t("Lance la mission"))}>{t("Lancer la mission")}</Button>
          <Button size="sm" variant="outline" onClick={() => onAnswer(t("Non, réponds directement"))}>{t("Répondre directement")}</Button>
        </div>
      )}
      {onAnswer && m.meta.home_pending && !m.meta.home_pending.used && (
        <div className="mt-3 flex flex-wrap gap-2">
          <Button size="sm" onClick={() => onAnswer(t("Oui"))}>{t("Oui, vas-y")}</Button>
          <Button size="sm" variant="outline" onClick={() => onAnswer(t("Non"))}>{t("Non")}</Button>
        </div>
      )}
      {m.status === "interrupted" && <Badge tone="warn" className="mt-2">{t("Réponse interrompue")}</Badge>}
      {m.status === "error" && m.meta.error && <p className="mt-2 text-sm text-danger">{m.meta.error}</p>}
      {web.length > 0 && (
        <ul aria-label={t("Sources Web")} className="mt-3 flex flex-wrap gap-1.5 text-[13px]">
          {[...new Map(web.map((u) => [site(u), u])).values()].slice(0, 6).map((u) => (
            <li key={u}><a href={u} target="_blank" rel="noopener noreferrer" title={u} className="inline-flex min-h-8 items-center gap-1.5 rounded-full border border-border bg-surface px-3 text-muted hover:text-foreground"><Globe className="size-3.5 text-secondary" aria-hidden />{site(u)}</a></li>
          ))}
        </ul>
      )}
      <footer className="mt-1.5 -ml-2 flex flex-wrap items-center gap-x-1 text-[13px] text-muted">
        {m.content && <CopyButton text={() => m.content} />}
        {onRetry && <IconButton label={t("Refaire la réponse")} onClick={onRetry}><RotateCcw /></IconButton>}
        {routing && (
          <Popover trigger={<button type="button" className="inline-flex min-h-8 min-w-0 items-center gap-1.5 rounded-lg px-2 text-left hover:bg-raised hover:text-foreground"><Info className="size-3.5 shrink-0" aria-hidden /><span>{routing.model_name}, {costText(m.meta.cost_usd, m.meta.cost_status)}{m.meta.timing && `, ${seconds(m.meta.timing.total_ms)}`}</span></button>}>
            <Details meta={m.meta} routing={routing} />
          </Popover>
        )}
        {m.meta.mission_id && <Link to={`/missions/${m.meta.mission_id}`} className="rounded-lg px-2 py-1.5 hover:bg-raised hover:text-foreground">{t("Voir la mission")}</Link>}
        <span className="px-2">{time(m.created_at)}</span>
      </footer>
    </Spoken>
  );
}

/** Limite entre ce qu'Aira retient sous forme de résumé et ce qu'elle relit mot pour mot. */
export const SummaryMark = ({ text }: { text: string }) => (
  <details className="group text-[13px] text-muted">
    <summary className="flex list-none items-center gap-3 before:h-px before:flex-1 before:bg-border after:h-px after:flex-1 after:bg-border [&::-webkit-details-marker]:hidden">
      <span className="inline-flex min-h-9 items-center gap-2 rounded-full border border-border bg-surface px-3.5 hover:text-foreground">
        <FoldVertical className="size-3.5 text-primary" aria-hidden />{t("Conversation résumée")}<ChevronDown className="size-3.5 transition-transform group-open:rotate-180" aria-hidden />
      </span>
    </summary>
    <div className="panel mt-3 rounded-2xl p-4">
      <p className="mb-3">{t("Pour la suite, Aira s'appuie sur ce résumé des messages ci-dessus. Tes messages restent dans l'historique.")}</p>
      <div className="text-foreground"><Markdown>{text}</Markdown></div>
    </div>
  </details>
);

export function LiveView({ live }: { live: Live }) {
  return (
    <Spoken mood={live.text ? "calme" : "pense"} talking={!!live.text} aria-label={t("Réponse en cours")} aria-busy>
      <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-muted">
        <span className="inline-flex items-center gap-2">
          <LoaderCircle className="size-3.5 animate-spin text-primary" aria-hidden />
          {live.searching ? t("Aira cherche : {x}", { x: live.searching }) : live.routing ? t(live.thinking && !live.text ? "{model} réfléchit" : "{model} répond", { model: live.routing.model_name }) : t("Analyse de la demande")}
        </span>
        {live.notes.map((n, i) => <span key={i}>{n}</span>)}
        {live.routing?.estimated_cost != null && !live.routing.is_local && <span>{t("environ {x}", { x: money(live.routing.estimated_cost) })}</span>}
      </div>
      {live.text && <Markdown>{live.text}</Markdown>}
      <CreatedFiles files={live.files} painting={live.painting} />
    </Spoken>
  );
}
