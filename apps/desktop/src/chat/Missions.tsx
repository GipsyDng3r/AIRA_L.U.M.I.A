import { ArrowLeft, ExternalLink } from "lucide-react";
import { useState } from "react";
import type { Approval, MissionStatus, State } from "../shared/types";
import { aira, useAction } from "./App";
import { Markdown } from "./Chat";

const status: Record<MissionStatus, [string, string]> = {
  queued: ["En file d'attente", ""], running: ["En cours", "primary"], awaiting_plan: ["Plan à valider", "warn"],
  awaiting_approval: ["Action à valider", "warn"], paused: ["Suspendue", "warn"], completed: ["Terminée", "good"],
  failed: ["Échec", "danger"], cancelled: ["Annulée", ""],
};
const risk = { low: "Risque faible", medium: "Risque moyen", high: "Risque élevé" };

/** Une action s'approuve ici avec tous ses détails sous les yeux ; un plan se relit sur le site. */
function Decision({ a }: { a: Approval }) {
  const { error, busy, run } = useAction();
  const decide = (ok: boolean) => void run(() => aira.call("decide", a.id, ok));
  return (
    <div className="card">
      <b>{a.kind === "plan" ? "Un plan attend ton accord" : `Aira veut utiliser « ${a.tool} »`}</b>
      <small>{a.mission_title}{a.kind === "tool" && ` · ${risk[a.risk]}`}</small>
      {a.kind === "tool" && <pre>{JSON.stringify(a.args, null, 2)}</pre>}
      <div className="buttons">
        {a.kind === "plan" ? <button className="main" onClick={() => void aira.call("openSite", `missions/${a.mission_id}`)}>Lire le plan sur le site</button> : (
          <>
            <button className="main" disabled={busy} onClick={() => decide(true)}>Autoriser</button>
            <button disabled={busy} onClick={() => decide(false)}>Refuser</button>
          </>
        )}
      </div>
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  );
}

export function Missions({ state }: { state: State }) {
  const [open, setOpen] = useState<string | null>(null);
  const m = state.missions.find((x) => x.id === open);
  if (m)
    return (
      <div className="page top">
        <button className="link" onClick={() => setOpen(null)}><ArrowLeft />Toutes les missions</button>
        <h1>{m.title}</h1>
        <span className={`pill ${status[m.status][1]}`}>{status[m.status][0]}</span>
        {m.report ? <Markdown>{m.report}</Markdown> : <p>{m.error || "Le rapport apparaîtra ici à la fin de la mission."}</p>}
        <button className="link" onClick={() => void aira.call("openSite", `missions/${m.id}`)}><ExternalLink />Ouvrir sur le site</button>
      </div>
    );
  return (
    <div className="page top">
      {state.approvals.map((a) => <Decision key={a.id} a={a} />)}
      {!state.missions.length && <p className="empty">Aucune mission pour l'instant. Tu peux en lancer une depuis le site ou l'application.</p>}
      {state.missions.map((x) => (
        <button key={x.id} className="mission" onClick={() => setOpen(x.id)}>
          <span>{x.title}</span><span className={`pill ${status[x.status][1]}`}>{status[x.status][0]}</span>
        </button>
      ))}
    </div>
  );
}
