import { useState, type KeyboardEvent } from "react";
import { VOICES, type Settings, type State } from "../shared/types";
import { oria, useAction } from "./App";

const names: Record<string, string> = { Control: "Ctrl", Shift: "Maj", Space: "Espace", Super: "Windows" };
const pretty = (shortcut: string) => shortcut.split("+").map((k) => names[k] ?? k).join(" + ");

/** Traduit les touches enfoncées en raccourci Electron. Il faut au moins Ctrl ou Alt. */
export function accelerator(e: Pick<KeyboardEvent, "ctrlKey" | "altKey" | "shiftKey" | "key" | "code">): string | null {
  if (!e.ctrlKey && !e.altKey) return null;
  const key = e.code === "Space" ? "Space" : /^F\d{1,2}$/.test(e.key) ? e.key : /^[a-z0-9]$/i.test(e.key) ? e.key.toUpperCase() : null;
  if (!key) return null;
  return [e.ctrlKey && "Control", e.altKey && "Alt", e.shiftKey && "Shift", key].filter(Boolean).join("+");
}

export function Preferences({ state }: { state: State }) {
  const { settings: s } = state;
  const [recording, setRecording] = useState(false);
  const { busy, run } = useAction();
  const set = (patch: Partial<Settings>) => void oria.call("settings", patch);
  const [city, setCity] = useState(s.city);
  const { ear } = state;
  const folder = useAction();
  const check = (key: "voice" | "readAll" | "notifications" | "hello" | "autostart" | "listen" | "files", label: string) => (
    <label className="check"><span>{label}</span><input type="checkbox" checked={s[key]} onChange={(e) => set({ [key]: e.target.checked })} /></label>
  );
  return (
    <div className="page top">
      <h2>Voix</h2>
      {check("voice", "Lire les réponses à voix haute")}
      <label className="line"><span>Voix d'Aira</span>
        <select value={s.speaker} onChange={(e) => set({ speaker: Number(e.target.value) })}>{VOICES.map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}</select>
      </label>
      <label className="line"><span>Vitesse</span><input type="range" min={0.8} max={1.4} step={0.05} value={s.speed} onChange={(e) => set({ speed: Number(e.target.value) })} /></label>
      {check("readAll", "Lire aussi les longues réponses en entier")}
      <button onClick={() => void oria.call("tryVoice")}>Écouter</button>
      {state.voiceError && <p className="error">{state.voiceError}</p>}

      <h2>Écoute</h2>
      {check("listen", "Répondre quand je dis « Dis Aira »")}
      {ear.status === "download" && <p role="status">Installation de l'écoute : {ear.progress} %</p>}
      {ear.status === "start" && <p role="status">Ouverture du micro…</p>}
      {ear.status === "error" && <p className="error">{ear.message}</p>}
      <p>
        {s.listen
          ? "Un micro reste affiché aux pieds d'Aira tant qu'elle écoute. Le son est lu sur ce PC et n'est pas gardé. Seule la question qui suit « Dis Aira » part vers ton serveur."
          : "Le micro est coupé. La première activation télécharge 57 Mo."}
      </p>

      <h2>Accès au PC</h2>
      {check("files", "Laisser Aira agir sur ce PC")}
      {s.files && state.phase === "ready" && !state.deviceReady && <p>Ton serveur doit d'abord être mis à jour pour utiliser cette fonction.</p>}
      <p>Aira n'ouvre que les dossiers de cette liste, jamais les mots de passe ni les clés. Elle demande ton accord avant de modifier un fichier, de saisir un texte ou de changer un réglage. Dans une application, elle regarde et navigue seule, bords de l'écran allumés, et tu l'arrêtes d'un clic. Ouvrir un dossier, une application ou une page Web se fait sans clic, et reste noté plus bas. Ce qu'elle lit ne part sans ton accord que vers un fournisseur vérifié pour le RGPD, réglé sur ton serveur dans Modèles IA.</p>
      {state.folders.map((f) => (
        <div className="line" key={f.name}><span className="folder"><b>{f.name}</b><small>{f.path}</small></span><button onClick={() => void oria.call("removeFolder", f.name)} aria-label={`Retirer ${f.name}`}>Retirer</button></div>
      ))}
      <button disabled={!s.files || folder.busy} onClick={() => void folder.run(() => oria.call("addFolder"))}>Autoriser un dossier</button>
      {folder.error && <p className="error" role="alert">{folder.error}</p>}
      {state.notes.length > 0 && (
        <details className="journal">
          <summary>Ce qu'Aira a appris de tes logiciels</summary>
          {state.notes.map((n) => <div key={n.id}><b>{n.app}</b><span>{n.text}</span><button onClick={() => void oria.call("forget", n.id)} aria-label={`Oublier ${n.app}`}>Oublier</button></div>)}
        </details>
      )}
      {state.journal.length > 0 && (
        <details className="journal">
          <summary>Ce qu'Aira a ouvert ou changé</summary>
          {state.journal.map((j, i) => <div key={state.journal.length - i}><b>{j.action}{!j.ok && " refusée"}</b><span>{j.path}</span><small>{new Date(j.at).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" })}</small></div>)}
          <button onClick={() => void oria.call("clearJournal")}>Effacer la liste</button>
        </details>
      )}

      <h2>Tenue</h2>
      <label className="line"><span>Tenue d'Aira</span>
        <select value={s.outfit} onChange={(e) => set({ outfit: e.target.value as Settings["outfit"] })}><option value="auto">Selon la météo</option><option value="pluie">Imperméable</option><option value="soleil">Surf</option><option value="pull">Pull et jupe</option><option value="robe">Robe</option></select>
      </label>
      {s.outfit === "auto" && (
        <>
          <label className="line"><span>Ma ville</span>
            <input value={city} maxLength={80} placeholder="Celle de ton compte" onChange={(e) => setCity(e.target.value)} onBlur={() => city.trim() !== s.city && set({ city })} onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()} />
          </label>
          {state.weather && <p role="status">{state.weather}</p>}
        </>
      )}

      <h2>Présence</h2>
      <label className="line"><span>Taille d'Aira</span>
        <select value={s.size} onChange={(e) => set({ size: e.target.value as Settings["size"] })}><option value="petite">Petite</option><option value="moyenne">Moyenne</option><option value="grande">Grande</option></select>
      </label>
      <div className="line"><span>Raccourci</span>
        <button
          onClick={() => setRecording(true)} onBlur={() => setRecording(false)}
          onKeyDown={(e) => {
            if (!recording) return;
            e.preventDefault();
            if (e.key === "Escape") return setRecording(false);
            const shortcut = accelerator(e);
            if (!shortcut) return;
            setRecording(false);
            set({ shortcut });
          }}
        >{recording ? "Appuie sur les touches…" : pretty(s.shortcut)}</button>
      </div>
      <p>Pousse Aira contre le bord gauche ou droit de l'écran pour la ranger. Un clic la fait revenir.</p>
      {state.shortcutFailed && <p className="error">Ce raccourci est déjà pris par une autre application. Choisis-en un autre.</p>}
      {check("notifications", "Me prévenir quand une mission avance")}
      {check("hello", "Rangée au bord, faire coucou de temps en temps")}
      {check("autostart", "Lancer Aira au démarrage de Windows")}

      {state.server && (
        <>
          <h2>Compte</h2>
          <p>{state.name && `${state.name} · `}{state.server}</p>
          {state.phase === "ready" && <button disabled={busy} onClick={() => void run(() => oria.call("logout"))}>Se déconnecter</button>}
        </>
      )}
      <small className="note">Compagnon AIRA L.U.M.I.A {state.version}. La voix est calculée sur ce PC avec Supertonic 3, et l'écoute avec Kroko ASR.</small>
    </div>
  );
}
