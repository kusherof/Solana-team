// Плавность важнее мелочей: если устройство не успевает, сцена сама упрощает картинку.
// Найденный уровень запоминается, поэтому следующая сцена сразу открывается в подходящем виде.
import { gpuName } from "./gpu";

const KEY = "glimmo-gpu";
const DAYS = 3 * 86400_000;
export const LEVELS = 4;

/** 0 — вся красота, 4 — самый лёгкий вид. */
export function savedLevel(): number {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || "null");
    return v && v.g === gpuName() && Date.now() - v.t < DAYS ? Math.min(LEVELS, Math.max(0, v.l | 0)) : 0;
  } catch {
    return 0;
  }
}
function save(l: number) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ l, t: Date.now(), g: gpuName() }));
  } catch {
    /* пусто */
  }
}

export class Governor {
  level: number;
  private n = 0;
  private t = 0;
  private top = 0;
  private skip = 1; // первые кадры греются, их не считаем
  private was = 0;
  private flat = 0;
  private from: number;
  private stop = false;
  private good = 0;
  private tried = false;
  private raised = false;

  constructor(private apply: (level: number) => void, private keep = true) {
    this.level = this.from = savedLevel();
  }
  /** Пауза в отсчёте: вкладка была скрыта или сцена перестраивалась. */
  rest(sec = 0.5) {
    this.n = this.t = this.top = 0;
    this.skip = Math.max(this.skip, sec);
  }
  frame(sec: number) {
    if (this.stop) return;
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
    if (f >= 47) {
      this.was = this.flat = 0;
      // долго идёт плавно: пробуем вернуть красоту, пока получается, вдруг тормозило что-то временное
      if (this.level > 0 && !this.tried && f >= 56 && ++this.good >= 12) {
        this.good = 0;
        this.raised = true;
        this.set(this.level - 1);
      }
      return;
    }
    if (this.raised) this.tried = true;
    this.good = 0;
    if (this.level >= LEVELS) return;
    // упростили, а быстрее не стало: частоту держит сам экран или режим экономии, возвращаем как было
    if (this.was && f < this.was * 1.08) this.flat++;
    else (this.flat = 0), (this.from = this.level);
    if (this.flat >= 2 && f > 26) {
      this.stop = true;
      this.set(this.from);
      return;
    }
    this.was = f;
    this.set(Math.min(LEVELS, this.level + (f < 12 ? 3 : f < 24 ? 2 : 1)));
  }
  private set(l: number) {
    this.level = l;
    this.skip = 0.5;
    this.apply(l);
    if (this.keep) save(l);
  }
}
