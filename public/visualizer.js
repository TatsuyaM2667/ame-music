// Draws the sound behind the now-playing sheet. The colour is the obi's, through CSS `color`.
import { $, toast } from "./dom.js";
import { audio, player, save, saved } from "./player.js";
import { bandLevels } from "./wasm.js";

const MODES = { off: "オフ", bars: "バー", wave: "波形", rain: "雨" };
const BANDS = 64;
const canvas = $("viz");
const ctx = canvas.getContext("2d");

let mode = saved("visualizer", "off");
if (!Object.hasOwn(MODES, mode)) mode = "off";
let sound = null; // { context, analyser, spectrum, wave }
let frame = 0;
let last = 0;
let drops = [];
let ripples = [];
let before = new Uint8Array(BANDS);

// Once connected, the song plays through the AudioContext for good, so this waits until someone wants to see it.
function connect() {
  if (!sound) {
    const context = new AudioContext();
    const analyser = new AnalyserNode(context, { fftSize: 2048, smoothingTimeConstant: 0.75 });
    const source = context.createMediaElementSource(audio);
    source.connect(context.destination);
    const level = context.createGain(); // undoes the volume slider, so quiet listening still moves
    source.connect(level).connect(analyser);
    const setLevel = () => (level.gain.value = 1 / Math.max(audio.volume, 0.02));
    audio.addEventListener("volumechange", setLevel);
    setLevel();
    sound = { context, analyser, spectrum: new Uint8Array(analyser.frequencyBinCount), wave: new Uint8Array(1024) };
  }
  sound.context.resume(); // a suspended context would mute the song
}
audio.addEventListener("play", () => sound?.context.resume());

const painters = {
  bars(w, h, levels) {
    const step = w / BANDS;
    levels.forEach((v, i) => {
      const height = (v / 255) ** 1.6 * h * 0.5;
      ctx.fillRect(i * step, h - height, step * 0.7, height);
    });
  },

  wave(w, h) {
    sound.analyser.getByteTimeDomainData(sound.wave);
    ctx.beginPath();
    sound.wave.forEach((v, i) => ctx.lineTo((i / (sound.wave.length - 1)) * w, h * 0.72 + ((v - 128) / 128) * h * 0.26));
    ctx.lineWidth = 3;
    ctx.stroke();
  },

  // Each band has its own strip of sky; a sudden sound there lets a drop fall.
  rain(w, h, levels, dt) {
    levels.forEach((v, i) => {
      if (v - before[i] > 10 && drops.length < 300) {
        drops.push({ x: ((i + Math.random()) / BANDS) * w, y: -40, ground: h * (0.78 + Math.random() * 0.2), power: v / 255 });
      }
    });
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (const d of drops) {
      d.y += h * (1 + d.power) * dt;
      ctx.moveTo(d.x, d.y - 10 - d.power * 40);
      ctx.lineTo(d.x, Math.min(d.y, d.ground));
      if (d.y >= d.ground) ripples.push({ x: d.x, y: d.ground, age: 0, size: 12 + d.power * 60 });
    }
    ctx.stroke();
    drops = drops.filter((d) => d.y < d.ground);
    for (const r of ripples) {
      r.age += dt * 1.6;
      ctx.globalAlpha = Math.max(0, 1 - r.age);
      ctx.beginPath();
      ctx.ellipse(r.x, r.y, r.size * r.age, r.size * r.age * 0.3, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    ripples = ripples.filter((r) => r.age < 1);
  },
};

function draw(now) {
  frame = 0;
  const { clientWidth: w, clientHeight: h } = canvas;
  if (mode === "off" || $("np-view").hidden) return ctx.clearRect(0, 0, canvas.width, canvas.height);
  const dpr = Math.min(devicePixelRatio, 1.5); // sharper costs a lot on big screens and does not show
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = ctx.strokeStyle = getComputedStyle(canvas).color;
  sound.analyser.getByteFrequencyData(sound.spectrum);
  const levels = bandLevels(sound.spectrum, sound.context.sampleRate, BANDS);
  painters[mode](w, h, levels, Math.min(0.05, (now - last) / 1000));
  before = levels;
  last = now;
  if (!audio.paused || drops.length || ripples.length || levels.some(Boolean)) frame = requestAnimationFrame(draw);
}

/** Starts drawing if it is switched on and the sheet is open; it stops by itself. */
export function runVisualizer() {
  if (mode === "off" || $("np-view").hidden || !player.current) return;
  connect();
  frame ||= requestAnimationFrame(draw);
}

$("viz-btn").onclick = () => {
  const names = Object.keys(MODES);
  mode = names[(names.indexOf(mode) + 1) % names.length];
  save("visualizer", mode);
  drops = [];
  ripples = [];
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  $("viz-btn").setAttribute("aria-pressed", mode !== "off");
  toast(`ビジュアライザー: ${MODES[mode]}`);
  runVisualizer();
};
$("viz-btn").setAttribute("aria-pressed", mode !== "off");
player.addEventListener("state", runVisualizer);
