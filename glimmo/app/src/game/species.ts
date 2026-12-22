// Восемь видов Глиммов. Вид, пропорции и личные приметы читаются из ДНК,
// поэтому даже два лисёнка с одинаковым видом выглядят по-разному.
import { Sculpt, RGB, V3 } from "./sculpt";
import * as THREE from "three";

export const SPECIES = [
  { id: "fox", name: "Искролис", about: "Быстрый огонёк с пушистым хвостом. Первым замечает звёзды." },
  { id: "cat", name: "Мурлун", about: "Лунный кот с усами. Делает вид, что ему всё равно." },
  { id: "bear", name: "Бурик", about: "Медвежонок-добряк. Обнимает всех, кто не убежал." },
  { id: "ghost", name: "Шёпот", about: "Дух тумана. Не касается земли и любит шутить." },
  { id: "axolotl", name: "Аксолька", about: "Житель светящегося озера. Улыбается даже во сне." },
  { id: "owl", name: "Ухля", about: "Ночной мудрец. Знает все тропинки мира." },
  { id: "dragon", name: "Дракоша", about: "Маленький дракон с большим мнением о себе." },
  { id: "bunny", name: "Лунокрол", about: "Кролик с длинными ушами. Слышит, как растёт трава." },
] as const;
export type SpeciesId = (typeof SPECIES)[number]["id"];

export const MARK_NAMES = ["нет", "Звезда", "Полумесяц", "Сердце", "Молния", "Капля", "Ромб"];
export const TEMPERS = [
  { name: "Храбрый", icon: "🦁" },
  { name: "Соня", icon: "😴" },
  { name: "Шалун", icon: "😜" },
  { name: "Мечтатель", icon: "🌙" },
  { name: "Обжора", icon: "🍩" },
  { name: "Умник", icon: "🤓" },
  { name: "Нежный", icon: "🥰" },
  { name: "Упрямый", icon: "😤" },
];

/** Личные приметы: всё, что не видно в основных генах, но отличает питомца от сородичей. */
export type Look = {
  species: number;
  mark: number; // светящийся знак на лбу
  temper: number;
  socks: number; // 0 нет, 1 тёмные, 2 светлые
  mask: number; // 0 нет, 1 полоска на мордочке, 2 тёмная маска
  freckles: boolean;
  head: number;
  ears: number;
  fat: number;
  eye: number;
  tail: number;
  legs: number;
  fluff: number;
};
export function lookOf(dna: number[]): Look {
  const f = (i: number, a: number, b: number) => a + ((dna[i] ?? 128) / 255) * (b - a);
  return {
    species: dna[0] % 8,
    mark: (dna[21] ?? 0) % 7,
    temper: (dna[25] ?? 0) % TEMPERS.length,
    socks: (dna[22] ?? 0) % 3,
    mask: (dna[23] ?? 0) % 3,
    freckles: (dna[27] ?? 0) % 3 === 0,
    head: f(13, 0.95, 1.08),
    ears: f(14, 0.82, 1.28),
    fat: f(15, 0.9, 1.16),
    eye: f(16, 0.92, 1.12),
    tail: f(18, 0.85, 1.25),
    legs: f(19, 0.9, 1.12),
    fluff: f(24, 0.7, 1.25),
  };
}

export type Palette = { main: RGB; dark: RGB; light: RGB; accent: RGB; skin: RGB };
/** Что скульптору нужно знать о виде, чтобы потом посадить глаза, нос и одежду. */
export type Plan = {
  gait: "quad" | "biped" | "float";
  coat: "fur" | "skin" | "scales" | "feathers" | "ghost";
  furLen: number;
  /** центр и радиус головы */
  head: V3;
  headR: V3;
  /** глаза: смещение вбок, высота, радиус */
  eye: { x: number; y: number; r: number };
  nose: null | "button" | "triangle" | "beak" | "dots";
  mouthY: number;
  mouthW: number;
  whiskers?: boolean;
  /** шея: высота и примерный радиус */
  neck: { y: number; r: number; z: number };
  /** где растут рожки */
  horn: { x: number; z: number };
  tailTip: V3;
  hatY: number;
};

const mix = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const S2 = [-1, 1];
const nm = (s: number) => (s < 0 ? "L" : "R");

export function sculptSpecies(id: SpeciesId, P: Palette, L: Look, stage: number, bigTail: boolean): { s: Sculpt; plan: Plan } {
  const s = new Sculpt();
  // малыши головастые и коротколапые, взрослые — с полной «причёской»
  const baby = stage === 1;
  const adult = stage === 3;
  const hs = L.head * (baby ? 1.08 : stage === 2 ? 1.03 : 1);
  const es = L.ears * (baby ? 0.78 : stage === 2 ? 0.92 : 1);
  const ts = L.tail * (baby ? 0.7 : 1) * (bigTail ? 1.25 : 1);
  const fl = L.fluff * (baby ? 0.7 : adult ? 1.15 : 0.95);
  const F = L.fat;
  const sock = L.socks === 1 ? P.dark : L.socks === 2 ? P.light : mix(P.main, P.dark, 0.25);
  const face = L.mask === 2 ? mix(P.dark, P.main, 0.25) : P.light;
  const { main, dark, light, accent, skin } = P;
  s.bone("root", [0, 0, 0]);

  const quad = (bodyY: number, o: { len: number; r: number; headY: number; headZ: number; leg: number }) => {
    s.bone("body", [0, bodyY, -0.05], "root");
    s.bone("head", [0, bodyY + 0.24, o.headZ - 0.14], "body");
    for (const d of S2) {
      s.bone(`legF${nm(d)}`, [0.17 * d * F, bodyY - 0.05, o.len * 0.62], "body");
      s.bone(`legB${nm(d)}`, [0.18 * d * F, bodyY - 0.05, -o.len * 0.85], "body");
      s.bone(`ear${nm(d)}`, [0.24 * d * hs, o.headY + 0.24, o.headZ - 0.05], "head");
    }
    s.bone("tail1", [0, bodyY + 0.05, -o.len - 0.12], "body");
    s.bone("tail2", [0, bodyY + 0.2, -o.len - 0.4], "tail1");
    s.bone("tail3", [0, bodyY + 0.5, -o.len - 0.6], "tail2");
    s.ell("body", main, [0, bodyY, -0.08], [o.r * F, o.r * 0.96 * F, o.len + 0.08], { k: 0.12, fur: 0.7 });
    s.ell("body", light, [0, bodyY - 0.08, 0.06], [o.r * 0.8 * F, o.r * 0.82, o.len * 0.85], { k: 0.12, fur: 0.6, pat: 0 });
    for (const d of S2)
      for (const [n, z, w] of [["F", o.len * 0.62, 0], ["B", -o.len * 0.85, 1]] as [string, number, number][]) {
        const x = (0.17 + w * 0.02) * d * F;
        s.cone(`leg${n}${nm(d)}`, main, [x, bodyY - 0.06, z], [x, 0.12, z + 0.02], o.leg * (1.15 + w * 0.25), o.leg * 0.92, { k: 0.09, fur: 0.4, pat: 0.5 });
        s.ell(`leg${n}${nm(d)}`, sock, [x, 0.085, z + 0.045], [o.leg * 1.08, 0.085, o.leg * 1.36], { k: 0.06, fur: 0.18, pat: 0 });
        // пальчики
        for (const t of [-1, 0, 1]) s.ell(`leg${n}${nm(d)}`, sock, [x + t * o.leg * 0.58, 0.06, z + 0.045 + o.leg * (1.22 - Math.abs(t) * 0.16)], [0.042, 0.048, 0.05], { k: 0.022, fur: 0.02, pat: 0 });
      }
  };
  const biped = (bodyY: number, r: V3, legX: number, leg: number, armY: number, armLen: number, arm: number, col = main, paw = sock) => {
    s.bone("body", [0, bodyY - 0.18, 0], "root");
    s.bone("head", [0, bodyY + r[1] * 0.75, 0.02], "body");
    for (const d of S2) {
      s.bone(`legB${nm(d)}`, [legX * d, bodyY - r[1] * 0.55, 0], "root");
      s.bone(`arm${nm(d)}`, [(r[0] * 0.82) * d, armY, 0.06], "body");
    }
    s.ell("body", main, [0, bodyY, 0], r, { k: 0.12, fur: 0.65 });
    for (const d of S2) {
      s.cone(`legB${nm(d)}`, col, [legX * d, bodyY - r[1] * 0.55, 0], [legX * 1.08 * d, 0.13, 0.03], leg * 1.2, leg, { k: 0.1, fur: 0.4, pat: 0.4 });
      s.ell(`legB${nm(d)}`, paw, [legX * 1.12 * d, 0.095, 0.1], [leg * 1.08, 0.095, leg * 1.5], { k: 0.06, fur: 0.15, pat: 0 });
      const ax = r[0] * 0.86;
      s.cone(`arm${nm(d)}`, col, [ax * d, armY, 0.04], [(ax + armLen * 0.62) * d, armY - armLen * 0.78, 0.14], arm, arm * 0.86, { k: 0.08, fur: 0.45, pat: 0.4 });
      s.ell(`arm${nm(d)}`, paw, [(ax + armLen * 0.7) * d, armY - armLen * 0.88, 0.17], [arm * 1.02, arm * 1.02, arm * 1.02], { k: 0.05, fur: 0.15, pat: 0 });
    }
  };
  const tailBones = (a: V3, b: V3, c: V3) => {
    s.bone("tail1", a, "body");
    s.bone("tail2", b, "tail1");
    s.bone("tail3", c, "tail2");
  };
  /** Острое ухо с вырезанной раковиной. */
  const earUp = (d: number, base: V3, tip: V3, w: number, col: RGB, tipCol: RGB, inner: RGB) => {
    const b = `ear${nm(d)}`;
    const mid: V3 = [base[0] + (tip[0] - base[0]) * 0.72, base[1] + (tip[1] - base[1]) * 0.72, base[2] + (tip[2] - base[2]) * 0.72];
    s.cone(b, col, base, mid, w, w * 0.42, { k: 0.05, flat: 2.3, fur: 0.3, pat: 0 });
    s.cone(b, tipCol, mid, tip, w * 0.42, 0.022, { k: 0.05, flat: 2.0, fur: 0.35, pat: 0 });
    const f = 0.075;
    const at = (t: number, dz: number): V3 => [base[0] + (tip[0] - base[0]) * t, base[1] + (tip[1] - base[1]) * t, base[2] + (tip[2] - base[2]) * t + dz];
    s.cone(b, inner, at(0.12, f), at(0.72, f * 0.72), w * 0.62, w * 0.14, { k: 0.025, flat: 1.5, fur: 0.05, pat: 0, carve: true });
  };

  switch (id) {
    case "fox": {
      const bY = 0.5 * L.legs;
      const hy = bY + 0.56;
      const hz = 0.24;
      quad(bY, { len: 0.34, r: 0.27, headY: hy, headZ: hz, leg: 0.088 });
      s.ell("body", light, [0, bY + 0.12, 0.27], [0.22 * fl, 0.25 * fl, 0.17], { k: 0.12, fur: 1, pat: 0 });
      s.ell("head", main, [0, hy, hz], [0.42 * hs, 0.36 * hs, 0.36 * hs], { k: 0.1, fur: 0.45 });
      for (const d of S2) {
        // щёки с острыми кисточками
        s.cone("head", light, [0.2 * d * hs, hy - 0.13, hz + 0.1], [0.45 * d * hs, hy - 0.17, hz - 0.02], 0.19 * hs, 0.045, { k: 0.1, fur: 0.75 * fl, pat: 0 });
        earUp(d, [0.25 * d * hs, hy + 0.2, hz - 0.04], [0.4 * d * hs * (0.8 + es * 0.2), hy + 0.3 + 0.36 * es, hz - 0.1], 0.165, main, dark, skin);
      }
      s.cone("head", face, [0, hy - 0.12, hz + 0.2], [0, hy - 0.15, hz + 0.45], 0.18 * hs, 0.072, { k: 0.12, fur: 0.12, pat: 0 });
      const tz = -0.48;
      s.cone("tail1", main, [0, bY + 0.04, tz + 0.1], [0, bY + 0.12, tz - 0.24 * ts], 0.08, 0.17 * ts, { k: 0.1, fur: 0.9 });
      s.cone("tail2", main, [0, bY + 0.12, tz - 0.24 * ts], [0, bY + 0.44 * ts, tz - 0.42 * ts], 0.17 * ts, 0.21 * ts, { k: 0.1, fur: 1 });
      s.cone("tail3", light, [0, bY + 0.5 * ts, tz - 0.42 * ts], [0.02, bY + 0.98 * ts, tz - 0.26 * ts], 0.2 * ts, 0.02, { k: 0.08, mid: 0.16 * ts, fur: 1, pat: 0 });
      return { s, plan: { gait: "quad", coat: "fur", furLen: 0.075, head: [0, hy, hz], headR: [0.42 * hs, 0.36 * hs, 0.36 * hs], eye: { x: 0.2 * hs, y: hy + 0.0, r: 0.108 * L.eye }, nose: "button", mouthY: hy - 0.22, mouthW: 0.1, neck: { y: bY + 0.2, r: 0.24, z: 0.16 }, horn: { x: 0.12, z: hz + 0.12 }, tailTip: [0.02, bY + 1.0 * ts, tz - 0.26 * ts], hatY: hy + 0.3 * hs } };
    }
    case "cat": {
      const bY = 0.48 * L.legs;
      const hy = bY + 0.53;
      const hz = 0.23;
      quad(bY, { len: 0.33, r: 0.26, headY: hy, headZ: hz, leg: 0.092 });
      s.ell("body", light, [0, bY + 0.1, 0.25], [0.2 * fl, 0.2 * fl, 0.15], { k: 0.12, fur: 0.9, pat: 0 });
      s.ell("head", main, [0, hy, hz], [0.44 * hs, 0.36 * hs, 0.35 * hs], { k: 0.1, fur: 0.4 });
      for (const d of S2) {
        s.ell("head", main, [0.26 * d * hs, hy - 0.1, hz + 0.06], [0.2 * hs, 0.17 * hs, 0.2 * hs], { k: 0.12, fur: 0.6 });
        s.ell("head", face, [0.065 * d, hy - 0.145, hz + 0.31 * hs], [0.095, 0.075, 0.075], { k: 0.05, fur: 0.08, pat: 0 });
        earUp(d, [0.26 * d * hs, hy + 0.21, hz - 0.02], [0.37 * d * hs, hy + 0.27 + 0.24 * es, hz - 0.05], 0.15, main, mix(main, dark, 0.7), skin);
      }
      s.ell("head", face, [0, hy - 0.215, hz + 0.27 * hs], [0.08, 0.06, 0.07], { k: 0.05, fur: 0.08, pat: 0 });
      const tz = -0.46;
      s.cone("tail1", main, [0, bY + 0.05, tz + 0.08], [0, bY + 0.1, tz - 0.26], 0.075, 0.072, { k: 0.08, fur: 0.4 });
      s.cone("tail2", main, [0, bY + 0.1, tz - 0.26], [0.03, bY + 0.5 * ts, tz - 0.4], 0.072, 0.074, { k: 0.06, fur: 0.45 });
      s.cone("tail3", mix(main, dark, 0.6), [0.03, bY + 0.5 * ts, tz - 0.4], [0.1, bY + 0.86 * ts, tz - 0.24], 0.076, 0.085 * (bigTail ? 1.7 : 1), { k: 0.06, fur: 0.6, pat: 0 });
      return { s, plan: { gait: "quad", coat: "fur", furLen: 0.055, head: [0, hy, hz], headR: [0.44 * hs, 0.36 * hs, 0.35 * hs], eye: { x: 0.2 * hs, y: hy + 0.0, r: 0.118 * L.eye }, nose: "triangle", mouthY: hy - 0.155, mouthW: 0.085, whiskers: true, neck: { y: bY + 0.2, r: 0.23, z: 0.14 }, horn: { x: 0.12, z: hz + 0.1 }, tailTip: [0.1, bY + 0.93 * ts, tz - 0.22], hatY: hy + 0.31 * hs } };
    }
    case "bear": {
      const bY = 0.55;
      biped(bY, [0.36 * F, 0.36, 0.32 * F], 0.19 * F, 0.125, bY + 0.14, 0.24 * L.legs, 0.112);
      const hy = 1.12;
      const hz = 0.05;
      s.ell("body", light, [0, bY - 0.02, 0.13 * F], [0.27 * F, 0.29, 0.22 * F], { k: 0.07, fur: 0.55, pat: 0 });
      s.ell("head", main, [0, hy, hz], [0.45 * hs, 0.39 * hs, 0.38 * hs], { k: 0.12, fur: 0.55 });
      for (const d of S2) {
        s.bone(`ear${nm(d)}`, [0.3 * d * hs, hy + 0.25, hz - 0.03], "head");
        s.ell("head", main, [0.24 * d * hs, hy - 0.13, hz + 0.08], [0.2, 0.17, 0.19], { k: 0.12, fur: 0.75 * fl });
        s.ell(`ear${nm(d)}`, main, [0.33 * d * hs, hy + 0.32 * hs, hz - 0.04], [0.145 * es, 0.145 * es, 0.08], { k: 0.05, fur: 0.45, pat: 0 });
        s.ell(`ear${nm(d)}`, light, [0.33 * d * hs, hy + 0.32 * hs, hz + 0.05], [0.085 * es, 0.085 * es, 0.05], { k: 0.03, fur: 0.1, pat: 0, carve: true });
      }
      s.ell("head", face, [0, hy - 0.11, hz + 0.31 * hs], [0.17, 0.13, 0.15], { k: 0.07, fur: 0.15, pat: 0 });
      s.ell("head", main, [0, hy + 0.37 * hs, hz + 0.04], [0.1 * fl, 0.09 * fl, 0.09], { k: 0.09, fur: 1 });
      const tz = -0.3 * F;
      tailBones([0, bY - 0.12, tz + 0.05], [0, bY - 0.1, tz - 0.06], [0, bY - 0.08, tz - 0.12]);
      s.ell("tail2", light, [0, bY - 0.1, tz - 0.05], [0.12 * ts, 0.12 * ts, 0.11 * ts], { k: 0.05, fur: 0.9, pat: 0 });
      return { s, plan: { gait: "biped", coat: "fur", furLen: 0.06, head: [0, hy, hz], headR: [0.45 * hs, 0.39 * hs, 0.38 * hs], eye: { x: 0.185 * hs, y: hy + 0.03, r: 0.092 * L.eye }, nose: "button", mouthY: hy - 0.16, mouthW: 0.07, neck: { y: 0.8, r: 0.33, z: 0.03 }, horn: { x: 0.14, z: hz + 0.12 }, tailTip: [0, bY - 0.02, tz - 0.16], hatY: hy + 0.34 * hs } };
    }
    case "ghost": {
      const hy = 1.06;
      s.bone("body", [0, 0.62, 0], "root");
      s.bone("head", [0, 0.86, 0], "body");
      s.ell("head", main, [0, hy, 0.02], [0.43 * hs, 0.4 * hs, 0.38 * hs], { k: 0.12, fur: 0, pat: 1 });
      s.cone("body", main, [0, 0.86, 0], [0, 0.5, -0.03], 0.36 * F, 0.36 * F, { k: 0.14, fur: 0 });
      // подол распадается на завитки
      tailBones([0, 0.45, -0.05], [0, 0.32, -0.15], [0, 0.22, -0.3]);
      const n = 6;
      for (let i = 0; i < n; i++) {
        const a = ((i + 0.5) / n) * Math.PI * 2;
        const x = Math.sin(a) * 0.27 * F;
        const z = Math.cos(a) * 0.24 * F - 0.03;
        const back = Math.cos(a) < -0.5;
        s.cone(back ? "tail1" : "body", mix(main, light, 0.4), [x * 0.92, 0.5, z * 0.92], [x * 1.25, 0.22 + (i % 2) * 0.07, z * 1.25], 0.16 * F, 0.035, { k: 0.05, fur: 0, pat: 0.3 });
      }
      s.cone("tail2", mix(main, light, 0.5), [0, 0.42, -0.2], [0.04, 0.24, -0.52 * ts], 0.15, 0.02, { k: 0.08, fur: 0, pat: 0 });
      for (const d of S2) {
        s.bone(`arm${nm(d)}`, [0.34 * d * F, 0.78, 0.08], "body");
        s.bone(`ear${nm(d)}`, [0.2 * d, hy + 0.3, 0], "head");
        s.cone(`arm${nm(d)}`, main, [0.32 * d * F, 0.78, 0.08], [0.52 * d * F, 0.66, 0.22], 0.085, 0.075, { k: 0.08, fur: 0, pat: 0 });
        // мягкие «ушки» капюшона
        s.cone(`ear${nm(d)}`, main, [0.24 * d * hs, hy + 0.24, 0], [0.36 * d * hs, hy + 0.3 + 0.17 * es, -0.04], 0.13, 0.03, { k: 0.09, fur: 0, pat: 0 });
      }
      s.cone("head", mix(main, light, 0.5), [0, hy + 0.33 * hs, -0.02], [0.1, hy + 0.33 + 0.28 * fl, -0.12], 0.13, 0.018, { k: 0.1, fur: 0, pat: 0 });
      return { s, plan: { gait: "float", coat: "ghost", furLen: 0, head: [0, hy, 0.02], headR: [0.43 * hs, 0.4 * hs, 0.38 * hs], eye: { x: 0.18 * hs, y: hy - 0.0, r: 0.115 * L.eye }, nose: null, mouthY: hy - 0.17, mouthW: 0.075, neck: { y: 0.76, r: 0.36, z: 0 }, horn: { x: 0.13, z: 0.1 }, tailTip: [0.04, 0.24, -0.55 * ts], hatY: hy + 0.35 * hs } };
    }
    case "axolotl": {
      const bY = 0.36 * L.legs;
      const hy = bY + 0.37;
      const hz = 0.3;
      quad(bY, { len: 0.36, r: 0.23, headY: hy, headZ: hz, leg: 0.074 });
      s.ell("head", main, [0, hy, hz], [0.5 * hs, 0.33 * hs, 0.37 * hs], { k: 0.12, fur: 0, pat: 1 });
      s.ell("head", light, [0, hy - 0.15, hz + 0.09], [0.38 * hs, 0.17 * hs, 0.27 * hs], { k: 0.1, fur: 0, pat: 0 });
      // пушистые жабры: по три с каждой стороны, на каждой — бахрома
      for (const d of S2)
        for (let i = 0; i < 3; i++) {
          const up = [0.62, 0.2, -0.22][i];
          const len = [0.36, 0.4, 0.32][i] * es;
          const a: V3 = [0.38 * d * hs, hy + 0.02 + (1 - i) * 0.12, hz - 0.13];
          const dir = new THREE.Vector3(d * 0.86, up, -0.34).normalize();
          const tip: V3 = [a[0] + dir.x * len, a[1] + dir.y * len, a[2] + dir.z * len];
          s.cone(`ear${nm(d)}`, skin, a, tip, 0.05, 0.024, { k: 0.04, fur: 0, pat: 0 });
          for (let j = 0; j < 5; j++) {
            const t = 0.3 + j * 0.17;
            const c: V3 = [a[0] + dir.x * len * t, a[1] + dir.y * len * t, a[2] + dir.z * len * t];
            for (const q of S2) {
              const l = 0.095 * es * (1.1 - Math.abs(t - 0.55));
              s.cone(`ear${nm(d)}`, accent, c, [c[0] - dir.y * d * l * q * 0.9 + dir.x * l * 0.45, c[1] + Math.abs(dir.x) * l * q * 0.9 + dir.y * l * 0.45, c[2] - 0.02], 0.02, 0.013, { k: 0.018, fur: 0, pat: 0 });
            }
          }
        }
      const tz = -0.46;
      s.cone("tail1", main, [0, bY, tz + 0.08], [0, bY + 0.02, tz - 0.3 * ts], 0.17, 0.11, { k: 0.12, fur: 0 });
      s.cone("tail2", main, [0, bY + 0.02, tz - 0.3 * ts], [0, bY + 0.12, tz - 0.62 * ts], 0.11, 0.06, { k: 0.08, fur: 0 });
      // хвостовой плавник: узкий по x
      s.ell("tail2", accent, [0, bY + 0.13, tz - 0.36 * ts], [0.026, 0.2 * ts, 0.34 * ts], { k: 0.05, fur: 0, pat: 0 });
      s.ell("tail3", accent, [0, bY + 0.14, tz - 0.66 * ts], [0.024, 0.17 * ts, 0.24 * ts], { k: 0.05, fur: 0, pat: 0 });
      s.ell("body", accent, [0, bY + 0.24 * F, -0.12], [0.024, 0.1, 0.27], { k: 0.05, fur: 0, pat: 0 });
      return { s, plan: { gait: "quad", coat: "skin", furLen: 0, head: [0, hy, hz], headR: [0.5 * hs, 0.33 * hs, 0.37 * hs], eye: { x: 0.31 * hs, y: hy + 0.03, r: 0.088 * L.eye }, nose: "dots", mouthY: hy - 0.09, mouthW: 0.17, neck: { y: bY + 0.05, r: 0.24, z: 0.12 }, horn: { x: 0.15, z: hz + 0.05 }, tailTip: [0, bY + 0.2, tz - 0.92 * ts], hatY: hy + 0.28 * hs } };
    }
    case "owl": {
      const bY = 0.58;
      s.bone("body", [0, 0.4, 0], "root");
      s.bone("head", [0, 0.84, 0.02], "body");
      const hy = 1.04;
      const hz = 0.05;
      s.ell("body", main, [0, bY, 0], [0.38 * F, 0.42, 0.34 * F], { k: 0.14, fur: 0.35 });
      s.ell("body", light, [0, bY - 0.04, 0.12 * F], [0.28 * F, 0.34, 0.24 * F], { k: 0.07, fur: 0.35, pat: 0 });
      s.ell("head", main, [0, hy, hz], [0.45 * hs, 0.36 * hs, 0.36 * hs], { k: 0.14, fur: 0.35 });
      for (const d of S2) {
        s.bone(`leg${"B"}${nm(d)}`, [0.16 * d, 0.26, 0.02], "root");
        s.bone(`arm${nm(d)}`, [0.34 * d * F, 0.8, -0.02], "body");
        s.bone(`ear${nm(d)}`, [0.28 * d * hs, hy + 0.22, hz], "head");
        // лицевые диски
        s.ell("head", light, [0.18 * d * hs, hy + 0.0, hz + 0.24 * hs], [0.205 * hs, 0.215 * hs, 0.12 * hs], { k: 0.035, fur: 0.12, pat: 0 });
        s.cone(`ear${nm(d)}`, main, [0.25 * d * hs, hy + 0.22 * hs, hz + 0.04], [0.45 * d * hs, hy + 0.3 + 0.22 * es, hz - 0.08], 0.13, 0.02, { k: 0.08, fur: 0.6 * fl, pat: 0 });
        // крылья из трёх рядов перьев
        s.ell(`arm${nm(d)}`, mix(main, dark, 0.45), [0.42 * d * F, 0.66, 0.0], [0.1, 0.25, 0.22], { k: 0.04, fur: 0.2, pat: 0.6, rot: [0.25, 0, 0.2 * d] });
        for (let i = 0; i < 5; i++) s.cone(`arm${nm(d)}`, i % 2 ? mix(dark, main, 0.25) : accent, [0.47 * d * F, 0.56 - i * 0.015, 0.1 - i * 0.075], [0.53 * d * F, 0.27 + i * 0.03, 0.05 - i * 0.115], 0.06, 0.028, { k: 0.016, fur: 0.02, pat: 0 });
        s.cone(`legB${nm(d)}`, light, [0.16 * d, 0.28, 0.02], [0.17 * d, 0.13, 0.03], 0.13, 0.08, { k: 0.1, fur: 0.4, pat: 0 });
        for (const t of [-1, 0, 1]) s.cone(`legB${nm(d)}`, accent, [0.17 * d, 0.07, 0.05], [0.17 * d + t * 0.085, 0.04, 0.2 - Math.abs(t) * 0.03], 0.05, 0.032, { k: 0.03, fur: 0, pat: 0 });
      }
      const tz = -0.3 * F;
      tailBones([0, 0.34, tz], [0, 0.26, tz - 0.12], [0, 0.2, tz - 0.22]);
      for (const t of [-1, 0, 1]) s.cone("tail1", t ? main : dark, [t * 0.07, 0.36, tz + 0.04], [t * 0.15, 0.16, tz - 0.26 * ts], 0.075, 0.05, { k: 0.03, fur: 0.1, pat: 0 });
      return { s, plan: { gait: "biped", coat: "feathers", furLen: 0.05, head: [0, hy, hz], headR: [0.45 * hs, 0.36 * hs, 0.36 * hs], eye: { x: 0.17 * hs, y: hy + 0.02, r: 0.135 * L.eye }, nose: "beak", mouthY: hy - 0.13, mouthW: 0, neck: { y: 0.8, r: 0.38, z: 0.02 }, horn: { x: 0.11, z: hz + 0.08 }, tailTip: [0, 0.2, tz - 0.32 * ts], hatY: hy + 0.31 * hs } };
    }
    case "dragon": {
      const bY = 0.56;
      biped(bY, [0.33 * F, 0.36, 0.31 * F], 0.2 * F, 0.125, bY + 0.14, 0.22 * L.legs, 0.085, main, mix(main, dark, 0.3));
      const hy = 1.12;
      const hz = 0.08;
      s.ell("body", light, [0, bY - 0.01, 0.12 * F], [0.23 * F, 0.32, 0.22 * F], { k: 0.04, fur: 0, pat: 0 });
      s.ell("head", main, [0, hy, hz], [0.4 * hs, 0.36 * hs, 0.36 * hs], { k: 0.12, fur: 0 });
      s.ell("head", main, [0, hy - 0.11, hz + 0.3 * hs], [0.235 * hs, 0.15 * hs, 0.2 * hs], { k: 0.12, fur: 0, pat: 0.3 });
      s.ell("head", light, [0, hy - 0.2, hz + 0.25 * hs], [0.2 * hs, 0.085, 0.19 * hs], { k: 0.05, fur: 0, pat: 0 });
      for (const d of S2) {
        s.bone(`ear${nm(d)}`, [0.33 * d * hs, hy + 0.06, hz - 0.08], "head");
        s.bone(`wing${nm(d)}`, [0.13 * d, 0.76, -0.24 * F], "body");
        // надбровья и ноздри
        s.ell("head", main, [0.19 * d * hs, hy + 0.16, hz + 0.24 * hs], [0.12, 0.05, 0.09], { k: 0.06, fur: 0, pat: 0, rot: [0, 0, 0.25 * d] });
        s.ell("head", mix(main, light, 0.3), [0.09 * d, hy - 0.045, hz + 0.45 * hs], [0.05, 0.042, 0.045], { k: 0.04, fur: 0, pat: 0 });
        // ушные плавники
        for (let i = 0; i < 3; i++) s.cone(`ear${nm(d)}`, i === 1 ? accent : mix(accent, main, 0.4), [0.33 * d * hs, hy + 0.06 - i * 0.05, hz - 0.08], [(0.42 + 0.17 * es) * d * hs, hy + 0.27 * es - i * 0.17, hz - 0.2], 0.06, 0.018, { k: 0.05, flat: 1.6, fur: 0, pat: 0 });
      }
      // гребень на затылке и спине
      for (let i = 0; i < 7; i++) {
        const a = i / 6;
        const y = hy + 0.36 * hs - a * 0.92;
        const z = hz - 0.04 - Math.sin(Math.min(1, a * 1.3) * Math.PI * 0.62) * 0.36;
        const sz = (0.13 - Math.abs(a - 0.25) * 0.09) * fl;
        s.cone(i < 3 ? "head" : "body", accent, [0, y, z], [0, y + sz * 0.9, z - sz * 0.9], 0.05, 0.014, { k: 0.03, fur: 0, pat: 0 });
      }
      const tz = -0.24 * F;
      tailBones([0, 0.36, tz], [0, 0.2, tz - 0.3], [0, 0.2, tz - 0.62]);
      s.cone("tail1", main, [0, 0.4, tz + 0.02], [0, 0.2, tz - 0.3 * ts], 0.2, 0.125, { k: 0.12, fur: 0 });
      s.cone("tail2", main, [0, 0.2, tz - 0.3 * ts], [0, 0.17, tz - 0.62 * ts], 0.125, 0.075, { k: 0.08, fur: 0 });
      s.cone("tail3", main, [0, 0.17, tz - 0.62 * ts], [0, 0.32, tz - 0.86 * ts], 0.075, 0.04, { k: 0.06, fur: 0 });
      s.cone("tail3", accent, [0, 0.34, tz - 0.86 * ts], [0, 0.55, tz - 0.94 * ts], 0.1, 0.012, { k: 0.03, flat: 1, fur: 0, pat: 0 });
      return { s, plan: { gait: "biped", coat: "scales", furLen: 0, head: [0, hy, hz], headR: [0.4 * hs, 0.36 * hs, 0.36 * hs], eye: { x: 0.21 * hs, y: hy + 0.05, r: 0.108 * L.eye }, nose: null, mouthY: hy - 0.165, mouthW: 0.14, neck: { y: 0.82, r: 0.26, z: 0.02 }, horn: { x: 0.2, z: hz - 0.05 }, tailTip: [0, 0.57, tz - 0.95 * ts], hatY: hy + 0.31 * hs } };
    }
    default: {
      const bY = 0.5;
      biped(bY, [0.31 * F, 0.33, 0.29 * F], 0.17 * F, 0.112, bY + 0.15, 0.2 * L.legs, 0.085);
      const hy = 1.0;
      const hz = 0.05;
      s.ell("body", light, [0, bY, 0.11 * F], [0.23 * F, 0.27, 0.21 * F], { k: 0.07, fur: 0.6, pat: 0 });
      s.ell("body", light, [0, bY + 0.24, 0.12], [0.22 * fl, 0.12 * fl, 0.18], { k: 0.1, fur: 1, pat: 0 });
      s.ell("head", main, [0, hy, hz], [0.41 * hs, 0.37 * hs, 0.36 * hs], { k: 0.12, fur: 0.5 });
      for (const d of S2) {
        const b = `ear${nm(d)}`;
        s.bone(b, [0.16 * d * hs, hy + 0.3, hz - 0.03], "head");
        s.ell("head", main, [0.23 * d * hs, hy - 0.12, hz + 0.1], [0.18, 0.15, 0.17], { k: 0.12, fur: 0.65 });
        s.ell("head", face, [0.055 * d, hy - 0.13, hz + 0.32 * hs], [0.085, 0.07, 0.07], { k: 0.05, fur: 0.08, pat: 0 });
        // длинные уши: одно стоит, второе у части кроликов заломлено
        const bend = d > 0 && L.socks !== 0;
        const a: V3 = [0.16 * d * hs, hy + 0.27, hz - 0.03];
        const m: V3 = [0.24 * d * hs, hy + 0.3 + 0.32 * es, hz - 0.07];
        const t: V3 = bend ? [0.48 * d * hs, hy + 0.22 + 0.32 * es, hz + 0.05] : [0.3 * d * hs, hy + 0.34 + 0.64 * es, hz - 0.12];
        s.cone(b, main, a, m, 0.085, 0.125, { k: 0.06, flat: 1.9, fur: 0.35, pat: 0 });
        s.cone(b, mix(main, dark, 0.35), m, t, 0.125, 0.05, { k: 0.06, flat: bend ? 1 : 1.9, fur: 0.4, pat: 0 });
        s.cone(b, skin, [a[0] + 0.012 * d, a[1] + 0.09, a[2] + 0.085], [m[0], m[1] + (bend ? -0.02 : 0.1), m[2] + 0.085], 0.045, 0.07, { k: 0.025, flat: 1.4, fur: 0.04, pat: 0, carve: true });
      }
      const tz = -0.27 * F;
      tailBones([0, bY - 0.08, tz + 0.05], [0, bY - 0.05, tz - 0.05], [0, bY - 0.02, tz - 0.12]);
      s.ell("tail2", light, [0, bY - 0.06, tz - 0.08], [0.15 * ts, 0.15 * ts, 0.14 * ts], { k: 0.04, fur: 1, pat: 0 });
      return { s, plan: { gait: "biped", coat: "fur", furLen: 0.06, head: [0, hy, hz], headR: [0.41 * hs, 0.37 * hs, 0.36 * hs], eye: { x: 0.195 * hs, y: hy + 0.03, r: 0.115 * L.eye }, nose: "triangle", mouthY: hy - 0.145, mouthW: 0.07, whiskers: true, neck: { y: 0.74, r: 0.28, z: 0.04 }, horn: { x: 0.1, z: hz + 0.13 }, tailTip: [0, bY + 0.04, tz - 0.22], hatY: hy + 0.32 * hs } };
    }
  }
}
