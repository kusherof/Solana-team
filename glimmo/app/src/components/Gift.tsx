// Окно «Подарить питомца»: выбрать друга или вписать адрес, затем подтвердить. Подарок нельзя вернуть.
import { useState } from "react";
import PetSvg from "./PetSvg";
import { Params, Pet, stageOf } from "../game/model";
import { Friend, shortAddr } from "../game/social";
import type { Outfit } from "../game/extras";

type Props = {
  pets: Pet[];
  first: string | null;
  friends: Friend[];
  /** друг, из чата с которым открыли окно */
  to?: string;
  chain: boolean;
  params: Params;
  outfits: Record<string, Outfit>;
  onClose: () => void;
  onFriends: () => void;
  onGift: (pet: Pet, to: string, name: string, friend: boolean) => void;
};

export default function Gift({ pets, first, friends, to, chain, params, outfits, onClose, onFriends, onGift }: Props) {
  const [key, setKey] = useState(pets.some((p) => p.key === first) ? first : pets[0]?.key ?? null);
  const [addr, setAddr] = useState(to ?? "");
  const [sure, setSure] = useState(false);
  const pet = pets.find((p) => p.key === key);
  const mates = friends.filter((f) => f.status === "friend");
  const clean = addr.trim();
  const mate = mates.find((f) => f.addr === clean);
  const name = mate?.name ?? (clean ? shortAddr(clean) : "");
  const art = (p: Pet, size: number) => <PetSvg dna={p.dna} stage={stageOf(p, params)} form={p.form} mood={p.mood} satiety={p.satiety} outfit={outfits[p.key]} size={size} />;

  if (!pet)
    return (
      <>
        <h2>🎁 Подарить питомца</h2>
        <p className="muted">Подарить можно питомца, который уже вылупился.</p>
        <div className="modal-actions">
          <button className="btn" onClick={onClose}>
            Понятно
          </button>
        </div>
      </>
    );

  if (sure)
    return (
      <>
        <h2>Подарить питомца «{pet.name}»?</h2>
        <div className="gift-hero">
          {art(pet, 150)}
          <p>
            Новый хозяин: <b>{name}</b>
          </p>
          {chain && <code>{clean}</code>}
        </div>
        <p className="warn small">
          Вернуть подарок нельзя: {pet.name} уйдёт навсегда вместе с уровнем и опытом.{pets.length === 1 ? " Это ваш единственный питомец." : ""}
          {chain && !mate ? " Этого адреса нет среди ваших друзей, сверьте его ещё раз." : ""}
        </p>
        <div className="modal-actions">
          <button className="btn btn-ghost" onClick={() => setSure(false)} autoFocus>
            Назад
          </button>
          <button className="btn btn-play" onClick={() => onGift(pet, clean, name, !!mate)}>
            🎁 Подарить
          </button>
        </div>
      </>
    );

  return (
    <>
      <h2>🎁 Подарить питомца</h2>
      {pets.length > 1 && (
        <div className="gift-pets" role="group" aria-label="Кого подарить">
          {pets.map((p) => (
            <button key={p.key} className={p.key === key ? "on" : ""} aria-pressed={p.key === key} onClick={() => setKey(p.key)}>
              {art(p, 58)}
              <small>{p.name}</small>
            </button>
          ))}
        </div>
      )}
      <h3 className="fr-sub">Новый хозяин</h3>
      {mates.length > 0 ? (
        <ul className="fr-list gift-mates">
          {mates.map((f) => (
            <li key={f.addr}>
              <button className={`fr-row fr-btn ${f.addr === clean ? "on" : ""}`} aria-pressed={f.addr === clean} onClick={() => setAddr(f.addr)}>
                <span className="fr-noava">👤</span>
                <div className="fr-info">
                  <b>{f.name}</b>
                  {chain && <small className="muted">{shortAddr(f.addr)}</small>}
                </div>
                {f.addr === clean && <span className="fr-go">✓</span>}
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted small">
          Друзей в игре пока нет.{" "}
          <button className="link" onClick={onFriends}>
            Добавить друга
          </button>
        </p>
      )}
      {chain && (
        <div className="fr-form">
          <input value={addr} onChange={(e) => setAddr(e.target.value)} placeholder="или адрес кошелька друга" aria-label="Адрес кошелька друга" spellCheck={false} autoComplete="off" />
        </div>
      )}
      <p className="muted small">
        {chain ? "NFT питомца перейдёт в кошелёк друга одной подписью в Phantom. " : ""}Уровень, опыт и привязанность сохранятся, наряд останется у вас.
        {chain ? " Своя кормушка откроется другу после первого купленного яйца." : ""}
      </p>
      <div className="modal-actions">
        <button className="btn btn-ghost" onClick={onClose}>
          Отмена
        </button>
        <button className="btn" disabled={!clean} onClick={() => setSure(true)}>
          Дальше
        </button>
      </div>
    </>
  );
}
