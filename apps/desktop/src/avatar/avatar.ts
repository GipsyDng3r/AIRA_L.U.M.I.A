import type { Bridge, Mood, Side } from "../shared/types";
import { createMic } from "./mic";
import { createMotion } from "./motion";
import { type Mouth, mouthAt, mouthTrack } from "./mouth";
import { createLoudness } from "./loud";
import { createStage, type Look } from "./stage";

declare global {
  interface Window {
    aira: Bridge;
  }
}
const { aira } = window;
const canvas = document.querySelector("canvas")!;
const stage = await createStage(canvas);

// --- Humeur, regard et salut ------------------------------------------------
let mood: Mood = "calme";
let moodTimer = 0;
const target = { x: 0, y: 0 };
const motion = createMotion();
const view: Look = Object.assign(motion.pose, { mood, spin: 0, alert: 0, flip: 1, slide: 0, lean: 0 });
const rings = { spin: false, alert: false };
let dock: { side: Side | null; out: boolean } = { side: null, out: false };

function setMood(next: Mood, ms?: number) {
  window.clearTimeout(moodTimer);
  mood = next;
  if (ms) moodTimer = window.setTimeout(() => (mood = "calme"), ms);
}

// --- Voix : les phrases s'enchaînent, la bouche suit le son -----------------
const audio = new AudioContext();
const loudness = createLoudness(audio);
let playing: { source: AudioBufferSourceNode; start: number; end: number; track: Mouth[] }[] = [];

function say(samples: Float32Array, rate: number, more = false) {
  void audio.resume();
  const buffer = audio.createBuffer(1, samples.length, rate);
  buffer.copyToChannel(new Float32Array(samples), 0);
  const source = audio.createBufferSource();
  source.buffer = buffer;
  source.connect(loudness.input);
  const start = Math.max(audio.currentTime + 0.03, (playing.at(-1)?.end ?? 0) + (more ? 0 : 0.12));
  const item = { source, start, end: start + buffer.duration, track: mouthTrack(samples, rate) };
  source.onended = () => (playing = playing.filter((p) => p !== item));
  source.start(start);
  playing.push(item);
}
function quiet() {
  for (const { source } of playing) {
    source.onended = null;
    source.stop();
  }
  playing = [];
}

// --- Écoute : une pastille reste visible tant que le micro est ouvert -------
const badge = document.querySelector<HTMLElement>("#ear")!;
const caption = badge.querySelector("span")!;
const mic = createMic(aira, (on) => (badge.hidden = !on));

function hearing(text: string | null) {
  const began = text !== null && !badge.classList.contains("hearing");
  badge.classList.toggle("hearing", text !== null);
  caption.textContent = text === null ? "" : text || "Je t'écoute…";
  if (!began) return;
  setMood("joie", 1200);
  // Deux notes brèves : elle a reconnu son nom.
  void audio.resume();
  [660, 990].forEach((frequency, i) => {
    const at = audio.currentTime + i * 0.09;
    const [tone, volume] = [new OscillatorNode(audio, { frequency }), new GainNode(audio, { gain: 0 })];
    volume.gain.setValueAtTime(0, at);
    volume.gain.linearRampToValueAtTime(0.09, at + 0.015);
    volume.gain.exponentialRampToValueAtTime(0.001, at + 0.22);
    tone.connect(volume).connect(audio.destination);
    tone.start(at);
    tone.stop(at + 0.25);
  });
}

const bubble = document.querySelector<HTMLElement>("#quip")!;
let quipTimer = 0;
function quip(text: string) {
  bubble.textContent = text;
  bubble.classList.add("on");
  window.clearTimeout(quipTimer);
  quipTimer = window.setTimeout(() => bubble.classList.remove("on"), 3600);
}

aira.onAvatar((e) => {
  if (e.type === "mood") setMood(e.mood, e.ms);
  else if (e.type === "volume") loudness.set(e.value);
  else if (e.type === "speech") say(e.samples, e.rate, e.more);
  else if (e.type === "hush") quiet();
  else if (e.type === "look") Object.assign(target, { x: e.x, y: e.y });
  else if (e.type === "spin" || e.type === "alert") rings[e.type] = e.on;
  else if (e.type === "dock") {
    dock = e;
    for (const pill of [badge, bubble]) {
      pill.classList.toggle("left", e.side === "left");
      pill.classList.toggle("right", e.side === "right");
    }
  } else if (e.type === "outfit") void stage.wear(e.outfit);
  else if (e.type === "mic") {
    if (!e.on) hearing(null);
    void mic(e.on);
  } else if (e.type === "hearing") hearing(e.text);
  else if (e.type === "dance") motion.dance();
  else if (e.type === "wave") {
    motion.wave();
    if (e.text) quip(e.text);
    setMood("joie", 1600);
  }
});

// --- Boucle d'animation : fluide quand elle bouge, à 30 images par seconde au repos pour ménager le PC ---
let previous = 0;
/** Temps minimal entre deux images, en ms. Sans carte graphique, moins d'images : les autres programmes gardent le processeur. */
const pace = stage.software ? { lively: 60, calm: 120 } : { lively: 14, calm: 31 };
/** Mouvements réduits dans Windows : elle garde la pose, seuls la bouche et les yeux bougent. */
const still = matchMedia("(prefers-reduced-motion: reduce)");
const ease = (from: number, to: number, seconds: number, dt: number) => from + (to - from) * (1 - Math.exp(-dt / seconds));

function frame(now: number) {
  requestAnimationFrame(frame);
  const passed = now - previous;
  if (passed < (motion.lively ? pace.lively : pace.calm)) return;
  previous = now;
  // Le vrai temps écoulé : sur un PC lent, elle sort du bord et y rentre aussi vite, avec moins d'images.
  const real = passed / 1000;
  const current = playing.find((p) => audio.currentTime >= p.start && audio.currentTime < p.end);
  const mouth = current ? mouthAt(current.track, audio.currentTime - current.start) : playing.length ? { open: 0, wide: 0 } : null;
  const { side, out } = dock;
  motion.update(Math.min(0.1, real), { mood, mouth, look: target, docked: side !== null, still: still.matches });
  view.mood = mood;
  view.spin = ease(view.spin, rings.spin ? 1 : 0, 0.3, real);
  view.alert = ease(view.alert, rings.alert ? 1 : 0, 0.3, real);
  view.flip = ease(view.flip, side === "right" ? -1 : 1, 0.14, real);
  view.slide = ease(view.slide, side ? (out ? 0.42 : 0.86) * (side === "right" ? 1 : -1) : 0, 0.22, real);
  view.lean = ease(view.lean, side && out ? 0.12 : 0, 0.22, real);
  stage.draw(still.matches ? 0 : motion.time, view);
}
requestAnimationFrame(frame);

// --- Souris : seule sa silhouette répond, le reste laisse passer les clics --
let over = false;
let dragging = false;
const setOver = (value: boolean) => {
  if (value === over) return;
  over = value;
  document.body.style.cursor = value ? "grab" : "";
  void aira.call("hit", value);
};
window.addEventListener("mousemove", (e) => {
  if (!dragging) setOver(stage.touches(e.clientX / innerWidth, e.clientY / innerHeight));
});
document.addEventListener("mouseleave", () => !dragging && setOver(false));
canvas.addEventListener("pointerdown", (e) => {
  if (e.button !== 0) return;
  canvas.setPointerCapture(e.pointerId);
  dragging = true;
  void aira.call("dragStart");
});
const release = () => {
  if (!dragging) return;
  dragging = false;
  void aira.call("dragEnd");
};
canvas.addEventListener("pointerup", release);
canvas.addEventListener("pointercancel", release);
canvas.addEventListener("contextmenu", (e) => {
  e.preventDefault();
  void aira.call("menu");
});
// Un double-clic la fait danser ; un autre l'arrête.
canvas.addEventListener("dblclick", () => (motion.dancing ? motion.rest() : motion.dance()));

// --- Fichiers déposés sur elle ----------------------------------------------
window.addEventListener("dragover", (e) => {
  e.preventDefault();
  setMood("joie", 600);
});
window.addEventListener("drop", (e) => {
  e.preventDefault();
  for (const file of e.dataTransfer?.files ?? [])
    void file.arrayBuffer().then((data) => aira.call("attach", file.name, data), () => setMood("desolee", 4000)); // un dossier ne se lit pas
});
