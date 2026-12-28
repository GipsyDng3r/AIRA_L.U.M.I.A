import { ArrowUp, Download, FileText, LoaderCircle, Paperclip, Square, X } from "lucide-react";
import { memo, useEffect, useLayoutEffect, useRef, useState, type DragEvent } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import type { Attachment, ChatMessage, State } from "../shared/types";
import { Icon, oria, useAction } from "./App";

/** Le HTML d'une réponse n'est jamais interprété, et une image distante devient un lien : elle pourrait servir de traceur. */
export const Markdown = memo(function Markdown({ children }: { children: string }) {
  const link = (href: unknown, label: React.ReactNode) => (
    <a href="#" title={String(href ?? "")} onClick={(e) => {
      e.preventDefault();
      if (typeof href === "string") void oria.call("openLink", href).catch(() => {});
    }}>{label}</a>
  );
  return (
    <div className="prose">
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={{ a: ({ href, children }) => link(href, children), img: ({ src, alt }) => link(src, alt || "Image") }}>{children}</ReactMarkdown>
    </div>
  );
});

export async function attachAll(files: Iterable<File>): Promise<void> {
  for (const file of files) await file.arrayBuffer().then((data) => oria.call("attach", file.name, data)).catch(() => {});
}

function Picture({ file }: { file: Attachment }) {
  const [src, setSrc] = useState("");
  useEffect(() => {
    let current = true;
    void oria.call("picture", file.id).then((s) => current && setSrc(s), () => {});
    return () => void (current = false);
  }, [file.id]);
  return src ? <img className="picture" src={src} alt={file.name} /> : null;
}

function Files({ files, mine }: { files: Attachment[]; mine: boolean }) {
  const { error, run } = useAction();
  if (!files.length) return null;
  return (
    <div className="files">
      {files.map((f) => (
        <div key={f.id}>
          {f.kind === "image" && !f.mission_id && <Picture file={f} />}
          {mine ? <span className="file"><FileText />{f.name}</span>
            : <button className="file" onClick={() => void run(() => oria.call("download", f))}><Download />{f.name}</button>}
        </div>
      ))}
      {error && <p className="error">{error}</p>}
    </div>
  );
}

const Message = memo(function Message({ m }: { m: ChatMessage }) {
  return (
    <article className={m.role}>
      {m.role === "user" ? <p className="mine">{m.content}</p> : m.content && <Markdown>{m.content}</Markdown>}
      <Files files={m.attachments} mine={m.role === "user"} />
      {m.status === "interrupted" && <small>Réponse interrompue</small>}
    </article>
  );
});

export function Chat({ state }: { state: State }) {
  const { messages, live, failure, pending, uploading } = state;
  const [text, setText] = useState("");
  const [over, setOver] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const follow = useRef(true);
  const busy = live !== null;

  useLayoutEffect(() => {
    if (follow.current && list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [messages, live, failure]);
  useEffect(() => {
    const focus = () => input.current?.focus();
    focus();
    window.addEventListener("focus", focus);
    return () => window.removeEventListener("focus", focus);
  }, []);
  useLayoutEffect(() => {
    const el = input.current!;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 140)}px`;
  }, [text]);

  const send = () => {
    if (!text.trim() || busy || uploading) return;
    follow.current = true;
    void oria.call("send", text);
    setText("");
  };
  const drop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    void attachAll(e.dataTransfer.files);
  };
  return (
    <section className="chat" onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setOver(false)} onDrop={drop}>
      <div className="messages" ref={list} onScroll={(e) => { const el = e.currentTarget; follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40; }}>
        {!messages.length && !busy && (
          <div className="empty">
            <h1>Salut{state.name ? ` ${state.name}` : ""} !</h1>
            <p>Pose-moi une question, ou dépose un fichier ici.</p>
            {state.prefersIncognito && <p>Le mode incognito n'existe pas encore dans le compagnon : cette conversation sera enregistrée sur ton serveur.</p>}
          </div>
        )}
        {messages.map((m) => <Message key={m.id} m={m} />)}
        {busy && <article className="assistant">{live && <Markdown>{live}</Markdown>}{state.searching !== null && <small className="searching">Je cherche{state.searching && ` « ${state.searching} »`}…</small>}{(!live || state.searching !== null) && <span className="dots" aria-label="ORIA réfléchit"><i /><i /><i /></span>}</article>}
        {failure && (
          <div className="failure" role="alert">
            <p>{failure.message}</p>
            {failure.code === "confirmation_budget" ? <button onClick={() => void oria.call("retry", true)}>Continuer quand même</button>
              : failure.code !== "fichier" && failure.code !== "budget_atteint" && <button onClick={() => void oria.call("retry", false)}>Réessayer</button>}
          </div>
        )}
        {state.voiceError && state.settings.voice && <small className="note">{state.voiceError}</small>}
      </div>
      <form className="composer" onSubmit={(e) => { e.preventDefault(); send(); }}>
        {(pending.length > 0 || uploading > 0) && (
          <div className="files">
            {pending.map((f) => <span className="file" key={f.id}><FileText />{f.name}<button type="button" aria-label={`Retirer ${f.name}`} onClick={() => void oria.call("detach", f.id)}><X /></button></span>)}
            {uploading > 0 && <span className="file"><LoaderCircle className="spin" />Envoi du fichier…</span>}
          </div>
        )}
        <div className="row">
          <Icon label="Joindre un fichier" onClick={() => picker.current?.click()}><Paperclip /></Icon>
          <input type="file" hidden multiple ref={picker} onChange={(e) => { void attachAll([...(e.target.files ?? [])]); e.target.value = ""; }} />
          <textarea
            ref={input} rows={1} value={text} placeholder="Écris à ORIA…" aria-label="Message"
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); } }}
            onPaste={(e) => { if (e.clipboardData.files.length) { e.preventDefault(); void attachAll([...e.clipboardData.files]); } }}
          />
          {busy ? <button type="button" className="send" aria-label="Arrêter" title="Arrêter" onClick={() => void oria.call("stop")}><Square /></button>
            : <button className="send" aria-label="Envoyer" title="Envoyer" disabled={!text.trim() || uploading > 0}><ArrowUp /></button>}
        </div>
      </form>
      {over && <div className="dropzone">Dépose ton fichier</div>}
    </section>
  );
}
