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
  const check = (key: "voice" | "readAll" | "notifications" | "hello" | "autostart", label: string) => (
    <label className="check"><span>{label}</span><input type="checkbox" checked={s[key]} onChange={(e) => set({ [key]: e.target.checked })} /></label>
  );
  return (
    <div className="page top">
      <h2>Voix</h2>
      {check("voice", "Lire les réponses à voix haute")}
      <label className="line"><span>Voix d'ORIA</span>
        <select value={s.speaker} onChange={(e) => set({ speaker: Number(e.target.value) })}>{VOICES.map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}</select>
      </label>
      <label className="line"><span>Vitesse</span><input type="range" min={0.8} max={1.4} step={0.05} value={s.speed} onChange={(e) => set({ speed: Number(e.target.value) })} /></label>
      {check("readAll", "Lire aussi les longues réponses en entier")}
      <button onClick={() => void oria.call("tryVoice")}>Écouter</button>
      {state.voiceError && <p className="error">{state.voiceError}</p>}

      <h2>Présence</h2>
      <label className="line"><span>Taille d'ORIA</span>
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
      <p>Pousse ORIA contre le bord gauche ou droit de l'écran pour la ranger. Un clic la fait revenir.</p>
      {state.shortcutFailed && <p className="error">Ce raccourci est déjà pris par une autre application. Choisis-en un autre.</p>}
      {check("notifications", "Me prévenir quand une mission avance")}
      {check("hello", "Rangée au bord, faire coucou de temps en temps")}
      {check("autostart", "Lancer ORIA au démarrage de Windows")}

      {state.server && (
        <>
          <h2>Compte</h2>
          <p>{state.name && `${state.name} · `}{state.server}</p>
          {state.phase === "ready" && <button disabled={busy} onClick={() => void run(() => oria.call("logout"))}>Se déconnecter</button>}
        </>
      )}
      <small className="note">Compagnon ORIA {state.version}. La voix est calculée sur ce PC avec Supertonic 3.</small>
    </div>
  );
}
