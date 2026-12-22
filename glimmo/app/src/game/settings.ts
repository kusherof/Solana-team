// Все настройки игры в одном месте. Хранятся в браузере и действуют сразу, без перезагрузки.
import { useSyncExternalStore } from "react";

export type Quality = "auto" | "high" | "mid" | "low";
export type MouseLook = "hover" | "drag";
/** Кто может писать личные сообщения: все, только с подтверждённым кошельком или никто. */
export type PmFrom = "all" | "ok" | "none";
export type Settings = {
  quality: Quality;
  fps: 30 | 60 | 240;
  shadows: boolean;
  glow: boolean;
  grass: number;
  pets3d: boolean;
  meter: boolean;
  sound: boolean;
  volume: number;
  buzz: boolean;
  sens: number;
  invert: boolean;
  mouse: MouseLook;
  shake: boolean;
  calm: boolean;
  online: boolean;
  pmFrom: PmFrom;
};
export const DEFAULTS: Settings = {
  quality: "auto",
  fps: 60,
  shadows: true,
  glow: true,
  grass: 1,
  pets3d: true,
  meter: false,
  sound: true,
  volume: 1,
  buzz: true,
  sens: 1,
  invert: false,
  mouse: "hover",
  shake: true,
  calm: false,
  online: true,
  pmFrom: "all",
};

const KEY = "glimmo-settings";
const pick = <T,>(v: unknown, list: readonly T[], d: T): T => (list.includes(v as T) ? (v as T) : d);
const num = (v: unknown, a: number, b: number, d: number) => (typeof v === "number" && isFinite(v) ? Math.min(b, Math.max(a, v)) : d);
const flag = (v: unknown, d: boolean) => (typeof v === "boolean" ? v : d);

/** Сохранённое могло устареть или испортиться: берём только понятные значения. */
export function clean(v: Record<string, unknown>): Settings {
  const d = DEFAULTS;
  return {
    quality: pick(v.quality, ["auto", "high", "mid", "low"], d.quality),
    fps: pick(v.fps, [30, 60, 240], d.fps),
    shadows: flag(v.shadows, d.shadows),
    glow: flag(v.glow, d.glow),
    grass: pick(v.grass, [0, 0.5, 1], d.grass),
    pets3d: flag(v.pets3d, d.pets3d),
    meter: flag(v.meter, d.meter),
    sound: flag(v.sound, d.sound),
    volume: num(v.volume, 0, 1, d.volume),
    buzz: flag(v.buzz, d.buzz),
    sens: num(v.sens, 0.4, 2, d.sens),
    invert: flag(v.invert, d.invert),
    mouse: pick(v.mouse, ["hover", "drag"], d.mouse),
    shake: flag(v.shake, d.shake),
    calm: flag(v.calm, d.calm),
    online: flag(v.online, d.online),
    pmFrom: pick(v.pmFrom, ["all", "ok", "none"], d.pmFrom),
  };
}
function load(): Settings {
  try {
    const now = localStorage.getItem(KEY);
    if (now) return clean(JSON.parse(now) ?? {});
    // раньше настройки лежали по отдельности: переносим то, что игрок уже выбрал
    const old = JSON.parse(localStorage.getItem("glimmo-controls") || "{}") ?? {};
    const off = (k: string) => (localStorage.getItem(k) === "0" ? false : undefined);
    return clean({ ...old, pmFrom: localStorage.getItem("glimmo-pm-from"), pets3d: off("glimmo-3d"), online: off("glimmo-world-online") });
  } catch {
    return { ...DEFAULTS };
  }
}

let cur = load();
const subs = new Set<(s: Settings) => void>();
export const settings = () => cur;
export function setSettings(p: Partial<Settings>) {
  cur = clean({ ...cur, ...p });
  try {
    localStorage.setItem(KEY, JSON.stringify(cur));
  } catch {
    /* пусто */
  }
  subs.forEach((f) => f(cur));
}
/** Подписка для 3D-сцен. Возвращает отписку. */
export function onSettings(f: (s: Settings) => void): () => void {
  subs.add(f);
  return () => void subs.delete(f);
}
export const useSettings = () => useSyncExternalStore(onSettings, settings);

/* ---------- окно настроек открывается из любого места ---------- */
let shown = false;
const openSubs = new Set<() => void>();
export function showSettings(v: boolean) {
  shown = v;
  openSubs.forEach((f) => f());
}
export const useSettingsOpen = () =>
  useSyncExternalStore(
    (f) => (openSubs.add(f), () => void openSubs.delete(f)),
    () => shown,
  );
