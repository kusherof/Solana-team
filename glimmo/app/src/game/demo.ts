// Демо-режим: та же логика, что в программе, но в браузере (localStorage).
// Таймеры ускорены, чтобы за пару минут пройти весь цикл: яйцо → взрослый → потомство.
// «День заботы» здесь длится минуту, чтобы серия была видна сразу.
import {
  Backend,
  BREED_MOOD_COST,
  BREED_SATIETY_COST,
  GameState,
  HATCH_MOOD,
  HATCH_SATIETY,
  MAX_CHILDREN,
  MIN_MOOD_TO_BREED,
  MIN_SATIETY_TO_BREED,
  MIN_SATIETY_TO_PLAY,
  MOOD_PER_FOOD,
  Params,
  Pet,
  PLAY_MOOD,
  PLAY_SATIETY_COST,
  PLAY_XP,
  SATIETY_PER_FOOD,
  TxResult,
  XP_PER_FOOD,
  addXp,
  breedCost,
  breedWait,
  foodEaten,
  mixDna,
  nameOk,
  now,
  randomBytes,
  rarityScore,
  related,
  stageOf,
  touchCare,
  withDecay,
} from "./model";

import { eloDelta, makeFighter } from "./battle";
import type { Listing, MarketApi } from "./market";
import { DuelInfo, DuelSide, FighterRecord, NEW_RECORD, PvpApi, duelExpired, loadPlan, randomPlan, randomSalt, replayDuel, savePlan } from "./pvp";

const KEY = "glimmo-demo-v2";
const ME = "you";
/** Соперники-призраки в демо раскрывают ходы сразу и ждут вас 2 минуты. */
const DEMO_REVEAL = 120;
/** Через сколько секунд сосед покупает вашего питомца на рынке. */
const DEMO_SALE = 20;

export const DEMO_PARAMS: Params = {
  eggPrice: 50_000_000,
  hatchSeconds: 12,
  decaySeconds: 6,
  foodPerClaim: 10,
  foodCooldown: 20,
  playCooldown: 3,
  breedCooldown: 30,
  breedFoodCost: 3,
  xpPerLevel: 15,
  teenLevel: 3,
  adultLevel: 5,
  carePeriod: 60,
};

type Saved = Omit<GameState, "params">;

function fakeKey(): string {
  const abc = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  return Array.from(randomBytes(44), (b) => abc[b % abc.length]).join("");
}

export function basePet(id: number, name: string, dna: number[], t: number): Pet {
  return {
    key: fakeKey(),
    mint: fakeKey(),
    id,
    name,
    dna,
    dnaB: Array(32).fill(0),
    generation: 0,
    parentA: null,
    parentB: null,
    bornAt: t - 3600,
    hatchAt: t - 3000,
    hatched: true,
    level: 1,
    xp: 0,
    satiety: 70,
    mood: 75,
    lastTick: t,
    lastPlay: 0,
    lastBreed: 0,
    timesFed: 3,
    timesPlayed: 4,
    children: 0,
    bond: 12,
    streak: 2,
    lastCarePeriod: Math.floor(t / DEMO_PARAMS.carePeriod) - 1,
    careMistakes: 0,
    form: 0,
  };
}

function starterPets(): Pet[] {
  // Два готовых питомца: Искра уже взрослая, Луне одно действие до эволюции
  const t = now();
  const a = basePet(0, "Искра", [12, 190, 40, 1, 0, 2, 140, 1, ...randomBytes(24)], t);
  a.level = 5;
  a.form = 1;
  const b = basePet(1, "Луна", [1, 20, 44, 2, 2, 1, 90, 2, ...randomBytes(24)], t);
  b.level = 4;
  b.xp = 45;
  return [a, b];
}

// Соседи по рейтингу (в devnet рейтинг собирается из настоящих аккаунтов)
const NPC_NAMES = ["Пушок", "Комета", "Зефир", "Нова", "Блинчик", "Квазар", "Ириска", "Тень"];
function npcPets(): Pet[] {
  const t = now();
  return NPC_NAMES.map((n, i) => {
    const p = basePet(100 + i, n, randomBytes(32), t);
    p.level = 2 + ((i * 7) % 9);
    p.bond = 5 + i * 9;
    p.generation = i % 3;
    p.owner = fakeKey();
    return p;
  });
}

export class DemoBackend implements Backend, PvpApi, MarketApi {
  kind = "demo" as const;
  private s: Saved & { npcs?: Pet[]; duels?: DuelInfo[]; records?: Record<string, FighterRecord>; market?: Listing[] };

  constructor() {
    let saved: any = null;
    try {
      saved = JSON.parse(localStorage.getItem(KEY) || "null");
    } catch {
      /* пусто */
    }
    this.s = saved ?? { pets: starterPets(), food: 12, sol: 2, lastFoodClaim: 0, totalPets: 2, hasPlayer: true, npcs: npcPets() };
    // те же питомцы при следующем открытии: их портреты уже готовы
    if (!saved) this.save();
  }

  static reset() {
    try {
      localStorage.removeItem(KEY);
    } catch {
      /* пусто */
    }
  }

  private save() {
    try {
      localStorage.setItem(KEY, JSON.stringify(this.s));
    } catch {
      /* пусто */
    }
  }

  private async tx(): Promise<string> {
    await new Promise((r) => setTimeout(r, 300 + Math.random() * 250));
    return "demo-" + Math.random().toString(36).slice(2, 10);
  }

  private put(p: Pet) {
    this.s.pets = this.s.pets.map((x) => (x.key === p.key ? p : x));
    this.save();
  }

  private fresh(pet: Pet): Pet {
    const p = this.s.pets.find((x) => x.key === pet.key);
    if (!p) throw new Error("Питомец не найден");
    return withDecay(p, DEMO_PARAMS);
  }

  async load(): Promise<GameState> {
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { npcs, duels, records, market, ...rest } = structuredClone(this.s);
    return { ...rest, params: DEMO_PARAMS };
  }

  async leaderboard(): Promise<Pet[]> {
    const mine = this.s.pets.filter((p) => p.hatched).map((p) => ({ ...p, owner: "you" }));
    return [...mine, ...(this.s.npcs ?? [])];
  }

  async claimFood(): Promise<TxResult> {
    const t = now();
    if (this.s.lastFoodClaim && t - this.s.lastFoodClaim < DEMO_PARAMS.foodCooldown)
      throw new Error("Кормушка ещё пуста, приходите позже");
    const sig = await this.tx();
    this.s.food += DEMO_PARAMS.foodPerClaim;
    this.s.lastFoodClaim = t;
    this.save();
    return { sig, message: `+${DEMO_PARAMS.foodPerClaim} FOOD` };
  }

  private newEgg(name: string, parents: [Pet, Pet] | null): Pet {
    const t = now();
    const p = basePet(this.s.totalPets++, name, Array(32).fill(0), t);
    Object.assign(p, {
      dna: parents ? [...parents[0].dna] : Array(32).fill(0),
      dnaB: parents ? [...parents[1].dna] : Array(32).fill(0),
      generation: parents ? Math.max(parents[0].generation, parents[1].generation) + 1 : 0,
      parentA: parents?.[0].key ?? null,
      parentB: parents?.[1].key ?? null,
      bornAt: t,
      hatchAt: t + DEMO_PARAMS.hatchSeconds,
      hatched: false,
      level: 0,
      satiety: 0,
      mood: 0,
      timesFed: 0,
      timesPlayed: 0,
      bond: 0,
      streak: 0,
      lastCarePeriod: 0,
    });
    this.s.pets.push(p);
    return p;
  }

  async adopt(name: string): Promise<TxResult> {
    if (!nameOk(name)) throw new Error("Имя: от 1 до 20 символов, без пробелов по краям");
    const price = DEMO_PARAMS.eggPrice / 1e9;
    if (this.s.sol < price) throw new Error("Недостаточно SOL");
    const sig = await this.tx();
    this.s.sol = +(this.s.sol - price - 0.004).toFixed(4);
    const p = this.newEgg(name, null);
    this.save();
    return { sig, newPetKey: p.key, message: "Яйцо уже греется!" };
  }

  async hatch(pet: Pet): Promise<TxResult> {
    const p = this.fresh(pet);
    if (p.hatched) throw new Error("Питомец уже вылупился");
    if (now() < p.hatchAt) throw new Error("Яйцо ещё не готово");
    const sig = await this.tx();
    let dna = randomBytes(32);
    let mutations = 0;
    if (p.generation > 0) ({ dna, mutations } = mixDna(p.dna, p.dnaB, randomBytes(32), randomBytes(32)));
    this.put({ ...p, dna, dnaB: Array(32).fill(0), hatched: true, level: 1, satiety: HATCH_SATIETY, mood: HATCH_MOOD, lastTick: now() });
    return { sig, message: mutations ? `Мутаций: ${mutations}!` : undefined };
  }

  async feed(pet: Pet, amount: number): Promise<TxResult> {
    let p = this.fresh(pet);
    if (!p.hatched) throw new Error("Это ещё яйцо");
    if (p.satiety >= 100) throw new Error("Питомец сыт");
    const eaten = foodEaten(p.satiety, amount);
    if (this.s.food < eaten) throw new Error("Не хватает FOOD — загляните в кормушку");
    const sig = await this.tx();
    this.s.food -= eaten;
    p = {
      ...p,
      satiety: Math.min(100, p.satiety + eaten * SATIETY_PER_FOOD),
      mood: Math.min(100, p.mood + eaten * MOOD_PER_FOOD),
      timesFed: p.timesFed + 1,
    };
    p = touchCare(p, DEMO_PARAMS);
    const r = addXp(p, XP_PER_FOOD * eaten, DEMO_PARAMS);
    this.put(r.pet);
    return { sig, message: `+${eaten * SATIETY_PER_FOOD} сытости · +${r.gained} опыта` };
  }

  async play(pet: Pet): Promise<TxResult> {
    let p = this.fresh(pet);
    if (!p.hatched) throw new Error("Это ещё яйцо");
    if (p.satiety < MIN_SATIETY_TO_PLAY) throw new Error("Питомец слишком голоден");
    if (p.lastPlay && now() - p.lastPlay < DEMO_PARAMS.playCooldown) throw new Error("Питомец устал, подождите");
    const sig = await this.tx();
    p = {
      ...p,
      lastPlay: now(),
      satiety: p.satiety - PLAY_SATIETY_COST,
      mood: Math.min(100, p.mood + PLAY_MOOD),
      timesPlayed: p.timesPlayed + 1,
    };
    p = touchCare(p, DEMO_PARAMS);
    const r = addXp(p, PLAY_XP, DEMO_PARAMS);
    this.put(r.pet);
    return { sig, message: `+${r.gained} опыта` };
  }

  async rename(pet: Pet, name: string): Promise<TxResult> {
    if (!nameOk(name)) throw new Error("Имя: от 1 до 20 символов, без пробелов по краям");
    const sig = await this.tx();
    this.put({ ...this.fresh(pet), name });
    return { sig };
  }

  async breed(a: Pet, b: Pet, name: string): Promise<TxResult> {
    if (!nameOk(name)) throw new Error("Имя: от 1 до 20 символов, без пробелов по краям");
    const pa = this.fresh(a);
    const pb = this.fresh(b);
    if (pa.key === pb.key) throw new Error("Нельзя скрестить питомца с самим собой");
    if (related(pa, pb)) throw new Error("Нельзя скрещивать родителя с его ребёнком");
    for (const p of [pa, pb]) {
      if (stageOf(p, DEMO_PARAMS) !== 3) throw new Error("Для скрещивания нужны два взрослых питомца");
      if (p.children >= MAX_CHILDREN) throw new Error(`У ${p.name} уже максимум детей`);
      if (p.satiety < MIN_SATIETY_TO_BREED) throw new Error(`${p.name} слишком голоден`);
      if (p.mood < MIN_MOOD_TO_BREED) throw new Error(`${p.name} грустит, сначала поиграйте`);
      if (breedWait(p, DEMO_PARAMS) > 0) throw new Error(`${p.name} ещё отдыхает после скрещивания`);
    }
    const cost = breedCost(DEMO_PARAMS, pa, pb);
    if (this.s.food < cost) throw new Error(`Нужно ${cost} FOOD`);
    const sig = await this.tx();
    this.s.food -= cost;
    const t = now();
    const tired = (p: Pet): Pet => ({
      ...p,
      lastBreed: t,
      children: p.children + 1,
      satiety: Math.max(0, p.satiety - BREED_SATIETY_COST),
      mood: Math.max(0, p.mood - BREED_MOOD_COST),
    });
    this.put(tired(pa));
    this.put(tired(pb));
    const child = this.newEgg(name, [pa, pb]);
    this.save();
    return { sig, newPetKey: child.key, message: `−${cost} FOOD, гены смешаются при вылуплении` };
  }

  async gift(pet: Pet, _to: string): Promise<TxResult> {
    const p = this.fresh(pet);
    if (!p.hatched) throw new Error("Подарить можно питомца, который уже вылупился");
    const sig = await this.tx();
    this.s.pets = this.s.pets.filter((x) => x.key !== p.key);
    this.save();
    return { sig };
  }

  // ---------- рынок: соседи продают своих питомцев и покупают ваших ----------
  async marketReady() {
    return true;
  }
  async listings(): Promise<Listing[]> {
    const t = now();
    let m = this.s.market ?? [];
    // сосед покупает вашего питомца через несколько секунд, если цена не заоблачная
    const sold = m.filter((l) => l.mine && t - l.createdAt >= DEMO_SALE && l.price <= 1e9);
    for (const l of sold) this.s.sol = +(this.s.sol + l.price / 1e9).toFixed(4);
    m = m.filter((l) => !sold.includes(l));
    for (let i = m.filter((l) => !l.mine).length; i < 6; i++) {
      const pet = basePet(1000 + Math.floor(Math.random() * 9000), NPC_NAMES[Math.floor(Math.random() * NPC_NAMES.length)], randomBytes(32), t);
      pet.level = 1 + Math.floor(Math.random() * 9);
      if (pet.level >= DEMO_PARAMS.adultLevel) pet.form = 1 + Math.floor(Math.random() * 3);
      pet.owner = fakeKey();
      const price = Math.round((0.04 + pet.level * 0.02 + rarityScore(pet.dna) * 0.01) * 100) * 1e7;
      m.push({ mint: pet.mint, seller: pet.owner, price, createdAt: t - i * 600, mine: false, pet });
    }
    this.s.market = m;
    this.save();
    return structuredClone(m);
  }
  private listing(l: Listing, mine: boolean): Listing {
    const x = this.s.market?.find((y) => y.mint === l.mint && y.mine === mine);
    if (!x) throw new Error("Этого объявления уже нет: питомца купили или сняли с продажи");
    return x;
  }
  async sell(pet: Pet, price: number): Promise<TxResult> {
    const p = this.fresh(pet);
    if (!p.hatched) throw new Error("Яйцо продать нельзя, сначала вылупите питомца");
    const sig = await this.tx();
    this.s.pets = this.s.pets.filter((x) => x.key !== p.key);
    this.s.market = [{ mint: p.mint, seller: ME, price, createdAt: now(), mine: true, pet: p }, ...(this.s.market ?? [])];
    this.save();
    return { sig };
  }
  async buy(l: Listing): Promise<TxResult> {
    const x = this.listing(l, false);
    if (this.s.sol < x.price / 1e9) throw new Error("Недостаточно SOL");
    const sig = await this.tx();
    this.s.sol = +(this.s.sol - x.price / 1e9).toFixed(4);
    this.s.market = this.s.market!.filter((y) => y !== x);
    this.s.pets.push({ ...withDecay(x.pet, DEMO_PARAMS), satiety: 70, mood: 75, lastTick: now(), owner: undefined });
    this.save();
    return { sig, newPetKey: x.pet.key };
  }
  async setPrice(l: Listing, price: number): Promise<TxResult> {
    const x = this.listing(l, true);
    const sig = await this.tx();
    x.price = price;
    x.createdAt = now();
    this.save();
    return { sig };
  }
  async unlist(l: Listing): Promise<TxResult> {
    const x = this.listing(l, true);
    const sig = await this.tx();
    this.s.market = this.s.market!.filter((y) => y !== x);
    this.s.pets.push(x.pet);
    this.save();
    return { sig, newPetKey: x.pet.key };
  }

  // ---------- PvP с «призраками» ----------
  private side(p: Pet, owner: string): DuelSide {
    return { pet: p.key, owner, name: p.name, dna: [...p.dna], level: p.level, form: p.form, hatched: p.hatched };
  }
  private stats(p: Pet) {
    const f = makeFighter(withDecay(p, DEMO_PARAMS));
    return { element: f.element, maxHp: f.maxHp, atk: f.atk, def: f.def };
  }
  private rec(pet: string): FighterRecord {
    this.s.records ??= {};
    return (this.s.records[pet] ??= { ...NEW_RECORD });
  }
  private npc(exclude?: string): Pet {
    const list = (this.s.npcs ?? []).filter((p) => p.key !== exclude);
    return list[Math.floor(Math.random() * list.length)];
  }
  private petOf(key: string): Pet | undefined {
    return this.s.pets.find((p) => p.key === key) ?? this.s.npcs?.find((p) => p.key === key);
  }
  private ghostReveal(d: DuelInfo, side: 0 | 1) {
    d.revealed[side] = true;
    d.moves[side] = randomPlan();
    d.salts[side] = randomSalt();
  }

  private async tickGhosts() {
    this.s.duels ??= [];
    const t = now();
    // вызовы соседей живут сутки, как в программе; вместо старых появятся новые
    const ds = this.s.duels.filter((d) => d.mySide !== null || !duelExpired(d, t));
    // всегда пара открытых вызовов от соседей
    const open = ds.filter((d) => d.state === 0 && d.mySide === null).length;
    for (let i = open; i < 2 && this.s.npcs?.length; i++) {
      const n = this.npc(ds.find((d) => d.state === 0 && d.mySide === null)?.a.pet);
      ds.unshift(this.blank(this.side(n, n.owner ?? "npc"), [0, 2, 5][Math.floor(Math.random() * 3)], null));
    }
    for (const d of ds) {
      // соперник принимает ваш вызов через пару секунд
      if (d.state === 0 && d.mySide === 0 && t - d.createdAt >= 3) {
        const n = this.npc();
        const mine = this.petOf(d.a.pet);
        if (!mine) continue;
        d.b = this.side(n, n.owner ?? "npc");
        d.stats = [this.stats(mine), this.stats(n)];
        d.state = 1;
        d.deadline = t + DEMO_REVEAL;
        this.ghostReveal(d, 1);
      }
      if (d.state === 1 && t > d.deadline) await this.settle(d, true);
    }
    this.s.duels = ds.slice(0, 30);
    this.save();
  }

  private blank(a: DuelSide, stake: number, mySide: 0 | null): DuelInfo {
    return {
      key: fakeKey(),
      keyBytes: randomBytes(32),
      id: Date.now(),
      state: 0,
      stake,
      a,
      b: null,
      createdAt: now(),
      deadline: 0,
      revealed: [false, false],
      moves: [null, null],
      salts: [null, null],
      stats: null,
      winner: 255,
      hpEnd: [0, 0],
      rounds: 0,
      ratingDelta: [0, 0],
      mySide,
      hasPlan: false,
    };
  }

  private async settle(d: DuelInfo, timeout = false) {
    let w: number;
    if (timeout) {
      w = d.revealed[0] && !d.revealed[1] ? 0 : !d.revealed[0] && d.revealed[1] ? 1 : 3;
    } else {
      const r = await replayDuel(d);
      if (!r) return;
      w = r.winner;
      const sim = r.rounds[r.rounds.length - 1];
      d.hpEnd = sim.hp;
      d.rounds = r.rounds.length;
    }
    const pot = d.stake * 2;
    const my = d.mySide;
    if (my !== null) {
      if (w === my) this.s.food += pot;
      else if (w === 2 || w === 3) this.s.food += d.stake;
    }
    if (w <= 2 && d.b) {
      const ra = this.rec(d.a.pet);
      const rb = this.rec(d.b.pet);
      const sa = (w === 0 ? 2 : w === 1 ? 0 : 1) as 0 | 1 | 2;
      d.ratingDelta = [eloDelta(ra.rating, rb.rating, sa), eloDelta(rb.rating, ra.rating, (2 - sa) as 0 | 1 | 2)];
      ra.rating = Math.max(100, ra.rating + d.ratingDelta[0]);
      rb.rating = Math.max(100, rb.rating + d.ratingDelta[1]);
      if (w === 2) {
        ra.draws++;
        rb.draws++;
      } else {
        (w === 0 ? ra : rb).wins++;
        (w === 0 ? rb : ra).losses++;
      }
    }
    d.winner = w <= 2 ? w : 255;
    d.state = 2;
  }

  async duels(): Promise<DuelInfo[]> {
    await this.tickGhosts();
    return structuredClone(this.s.duels ?? []).map((d) => ({ ...d, hasPlan: d.mySide !== null && !!loadPlan(d.key, ME) }));
  }

  async record(pet: string): Promise<FighterRecord> {
    return { ...this.rec(pet) };
  }

  private takeStake(stake: number) {
    if (stake < 0 || stake > 1000) throw new Error("Ставка: от 0 до 1000 FOOD");
    if (this.s.food < stake) throw new Error("Не хватает FOOD для ставки");
    this.s.food -= stake;
  }

  async createDuel(pet: Pet, stake: number, moves: number[]): Promise<TxResult> {
    const p = this.fresh(pet);
    if (!p.hatched) throw new Error("Это ещё яйцо");
    this.takeStake(stake);
    const sig = await this.tx();
    const d = this.blank(this.side(p, ME), stake, 0);
    savePlan(d.key, ME, { moves, salt: randomSalt() });
    this.s.duels = [d, ...(this.s.duels ?? [])];
    this.save();
    return { sig, message: "Вызов брошен, ждём соперника" };
  }

  async joinDuel(dd: DuelInfo, pet: Pet, moves: number[]): Promise<TxResult> {
    const d = this.s.duels?.find((x) => x.key === dd.key);
    if (!d || d.state !== 0) throw new Error("Дуэль уже не ждёт соперника");
    const p = this.fresh(pet);
    if (!p.hatched) throw new Error("Это ещё яйцо");
    const foe = this.petOf(d.a.pet);
    if (!foe) throw new Error("Соперник ушёл");
    this.takeStake(d.stake);
    const sig = await this.tx();
    savePlan(d.key, ME, { moves, salt: randomSalt() });
    d.b = this.side(p, ME);
    d.mySide = 1;
    d.stats = [this.stats(foe), this.stats(p)];
    d.state = 1;
    d.deadline = now() + DEMO_REVEAL;
    this.ghostReveal(d, 0);
    this.save();
    return { sig, message: "Вызов принят! Раскройте ходы" };
  }

  async revealDuel(dd: DuelInfo): Promise<TxResult> {
    const d = this.s.duels?.find((x) => x.key === dd.key);
    if (!d || d.state !== 1 || d.mySide === null) throw new Error("Дуэль не в стадии раскрытия ходов");
    if (now() > d.deadline) throw new Error("Время на раскрытие ходов вышло");
    const plan = loadPlan(d.key, ME);
    if (!plan) throw new Error("План этой дуэли не найден");
    const sig = await this.tx();
    d.revealed[d.mySide] = true;
    d.moves[d.mySide] = plan.moves;
    d.salts[d.mySide] = plan.salt;
    if (d.revealed[0] && d.revealed[1]) await this.settle(d);
    this.save();
    return { sig, message: "Ходы раскрыты" };
  }

  async claimDuel(dd: DuelInfo): Promise<TxResult> {
    const d = this.s.duels?.find((x) => x.key === dd.key);
    if (!d || d.state !== 1) throw new Error("Дуэль не в стадии раскрытия ходов");
    if (now() <= d.deadline) throw new Error("Время на раскрытие ещё не вышло");
    const sig = await this.tx();
    await this.settle(d, true);
    this.save();
    return { sig };
  }

  async cancelDuel(dd: DuelInfo): Promise<TxResult> {
    const d = this.s.duels?.find((x) => x.key === dd.key);
    if (!d || d.state !== 0 || d.mySide !== 0) throw new Error("Дуэль уже не ждёт соперника");
    const sig = await this.tx();
    this.s.food += d.stake;
    this.s.duels = this.s.duels!.filter((x) => x !== d);
    this.save();
    return { sig, message: "Вызов отменён, ставка вернулась" };
  }
}
