// PvP-дуэли: общая модель для демо и devnet.
// План — 8 ходов, загаданных заранее. В сеть уходит только хеш
// sha256(ходы || соль || кошелёк); ходы и соль раскрываются потом.
import { Fighter, RoundResult, simulatePvp, winner as battleWinner, PVP_ROUNDS } from "./battle";
import { Pet, TxResult } from "./model";

/** Сколько живёт открытый вызов (OPEN_DUEL_SECONDS в программе). */
export const OPEN_DUEL_SECONDS = 86_400;
export const duelExpired = (d: { state: number; createdAt: number }, t: number) => d.state === 0 && t - d.createdAt > OPEN_DUEL_SECONDS;

export type Stats = { element: number; maxHp: number; atk: number; def: number };
export type DuelSide = { pet: string; owner: string; name: string; dna: number[]; level: number; form: number; hatched: boolean };
export type DuelInfo = {
  key: string;
  /** байты адреса дуэли — входят в «кубик» боя */
  keyBytes: number[];
  id: number;
  /** 0 ждёт соперника, 1 раскрытие ходов, 2 завершена, 3 отменена */
  state: number;
  stake: number;
  a: DuelSide;
  b: DuelSide | null;
  createdAt: number;
  deadline: number;
  revealed: [boolean, boolean];
  moves: [number[] | null, number[] | null];
  salts: [number[] | null, number[] | null];
  stats: [Stats, Stats] | null;
  winner: number; // 0, 1, 2 ничья, 255 нет
  hpEnd: [number, number];
  rounds: number;
  ratingDelta: [number, number];
  mySide: 0 | 1 | null;
  hasPlan: boolean;
};
export type FighterRecord = { rating: number; wins: number; losses: number; draws: number };

export interface PvpApi {
  /** Умеет ли кошелёк восстановить план, которого нет в этом браузере. */
  canRecover?: boolean;
  duels(): Promise<DuelInfo[]>;
  record(pet: string): Promise<FighterRecord>;
  createDuel(pet: Pet, stake: number, moves: number[]): Promise<TxResult>;
  joinDuel(d: DuelInfo, pet: Pet, moves: number[]): Promise<TxResult>;
  revealDuel(d: DuelInfo): Promise<TxResult>;
  claimDuel(d: DuelInfo): Promise<TxResult>;
  cancelDuel(d: DuelInfo): Promise<TxResult>;
}

export const NEW_RECORD: FighterRecord = { rating: 1000, wins: 0, losses: 0, draws: 0 };

export async function sha256(...parts: ArrayLike<number>[]): Promise<number[]> {
  const len = parts.reduce((s, p) => s + p.length, 0);
  const buf = new Uint8Array(len);
  let o = 0;
  for (const p of parts) {
    buf.set(Array.from(p), o);
    o += p.length;
  }
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", buf)));
}

export const randomSalt = () => Array.from(crypto.getRandomValues(new Uint8Array(32)));
export const commitOf = (moves: number[], salt: number[], owner: ArrayLike<number>) => sha256(moves, salt, owner);

/**
 * Соль плана из подписи кошелька. Подпись одного и того же текста всегда одинаковая,
 * поэтому на другом устройстве соль получится та же, и план не потеряется.
 */
export const planSalt = (key: number[], duel: ArrayLike<number>) => sha256(key, duel);

/** Найти ходы, зная соль: планов всего 3^8 = 6561, перебираем и сверяем с хешем из сети. */
export async function recoverPlan(commit: ArrayLike<number>, salt: number[], owner: ArrayLike<number>): Promise<SavedPlan | null> {
  const want = Array.from(commit).join();
  for (let n = 0; n < 3 ** PVP_ROUNDS; n++) {
    const moves = Array.from({ length: PVP_ROUNDS }, (_, i) => Math.floor(n / 3 ** i) % 3);
    if ((await commitOf(moves, salt, owner)).join() === want) return { moves, salt };
  }
  return null;
}

type SavedPlan = { moves: number[]; salt: number[] };
const planKey = (duel: string, owner: string) => `glimmo-plan-${duel}-${owner}`;
export function savePlan(duel: string, owner: string, p: SavedPlan) {
  try {
    localStorage.setItem(planKey(duel, owner), JSON.stringify(p));
  } catch {
    /* пусто */
  }
}
export function loadPlan(duel: string, owner: string): SavedPlan | null {
  try {
    return JSON.parse(localStorage.getItem(planKey(duel, owner)) || "null");
  } catch {
    return null;
  }
}

export const fighterFromStats = (s: Stats, side: DuelSide): Fighter => ({
  name: side.name,
  dna: side.dna,
  level: Math.min(side.level, 30),
  bond: 0,
  mood: 0,
  form: side.form,
  element: s.element as Fighter["element"],
  hp: s.maxHp,
  maxHp: s.maxHp,
  atk: s.atk,
  def: s.def,
  energy: 1,
});

/** Переиграть завершённую дуэль раунд за раундом (тот же расчёт, что в программе). */
export async function replayDuel(d: DuelInfo): Promise<{ fighters: [Fighter, Fighter]; rounds: RoundResult[]; winner: 0 | 1 | 2 } | null> {
  if (!d.stats || !d.b || !d.moves[0] || !d.moves[1] || !d.salts[0] || !d.salts[1]) return null;
  const rnd = await sha256(d.salts[0], d.salts[1], d.keyBytes);
  const f: [Fighter, Fighter] = [fighterFromStats(d.stats[0], d.a), fighterFromStats(d.stats[1], d.b)];
  const sim: [Fighter, Fighter] = [{ ...f[0] }, { ...f[1] }];
  const rounds = simulatePvp(sim, [d.moves[0], d.moves[1]], rnd);
  return { fighters: f, rounds, winner: battleWinner(sim) };
}

/** Сколько энергии будет перед каждым ходом плана и какие «стихии» превратятся в удар. */
export function planEnergy(moves: number[]): { energy: number[]; fizzle: boolean[] } {
  let e = 1;
  const energy: number[] = [];
  const fizzle: boolean[] = [];
  for (let i = 0; i < PVP_ROUNDS; i++) {
    energy.push(e);
    const m = moves[i];
    const fz = m === 2 && e < 2;
    fizzle.push(fz);
    if (m === 2 && !fz) e -= 2;
    e = Math.min(3, e + 1);
  }
  return { energy, fizzle };
}

export const randomPlan = (): number[] => {
  const out: number[] = [];
  let e = 1;
  for (let i = 0; i < PVP_ROUNDS; i++) {
    const m = e >= 2 && Math.random() < 0.4 ? 2 : Math.random() < 0.5 ? 0 : 1;
    out.push(m);
    if (m === 2) e -= 2;
    e = Math.min(3, e + 1);
  }
  return out;
};
