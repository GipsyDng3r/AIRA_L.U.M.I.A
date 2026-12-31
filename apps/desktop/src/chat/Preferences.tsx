import { useEffect, useState, type KeyboardEvent } from "react";
import { ESTELLE, SABRINA, VOICES, type Settings, type State } from "../shared/types";
import { aira, Server, useAction } from "./App";

const names: Record<string, string> = { Control: "Ctrl", Shift: "Maj", Space: "Espace", Super: "Windows" };
const pretty = (shortcut: string) => shortcut.split("+").map((k) => names[k] ?? k).join(" + ");

/** Traduit les touches enfoncées en raccourci Electron. Il faut au moins Ctrl ou Alt. */
export function accelerator(e: Pick<KeyboardEvent, "ctrlKey" | "altKey" | "shiftKey" | "key" | "code">): string | null {
  if (!e.ctrlKey && !e.altKey) return null;
  const key = e.code === "Space" ? "Space" : /^F\d{1,2}$/.test(e.key) ? e.key : /^[a-z0-9]$/i.test(e.key) ? e.key.toUpperCase() : null;
  if (!key) return null;
  return [e.ctrlKey && "Control", e.altKey && "Alt", e.shiftKey && "Shift", key].filter(Boolean).join("+");
}

/** Ce que le micro capte en ce moment, pour vérifier que c'est le bon. */
function Listening({ state }: { state: State }) {
  const { ear, settings } = state;
  const [level, setLevel] = useState(0);
  const [text, setText] = useState("");
  const [quiet, setQuiet] = useState(false);
  useEffect(() => {
    let sound = Date.now();
    return aira.onSound((s) => {
      if ("text" in s) return void (s.text && setText(s.text));
      setLevel(s.level);
      if (s.level > 0.05) sound = Date.now();
      setQuiet(Date.now() - sound > 4000);
    });
  }, []);
  return (
    <>
      <div className="line"><span>Niveau sonore</span><div className="level" role="meter" aria-label="Niveau sonore du micro" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(level * 100)}><i style={{ width: `${level * 100}%` }} /></div></div>
      {quiet && <p className="error">Ce micro n'envoie aucun son. Il est peut-être coupé, ou ce n'est pas le bon.</p>}
      {ear.using && settings.mic && ear.using !== settings.mic.label && <p role="status">{settings.mic.label} est absent. En attendant, Aira écoute avec {ear.using}.</p>}
      <p>{text ? <>Dernière phrase entendue : <q>{text}</q></> : "Parle : la barre doit bouger, et ta phrase s'afficher ici."}</p>
      {ear.learning > 0 ? (
        <div className="line"><span role="status">Dis « Aira », encore {ear.learning} fois</span><button onClick={() => void aira.call("learn", false)}>Arrêter</button></div>
      ) : (
        <button onClick={() => void aira.call("learn", true)}>Elle ne réagit pas ? Lui apprendre ma voix</button>
      )}
      {settings.calls.length > 0 && !ear.learning && <button className="link" onClick={() => void aira.call("settings", { calls: [] })}>Oublier ce qu'elle a appris de ma voix</button>}
    </>
  );
}

export function Preferences({ state }: { state: State }) {
  const { settings: s } = state;
  const [recording, setRecording] = useState(false);
  const { busy, run } = useAction();
  const set = (patch: Partial<Settings>) => void aira.call("settings", patch);
  const [city, setCity] = useState(s.city);
  const { ear } = state;
  const folder = useAction();
  const [changing, setChanging] = useState(false);
  const site = (page: string) => void aira.call("openSite", page);
  const check = (key: "voice" | "readAll" | "notifications" | "hello" | "autostart" | "listen" | "files", label: string) => (
    <label className="check"><span>{label}</span><input type="checkbox" checked={s[key]} onChange={(e) => set({ [key]: e.target.checked })} /></label>
  );
  if (changing) return <Server state={state} onClose={() => setChanging(false)} />;
  return (
    <div className="page top">
      <h2>Voix</h2>
      {check("voice", "Lire les réponses à voix haute")}
      <label className="line"><span>Voix d'Aira</span>
        <select value={s.speaker} onChange={(e) => set({ speaker: Number(e.target.value) })}>{VOICES.map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}</select>
      </label>
      <label className="line"><span>Volume de sa voix</span><input type="range" min={0.2} max={2} step={0.1} value={s.volume} aria-valuetext={`${Math.round(s.volume * 100)} %`} onChange={(e) => set({ volume: Number(e.target.value) })} /><small>{Math.round(s.volume * 100)} %</small></label>
      {s.speaker !== ESTELLE && s.speaker !== SABRINA && <label className="line"><span>Vitesse</span><input type="range" min={0.8} max={1.4} step={0.05} value={s.speed} onChange={(e) => set({ speed: Number(e.target.value) })} /></label>}
      {s.speaker === SABRINA && <p className="note">Le texte lu part chez HeyGen, par OpenRouter. C'est gratuit. Sans Internet, et pour tes mails, ta maison ou les données de ton PC, Estelle lit à sa place.</p>}
      {check("readAll", "Lire aussi les longues réponses en entier")}
      <button onClick={() => void aira.call("tryVoice")}>Écouter</button>
      {state.voiceError && <p className="error">{state.voiceError}</p>}

      <h2>Écoute</h2>
      {check("listen", "Répondre quand je dis « Aira »")}
      {ear.status === "download" && <p role="status">Installation de l'écoute : {ear.progress} %</p>}
      {ear.status === "start" && <p role="status">Ouverture du micro…</p>}
      {ear.status === "error" && <p className="error">{ear.message}</p>}
      <p>
        {s.listen
          ? "Un micro reste affiché aux pieds d'Aira tant qu'elle écoute. Le son est lu sur ce PC et n'est pas gardé. Seule la question qui suit « Aira » part vers ton serveur."
          : "Le micro est coupé. La première activation télécharge 57 Mo."}
      </p>

      <label className="line"><span>Micro</span>
        <select value={s.mic?.id ?? ""} onChange={(e) => set({ mic: state.inputs.find((i) => i.id === e.target.value) ?? null })}>
          <option value="">Celui de Windows</option>
          {s.mic && !state.inputs.some((i) => i.id === s.mic!.id) && <option value={s.mic.id}>{s.mic.label} (absent)</option>}
          {state.inputs.map((i) => <option key={i.id} value={i.id}>{i.label}</option>)}
        </select>
      </label>
      {ear.status === "on" && <Listening state={state} />}

      <h2>Accès au PC</h2>
      {check("files", "Laisser Aira agir sur ce PC")}
      {s.files && state.phase === "ready" && !state.deviceReady && <p>Ton serveur doit d'abord être mis à jour pour utiliser cette fonction.</p>}
      <p>Aira n'ouvre que les dossiers de cette liste, jamais les mots de passe ni les clés. Elle demande ton accord avant de modifier un fichier, de saisir un texte ou de changer un réglage. Pour une application, tu peux l'accorder pour la session, jusqu'à la fermeture d'Aira, ou pour toujours. Dans une application, elle regarde et navigue seule, bords de l'écran allumés, et tu l'arrêtes d'un clic. Ouvrir un dossier, une application ou une page Web se fait sans clic, et reste noté plus bas. Ce qu'elle lit ne part sans ton accord que vers un fournisseur vérifié pour le RGPD, réglé sur ton serveur dans Modèles IA.</p>
      {state.folders.map((f) => (
        <div className="line" key={f.name}><span className="folder"><b>{f.name}</b><small>{f.path}</small></span><button onClick={() => void aira.call("removeFolder", f.name)} aria-label={`Retirer ${f.name}`}>Retirer</button></div>
      ))}
      <button disabled={!s.files || folder.busy} onClick={() => void folder.run(() => aira.call("addFolder"))}>Autoriser un dossier</button>
      {folder.error && <p className="error" role="alert">{folder.error}</p>}
      {state.trusted.map((t) => (
        <div className="line" key={t.key}><span className="folder"><b>{t.name}</b><small>{t.always ? "Clics et saisie toujours autorisés" : "Clics et saisie autorisés pour cette session"}</small></span><button onClick={() => void aira.call("distrust", t.key)} aria-label={`Ne plus autoriser ${t.name}`}>Retirer</button></div>
      ))}
      {state.notes.length > 0 && (
        <details className="journal">
          <summary>Ce qu'Aira a appris de tes logiciels</summary>
          {state.notes.map((n) => <div key={n.id}><b>{n.app}</b><span>{n.text}</span><button onClick={() => void aira.call("forget", n.id)} aria-label={`Oublier ${n.app}`}>Oublier</button></div>)}
        </details>
      )}
      {state.journal.length > 0 && (
        <details className="journal">
          <summary>Ce qu'Aira a ouvert ou changé</summary>
          {state.journal.map((j, i) => <div key={state.journal.length - i}><b>{j.action}{!j.ok && " refusée"}</b><span>{j.path}</span><small>{new Date(j.at).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" })}</small></div>)}
          <button onClick={() => void aira.call("clearJournal")}>Effacer la liste</button>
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
          <h2>Serveur</h2>
          {state.phase === "ready" && (
            <>
              <p>Ces pages s'ouvrent dans ton navigateur, sur le site d'Aira.</p>
              <div className="buttons">
                <button onClick={() => site("modeles")}>Clés API et modèles</button>
                <button onClick={() => site("outils")}>Outils et intégrations</button>
                <button onClick={() => site("parametres")}>Réglages du serveur</button>
              </div>
            </>
          )}

          <h2>Compte</h2>
          <p>{state.name && `${state.name} · `}{state.server}</p>
          <div className="buttons">
            <button onClick={() => setChanging(true)}>Changer de serveur</button>
            {(state.phase === "ready" || state.phase === "offline") && <button disabled={busy} onClick={() => void run(() => aira.call("logout"))}>Se déconnecter</button>}
          </div>
        </>
      )}
      <small className="note">Compagnon AIRA L.U.M.I.A {state.version}. La voix vient de HeyGen en ligne, ou de Pocket TTS et Supertonic 3 sur ce PC. L'écoute est faite sur ce PC avec Kroko ASR.</small>
    </div>
  );
}
