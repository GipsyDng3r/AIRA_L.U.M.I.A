import { useQuery } from "@tanstack/react-query";
import { Download, RotateCw, WandSparkles, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button, IconButton } from "@/components/ui/button";
import { Loading, Notice, Tabs } from "@/components/ui/display";
import { t } from "@/i18n";
import { api } from "@/lib/api";
import { fromBase64, saveFile } from "@/lib/platform";
import type { Attachment } from "@/lib/types";
import { toastError } from "@/stores/ui";
import { CopyButton } from "./Markdown";
import { fileUrl } from "./files";
import { prepare } from "./preview";

type Signal = { aira: "pret" } | { aira: "bloque" } | { aira: "erreur"; message: string };

/** Le cadre isolé. Il n'a pas l'origine d'Aira : ni session, ni stockage, ni requête vers le serveur. */
function Frame({ name, source, onError }: { name: string; source: string; onError: (message: string) => void }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const sent = useRef(false);
  const [blocked, setBlocked] = useState(false);
  // Le cadre s'annonce, mais il peut le faire avant que l'on écoute : la fin de son chargement sert de second signal.
  const send = useCallback(() => {
    if (sent.current || !frame.current?.contentWindow) return;
    sent.current = true;
    frame.current.contentWindow.postMessage({ html: prepare(name, source) }, "*");
  }, [name, source]);
  useEffect(() => {
    const listen = (e: MessageEvent<Signal>) => {
      // Tout ce qui vient du cadre est écrit par la page affichée : on n'en lit que du texte.
      if (!frame.current || e.source !== frame.current.contentWindow) return;
      if (e.data?.aira === "pret") send();
      else if (e.data?.aira === "bloque") setBlocked(true);
      else if (e.data?.aira === "erreur") onError(String(e.data.message).slice(0, 400));
    };
    window.addEventListener("message", listen);
    return () => window.removeEventListener("message", listen);
  }, [send, onError]);
  if (blocked) return <div className="p-4"><Notice tone="warn">{t("L'aperçu demande une version plus récente d'Android System WebView, à mettre à jour dans le Play Store. Le fichier reste téléchargeable.")}</Notice></div>;
  return (
    <iframe
      ref={frame}
      onLoad={send}
      src={`${import.meta.env.BASE_URL}apercu.html`}
      title={t("Aperçu de {name}", { name })}
      sandbox="allow-scripts allow-forms allow-pointer-lock"
      referrerPolicy="no-referrer"
      className="size-full border-0 bg-white"
    />
  );
}

interface PreviewProps {
  name: string;
  /** Versions successives du même fichier, de la plus ancienne à la plus récente. */
  versions: Attachment[];
  /** Bloc de code d'une réponse, à la place d'un fichier. */
  block?: string;
  busy: boolean;
  onFix: (message: string) => void;
  onClose: () => void;
}

/** Panneau à côté de la conversation, en plein écran sur téléphone. */
export function Preview({ name, versions, block, busy, onFix, onClose }: PreviewProps) {
  const [pinned, setPinned] = useState<string | null>(null);
  const [tab, setTab] = useState("apercu");
  const [reload, setReload] = useState(0);
  const file = versions.find((v) => v.id === pinned) ?? versions.at(-1);
  const load = async () => (file!.data_b64 ? fromBase64(file!.data_b64) : api.blob(fileUrl(file!)));
  const query = useQuery({
    queryKey: ["apercu", file?.id],
    queryFn: async () => (await load()).text(),
    enabled: !!file && block === undefined,
    staleTime: Infinity,
    ...(file?.data_b64 && { gcTime: 0 }),
  });
  const source = block ?? query.data;
  const run = `${file?.id ?? "bloc"}-${reload}`;
  const [failure, setFailure] = useState<{ run: string; message: string } | null>(null);
  // Seule la première erreur est montrée : les suivantes en découlent souvent.
  const onError = useCallback((message: string) => setFailure((f) => (f?.run === run ? f : { run, message })), [run]);
  useEffect(() => {
    const close = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [onClose]);
  const title = block === undefined ? name : t("Extrait de code");
  return (
    <aside aria-label={t("Aperçu")} className="animate-in max-lg:fixed max-lg:inset-0 max-lg:z-40 max-lg:bg-solid max-lg:pt-(--safe-top) max-lg:pb-(--safe-bottom) lg:w-[54%] lg:shrink-0 lg:p-3 lg:pl-0">
      <div className="flex h-full flex-col overflow-hidden lg:rounded-2xl lg:border lg:border-border lg:bg-solid lg:shadow-(--lift)">
        <header className="flex min-h-14 items-center gap-1 border-b border-border pr-2 pl-4">
          <h2 className="min-w-0 flex-1 truncate font-medium">{title}</h2>
          {versions.length > 1 && (
            <select aria-label={t("Version")} value={file!.id} onChange={(e) => setPinned(e.target.value === versions.at(-1)!.id ? null : e.target.value)} className="h-9 rounded-full border border-border bg-raised px-3 text-[13px]">
              {versions.map((v, i) => <option key={v.id} value={v.id}>{t("Version {n}", { n: i + 1 })}</option>)}
            </select>
          )}
          <IconButton label={t("Recharger")} onClick={() => setReload(reload + 1)}><RotateCw /></IconButton>
          {file && <IconButton label={t("Télécharger {name}", { name })} onClick={() => void load().then((b) => saveFile(name, b)).catch(toastError)}><Download /></IconButton>}
          <IconButton label={t("Fermer l'aperçu")} onClick={onClose}><X /></IconButton>
        </header>
        <div className="flex items-center justify-between gap-2 px-3 py-2">
          <Tabs value={tab} onChange={setTab} tabs={[{ id: "apercu", label: t("Aperçu") }, { id: "code", label: t("Code") }]} />
          {tab === "code" && source !== undefined && <CopyButton text={() => source} />}
        </div>
        {failure?.run === run && (
          <div className="flex items-center gap-3 border-y border-danger/40 bg-danger/10 px-4 py-2 text-[13px]">
            <p role="alert" className="min-w-0 flex-1 break-words">{t("Erreur dans la page : {message}", { message: failure.message })}</p>
            <Button size="sm" disabled={busy} onClick={() => onFix(failure.message)}><WandSparkles aria-hidden />{t("Corriger")}</Button>
          </div>
        )}
        <div className="min-h-0 flex-1">
          {query.error ? <div className="p-4"><Notice tone="danger">{query.error.message}</Notice></div>
            : source === undefined ? <Loading />
            : tab === "code" ? <pre className="h-full overflow-auto px-4 py-3 font-mono text-[13px] leading-relaxed whitespace-pre-wrap">{source}</pre>
            : <Frame key={run} name={name} source={source} onError={onError} />}
        </div>
      </div>
    </aside>
  );
}
