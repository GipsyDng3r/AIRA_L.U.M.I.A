import type { Bridge, Mood, Side } from "../shared/types";
import { createMic } from "./mic";
import { mouthAt, mouthTrack } from "./mouth";
import { createStage, type Mouth, type Pose } from "./stage";

declare global {
  interface Window {
    oria: Bridge;
  }
}
const { oria } = window;
const canvas = document.querySelector("canvas")!;
const stage = await createStage(canvas);

// --- Humeur, regard et salut ------------------------------------------------
let mood: Mood = "calme";
let moodTimer = 0;
let waveUntil = 0;
const target = { x: 0, y: 0 };
const pose: Pose = { mood, blink: false, mouth: null, look: { x: 0, y: 0 }, arm: 0, wave: 0, talk: 0, flap: 0, spin: 0, alert: 0, flip: 1, slide: 0, lean: 0 };
const rings = { spin: false, alert: false };
let dock: { side: Side | null; out: boolean } = { side: null, out: false };
let gesture = 0;

function setMood(next: Mood, ms?: number) {
  window.clearTimeout(moodTimer);
  mood = next;
  if (ms) moodTimer = window.setTimeout(() => (mood = "calme"), ms);
}

// --- Voix : les phrases s'enchaînent, la bouche suit le son -----------------
const audio = new AudioContext();
let playing: { source: AudioBufferSourceNode; start: number; end: number; track: Mouth[] }[] = [];

function say(samples: Float32Array, rate: number) {
  void audio.resume();
  const buffer = audio.createBuffer(1, samples.length, rate);
  buffer.copyToChannel(new Float32Array(samples), 0);
  const source = audio.createBufferSource();
  source.buffer = buffer;
  source.connect(audio.destination);
  const start = Math.max(audio.currentTime + 0.03, (playing.at(-1)?.end ?? 0) + 0.12);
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
const mic = createMic(oria, (on) => (badge.hidden = !on));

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

oria.onAvatar((e) => {
  if (e.type === "mood") setMood(e.mood, e.ms);
  else if (e.type === "speech") say(e.samples, e.rate);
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
  else if (e.type === "wave") {
    waveUntil = performance.now() + 2600;
    if (e.text) quip(e.text);
    setMood("joie", 1600);
  }
});

// --- Boucle d'animation, à 30 images par seconde pour ménager le PC ---------
let nextBlink = 2000;
/** De temps en temps, elle ébroue ses ailes. */
let nextFlap = 8000;
let flapUntil = 0;
let previous = 0;
const still = matchMedia("(prefers-reduced-motion: reduce)");
const ease = (from: number, to: number, share: number) => from + (to - from) * share;

function frame(now: number) {
  requestAnimationFrame(frame);
  if (now - previous < 31) return;
  previous = now;
  if (now > nextBlink + 130) nextBlink = now + 1800 + Math.random() * 4200;
  const current = playing.find((p) => audio.currentTime >= p.start && audio.currentTime < p.end);
  pose.mood = mood;
  pose.blink = now > nextBlink;
  pose.mouth = current ? mouthAt(current.track, audio.currentTime - current.start) : playing.length ? "fermee" : null;
  pose.look.x = ease(pose.look.x, target.x, 0.12);
  pose.look.y = ease(pose.look.y, target.y, 0.12);
  // Le bras se lève d'abord, puis la main salue. En parlant, elle l'ouvre un peu de temps en temps.
  if (!current) gesture = 0;
  else if (Math.random() < 0.012) gesture = gesture ? 0 : 0.16 + Math.random() * 0.22;
  const waving = now < waveUntil;
  pose.arm = ease(pose.arm, waving ? 1 : gesture, waving ? 0.16 : 0.09);
  pose.wave = ease(pose.wave, waving && pose.arm > 0.75 ? 1 : 0, 0.18);
  if (now > nextFlap) {
    flapUntil = now + 900;
    nextFlap = now + 14_000 + Math.random() * 26_000;
  }
  pose.flap = ease(pose.flap, waving || now < flapUntil ? 1 : 0, 0.12);
  pose.spin = ease(pose.spin, rings.spin ? 1 : 0, 0.1);
  pose.alert = ease(pose.alert, rings.alert ? 1 : 0, 0.1);
  const { side, out } = dock;
  pose.flip = ease(pose.flip, side === "right" ? -1 : 1, 0.2);
  pose.slide = ease(pose.slide, side ? (out ? 0.42 : 0.86) * (side === "right" ? 1 : -1) : 0, 0.13);
  pose.lean = ease(pose.lean, side && out ? 0.12 : 0, 0.13);
  pose.talk = ease(pose.talk, current ? 1 : 0, 0.15);
  stage.draw(still.matches ? 0 : now / 1000, pose);
}
requestAnimationFrame(frame);

// --- Souris : seule sa silhouette répond, le reste laisse passer les clics --
let over = false;
let dragging = false;
const setOver = (value: boolean) => {
  if (value === over) return;
  over = value;
  document.body.style.cursor = value ? "grab" : "";
  void oria.call("hit", value);
};
window.addEventListener("mousemove", (e) => {
  if (!dragging) setOver(stage.touches(e.clientX / innerWidth, e.clientY / innerHeight));
});
document.addEventListener("mouseleave", () => !dragging && setOver(false));
canvas.addEventListener("pointerdown", (e) => {
  if (e.button !== 0) return;
  canvas.setPointerCapture(e.pointerId);
  dragging = true;
  void oria.call("dragStart");
});
const release = () => {
  if (!dragging) return;
  dragging = false;
  void oria.call("dragEnd");
};
canvas.addEventListener("pointerup", release);
canvas.addEventListener("pointercancel", release);
canvas.addEventListener("contextmenu", (e) => {
  e.preventDefault();
  void oria.call("menu");
});
canvas.addEventListener("dblclick", () => {
  setMood("joie", 1600);
  flapUntil = performance.now() + 1200;
});

// --- Fichiers déposés sur elle ----------------------------------------------
window.addEventListener("dragover", (e) => {
  e.preventDefault();
  setMood("joie", 600);
});
window.addEventListener("drop", (e) => {
  e.preventDefault();
  for (const file of e.dataTransfer?.files ?? [])
    void file.arrayBuffer().then((data) => oria.call("attach", file.name, data), () => setMood("desolee", 4000)); // un dossier ne se lit pas
});
