import * as anchor from "@coral-xyz/anchor";
import { BN, Program } from "@coral-xyz/anchor";
import { Keypair, LAMPORTS_PER_SOL, PublicKey, SYSVAR_SLOT_HASHES_PUBKEY } from "@solana/web3.js";
import {
  TOKEN_2022_PROGRAM_ID,
  createAssociatedTokenAccountIdempotent,
  createMint,
  getAccount,
  getAssociatedTokenAddressSync,
  mintTo,
} from "@solana/spl-token";
import { expect } from "chai";
import { Glimmo } from "../target/types/glimmo";
import { GlimmoMarket } from "../target/types/glimmo_market";

// Игру создаёт tests/glimmo.ts, он выполняется раньше по алфавиту
describe("glimmo_market", () => {
  const provider = anchor.AnchorProvider.env();
  anchor.setProvider(provider);
  const market = anchor.workspace.GlimmoMarket as Program<GlimmoMarket>;
  const game = anchor.workspace.Glimmo as Program<Glimmo>;
  const conn = provider.connection;
  const alice = Keypair.generate();
  const bob = Keypair.generate();
  const eve = Keypair.generate();
  const price = new BN(0.5 * LAMPORTS_PER_SOL);

  const pda = (program: PublicKey, ...seeds: Buffer[]) => PublicKey.findProgramAddressSync(seeds, program)[0];
  const config = pda(game.programId, Buffer.from("config"));
  const petPda = (mint: PublicKey) => pda(game.programId, Buffer.from("pet"), mint.toBuffer());
  const listingPda = (mint: PublicKey) => pda(market.programId, Buffer.from("listing"), mint.toBuffer());
  const ata = (mint: PublicKey, o: PublicKey) => getAssociatedTokenAddressSync(mint, o, true, TOKEN_2022_PROGRAM_ID);
  const fails = async (p: Promise<unknown>, code: string) => {
    try {
      await p;
    } catch (e: any) {
      expect(String(e?.error?.errorCode?.code ?? "") + String(e?.message ?? e)).to.contain(code);
      return;
    }
    expect.fail(`ожидалась ошибка ${code}`);
  };

  async function adopt(user: Keypair, name: string) {
    const id = (await game.account.config.fetch(config)).totalPets;
    const mint = pda(game.programId, Buffer.from("pet_mint"), id.toArrayLike(Buffer, "le", 8));
    await game.methods
      .adoptEgg(name)
      .accountsPartial({
        owner: user.publicKey,
        config,
        treasury: pda(game.programId, Buffer.from("treasury")),
        player: pda(game.programId, Buffer.from("player"), user.publicKey.toBuffer()),
        petMint: mint,
        petToken: ata(mint, user.publicKey),
        pet: petPda(mint),
        token2022Program: TOKEN_2022_PROGRAM_ID,
      })
      .signers([user])
      .rpc();
    return mint;
  }
  const care = (mint: PublicKey, user: Keypair, tokenOwner = user.publicKey) => ({ owner: user.publicKey, config, pet: petPda(mint), petToken: ata(mint, tokenOwner) });
  const play = (mint: PublicKey, user: Keypair, tokenOwner?: PublicKey) => game.methods.play().accountsPartial(care(mint, user, tokenOwner)).signers([user]).rpc();

  const accs = (mint: PublicKey) => ({ mint, listing: listingPda(mint), vault: ata(mint, listingPda(mint)), tokenProgram: TOKEN_2022_PROGRAM_ID });
  const list = (mint: PublicKey, user: Keypair, p = price, token = ata(mint, user.publicKey)) =>
    market.methods.list(p).accountsPartial({ ...accs(mint), seller: user.publicKey, pet: petPda(mint), sellerToken: token }).signers([user]).rpc();
  const buy = (mint: PublicKey, user: Keypair, p = price, seller = alice.publicKey) =>
    market.methods.buy(p).accountsPartial({ ...accs(mint), buyer: user.publicKey, seller, buyerToken: ata(mint, user.publicKey) }).signers([user]).rpc();
  const cancel = (mint: PublicKey, user: Keypair) =>
    market.methods.cancel().accountsPartial({ ...accs(mint), seller: user.publicKey, sellerToken: ata(mint, user.publicKey) }).signers([user]).rpc();
  const holds = async (mint: PublicKey, o: PublicKey) => (await getAccount(conn, ata(mint, o), "confirmed", TOKEN_2022_PROGRAM_ID)).amount === 1n;

  let pet: PublicKey;

  before(async () => {
    for (const k of [alice, bob, eve]) await conn.confirmTransaction(await conn.requestAirdrop(k.publicKey, 3 * LAMPORTS_PER_SOL), "confirmed");
  });

  it("яйцо и посторонний NFT на рынок не попадают, цена проверяется", async () => {
    pet = await adopt(alice, "Товар");
    await fails(list(pet, alice), "Egg");
    await new Promise((r) => setTimeout(r, 4000));
    await game.methods
      .hatch()
      .accountsPartial({ ...care(pet, alice), petMint: pet, slotHashes: SYSVAR_SLOT_HASHES_PUBKEY, token2022Program: TOKEN_2022_PROGRAM_ID })
      .signers([alice])
      .rpc();
    await fails(list(pet, alice, new BN(0)), "BadPrice");
    await fails(list(pet, alice, new BN(1001 * LAMPORTS_PER_SOL)), "BadPrice");

    const fake = await createMint(conn, alice, alice.publicKey, null, 0, undefined, {}, TOKEN_2022_PROGRAM_ID);
    const token = await createAssociatedTokenAccountIdempotent(conn, alice, fake, alice.publicKey, {}, TOKEN_2022_PROGRAM_ID);
    await mintTo(conn, alice, fake, token, alice, 1, [], {}, TOKEN_2022_PROGRAM_ID);
    await fails(list(fake, alice), "AccountNotInitialized");
  });

  it("выставить: NFT у программы, ухаживать за питомцем не может никто", async () => {
    await fails(list(pet, eve, price, ata(pet, alice.publicKey)), "ConstraintTokenOwner");
    // чужой заранее создал хранилище: продаже это не мешает
    await createAssociatedTokenAccountIdempotent(conn, eve, pet, listingPda(pet), {}, TOKEN_2022_PROGRAM_ID, undefined, true);
    await list(pet, alice);
    const l = await market.account.listing.fetch(listingPda(pet));
    expect(l.seller.toBase58()).to.eq(alice.publicKey.toBase58());
    expect(l.price.toString()).to.eq(price.toString());
    expect(await holds(pet, listingPda(pet))).to.eq(true);
    expect(await conn.getAccountInfo(ata(pet, alice.publicKey))).to.eq(null);
    await fails(play(pet, alice, listingPda(pet)), "NotOwner");
  });

  it("цену меняет только продавец, снять чужое объявление нельзя", async () => {
    const set = (user: Keypair, p: BN) => market.methods.setPrice(p).accountsPartial({ seller: user.publicKey, listing: listingPda(pet) }).signers([user]).rpc();
    await fails(set(eve, new BN(1_000_000)), "NotSeller");
    await fails(set(alice, new BN(1)), "BadPrice");
    await fails(cancel(pet, eve), "NotSeller");
    await set(alice, price.muln(2));
    // покупатель видел прежнюю цену: по новой с него ничего не спишут
    await fails(buy(pet, bob), "PriceChanged");
    await set(alice, price);
  });

  it("снять с продажи: питомец и аренда возвращаются", async () => {
    await cancel(pet, alice);
    expect(await holds(pet, alice.publicKey)).to.eq(true);
    expect(await conn.getAccountInfo(listingPda(pet))).to.eq(null);
    expect(await conn.getAccountInfo(ata(pet, listingPda(pet)))).to.eq(null);
    await play(pet, alice);
    await fails(buy(pet, bob), "AccountNotInitialized");
  });

  it("купить: SOL продавцу, питомец покупателю, всё одной транзакцией", async () => {
    await list(pet, alice);
    await fails(buy(pet, alice), "OwnListing");
    await fails(buy(pet, bob, price, eve.publicKey), "NotSeller");
    const poor = Keypair.generate();
    await conn.confirmTransaction(await conn.requestAirdrop(poor.publicKey, 0.1 * LAMPORTS_PER_SOL), "confirmed");
    await fails(buy(pet, poor), "0x1");
    expect(await holds(pet, listingPda(pet))).to.eq(true);

    const rent = (await conn.getBalance(listingPda(pet))) + (await conn.getBalance(ata(pet, listingPda(pet))));
    const seller = await conn.getBalance(alice.publicKey);
    const buyer = await conn.getBalance(bob.publicKey);
    const xp = (await game.account.pet.fetch(petPda(pet))).xp;
    await buy(pet, bob);
    expect((await conn.getBalance(alice.publicKey)) - seller).to.eq(price.toNumber() + rent);
    expect(buyer - (await conn.getBalance(bob.publicKey))).to.be.within(price.toNumber(), price.toNumber() + 0.01 * LAMPORTS_PER_SOL);
    expect(await holds(pet, bob.publicKey)).to.eq(true);
    expect((await game.account.pet.fetch(petPda(pet))).xp).to.eq(xp);
    expect(await conn.getAccountInfo(listingPda(pet))).to.eq(null);

    await play(pet, bob);
    await fails(buy(pet, eve), "AccountNotInitialized");
    // новый хозяин может продать дальше
    await list(pet, bob, new BN(1_000_000));
    await buy(pet, eve, new BN(1_000_000), bob.publicKey);
    expect(await holds(pet, eve.publicKey)).to.eq(true);
  });
});
