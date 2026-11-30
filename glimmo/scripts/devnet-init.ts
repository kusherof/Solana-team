// Создаёт игру в devnet (или обновляет параметры, если она уже создана).
// Запуск: ANCHOR_PROVIDER_URL=<devnet RPC> ANCHOR_WALLET=~/.config/solana/id.json npm run devnet:init
import * as anchor from "@coral-xyz/anchor";
import { BN, Program } from "@coral-xyz/anchor";
import { LAMPORTS_PER_SOL, PublicKey } from "@solana/web3.js";
import * as fs from "fs";
import * as path from "path";
import { Glimmo } from "../target/types/glimmo";

// Параметры подобраны для живого показа: всё происходит за минуты, а не за дни
const params = {
  eggPrice: new BN(0.05 * LAMPORTS_PER_SOL),
  hatchSeconds: new BN(60), // яйцо — 1 минута
  decaySeconds: new BN(300), // −1 сытости раз в 5 минут
  foodPerClaim: new BN(10),
  foodCooldown: new BN(600), // кормушка раз в 10 минут
  playCooldown: new BN(15),
  breedCooldown: new BN(600),
  breedFoodCost: new BN(3),
  xpPerLevel: 20,
  teenLevel: 3,
  adultLevel: 5,
  carePeriod: new BN(3600), // «день заботы» = 1 час, чтобы серию было видно на показе
};

async function main() {
  const provider = anchor.AnchorProvider.env();
  anchor.setProvider(provider);
  const program = anchor.workspace.Glimmo as Program<Glimmo>;
  const pda = (s: string) => PublicKey.findProgramAddressSync([Buffer.from(s)], program.programId)[0];
  const config = pda("config");
  const treasury = pda("treasury");
  const foodMint = pda("food");
  // initialize разрешён только upgrade authority программы: передаём её ProgramData
  const programData = PublicKey.findProgramAddressSync(
    [program.programId.toBuffer()],
    new PublicKey("BPFLoaderUpgradeab1e11111111111111111111111")
  )[0];

  const existing = await program.account.config.fetchNullable(config);
  let sig: string;
  if (existing) {
    sig = await program.methods.updateParams(params).accountsPartial({ admin: provider.wallet.publicKey, config }).rpc();
    console.log("Игра уже создана — параметры обновлены:", sig);
  } else {
    sig = await program.methods.initialize(params).accountsPartial({ admin: provider.wallet.publicKey, config, treasury, foodMint, programData }).rpc();
    console.log("Игра создана:", sig);
  }

  const file = path.join(__dirname, "../deployments/devnet.json");
  // другие программы (например, glimmo_social) пишут сюда свои адреса — их сохраняем
  const prev = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {};
  const out = {
    ...prev,
    cluster: "devnet",
    programId: program.programId.toBase58(),
    config: config.toBase58(),
    treasury: treasury.toBase58(),
    foodMint: foodMint.toBase58(),
    admin: provider.wallet.publicKey.toBase58(),
    initTx: sig,
    explorer: `https://explorer.solana.com/address/${program.programId.toBase58()}?cluster=devnet`,
  };
  fs.mkdirSync(path.join(__dirname, "../deployments"), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(out, null, 2) + "\n");
  console.log(out);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
