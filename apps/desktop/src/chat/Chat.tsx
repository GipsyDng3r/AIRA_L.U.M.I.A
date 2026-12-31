import { ArrowUp, Download, FileText, LoaderCircle, Paperclip, Square, X } from "lucide-react";
import { memo, useEffect, useLayoutEffect, useRef, useState, type DragEvent } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import type { Attachment, ChatMessage, Demand, Scope, State } from "../shared/types";
import { Icon, aira, useAction } from "./App";

/** Le HTML d'une réponse n'est jamais interprété, et une image distante devient un lien : elle pourrait servir de traceur. */
export const Markdown = memo(function Markdown({ children }: { children: string }) {
  const link = (href: unknown, label: React.ReactNode) => (
    <a href="#" title={String(href ?? "")} onClick={(e) => {
      e.preventDefault();
      if (typeof href === "string") void aira.call("openLink", href).catch(() => {});
    }}>{label}</a>
  );
  return (
    <div className="prose">
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={{ a: ({ href, children }) => link(href, children), img: ({ src, alt }) => link(src, alt || "Image") }}>{children}</ReactMarkdown>
    </div>
  );
});

export async function attachAll(files: Iterable<File>): Promise<void> {
  for (const file of files) await file.arrayBuffer().then((data) => aira.call("attach", file.name, data)).catch(() => {});
}

function Picture({ file }: { file: Attachment }) {
  const [src, setSrc] = useState("");
  useEffect(() => {
    let current = true;
    void aira.call("picture", file.id).then((s) => current && setSrc(s), () => {});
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
            : <button className="file" onClick={() => void run(() => aira.call("download", f))}><Download />{f.name}</button>}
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

const asks = { access: "Aira voudrait ouvrir un dossier", write: "Aira voudrait écrire un fichier", move: "Aira voudrait déplacer un élément", delete: "Aira voudrait supprimer un élément", type: "Aira voudrait saisir un texte", change: "Aira voudrait changer ceci", share: "Aira voudrait envoyer des données de ton PC", learn: "Aira voudrait retenir ceci", object: "Aira voudrait enregistrer cet objet", print: "Aira a préparé cette impression", sketch: "Je sculpte ce personnage ?" };

/** Rien ne change sur le PC sans ce clic. Le contenu entier est affiché : c'est lui qu'on autorise. */
function Permission({ demand: d }: { demand: Demand }) {
  const [sent, setSent] = useState(false);
  // La carte apparaît parfois sous la souris : un clic déjà parti ne doit pas valoir accord.
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setReady(true), 700);
    return () => window.clearTimeout(timer);
  }, []);
  const settle = (accepted: boolean, scope: Scope = "once") => {
    setSent(true);
    void aira.call("settle", d.id, accepted, scope);
  };
  return (
    <div className="card demand" role="alertdialog" aria-label={asks[d.kind]}>
      <b>{asks[d.kind]}</b>
      <code>{d.path}</code>
      {d.to && <><small>vers</small><code>{d.to}</code></>}
      {d.picture && <img className="picture" src={d.picture} alt={d.kind === "change" ? "Endroit visé, au centre" : `Aperçu de ${d.path}`} />}
      {d.detail && <small>{d.detail}</small>}
      {d.before !== undefined && <details><summary>Contenu actuel</summary><pre>{d.before}</pre></details>}
      {d.after !== undefined && <><small>{d.kind === "type" || d.kind === "change" ? "Texte exact" : d.before === undefined ? "Contenu" : "Nouveau contenu"}</small><pre>{d.after || "(vide)"}</pre></>}
      <div className="buttons">
        <button className="main" disabled={sent || !ready} onClick={() => settle(true)}>{d.kind === "access" ? "Choisir le dossier" : d.kind === "object" ? "Enregistrer" : d.kind === "print" ? "Ouvrir OrcaSlicer" : d.kind === "sketch" ? "Le faire en 3D" : d.kind === "share" ? "Envoyer à ce fournisseur" : "Autoriser"}</button>
        {d.app && <button disabled={sent || !ready} onClick={() => settle(true, "session")}>Pour cette session</button>}
        {d.app && <button disabled={sent || !ready} onClick={() => settle(true, "always")}>Toujours autoriser</button>}
        {d.again && <button disabled={sent || !ready} onClick={() => settle(true, "again")}>Une autre image</button>}
        <button disabled={sent} onClick={() => settle(false)}>{d.kind === "sketch" ? "Annuler" : "Refuser"}</button>
      </div>
      {d.app && <small>Les deux boutons du milieu valent pour les clics et la saisie dans {d.app}. Aira redemandera quand même avant de supprimer, d'envoyer ou d'installer.</small>}
    </div>
  );
}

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
  }, [messages, live, failure, state.demand, state.made, state.making]);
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
    void aira.call("send", text);
    setText("");
  };
  const drop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    void attachAll(e.dataTransfer.files);
  };
  return (
    <section className="chat" onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setOver(false)} onDrop={drop}>
      <div className="messages" ref={list} onLoadCapture={() => { if (follow.current && list.current) list.current.scrollTop = list.current.scrollHeight; }} onScroll={(e) => { const el = e.currentTarget; follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40; }}>
        {!messages.length && !busy && (
          <div className="empty">
            <h1>Salut{state.name ? ` ${state.name}` : ""} !</h1>
            <p>Pose-moi une question, ou dépose un fichier ici.</p>
            {state.prefersIncognito && <p>Le mode incognito n'existe pas encore dans le compagnon : cette conversation sera enregistrée sur ton serveur.</p>}
          </div>
        )}
        {state.previous && (
          <small className="note">
            Nouveau sujet, nouvelle conversation.{" "}
            <button className="link" disabled={busy} onClick={() => void aira.call("previousConversation")}>Revenir à « {state.previous.title || "la précédente"} »</button>
          </small>
        )}
        {messages.map((m) => <Message key={m.id} m={m} />)}
        {busy && <article className="assistant">{live && <Markdown>{live}</Markdown>}{state.searching !== null && <small className="searching">{state.searching}…</small>}<span className="dots" aria-label="Aira réfléchit"><i /><i /><i /></span><Files files={state.made} mine={false} /></article>}
        {state.making !== null && <div className="card"><small className="searching">{state.making}…</small><div className="buttons"><button onClick={() => void aira.call("stopMaking")}>Arrêter la création</button></div></div>}
        {state.demand && <Permission key={state.demand.id} demand={state.demand} />}
        {failure && (
          <div className="failure" role="alert">
            <p>{failure.message}</p>
            {failure.online && <button className="main" onClick={() => void aira.call("retry", false, failure.online!.id)}>Envoyer à {failure.online.name}</button>}
            {failure.code === "confirmation_budget" ? <button onClick={() => void aira.call("retry", true)}>Continuer quand même</button>
              : failure.code !== "fichier" && failure.code !== "budget_atteint" && <button onClick={() => void aira.call("retry", false)}>Réessayer</button>}
          </div>
        )}
        {state.voiceError && state.settings.voice && <small className="note">{state.voiceError}</small>}
      </div>
      <form className="composer" onSubmit={(e) => { e.preventDefault(); send(); }}>
        {(pending.length > 0 || uploading > 0) && (
          <div className="files">
            {pending.map((f) => <span className="file" key={f.id}><FileText />{f.name}<button type="button" aria-label={`Retirer ${f.name}`} onClick={() => void aira.call("detach", f.id)}><X /></button></span>)}
            {uploading > 0 && <span className="file"><LoaderCircle className="spin" />Envoi du fichier…</span>}
          </div>
        )}
        <div className="row">
          <Icon label="Joindre un fichier" onClick={() => picker.current?.click()}><Paperclip /></Icon>
          <input type="file" hidden multiple ref={picker} onChange={(e) => { void attachAll([...(e.target.files ?? [])]); e.target.value = ""; }} />
          <textarea
            ref={input} rows={1} value={text} placeholder="Écris à Aira…" aria-label="Message"
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); } }}
            onPaste={(e) => { if (e.clipboardData.files.length) { e.preventDefault(); void attachAll([...e.clipboardData.files]); } }}
          />
          {busy ? <button type="button" className="send" aria-label="Arrêter" title="Arrêter" onClick={() => void aira.call("stop")}><Square /></button>
            : <button className="send" aria-label="Envoyer" title="Envoyer" disabled={!text.trim() || uploading > 0}><ArrowUp /></button>}
        </div>
      </form>
      {over && <div className="dropzone">Dépose ton fichier</div>}
    </section>
  );
}
