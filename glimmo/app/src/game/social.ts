// Друзья, заявки и чат. В devnet — программа glimmo_social, в демо — браузер и игроки-боты, которые отвечают.
import { AnchorProvider, Program } from "@coral-xyz/anchor";
import type { AnchorWallet } from "@solana/wallet-adapter-react";
import { Connection, PublicKey, TransactionInstruction } from "@solana/web3.js";
import { TOKEN_2022_PROGRAM_ID } from "@solana/spl-token";
import idl from "../idl/glimmo_social.json";
import type { GlimmoSocial } from "../idl/glimmo_social";
import gameIdl from "../idl/glimmo.json";
import type { Glimmo } from "../idl/glimmo";
import { Pet, TxResult, now } from "./model";
import { connection } from "./rpc";
import { humanError, petPda, toPet } from "./chain";
import { basePet } from "./demo";
import { cleanText, safeName } from "./net";
import { maskLinks } from "./safety";

export type Msg = { mine: boolean; text: string; ts: number };
export type Player = { addr: string; name: string; bot?: boolean };
export type FriendStatus = "friend" | "incoming" | "outgoing";
export type Friend = Player & { status: FriendStatus; last?: Msg; count: number; since: number };

export const MAX_NAME = 24;
export const MAX_TEXT = 140;
export const SOCIAL_ID = new PublicKey((idl as any).address);
const utf8Len = (s: string) => new TextEncoder().encode(s).length;
export const textOk = (s: string) => s.trim().length > 0 && utf8Len(s.trim()) <= MAX_TEXT;
export const nameOk = (s: string) => s.trim().length > 0 && utf8Len(s.trim()) <= MAX_NAME;
export const giftNote = (pet: string) => `🎁 Дарю тебе питомца: ${pet}. Он уже в твоём кошельке!`;
export const shortAddr = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;

/** Имя в блокчейне может быть любым, поэтому чистим его так же, как имена на острове. */
const chainName = (n: string, addr: string) => safeName(n, MAX_NAME) || shortAddr(addr);

export interface SocialApi {
  kind: "demo" | "chain";
  myAddr: string;
  myName(): Promise<string | null>;
  setName(name: string): Promise<TxResult>;
  players(): Promise<Player[]>;
  friends(): Promise<Friend[]>;
  request(addr: string): Promise<TxResult>;
  accept(addr: string): Promise<TxResult>;
  remove(addr: string): Promise<TxResult>;
  messages(addr: string): Promise<Msg[]>;
  send(addr: string, text: string): Promise<TxResult>;
  petsOf(addr: string): Promise<Pet[]>;
  /** devnet: инструкция с сообщением другу, чтобы отправить её одной подписью вместе с подарком. */
  noteIx?(addr: string, text: string): Promise<TransactionInstruction>;
  /** демо: питомец поселился у игрока-бота. */
  receive?(addr: string, pet: Pet): void;
}

/* ---------------- devnet ---------------- */

const ERR: Record<string, string> = {};
for (const e of (idl as any).errors ?? []) ERR[e.name] = e.msg;

export class ChainSocial implements SocialApi {
  kind = "chain" as const;
  program: Program<GlimmoSocial>;
  game: Program<Glimmo>;
  conn: Connection;
  me: PublicKey;
  myAddr: string;
  private names = new Map<string, string>();

  constructor(wallet: AnchorWallet) {
    this.conn = connection();
    const provider = new AnchorProvider(this.conn, wallet, { commitment: "confirmed" });
    this.program = new Program<GlimmoSocial>(idl as any, provider);
    this.game = new Program<Glimmo>(gameIdl as any, provider);
    this.me = wallet.publicKey;
    this.myAddr = this.me.toBase58();
  }

  private async run(f: () => Promise<string>): Promise<TxResult> {
    try {
      return { sig: await f() };
    } catch (e: any) {
      if (String(e?.message ?? e).includes("already in use")) throw new Error("Заявка уже есть: проверьте входящие");
      throw humanError(e, ERR);
    }
  }
  private pair(other: PublicKey) {
    return Buffer.compare(this.me.toBuffer(), other.toBuffer()) < 0 ? [this.me, other] : [other, this.me];
  }
  private friendPda(other: PublicKey) {
    const [lo, hi] = this.pair(other);
    return PublicKey.findProgramAddressSync([Buffer.from("friend"), lo.toBuffer(), hi.toBuffer()], SOCIAL_ID)[0];
  }
  private profilePda(o: PublicKey) {
    return PublicKey.findProgramAddressSync([Buffer.from("profile"), o.toBuffer()], SOCIAL_ID)[0];
  }
  /** Есть ли программа в devnet (до первого деплоя её может не быть). */
  async ready(): Promise<boolean> {
    const key = `glimmo-social-${SOCIAL_ID.toBase58()}`;
    try {
      if (localStorage.getItem(key)) return true; // программа из сети не исчезает, второй раз не спрашиваем
    } catch {
      /* пусто */
    }
    const ok = !!(await this.conn.getAccountInfo(SOCIAL_ID));
    try {
      if (ok) localStorage.setItem(key, "1");
    } catch {
      /* пусто */
    }
    return ok;
  }

  async myName() {
    const p = await this.program.account.profile.fetchNullable(this.profilePda(this.me));
    return p?.name ?? null;
  }
  setName(name: string) {
    return this.run(() => this.program.methods.setProfile(name.trim()).accounts({ owner: this.me }).rpc());
  }
  async players(): Promise<Player[]> {
    const all = await this.program.account.profile.all();
    for (const p of all) this.names.set(p.account.owner.toBase58(), chainName(p.account.name, p.account.owner.toBase58()));
    return all.map((p) => ({ addr: p.account.owner.toBase58(), name: chainName(p.account.name, p.account.owner.toBase58()) })).filter((p) => p.addr !== this.myAddr);
  }
  private async nameOf(addrs: string[]) {
    const miss = addrs.filter((a) => !this.names.has(a));
    if (miss.length) {
      const got = await this.program.account.profile.fetchMultiple(miss.map((a) => this.profilePda(new PublicKey(a))));
      got.forEach((p, i) => p && this.names.set(miss[i], chainName(p.name, miss[i])));
    }
    return (a: string) => this.names.get(a) ?? shortAddr(a);
  }
  private decode(acc: any, mineIsA: boolean): Msg[] {
    const n = Math.min(acc.count, 16);
    const out: Msg[] = [];
    for (let i = acc.count - n; i < acc.count; i++) {
      const m = acc.messages[i % 16];
      const mine = (m.from === 0) === mineIsA;
      const text = cleanText(new TextDecoder().decode(Uint8Array.from(m.text.slice(0, m.len))), MAX_TEXT);
      out.push({ mine, text: mine ? text : maskLinks(text), ts: m.ts.toNumber() });
    }
    return out;
  }
  async friends(): Promise<Friend[]> {
    const me = this.myAddr;
    const [asA, asB] = await Promise.all([
      this.program.account.friendship.all([{ memcmp: { offset: 8, bytes: me } }]),
      this.program.account.friendship.all([{ memcmp: { offset: 40, bytes: me } }]),
    ]);
    const all = [...asA, ...asB];
    const other = (a: any) => (a.a.toBase58() === me ? a.b.toBase58() : a.a.toBase58());
    const name = await this.nameOf(all.map((x) => other(x.account)));
    return all.map(({ account: a }) => {
      const addr = other(a);
      const msgs = this.decode(a, a.a.toBase58() === me);
      return {
        addr,
        name: name(addr),
        status: a.status === 1 ? "friend" : a.requester.toBase58() === me ? "outgoing" : "incoming",
        last: msgs[msgs.length - 1],
        count: a.count,
        since: a.since.toNumber(),
      };
    });
  }
  request(addr: string) {
    let to: PublicKey;
    try {
      to = new PublicKey(addr.trim());
    } catch {
      return Promise.reject(new Error("Это не адрес кошелька Solana"));
    }
    if (to.equals(this.me)) return Promise.reject(new Error("Это ваш собственный адрес"));
    const [lo, hi] = this.pair(to);
    return this.run(() => this.program.methods.sendRequest().accounts({ me: this.me, lo, hi }).rpc());
  }
  accept(addr: string) {
    return this.run(() => this.program.methods.acceptRequest().accounts({ me: this.me, friendship: this.friendPda(new PublicKey(addr)) }).rpc());
  }
  async remove(addr: string) {
    const f = this.friendPda(new PublicKey(addr));
    const acc = await this.program.account.friendship.fetch(f);
    return this.run(() => this.program.methods.removeFriend().accounts({ me: this.me, requester: acc.requester, friendship: f }).rpc());
  }
  async messages(addr: string): Promise<Msg[]> {
    const acc = await this.program.account.friendship.fetchNullable(this.friendPda(new PublicKey(addr)));
    return acc ? this.decode(acc, acc.a.equals(this.me)) : [];
  }
  send(addr: string, text: string) {
    return this.run(() => this.program.methods.sendMessage(text.trim()).accounts({ me: this.me, friendship: this.friendPda(new PublicKey(addr)) }).rpc());
  }
  noteIx(addr: string, text: string) {
    return this.program.methods.sendMessage(text).accounts({ me: this.me, friendship: this.friendPda(new PublicKey(addr)) }).instruction();
  }
  /** Питомцы игрока: NFT Token-2022 у него в кошельке, у каждого есть аккаунт Pet. */
  async petsOf(addr: string): Promise<Pet[]> {
    const res = await this.conn.getParsedTokenAccountsByOwner(new PublicKey(addr), { programId: TOKEN_2022_PROGRAM_ID });
    const mints = res.value.filter((t) => t.account.data.parsed?.info?.tokenAmount?.amount === "1").map((t) => new PublicKey(t.account.data.parsed.info.mint));
    if (!mints.length) return [];
    const keys = mints.map((m) => petPda(m));
    const accs = await this.game.account.pet.fetchMultiple(keys);
    return accs.flatMap((a, i) => (a ? [{ ...toPet(keys[i], a), owner: addr }] : []));
  }
}

/* ---------------- демо ---------------- */

type DemoFriend = { addr: string; status: FriendStatus; since: number; msgs: Msg[]; acceptAt?: number };
type DemoState = { name: string | null; friends: DemoFriend[]; v: number; gifts?: Record<string, Pet[]> };
const KEY = "glimmo-social-demo";

export const BOTS: (Player & { seed: number; vibe: string })[] = [
  { addr: "MiraG1immoBot11111111111111111111111111111", name: "Мира", bot: true, seed: 11, vibe: "добрая" },
  { addr: "TimurG1immoBot1111111111111111111111111111", name: "Тимур", bot: true, seed: 23, vibe: "боец" },
  { addr: "AliyaG1immoBot1111111111111111111111111111", name: "Алия", bot: true, seed: 37, vibe: "коллекционер" },
  { addr: "DanyaG1immoBot1111111111111111111111111111", name: "Даня", bot: true, seed: 41, vibe: "шутник" },
  { addr: "KsyuG1immoBot11111111111111111111111111111", name: "Ксю", bot: true, seed: 53, vibe: "добрая" },
  { addr: "ArmanG1immoBot1111111111111111111111111111", name: "Арман", bot: true, seed: 67, vibe: "боец" },
];
const PET_NAMES = ["Тучка", "Фантик", "Квазар", "Ириска", "Шиммер", "Блинчик", "Неон", "Облепиха", "Мармелад", "Лучик", "Бублик", "Звёздка"];

function seeded(seed: number) {
  let x = seed * 2654435761;
  return () => {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    return (x >>> 0) % 256;
  };
}

export function botPets(bot: (typeof BOTS)[number]): Pet[] {
  const r = seeded(bot.seed);
  const t = now();
  return [0, 1].map((k) => {
    const p = basePet(500 + bot.seed * 2 + k, PET_NAMES[(BOTS.indexOf(bot) * 2 + k) % PET_NAMES.length], Array.from({ length: 32 }, r), t);
    p.key = `${bot.addr.slice(0, 10)}-pet-${k}`;
    p.level = 4 + ((bot.seed + k * 3) % 8);
    p.bond = 20 + ((bot.seed * 3) % 50);
    p.mood = 70 + (bot.seed % 25);
    p.form = (bot.seed + k) % 3 === 0 ? 1 : 0;
    p.owner = bot.addr;
    return p;
  });
}

/** Что ответит бот: немного «понимает» тему сообщения. */
export function botReply(bot: (typeof BOTS)[number], text: string): string {
  const t = text.toLowerCase();
  const pick = (a: string[]) => a[Math.floor(Math.random() * a.length)];
  if (/2 ?на ?2|команд|вместе|напарник/.test(t)) return pick(["Давай! Мой питомец уже в твоей команде на арене, вкладка «2 на 2» 💪", "Я за! Бери меня напарником в бою 2 на 2", "Го 2 на 2, я прикрою защитой 🛡️"]);
  if (/дуэл|бой|арен|сраз|pvp/.test(t)) return pick(["Вызов принят! Встретимся на арене ⚔️", "Только не бей стихией в первом раунде 😅", "Давай, но я читаю ходы как Чемпион 👑"]);
  if (/питом|глимм|пет|яйц|вылуп/.test(t)) return pick([`У меня ${botPets(bot)[0].name}, ${botPets(bot)[0].level} уровня. А у тебя кто?`, "Мой вчера эволюционировал, теперь с нимбом ✨", "Скрещивала двух взрослых, вылупился сияющий!"]);
  if (/прив|здрав|салам|хай|hello|hi\b/.test(t)) return pick([`Привет! Я ${bot.name} 👋`, "Хей! Как твои Глиммы?", "Привет-привет! Давно в игре?"]);
  if (/food|еда|корм/.test(t)) return pick(["Кормушка раз в несколько минут, не забывай забирать 🍖", "FOOD трачу на пиры, питомец потом счастливый"]);
  if (/sol|сол|токен|кран/.test(t)) return pick(["Тестовые SOL беру на faucet.solana.com, там бесплатно", "SOL нужны на яйца и место в блокчейне, FOOD — на еду"]);
  if (/спасиб|класс|круто|супер|👍|❤/.test(t)) return pick(["😊", "Обращайся!", "❤️"]);
  if (/\?$/.test(t)) return pick(["Хм, хороший вопрос 🤔", "Думаю, да!", "Не уверен, попробуй и расскажи"]);
  return bot.vibe === "шутник"
    ? pick(["Ахах 😄", "Мой Глимм сказал, что ты прав", "Записал в блокчейн, теперь это навсегда 😎"])
    : pick(["Ага!", "Понял 👌", "Звучит здорово", "Расскажи подробнее"]);
}

export class DemoSocial implements SocialApi {
  kind = "demo" as const;
  myAddr = "you";
  private s: DemoState;
  private timers = new Set<number>();

  constructor(private onChange?: () => void) {
    let saved: DemoState | null = null;
    try {
      saved = JSON.parse(localStorage.getItem(KEY) || "null");
    } catch {
      /* пусто */
    }
    // Мира сама прислала заявку, чтобы было с чего начать
    this.s = saved ?? { name: null, v: 1, friends: [{ addr: BOTS[0].addr, status: "incoming", since: now(), msgs: [] }] };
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
    this.onChange?.();
  }
  private tx = (): Promise<TxResult> => new Promise((ok) => setTimeout(() => ok({ sig: "demo" }), 250));
  private bot = (addr: string) => BOTS.find((b) => b.addr === addr);
  private later(ms: number, f: () => void) {
    const id = window.setTimeout(() => {
      this.timers.delete(id);
      f();
    }, ms);
    this.timers.add(id);
  }
  dispose() {
    this.timers.forEach((t) => clearTimeout(t));
  }
  /** Боты принимают заявки через пару секунд. */
  private tick() {
    const t = now();
    let changed = false;
    for (const f of this.s.friends)
      if (f.status === "outgoing" && f.acceptAt && t >= f.acceptAt) {
        f.status = "friend";
        f.since = t;
        f.msgs.push({ mine: false, text: `Привет! Теперь мы друзья 🎉 Зови в бой 2 на 2!`, ts: t });
        changed = true;
      }
    if (changed) this.save();
  }

  async myName() {
    return this.s.name;
  }
  async setName(name: string) {
    if (!nameOk(name)) throw new Error("Имя: от 1 до 24 байт");
    this.s.name = name.trim();
    this.save();
    return this.tx();
  }
  async players() {
    return BOTS.map(({ addr, name, bot }) => ({ addr, name, bot }));
  }
  async friends(): Promise<Friend[]> {
    this.tick();
    return this.s.friends.flatMap((f) => {
      const b = this.bot(f.addr);
      return b ? [{ addr: f.addr, name: b.name, bot: true, status: f.status, last: f.msgs[f.msgs.length - 1], count: f.msgs.length, since: f.since }] : [];
    });
  }
  async request(addr: string) {
    const b = this.bot(addr.trim()) ?? BOTS.find((x) => x.name.toLowerCase() === addr.trim().toLowerCase());
    if (!b) throw new Error("В демо можно дружить с игроками из списка ниже");
    if (this.s.friends.some((f) => f.addr === b.addr)) throw new Error("Заявка уже есть: проверьте входящие");
    const t = now();
    this.s.friends.push({ addr: b.addr, status: "outgoing", since: t, msgs: [], acceptAt: t + 3 });
    this.save();
    this.later(3200, () => this.tick());
    return this.tx();
  }
  async accept(addr: string) {
    const f = this.s.friends.find((x) => x.addr === addr && x.status === "incoming");
    if (!f) throw new Error("Заявки нет");
    f.status = "friend";
    f.since = now();
    this.save();
    const b = this.bot(addr)!;
    this.later(1500, () => {
      f.msgs.push({ mine: false, text: `Ура, спасибо! Я ${b.name}. Покажешь своих Глиммов?`, ts: now() });
      this.save();
    });
    return this.tx();
  }
  async remove(addr: string) {
    this.s.friends = this.s.friends.filter((f) => f.addr !== addr);
    this.save();
    return this.tx();
  }
  async messages(addr: string) {
    return this.s.friends.find((f) => f.addr === addr)?.msgs.slice(-16) ?? [];
  }
  async send(addr: string, text: string) {
    if (!textOk(text)) throw new Error("Сообщение: от 1 до 140 байт");
    const f = this.s.friends.find((x) => x.addr === addr && x.status === "friend");
    if (!f) throw new Error("Писать можно только друзьям");
    f.msgs.push({ mine: true, text: text.trim(), ts: now() });
    f.msgs = f.msgs.slice(-16);
    this.save();
    const b = this.bot(addr);
    if (b)
      this.later(1200 + Math.random() * 1500, () => {
        f.msgs.push({ mine: false, text: botReply(b, text), ts: now() });
        f.msgs = f.msgs.slice(-16);
        this.save();
      });
    return this.tx();
  }
  async petsOf(addr: string) {
    const b = this.bot(addr);
    return b ? [...(this.s.gifts?.[addr] ?? []), ...botPets(b)] : [];
  }
  receive(addr: string, pet: Pet) {
    const f = this.s.friends.find((x) => x.addr === addr);
    if (!f) return;
    const had = this.s.gifts?.[addr] ?? [];
    this.s.gifts = { ...this.s.gifts, [addr]: [{ ...pet, owner: addr }, ...had] };
    f.msgs.push({ mine: true, text: giftNote(pet.name), ts: now() });
    this.save();
    this.later(1600, () => {
      f.msgs.push({ mine: false, text: `Ого, ${pet.name} теперь у меня! Спасибо, буду заботиться 💜`, ts: now() });
      this.save();
    });
  }
}
