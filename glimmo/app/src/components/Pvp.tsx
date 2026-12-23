// PvP на ставку: план из 8 ходов, вызовы, раскрытие и повтор боя в 3D.
import { useCallback, useEffect, useState } from "react";
import PetSvg from "./PetSvg";
import { Params, Pet, TxResult, now, stageOf } from "../game/model";
import { Outfit } from "../game/extras";
import { sfx } from "../game/sound";
import { ELEMENTS, MOVE_ICONS, MOVE_NAMES, PVP_ROUNDS, elementOf, makeFighter } from "../game/battle";
import { DuelInfo, FighterRecord, OPEN_DUEL_SECONDS, PvpApi, duelExpired, planEnergy, randomPlan } from "../game/pvp";

type Props = {
  api: PvpApi;
  me: Pet;
  pets: Pet[];
  params: Params;
  outfits: Record<string, Outfit>;
  food: number;
  act: (label: string, f: () => Promise<TxResult>) => Promise<void>;
  onWatch: (d: DuelInfo) => void;
};

const STAKES = [0, 2, 5, 10];
const left = (deadline: number) => {
  const s = Math.max(0, deadline - now());
  return s >= 3600 ? `${Math.floor(s / 3600)} ч ${Math.floor((s % 3600) / 60)} мин` : s >= 60 ? `${Math.floor(s / 60)} мин` : `${s} с`;
};
const stageByLevel = (lvl: number, p: Params) => (lvl >= p.adultLevel ? 3 : lvl >= p.teenLevel ? 2 : 1);

export default function Pvp({ api, me, pets, params, outfits, food, act, onWatch }: Props) {
  const [plan, setPlan] = useState<number[]>([]);
  const [stake, setStake] = useState(2);
  const [duels, setDuels] = useState<DuelInfo[] | null>(null);
  const [rec, setRec] = useState<FighterRecord | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [, tick] = useState(0);

  const load = useCallback(async () => {
    try {
      const [d, r] = await Promise.all([api.duels(), api.record(me.key)]);
      setDuels(d);
      setRec(r);
      setErr(null);
    } catch (e: any) {
      setErr(e?.message ?? String(e));
    }
  }, [api, me.key]);

  useEffect(() => {
    load();
    const id = setInterval(() => !document.hidden && load(), 10000);
    const clock = setInterval(() => tick((n) => n + 1), 4000);
    return () => (clearInterval(id), clearInterval(clock));
  }, [load]);

  const run = async (label: string, f: () => Promise<TxResult>) => {
    await act(label, f);
    await load();
  };

  const full = plan.length === PVP_ROUNDS;
  const { energy, fizzle } = planEnergy(plan);
  const add = (m: number) => {
    if (full) return;
    sfx.click();
    setPlan((p) => [...p, m]);
  };
  const mine = (duels ?? []).filter((d) => d.mySide !== null);
  const open = (duels ?? []).filter((d) => d.state === 0 && d.mySide === null && !duelExpired(d, now()));
  const myF = makeFighter(me);
  const myKeys = new Set(pets.map((p) => p.key));

  return (
    <>
      <section className="panel pvp-plan">
        <div className="row-between">
          <h2>План боя на {PVP_ROUNDS} раундов</h2>
          <span className="arena-rating">
            <b>{rec?.rating ?? "…"}</b> PvP-рейтинг {me.name} · {rec?.wins ?? 0}–{rec?.losses ?? 0}
          </span>
        </div>
        <p className="muted small">
          Ходы загадываются заранее и уходят в сеть только хешем, поэтому соперник их не видит. Когда оба раскроют планы, программа сама проведёт бой, отдаст банк
          победителю и пересчитает рейтинг. Вызов ждёт соперника сутки, потом его можно только отменить. Кто не раскрыл ходы вовремя, проигрывает ставку.
        </p>
        <div className="plan-slots">
          {Array.from({ length: PVP_ROUNDS }, (_, i) => (
            <button
              key={i}
              className={`slot ${plan[i] !== undefined ? `m${plan[i]}` : ""} ${fizzle[i] ? "fizzle" : ""} ${i === plan.length ? "next" : ""}`}
              onClick={() => i < plan.length && (sfx.click(), setPlan((p) => p.slice(0, i)))}
              title={plan[i] !== undefined ? "Убрать этот и следующие ходы" : ""}
            >
              <small>{i + 1}</small>
              <span>{plan[i] !== undefined ? MOVE_ICONS[plan[i]] : "·"}</span>
              <em>{"⚡".repeat(energy[i])}</em>
            </button>
          ))}
        </div>
        {fizzle.some(Boolean) && <p className="warn small">Отмеченная стихия не наберёт энергии и станет обычным ударом.</p>}
        <div className="plan-actions">
          {[0, 1, 2].map((m) => (
            <button key={m} className={`move-btn m${m}`} disabled={full} onClick={() => add(m)}>
              <span className="mi">{MOVE_ICONS[m]}</span>
              <b>{MOVE_NAMES[m]}</b>
            </button>
          ))}
        </div>
        <div className="row-between">
          <div className="plan-tools">
            <button className="btn btn-ghost small" onClick={() => (sfx.click(), setPlan(randomPlan()))}>
              🎲 Случайный план
            </button>
            <button className="btn btn-ghost small" disabled={!plan.length} onClick={() => setPlan([])}>
              Очистить
            </button>
          </div>
          <div className="stakes">
            <span className="muted small">Ставка</span>
            {STAKES.map((s) => (
              <button key={s} className={`chip-stake ${s === stake ? "on" : ""}`} onClick={() => setStake(s)} disabled={s > food}>
                {s} 🍖
              </button>
            ))}
          </div>
        </div>
        <button
          className="btn btn-play arena-go"
          disabled={!full || stake > food}
          onClick={() => run("Вызов на дуэль", () => api.createDuel(me, stake, plan)).then(() => setPlan([]))}
        >
          ⚔️ Бросить вызов: {me.name}
        </button>
        {!full && <p className="muted small center">Заполните все {PVP_ROUNDS} ходов, чтобы бросить или принять вызов.</p>}
      </section>

      {err && <div className="panel warn">Не удалось загрузить дуэли: {err}</div>}

      <section className="panel">
        <h2>Открытые вызовы</h2>
        {duels === null ? (
          <p className="muted">Загружаем…</p>
        ) : open.length === 0 ? (
          <p className="muted">Пока никто не бросил вызов. Будьте первым!</p>
        ) : (
          <div className="duel-list">
            {open.map((d) => {
              const el = elementOf(d.a.dna);
              return (
                <div key={d.key} className="duel-card">
                  <PetSvg dna={d.a.dna} stage={stageByLevel(d.a.level, params)} form={d.a.form} size={64} />
                  <div className="duel-info">
                    <b>{d.a.name}</b>
                    <span className="muted small">
                      ур. {d.a.level} · {ELEMENTS[el].icon} {ELEMENTS[el].name} · ставка {d.stake} 🍖
                    </span>
                  </div>
                  <button
                    className="btn btn-play small"
                    disabled={!full || d.stake > food || myKeys.has(d.a.pet)}
                    onClick={() => run("Принять вызов", () => api.joinDuel(d, me, plan)).then(() => setPlan([]))}
                  >
                    Принять
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </section>

      <section className="panel">
        <h2>Мои дуэли</h2>
        {mine.length === 0 ? (
          <p className="muted">Здесь появятся ваши вызовы и бои.</p>
        ) : (
          <div className="duel-list">
            {mine.map((d) => {
              const my = d.mySide!;
              const foe = my === 0 ? d.b : d.a;
              const mePet = my === 0 ? d.a : d.b!;
              const myWin = d.winner === my;
              const lost = d.winner !== 255 && d.winner !== 2 && !myWin;
              let status: string;
              let action: JSX.Element | null = null;
              if (d.state === 0) {
                const dead = duelExpired(d, now());
                status = dead ? "Вызов истёк, заберите ставку" : `Ждём соперника · ещё ${left(d.createdAt + OPEN_DUEL_SECONDS)}`;
                action = (
                  <button className="btn btn-ghost small" onClick={() => run("Отмена вызова", () => api.cancelDuel(d))}>
                    {dead ? "Вернуть ставку" : "Отменить"}
                  </button>
                );
              } else if (d.state === 1) {
                const late = now() > d.deadline;
                if (!d.revealed[my]) {
                  status = late ? "Вы не успели раскрыть ходы" : `Соперник принял вызов! Осталось ${left(d.deadline)}`;
                  action = late ? null : (
                    <button className="btn btn-play small" disabled={!d.hasPlan && !api.canRecover} onClick={() => run("Раскрыть ходы", () => api.revealDuel(d))}>
                      {d.hasPlan ? "Раскрыть ходы" : "Восстановить и раскрыть"}
                    </button>
                  );
                  if (!d.hasPlan) status += api.canRecover ? " · план не в этом браузере, поможет подпись кошелька" : " · план сохранён в другом браузере";
                } else {
                  status = late ? "Соперник не раскрыл ходы вовремя" : `Ждём, пока соперник раскроет ходы · ${left(d.deadline)}`;
                }
                if (late && (d.revealed[my] || !d.revealed[1 - my]))
                  action = (
                    <button className="btn btn-play small" onClick={() => run("Итог по таймауту", () => api.claimDuel(d))}>
                      {d.revealed[my] ? "Забрать победу" : "Вернуть ставку"}
                    </button>
                  );
              } else {
                const rd = d.ratingDelta[my];
                status = `${myWin ? "Победа" : lost ? "Поражение" : d.winner === 2 ? "Ничья" : "Без боя, ставки вернулись"}${d.winner !== 255 ? ` · ${rd >= 0 ? "+" : ""}${rd} рейтинга` : ""}`;
                const canWatch = d.moves[0] && d.moves[1];
                action = canWatch ? (
                  <button className="btn btn-ghost small" onClick={() => onWatch(d)}>
                    ▶ Смотреть бой
                  </button>
                ) : (
                  <span className="muted small">техническая {myWin ? "победа" : "развязка"}</span>
                );
              }
              return (
                <div key={d.key} className={`duel-card ${d.state === 2 ? (myWin ? "won" : lost ? "lost" : "") : d.state === 1 && !d.revealed[my] ? "hot" : ""}`}>
                  <div className="duel-vs">
                    <PetSvg dna={mePet.dna} stage={stageByLevel(mePet.level, params)} form={mePet.form} outfit={outfits[mePet.pet]} size={48} />
                    <small>vs</small>
                    {foe ? <PetSvg dna={foe.dna} stage={stageByLevel(foe.level, params)} form={foe.form} size={48} /> : <div className="no-pet small">?</div>}
                  </div>
                  <div className="duel-info">
                    <b>
                      {mePet.name} — {foe?.name ?? "…"}
                    </b>
                    <span className="muted small">
                      {status} · ставка {d.stake} 🍖
                    </span>
                  </div>
                  {action}
                </div>
              );
            })}
          </div>
        )}
      </section>
      <p className="muted small center">
        Боец: {me.name}, {ELEMENTS[myF.element].icon} ❤️ {myF.maxHp} ⚔️ {myF.atk} 🛡️ {myF.def}. Сила берётся в момент, когда соперник принимает вызов ({stageOf(me, params) >= 2 ? "подросток и взрослый сильнее" : "подрастите питомца, чтобы стать сильнее"}).
      </p>
    </>
  );
}
