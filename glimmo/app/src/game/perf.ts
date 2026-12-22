// Плавность важнее мелочей: если устройство не успевает, сцена сама упрощает картинку.
// Найденный уровень запоминается, поэтому следующая сцена сразу открывается в подходящем виде.
import { gpuKind, gpuName } from "./gpu";
import { settings } from "./settings";

const KEY = "glimmo-gpu2";
const DAYS = 3 * 86400_000;
/**
 * Ступени: вид сцены (0 — вся красота, 4 — самый лёгкий) и сколько кадров в секунду рисуем.
 * После третьей ступени держим ровные 30 кадров: это красивее, чем мутная картинка с рваными 45.
 */
const STEPS: [look: number, fps: number][] = [[0, 60], [1, 60], [2, 60], [2, 30], [3, 30], [4, 30]];
const LEVELS = STEPS.length - 1;

/** С чего начать, пока скорость не измерена: встроенным видеокартам сразу вид полегче. */
const first = () => ({ soft: LEVELS, built: 2, ok: 0 })[gpuKind()];

/** Найденная ступень: 0 — устройство тянет всё. */
export function savedLevel(): number {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || "null");
    return v && v.g === gpuName() && Date.now() - v.t < DAYS ? Math.min(LEVELS, Math.max(0, v.l | 0)) : first();
  } catch {
    return first();
  }
}
function save(l: number) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ l, t: Date.now(), g: gpuName() }));
  } catch {
    /* пусто */
  }
}

/** Сколько 3D-кадров нарисовано: для счётчика в настройках. */
export const meter = { frames: 0 };

/** Рисует не чаще, чем нужно глазу: экран на 144 Гц иначе заставил бы видеокарту работать вдвое больше. */
export class Pace {
  /** Сколько кадров в секунду сейчас получится, если устройство успевает. */
  hz = 60;
  private gaps: number[] = [];
  private last = 0;
  private drawn = 0;
  private screen = 60;

  /** Вызывать на каждом обновлении экрана. true — пора рисовать кадр. */
  tick(now: number, cap: number): boolean {
    const gap = now - this.last;
    this.last = now;
    if (gap > 1 && gap < 200) this.gaps.push(gap);
    if (this.gaps.length >= 40) {
      // частоту экрана видно по самым коротким промежуткам: длинные это уже задержки сцены
      this.screen = Math.max(1000 / this.gaps.sort((a, b) => a - b)[8], this.screen * 0.97);
      this.gaps.length = 0;
    }
    // пропускаем целое число обновлений, поэтому промежутки одинаковые и движение ровное
    const every = Math.max(1, Math.floor(this.screen / cap + 0.3));
    // без пропусков считаем, что экран умеет 60: иначе медленная сцена выглядела бы как медленный экран
    this.hz = every > 1 ? this.screen / every : 60;
    // считаем по времени, а не по счёту: если кадр рисовался долго, следующий не ждёт лишнего
    if (now - this.drawn < ((every - 0.5) * 1000) / this.screen) return false;
    this.drawn = now;
    meter.frames++;
    return true;
  }
}

/** Игрок отошёл или смотрит в другое окно: сцене хватает 30 кадров. */
let touched = 0;
if (typeof window !== "undefined") {
  const f = () => (touched = performance.now());
  for (const e of ["pointermove", "pointerdown", "keydown", "wheel", "focus"]) window.addEventListener(e, f, { passive: true, capture: true });
}
export const resting = (now: number, ms = 20000) => now - touched > ms || !document.hasFocus();

/** Чёткость в пределах разумного числа точек: на 4K и плотных экранах лишние точки только греют видеокарту. */
export const fitRatio = (w: number, h: number, top: number, megapixels: number) => Math.min(devicePixelRatio || 1, top, Math.sqrt((megapixels * 1e6) / Math.max(1, w * h)));

export class Governor {
  private step: number;
  private n = 0;
  private t = 0;
  private top = 0;
  private skip = 1; // первые кадры греются, их не считаем
  private was = 0;
  private flat = 0;
  private from: number;
  private stop = false;
  private good = 0;
  private need = 12; // сколько секунд плавности нужно, чтобы попробовать вид покрасивее
  private raised = false;

  constructor(private apply: (level: number) => void, private keep = true) {
    this.step = this.from = savedLevel();
  }
  get level() {
    return STEPS[this.step][0];
  }
  private get fps() {
    return STEPS[this.step][1];
  }
  /** Вид с учётом выбора игрока в настройках. */
  get look() {
    const q = settings().quality;
    return q === "auto" ? this.level : { high: 0, mid: 2, low: 3 }[q];
  }
  /** Предел кадров: выбор игрока, а в режиме «Авто» ещё и то, что устройство держит ровно. */
  get cap() {
    const { quality, fps } = settings();
    return quality === "auto" && this.fps < 60 ? Math.min(fps, this.fps) : fps;
  }
  /** Пауза в отсчёте: вкладка была скрыта или сцена перестраивалась. */
  rest(sec = 0.5) {
    this.n = this.t = this.top = 0;
    this.skip = Math.max(this.skip, sec);
  }
  /** hz — сколько кадров в секунду получилось бы без задержек. */
  frame(sec: number, hz = 60) {
    if (this.stop || settings().quality !== "auto") return;
    if (this.skip > 0) {
      this.skip -= sec;
      return;
    }
    this.t += sec;
    this.top = Math.max(this.top, sec);
    if (++this.n < 6 || this.t < 1) return;
    // одну самую долгую заминку (загрузка, другая вкладка) не считаем
    const f = (this.n - 1) / (this.t - this.top);
    this.n = this.t = this.top = 0;
    const want = Math.min(this.fps, hz);
    if (f >= want * 0.78) {
      this.was = this.flat = 0;
      // долго идёт плавно: пробуем вернуть красоту, пока получается, вдруг тормозило что-то временное
      if (this.step > 0 && f >= want * 0.93 && ++this.good >= this.need) {
        this.good = 0;
        this.raised = true;
        this.set(this.step - 1);
      }
      return;
    }
    // попытка не удалась: следующую делаем заметно позже, чтобы картинка не скакала
    if (this.raised) (this.raised = false), (this.need *= 4);
    this.good = 0;
    if (this.step >= LEVELS) return;
    // упростили, а быстрее не стало: частоту держит сам экран или режим экономии, возвращаем как было
    if (this.was && f < this.was * 1.08) this.flat++;
    else (this.flat = 0), (this.from = this.step);
    if (this.flat >= 2 && f > 26) {
      this.stop = true;
      this.set(this.from);
      return;
    }
    this.was = f;
    this.set(Math.min(LEVELS, this.step + (f < 12 ? 3 : f < 24 ? 2 : 1)));
  }
  private set(l: number) {
    this.step = l;
    this.skip = 0.5;
    this.apply(this.look);
    if (this.keep) save(l);
  }
}
