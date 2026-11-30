// Бой 2 на 2. Те же приёмы и формулы, что в дуэли (battle.ts), только у каждого бойца есть цель.
//   Удар по тому, кто защищается: почти всё отражено, и защитник контратакует.
//   Удар по тому, кто готовит стихию: +20% урона, и стихия сбита.
//   Стихия по защищающемуся пробивает защиту (+15%).
//   Защита ни на кого не направлена: она закрывает от всех ударов сразу.
// В бою один на один эти правила дают ровно resolveRound().
import { Fighter, Hit, MAX_ENERGY, MAX_ROUNDS, Move, SPECIAL_COST, botMove, elementMult } from "./battle";

export type Side = 0 | 1;
export type Slot = 0 | 1;
export type Team = [Fighter, Fighter];
export type Unit = { side: Side; slot: Slot };
export type Order = { move: Move; target: Slot };
export type TeamHit = Hit & { from: Unit; to: Unit };
export type TeamRound = {
  round: number;
  /** фактические приёмы (стихия без энергии становится ударом) */
  moves: [[Move, Move], [Move, Move]];
  targets: [[Slot, Slot], [Slot, Slot]];
  /** сбитая стихия или стихия без энергии */
  fizzled: [[boolean, boolean], [boolean, boolean]];
  /** кто сегодня бездействует (без сознания) */
  out: [[boolean, boolean], [boolean, boolean]];
  hits: TeamHit[];
  hp: [[number, number], [number, number]];
  energy: [[number, number], [number, number]];
  text: string;
};

export const alive = (f: Fighter) => f.hp > 0;
const SLOTS: Slot[] = [0, 1];
const SIDES: Side[] = [0, 1];

/** Если выбранная цель уже без сознания, бьём оставшуюся. */
export function liveTarget(team: Team, want: Slot): Slot {
  if (alive(team[want])) return want;
  return alive(team[1 - want]) ? ((1 - want) as Slot) : want;
}

/** Один раунд 2 на 2. rnd — байт случайности на каждого бойца: rnd[side*2+slot]. */
export function resolveTeamRound(teams: [Team, Team], orders: [[Order, Order], [Order, Order]], rnd: number[], round: number): TeamRound {
  const out = SIDES.map((s) => SLOTS.map((k) => !alive(teams[s][k]))) as TeamRound["out"];
  const moves = SIDES.map((s) => SLOTS.map((k) => orders[s][k].move)) as TeamRound["moves"];
  const targets = SIDES.map((s) => SLOTS.map((k) => liveTarget(teams[1 - s], orders[s][k].target))) as TeamRound["targets"];
  const fizzled = [
    [false, false],
    [false, false],
  ] as TeamRound["fizzled"];
  for (const s of SIDES)
    for (const k of SLOTS) {
      if (out[s][k]) continue;
      if (moves[s][k] === 2 && teams[s][k].energy < SPECIAL_COST) {
        moves[s][k] = 0;
        fizzled[s][k] = true;
      }
      if (moves[s][k] === 2) teams[s][k].energy -= SPECIAL_COST;
    }

  const hits: TeamHit[] = [];
  const base = (x: Fighter, y: Fighter) => Math.max(3, x.atk - Math.floor(y.def / 2));
  const deal = (from: Unit, to: Unit, pct: number, kind: Hit["kind"]) => {
    const r = rnd[from.side * 2 + from.slot] ?? 0;
    const x = teams[from.side][from.slot];
    const y = teams[to.side][to.slot];
    let d = Math.floor((base(x, y) * pct * (90 + Math.floor(((r & 15) * 20) / 15))) / 10000);
    const crit = kind !== "counter" && (r & 15) === 15;
    if (crit) d = Math.floor((d * 3) / 2);
    hits.push({ dmg: Math.max(1, d), kind, crit, from, to });
  };
  const special = (u: Unit, t: Unit) => Math.floor((150 * elementMult(teams[u.side][u.slot].element, teams[t.side][t.slot].element)) / 100);
  const acting = (s: Side, k: Slot) => !out[s][k];
  const notes: string[] = [];

  // сначала удары: они сбивают стихии
  for (const s of SIDES)
    for (const k of SLOTS) {
      if (!acting(s, k) || moves[s][k] !== 0) continue;
      const me: Unit = { side: s, slot: k };
      const to: Unit = { side: (1 - s) as Side, slot: targets[s][k] };
      const tm = moves[to.side][to.slot];
      if (tm === 1) {
        deal(me, to, 30, "strike");
        deal(to, me, 40, "counter");
        notes.push(`${teams[to.side][to.slot].name} отразил удар`);
      } else if (tm === 2 && !fizzled[to.side][to.slot]) {
        deal(me, to, 120, "strike");
        fizzled[to.side][to.slot] = true;
        notes.push(`${teams[s][k].name} сбил стихию`);
      } else deal(me, to, 100, "strike");
    }
  // потом стихии, которые не сбили
  for (const s of SIDES)
    for (const k of SLOTS) {
      if (!acting(s, k) || moves[s][k] !== 2 || fizzled[s][k]) continue;
      const me: Unit = { side: s, slot: k };
      const to: Unit = { side: (1 - s) as Side, slot: targets[s][k] };
      const pierce = moves[to.side][to.slot] === 1;
      deal(me, to, pierce ? Math.floor((special(me, to) * 115) / 100) : special(me, to), "special");
      if (pierce) notes.push(`${teams[s][k].name} пробил защиту стихией`);
    }
  for (const h of hits) {
    const f = teams[h.to.side][h.to.slot];
    f.hp = Math.max(0, f.hp - h.dmg);
  }
  for (const s of SIDES) for (const k of SLOTS) if (!out[s][k]) teams[s][k].energy = Math.min(MAX_ENERGY, teams[s][k].energy + 1);

  const ko = SIDES.flatMap((s) => SLOTS.filter((k) => !out[s][k] && !alive(teams[s][k])).map((k) => teams[s][k].name));
  const uniq = [...new Set(notes)];
  let text = uniq.length ? uniq.slice(0, 2).join(", ") + "!" : moves.flat().every((m) => m === 1) ? "Все в защите, копят силы." : "Обмен ударами!";
  if (ko.length) text = `${ko.join(" и ")} без сил! ` + text;
  return {
    round,
    moves,
    targets,
    fizzled,
    out,
    hits,
    hp: SIDES.map((s) => SLOTS.map((k) => teams[s][k].hp)) as TeamRound["hp"],
    energy: SIDES.map((s) => SLOTS.map((k) => teams[s][k].energy)) as TeamRound["energy"],
    text,
  };
}

const teamDown = (t: Team) => !alive(t[0]) && !alive(t[1]);
export const isTeamOver = (teams: [Team, Team], round: number) => teamDown(teams[0]) || teamDown(teams[1]) || round >= MAX_ROUNDS;
/** 0 — победила команда A, 1 — команда B, 2 — ничья. По лимиту раундов решает доля оставшегося здоровья. */
export function teamWinner(teams: [Team, Team]): 0 | 1 | 2 {
  const [a, b] = [teamDown(teams[0]), teamDown(teams[1])];
  if (a && b) return 2;
  if (b) return 0;
  if (a) return 1;
  const share = (t: Team) => (t[0].hp + t[1].hp) / (t[0].maxHp + t[1].maxHp);
  const d = share(teams[0]) - share(teams[1]);
  return Math.abs(d) < 0.005 ? 2 : d > 0 ? 0 : 1;
}

/** Приказ для бойца под управлением бота: цель — самый слабый соперник (иногда случайный). */
export function teamBot(teams: [Team, Team], side: Side, slot: Slot, level: number): Order {
  const me = teams[side][slot];
  const foes = teams[1 - side];
  const live = SLOTS.filter((k) => alive(foes[k]));
  let target: Slot = live[0] ?? 0;
  if (live.length === 2) {
    const weak = foes[0].hp / foes[0].maxHp <= foes[1].hp / foes[1].maxHp ? 0 : 1;
    target = (Math.random() < 0.25 + level * 0.15 ? weak : Math.random() < 0.5 ? 0 : 1) as Slot;
  }
  return { move: botMove(me, foes[target], [], level), target };
}
