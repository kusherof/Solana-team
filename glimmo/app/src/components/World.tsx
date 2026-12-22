// Экран открытого мира: вход, управление, карта, чаты и карточки игроков.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import PetSvg from "./PetSvg";
import GpuHint, { GpuSteps } from "./GpuHint";
import { gpuKind, gpuShort } from "../game/gpu";
import { has3D } from "./Pet3D";
import { Pet, Params, TxResult, now, stageOf } from "../game/model";
import { basePet } from "../game/demo";
import { BOTS, Friend, Msg, SocialApi, botPets, botReply, shortAddr, textOk } from "../game/social";
import { Extras, Outfit, SHARD_CAP, WorldAct, skyChestReady } from "../game/extras";
import { Avatar, Controls, MouseLook, Near, Quality, RELICS, World3D } from "../game/world3d";
import { ZONES, ZoneId, terrainPicture } from "../game/nature";
import { Channel, MAX_CHAT, NetState, Profile, WorldNet, cleanText, tidy } from "../game/net";
import type { Emote } from "../game/pet3d";
import { SPECIES, lookOf } from "../game/species";
import { FISH, Fish } from "../game/life";
import { sfx } from "../game/sound";
import { Identity, freshIdentity, makeProof, myIdentity, saveIdentity } from "../game/identity";
import { Block, SECRET_WARN, isBait, isBlocked, looksSecret, readBlocks, writeBlocks } from "../game/safety";
import { useWallet } from "@solana/wallet-adapter-react";
import { IS_MOBILE } from "./DevnetGuide";

type Props = {
  pets: Pet[];
  params: Params;
  selected: string | null;
  outfits: Record<string, Outfit>;
  ex: Extras;
  mode: "demo" | "chain";
  api: SocialApi | null;
  busy: boolean;
  act: (label: string, f: () => Promise<TxResult>, after?: () => void) => Promise<void>;
  onEvent: (ev: WorldAct) => number;
  onTalk: () => void;
  onExit: (to: "home" | "arena" | "shop") => void;
  onTeam: (pet: Pet, owner: string) => void;
  onView: (pet: Pet) => void;
};
type Line = { id: number; from: string; who: string; text: string; ch: Channel | "sys"; mine?: boolean; bot?: boolean; ok?: boolean; /** предупреждение о мошенниках в этой вкладке */ warn?: Channel };
/** Кто может писать личные сообщения: все, только с подтверждённым кошельком или никто. */
type PmFrom = "all" | "ok" | "none";
type Tab = "world" | "near" | "pm";
type Card = { id: string; bot: boolean; p: Profile; seed?: number };

const EMOTES: [Emote, string, string][] = [
  ["wave", "👋", "Помахать"],
  ["dance", "🕺", "Танец"],
  ["love", "💖", "Любовь"],
  ["spin", "🌀", "Кувырок"],
  ["sit", "🧘", "Сесть"],
  ["sleep", "😴", "Поспать"],
];
const HOMES: ZoneId[] = ["plaza", "forest", "sakura", "lake", "beach", "crystal"];
const NEAR = 16;
const WARN_BAIT = "⚠️ Осторожно: секретную фразу и ключи не спрашивает никто, даже мы. Не вводите их нигде и не подписывайте то, что просят в чате.";
/** Настройки управления хранятся в браузере. */
function readControls(): Controls {
  try {
    const v = JSON.parse(read("glimmo-controls") || "{}");
    return {
      quality: v.quality === "high" || v.quality === "low" ? v.quality : "auto",
      sens: typeof v.sens === "number" ? Math.min(2, Math.max(0.4, v.sens)) : 1,
      invert: v.invert === true,
      mouse: v.mouse === "drag" ? "drag" : "hover",
    };
  } catch {
    return { quality: "auto", sens: 1, invert: false, mouse: "hover" };
  }
}
const read = (k: string) => {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
};
const write = (k: string, v: string) => {
  try {
    localStorage.setItem(k, v);
  } catch {
    /* пусто */
  }
};
const GUEST: Avatar & { level: number } = { name: "Искра", dna: [0, 18, 150, 2, 0, 1, 100, 1, 90, 40, ...Array(22).fill(77)], stage: 3, form: 1, level: 1 };

/** Что расскажет житель: подсказки по миру и по игре. */
function gossip(i: number, found: number[]): string {
  const left = RELICS.map((r, k) => ({ ...r, k })).filter((r) => !found.includes(r.k));
  const tips = [
    ...left.map((r) => `Говорят, золотой Глимм спрятан ${r.hint}.`),
    "На причале у озера клюёт. В дождь и ночью попадаются особенные рыбы!",
    "Прыгни на большой гриб в лесу: он подбросит до самых крон.",
    "Пробегись по цветным плиткам у Древа, они поют.",
    "На лужайке у пляжа есть мяч и ворота. Забьёшь?",
    "Постой у моря подольше: иногда показывается кит.",
    "На парящих островах стоит сундук. Он полон каждый день!",
    "Пробел дважды — и прыгнешь ещё выше.",
    "Три осколка дают один кристалл, а на кристаллы в лавке есть наряды.",
    "Портал у площади ведёт прямо на арену.",
    "FOOD бери в кормушке дома: и покормить, и поставить в дуэли.",
  ];
  return tips[i % tips.length];
}

export default function World(props: Props) {
  const { pets, params, selected, outfits, ex, mode, api } = props;
  const own = useMemo(() => pets.filter((p) => p.hatched), [pets]);
  const [pick, setPick] = useState<string>(() => (own.find((p) => p.key === selected) ?? own[0])?.key ?? "guest");
  const [player, setPlayer] = useState(() => read("glimmo-world-name") ?? "");
  const [online, setOnline] = useState(() => read("glimmo-world-online") !== "0");
  const [inside, setInside] = useState(false);
  useEffect(() => {
    // имя из раздела «Друзья», если игрок уже представился
    if (!player) api?.myName().then((n) => n && setPlayer((c) => c || cleanText(n, 20))).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api]);
  /* личность и подтверждение кошелька */
  const { signMessage } = useWallet();
  const wallet = mode === "chain" ? api?.myAddr : undefined;
  const [who, setWho] = useState<Identity | null>(null);
  const [showAddr, setShowAddr] = useState(() => read("glimmo-world-addr") !== "0");
  const [proving, setProving] = useState("");
  useEffect(() => {
    let on = true;
    myIdentity()
      .catch(freshIdentity)
      .then((w) => on && setWho(w))
      .catch(() => {});
    return () => void (on = false);
  }, []);
  // за час до конца срока просим подтвердить заново
  const proven = !!wallet && who?.proof?.a === wallet && who.proof.t > Date.now() + 3600_000;
  const prove = async () => {
    if (!who || !wallet || !signMessage) return;
    setProving("wait");
    try {
      const next = { ...who, proof: await makeProof(who.id, wallet, signMessage) };
      await saveIdentity(next);
      setWho(next);
      setShowAddr(true);
      setProving("");
      sfx.level();
    } catch {
      setProving("Не получилось: подпись отклонена или кошелёк не ответил. Можно играть и без неё.");
    }
  };
  const me = useMemo<Profile>(() => {
    const p = own.find((x) => x.key === pick);
    const a = p ? { name: p.name, dna: Array.from(p.dna), stage: Math.max(1, stageOf(p, params)), form: p.form, outfit: outfits[p.key] ?? {}, level: p.level } : GUEST;
    return { ...a, player: cleanText(player, 20) || a.name, addr: proven && showAddr ? wallet : undefined };
  }, [pick, player, own, params, outfits, proven, showAddr, wallet]);

  if (!has3D())
    return (
      <main className="view">
        <div className="panel hero">
          <h2>Открытому миру нужен 3D</h2>
          <p>В этом браузере выключен WebGL. Откройте игру в свежем Chrome, Edge, Firefox или Safari.</p>
        </div>
      </main>
    );
  if (inside) return <Island {...props} me={me} who={who} online={online && !!who} onLeave={() => setInside(false)} />;

  return (
    <main className="view world-gate">
      <div className="gate-art">
        <div className="gate-pet">
          <PetSvg dna={me.dna} stage={me.stage} form={me.form} outfit={me.outfit} mood={95} size={260} />
        </div>
        <div className="gate-zones" aria-hidden>
          {ZONES.map((z) => (
            <span key={z.id}>
              {z.icon} {z.name}
            </span>
          ))}
        </div>
      </div>
      <div className="panel gate-form">
        <h1>🌍 Остров Глиммов</h1>
        <p className="muted">Гуляйте питомцем по острову, ищите золотых Глиммов и болтайте с теми, кто рядом.</p>
        <h3 className="fr-sub">Кем пойдёте</h3>
        <div className="gate-pets">
          {own.map((p) => (
            <button key={p.key} className={pick === p.key ? "on" : ""} aria-pressed={pick === p.key} onClick={() => (sfx.click(), setPick(p.key))}>
              <PetSvg dna={p.dna} stage={stageOf(p, params)} form={p.form} outfit={outfits[p.key]} mood={90} size={68} />
              <small>{p.name}</small>
            </button>
          ))}
          {!own.length && (
            <button className="on" aria-pressed>
              <PetSvg dna={GUEST.dna} stage={3} form={1} mood={90} size={68} />
              <small>Искра (на прокат)</small>
            </button>
          )}
        </div>
        <label className="fr-sub" htmlFor="gate-name">
          Как вас называть
        </label>
        <div className="fr-form">
          <input id="gate-name" value={player} maxLength={20} placeholder={me.name} onChange={(e) => setPlayer(e.target.value)} />
        </div>
        <label className="gate-online">
          <input type="checkbox" checked={online} onChange={(e) => setOnline(e.target.checked)} />
          <span>
            <b>Играть вместе с другими</b>
            <small className="muted">
              Игроки не видят IP-адреса друг друга: связь идёт через публичный сервер, и адрес виден только ему. Чаты «Мир» и «Рядом» открытые, личные сообщения шифруются.
              {" "}Без галочки остров будет только вашим.
            </small>
          </span>
        </label>
        {wallet && online && (
          <div className={`gate-proof ${proven ? "ok" : ""}`}>
            {proven ? (
              <>
                <b>✓ Кошелёк {shortAddr(wallet)} подтверждён</b>
                <label>
                  <input type="checkbox" checked={showAddr} onChange={(e) => setShowAddr(e.target.checked)} />
                  <small>Показывать адрес на острове, чтобы меня могли добавить в друзья</small>
                </label>
              </>
            ) : (
              <>
                <b>Подтвердите, что кошелёк ваш</b>
                <small className="muted">Рядом с именем появится ✓, и вас смогут добавить в друзья. Это бесплатная подпись раз в неделю, не транзакция. Без неё адрес никто не увидит.</small>
                <button type="button" className="btn btn-ghost small" disabled={!signMessage || !who || proving === "wait"} onClick={prove}>
                  {proving === "wait" ? "Ждём кошелёк…" : "Подтвердить в кошельке"}
                </button>
                {proving && proving !== "wait" && <small className="err">{proving}</small>}
              </>
            )}
          </div>
        )}
        <GpuHint />
        <button
          className="btn btn-big btn-play"
          onClick={() => {
            sfx.click();
            write("glimmo-world-name", player.trim());
            write("glimmo-world-online", online ? "1" : "0");
            write("glimmo-world-addr", showAddr ? "1" : "0");
            setInside(true);
          }}
        >
          Войти в мир
        </button>
      </div>
    </main>
  );
}

let lineId = 1;

function Island({ me, who, online, ex, mode, api, busy, act, onEvent, onTalk, onExit, onTeam, onView, onLeave, pets, params, outfits }: Props & { me: Profile; who: Identity | null; online: boolean; onLeave: () => void }) {
  const host = useRef<HTMLDivElement>(null);
  const world = useRef<World3D | null>(null);
  const net = useRef<WorldNet | null>(null);
  const [ready, setReady] = useState(false);
  const [state, setState] = useState<NetState>("off");
  const [zone, setZone] = useState<ZoneId>("plaza");
  const [zoneNote, setZoneNote] = useState<{ id: ZoneId; key: number } | null>(null);
  const [near, setNear] = useState<Near>(null);
  const [card, setCard] = useState<Card | null>(null);
  const [people, setPeople] = useState<Record<string, Profile>>({});
  const [lines, setLines] = useState<Line[]>([]);
  const [tab, setTab] = useState<Tab>("world");
  const touch = useMemo(() => IS_MOBILE || (typeof matchMedia !== "undefined" && matchMedia("(pointer: coarse)").matches), []);
  const [chatOpen, setChatOpen] = useState(!touch);
  const [unread, setUnread] = useState(0);
  const [pm, setPm] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [warn, setWarn] = useState("");
  const [mapOpen, setMapOpen] = useState(false);
  const [emo, setEmo] = useState(false);
  const [help, setHelp] = useState(() => !read("glimmo-world-help"));
  const [ctl, setCtl] = useState<Controls>(readControls);
  useEffect(() => {
    write("glimmo-controls", JSON.stringify(ctl));
    world.current?.setControls(ctl);
  }, [ctl]);
  // пока открыта справка, питомец и камера стоят на месте
  useEffect(() => world.current?.setPaused(help && ready), [help, ready]);
  const [gain, setGain] = useState<{ text: string; key: number } | null>(null);
  const [rod, setRod] = useState<"wait" | "bite" | null>(null);
  const [run, setRun] = useState<{ t: number; at: number; of: number } | null>(null);
  const [caught, setCaught] = useState<{ f: Fish; gems: number; fresh: boolean } | null>(null);
  const [sky, setSky] = useState("");
  useEffect(() => {
    const i = setInterval(() => {
      const w = world.current?.life.weather;
      setSky(w && w.rain > 0.3 ? "🌧️" : w && w.bow > 0.3 && !world.current!.life.night ? "🌈" : "");
    }, 1500);
    return () => clearInterval(i);
  }, []);
  useEffect(() => {
    if (!caught) return;
    const t = setTimeout(() => setCaught(null), 3600);
    return () => clearTimeout(t);
  }, [caught]);
  const [friends, setFriends] = useState<Friend[]>([]);
  const [blocks, setBlocks] = useState<Block[]>(readBlocks);
  const blocked = useRef(blocks);
  blocked.current = blocks;
  useEffect(() => writeBlocks(blocks), [blocks]);
  const [pmFrom, setPmFrom] = useState<PmFrom>(() => (["all", "ok", "none"].includes(read("glimmo-pm-from") ?? "") ? (read("glimmo-pm-from") as PmFrom) : "all"));
  useEffect(() => write("glimmo-pm-from", pmFrom), [pmFrom]);
  const talkN = useRef(Math.floor(Math.random() * 8));
  const cb = useRef({ onEvent, onExit, onTalk, ex, people, card, chatOpen, tab, pm, pmFrom });
  cb.current = { onEvent, onExit, onTalk, ex, people, card, chatOpen, tab, pm, pmFrom };

  const residents = useMemo(
    () =>
      BOTS.map((b, i) => {
        const p = botPets(b)[0];
        const prof: Profile = { player: b.name, name: p.name, dna: Array.from(p.dna), stage: 3, form: p.form, level: p.level, outfit: [{ hat: "flower" }, { neck: "scarf" }, { face: "monocle" }, { hat: "beanie" }, { hat: "bow" }, { neck: "medal" }][i] };
        return { id: `npc-${i}`, bot: b, prof, zone: HOMES[i] };
      }),
    [],
  );
  const push = useCallback((l: Omit<Line, "id">) => {
    setLines((c) => [...c, { ...l, id: lineId++ }].slice(-120));
    if (!l.mine && l.ch !== "sys" && !cb.current.chatOpen) setUnread((n) => n + 1);
  }, []);
  const flash = (t: string) => setGain({ text: t, key: Date.now() });

  /* ---------- мир и сеть ---------- */
  useEffect(() => {
    let w: World3D | null = null;
    let n: WorldNet | null = null;
    // даём экрану загрузки нарисоваться
    const boot = setTimeout(() => {
      if (!host.current) return;
      const found = cb.current.ex.world.relics;
      w = new World3D(
        host.current,
        { ...me, name: me.player },
        {
          onReady: () => setReady(true),
          onZone: (z) => {
            setZone(z);
            setZoneNote({ id: z, key: Date.now() });
            cb.current.onEvent({ zone: z });
          },
          onShard: () => {
            sfx.coin();
            const g = cb.current.onEvent({ shard: true });
            if (g) flash(`+${g} 💎`);
          },
          onRelic: (id) => {
            sfx.chest();
            const g = cb.current.onEvent({ relic: id });
            flash(`Золотой Глимм найден! +${g} 💎`);
          },
          onNear: setNear,
          onFishing: setRod,
          onCatch: (f) => {
            if (!f) return flash("Сорвалась! Тяните, как только клюнет");
            const fresh = !cb.current.ex.world.fish.includes(f.id);
            const gems = cb.current.onEvent({ fish: f.id, gems: f.gems });
            sfx.chest();
            w?.emote("me", "jump");
            setCaught({ f, gems, fresh });
          },
          onRace: (r, done) => {
            setRun(r);
            if (!done) return;
            const best = cb.current.ex.world.best;
            const g = cb.current.onEvent({ race: done });
            sfx.win();
            w?.emote("me", "dance");
            flash(`Финиш: ${done.toFixed(1)} с${!best || done < best ? " · рекорд!" : ""}${g ? ` +${g} 💎` : ""}`);
          },
          onGoal: () => {
            sfx.win();
            const g = cb.current.onEvent({ goal: true });
            flash(`Гол!${g ? ` +${g} 💎` : ""}`);
          },
          onWhale: () => {
            const g = cb.current.onEvent({ whale: true });
            if (g) flash(`Смотрите на море: кит! +${g} 💎`);
          },
          onAct: (k) => {
            if (k.kind === "portal") cb.current.onExit("arena");
            else if (k.kind === "shop") cb.current.onExit("shop");
            else if (k.kind === "fish") w?.fish();
            else if (k.kind === "race") w?.life.startRace();
            else if (k.kind === "fire") {
              w?.emote("me", "sit");
              net.current?.emote("sit");
            } else if (k.kind === "chest") {
              const g = cb.current.onEvent({ chest: true });
              if (g) {
                sfx.chest();
                w?.openChest();
                flash(`Небесный сундук! +${g} 💎`);
              }
            } else openCard(k.id);
          },
        },
        { mobile: touch, relicsFound: found, chestOpen: !skyChestReady(cb.current.ex), day: (Date.now() / 720000) % 1 },
      );
      world.current = w;
      w.setControls(readControls());
      for (const r of residents) w.addNpc(r.id, { ...r.prof, name: r.bot.name }, r.zone);
      if (import.meta.env.DEV) (window as any).__world = w;
      const mate = pets.filter((p) => p.hatched && p.name !== me.name)[0];
      if (mate && !touch) w.setMate({ name: mate.name, dna: Array.from(mate.dna), stage: Math.max(1, stageOf(mate, params)), form: mate.form, outfit: outfits[mate.key] });
      if (!online || !who) return;
      n = new WorldNet(me, who, {
        onState: setState,
        onJoin: (id, p, at) => {
          const fresh = !(id in cb.current.people);
          w!.addPlayer(id, { ...p, name: p.player }, at ?? undefined);
          setPeople((c) => ({ ...c, [id]: p }));
          if (fresh) {
            push({ from: id, who: "", ch: "sys", text: `${p.player} теперь на острове` });
            sfx.pat();
          }
        },
        onLeave: (id) => {
          w!.remove(id);
          const p = cb.current.people[id];
          if (p) push({ from: id, who: "", ch: "sys", text: `${p.player} уходит` });
          setPeople(({ [id]: _, ...rest }) => rest);
          if (cb.current.card?.id === id) setCard(null);
        },
        onMove: (id, p) => w!.movePlayer(id, p),
        onChat: (id, ch, t) => {
          const from = cb.current.people[id];
          const f = cb.current.pmFrom;
          // если вы сами открыли разговор с игроком, его ответ придёт всегда
          if (ch === "pm" && f !== "all" && !(f === "ok" && from?.addr) && cb.current.pm !== `p:${id}`) return;
          push({ from: id, who: from?.player ?? "Игрок", ch, text: t, ok: !!from?.addr });
          if (isBait(t)) push({ from: id, who: "", ch: "sys", text: WARN_BAIT, warn: ch });
          if (ch !== "pm") w!.say(id, t);
          else sfx.pat();
        },
        onEmote: (id, k) => w!.emote(id, k),
        blocked: (id, addr) => isBlocked(blocked.current, id, addr),
      });
      net.current = n;
      n.startPose(() => w!.myPose());
      n.join();
    }, 60);
    // жители иногда говорят вслух
    const chatter = setInterval(() => {
      const c = world.current && residents.filter((r) => world.current!.distTo(r.id) < 20);
      if (c?.length && Math.random() < 0.5) world.current!.say(c[Math.floor(Math.random() * c.length)].id, (world.current.life.weather.rain > 0.3 ? ["Ой, дождик!", "Скоро будет радуга", "В дождь отлично клюёт", "Лапы мокрые…"] : ["Какая красота вокруг!", "Ла-ла-ла…", "Видели? Осколок блестит!", "Хорошо у нас на острове", "Привет, привет!", "Кто на забег?"]).sort(() => Math.random() - 0.5)[0]);
    }, 9000);
    document.body.classList.add("in-world");
    return () => {
      clearTimeout(boot);
      clearInterval(chatter);
      document.body.classList.remove("in-world");
      n?.leave();
      w?.dispose();
      world.current = null;
      net.current = null;
    };
    // мир создаётся один раз на вход
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!zoneNote) return;
    const t = setTimeout(() => setZoneNote(null), 3200);
    return () => clearTimeout(t);
  }, [zoneNote]);
  useEffect(() => {
    if (!gain) return;
    const t = setTimeout(() => setGain(null), 1800);
    return () => clearTimeout(t);
  }, [gain]);
  useEffect(() => {
    if (!warn) return;
    const t = setTimeout(() => setWarn(""), 2600);
    return () => clearTimeout(t);
  }, [warn]);

  /* ---------- друзья ---------- */
  const loadFriends = useCallback(() => {
    api?.friends().then(setFriends).catch(() => {});
  }, [api]);
  useEffect(() => {
    loadFriends();
    const i = setInterval(loadFriends, api?.kind === "chain" ? 20000 : 3000);
    return () => clearInterval(i);
  }, [loadFriends, api]);
  const statusOf = (addr?: string) => friends.find((f) => f.addr === addr)?.status;
  const mates = friends.filter((f) => f.status === "friend");

  /* ---------- карточка и разговор ---------- */
  function openCard(id: string) {
    const r = residents.find((x) => x.id === id);
    const p = r?.prof ?? cb.current.people[id];
    if (!p) return;
    sfx.click();
    world.current?.greet(id);
    setCard({ id, bot: !!r, p: r ? { ...p, addr: r.bot.addr } : p });
  }
  const block = (c: Card) => {
    blocked.current = [...blocks, { id: c.id, addr: c.p.addr, name: c.p.player }];
    setBlocks(blocked.current);
    net.current?.block(c.id);
    setLines((l) => l.filter((x) => x.from !== c.id));
    push({ from: "me", who: "", ch: "sys", text: `${c.p.player}: игрок заблокирован. Вернуть можно в настройках (?)` });
    if (pm === `p:${c.id}`) setPm(null);
    setCard(null);
  };
  const asPet = (c: Card): Pet => {
    const p = basePet(900000 + Math.floor(Math.random() * 90000), c.p.name, c.p.dna, now());
    return { ...p, key: `world-${c.id}`, level: c.p.level, form: c.p.form, mood: 85, owner: c.p.addr ?? c.id };
  };
  const talk = (id: string, said?: string) => {
    const r = residents.find((x) => x.id === id);
    if (!r) return;
    const answer = said ? botReply(r.bot, said) : gossip(talkN.current++, cb.current.ex.world.relics);
    setTimeout(() => {
      if (!world.current) return;
      world.current.say(id, answer);
      push({ from: id, who: r.bot.name, ch: "near", text: answer, bot: true });
    }, said ? 900 : 100);
  };

  const send = (e?: React.FormEvent) => {
    e?.preventDefault();
    const t = tidy(cleanText(text, MAX_CHAT));
    if (!t) return;
    if (looksSecret(text)) return setWarn(SECRET_WARN);
    const w = world.current;
    if (tab === "pm") {
      if (!pm) return;
      if (pm.startsWith("f:")) {
        if (!api || busy || !textOk(t)) return setWarn(textOk(t) ? "Предыдущее сообщение ещё отправляется" : "Слишком длинно для личного сообщения");
        act("Сообщение", () => api.send(pm.slice(2), t), () => {
          setText("");
          loadPm();
        });
        onTalk();
        return;
      }
      const id = pm.slice(2);
      if (!net.current?.chat("pm", t, [id])) return setWarn("Помедленнее: подождите пару секунд");
      push({ from: id, who: me.player, ch: "pm", text: t, mine: true });
    } else {
      const to = tab === "near" ? Object.keys(people).filter((id) => (w?.distTo(id) ?? 1e9) < NEAR) : undefined;
      if (net.current && !net.current.chat(tab, t, to)) return setWarn("Помедленнее: подождите пару секунд");
      push({ from: "me", who: me.player, ch: tab, text: t, mine: true });
      w?.say("me", t);
      // ближайший житель отвечает
      const r = residents.map((x) => ({ x, d: w?.distTo(x.id) ?? 1e9 })).sort((a, b) => a.d - b.d)[0];
      if (r && r.d < 7) talk(r.x.id, t);
    }
    setText("");
    onTalk();
  };

  /* ---------- личные сообщения друзей ---------- */
  const [pmMsgs, setPmMsgs] = useState<Msg[]>([]);
  const loadPm = useCallback(() => {
    if (pm?.startsWith("f:")) api?.messages(pm.slice(2)).then(setPmMsgs).catch(() => {});
  }, [pm, api]);
  useEffect(() => {
    setPmMsgs([]);
    loadPm();
    if (!pm?.startsWith("f:") || tab !== "pm" || !chatOpen) return;
    const i = setInterval(loadPm, api?.kind === "chain" ? 7000 : 900);
    return () => clearInterval(i);
  }, [loadPm, pm, tab, chatOpen, api]);

  const emote = (k: Emote) => {
    world.current?.emote("me", k);
    net.current?.emote(k);
    setEmo(false);
  };
  const openPm = (key: string) => {
    setPm(key);
    setTab("pm");
    setChatOpen(true);
    setUnread(0);
    setCard(null);
  };

  /* ---------- клавиши интерфейса ---------- */
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const f = (e: KeyboardEvent) => {
      const typing = /INPUT|TEXTAREA/.test((document.activeElement as HTMLElement)?.tagName ?? "");
      if (e.key === "Escape") {
        if (typing) (document.activeElement as HTMLElement).blur();
        setCard(null);
        setMapOpen(false);
        setEmo(false);
        setHelp(false);
        return;
      }
      if (typing) return;
      if (e.key === "Enter" && !(document.activeElement instanceof HTMLButtonElement)) {
        e.preventDefault();
        setChatOpen(true);
        setUnread(0);
        setTimeout(() => input.current?.focus(), 30);
      } else if (e.code === "KeyM") setMapOpen((v) => !v);
      else if (/^Digit[1-6]$/.test(e.code) && !e.repeat) emote(EMOTES[Number(e.code[5]) - 1][0]);
    };
    window.addEventListener("keydown", f);
    return () => window.removeEventListener("keydown", f);
  }, []);

  const closeHelp = () => {
    setHelp(false);
    write("glimmo-world-help", "1");
  };
  const count = Object.keys(people).length;
  const z = ZONES.find((k) => k.id === zone)!;
  const actLabel = near && (near.kind === "npc" || near.kind === "player" ? `Поговорить: ${near.label}` : near.label);
  const sp = card && SPECIES[lookOf(card.p.dna).species];
  const st = card && statusOf(card.p.addr);

  return (
    <div className={`world ${touch ? "is-touch" : ""} ${chatOpen ? "chat-on" : ""}`}>
      <div className="world-host" ref={host} />
      {touch && <Joystick onMove={(x, y) => world.current?.setJoy(x, y)} onTap={(x, y) => world.current?.tap(x, y)} />}
      {!ready && (
        <div className="world-load" role="status">
          <span className="logo-mark">◉</span>
          <b>Выращиваем остров…</b>
          <small className="muted">сажаем деревья и зажигаем светлячков</small>
        </div>
      )}

      <div className="w-top">
        <button className="w-btn" onClick={() => (sfx.click(), onLeave(), onExit("home"))} aria-label="Выйти из мира домой">
          🏠
        </button>
        <div className="w-pill">
          <span>
            {z.icon} {z.name} {sky}
          </span>
          <small className={`w-net s-${state}`}>
            {!online ? "один на острове" : state === "on" ? (count ? `в сети ещё ${count}` : "вы первый, ждём гостей") : state === "error" ? "сеть недоступна" : "ищу игроков…"}
          </small>
        </div>
      </div>
      <div className="w-right">
        <MiniMap world={world} open={mapOpen} onToggle={() => (sfx.click(), setMapOpen((v) => !v))} onGo={(id) => (sfx.level(), world.current?.teleport(id), setMapOpen(false))} />
        <div className="w-goals">
          <span title="Кристаллы">💎 {ex.crystals}</span>
          <span title="Золотые Глиммы найдены">
            🏺 {ex.world.relics.length}/{RELICS.length}
          </span>
          <span title="Осколки за сегодня: каждые 3 дают кристалл">
            🔹 {Math.min(ex.world.shards, SHARD_CAP)}/{SHARD_CAP}
          </span>
          <span title="Пойманные виды рыб">
            🎣 {ex.world.fish.length}/{FISH.length}
          </span>
          <span title="Небесный сундук">{skyChestReady(ex) ? "🎁 на небе" : "🎁 ✓"}</span>
        </div>
      </div>

      {zoneNote && (
        <div className="w-zone" key={zoneNote.key}>
          <b>{ZONES.find((k) => k.id === zoneNote.id)!.name}</b>
          <span>{ZONES.find((k) => k.id === zoneNote.id)!.about}</span>
        </div>
      )}
      {gain && (
        <div className="w-gain" key={gain.key} role="status">
          {gain.text}
        </div>
      )}

      {run && (
        <div className="w-run" role="timer">
          <b>{run.t.toFixed(1)}</b> с · огонёк {run.at + 1}/{run.of}
          <button onClick={() => world.current?.life.stopRace()} aria-label="Закончить забег">
            ✕
          </button>
        </div>
      )}
      {caught && (
        <div className="w-fish" role="status">
          <i>{caught.f.icon}</i>
          <b>{caught.f.name}</b>
          <span>
            {caught.fresh ? "Новый вид в коллекции! " : ""}
            {caught.gems ? `+${caught.gems} 💎` : "на сегодня улов уже полный"}
          </span>
        </div>
      )}

      {(near || rod) && !card && (
        <button className={`w-act ${rod === "bite" ? "bite" : ""}`} onClick={() => world.current?.act()}>
          {!touch && <kbd>E</kbd>} {rod === "bite" ? "Клюёт! Тяни!" : rod ? "Ждём поклёвку…" : actLabel}
        </button>
      )}

      {/* --- чат --- */}
      <section className="w-chat" aria-label="Чат">
        {chatOpen ? (
          <>
            <div className="w-tabs" role="tablist">
              {(
                [
                  ["world", "Мир"],
                  ["near", "Рядом"],
                  ["pm", "Личные"],
                ] as [Tab, string][]
              ).map(([id, label]) => (
                <button key={id} role="tab" aria-selected={tab === id} className={tab === id ? "on" : ""} onClick={() => setTab(id)}>
                  {label}
                </button>
              ))}
              <button className="w-x" onClick={() => setChatOpen(false)} aria-label="Свернуть чат">
                ▾
              </button>
            </div>
            {tab === "pm" ? (
              pm ? (
                <>
                  <button className="link w-back" onClick={() => setPm(null)}>
                    ← {pm.startsWith("f:") ? mates.find((f) => f.addr === pm.slice(2))?.name ?? "Друг" : people[pm.slice(2)]?.player ?? "Игрок вышел"}
                  </button>
                  <Lines
                    items={
                      pm.startsWith("f:")
                        ? pmMsgs.map((m, i) => ({ id: i, from: "", who: m.mine ? me.player : mates.find((f) => f.addr === pm.slice(2))?.name ?? "Друг", text: m.text, ch: "pm" as const, mine: m.mine }))
                        : lines.filter((l) => (l.ch === "pm" || l.warn === "pm") && l.from === pm.slice(2))
                    }
                    empty={mode === "chain" && pm.startsWith("f:") ? "Сообщения друзьям хранятся в блокчейне, и прочитать их может кто угодно. Не пишите ничего личного." : "Напишите первым!"}
                  />
                </>
              ) : (
                <div className="w-lines">
                  {!mates.length && !count && <p className="muted small">Пока некому писать. Добавьте друзей или дождитесь игроков на острове.</p>}
                  {Object.entries(people).map(([id, p]) => (
                    <button key={id} className="w-conv" onClick={() => setPm(`p:${id}`)}>
                      <i className="dot-on" /> {p.player} <small className="muted">сейчас на острове</small>
                    </button>
                  ))}
                  {mates.map((f) => (
                    <button key={f.addr} className="w-conv" onClick={() => setPm(`f:${f.addr}`)}>
                      👥 {f.name}
                      {f.bot && <em>бот</em>} <small className="muted">{f.last?.text ?? "напишите первым"}</small>
                    </button>
                  ))}
                </div>
              )
            ) : (
              <Lines
                items={lines.filter((l) => l.ch === tab || (l.warn ? l.warn === tab : tab === "world" && l.ch === "sys"))}
                empty={tab === "world" ? "Сообщения увидят все на острове." : "Услышат те, кто в нескольких шагах. Жители тоже отвечают."}
                onWho={(id) => id !== "me" && openCard(id)}
              />
            )}
            {(tab !== "pm" || pm) && (
              <form onSubmit={send}>
                <input ref={input} value={text} maxLength={MAX_CHAT} onChange={(e) => setText(e.target.value)} placeholder={tab === "world" ? "Всем на острове…" : tab === "near" ? "Тем, кто рядом…" : "Личное сообщение…"} aria-label="Сообщение" />
                <button className="btn btn-play small" disabled={!text.trim()} aria-label="Отправить">
                  ➤
                </button>
              </form>
            )}
            {warn && <small className="err">{warn}</small>}
          </>
        ) : (
          <button className="w-btn w-chat-btn" onClick={() => (setChatOpen(true), setUnread(0))} aria-label="Открыть чат">
            💬{unread > 0 && <i>{unread > 9 ? "9+" : unread}</i>}
          </button>
        )}
      </section>

      {/* --- действия --- */}
      <div className="w-pad">
        {emo && (
          <div className="w-emos">
            {EMOTES.map(([k, ic, label], i) => (
              <button key={k} className="w-btn" onClick={() => emote(k)} title={`${label} (${i + 1})`} aria-label={label}>
                {ic}
              </button>
            ))}
          </div>
        )}
        <button className="w-btn" onClick={() => setEmo((v) => !v)} aria-label="Эмоции" aria-expanded={emo}>
          😊
        </button>
        <button className="w-btn" onClick={() => setHelp(true)} aria-label="Управление">
          ?
        </button>
        {touch && (
          <button
            className="w-btn w-jump"
            aria-label="Прыжок"
            onPointerDown={(e) => {
              e.preventDefault();
              world.current?.jump();
            }}
            onPointerUp={() => world.current?.jumpEnd()}
            onPointerCancel={() => world.current?.jumpEnd()}
          >
            ⤒
          </button>
        )}
      </div>

      {/* --- карточка игрока --- */}
      {card && sp && (
        <div className="w-card panel" role="dialog" aria-label={card.p.player}>
          <button className="w-x" onClick={() => setCard(null)} aria-label="Закрыть">
            ✕
          </button>
          <PetSvg dna={card.p.dna} stage={card.p.stage} form={card.p.form} outfit={card.p.outfit} mood={90} size={104} />
          <div className="w-card-info">
            <b>
              {card.p.player} {card.bot ? <em>житель · бот</em> : card.p.addr && <em className="ok">✓ кошелёк</em>}
            </b>
            <span>
              {card.p.name} · {sp.name} · ур. {card.p.level}
            </span>
            {!card.bot && card.p.addr && <small className="muted">кошелёк {shortAddr(card.p.addr)}</small>}
          </div>
          <div className="w-card-acts">
            {card.bot ? (
              <button className="btn btn-play small" onClick={() => talk(card.id)}>
                💬 Поболтать
              </button>
            ) : (
              <button className="btn btn-play small" onClick={() => openPm(`p:${card.id}`)}>
                💬 Написать
              </button>
            )}
            <button className="btn btn-ghost small" onClick={() => emote("wave")}>
              👋 Помахать
            </button>
            {api && card.p.addr && card.p.addr !== api.myAddr && (!card.bot || api.kind === "demo") && !st && (
              <button
                className="btn btn-ghost small"
                disabled={busy}
                title={api.kind === "chain" ? "Транзакция: место для дружбы ≈0,02 SOL, вернутся при удалении" : ""}
                onClick={() => act("Заявка в друзья", () => api.request(card.p.addr!), loadFriends)}
              >
                ＋ В друзья
              </button>
            )}
            {api && st === "incoming" && (
              <button className="btn btn-ghost small" disabled={busy} onClick={() => act("Принять заявку", () => api.accept(card.p.addr!), loadFriends)}>
                ✓ Принять дружбу
              </button>
            )}
            {st === "outgoing" && <span className="muted small">заявка отправлена</span>}
            {st === "friend" && (
              <button className="btn btn-ghost small" onClick={() => openPm(`f:${card.p.addr}`)}>
                👥 Чат друзей
              </button>
            )}
            <button className="btn btn-ghost small" onClick={() => onTeam(asPet(card), card.p.player)} title="Копия питомца выйдет с вами в тренировочный бой">
              ⚔️ В бой 2 на 2
            </button>
            <button className="btn btn-ghost small" onClick={() => onView(asPet(card))}>
              🔍 Рассмотреть
            </button>
            {!card.bot && (
              <button className="btn btn-ghost small danger" onClick={() => block(card)} title="Исчезнет с острова и не сможет вам писать, в том числе при следующих входах">
                🚫 Заблокировать
              </button>
            )}
          </div>
        </div>
      )}

      {help && ready && (
        <div className="w-help" onClick={closeHelp}>
          <div className="panel" role="dialog" aria-label="Управление" onClick={(e) => e.stopPropagation()}>
            <h2>Как гулять</h2>
            {touch ? (
              <ul>
                <li>🕹️ Ведите пальцем в левой части экрана — идти. До края круга — бежать</li>
                <li>📍 Нажмите на землю — питомец дойдёт сам</li>
                <li>👆 Ведите справа — оглядеться, щипок — приблизить</li>
                <li>⤒ Держите дольше — прыжок выше, ещё раз в воздухе — двойной</li>
                <li>🐾 Нажмите на питомца — откроется карточка игрока</li>
              </ul>
            ) : (
              <ul>
                <li>
                  <kbd>W</kbd> <kbd>A</kbd> <kbd>S</kbd> <kbd>D</kbd> или стрелки — идти, <kbd>Shift</kbd> — бежать. Или нажмите на землю
                </li>
                <li>
                  <kbd>Пробел</kbd> — прыжок: держите дольше — выше, дважды — двойной
                </li>
                <li>
                  {ctl.mouse === "hover" ? "Просто ведите мышью — камера идёт за курсором, у края экрана поворачивает дальше." : "Ведите мышью с зажатой кнопкой — оглядеться."} Ещё можно <kbd>Q</kbd> <kbd>R</kbd>, колесо — приблизить
                </li>
                <li>
                  <kbd>E</kbd> — действие, <kbd>Enter</kbd> — чат, <kbd>M</kbd> — карта, <kbd>1</kbd>–<kbd>6</kbd> — эмоции
                </li>
                <li>🎮 Геймпад тоже работает</li>
              </ul>
            )}
            <p className="muted small">Цели: 8 золотых Глиммов, осколки, небесный сундук, 8 видов рыб, забег по огонькам и голы на лужайке.</p>
            <fieldset className="w-set">
              <legend>Настройки</legend>
              <label>
                <span>Скорость камеры</span>
                <input type="range" min={0.4} max={2} step={0.1} value={ctl.sens} onChange={(e) => setCtl({ ...ctl, sens: +e.target.value })} />
              </label>
              <label>
                <span>Перевернуть камеру по вертикали</span>
                <input type="checkbox" checked={ctl.invert} onChange={(e) => setCtl({ ...ctl, invert: e.target.checked })} />
              </label>
              {!touch && (
                <div>
                  <span>Камера мышью</span>
                  <div className="seg">
                    {(["hover", "drag"] as MouseLook[]).map((q) => (
                      <button key={q} type="button" className={ctl.mouse === q ? "on" : ""} aria-pressed={ctl.mouse === q} onClick={() => setCtl({ ...ctl, mouse: q })}>
                        {{ hover: "За курсором", drag: "С зажатой кнопкой" }[q]}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              <div>
                <span>Картинка</span>
                <div className="seg">
                  {(["auto", "high", "low"] as Quality[]).map((q) => (
                    <button key={q} type="button" className={ctl.quality === q ? "on" : ""} aria-pressed={ctl.quality === q} onClick={() => setCtl({ ...ctl, quality: q })}>
                      {{ auto: "Авто", high: "Красиво", low: "Быстро" }[q]}
                    </button>
                  ))}
                </div>
              </div>
              {gpuShort() && (
                <label>
                  <span>Видеокарта</span>
                  <small className="muted">{gpuShort()}</small>
                </label>
              )}
              {!touch && gpuKind() !== "ok" && (
                <div className="small muted">
                  <GpuSteps />
                </div>
              )}
              <div>
                <span>Кто может писать мне лично</span>
                <div className="seg">
                  {(["all", "ok", "none"] as PmFrom[]).map((q) => (
                    <button key={q} type="button" className={pmFrom === q ? "on" : ""} aria-pressed={pmFrom === q} onClick={() => setPmFrom(q)}>
                      {{ all: "Все", ok: "Только ✓", none: "Никто" }[q]}
                    </button>
                  ))}
                </div>
              </div>
              {blocks.length > 0 && (
                <div className="w-blocks">
                  <span>Заблокированы</span>
                  <div>
                    {blocks.map((b) => (
                      <button key={b.id} type="button" onClick={() => setBlocks((c) => c.filter((x) => x.id !== b.id))} aria-label={`Разблокировать: ${b.name}`}>
                        {b.name} ✕
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </fieldset>
            <button className="btn btn-play" autoFocus onClick={closeHelp}>
              Гулять!
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function Lines({ items, empty, onWho }: { items: Line[]; empty: string; onWho?: (id: string) => void }) {
  const el = useRef<HTMLDivElement>(null);
  useEffect(() => {
    el.current?.scrollTo({ top: el.current.scrollHeight });
  }, [items.length]);
  return (
    <div className="w-lines" ref={el} aria-live="polite">
      {!items.length && <p className="muted small">{empty}</p>}
      {items.map((l) =>
        l.ch === "sys" ? (
          <p key={l.id} className={l.warn ? "w-bait small" : "muted small"}>
            {l.text}
          </p>
        ) : (
          <p key={l.id} className={l.mine ? "mine" : ""}>
            <button onClick={() => onWho?.(l.from)} disabled={!onWho || l.mine}>
              {l.who}
              {l.bot && <em>бот</em>}
              {l.ok && <em className="ok" title="Кошелёк подтверждён">✓</em>}
            </button>{" "}
            {l.text}
          </p>
        ),
      )}
    </div>
  );
}

/** Джойстик появляется там, куда лёг палец. Короткое касание уходит в мир как обычный тап. */
function Joystick({ onMove, onTap }: { onMove: (x: number, y: number) => void; onTap: (x: number, y: number) => void }) {
  const [k, setK] = useState({ x: 0, y: 0 });
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const start = useRef<{ id: number; x: number; y: number; t: number; moved: number } | null>(null);
  const R = 58;
  const move = (e: React.PointerEvent) => {
    const s = start.current;
    if (!s || s.id !== e.pointerId) return;
    let x = (e.clientX - s.x) / R;
    let y = (e.clientY - s.y) / R;
    const l = Math.hypot(x, y);
    s.moved = Math.max(s.moved, l * R);
    if (l > 1) (x /= l), (y /= l);
    setK({ x, y });
    onMove(l < 0.14 ? 0 : x, l < 0.14 ? 0 : -y);
  };
  const end = (e: React.PointerEvent) => {
    const s = start.current;
    if (!s || s.id !== e.pointerId) return;
    start.current = null;
    setAt(null);
    setK({ x: 0, y: 0 });
    onMove(0, 0);
    if (e.type === "pointerup" && s.moved < 8 && performance.now() - s.t < 260) onTap(e.clientX, e.clientY);
  };
  return (
    <div
      className="w-joyzone"
      aria-hidden
      onPointerDown={(e) => {
        if (start.current) return;
        (document.activeElement as HTMLElement | null)?.blur?.();
        const b = e.currentTarget.getBoundingClientRect();
        start.current = { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now(), moved: 0 };
        e.currentTarget.setPointerCapture(e.pointerId);
        setAt({ x: e.clientX - b.left, y: e.clientY - b.top });
      }}
      onPointerMove={move}
      onPointerUp={end}
      onPointerCancel={end}
    >
      <div className={`w-joy ${at ? "on" : ""} ${Math.hypot(k.x, k.y) > 0.92 ? "run" : ""}`} style={at ? { left: at.x - 63, top: at.y - 63, bottom: "auto" } : undefined}>
        <i style={{ transform: `translate(${k.x * 38}px, ${k.y * 38}px)` }} />
      </div>
    </div>
  );
}

const MAP = 200; // половина стороны карты в метрах × 2
function MiniMap({ world, open, onToggle, onGo }: { world: React.MutableRefObject<World3D | null>; open: boolean; onToggle: () => void; onGo: (z: ZoneId) => void }) {
  const cv = useRef<HTMLCanvasElement>(null);
  const base = useMemo(() => terrainPicture(256, MAP), []);
  useEffect(() => {
    const draw = () => {
      const c = cv.current;
      const g = c?.getContext("2d");
      if (!c || !g) return;
      const S = c.width;
      g.clearRect(0, 0, S, S);
      g.drawImage(base, 0, 0, S, S);
      const w = world.current;
      if (!w) return;
      const to = (v: number) => ((v + MAP / 2) / MAP) * S;
      const go = w.raceSpot();
      if (go) {
        g.strokeStyle = "#ffc24a";
        g.lineWidth = 5;
        g.beginPath();
        g.arc(to(go.x), to(go.z), 11, 0, 7);
        g.stroke();
      }
      for (const u of w.map()) {
        if (u.kind === "mate") continue;
        g.save();
        g.translate(to(u.x), to(u.z));
        if (u.kind === "me") {
          g.rotate(-u.yaw + Math.PI);
          g.fillStyle = "#fff";
          g.strokeStyle = "#2a1658";
          g.lineWidth = 3;
          g.beginPath();
          g.moveTo(0, -13);
          g.lineTo(9, 10);
          g.lineTo(0, 5);
          g.lineTo(-9, 10);
          g.closePath();
          g.stroke();
          g.fill();
        } else {
          g.fillStyle = u.kind === "player" ? "#5ef2ff" : "#ffcf5a";
          g.strokeStyle = "rgba(20,10,50,.7)";
          g.lineWidth = 2;
          g.beginPath();
          g.arc(0, 0, u.kind === "player" ? 7 : 5, 0, 7);
          g.fill();
          g.stroke();
        }
        g.restore();
      }
    };
    draw();
    const i = setInterval(draw, 160);
    return () => clearInterval(i);
  }, [base, world, open]);
  return (
    <div className={`w-map ${open ? "open" : ""}`}>
      <button className="w-map-face" onClick={onToggle} aria-label={open ? "Закрыть карту" : "Открыть карту"} aria-expanded={open}>
        <canvas ref={cv} width={360} height={360} />
      </button>
      {open && (
        <>
          {ZONES.map((z) => (
            <button key={z.id} className="w-map-pin" style={{ left: `${((z.x + MAP / 2) / MAP) * 100}%`, top: `${((z.z + MAP / 2) / MAP) * 100}%` }} onClick={() => onGo(z.id)} title={`Перенестись: ${z.name}`}>
              <span>{z.icon}</span>
              <small>{z.name}</small>
            </button>
          ))}
          <p className="w-map-note">Нажмите на место, чтобы перенестись. 🔵 игроки · 🟡 жители</p>
        </>
      )}
    </div>
  );
}
