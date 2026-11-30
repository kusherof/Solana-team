import * as anchor from "@coral-xyz/anchor";
import { Program } from "@coral-xyz/anchor";
import { Keypair, LAMPORTS_PER_SOL, PublicKey } from "@solana/web3.js";
import { expect } from "chai";
import { GlimmoSocial } from "../target/types/glimmo_social";

describe("glimmo_social", () => {
  const provider = anchor.AnchorProvider.env();
  anchor.setProvider(provider);
  const program = anchor.workspace.GlimmoSocial as Program<GlimmoSocial>;
  const conn = provider.connection;
  const alice = Keypair.generate();
  const bob = Keypair.generate();
  const eve = Keypair.generate();

  const pair = (x: PublicKey, y: PublicKey) => (Buffer.compare(x.toBuffer(), y.toBuffer()) < 0 ? [x, y] : [y, x]);
  const friendPda = (x: PublicKey, y: PublicKey) => {
    const [lo, hi] = pair(x, y);
    return PublicKey.findProgramAddressSync([Buffer.from("friend"), lo.toBuffer(), hi.toBuffer()], program.programId)[0];
  };
  const profilePda = (o: PublicKey) => PublicKey.findProgramAddressSync([Buffer.from("profile"), o.toBuffer()], program.programId)[0];
  const text = (m: { len: number; text: number[] }) => Buffer.from(m.text.slice(0, m.len)).toString("utf8");
  const fails = async (p: Promise<unknown>, code: string) => {
    try {
      await p;
    } catch (e: any) {
      expect(String(e?.error?.errorCode?.code ?? e)).to.contain(code);
      return;
    }
    expect.fail(`ожидалась ошибка ${code}`);
  };

  before(async () => {
    for (const k of [alice, bob, eve]) {
      const sig = await conn.requestAirdrop(k.publicKey, 2 * LAMPORTS_PER_SOL);
      await conn.confirmTransaction(sig, "confirmed");
    }
  });

  it("профиль: создать и переименовать", async () => {
    await program.methods.setProfile("Алиса").accounts({ owner: alice.publicKey }).signers([alice]).rpc();
    await program.methods.setProfile("Алиса 2").accounts({ owner: alice.publicKey }).signers([alice]).rpc();
    const p = await program.account.profile.fetch(profilePda(alice.publicKey));
    expect(p.name).to.eq("Алиса 2");
    expect(p.owner.toBase58()).to.eq(alice.publicKey.toBase58());
    await fails(program.methods.setProfile("x".repeat(25)).accounts({ owner: alice.publicKey }).signers([alice]).rpc(), "BadName");
  });

  it("заявка, принятие и чат", async () => {
    const [lo, hi] = pair(alice.publicKey, bob.publicKey);
    await program.methods.sendRequest().accounts({ me: alice.publicKey, lo, hi }).signers([alice]).rpc();
    const f = friendPda(alice.publicKey, bob.publicKey);
    // писать до принятия нельзя, свою заявку принять нельзя
    await fails(program.methods.sendMessage("привет").accounts({ me: alice.publicKey, friendship: f }).signers([alice]).rpc(), "NotFriends");
    await fails(program.methods.acceptRequest().accounts({ me: alice.publicKey, friendship: f }).signers([alice]).rpc(), "OwnRequest");
    await fails(program.methods.acceptRequest().accounts({ me: eve.publicKey, friendship: f }).signers([eve]).rpc(), "NotMember");
    await program.methods.acceptRequest().accounts({ me: bob.publicKey, friendship: f }).signers([bob]).rpc();
    await program.methods.sendMessage("привет, Боб!").accounts({ me: alice.publicKey, friendship: f }).signers([alice]).rpc();
    await program.methods.sendMessage("сыграем 2 на 2?").accounts({ me: bob.publicKey, friendship: f }).signers([bob]).rpc();
    const acc = await program.account.friendship.fetch(f);
    expect(acc.status).to.eq(1);
    expect(acc.count).to.eq(2);
    const aliceIs = acc.a.equals(alice.publicKey) ? 0 : 1;
    expect(text(acc.messages[0])).to.eq("привет, Боб!");
    expect(acc.messages[0].from).to.eq(aliceIs);
    expect(text(acc.messages[1])).to.eq("сыграем 2 на 2?");
    await fails(program.methods.sendMessage("я тут").accounts({ me: eve.publicKey, friendship: f }).signers([eve]).rpc(), "NotMember");
    await fails(program.methods.sendMessage("x".repeat(141)).accounts({ me: bob.publicKey, friendship: f }).signers([bob]).rpc(), "BadText");
  });

  it("чат хранит последние 16 сообщений по кругу", async () => {
    const f = friendPda(alice.publicKey, bob.publicKey);
    for (let i = 0; i < 16; i++) await program.methods.sendMessage(`№${i}`).accounts({ me: alice.publicKey, friendship: f }).signers([alice]).rpc();
    const acc = await program.account.friendship.fetch(f);
    expect(acc.count).to.eq(18);
    // 18-е сообщение легло в ячейку 1, 17-е — в ячейку 0
    expect(text(acc.messages[1])).to.eq("№15");
    expect(text(acc.messages[0])).to.eq("№14");
  });

  it("повторная заявка не создаётся, чужие адреса не подходят", async () => {
    const [lo, hi] = pair(alice.publicKey, bob.publicKey);
    await fails(program.methods.sendRequest().accounts({ me: bob.publicKey, lo, hi }).signers([bob]).rpc(), "already in use");
    const [lo2, hi2] = pair(alice.publicKey, bob.publicKey);
    await fails(program.methods.sendRequest().accounts({ me: eve.publicKey, lo: lo2, hi: hi2 }).signers([eve]).rpc(), "");
    await fails(program.methods.sendRequest().accounts({ me: eve.publicKey, lo: hi2, hi: lo2 }).signers([eve]).rpc(), "BadOrder");
  });

  it("удаление дружбы возвращает SOL тому, кто платил", async () => {
    const f = friendPda(alice.publicKey, bob.publicKey);
    const before = await conn.getBalance(alice.publicKey);
    const rent = await conn.getBalance(f);
    await program.methods.removeFriend().accounts({ me: bob.publicKey, requester: alice.publicKey, friendship: f }).signers([bob]).rpc();
    expect(await conn.getAccountInfo(f)).to.eq(null);
    expect(await conn.getBalance(alice.publicKey)).to.eq(before + rent);
    // заявку можно отправить снова, теперь от Боба
    const [lo, hi] = pair(alice.publicKey, bob.publicKey);
    await program.methods.sendRequest().accounts({ me: bob.publicKey, lo, hi }).signers([bob]).rpc();
    await fails(program.methods.removeFriend().accounts({ me: eve.publicKey, requester: bob.publicKey, friendship: f }).signers([eve]).rpc(), "NotMember");
    await fails(program.methods.removeFriend().accounts({ me: alice.publicKey, requester: alice.publicKey, friendship: f }).signers([alice]).rpc(), "NotMember");
  });
});
