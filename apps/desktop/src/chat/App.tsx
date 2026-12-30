import { ListChecks, MessageCircle, Settings2, SquarePen, Volume2, VolumeX, X } from "lucide-react";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import type { State } from "../shared/types";
import { Chat } from "./Chat";
import { Missions } from "./Missions";
import { Preferences } from "./Preferences";

export const { aira } = window;

export function App() {
  const [state, setState] = useState<State | null>(null);
  useEffect(() => {
    aira.onState(setState);
    void aira.call("state").then(setState);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !e.defaultPrevented && void aira.call("hideChat");
    window.addEventListener("keydown", onKey);
    // Un fichier lâché à côté de la zone prévue ne doit pas remplacer la page.
    const swallow = (e: DragEvent) => e.preventDefault();
    window.addEventListener("dragover", swallow);
    window.addEventListener("drop", swallow);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("dragover", swallow);
      window.removeEventListener("drop", swallow);
    };
  }, []);
  if (!state) return null;
  const { phase, view, settings } = state;
  const ready = phase === "ready";
  return (
    <main className="window">
      <header>
        <strong>AIRA <small>L.U.M.I.A</small></strong>
        <span className="title">{ready && view === "chat" ? state.title : ""}</span>
        {ready && (
          <>
            {view !== "chat" && <Icon label="Discussion" onClick={() => void aira.call("view", "chat")}><MessageCircle /></Icon>}
            {view === "chat" && <Icon label="Nouvelle conversation" onClick={() => void aira.call("newConversation")}><SquarePen /></Icon>}
            <Icon label="Missions" active={view === "missions"} badge={state.approvals.length} onClick={() => void aira.call("view", "missions")}><ListChecks /></Icon>
          </>
        )}
        <Icon label={settings.voice ? "Couper la voix" : "Activer la voix"} onClick={() => void aira.call("settings", { voice: !settings.voice })}>
          {settings.voice ? <Volume2 /> : <VolumeX />}
        </Icon>
        <Icon label="Paramètres" active={view === "settings"} onClick={() => void aira.call("view", view === "settings" ? "chat" : "settings")}><Settings2 /></Icon>
        <Icon label="Fermer la bulle" onClick={() => void aira.call("hideChat")}><X /></Icon>
      </header>
      {view === "settings" ? <Preferences state={state} />
        : phase === "loading" ? <p className="empty">Connexion…</p>
        : phase === "server" ? <Server state={state} />
        : phase === "offline" ? <Offline state={state} />
        : phase === "signed-out" ? <Login state={state} />
        : view === "missions" ? <Missions state={state} />
        : <Chat state={state} />}
    </main>
  );
}

export function Icon({ label, onClick, active, badge, children, disabled }: { label: string; onClick?: () => void; active?: boolean; badge?: number; children: ReactNode; disabled?: boolean }) {
  return (
    <button type="button" className={`icon${active ? " active" : ""}`} title={label} aria-label={label} onClick={onClick} disabled={disabled}>
      {children}
      {!!badge && <i className="badge">{badge}</i>}
    </button>
  );
}

export function useAction() {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const run = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return { error, busy, run };
}

export function Server({ state, onClose }: { state: State; onClose?: () => void }) {
  const [address, setAddress] = useState(state.server);
  const { error, busy, run } = useAction();
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      await aira.call("connect", address);
      onClose?.(); // sinon la page resterait devant la connexion
    });
  };
  return (
    <form className="page" onSubmit={submit}>
      <h1>Salut ! Où est ton serveur ?</h1>
      <p>C'est la même adresse que dans l'application Android ou sur le site. Tailscale doit être connecté sur ce PC.</p>
      <label>Adresse d'Aira Server
        <input value={address} onChange={(e) => setAddress(e.target.value)} placeholder="https://…" spellCheck={false} required autoFocus />
      </label>
      {error && <p className="error" role="alert">{error}</p>}
      <button className="main" disabled={busy}>{busy ? "Recherche…" : "Continuer"}</button>
      {onClose && <button type="button" className="link" onClick={onClose}>Annuler</button>}
    </form>
  );
}

function Login({ state }: { state: State }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [changing, setChanging] = useState(false);
  const { error, busy, run } = useAction();
  if (changing) return <Server state={state} onClose={() => setChanging(false)} />;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void run(() => aira.call("login", email, password));
  };
  return (
    <form className="page" onSubmit={submit}>
      <h1>Connecte-toi</h1>
      <p>Utilise ton compte sur ce serveur : {state.server}</p>
      <label>Adresse e-mail<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" required autoFocus /></label>
      <label>Mot de passe<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required /></label>
      {error && <p className="error" role="alert">{error}</p>}
      <button className="main" disabled={busy}>{busy ? "Connexion…" : "Se connecter"}</button>
      <button type="button" className="link" onClick={() => void aira.call("openSite", "")}>Nouveau serveur ? Crée d'abord ton compte sur le site</button>
      <button type="button" className="link" onClick={() => setChanging(true)}>Changer de serveur</button>
    </form>
  );
}

function Offline({ state }: { state: State }) {
  const [changing, setChanging] = useState(false);
  const { busy, run } = useAction();
  if (changing) return <Server state={state} onClose={() => setChanging(false)} />;
  return (
    <div className="page">
      <h1>Je n'arrive pas à joindre ton serveur</h1>
      <p>Vérifie que Tailscale est connecté sur ce PC. Je réessaie toute seule régulièrement, ta session est conservée.</p>
      <button className="main" disabled={busy} onClick={() => void run(() => aira.call("retryConnection"))}>Réessayer</button>
      <button className="link" onClick={() => setChanging(true)}>Changer de serveur ({state.server})</button>
    </div>
  );
}
