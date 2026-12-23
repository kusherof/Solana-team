// Работа с настоящей программой в devnet через Anchor и Phantom.
import { AnchorProvider, BN, Program } from "@coral-xyz/anchor";
import type { AnchorWallet } from "@solana/wallet-adapter-react";
import {
  ComputeBudgetProgram,
  Connection,
  LAMPORTS_PER_SOL,
  PublicKey,
  SYSVAR_CLOCK_PUBKEY,
  SYSVAR_SLOT_HASHES_PUBKEY,
  SystemProgram,
  Transaction,
  TransactionInstruction,
  TransactionMessage,
  VersionedTransaction,
} from "@solana/web3.js";
import {
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import idl from "../idl/glimmo.json";
import marketIdl from "../idl/glimmo_market.json";
import type { GlimmoMarket } from "../idl/glimmo_market";
import type { Glimmo } from "../idl/glimmo";
import { Backend, GameState, MIN_SATIETY_TO_PLAY, luckyUntil, PLAY_MOOD, PLAY_SATIETY_COST, PLAY_XP, Params, Pet, TxResult, addXp, now, setClockOffset, touchCare, withDecay } from "./model";
import { connection } from "./rpc";
import { giftAddress, giftIxs } from "./gift";
import type { Listing, MarketApi } from "./market";
import { DuelInfo, DuelSide, FighterRecord, NEW_RECORD, PvpApi, commitOf, loadPlan, planSalt, randomSalt, recoverPlan, savePlan, sha256 } from "./pvp";

export const PROGRAM_ID = new PublicKey((idl as any).address);
export const explorerTx = (sig: string) => `https://explorer.solana.com/tx/${sig}?cluster=devnet`;
export const explorerAddr = (a: string) => `https://explorer.solana.com/address/${a}?cluster=devnet`;

const pda = (...seeds: (Buffer | Uint8Array)[]) => PublicKey.findProgramAddressSync(seeds, PROGRAM_ID)[0];
const CONFIG = pda(Buffer.from("config"));
const TREASURY = pda(Buffer.from("treasury"));
const FOOD = pda(Buffer.from("food"));
const playerPda = (o: PublicKey) => pda(Buffer.from("player"), o.toBuffer());
const petMintPda = (id: number) => pda(Buffer.from("pet_mint"), new BN(id).toArrayLike(Buffer, "le", 8));
export const petPda = (mint: PublicKey) => pda(Buffer.from("pet"), mint.toBuffer());
const petAta = (mint: PublicKey, o: PublicKey) =>
  getAssociatedTokenAddressSync(mint, o, false, TOKEN_2022_PROGRAM_ID);
const foodAta = (o: PublicKey) => getAssociatedTokenAddressSync(FOOD, o);
const duelPda = (c: PublicKey, id: number) => pda(Buffer.from("duel"), c.toBuffer(), new BN(id).toArrayLike(Buffer, "le", 8));
const escrowPda = (d: PublicKey) => pda(Buffer.from("escrow"), d.toBuffer());
const fighterPda = (pet: PublicKey) => pda(Buffer.from("fighter"), pet.toBuffer());
/** Окно раскрытия ходов в devnet: сутки. */
const REVEAL_SECONDS = 86_400;

export const MARKET_ID = new PublicKey((marketIdl as any).address);
const listingPda = (mint: PublicKey) => PublicKey.findProgramAddressSync([Buffer.from("listing"), mint.toBuffer()], MARKET_ID)[0];
const vaultOf = (mint: PublicKey) => getAssociatedTokenAddressSync(mint, listingPda(mint), true, TOKEN_2022_PROGRAM_ID);
const MARKET_ERRORS: Record<string, string> = { AccountNotInitialized: "Этого объявления уже нет: питомца купили или сняли с продажи" };
for (const e of (marketIdl as any).errors ?? []) MARKET_ERRORS[e.name] = e.msg;

const ERRORS: Record<string, string> = {};
for (const e of (idl as any).errors ?? []) ERRORS[e.name] = e.msg;

const BUSY = "Публичный сервер Solana devnet сейчас перегружен и просит подождать. Питомцы и токены в порядке, они хранятся в блокчейне";

export function humanError(e: any, extra: Record<string, string> = {}): Error {
  const msg = String(e?.message ?? e);
  // свои транзакции игра отправляет сама, тогда название ошибки программы есть только в логах
  const code = e?.error?.errorCode?.code ?? `${msg}\n${(e?.logs ?? []).join("\n")}`.match(/Error Code: (\w+)/)?.[1];
  if (code && (extra[code] ?? ERRORS[code])) return new Error(extra[code] ?? ERRORS[code]);
  if (msg.includes("User rejected")) return new Error("Транзакция отменена в кошельке");
  if (msg.includes("no record of prior credit"))
    return new Error("На кошельке нет devnet SOL — пополните на faucet.solana.com");
  if (/failed to fetch|networkerror|load failed|abort/i.test(msg)) return new Error("Нет связи с Solana devnet. Проверьте интернет и повторите");
  if (/debit an account|insufficient lamports|insufficient funds for rent/i.test(msg)) return new Error("Не хватает тестовых SOL: пополните кошелёк бесплатно, это шаг «Тестовые SOL»");
  if (/\b429\b|rate limit/i.test(msg)) return new Error(BUSY);
  if (/\b(403|50[0-9])\b/.test(msg) && /jsonrpc|forbidden|gateway|unavailable|server error/i.test(msg)) return new Error("Сервер тестовой сети Solana сейчас не отвечает. Попробуйте чуть позже");
  if (msg.includes("insufficient")) return new Error("Недостаточно SOL или FOOD");
  if (msg.includes("Blockhash not found") || msg.includes("block height exceeded"))
    return new Error("Сеть не успела подтвердить транзакцию, попробуйте ещё раз");
  if (code === "AccountNotInitialized" && msg.includes("player"))
    return new Error("Сначала заведите питомца: кормушка только для хозяев");
  return new Error(msg.length > 160 ? msg.slice(0, 160) + "…" : msg);
}

/** Коллизия номера питомца: кто-то купил яйцо в тот же момент. */
const isIdRace = (e: any) => /ConstraintSeeds|already in use/.test(String(e?.message ?? e) + (e?.error?.errorCode?.code ?? ""));

export const toPet = (key: PublicKey, a: any, tokenAccount?: string): Pet => ({
  key: key.toBase58(),
  mint: a.mint.toBase58(),
  tokenAccount,
  id: a.id.toNumber(),
  name: a.name,
  dna: Array.from(a.dna as number[]),
  dnaB: Array.from(a.dnaB as number[]),
  generation: a.generation,
  parentA: a.parentA.equals(PublicKey.default) ? null : a.parentA.toBase58(),
  parentB: a.parentB.equals(PublicKey.default) ? null : a.parentB.toBase58(),
  bornAt: a.bornAt.toNumber(),
  hatchAt: a.hatchAt.toNumber(),
  hatched: a.hatched,
  level: a.level,
  xp: a.xp,
  satiety: a.satiety,
  mood: a.mood,
  lastTick: a.lastTick.toNumber(),
  lastPlay: a.lastPlay.toNumber(),
  lastBreed: a.lastBreed.toNumber(),
  timesFed: a.timesFed,
  timesPlayed: a.timesPlayed,
  children: a.children,
  bond: a.bond,
  streak: a.streak,
  lastCarePeriod: a.lastCarePeriod.toNumber(),
  careMistakes: a.careMistakes,
  form: a.form,
});

export class ChainBackend implements Backend, PvpApi, MarketApi {
  kind = "chain" as const;
  program: Program<Glimmo>;
  market: Program<GlimmoMarket>;
  conn: Connection;
  owner: PublicKey;

  /**
   * Бесплатные действия (кормушка и игра) не открывают Phantom. Они ждут здесь и уходят в блокчейн
   * первыми инструкциями следующей транзакции, которую игрок и так подписывает.
   */
  private pending: { food: number; plays: Record<string, number> } = { food: 0, plays: {} };
  private params: Params | null = null;
  private pendKey: string;

  /** signMessage — бесплатная подпись текста. Есть не у всех кошельков, без неё план хранится только в браузере. */
  constructor(wallet: AnchorWallet, private signMessage?: (m: Uint8Array) => Promise<Uint8Array>) {
    this.conn = connection();
    const provider = new AnchorProvider(this.conn, wallet, { commitment: "confirmed" });
    this.program = new Program<Glimmo>(idl as any, provider);
    this.market = new Program<GlimmoMarket>(marketIdl as any, provider);
    this.owner = wallet.publicKey;
    this.pendKey = `glimmo-pending-${PROGRAM_ID.toBase58().slice(0, 6)}-${this.owner.toBase58()}`;
    try {
      const v = JSON.parse(localStorage.getItem(this.pendKey) ?? "null");
      if (v && typeof v.food === "number" && v.plays && typeof v.plays === "object") this.pending = v;
    } catch {
      /* пусто */
    }
  }
  private savePending() {
    try {
      localStorage.setItem(this.pendKey, JSON.stringify(this.pending));
    } catch {
      /* пусто */
    }
  }
  /** Сколько бесплатных действий ждут записи. */
  waiting = () => (this.pending.food ? 1 : 0) + Object.keys(this.pending.plays).length;

  /** Отложенные инструкции. Сначала проверяем их симуляцией, чтобы они не сорвали платное действие. */
  private async flushIxs(): Promise<{ ixs: TransactionInstruction[]; done: () => void }> {
    const foodAt = this.pending.food;
    const plays = Object.keys(this.pending.plays).slice(0, 3);
    if (!foodAt && !plays.length) return { ixs: [], done: () => {} };
    const claim = foodAt ? [await this.claimIx()] : [];
    const play = await Promise.all(
      plays.map((mint) => {
        const m = new PublicKey(mint);
        return this.program.methods.play().accountsPartial({ owner: this.owner, config: CONFIG, pet: petPda(m), petToken: petAta(m, this.owner) }).instruction();
      })
    );
    const ok = async (ixs: TransactionInstruction[]) => {
      if (!ixs.length) return false;
      const { blockhash } = await this.conn.getLatestBlockhash();
      const msg = new TransactionMessage({ payerKey: this.owner, recentBlockhash: blockhash, instructions: ixs }).compileToLegacyMessage();
      const r = await this.conn.simulateTransaction(new VersionedTransaction(msg), { sigVerify: false });
      return !r.value.err;
    };
    let ixs = [...claim, ...play];
    if (!(await ok(ixs))) {
      const parts = await Promise.all(ixs.map((i) => ok([i])));
      ixs = ixs.filter((_, i) => parts[i]);
    }
    // то, что программа не примет, больше не ждёт: иначе оно мешало бы каждой следующей транзакции
    return {
      ixs,
      done: () => {
        if (this.pending.food === foodAt) this.pending.food = 0;
        for (const m of plays) delete this.pending.plays[m];
        this.savePending();
      },
    };
  }
  /** Платное действие: одна подпись вместе со всем, что накопилось бесплатно. */
  private async send(b: { transaction: () => Promise<Transaction> }, note?: TransactionInstruction): Promise<string> {
    const { ixs, done } = await this.flushIxs();
    const tx = new Transaction();
    if (ixs.length) tx.add(ComputeBudgetProgram.setComputeUnitLimit({ units: 300_000 + ixs.length * 100_000 }));
    const main = await b.transaction();
    const own = main.instructions.filter((i) => !(ixs.length && i.programId.equals(ComputeBudgetProgram.programId)));
    tx.add(...ixs, ...own);
    // сообщение другу необязательное: если вместе с ним транзакция не помещается, отправляем без него
    if (note && this.fits(new Transaction().add(...tx.instructions, note))) tx.add(note);
    const sig = await this.program.provider.sendAndConfirm!(tx);
    done();
    return sig;
  }

  private fits(tx: Transaction): boolean {
    tx.feePayer = this.owner;
    tx.recentBlockhash = PublicKey.default.toBase58();
    try {
      return tx.serialize({ requireAllSignatures: false, verifySignatures: false }).length <= 1232;
    } catch {
      return false;
    }
  }

  private async run(f: () => Promise<string>, errors?: Record<string, string>): Promise<TxResult> {
    try {
      return { sig: await f() };
    } catch (e) {
      throw humanError(e, errors);
    }
  }

  /**
   * NFT питомцев в этом кошельке. Поиск по владельцу публичные серверы часто закрывают или режут,
   * поэтому, пока питомцев в игре немного, просто смотрим счёт кошелька для каждого из них.
   */
  private async held(total: number): Promise<{ acc: string; mint: PublicKey }[]> {
    if (total > 400) {
      const tokens = await this.conn.getParsedTokenAccountsByOwner(this.owner, { programId: TOKEN_2022_PROGRAM_ID });
      return tokens.value
        .map((t) => ({ acc: t.pubkey.toBase58(), info: t.account.data.parsed.info }))
        .filter(({ info }) => info.tokenAmount.amount === "1" && info.tokenAmount.decimals === 0)
        .map(({ acc, info }) => ({ acc, mint: new PublicKey(info.mint) }));
    }
    for (let id = this.slots.length; id <= total; id++) {
      const mint = petMintPda(id);
      this.slots.push({ mint, ata: petAta(mint, this.owner) });
    }
    const parts: PublicKey[][] = [];
    for (let i = 0; i < this.slots.length; i += 100) parts.push(this.slots.slice(i, i + 100).map((s) => s.ata));
    const accs = (await Promise.all(parts.map((p) => this.conn.getMultipleAccountsInfo(p)))).flat();
    return this.slots
      .filter((_, i) => {
        const a = accs[i];
        return !!a && a.data.length >= 72 && Buffer.from(a.data).readBigUInt64LE(64) === 1n;
      })
      .map((s) => ({ acc: s.ata.toBase58(), mint: s.mint }));
  }
  private slots: { mint: PublicKey; ata: PublicKey }[] = [];

  async load(): Promise<GameState> {
    // Всё, что можно, спрашиваем одним запросом: публичный сервер считает именно их число
    const [info, playerAcc, foodAcc, me, clock] = await this.conn
      .getMultipleAccountsInfo([CONFIG, playerPda(this.owner), foodAta(this.owner), this.owner, SYSVAR_CLOCK_PUBKEY])
      .catch((e) => Promise.reject(humanError(e)));
    if (!info) throw new Error("Игра ещё не создана в devnet");
    const cfg = this.program.coder.accounts.decode("config", info.data);
    const p = cfg.params;
    const params: Params = {
      eggPrice: p.eggPrice.toNumber(),
      hatchSeconds: p.hatchSeconds.toNumber(),
      decaySeconds: p.decaySeconds.toNumber(),
      foodPerClaim: p.foodPerClaim.toNumber(),
      foodCooldown: p.foodCooldown.toNumber(),
      playCooldown: p.playCooldown.toNumber(),
      breedCooldown: p.breedCooldown.toNumber(),
      breedFoodCost: p.breedFoodCost.toNumber(),
      xpPerLevel: p.xpPerLevel,
      teenLevel: p.teenLevel,
      adultLevel: p.adultLevel,
      carePeriod: p.carePeriod.toNumber(),
    };

    this.params = params;

    // Сверяем часы с блокчейном, чтобы кнопки не загорались раньше времени
    let slot = 0;
    if (clock && clock.data.length >= 40) {
      const d = Buffer.from(clock.data);
      slot = Number(d.readBigUInt64LE(0));
      setClockOffset(Number(d.readBigInt64LE(32)) - Math.floor(Date.now() / 1000));
    }

    const held = await this.held(cfg.totalPets.toNumber()).catch((e) => Promise.reject(humanError(e)));
    const keys = held.map(({ mint }) => petPda(mint));
    const accs = keys.length ? await this.program.account.pet.fetchMultiple(keys).catch((e) => Promise.reject(humanError(e))) : [];
    const pets = accs
      .map((a, i) => {
        if (!a) return null;
        const p = toPet(keys[i], a, held[i].acc);
        return slot && !p.hatched ? { ...p, luckyUntil: luckyUntil(a.seedSlot.toNumber(), p.bornAt, slot, now()) } : p;
      })
      .filter(Boolean)
      .sort((a, b) => a!.id - b!.id) as Pet[];

    const player = playerAcc ? this.program.coder.accounts.decode("player", playerAcc.data) : null;
    // в аккаунте токена количество лежит с 64-го байта
    const food = foodAcc && foodAcc.data.length >= 72 ? Number(Buffer.from(foodAcc.data).readBigUInt64LE(64)) : 0;
    return {
      pets: pets.map((p) => (this.pending.plays[p.mint] && p.hatched ? this.played(p, this.pending.plays[p.mint], params).pet : p)),
      params,
      sol: (me?.lamports ?? 0) / LAMPORTS_PER_SOL,
      food: food + (this.pending.food ? params.foodPerClaim : 0),
      lastFoodClaim: Math.max(this.pending.food, player ? player.lastFoodClaim.toNumber() : 0),
      waiting: this.waiting(),
      totalPets: cfg.totalPets.toNumber(),
      hasPlayer: !!player && (player.eggsAdopted > 0 || player.petsBred > 0),
    };
  }

  /** Рейтинг: все питомцы программы (getProgramAccounts). */
  async leaderboard(): Promise<Pet[]> {
    const all = await this.program.account.pet.all();
    return all.map((a) => toPet(a.publicKey, a.account)).filter((p) => p.hatched);
  }

  /** Подписи не просит: FOOD начислится вместе со следующей покупкой, вылуплением или кормлением. */
  async claimFood(): Promise<TxResult> {
    this.pending.food = now();
    this.savePending();
    return { message: "запишется в блокчейн со следующим действием" };
  }
  private claimIx() {
    return (
      this.program.methods
        .claimFood()
        .accountsPartial({
          owner: this.owner,
          config: CONFIG,
          player: playerPda(this.owner),
          foodMint: FOOD,
          ownerFood: foodAta(this.owner),
          tokenProgram: TOKEN_PROGRAM_ID,
        })
        .instruction()
    );
  }

  /** Тестовые SOL с крана devnet (кран ограничивает частоту, тогда подсказываем faucet.solana.com). */
  async airdrop(): Promise<TxResult> {
    // кран часто отказывает в целом SOL, но отдаёт меньшую сумму; на яйцо хватает и 0,2
    for (const amount of [1, 0.5, 0.2]) {
      try {
        const sig = await this.conn.requestAirdrop(this.owner, amount * LAMPORTS_PER_SOL);
        const bh = await this.conn.getLatestBlockhash();
        await this.conn.confirmTransaction({ signature: sig, ...bh }, "confirmed");
        return { sig, message: `+${amount} тестовых SOL` };
      } catch {
        /* пробуем меньше */
      }
    }
    throw new Error("Кран внутри игры сейчас занят. Откройте faucet.solana.com, вставьте свой адрес и выберите Devnet: баланс здесь обновится сам");
  }

  async adopt(name: string): Promise<TxResult> {
    for (let attempt = 0; ; attempt++) {
      const cfg = await this.program.account.config.fetch(CONFIG);
      const mint = petMintPda(cfg.totalPets.toNumber());
      try {
        const sig = await this.send(this.program.methods
          .adoptEgg(name)
          .accountsPartial({
            owner: this.owner,
            config: CONFIG,
            treasury: TREASURY,
            player: playerPda(this.owner),
            petMint: mint,
            petToken: petAta(mint, this.owner),
            pet: petPda(mint),
            token2022Program: TOKEN_2022_PROGRAM_ID,
          })
          .preInstructions([ComputeBudgetProgram.setComputeUnitLimit({ units: 300_000 })]));
        return { sig, newPetKey: petPda(mint).toBase58() };
      } catch (e) {
        if (attempt === 0 && isIdRace(e)) continue;
        throw humanError(e);
      }
    }
  }

  private petAccs(pet: Pet) {
    const mint = new PublicKey(pet.mint);
    const petToken = pet.tokenAccount ? new PublicKey(pet.tokenAccount) : petAta(mint, this.owner);
    return { owner: this.owner, config: CONFIG, pet: petPda(mint), petToken };
  }

  hatch(pet: Pet) {
    return this.run(() =>
      this.send(this.program.methods
        .hatch()
        .accountsPartial({
          ...this.petAccs(pet),
          petMint: new PublicKey(pet.mint),
          slotHashes: SYSVAR_SLOT_HASHES_PUBKEY,
          token2022Program: TOKEN_2022_PROGRAM_ID,
        })
        .preInstructions([ComputeBudgetProgram.setComputeUnitLimit({ units: 300_000 })]))
    );
  }

  /** Как и кормушка, без подписи: опыт запишется вместе со следующим действием. */
  async play(pet: Pet): Promise<TxResult> {
    const prm = this.params;
    if (!prm) throw new Error("Игра ещё загружается");
    if (!pet.hatched) throw new Error("Это ещё яйцо");
    if (withDecay(pet, prm).satiety < MIN_SATIETY_TO_PLAY) throw new Error("Питомец слишком голоден");
    if (pet.lastPlay && now() - pet.lastPlay < prm.playCooldown) throw new Error("Питомец устал, подождите");
    // программа засчитает одну игру за раз, вторую подряд нужно сначала записать
    if (this.pending.plays[pet.mint]) throw new Error("Прошлая игра ещё не записана: покормите питомца, и она сохранится");
    this.pending.plays[pet.mint] = now();
    this.savePending();
    return { message: `+${this.played(pet, now(), prm).gained} опыта` };
  }
  private played(p: Pet, at: number, prm: Params) {
    const f = withDecay(p, prm, at);
    return addXp(touchCare({ ...f, lastPlay: at, satiety: f.satiety - PLAY_SATIETY_COST, mood: Math.min(100, f.mood + PLAY_MOOD), timesPlayed: f.timesPlayed + 1 }, prm, at), PLAY_XP, prm);
  }

  feed(pet: Pet, amount: number) {
    return this.run(() =>
      this.send(this.program.methods
        .feed(amount)
        .accountsPartial({
          ...this.petAccs(pet),
          foodMint: FOOD,
          ownerFood: foodAta(this.owner),
          tokenProgram: TOKEN_PROGRAM_ID,
        }))
    );
  }

  rename(pet: Pet, name: string) {
    return this.run(() =>
      this.send(this.program.methods
        .rename(name)
        .accountsPartial({
          ...this.petAccs(pet),
          petMint: new PublicKey(pet.mint),
          token2022Program: TOKEN_2022_PROGRAM_ID,
        })
        .preInstructions([ComputeBudgetProgram.setComputeUnitLimit({ units: 300_000 })]))
    );
  }

  async breed(a: Pet, b: Pet, name: string): Promise<TxResult> {
    const ma = new PublicKey(a.mint);
    const mb = new PublicKey(b.mint);
    for (let attempt = 0; ; attempt++) {
      const cfg = await this.program.account.config.fetch(CONFIG);
      const childMint = petMintPda(cfg.totalPets.toNumber());
      try {
        const sig = await this.send(this.program.methods
          .breed(name)
          .accountsPartial({
            owner: this.owner,
            partner: this.owner, // в интерфейсе оба родителя ваши; два игрока — см. тесты
            config: CONFIG,
            player: playerPda(this.owner),
            parentA: petPda(ma),
            parentAToken: this.petAccs(a).petToken,
            parentB: petPda(mb),
            parentBToken: this.petAccs(b).petToken,
            foodMint: FOOD,
            ownerFood: foodAta(this.owner),
            childMint,
            childToken: petAta(childMint, this.owner),
            child: petPda(childMint),
            tokenProgram: TOKEN_PROGRAM_ID,
            token2022Program: TOKEN_2022_PROGRAM_ID,
          })
          .preInstructions([ComputeBudgetProgram.setComputeUnitLimit({ units: 300_000 })]));
        return { sig, newPetKey: petPda(childMint).toBase58() };
      } catch (e) {
        if (attempt === 0 && isIdRace(e)) continue;
        throw humanError(e);
      }
    }
  }

  /** Подарок: NFT переходит в кошелёк друга, вместе с ним уходит и право ухаживать за питомцем. */
  async gift(pet: Pet, to: string, note?: TransactionInstruction): Promise<TxResult> {
    const dest = giftAddress(to, this.owner);
    return this.run(async () => {
      const acc = await this.conn.getAccountInfo(dest);
      if (acc && !acc.owner.equals(SystemProgram.programId)) throw new Error("Это адрес программы или токена, а не кошелька");
      const ixs = giftIxs(new PublicKey(pet.mint), this.owner, dest, this.petAccs(pet).petToken);
      return this.send({ transaction: async () => new Transaction().add(...ixs) }, note);
    });
  }

  // ---------- рынок ----------
  private hasMarket = false;
  async marketReady(): Promise<boolean> {
    // программа из сети не исчезает, второй раз не спрашиваем
    this.hasMarket ||= !!(await this.conn.getAccountInfo(MARKET_ID).catch((e) => Promise.reject(humanError(e))));
    return this.hasMarket;
  }

  /** Объявления. Пока питомцев немного, проверяем адрес объявления каждого: тяжёлые списки публичный сервер режет. */
  async listings(): Promise<Listing[]> {
    try {
      const total = (await this.program.account.config.fetch(CONFIG)).totalPets.toNumber();
      let found: any[];
      if (total > 400) found = (await this.market.account.listing.all()).map((x) => x.account);
      else {
        const keys = Array.from({ length: total }, (_, id) => listingPda(petMintPda(id)));
        const parts: PublicKey[][] = [];
        for (let i = 0; i < keys.length; i += 100) parts.push(keys.slice(i, i + 100));
        const accs = (await Promise.all(parts.map((p) => this.conn.getMultipleAccountsInfo(p)))).flat();
        found = accs.flatMap((a) => (a && a.owner.equals(MARKET_ID) ? [this.market.coder.accounts.decode("listing", a.data)] : []));
      }
      const keys = found.map((l) => petPda(l.mint));
      const pets = keys.length ? await this.program.account.pet.fetchMultiple(keys) : [];
      return found.flatMap((l, i) => {
        const p = pets[i];
        if (!p) return [];
        const seller = l.seller.toBase58();
        return [{ mint: l.mint.toBase58(), seller, price: l.price.toNumber(), createdAt: l.createdAt.toNumber(), mine: l.seller.equals(this.owner), pet: { ...toPet(keys[i], p), owner: seller } }];
      });
    } catch (e) {
      throw humanError(e);
    }
  }
  private marketAccs(mint: PublicKey) {
    return { mint, listing: listingPda(mint), vault: vaultOf(mint), tokenProgram: TOKEN_2022_PROGRAM_ID };
  }

  sell(pet: Pet, price: number) {
    const mint = new PublicKey(pet.mint);
    return this.run(
      () => this.send(this.market.methods.list(new BN(price)).accountsPartial({ ...this.marketAccs(mint), seller: this.owner, pet: petPda(mint), sellerToken: this.petAccs(pet).petToken })),
      MARKET_ERRORS
    );
  }
  /** В транзакции стоит цена, которую видел игрок: если продавец её поменял, покупка не пройдёт. */
  async buy(l: Listing): Promise<TxResult> {
    const mint = new PublicKey(l.mint);
    const r = await this.run(
      () => this.send(this.market.methods.buy(new BN(l.price)).accountsPartial({ ...this.marketAccs(mint), buyer: this.owner, seller: new PublicKey(l.seller), buyerToken: petAta(mint, this.owner) })),
      MARKET_ERRORS
    );
    return { ...r, newPetKey: l.pet.key };
  }
  setPrice(l: Listing, price: number) {
    return this.run(() => this.send(this.market.methods.setPrice(new BN(price)).accountsPartial({ seller: this.owner, listing: listingPda(new PublicKey(l.mint)) })), MARKET_ERRORS);
  }
  async unlist(l: Listing): Promise<TxResult> {
    const mint = new PublicKey(l.mint);
    const r = await this.run(
      () => this.send(this.market.methods.cancel().accountsPartial({ ...this.marketAccs(mint), seller: this.owner, sellerToken: petAta(mint, this.owner) })),
      MARKET_ERRORS
    );
    return { ...r, newPetKey: l.pet.key };
  }

  // ---------- PvP ----------
  async duels(): Promise<DuelInfo[]> {
    const all = await this.program.account.duel.all().catch((e) => Promise.reject(humanError(e)));
    const me = this.owner.toBase58();
    const keep = all.filter((x) => x.account.state === 0 || x.account.challenger.equals(this.owner) || x.account.opponent.equals(this.owner));
    const petKeys = [...new Set(keep.flatMap((x) => [x.account.petA.toBase58(), x.account.petB.toBase58()]))].filter((k) => k !== PublicKey.default.toBase58());
    const pets = await this.program.account.pet.fetchMultiple(petKeys.map((k) => new PublicKey(k)));
    const byKey = new Map(petKeys.map((k, i) => [k, pets[i]]));
    const side = (pet: PublicKey, owner: PublicKey): DuelSide | null => {
      const p: any = byKey.get(pet.toBase58());
      if (!p) return null;
      return { pet: pet.toBase58(), owner: owner.toBase58(), name: p.name, dna: Array.from(p.dna as number[]), level: p.level, form: p.form, hatched: p.hatched };
    };
    return keep
      .map(({ publicKey, account: d }): DuelInfo | null => {
        const a = side(d.petA, d.challenger);
        if (!a) return null;
        const mySide = d.challenger.equals(this.owner) ? 0 : d.opponent.equals(this.owner) ? 1 : null;
        const joined = d.state >= 1;
        return {
          key: publicKey.toBase58(),
          keyBytes: Array.from(publicKey.toBytes()),
          id: d.id.toNumber(),
          state: d.state,
          stake: d.stake.toNumber(),
          a,
          b: joined ? side(d.petB, d.opponent) : null,
          createdAt: d.createdAt.toNumber(),
          deadline: d.deadline.toNumber(),
          revealed: [d.revealedA, d.revealedB],
          moves: [d.revealedA ? Array.from(d.movesA as number[]) : null, d.revealedB ? Array.from(d.movesB as number[]) : null],
          salts: [d.revealedA ? Array.from(d.saltA as number[]) : null, d.revealedB ? Array.from(d.saltB as number[]) : null],
          stats: joined ? ((d.stats as any[]).map((s) => ({ element: s.element, maxHp: s.maxHp, atk: s.atk, def: s.def })) as DuelInfo["stats"]) : null,
          winner: d.winner,
          hpEnd: d.hpEnd as [number, number],
          rounds: d.rounds,
          ratingDelta: d.ratingDelta as [number, number],
          mySide,
          hasPlan: !!loadPlan(publicKey.toBase58(), me),
        };
      })
      .filter((x): x is DuelInfo => !!x)
      .sort((x, y) => y.createdAt - x.createdAt);
  }

  async record(pet: string): Promise<FighterRecord> {
    const f = await this.program.account.fighter.fetchNullable(fighterPda(new PublicKey(pet)));
    return f ? { rating: f.rating, wins: f.wins, losses: f.losses, draws: f.draws } : NEW_RECORD;
  }

  get canRecover() {
    return !!this.signMessage;
  }
  /**
   * Ключ планов из подписи кошелька. Окно Phantom открывается один раз на браузер, дальше ключ берётся из памяти.
   * null — кошелёк не умеет подписывать текст или игрок отказался.
   */
  private async planKey(): Promise<number[] | null> {
    const addr = this.owner.toBase58();
    const store = `glimmo-plan-key-${addr}`;
    try {
      const v = JSON.parse(localStorage.getItem(store) ?? "null");
      if (Array.isArray(v) && v.length === 32) return v;
    } catch {
      /* пусто */
    }
    if (!this.signMessage) return null;
    try {
      const text = `Glimmo: ключ для планов дуэлей\n\nКошелёк: ${addr}\n\nБесплатно, это не транзакция. С этой подписью план боя можно восстановить на другом устройстве. Подписывайте этот текст только в игре Glimmo.`;
      const key = await sha256(await this.signMessage(new TextEncoder().encode(text)));
      try {
        localStorage.setItem(store, JSON.stringify(key));
      } catch {
        /* пусто */
      }
      return key;
    } catch {
      return null;
    }
  }
  private async newSalt(duel: PublicKey) {
    const key = await this.planKey();
    return { salt: key ? await planSalt(key, duel.toBytes()) : randomSalt(), note: key ? undefined : "план хранится только в этом браузере, не очищайте его" };
  }

  async createDuel(pet: Pet, stake: number, moves: number[]): Promise<TxResult> {
    const id = Date.now();
    const duel = duelPda(this.owner, id);
    const { salt, note } = await this.newSalt(duel);
    savePlan(duel.toBase58(), this.owner.toBase58(), { moves, salt });
    const commit = await commitOf(moves, salt, this.owner.toBytes());
    const pa = this.petAccs(pet);
    const r = await this.run(() =>
      this.send(this.program.methods
        .createDuel(new BN(id), new BN(stake), commit, new BN(REVEAL_SECONDS))
        .accountsPartial({
          challenger: this.owner,
          config: CONFIG,
          pet: pa.pet,
          petToken: pa.petToken,
          fighter: fighterPda(pa.pet),
          duel,
          escrow: escrowPda(duel),
          foodMint: FOOD,
          challengerFood: foodAta(this.owner),
          tokenProgram: TOKEN_PROGRAM_ID,
        }))
    );
    return { ...r, message: note };
  }

  async joinDuel(d: DuelInfo, pet: Pet, moves: number[]): Promise<TxResult> {
    const duel = new PublicKey(d.key);
    const { salt, note } = await this.newSalt(duel);
    savePlan(d.key, this.owner.toBase58(), { moves, salt });
    const commit = await commitOf(moves, salt, this.owner.toBytes());
    const pa = this.petAccs(pet);
    const r = await this.run(() =>
      this.send(this.program.methods
        .joinDuel(commit)
        .accountsPartial({
          opponent: this.owner,
          config: CONFIG,
          duel,
          petA: new PublicKey(d.a.pet),
          pet: pa.pet,
          petToken: pa.petToken,
          fighter: fighterPda(pa.pet),
          escrow: escrowPda(duel),
          opponentFood: foodAta(this.owner),
          tokenProgram: TOKEN_PROGRAM_ID,
        }))
    );
    return { ...r, message: note };
  }

  private settleAccs(d: DuelInfo) {
    const duel = new PublicKey(d.key);
    const challenger = new PublicKey(d.a.owner);
    return {
      player: this.owner,
      duel,
      fighterA: fighterPda(new PublicKey(d.a.pet)),
      fighterB: fighterPda(new PublicKey(d.b!.pet)),
      escrow: escrowPda(duel),
      challengerFood: foodAta(challenger),
      opponentFood: foodAta(new PublicKey(d.b!.owner)),
      challenger,
      tokenProgram: TOKEN_PROGRAM_ID,
    };
  }

  async revealDuel(d: DuelInfo): Promise<TxResult> {
    const me = this.owner.toBase58();
    let plan = loadPlan(d.key, me);
    if (!plan) {
      const key = await this.planKey();
      if (!key) throw new Error("План этой дуэли сохранён в другом браузере, а подпись для восстановления не получена");
      const duel = new PublicKey(d.key);
      const acc = await this.program.account.duel.fetch(duel).catch((e) => {
        throw humanError(e);
      });
      plan = await recoverPlan((d.mySide === 0 ? acc.commitA : acc.commitB) as number[], await planSalt(key, duel.toBytes()), this.owner.toBytes());
      if (!plan) throw new Error("План не восстановился: дуэль создана без подписи, откройте её в том же браузере");
      savePlan(d.key, me, plan);
    }
    const { moves, salt } = plan;
    return this.run(() => this.program.methods.revealMoves(moves, salt).accountsPartial(this.settleAccs(d)).rpc());
  }

  claimDuel(d: DuelInfo): Promise<TxResult> {
    return this.run(() => this.program.methods.claimTimeout().accountsPartial(this.settleAccs(d)).rpc());
  }

  cancelDuel(d: DuelInfo): Promise<TxResult> {
    const duel = new PublicKey(d.key);
    return this.run(() =>
      this.program.methods
        .cancelDuel()
        .accountsPartial({ challenger: this.owner, duel, escrow: escrowPda(duel), challengerFood: foodAta(this.owner), tokenProgram: TOKEN_PROGRAM_ID })
        .rpc()
    );
  }
}
