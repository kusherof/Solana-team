// Рынок питомцев: объявления, покупка, продажа. Правила обмена — в программе glimmo_market.
import { useCallback, useEffect, useRef, useState } from "react";
import PetSvg from "./PetSvg";
import Modal from "./Modal";
import { Params, Pet, STAGE_NAMES, TxResult, rarityScore, rarityTier, stageOf } from "../game/model";
import type { Outfit } from "../game/extras";
import { Listing, MarketApi, fmtSol, parsePrice } from "../game/market";
import { shortAddr } from "../game/social";

type Props = {
  api: MarketApi;
  chain: boolean;
  pets: Pet[];
  params: Params;
  outfits: Record<string, Outfit>;
  sol: number;
  busy: boolean;
  act: (label: string, f: () => Promise<TxResult>, after?: () => void) => Promise<void>;
  selling: string | null;
  onSelling: (key: string | null) => void;
  onView: (p: Pet) => void;
  onDemo: () => void;
  onSold: (l: Listing) => void;
  onBought: (l: Listing) => void;
};
type Sort = "cheap" | "rare" | "level" | "new";
/** Покупателю кроме цены нужны SOL на место для NFT и комиссию сети. */
const EXTRA_SOL = 0.003;

export default function Market({ api, chain, pets, params, outfits, sol, busy, act, selling, onSelling, onView, onDemo, onSold, onBought }: Props) {
  const [ready, setReady] = useState<boolean | null>(null);
  const [list, setList] = useState<Listing[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [sort, setSort] = useState<Sort>("cheap");
  const [buying, setBuying] = useState<Listing | null>(null);
  const [pricing, setPricing] = useState<Listing | null>(null);
  const seen = useRef<Listing[]>([]);
  const gone = useRef(new Set<string>()); // снято или снимается самим игроком
  const sold = useRef(onSold);
  sold.current = onSold;

  const load = useCallback(async () => {
    try {
      const ok = await api.marketReady();
      setReady(ok);
      if (!ok) return;
      const l = await api.listings();
      // моё объявление пропало, а я его не снимал: питомца купили
      for (const x of seen.current) if (x.mine && !gone.current.has(x.mint) && !l.some((y) => y.mint === x.mint && y.mine)) sold.current(x);
      seen.current = l;
      setList(l);
      setErr(null);
    } catch (e: any) {
      setErr(e?.message ?? String(e));
    }
  }, [api]);
  useEffect(() => {
    load();
    const i = setInterval(() => !document.hidden && load(), chain ? 15000 : 2000);
    return () => clearInterval(i);
  }, [load, chain]);

  const run = async (label: string, f: () => Promise<TxResult>, after?: () => void) => {
    await act(label, f, after);
    await load();
  };

  if (ready === false)
    return (
      <main className="view">
        <div className="panel hero">
          <h2>Рынок скоро появится в devnet</h2>
          <p>Программа рынка ещё не опубликована. В демо он уже работает: соседи продают своих питомцев и покупают ваших.</p>
          <button className="btn btn-play" onClick={onDemo}>
            Открыть демо
          </button>
        </div>
      </main>
    );

  const by: Record<Sort, (a: Listing, b: Listing) => number> = {
    cheap: (a, b) => a.price - b.price,
    rare: (a, b) => rarityScore(b.pet.dna) - rarityScore(a.pet.dna),
    level: (a, b) => b.pet.level - a.pet.level,
    new: (a, b) => b.createdAt - a.createdAt,
  };
  const mine = (list ?? []).filter((l) => l.mine);
  const others = (list ?? []).filter((l) => !l.mine).sort(by[sort]);
  const hatched = pets.filter((p) => p.hatched);
  const card = (l: Listing) => {
    const tier = rarityTier(rarityScore(l.pet.dna));
    return (
      <div key={l.mint} className="panel market-card">
        <button className="market-pet" onClick={() => onView(l.pet)} title="Рассмотреть">
          <PetSvg dna={l.pet.dna} stage={stageOf(l.pet, params)} form={l.pet.form} size={120} />
          <b>{l.pet.name}</b>
          <span className="muted small">
            ур. {l.pet.level} · {STAGE_NAMES[stageOf(l.pet, params)]}
          </span>
          <span className={`badge ${tier.cls}`}>{tier.name}</span>
        </button>
        <b className="market-price">◎ {fmtSol(l.price)}</b>
        {l.mine ? (
          <div className="market-own">
            <button className="btn btn-ghost small" disabled={busy} onClick={() => setPricing(l)}>
              Цена
            </button>
            <button
              className="btn btn-ghost small"
              disabled={busy}
              onClick={() => {
                gone.current.add(l.mint);
                let ok = false;
                run("Снять с продажи", () => api.unlist(l), () => (ok = true)).then(() => !ok && gone.current.delete(l.mint));
              }}
            >
              Снять
            </button>
          </div>
        ) : (
          <button className="btn btn-play small" disabled={busy} onClick={() => setBuying(l)}>
            Купить
          </button>
        )}
      </div>
    );
  };

  return (
    <main className="view">
      <div className="view-head">
        <h1>Рынок</h1>
        <p className="muted">Питомцы других игроков за {chain ? "тестовые " : ""}SOL. Комиссии игры нет.</p>
      </div>
      {err && <p className="err">{err}</p>}
      <div className="filters">
        <button className="market-sell" disabled={busy || !hatched.length} onClick={() => onSelling("")}>
          ＋ Продать питомца
        </button>
        <select value={sort} onChange={(e) => setSort(e.target.value as Sort)} aria-label="Сортировка">
          <option value="cheap">сначала дешёвые</option>
          <option value="rare">сначала редкие</option>
          <option value="level">по уровню</option>
          <option value="new">сначала новые</option>
        </select>
      </div>
      {mine.length > 0 && (
        <>
          <h2 className="market-sub">Мои объявления</h2>
          <div className="coll-grid">{mine.map(card)}</div>
          <h2 className="market-sub">Другие игроки</h2>
        </>
      )}
      {!list && !err && <p className="muted">Загружаю объявления…</p>}
      {list && !others.length && <p className="muted">Пока никто ничего не продаёт. {hatched.length ? "Выставьте питомца первым!" : ""}</p>}
      <div className="coll-grid">{others.map(card)}</div>

      {selling !== null && (
        <Modal onClose={() => onSelling(null)} label="Продать питомца">
          <PriceForm
            title="Продать питомца"
            pets={hatched}
            first={selling}
            params={params}
            outfits={outfits}
            text={`До продажи питомца хранит программа: кормить его и играть с ним нельзя, он будет голодать. Снять с продажи можно в любой момент.`}
            cta="Выставить"
            onClose={() => onSelling(null)}
            onSubmit={(price, pet) => {
              onSelling(null);
              gone.current.delete(pet.mint);
              run("Выставить на рынок", async () => ({ ...(await api.sell(pet, price)), message: `${pet.name} за ${fmtSol(price)} SOL` }));
            }}
          />
        </Modal>
      )}
      {pricing && (
        <Modal onClose={() => setPricing(null)} label="Новая цена">
          <PriceForm
            title={`Новая цена: ${pricing.pet.name}`}
            pets={[pricing.pet]}
            first={pricing.pet.key}
            price={String(pricing.price / 1e9)}
            params={params}
            outfits={outfits}
            text="Тот, кто уже открыл покупку по старой цене, купить по ней не сможет."
            cta="Сохранить"
            onClose={() => setPricing(null)}
            onSubmit={(price) => {
              const l = pricing;
              setPricing(null);
              run("Новая цена", () => api.setPrice(l, price));
            }}
          />
        </Modal>
      )}
      {buying && (
        <Modal onClose={() => setBuying(null)} label="Купить питомца">
          <h2>Купить питомца «{buying.pet.name}»?</h2>
          <div className="gift-hero">
            <PetSvg dna={buying.pet.dna} stage={stageOf(buying.pet, params)} form={buying.pet.form} size={150} />
            <b className="market-price">◎ {fmtSol(buying.price)} SOL</b>
            <p className="muted small">Продавец {shortAddr(buying.seller)}</p>
          </div>
          <p className="muted small">SOL уйдут продавцу, а питомец придёт к вам одной транзакцией: либо происходит и то и другое, либо ничего.</p>
          {sol < buying.price / 1e9 + EXTRA_SOL && <p className="warn small">Не хватает SOL: на балансе {sol.toFixed(3)}.</p>}
          <div className="modal-actions">
            <button className="btn btn-ghost" onClick={() => setBuying(null)}>
              Отмена
            </button>
            <button
              className="btn btn-play"
              disabled={busy || sol < buying.price / 1e9 + EXTRA_SOL}
              onClick={() => {
                const l = buying;
                setBuying(null);
                run("Купить питомца", async () => ({ ...(await api.buy(l)), message: `${l.pet.name} за ${fmtSol(l.price)} SOL` }), () => onBought(l));
              }}
            >
              Купить
            </button>
          </div>
        </Modal>
      )}
    </main>
  );
}

type FormProps = {
  title: string;
  text: string;
  cta: string;
  pets: Pet[];
  first: string;
  price?: string;
  params: Params;
  outfits: Record<string, Outfit>;
  onClose: () => void;
  onSubmit: (price: number, pet: Pet) => void;
};
function PriceForm({ title, text, cta, pets, first, price: start = "", params, outfits, onClose, onSubmit }: FormProps) {
  const [key, setKey] = useState(pets.some((p) => p.key === first) ? first : pets[0]?.key);
  const [value, setValue] = useState(start);
  const pet = pets.find((p) => p.key === key);
  const price = parsePrice(value);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (pet && price) onSubmit(price, pet);
      }}
    >
      <h2>{title}</h2>
      <div className="gift-pets" role="group" aria-label="Питомец">
        {pets.map((p) => (
          <button type="button" key={p.key} className={p.key === key ? "on" : ""} aria-pressed={p.key === key} onClick={() => setKey(p.key)}>
            <PetSvg dna={p.dna} stage={stageOf(p, params)} form={p.form} outfit={outfits[p.key]} size={58} />
            <small>{p.name}</small>
          </button>
        ))}
      </div>
      <h3 className="fr-sub">Цена в SOL</h3>
      <div className="fr-form">
        <input value={value} onChange={(e) => setValue(e.target.value)} inputMode="decimal" placeholder="например, 0,2" aria-label="Цена в SOL" autoFocus autoComplete="off" />
      </div>
      {value.trim() && !price && <p className="err small">Цена: от 0,001 до 1000 SOL</p>}
      <p className="muted small">{text}</p>
      <div className="modal-actions">
        <button type="button" className="btn btn-ghost" onClick={onClose}>
          Отмена
        </button>
        <button type="submit" className="btn btn-play" disabled={!pet || !price}>
          {cta}
        </button>
      </div>
    </form>
  );
}
