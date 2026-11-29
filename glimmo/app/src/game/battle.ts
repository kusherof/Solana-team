// Правила дуэли. Одинаковы для боя с ботом и для PvP в программе:
// programs/glimmo/src/battle.rs повторяет эти формулы байт в байт
// (только целые числа, поэтому везде Math.floor).
//
// Ходы выбираются одновременно, как в «камень-ножницы-бумага»:
//   Защита отражает Удар, Стихия пробивает Защиту, Удар сбивает Стихию.
// Стихия стоит 2 энергии; энергия +1 каждый раунд (максимум 3).

import { Pet } from "./model";

export type Move = 0 | 1 | 2; // 0 удар, 1 защита, 2 стихия
export const MOVE_NAMES = ["Удар", "Защита", "Стихия"];
export const MOVE_ICONS = ["👊", "🛡️", "✨"];
export type Element = 0 | 1 | 2;
export const ELEMENTS = [
  { name: "Огонь", icon: "🔥", color: 0xff7a3d, css: "#ff7a3d" },
  { name: "Вода", icon: "💧", color: 0x3dc8ff, css: "#3dc8ff" },
  { name: "Лист", icon: "🌿", color: 0x6dff7a, css: "#6dff7a" },
];
export const SPECIAL_COST = 2;
export const MAX_ENERGY = 3;
export const MAX_ROUNDS = 12;

export type Fighter = { name: string; dna: number[]; level: number; bond: number; mood: number; form: number; element: Element; hp: number; maxHp: number; atk: number; def: number; energy: number };

export const elementOf = (dna: number[]): Element => (dna[10] % 3) as Element;
/** Огонь бьёт Лист, Лист бьёт Воду, Вода бьёт Огонь. Множитель в процентах (130 или 80). */
export function elementMult(a: Element, b: Element): number {
  if (a === b) return 100;
  return (a === 0 && b === 2) || (a === 2 && b === 1) || (a === 1 && b === 0) ? 130 : 80;
}

export function makeFighter(p: Pick<Pet, "name" | "dna" | "level" | "bond" | "mood" | "form">): Fighter {
  const level = Math.min(p.level, 30);
  const maxHp = 60 + level * 6 + Math.floor(Math.min(p.bond, 80) / 4);
  // Хорошее настроение и «сияющий» облик дают прибавку к атаке
  const atk = Math.floor(((10 + level * 2 + (p.dna[11] % 6)) * (90 + Math.floor(p.mood / 10) + (p.form === 1 ? 5 : 0))) / 100);
  const def = 5 + level + (p.dna[12] % 5);
  return { name: p.name, dna: p.dna, level, bond: p.bond, mood: p.mood, form: p.form, element: elementOf(p.dna), hp: maxHp, maxHp, atk, def, energy: 1 };
}

export type Hit = { dmg: number; kind: "strike" | "special" | "counter"; crit: boolean };
export type RoundResult = {
  round: number;
  moves: [Move, Move];
  /** что получил каждый боец: hits[0] — удары по бойцу A */
  hits: [Hit[], Hit[]];
  fizzled: [boolean, boolean]; // стихия сбита или не хватило энергии
  hp: [number, number];
  energy: [number, number];
  text: string;
};

/** Один раунд. rnd — байт случайности на раунд (0..255). */
export function resolveRound(f: [Fighter, Fighter], moves: [Move, Move], rnd: number, round: number): RoundResult {
  const [a, b] = f;
  const m: [Move, Move] = [...moves] as [Move, Move];
  const fizzled: [boolean, boolean] = [false, false];
  // Стихия без энергии превращается в удар
  for (const i of [0, 1] as const) {
    if (m[i] === 2 && f[i].energy < SPECIAL_COST) {
      m[i] = 0;
      fizzled[i] = true;
    }
  }
  for (const i of [0, 1] as const) if (m[i] === 2) f[i].energy -= SPECIAL_COST;

  const base = (x: Fighter, y: Fighter) => Math.max(3, x.atk - Math.floor(y.def / 2));
  const roll = (i: 0 | 1) => 90 + Math.floor((((rnd >> (i * 4)) & 15) * 20) / 15); // 90..110 %
  const crit = (i: 0 | 1) => ((rnd >> (i * 4)) & 15) === 15;
  const hits: [Hit[], Hit[]] = [[], []];
  const deal = (from: 0 | 1, pct: number, kind: Hit["kind"]) => {
    const x = f[from];
    const y = f[1 - from];
    let d = Math.floor((base(x, y) * pct * roll(from)) / 10000);
    const c = kind !== "counter" && crit(from);
    if (c) d = Math.floor((d * 3) / 2);
    d = Math.max(1, d);
    hits[1 - from].push({ dmg: d, kind, crit: c });
  };
  const special = (i: 0 | 1) => Math.floor((150 * elementMult(f[i].element, f[1 - i].element)) / 100);

  const [ma, mb] = m;
  let text = "";
  if (ma === mb) {
    if (ma === 0) {
      deal(0, 100, "strike");
      deal(1, 100, "strike");
      text = "Обмен ударами!";
    } else if (ma === 1) text = "Оба в защите, копят силы.";
    else {
      deal(0, special(0), "special");
      deal(1, special(1), "special");
      text = "Стихии столкнулись!";
    }
  } else {
    for (const i of [0, 1] as const) {
      const j = (1 - i) as 0 | 1;
      const mi = m[i];
      const mj = m[j];
      if (mi === 1 && mj === 0) {
        // защита против удара: почти всё отражено и контратака
        deal(j, 30, "strike");
        deal(i, 40, "counter");
        text = `${f[i].name} отразил удар и контратаковал!`;
      } else if (mi === 2 && mj === 1) {
        deal(i, Math.floor((special(i) * 115) / 100), "special");
        text = `${f[i].name} пробил защиту стихией!`;
      } else if (mi === 0 && mj === 2) {
        deal(i, 120, "strike");
        fizzled[j] = true;
        text = `${f[i].name} сбил стихию ударом!`;
      }
    }
  }
  for (const i of [0, 1] as const) {
    for (const h of hits[i]) f[i].hp = Math.max(0, f[i].hp - h.dmg);
    f[i].energy = Math.min(MAX_ENERGY, f[i].energy + 1);
  }
  return { round, moves: m, hits, fizzled, hp: [a.hp, b.hp], energy: [a.energy, b.energy], text };
}

export const isOver = (f: [Fighter, Fighter], round: number) => f[0].hp <= 0 || f[1].hp <= 0 || round >= MAX_ROUNDS;
/** 0 — победил A, 1 — победил B, 2 — ничья. При лимите раундов побеждает тот, у кого больше доли здоровья. */
export function winner(f: [Fighter, Fighter]): 0 | 1 | 2 {
  if (f[0].hp <= 0 && f[1].hp <= 0) return 2;
  if (f[1].hp <= 0) return 0;
  if (f[0].hp <= 0) return 1;
  const ra = f[0].hp * f[1].maxHp;
  const rb = f[1].hp * f[0].maxHp;
  return ra > rb ? 0 : rb > ra ? 1 : 2;
}

/** Бот: следит за энергией соперника и своим здоровьем. level 0..2 — сложность. */
export function botMove(me: Fighter, foe: Fighter, history: RoundResult[], level: number): Move {
  const r = Math.random();
  if (level === 0) return (me.energy >= SPECIAL_COST && r < 0.35 ? 2 : r < 0.7 ? 0 : 1) as Move;
  const w = [1, 1, me.energy >= SPECIAL_COST ? 1.2 : 0];
  if (foe.energy >= SPECIAL_COST) w[0] += 1.2; // соперник может ударить стихией — сбиваем её
  if (foe.energy < SPECIAL_COST) w[2] += 0.6; // соперник, скорее всего, ударит или закроется
  const last = history[history.length - 1];
  if (level === 2 && last) {
    // учимся на последнем ходе игрока
    const fm = last.moves[0];
    if (fm === 0) w[1] += 1.2;
    if (fm === 1 && me.energy >= SPECIAL_COST) w[2] += 1.5;
    if (fm === 2) w[0] += 1;
  }
  if (me.hp < me.maxHp * 0.3) w[1] += 0.5;
  const sum = w[0] + w[1] + w[2];
  let x = r * sum;
  for (const i of [0, 1, 2] as const) {
    if ((x -= w[i]) <= 0) return i;
  }
  return 0;
}

/** Рейтинг Эло: K = 32. */
export function elo(ra: number, rb: number, scoreA: number): number {
  const ea = 1 / (1 + 10 ** ((rb - ra) / 400));
  return Math.round(ra + 32 * (scoreA - ea));
}

/** PvP: сколько раундов в заранее заданном плане и как из двух солей получить кубики. */
export const PVP_ROUNDS = 8;

/** PvP: весь бой по двум заранее заданным планам. Кубик раунда r — rnd[r]. Повторяет simulate() в battle.rs. */
export function simulatePvp(f: [Fighter, Fighter], plans: [number[], number[]], rnd: ArrayLike<number>): RoundResult[] {
  const out: RoundResult[] = [];
  for (let r = 0; r < PVP_ROUNDS; r++) {
    out.push(resolveRound(f, [plans[0][r] as Move, plans[1][r] as Move], rnd[r], r + 1));
    if (f[0].hp <= 0 || f[1].hp <= 0) break;
  }
  return out;
}

/** Ожидаемый счёт в промилле при разнице 0, 25 … 800 — та же таблица, что в battle.rs. */
const ELO_TABLE = [500, 464, 429, 394, 360, 327, 297, 267, 240, 215, 192, 170, 151, 133, 118, 104, 91, 80, 70, 61, 53, 46, 40, 35, 31, 27, 23, 20, 17, 15, 13, 11, 10];
/** Изменение рейтинга как в программе. score: 0 поражение, 1 ничья, 2 победа. */
export function eloDelta(me: number, foe: number, score: 0 | 1 | 2): number {
  const d = foe - me;
  const e = d >= 0 ? ELO_TABLE[Math.floor(Math.min(d, 800) / 25)] : 1000 - ELO_TABLE[Math.floor(Math.min(-d, 800) / 25)];
  const x = 32 * (score * 500 - e);
  return Math.trunc((x + (x >= 0 ? 500 : -500)) / 1000);
}
