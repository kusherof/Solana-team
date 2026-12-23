// Бой 2 на 2: два ваших питомца (или ваш и питомец друга) против команды соперников.
// Своими питомцами вы командуете сами: выбираете цель и приём. Напарник друга действует сам.
import { useEffect, useMemo, useRef, useState } from "react";
import PetSvg from "./PetSvg";
import { Params, Pet, stageOf } from "../game/model";
import { Outfit } from "../game/extras";
import { sfx } from "../game/sound";
import { SettingsButton } from "./Settings";
import { ELEMENTS, MAX_ENERGY, MAX_ROUNDS, MOVE_ICONS, MOVE_NAMES, Move, SPECIAL_COST, elo, makeFighter } from "../game/battle";
import { Order, Slot, Team, TeamRound, alive, isTeamOver, liveTarget, resolveTeamRound, teamBot, teamWinner } from "../game/team";
import { Arena3D, webglOk } from "../game/arena3d";

export type Ally = { pet: Pet; owner: string };
export type TeamOutcome = { result: 0 | 1 | 2; bot: number; rating: number; reward: number; foe: string };

const TEAMS = [
  { name: "Шустрики", icon: "🌱", rating: 950, dLevel: -1, reward: 16, ai: 0, text: "Бьют наугад" },
  { name: "Гроза", icon: "⚡", rating: 1100, dLevel: 0, reward: 24, ai: 1, text: "Следят за энергией" },
  { name: "Короны", icon: "👑", rating: 1250, dLevel: 2, reward: 34, ai: 2, text: "Добивают слабых" },
];
const FOE_NAMES = ["Искорка", "Мрак", "Пушок", "Комета", "Флюкс", "Ряска", "Тыква", "Нова", "Зефир", "Буря", "Шорох", "Блик"];

function foeTeam(base: Pet, team: number, salt: number): [Pet, Pet] {
  return [0, 1].map((k) => {
    const s = salt * 3 + k * 17 + team * 5;
    const dna = Array.from({ length: 32 }, (_, i) => (s * 37 + i * 61 + k * 29 + team * 11) % 256);
    return {
      ...base,
      key: `team-${team}-${salt}-${k}`,
      name: FOE_NAMES[(s + k) % FOE_NAMES.length],
      dna,
      level: Math.max(1, Math.min(30, base.level + TEAMS[team].dLevel)),
      hatched: true,
      mood: 60 + team * 15,
      bond: 20 + team * 25,
      form: team === 2 ? 1 : 2,
      satiety: 80,
    } as Pet;
  }) as [Pet, Pet];
}

type Props = {
  pets: Pet[];
  allies: Ally[];
  params: Params;
  outfits: Record<string, Outfit>;
  rating: number;
  head: React.ReactNode;
  /** напарник, выбранный заранее (из чата с другом) */
  mate?: string | null;
  onBusy: (b: boolean) => void;
  onFinish: (o: TeamOutcome) => void;
};
type Float = { id: number; text: string; cls: string; x: number; y: number };
type Member = { pet: Pet; mine: boolean; owner?: string };

export default function TeamBattle({ pets, allies, params, outfits, rating, head, mate: preset, onBusy, onFinish }: Props) {
  const fighters = pets.filter((p) => p.hatched);
  const [first, setFirst] = useState<string | null>(fighters[0]?.key ?? null);
  const [second, setSecond] = useState<string | null>(preset ?? fighters[1]?.key ?? allies[0]?.pet.key ?? "merc");
  const [team, setTeam] = useState(1);
  const [salt, setSalt] = useState(() => Math.floor(Math.random() * 1000));
  const [phase, setPhase] = useState<"pick" | "fight" | "done">("pick");

  const lead = fighters.find((p) => p.key === first) ?? fighters[0];
  // напарник: свой питомец, питомец друга или наёмник
  const merc = useMemo<Member | null>(() => {
    if (!lead) return null;
    const dna = Array.from({ length: 32 }, (_, i) => (salt * 13 + i * 47 + 101) % 256);
    return { pet: { ...lead, key: "merc", name: "Наёмник Бим", dna, form: 0, mood: 70, bond: 10 }, mine: false, owner: "наёмник" };
  }, [lead, salt]);
  const options: Member[] = [
    ...fighters.filter((p) => p.key !== lead?.key).map((p) => ({ pet: p, mine: true })),
    ...allies.map((a) => ({ pet: a.pet, mine: false, owner: a.owner })),
    ...(merc ? [merc] : []),
  ];
  const mate = options.find((o) => o.pet.key === second) ?? options[0];
  const foes = useMemo(() => (lead ? TEAMS.map((_, i) => foeTeam(lead, i, salt)) : []), [lead, salt]);

  // бой
  const host = useRef<HTMLDivElement>(null);
  const arena = useRef<Arena3D | null>(null);
  const teams = useRef<[Team, Team] | null>(null);
  const [members, setMembers] = useState<[Member[], Pet[]] | null>(null);
  const [hud, setHud] = useState<{ hp: number[]; energy: number[] } | null>(null);
  const [round, setRound] = useState(0);
  const [busy, setBusy] = useState(false);
  /** Номер текущего боя: если игрок вышел, ответы старого боя не трогают экран. */
  const live = useRef(0);
  const [line, setLine] = useState("");
  const [floats, setFloats] = useState<Float[]>([]);
  const [end, setEnd] = useState<{ w: 0 | 1 | 2; delta: number; reward: number } | null>(null);
  const [gl] = useState(webglOk);
  const [battle, setBattle] = useState(0);
  // приказы игрока на текущий раунд
  const [orders, setOrders] = useState<(Order | null)[]>([null, null]);
  const [turn, setTurn] = useState<Slot>(0);
  const [aim, setAim] = useState<Slot>(0);

  const float = (text: string, cls: string, x: number, y: number) => {
    const id = Date.now() + Math.random();
    setFloats((f) => [...f, { id, text, cls, x, y }]);
    setTimeout(() => setFloats((f) => f.filter((z) => z.id !== id)), 1300);
  };
  useEffect(() => () => onBusy(false), [onBusy]);

  const controlled = (k: Slot) => !!members?.[0][k].mine && !!teams.current && alive(teams.current[0][k]);
  const weakest = (t: Team): Slot => (!alive(t[0]) ? 1 : !alive(t[1]) ? 0 : t[0].hp / t[0].maxHp <= t[1].hp / t[1].maxHp ? 0 : 1);

  const start = () => {
    if (!lead || !mate) return;
    sfx.click();
    const mine: Member[] = [{ pet: lead, mine: true }, mate];
    const enemy = foes[team];
    teams.current = [
      [makeFighter(mine[0].pet), makeFighter(mine[1].pet)],
      [makeFighter(enemy[0]), makeFighter(enemy[1])],
    ];
    const t = teams.current;
    setMembers([mine, enemy]);
    setHud({ hp: t.flat().map((f) => f.hp), energy: t.flat().map((f) => f.energy) });
    setRound(0);
    setLine(mate.mine ? "Выберите цель и приём для каждого своего питомца." : `Командуйте ${lead.name}, ${mate.pet.name} действует сам.`);
    setOrders([null, null]);
    setTurn(0);
    setAim(weakest(t[1]));
    setEnd(null);
    setPhase("fight");
    setBattle((n) => n + 1);
    live.current++;
    setBusy(false);
    onBusy(true);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  useEffect(() => {
    if (phase === "pick" || !battle || !host.current || !members || !gl) return;
    const t = teams.current!;
    const cast = (p: Pet, el: number, mine: boolean) => ({ dna: p.dna, stage: stageOf(p, params), form: p.form, outfit: mine ? outfits[p.key] : undefined, element: el as 0 | 1 | 2 });
    const a = new Arena3D(
      host.current,
      members[0].map((m, k) => cast(m.pet, t[0][k].element, m.mine)),
      members[1].map((p, k) => cast(p, t[1][k].element, false)),
      float,
    );
    arena.current = a;
    a.onImpact = () => sfx.hit();
    a.setTarget(2 + aim);
    return () => {
      a.dispose();
      arena.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [battle, phase === "pick", gl]);
  useEffect(() => arena.current?.setTarget(end ? -1 : 2 + aim), [aim, end]);

  const pickTarget = (k: Slot) => {
    const t = teams.current;
    if (!t || !alive(t[1][k]) || busy || end) return;
    sfx.click();
    setAim(k);
  };

  const choose = async (m: Move) => {
    const t = teams.current;
    if (!t || busy || end || !members) return;
    const next = [...orders];
    next[turn] = { move: m, target: aim };
    // второй свой питомец ещё не получил приказ
    const other = (1 - turn) as Slot;
    if (controlled(other) && !next[other]) {
      setOrders(next);
      setTurn(other);
      sfx.click();
      return;
    }
    setBusy(true);
    const id = live.current;
    const ai = TEAMS[team].ai;
    const plan: [[Order, Order], [Order, Order]] = [
      [0, 1].map((k) => (members[0][k].mine && next[k] ? next[k]! : teamBot(t, 0, k as Slot, 1))) as [Order, Order],
      [teamBot(t, 1, 0, ai), teamBot(t, 1, 1, ai)],
    ];
    const energyBefore = t.flat().map((f) => f.energy);
    const r: TeamRound = resolveTeamRound(t, plan, [0, 1, 2, 3].map(() => Math.floor(Math.random() * 256)), round + 1);
    setLine(r.text);
    r.moves.flat().forEach((x, i) => !r.out[i >> 1][i & 1] && setTimeout(() => (x === 0 ? sfx.whoosh() : x === 1 ? sfx.shield() : sfx.magic()), i * 60));
    if (!arena.current && (r.hits.length)) setTimeout(() => sfx.hit(), 420);
    if (arena.current) await arena.current.playTeam(r, energyBefore);
    else {
      const w = host.current?.clientWidth ?? 300;
      r.hits.forEach((h) => float(`−${h.dmg}`, "fx-dmg", w * (h.to.side ? 0.72 : 0.28), 70 + h.to.slot * 60));
      await new Promise((ok) => setTimeout(ok, 800));
    }
    if (live.current !== id) return;
    setHud({ hp: r.hp.flat(), energy: r.energy.flat() });
    setRound(r.round);
    setOrders([null, null]);
    setTurn(controlled(0) ? 0 : 1);
    setAim(liveTarget(t[1], aim));
    if (isTeamOver(t, r.round)) {
      const w = teamWinner(t);
      const nr = elo(rating, TEAMS[team].rating, w === 0 ? 1 : w === 2 ? 0.5 : 0);
      const reward = w === 0 ? TEAMS[team].reward : w === 2 ? 8 : 4;
      arena.current?.finish(w, r.hp.flat());
      setTimeout(() => (w === 0 ? sfx.win() : sfx.lose()), 300);
      setTimeout(() => {
        if (live.current === id) {
          setEnd({ w, delta: nr - rating, reward });
          setPhase("done");
          setBusy(false);
        }
        onFinish({ result: w, bot: team, rating: nr, reward, foe: `команды «${TEAMS[team].name}»` });
      }, 1300);
      return; // до итога кнопки закрыты, иначе можно сделать лишний ход и получить награду дважды
    }
    setBusy(false);
  };

  // свои бойцы без сил, а напарник ещё держится: раунды идут сами
  const auto = phase === "fight" && !!members && !end && !busy && !!teams.current && !controlled(0) && !controlled(1);
  useEffect(() => {
    if (!auto) return;
    const id = setTimeout(() => choose(0), 900);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auto, round]);

  const leave = () => {
    live.current++;
    setPhase("pick");
    setEnd(null);
    setSalt((s) => s + 1);
    onBusy(false);
  };

  if (!lead) {
    return (
      <main className="view arena-view">
        {head}
        <p className="muted">Для боя 2 на 2 нужен хотя бы один вылупившийся питомец.</p>
      </main>
    );
  }

  if (phase === "pick") {
    const card = (m: Member, on: boolean, onClick: () => void) => {
      const f = makeFighter(m.pet);
      return (
        <button key={m.pet.key} className={`pick-card ${on ? "on" : ""}`} onClick={onClick}>
          {!m.mine && <span className="bot-tag">{m.owner === "наёмник" ? "🗡️ наёмник" : `🤝 ${m.owner}`}</span>}
          <PetSvg dna={m.pet.dna} stage={stageOf(m.pet, params)} form={m.pet.form} mood={m.pet.mood} satiety={m.pet.satiety} outfit={m.mine ? outfits[m.pet.key] : undefined} size={80} />
          <b>{m.pet.name}</b>
          <span className="muted">
            ур. {m.pet.level} · {ELEMENTS[f.element].icon} {ELEMENTS[f.element].name}
          </span>
          <span className="pick-stats">
            ❤️ {f.maxHp} · ⚔️ {f.atk} · 🛡️ {f.def}
          </span>
        </button>
      );
    };
    return (
      <main className="view arena-view">
        {head}
        <section className="panel">
          <h2>Капитан команды</h2>
          <div className="pick-row">{fighters.map((p) => card({ pet: p, mine: true }, p.key === lead.key, () => (sfx.click(), setFirst(p.key), second === p.key && setSecond(null))))}</div>
          <h2>Напарник</h2>
          <p className="muted small">Своим питомцем командуете вы. Питомец друга или наёмник сражается сам. Друзей можно добавить в разделе «Друзья».</p>
          <div className="pick-row">{options.map((o) => card(o, o.pet.key === mate?.pet.key, () => (sfx.click(), setSecond(o.pet.key))))}</div>
        </section>
        <section className="panel">
          <div className="row-between">
            <h2>Команда соперников</h2>
            <button className="btn btn-ghost small" onClick={() => (sfx.click(), setSalt((s) => s + 1))}>
              🎲 Другие соперники
            </button>
          </div>
          <div className="pick-row">
            {foes.map((pair, i) => (
              <button key={i} className={`pick-card foe team-card ${i === team ? "on" : ""}`} onClick={() => (sfx.click(), setTeam(i))}>
                <span className="bot-tag">
                  {TEAMS[i].icon} {TEAMS[i].name}
                </span>
                <div className="team-pair">
                  {pair.map((p) => (
                    <PetSvg key={p.key} dna={p.dna} stage={stageOf(p, params)} form={p.form} mood={p.mood} satiety={80} size={64} />
                  ))}
                </div>
                <b>
                  {pair[0].name} и {pair[1].name}
                </b>
                <span className="muted">
                  ур. {pair[0].level} · {pair.map((p) => ELEMENTS[makeFighter(p).element].icon).join(" ")}
                </span>
                <span className="muted small">
                  {TEAMS[i].text} · +{TEAMS[i].reward} 💎
                </span>
              </button>
            ))}
          </div>
          <button className="btn btn-play arena-go" onClick={start} disabled={!mate}>
            👥 В бой 2 на 2!
          </button>
        </section>
        <section className="panel rules">
          <h2>Правила боя 2 на 2</h2>
          <p className="muted">
            Каждый раунд все четверо ходят одновременно. Выберите цель (нажмите на карточку соперника) и приём. 🛡️ Защита закрывает от всех ударов сразу и
            отвечает контратакой, ✨ стихию собьёт любой 👊 удар по вам, а упавшего бойца заменить нельзя. Побеждает команда, которая устоит, а через {MAX_ROUNDS}{" "}
            раундов — та, у кого больше здоровья.
          </p>
        </section>
      </main>
    );
  }

  const t = teams.current!;
  const fcard = (side: 0 | 1, k: Slot) => {
    const x = t[side][k];
    const u = side * 2 + k;
    const hp = hud?.hp[u] ?? x.hp;
    const en = hud?.energy[u] ?? x.energy;
    const m = side === 0 ? members![0][k] : null;
    const isAim = side === 1 && aim === k && !end;
    const isTurn = side === 0 && turn === k && controlled(k) && !end && !busy;
    return (
      <button
        key={u}
        className={`fcard tcard f${side} ${hp <= 0 ? "ko" : ""} ${isAim ? "aim" : ""} ${isTurn ? "turn" : ""}`}
        onClick={() => side === 1 && pickTarget(k)}
        disabled={side === 0 || hp <= 0 || busy || !!end}
        aria-label={side === 1 ? `Цель: ${x.name}` : x.name}
      >
        <div className="fcard-top">
          <b>
            {side === 1 && isAim && "🎯 "}
            {x.name}
          </b>
          <span>
            {ELEMENTS[x.element].icon} {m && !m.mine ? "🤝" : `ур. ${x.level}`}
          </span>
        </div>
        <div className="hpbar">
          <i style={{ width: `${(hp / x.maxHp) * 100}%` }} className={hp / x.maxHp < 0.3 ? "low" : ""} />
          <span>{hp > 0 ? `${hp} / ${x.maxHp}` : "без сил"}</span>
        </div>
        <div className="pips" title="Энергия">
          {Array.from({ length: MAX_ENERGY }, (_, i) => (
            <i key={i} className={i < en ? "on" : ""} />
          ))}
        </div>
      </button>
    );
  };
  const me = t[0][turn];
  const myEnergy = hud?.energy[turn] ?? me.energy;

  return (
    <main className="view arena-view fight">
      <div className="arena-stage team-stage">
        <div className="arena-canvas" ref={host}>
          {!gl && (
            <div className="arena-flat">
              {members!.flatMap(([a, b], i) => (i === 0 ? [a as Member, b as Member].map((x) => x.pet) : [a as Pet, b as Pet])).map((p, i) => (
                <PetSvg key={i} dna={p.dna} stage={stageOf(p, params)} form={p.form} size={90} />
              ))}
            </div>
          )}
        </div>
        <div className="arena-hud team-hud">
          <div className="team-col">
            {fcard(0, 0)}
            {fcard(0, 1)}
          </div>
          <div className="round-chip">
            Раунд {Math.min(round + 1, MAX_ROUNDS)}/{MAX_ROUNDS}
          </div>
          <div className="team-col">
            {fcard(1, 0)}
            {fcard(1, 1)}
          </div>
        </div>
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
              <span className="bot-tag">2 на 2</span>
              <h2>{end.w === 0 ? "Победа команды!" : end.w === 1 ? "Поражение" : "Ничья"}</h2>
              <p>
                {end.w === 0
                  ? `${members![0][0].pet.name} и ${members![0][1].pet.name} одолели ${TEAMS[team].name}!`
                  : end.w === 1
                    ? "Попробуйте сосредоточить удары на одном сопернике."
                    : "Силы равны."}
              </p>
              <div className="end-rewards">
                <span>+{end.reward} 💎</span>
                <span className={end.delta >= 0 ? "good" : "bad"}>
                  {end.delta >= 0 ? "+" : ""}
                  {end.delta} рейтинга
                </span>
              </div>
              <div className="end-actions">
                <button className="btn btn-play" onClick={start}>
                  ↻ Реванш
                </button>
                <button className="btn btn-ghost" onClick={leave}>
                  К выбору
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
      {!end && auto && <p className="team-turn">Ваши бойцы без сил, напарник сражается сам…</p>}
      {!end && !auto && (
        <p className="team-turn">
          Ход: <b>{me.name}</b> → цель <b>{t[1][aim].name}</b>
          <span className="muted small"> · другую цель выберите на карточке справа</span>
        </p>
      )}
      <div className="moves">
        {([0, 1, 2] as Move[]).map((m) => (
          <button key={m} className={`move-btn m${m}`} disabled={busy || !!end || !controlled(turn) || (m === 2 && myEnergy < SPECIAL_COST)} onClick={() => choose(m)}>
            <span className="mi">{MOVE_ICONS[m]}</span>
            <b>{MOVE_NAMES[m]}</b>
            <small>{m === 0 ? "по цели, сбивает стихию" : m === 1 ? "закрывает от всех ударов" : `по цели, ломает защиту · ${SPECIAL_COST}⚡`}</small>
          </button>
        ))}
      </div>
      {!end && (
        <button className="btn btn-ghost small arena-quit" onClick={leave}>
          Сдаться и выйти
        </button>
      )}
    </main>
  );
}
