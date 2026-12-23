// Экран арены: выбор бойца и соперника, 3D-бой по раундам и итог.
import { useEffect, useMemo, useRef, useState } from "react";
import PetSvg from "./PetSvg";
import GpuHint from "./GpuHint";
import { Params, Pet, stageOf } from "../game/model";
import { Outfit } from "../game/extras";
import { sfx } from "../game/sound";
import { SettingsButton } from "./Settings";
import { ELEMENTS, Fighter, MAX_ENERGY, MAX_ROUNDS, PVP_ROUNDS, MOVE_ICONS, MOVE_NAMES, Move, RoundResult, SPECIAL_COST, botMove, elementMult, elo, isOver, makeFighter, resolveRound, winner } from "../game/battle";
import { Arena3D, webglOk } from "../game/arena3d";
import { DuelInfo, PvpApi, replayDuel } from "../game/pvp";
import Pvp from "./Pvp";
import TeamBattle, { Ally, TeamOutcome } from "./TeamBattle";

export const BOTS = [
  { name: "Новичок", icon: "🌱", rating: 900, dLevel: -1, reward: 12, text: "Ходит наугад" },
  { name: "Боец", icon: "⚡", rating: 1050, dLevel: 0, reward: 18, text: "Следит за энергией" },
  { name: "Чемпион", icon: "👑", rating: 1200, dLevel: 2, reward: 26, text: "Читает ваши ходы" },
];

export type DuelOutcome = { petKey: string; result: 0 | 1 | 2; bot: number; rating: number; reward: number; foe: string };

type Props = {
  pets: Pet[];
  params: Params;
  outfits: Record<string, Outfit>;
  board: Pet[];
  rating: number;
  wins: number;
  losses: number;
  onFinish: (o: DuelOutcome) => void;
  onBusy: (b: boolean) => void;
  pvp: PvpApi | null;
  food: number;
  act: (label: string, f: () => Promise<import("../game/model").TxResult>) => Promise<void>;
  allies: Ally[];
  onTeamFinish: (o: TeamOutcome) => void;
  /** питомец друга, которого позвали в команду из чата */
  teamMate?: string | null;
};

type CastPet = { dna: number[]; stage: number; form: number; outfit?: Outfit };
type Replay = { rounds: RoundResult[]; winner: 0 | 1 | 2; delta: number; stake: number; duel: DuelInfo };

/** Повернуть раунд «зеркально», чтобы зритель всегда был слева. */
function swapRound(r: RoundResult): RoundResult {
  const sw = <T,>(x: [T, T]) => [x[1], x[0]] as [T, T];
  return { ...r, moves: sw(r.moves), hits: sw(r.hits), fizzled: sw(r.fizzled), hp: sw(r.hp), energy: sw(r.energy) };
}

type Float = { id: number; text: string; cls: string; x: number; y: number };
const BOT_NAMES = ["Искорка", "Мрак", "Пушок", "Комета", "Флюкс", "Ряска", "Тыква", "Нова", "Зефир", "Буря"];

function opponentFor(me: Pet, bot: number, pool: Pet[], params: Params, salt: number): Pet {
  const src = pool.length ? pool[(salt * 7 + bot * 3) % pool.length] : null;
  let dna = src ? [...src.dna] : Array.from({ length: 32 }, (_, i) => (salt * 37 + i * 61 + bot * 11) % 256);
  // свой «почерк» у каждого соперника: стихия и сила зависят от соли
  dna = dna.map((g, i) => (i === 10 ? (g + salt + bot) % 256 : g));
  const level = Math.max(1, Math.min(30, me.level + BOTS[bot].dLevel));
  return {
    ...(src ?? me),
    key: `bot-${bot}-${salt}`,
    name: src?.name ?? BOT_NAMES[(salt + bot) % BOT_NAMES.length],
    dna,
    level,
    hatched: true,
    mood: 60 + bot * 15,
    bond: 20 + bot * 25,
    form: bot === 2 ? 1 : 2,
    satiety: 80,
  };
}

export default function Arena({ pets, params, outfits, board, rating, wins, losses, onFinish, onBusy, pvp, food, act, allies, onTeamFinish, teamMate }: Props) {
  const fighters = pets.filter((p) => p.hatched);
  const [mine, setMine] = useState<string | null>(fighters[0]?.key ?? null);
  const [bot, setBot] = useState(1);
  const [salt, setSalt] = useState(() => Math.floor(Math.random() * 1000));
  const [phase, setPhase] = useState<"pick" | "fight" | "done">("pick");
  const me = fighters.find((p) => p.key === mine) ?? fighters[0];
  const pool = useMemo(() => {
    const myKeys = new Set(pets.map((p) => p.key));
    return board.filter((p) => !myKeys.has(p.key) && p.hatched);
  }, [board, pets]);
  const foes = useMemo(() => (me ? BOTS.map((_, i) => opponentFor(me, i, pool, params, salt)) : []), [me, pool, params, salt]);

  // бой
  const host = useRef<HTMLDivElement>(null);
  const arena = useRef<Arena3D | null>(null);
  const fs = useRef<[Fighter, Fighter] | null>(null);
  const hist = useRef<RoundResult[]>([]);
  const [hud, setHud] = useState<{ hp: [number, number]; energy: [number, number] } | null>(null);
  const [round, setRound] = useState(0);
  const [busy, setBusy] = useState(false);
  /** Номер текущего боя: если игрок вышел, ответы старого боя не трогают экран. */
  const live = useRef(0);
  const [line, setLine] = useState("");
  const [shown, setShown] = useState<[Move, Move] | null>(null);
  const [floats, setFloats] = useState<Float[]>([]);
  const [end, setEnd] = useState<{ w: 0 | 1 | 2; delta: number; reward: number } | null>(null);
  const [gl] = useState(webglOk);
  const [battle, setBattle] = useState(0);
  const [cast, setCast] = useState<[CastPet, CastPet] | null>(null);
  const [replay, setReplay] = useState<Replay | null>(null);
  const [tab, setTab] = useState<"bot" | "team" | "pvp">(() => {
    try {
      return (localStorage.getItem("glimmo-arena-tab") as "bot" | "team" | "pvp") || "bot";
    } catch {
      return "bot";
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem("glimmo-arena-tab", tab);
    } catch {
      /* пусто */
    }
  }, [tab]);

  const float = (text: string, cls: string, x: number, y: number) => {
    const id = Date.now() + Math.random();
    setFloats((f) => [...f, { id, text, cls, x, y }]);
    setTimeout(() => setFloats((f) => f.filter((z) => z.id !== id)), 1300);
  };

  const foe = foes[bot];
  const start = () => {
    if (!me || !foe) return;
    sfx.click();
    const a = makeFighter(me);
    const b = makeFighter(foe);
    fs.current = [a, b];
    hist.current = [];
    setCast([
      { dna: me.dna, stage: stageOf(me, params), form: me.form, outfit: outfits[me.key] },
      { dna: foe.dna, stage: stageOf(foe, params), form: foe.form },
    ]);
    setReplay(null);
    setHud({ hp: [a.hp, b.hp], energy: [a.energy, b.energy] });
    setRound(0);
    setLine("Выберите приём. Соперник выбирает одновременно с вами.");
    setShown(null);
    setEnd(null);
    setPhase("fight");
    setBattle((n) => n + 1);
    live.current++;
    setBusy(false);
    onBusy(true);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  useEffect(() => {
    if (phase === "pick" || !battle || !host.current || !cast || !gl) return;
    const f = fs.current!;
    const a = new Arena3D(host.current, { ...cast[0], element: f[0].element }, { ...cast[1], element: f[1].element }, float);
    arena.current = a;
    a.onImpact = () => sfx.hit();
    return () => {
      a.dispose();
      arena.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [battle, phase === "pick", gl]);

  useEffect(() => () => onBusy(false), [onBusy]);

  // Повтор PvP-боя: раунды идут сами
  useEffect(() => {
    if (!replay || phase !== "fight" || !battle) return;
    let stop = false;
    (async () => {
      await new Promise((ok) => setTimeout(ok, 900));
      const f = fs.current!;
      for (const r of replay.rounds) {
        if (stop) return;
        const energyBefore = hud0.current;
        setShown([r.moves[0], r.moves[1]]);
        setLine(r.text);
        r.moves.forEach((x) => (x === 0 ? sfx.whoosh() : x === 1 ? sfx.shield() : sfx.magic()));
        if (!arena.current && (r.hits[0].length || r.hits[1].length)) setTimeout(() => sfx.hit(), 420);
        if (arena.current) await arena.current.play(r, [f[0].element, f[1].element], energyBefore);
        else await new Promise((ok) => setTimeout(ok, 700));
        if (stop) return;
        hud0.current = r.energy;
        setHud({ hp: r.hp, energy: r.energy });
        setRound(r.round);
        await new Promise((ok) => setTimeout(ok, 500));
      }
      if (stop) return;
      const last = replay.rounds[replay.rounds.length - 1];
      arena.current?.finish(replay.winner, last ? last.hp : [1, 1]);
      setTimeout(() => (replay.winner === 0 ? sfx.win() : sfx.lose()), 300);
      setTimeout(() => !stop && (setEnd({ w: replay.winner, delta: replay.delta, reward: 0 }), setPhase("done")), 1300);
    })();
    return () => {
      stop = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [replay, battle]);
  const hud0 = useRef<[number, number]>([1, 1]);

  const watch = async (d: DuelInfo) => {
    const r = await replayDuel(d);
    if (!r || !d.b) return;
    sfx.click();
    const flip = d.mySide === 1;
    let fighters = r.fighters;
    let rounds = r.rounds;
    let w = r.winner;
    let sides = [d.a, d.b];
    if (flip) {
      fighters = [fighters[1], fighters[0]];
      rounds = rounds.map(swapRound);
      w = (w === 2 ? 2 : 1 - w) as 0 | 1 | 2;
      sides = [d.b, d.a];
    }
    fs.current = [{ ...fighters[0] }, { ...fighters[1] }];
    const myPets = new Set(pets.map((p) => p.key));
    const stage = (lvl: number) => (lvl >= params.adultLevel ? 3 : lvl >= params.teenLevel ? 2 : 1);
    setCast(sides.map((x) => ({ dna: x.dna, stage: stage(x.level), form: x.form, outfit: myPets.has(x.pet) ? outfits[x.pet] : undefined })) as [CastPet, CastPet]);
    hud0.current = [1, 1];
    setHud({ hp: [fighters[0].maxHp, fighters[1].maxHp], energy: [1, 1] });
    setRound(0);
    setLine(`PvP: ${sides[0].name} против ${sides[1].name}`);
    setShown(null);
    setEnd(null);
    setReplay({ rounds, winner: w, delta: d.ratingDelta[flip ? 1 : 0], stake: d.stake, duel: d });
    setPhase("fight");
    setBattle((n) => n + 1);
    live.current++;
    setBusy(false);
    onBusy(true);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const move = async (m: Move) => {
    const f = fs.current;
    if (!f || busy || end) return;
    setBusy(true);
    const id = live.current;
    const b = botMove(f[1], f[0], hist.current, bot);
    const energyBefore: [number, number] = [f[0].energy, f[1].energy];
    const r = resolveRound(f, [m, b], Math.floor(Math.random() * 256), round + 1);
    hist.current.push(r);
    setShown([m, r.moves[1]]);
    setLine(r.text);
    r.moves.forEach((x) => (x === 0 ? sfx.whoosh() : x === 1 ? sfx.shield() : sfx.magic()));
    if (!arena.current && (r.hits[0].length || r.hits[1].length)) setTimeout(() => sfx.hit(), 420);
    if (arena.current) await arena.current.play(r, [f[0].element, f[1].element], energyBefore);
    else {
      // без WebGL: только цифры урона над плоскими питомцами
      const w = host.current?.clientWidth ?? 300;
      r.hits.forEach((hs, i) => hs.forEach((h) => float(`−${h.dmg}`, "fx-dmg", w * (i ? 0.72 : 0.28), 70)));
      await new Promise((ok) => setTimeout(ok, 700));
    }
    if (live.current !== id) return;
    setHud({ hp: r.hp, energy: r.energy });
    setRound(r.round);
    if (isOver(f, r.round)) {
      const w = winner(f);
      const score = w === 0 ? 1 : w === 2 ? 0.5 : 0;
      const nr = elo(rating, BOTS[bot].rating, score);
      const reward = w === 0 ? BOTS[bot].reward : w === 2 ? 6 : 3;
      arena.current?.finish(w, r.hp);
      setTimeout(() => (w === 0 ? sfx.win() : sfx.lose()), 300);
      setTimeout(() => {
        if (live.current === id) {
          setEnd({ w, delta: nr - rating, reward });
          setPhase("done");
          setBusy(false);
        }
        onFinish({ petKey: me!.key, result: w, bot, rating: nr, reward, foe: foe!.name });
      }, 1300);
      return; // до итога кнопки закрыты, иначе можно сделать лишний ход и получить награду дважды
    }
    setBusy(false);
  };

  const leave = () => {
    live.current++;
    setPhase("pick");
    setEnd(null);
    setReplay(null);
    setSalt((s) => s + 1);
    onBusy(false);
  };

  if (!fighters.length || !me) {
    return (
      <main className="view">
        <div className="view-head">
          <h1>Арена</h1>
          <p className="muted">Сражаются вылупившиеся питомцы. Сначала выведите питомца из яйца.</p>
        </div>
      </main>
    );
  }

  if (phase === "pick") {
    const mf = makeFighter(me);
    const head = (
      <>
        <div className="view-head">
          <h1>Арена</h1>
          <p className="muted">Пошаговые 3D-бои: приём выбирается одновременно, как в «камень-ножницы-бумага».</p>
        </div>
        <div className="arena-tabs" role="tablist">
          <button role="tab" aria-selected={tab === "bot"} className={tab === "bot" ? "on" : ""} onClick={() => (sfx.click(), setTab("bot"))}>
            🤖 Дуэль
          </button>
          <button role="tab" aria-selected={tab === "team"} className={tab === "team" ? "on" : ""} onClick={() => (sfx.click(), setTab("team"))}>
            👥 2 на 2
          </button>
          <button role="tab" aria-selected={tab === "pvp"} className={tab === "pvp" ? "on" : ""} onClick={() => (sfx.click(), setTab("pvp"))}>
            ⚔️ PvP на ставку
          </button>
        </div>
      </>
    );
    if (tab === "team") return <TeamBattle pets={pets} allies={allies} mate={teamMate} params={params} outfits={outfits} rating={rating} head={head} onBusy={onBusy} onFinish={onTeamFinish} />;
    return (
      <main className="view arena-view">
        {head}
        <section className="panel">
          <h2>Ваш боец</h2>
          <div className="pick-row">
            {fighters.map((p) => {
              const f = makeFighter(p);
              const st = stageOf(p, params);
              return (
                <button key={p.key} className={`pick-card ${p.key === me.key ? "on" : ""}`} onClick={() => (sfx.click(), setMine(p.key))}>
                  <PetSvg dna={p.dna} stage={st} form={p.form} mood={p.mood} satiety={p.satiety} outfit={outfits[p.key]} size={86} />
                  <b>{p.name}</b>
                  <span className="muted">
                    ур. {p.level} · {ELEMENTS[f.element].icon} {ELEMENTS[f.element].name}
                  </span>
                  <span className="pick-stats">
                    ❤️ {f.maxHp} · ⚔️ {f.atk} · 🛡️ {f.def}
                  </span>
                </button>
              );
            })}
          </div>
        </section>
        {tab === "pvp" && pvp && <Pvp api={pvp} me={me} pets={fighters} params={params} outfits={outfits} food={food} act={act} onWatch={watch} />}
        {tab === "bot" && (
        <section className="panel">
          <div className="arena-rating">
            <b>{rating}</b> очков тренировок · {wins} побед · {losses} поражений
          </div>
          <div className="row-between">
            <h2>Соперник</h2>
            <button className="btn btn-ghost small" onClick={() => (sfx.click(), setSalt((s) => s + 1))}>
              🎲 Другие соперники
            </button>
          </div>
          <div className="pick-row">
            {foes.map((p, i) => {
              const f = makeFighter(p);
              const adv = elementMult(mf.element, f.element);
              return (
                <button key={p.key} className={`pick-card foe ${i === bot ? "on" : ""}`} onClick={() => (sfx.click(), setBot(i))}>
                  <span className="bot-tag">
                    {BOTS[i].icon} {BOTS[i].name}
                  </span>
                  <PetSvg dna={p.dna} stage={stageOf(p, params)} form={p.form} mood={p.mood} satiety={80} size={86} />
                  <b>{p.name}</b>
                  <span className="muted">
                    ур. {p.level} · {ELEMENTS[f.element].icon} {ELEMENTS[f.element].name}
                  </span>
                  <span className={`adv ${adv > 100 ? "good" : adv < 100 ? "bad" : ""}`}>
                    {adv > 100 ? "ваша стихия сильнее" : adv < 100 ? "его стихия сильнее" : "стихии равны"}
                  </span>
                  <span className="muted small">
                    {BOTS[i].text} · +{BOTS[i].reward} 💎
                  </span>
                </button>
              );
            })}
          </div>
          <GpuHint />
          <button className="btn btn-play arena-go" onClick={start}>
            ⚔️ В бой!
          </button>
        </section>
        )}
        <section className="panel rules">
          <h2>Как побеждать</h2>
          <div className="rps">
            <span>🛡️ Защита отражает 👊 Удар</span>
            <span>✨ Стихия пробивает 🛡️ Защиту</span>
            <span>👊 Удар сбивает ✨ Стихию</span>
          </div>
          <p className="muted">
            Стихия стоит {SPECIAL_COST} энергии, энергия копится по 1 за раунд (до {MAX_ENERGY}). 🔥 Огонь сильнее 🌿 Листа, 🌿 Лист сильнее 💧 Воды, 💧 Вода
            сильнее 🔥 Огня. Сила бойца растёт с уровнем, дружбой и настроением, «сияющий» облик даёт прибавку к атаке. Через {MAX_ROUNDS} раундов побеждает тот, у
            кого больше здоровья.
          </p>
        </section>
      </main>
    );
  }

  const f = fs.current!;
  const card = (i: 0 | 1) => {
    const x = f[i];
    const hp = hud?.hp[i] ?? x.hp;
    const en = hud?.energy[i] ?? x.energy;
    return (
      <div className={`fcard f${i}`}>
        <div className="fcard-top">
          <b>{x.name}</b>
          <span>
            {ELEMENTS[x.element].icon} ур. {x.level}
          </span>
        </div>
        <div className="hpbar">
          <i style={{ width: `${(hp / x.maxHp) * 100}%` }} className={hp / x.maxHp < 0.3 ? "low" : ""} />
          <span>
            {hp} / {x.maxHp}
          </span>
        </div>
        <div className="pips" title="Энергия">
          {Array.from({ length: MAX_ENERGY }, (_, k) => (
            <i key={k} className={k < en ? "on" : ""} />
          ))}
        </div>
      </div>
    );
  };
  const myEnergy = hud?.energy[0] ?? f[0].energy;

  return (
    <main className="view arena-view fight">
      <div className="arena-stage">
        <div className="arena-canvas" ref={host}>
          {!gl && (
            <div className="arena-flat">
              {cast?.map((c, i) => <PetSvg key={i} dna={c.dna} stage={c.stage} form={c.form} outfit={c.outfit} size={150} />)}
            </div>
          )}
        </div>
        <div className="arena-hud">
          {card(0)}
          <div className="round-chip">
            Раунд {Math.min(round + 1, replay ? PVP_ROUNDS : MAX_ROUNDS)}/{replay ? PVP_ROUNDS : MAX_ROUNDS}
          </div>
          {card(1)}
        </div>
        {shown && (
          <div className="shown" key={round}>
            <span>{MOVE_ICONS[shown[0]]}</span>
            <small>против</small>
            <span>{MOVE_ICONS[shown[1]]}</span>
          </div>
        )}
        <div className="arena-line">{line}</div>
        <SettingsButton className="arena-gear" />
        {floats.map((x) => (
          <div key={x.id} className={`fx ${x.cls}`} style={{ left: x.x, top: x.y }}>
            {x.text}
          </div>
        ))}
        {end && (
          <div className="arena-end">
            <div className={`end-card ${end.w === 0 ? "win" : end.w === 1 ? "lose" : "draw"}`}>
              {replay && <span className="bot-tag">PvP-дуэль</span>}
              <h2>{end.w === 0 ? "Победа!" : end.w === 1 ? "Поражение" : "Ничья"}</h2>
              <p>
                {end.w === 0 ? `${f[0].name} побеждает в схватке с ${f[1].name}!` : end.w === 1 ? `В этот раз сильнее ${f[1].name}. Попробуйте другую тактику.` : "Силы равны."}
              </p>
              <div className="end-rewards">
                {replay ? (
                  <span>{end.w === 0 ? `+${replay.stake * 2}` : end.w === 2 ? `+${replay.stake}` : "0"} 🍖</span>
                ) : (
                  <span>+{end.reward} 💎</span>
                )}
                <span className={end.delta >= 0 ? "good" : "bad"}>
                  {end.delta >= 0 ? "+" : ""}
                  {end.delta} рейтинга
                </span>
              </div>
              <div className="end-actions">
                {replay ? (
                  <button className="btn btn-play" onClick={() => watch(replay.duel)}>
                    ↻ Смотреть ещё раз
                  </button>
                ) : (
                  <button className="btn btn-play" onClick={start}>
                    ↻ Реванш
                  </button>
                )}
                <button className="btn btn-ghost" onClick={leave}>
                  {replay ? "К дуэлям" : "К выбору"}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
      {replay ? (
        <div className="replay-plans">
          {[0, 1].map((i) => (
            <div key={i} className="replay-plan">
              <b>{f[i].name}</b>
              <span>
                {replay.rounds.map((r, k) => (
                  <i key={k} className={k < round ? "done" : ""}>
                    {MOVE_ICONS[r.moves[i]]}
                  </i>
                ))}
              </span>
            </div>
          ))}
        </div>
      ) : (
      <div className="moves">
        {([0, 1, 2] as Move[]).map((m) => (
          <button key={m} className={`move-btn m${m}`} disabled={busy || !!end || (m === 2 && myEnergy < SPECIAL_COST)} onClick={() => move(m)}>
            <span className="mi">{MOVE_ICONS[m]}</span>
            <b>{MOVE_NAMES[m]}</b>
            <small>{m === 0 ? "сбивает стихию" : m === 1 ? "отражает удар" : `ломает защиту · ${SPECIAL_COST}⚡`}</small>
          </button>
        ))}
      </div>
      )}
      {!end && (
        <button className="btn btn-ghost small arena-quit" onClick={leave}>
          {replay ? "Пропустить повтор" : "Сдаться и выйти"}
        </button>
      )}
    </main>
  );
}
