// Маленький синтезатор звуков на WebAudio — без файлов.
import { settings } from "./settings";

let ctx: AudioContext | null = null;

function tone(freq: number, dur: number, type: OscillatorType = "sine", when = 0, vol = 0.12) {
  const { sound, volume } = settings();
  vol *= volume;
  if (!sound || vol < 0.001) return;
  try {
    ctx = ctx || new AudioContext();
    const t = ctx.currentTime + when;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(ctx.destination);
    o.start(t);
    o.stop(t + dur + 0.02);
  } catch {
    /* звук не обязателен */
  }
}

/** Лёгкая вибрация на телефоне (если она включена и устройство умеет). */
const buzz = (p: number | number[]) => {
  try {
    if (settings().buzz && typeof navigator !== "undefined" && "vibrate" in navigator) navigator.vibrate(p);
  } catch {
    /* пусто */
  }
};

export const sfx = {
  click: () => tone(660, 0.08, "triangle"),
  feed: () => {
    tone(320, 0.09, "square", 0, 0.06);
    tone(260, 0.09, "square", 0.1, 0.06);
  },
  play: () => [523, 659, 784].forEach((f, i) => tone(f, 0.14, "triangle", i * 0.08)),
  level: () => [523, 659, 784, 1046].forEach((f, i) => tone(f, 0.22, "sine", i * 0.1, 0.14)),
  hatch: () => (buzz([40, 60, 120]), [392, 523, 659, 784, 1046, 1318].forEach((f, i) => tone(f, 0.25, "triangle", i * 0.07, 0.12))),
  error: () => (buzz(80), tone(160, 0.25, "sawtooth", 0, 0.06)),
  catch: (combo: number) => tone(700 + Math.min(combo, 12) * 60, 0.09, "triangle", 0, 0.08),
  tick: () => tone(420, 0.04, "square", 0, 0.03),
  chest: () => (buzz([30, 40, 30, 40, 90]), [659, 784, 988, 1319, 1568].forEach((f, i) => tone(f, 0.18, "triangle", i * 0.07, 0.1))),
  whoosh: () => tone(300, 0.12, "sawtooth", 0, 0.04),
  hit: () => (buzz(30), tone(140, 0.12, "square", 0, 0.08)),
  shield: () => tone(520, 0.18, "sine", 0, 0.07),
  magic: () => [880, 1175, 1568].forEach((f, i) => tone(f, 0.12, "sine", i * 0.05, 0.07)),
  win: () => (buzz([50, 50, 50, 50, 150]), [523, 659, 784, 1046, 1318].forEach((f, i) => tone(f, 0.24, "triangle", i * 0.09, 0.12))),
  lose: () => [392, 330, 262].forEach((f, i) => tone(f, 0.3, "triangle", i * 0.14, 0.1)),
  pat: () => tone(880 + Math.random() * 200, 0.07, "sine", 0, 0.08),
  /** Нота музыкальной плитки. */
  note: (f: number, vol = 0.12) => (tone(f, 0.7, "sine", 0, vol), tone(f * 2, 0.35, "triangle", 0, vol * 0.3)),
  boing: () => [180, 260, 380, 520].forEach((f, i) => tone(f, 0.1, "sine", i * 0.035, 0.11)),
  kick: () => tone(190, 0.1, "triangle", 0, 0.12),
  bite: () => (buzz([40, 30, 40]), [1200, 1500].forEach((f, i) => tone(f, 0.08, "square", i * 0.09, 0.05))),
  coin: () => {
    tone(988, 0.08, "square", 0, 0.05);
    tone(1319, 0.2, "square", 0.08, 0.05);
  },
};
