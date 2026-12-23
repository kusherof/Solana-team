// Подарок питомца: обычный перевод NFT Token-2022. Программа Glimmo узнаёт хозяина по токен-счёту
// с этим NFT, поэтому после перевода питомцем управляет друг, а вся история питомца остаётся при нём.
import { PublicKey, TransactionInstruction } from "@solana/web3.js";
import {
  TOKEN_2022_PROGRAM_ID,
  createAssociatedTokenAccountIdempotentInstruction,
  createCloseAccountInstruction,
  createTransferCheckedInstruction,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";

/** Адрес получателя из текста: только обычный кошелёк, не адрес программы или самого NFT. */
export function giftAddress(text: string, me: PublicKey): PublicKey {
  let to: PublicKey;
  try {
    to = new PublicKey(text.trim());
  } catch {
    throw new Error("Это не адрес кошелька Solana");
  }
  if (to.equals(me)) throw new Error("Это ваш собственный адрес");
  if (!PublicKey.isOnCurve(to.toBytes())) throw new Error("Это адрес программы или токена, а не кошелька");
  return to;
}

/** Счёт для друга, перевод NFT и закрытие своего пустого счёта: его аренда возвращается дарителю. */
export function giftIxs(mint: PublicKey, from: PublicKey, to: PublicKey, source: PublicKey): TransactionInstruction[] {
  const dest = getAssociatedTokenAddressSync(mint, to, false, TOKEN_2022_PROGRAM_ID);
  return [
    createAssociatedTokenAccountIdempotentInstruction(from, dest, to, mint, TOKEN_2022_PROGRAM_ID),
    createTransferCheckedInstruction(source, mint, dest, from, 1, 0, [], TOKEN_2022_PROGRAM_ID),
    createCloseAccountInstruction(source, from, from, [], TOKEN_2022_PROGRAM_ID),
  ];
}
