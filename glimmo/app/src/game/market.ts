// Рынок питомцев: общий вид объявлений для демо и для программы glimmo_market.
import type { Pet, TxResult } from "./model";

export type Listing = {
  mint: string;
  seller: string;
  /** лампорты */
  price: number;
  createdAt: number;
  mine: boolean;
  pet: Pet;
};

export interface MarketApi {
  /** Опубликована ли программа рынка в сети. */
  marketReady(): Promise<boolean>;
  listings(): Promise<Listing[]>;
  sell(pet: Pet, price: number): Promise<TxResult>;
  buy(l: Listing): Promise<TxResult>;
  setPrice(l: Listing, price: number): Promise<TxResult>;
  unlist(l: Listing): Promise<TxResult>;
}

/** Границы цены, как в программе. */
export const MIN_PRICE = 1_000_000;
export const MAX_PRICE = 1_000 * 1e9;
/** Цена из текста «0,25» в лампортах или null, если это не цена. */
export function parsePrice(text: string): number | null {
  const t = text.trim().replace(",", ".");
  if (!/^\d{1,4}(\.\d{1,9})?$/.test(t)) return null;
  const v = Math.round(Number(t) * 1e9);
  return v >= MIN_PRICE && v <= MAX_PRICE ? v : null;
}
export const fmtSol = (lamports: number) => (lamports / 1e9).toLocaleString("ru-RU", { maximumFractionDigits: 4 });
