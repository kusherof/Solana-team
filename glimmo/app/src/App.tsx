import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAnchorWallet, useWallet } from "@solana/wallet-adapter-react";
import { WalletMultiButton } from "@solana/wallet-adapter-react-ui";
import PetSvg from "./components/PetSvg";
import Particles, { Kind, ParticlesHandle } from "./components/Particles";
import { DemoBackend } from "./game/demo";
import { ChainBackend, PROGRAM_ID, explorerAddr, explorerTx } from "./game/chain";
import {
  Backend,
  EYE_NAMES,
  FORM_NAMES,
  GameState,
  HORN_NAMES,
  MAX_CHILDREN,
  MIN_MOOD_TO_BREED,
  MIN_SATIETY_TO_BREED,
  MIN_SATIETY_TO_PLAY,
  PATTERN_NAMES,
  Params,
  Pet,
  STAGE_NAMES,
  TAIL_NAMES,
  TxResult,
  breedCost,
  breedWait,
  eggDna,
  fmtDuration,
  moodWord,
  nameOk,
  now,
  powerScore,
  rarityScore,
  rarityTier,
  related,
  stageOf,
  traits,
  withDecay,
  xpMultiplier,
  xpNeed,
} from "./game/model";
import { MARK_NAMES, SPECIES, TEMPERS, lookOf } from "./game/species";
import { sfx } from "./game/sound";
import { setSettings, showSettings, useSettings } from "./game/settings";
import { OwnServer, ServerStatus } from "./components/Server";
import SettingsWindow, { FpsMeter, SettingsButton } from "./components/Settings";
import { Cups, Starfall } from "./components/MiniGames";
import Arena, { DuelOutcome } from "./components/Arena";
import type { Ally, TeamOutcome } from "./components/TeamBattle";
import Friends from "./components/Friends";
import Gift from "./components/Gift";
import Modal from "./components/Modal";
import Market from "./components/Market";
import type { MarketApi } from "./game/market";
import { ChainSocial, DemoSocial, Friend, SocialApi, giftNote } from "./game/social";
import { CopyButton, DevnetGuide, FaucetButton, IS_MOBILE, Journey, TokensCard, solNeed } from "./components/DevnetGuide";
import { Pet3DView, has3D, use3D } from "./components/Pet3D";
import type { PetStage3D, Reaction } from "./game/stage3d";
import { ELEMENTS, makeFighter } from "./game/battle";
import type { PvpApi } from "./game/pvp";
import {
  ACCESSORIES,
  ACHIEVEMENTS,
  Extras,
  Outfit,
  QuestKind,
  Wish,
  chestReady,
  loadExtras,
  openChest,
  petSays,
  rollWish,
  saveExtras,
  track,
  unlock,
  worldEvent,
} from "./game/extras";
import { Icon, IconName } from "./components/Icon";
import titlePet1 from "./assets/title-1.webp";
import titlePet2 from "./assets/title-2.webp";
import titlePet3 from "./assets/title-3.webp";
import titlePet4 from "./assets/title-4.webp";
import viewHome from "./assets/view-home.webp";
import viewHomeM from "./assets/view-home-m.webp";
import viewColl from "./assets/view-coll.webp";
import viewCollM from "./assets/view-coll-m.webp";
import viewArena from "./assets/view-arena.webp";
import viewArenaM from "./assets/view-arena-m.webp";
import viewFriends from "./assets/view-friends.webp";
import viewFriendsM from "./assets/view-friends-m.webp";
import viewShop from "./assets/view-shop.webp";
import viewShopM from "./assets/view-shop-m.webp";
import viewBoard from "./assets/view-board.webp";
import viewBoardM from "./assets/view-board-m.webp";
import viewProfile from "./assets/view-profile.webp";
import viewProfileM from "./assets/view-profile-m.webp";

const World = lazy(() => import("./components/World"));

type Mode = "demo" | "chain";
type LogItem = { id: number; text: string; sig?: string; ok: boolean; t: number };
type Banner = { title: string; sub: string; key: number } | null;
type Float = { id: number; text: string; cls: string };
type Toast = { id: number; icon: string; title: string; sub: string };
type Comet = { id: number; top: number; dir: 1 | -1 };
type View = "title" | "world" | "home" | "collection" | "arena" | "friends" | "shop" | "board" | "profile";
/** У каждого раздела свой уголок острова на фоне. */
/** Вторая картинка — вырезка для телефона, она втрое легче. */
const VIEWS: Partial<Record<View, [string, string]>> = {
  home: [viewHome, viewHomeM],
  world: [viewArena, viewArenaM],
  collection: [viewColl, viewCollM],
  arena: [viewArena, viewArenaM],
  friends: [viewFriends, viewFriendsM],
  shop: [viewShop, viewShopM],
  board: [viewBoard, viewBoardM],
  profile: [viewProfile, viewProfileM],
};

const NAV: { id: IconName; label: string; short?: string }[] = [
  { id: "home", label: "Дом" },
  { id: "world", label: "Мир" },
  { id: "collection", label: "Коллекция", short: "Стая" },
  { id: "arena", label: "Арена" },
  { id: "friends", label: "Друзья" },
  { id: "shop", label: "Магазин", short: "Лавка" },
  { id: "board", label: "Рейтинг", short: "Топ" },
  { id: "profile", label: "Профиль", short: "Я" },
];

/** Сборка «только демо» (для ссылки с телефона): devnet открывается полной версией сайта. */
const DEMO_ONLY = import.meta.env.VITE_DEMO_ONLY === "1";
const FULL_URL: string = import.meta.env.VITE_FULL_URL || "https://kusherof.github.io/Solana-team/";

const NAMES = ["Пиксель", "Кометка", "Нори", "Бублик", "Звёздка", "Мармелад", "Фантик", "Тучка", "Шиммер", "Лучик", "Облепиха", "Неон"];
const randomName = () => NAMES[Math.floor(Math.random() * NAMES.length)];

function useTick(ms = 1000) {
  const [, set] = useState(0);
  useEffect(() => {
    const i = setInterval(() => set((x) => x + 1), ms);
    return () => clearInterval(i);
  }, [ms]);
}

function getMode(): Mode {
  if (DEMO_ONLY) return "demo";
  try {
    const saved = localStorage.getItem("glimmo-mode") as Mode | null;
    if (saved) return saved;
  } catch {
    /* пусто */
  }
  // Во встроенном браузере Phantom кошелёк уже есть: сразу открываем devnet
  try {
    return (window as any).phantom?.solana?.isPhantom && IS_MOBILE ? "chain" : "demo";
  } catch {
    return "demo";
  }
}

export default function App() {
  const wallet = useAnchorWallet();
  const { signMessage } = useWallet();
  const [mode, setMode] = useState<Mode>(getMode);
  const [state, setState] = useState<GameState | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [free, setFree] = useState(false);
  const busyRef = useRef(false);
  const [log, setLog] = useState<LogItem[]>([]);
  const [reaction, setReaction] = useState<string>("");
  const [flash, setFlash] = useState(0);
  const [banner, setBanner] = useState<Banner>(null);
  const [floats, setFloats] = useState<Float[]>([]);
  const [board, setBoard] = useState<Pet[]>([]);
  const [modal, setModal] = useState<null | "adopt" | "breed" | "rename" | "help" | "games" | "starfall" | "cups" | "wardrobe">(null);
  /** окно подарка: кого и кому дарим */
  const [gifting, setGifting] = useState<{ pet: string | null; to?: string } | null>(null);
  const [gifts, setGifts] = useState(0);
  const [shopTab, setShopTab] = useState<"shop" | "market">("shop");
  /** питомец, для которого открыто окно продажи; пустая строка — выбрать в окне */
  const [selling, setSelling] = useState<string | null>(null);
  const [viewing, setViewing] = useState<Pet | null>(null);
  const [is3D, set3D] = use3D();
  const [r3d, setR3d] = useState<{ kind: Reaction; key: number } | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [view, setView] = useState<View>(() => {
    try {
      return localStorage.getItem("glimmo-seen") ? ((localStorage.getItem("glimmo-view") as View) || "home") : "title";
    } catch {
      return "title";
    }
  });
  const [say, setSay] = useState<{ text: string; key: number } | null>(null);
  const [wish, setWish] = useState<(Wish & { pet: string; pats: number }) | null>(null);
  const [comet, setComet] = useState<Comet | null>(null);
  const wishRef = useRef(wish);
  wishRef.current = wish;
  const { sound, calm } = useSettings();
  useEffect(() => void document.documentElement.classList.toggle("calm", calm), [calm]);
  const [arenaBusy, setArenaBusy] = useState(false);
  const particles = useRef<ParticlesHandle>(null);
  useTick(1000);

  // Демо не зависит от кошелька, чтобы подключение не сбрасывало игру
  const demo = useMemo(() => new DemoBackend(), []);
  const backend: Backend | null = useMemo(() => {
    if (mode === "demo") return demo;
    return wallet && !DEMO_ONLY ? new ChainBackend(wallet, signMessage) : null;
  }, [mode, wallet, signMessage, demo]);

  // Друзья и чат: в демо — боты, в devnet — программа glimmo_social
  const demoSocial = useMemo(() => new DemoSocial(), []);
  const social: SocialApi | null = useMemo(() => {
    if (mode === "demo") return demoSocial;
    return wallet && !DEMO_ONLY ? new ChainSocial(wallet) : null;
  }, [mode, wallet, demoSocial]);
  const [socialMissing, setSocialMissing] = useState(false);
  const ready = !!state;
  useEffect(() => {
    setSocialMissing(false);
    if (!ready) return; // сначала сама игра, потом друзья
    if (social instanceof ChainSocial) social.ready().then((ok) => setSocialMissing(!ok)).catch(() => {});
  }, [social, ready]);
  const [friendList, setFriendList] = useState<Friend[]>([]);
  const [allies, setAllies] = useState<Ally[]>([]);
  const [teamMate, setTeamMate] = useState<string | null>(null);
  // Напарники для боя 2 на 2: питомцы друзей
  useEffect(() => {
    if (!social || !ready || socialMissing || (view !== "arena" && view !== "home")) return;
    let stop = false;
    social
      .friends()
      .then((fr) => {
        if (stop) return;
        setFriendList(fr);
        return Promise.all(fr.filter((f) => f.status === "friend").map((f) => social.petsOf(f.addr).then((ps) => ps.filter((p) => p.hatched).slice(0, 3).map((pet) => ({ pet, owner: f.name })))));
      })
      .then((x) => !stop && x && setAllies((cur) => {
        const got = x.flat();
        // напарник, выбранный в чате, остаётся, даже если список ещё не догрузился
        const keep = cur.filter((a) => a.pet.key === teamMate && !got.some((g) => g.pet.key === a.pet.key));
        return [...keep, ...got];
      }))
      .catch(() => {});
    return () => {
      stop = true;
    };
  }, [social, ready, socialMissing, view]);

  // Игровой слой (кристаллы, задания, гардероб) — свой для режима и кошелька
  const exKey = `glimmo-extras-${mode}-${mode === "chain" ? wallet?.publicKey.toBase58() ?? "none" : "demo"}`;
  const [ex, setEx] = useState<Extras>(() => loadExtras(exKey));
  const exRef = useRef(ex);
  exRef.current = ex;
  useEffect(() => setEx(loadExtras(exKey)), [exKey]);

  const toast = (icon: string, title: string, sub: string) => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, icon, title, sub }].slice(-3));
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), Math.max(3200, sub.length * 70));
  };
  const commit = (e: Extras) => {
    // достижения, которые проверяются по состоянию
    const checks: [string, boolean][] = [
      ["rich", e.crystals >= 100],
      ["first-win", e.wins >= 1],
      ["wins-10", e.wins >= 10],
      ["rating-1100", e.rating >= 1100],
      ["zones-7", e.world.zones.length >= 7],
      ["relics-8", e.world.relics.length >= 8],
      ["sky-chest", !!e.world.chestDay],
      ["quests-3", e.questsDone >= 3],
      ["dress", Object.values(e.outfits).some((o) => Object.values(o).some(Boolean))],
      ["full-look", Object.values(e.outfits).some((o) => Object.values(o).filter(Boolean).length >= 3)],
    ];
    for (const [id, ok] of checks) {
      if (!ok) continue;
      const r = unlock(e, id);
      e = r.e;
      if (r.got) setTimeout(() => toast(r.got!.icon, "Достижение!", r.got!.name), 400);
    }
    exRef.current = e;
    setEx(e);
    saveExtras(exKey, e);
  };
  const progress = (kind: QuestKind, amount = 1) => {
    const r = track(exRef.current, kind, amount);
    for (const q of r.done) toast("📜", "Задание выполнено", `${q.text} · заберите +${q.reward} 💎`);
    commit(r.e);
  };
  const addCrystals = (n: number, why: string) => {
    if (n <= 0) return;
    commit({ ...exRef.current, crystals: exRef.current.crystals + n });
    float(`+${n} 💎`, "f-gem", 150);
    if (why) pushLog(`${why} · +${n} 💎`, true);
  };
  const outfitOf = (key: string): Outfit | undefined => ex.outfits[key];

  useEffect(() => {
    try {
      localStorage.setItem("glimmo-mode", mode);
    } catch {
      /* пусто */
    }
  }, [mode]);

  const live = useRef(backend);
  live.current = backend;
  // чья игра сейчас на экране: режим и кошелёк
  const who = `${mode}:${mode === "chain" ? wallet?.publicKey.toBase58() ?? "" : ""}`;
  const loaded = useRef("");
  /** light — тихое обновление по таймеру: без рейтинга, а сбой сети не прячет игру. */
  const refresh = useCallback(async (light?: unknown) => {
    if (!backend) {
      setState(null);
      setLoadErr(null);
      return;
    }
    try {
      const s = await backend.load();
      if (live.current !== backend) return; // пока ждали, игрок сменил режим или кошелёк
      loaded.current = who;
      setState(s);
      setLoadErr(null);
      setSelected((cur) => (cur && s.pets.some((p) => p.key === cur) ? cur : s.pets[0]?.key ?? null));
    } catch (e: any) {
      // игра уже на экране: из-за сбоя сети не прячем её, следующее обновление всё догонит
      if (light === true || live.current !== backend || loaded.current === who) return;
      setLoadErr(e?.message ?? String(e));
      setState(null);
      return;
    }
    if (light === true) return;
    backend
      .leaderboard()
      .then(setBoard)
      .catch(() => {});
  }, [backend, who]);

  useEffect(() => {
    if (loaded.current !== who) {
      loaded.current = "";
      setLoadErr(null);
      setState(null);
    }
    refresh();
  }, [refresh]);

  // Devnet живёт и без нас: пришли SOL с крана, друг походил в дуэли. Обновляемся сами
  useEffect(() => {
    if (mode !== "chain" || !backend) return;
    const pull = () => !document.hidden && !busyRef.current && refresh(true);
    const i = setInterval(pull, 15000);
    document.addEventListener("visibilitychange", pull);
    window.addEventListener("focus", pull);
    return () => {
      clearInterval(i);
      document.removeEventListener("visibilitychange", pull);
      window.removeEventListener("focus", pull);
    };
  }, [mode, backend, refresh]);

  const params = state?.params;
  const tick3 = Math.floor(Date.now() / 3000);
  const pets = useMemo(() => (state && params ? state.pets.map((p) => withDecay(p, params)) : []), [state, params, tick3]);
  const pet = pets.find((p) => p.key === selected) ?? null;

  const pushLog = (text: string, ok: boolean, sig?: string) =>
    setLog((l) => [{ id: Date.now() + Math.random(), text, ok, sig, t: now() }, ...l].slice(0, 30));

  const float = (text: string, cls: string, delay = 0) => {
    const id = Date.now() + Math.random();
    setTimeout(() => setFloats((f) => [...f, { id, text, cls }]), delay);
    setTimeout(() => setFloats((f) => f.filter((x) => x.id !== id)), delay + 1600);
  };

  const react = (cls: string, kind?: Kind) => {
    const k3 = ({ "react-feed": "feed", "react-play": "play", "react-pat": "pat", "react-no": "no" } as Record<string, Reaction>)[cls];
    if (k3) setR3d({ kind: k3, key: Date.now() });
    setReaction("");
    requestAnimationFrame(() => setReaction(cls));
    if (kind) particles.current?.burst(kind);
    setTimeout(() => setReaction(""), 900);
  };

  /** noSign — бесплатное действие: Phantom не открывается, просить подпись не нужно. */
  async function act(label: string, f: () => Promise<TxResult>, after?: (r: TxResult, before: Pet | null) => void, noSign = false) {
    if (!backend || busyRef.current) return;
    busyRef.current = true;
    setFree(noSign);
    setBusy(label);
    const before = pet;
    try {
      const r = await f();
      pushLog(label + (r.message ? ` · ${r.message}` : ""), true, r.sig);
      await refresh();
      if (r.newPetKey) setSelected(r.newPetKey);
      after?.(r, before);
    } catch (e: any) {
      sfx.error();
      pushLog(`${label}: ${e?.message ?? e}`, false);
      toast("⚠️", label, String(e?.message ?? e));
      react("react-no");
      await refresh();
    } finally {
      busyRef.current = false;
      setBusy(null);
    }
  }

  // Рост уровня, эволюция и вылупление
  const prevPet = useRef<Pet | null>(null);
  useEffect(() => {
    const p = prevPet.current;
    if (pet && params && p && p.key === pet.key) {
      if (!p.hatched && pet.hatched) {
        sfx.hatch();
        setFlash(Date.now());
        particles.current?.burst("confetti");
        const tr = traits(pet.dna);
        const tier = rarityTier(rarityScore(pet.dna));
        setBanner({ title: tr.shiny ? "✦ Сияющий!" : "Вылупился!", sub: `${pet.name} · ${tier.name}`, key: Date.now() });
      } else if (pet.level > p.level) {
        const sb = stageOf(p, params);
        const sa = stageOf(pet, params);
        sfx.level();
        setR3d({ kind: "level", key: Date.now() });
        particles.current?.burst("stars");
        setBanner(
          sa !== sb
            ? {
                title: "Эволюция!",
                sub: sa === 3 && pet.form ? `${pet.name}: ${FORM_NAMES[pet.form].toLowerCase()}` : `${pet.name} теперь ${STAGE_NAMES[sa].toLowerCase()}`,
                key: Date.now(),
              }
            : { title: `Уровень ${pet.level}`, sub: `${pet.name} стал сильнее`, key: Date.now() }
        );
      }
      if (pet.streak > p.streak && pet.streak > 1) float(`🔥 серия ${pet.streak}`, "f-streak", 500);
    }
    prevPet.current = pet;
  }, [pet?.key, pet?.level, pet?.hatched, pet?.streak]);

  useEffect(() => {
    if (!banner) return;
    const t = setTimeout(() => setBanner(null), 2600);
    return () => clearTimeout(t);
  }, [banner]);

  // Грустный питомец иногда «засыпает»
  useEffect(() => {
    if (!pet?.hatched || pet.mood >= 25) return;
    const i = setInterval(() => particles.current?.burst("zzz"), 4000);
    return () => clearInterval(i);
  }, [pet?.key, pet?.hatched, (pet?.mood ?? 100) < 25]);

  // Живая сцена: падающие звёзды, желания и реплики
  const quiet = !modal && !!pet?.hatched;
  useEffect(() => {
    if (!quiet) return;
    const i = setInterval(() => {
      if (Math.random() < 0.55) setComet({ id: Date.now(), top: 10 + Math.random() * 40, dir: Math.random() < 0.5 ? 1 : -1 });
    }, 7000);
    return () => clearInterval(i);
  }, [quiet]);
  useEffect(() => {
    if (!comet) return;
    const t = setTimeout(() => setComet(null), 5600);
    return () => clearTimeout(t);
  }, [comet]);
  useEffect(() => {
    if (!quiet || !pet) return;
    const i = setInterval(() => {
      const r = Math.random();
      if (r < 0.35) setWish((w) => (w && now() < w.until ? w : { ...rollWish(now()), pet: pet.key, pats: 0 }));
      else if (r < 0.7) setSay({ text: petSays(pet, pet.name), key: Date.now() });
    }, 11000);
    return () => clearInterval(i);
  }, [quiet, pet?.key]);
  // Питомец здоровается, когда его выбирают
  useEffect(() => {
    if (!pet?.hatched) return;
    const t = setTimeout(() => setSay({ text: petSays(pet, pet.name), key: Date.now() }), 700);
    return () => clearTimeout(t);
  }, [pet?.key]);
  useEffect(() => {
    if (!say) return;
    const t = setTimeout(() => setSay(null), 2600);
    return () => clearTimeout(t);
  }, [say]);
  const catchComet = () => {
    setComet(null);
    sfx.coin();
    particles.current?.burst("stars");
    addCrystals(3 + Math.floor(Math.random() * 4), "Поймана падающая звезда");
    progress("catch");
  };

  const t = now();
  const foodReady = state && params ? state.hasPlayer && (!state.lastFoodClaim || t - state.lastFoodClaim >= params.foodCooldown) : false;
  const foodLeft = state && params && state.lastFoodClaim ? Math.max(0, params.foodCooldown - (t - state.lastFoodClaim)) : 0;
  const stage = pet && params ? stageOf(pet, params) : 0;
  const eggProgress = pet && !pet.hatched ? Math.min(1, (t - pet.bornAt) / Math.max(1, pet.hatchAt - pet.bornAt)) : 0;
  const playLeft = pet && params && pet.lastPlay ? Math.max(0, params.playCooldown - (t - pet.lastPlay)) : 0;
  const adults = params ? pets.filter((p) => stageOf(p, params) === 3) : [];
  const chainBusy = mode === "chain" ? ": подпишите транзакцию…" : "…";

  const feed = (p: Pet, n: number) =>
    act(n > 1 ? "Пир" : "Покормить", () => backend!.feed(p, n), (r) => {
      sfx.feed();
      progress("feed");
      fulfil("feed", p.key);
      react("react-feed", "crumbs");
      const m = r.message?.match(/\+(\d+) сытости · \+(\d+) опыта/);
      if (m) {
        float(`+${m[1]} 🍖`, "f-food");
        float(`+${m[2]} XP`, "f-xp", 250);
      }
    });
  const claimFood = () =>
    act("Кормушка", () => backend!.claimFood(), () => {
      sfx.coin();
      float(`+${params?.foodPerClaim ?? ""} 🍖`, "f-food");
      progress("food");
    }, true);
  const play = (p: Pet, label = "Играть") =>
    act(label, () => backend!.play(p), (r) => {
      sfx.play();
      progress("play");
      fulfil("play", p.key);
      react("react-play", "hearts");
      const m = r.message?.match(/\+(\d+) опыта/);
      if (m) float(`+${m[1]} XP`, "f-xp");
    }, true);
  const pat = () => {
    if (!pet?.hatched) return;
    sfx.pat();
    react("react-pat", "hearts");
    progress("pat");
    setSay({ text: petSays(pet, pet.name), key: Date.now() });
    if (wish && wish.kind === "pat" && wish.pet === pet.key) {
      if (wish.pats + 1 >= 3) fulfil("pat", pet.key);
      else setWish({ ...wish, pats: wish.pats + 1 });
    }
  };
  // Желание питомца: выполнили вовремя — бонус
  function fulfil(kind: Wish["kind"], key: string) {
    const w = wishRef.current;
    if (!w || w.kind !== kind || w.pet !== key || now() > w.until) return;
    wishRef.current = null;
    setWish(null);
    addCrystals(8, "Желание исполнено");
    toast("💝", "Желание исполнено!", "+8 💎");
    particles.current?.burst("hearts");
  }
  const gift = (p: Pet, to: string, name: string, friend: boolean) => {
    setGifting(null);
    act(
      "Подарок",
      async () => {
        const note = friend && social?.noteIx ? await social.noteIx(to, giftNote(p.name)).catch(() => undefined) : undefined;
        const r = await backend!.gift(p, to, note);
        return { ...r, message: `${p.name} → ${name}` };
      },
      () => {
        social?.receive?.(to, p);
        sfx.chest();
        particles.current?.burst("hearts");
        toast("🎁", "Подарок отправлен", `${p.name} теперь живёт у игрока ${name}`);
        setGifts((n) => n + 1);
      }
    );
  };
  const buyAcc = (id: string, p: Pet) => {
    const a = ACCESSORIES.find((x) => x.id === id)!;
    if (ex.crystals < a.price || ex.owned.includes(id)) return;
    sfx.coin();
    const outfit = { ...(ex.outfits[p.key] ?? {}), [a.slot]: id };
    commit({ ...ex, crystals: ex.crystals - a.price, owned: [...ex.owned, id], outfits: { ...ex.outfits, [p.key]: outfit } });
    pushLog(`Куплено: ${a.name} · −${a.price} 💎`, true);
    fulfil("dress", p.key);
  };
  const wearAcc = (id: string, p: Pet) => {
    const a = ACCESSORIES.find((x) => x.id === id)!;
    const cur = ex.outfits[p.key] ?? {};
    const outfit = { ...cur, [a.slot]: cur[a.slot] === id ? undefined : id };
    sfx.click();
    commit({ ...ex, outfits: { ...ex.outfits, [p.key]: outfit } });
    if (outfit[a.slot]) fulfil("dress", p.key);
  };
  const claimQuest = (id: string) => {
    const q = ex.quests.find((x) => x.id === id);
    if (!q || q.claimed || q.progress < q.goal) return;
    sfx.coin();
    commit({ ...ex, crystals: ex.crystals + q.reward, questsDone: ex.questsDone + 1, quests: ex.quests.map((x) => (x.id === id ? { ...x, claimed: true } : x)) });
    pushLog(`Задание «${q.text}» · +${q.reward} 💎`, true);
  };
  const chest = () => {
    const r = openChest(ex);
    sfx.chest();
    particles.current?.burst("confetti");
    commit(r.e);
    toast("🎁", "Сундук дня", `+${r.reward} 💎 · серия ${r.e.chestStreak}`);
    pushLog(`Сундук дня · +${r.reward} 💎`, true);
  };
  const go = (v: View) => {
    sfx.click();
    setView(v);
    try {
      localStorage.setItem("glimmo-view", v);
    } catch {
      /* пусто */
    }
    window.scrollTo({ top: 0 });
  };
  const canPlay = !!pet && !!params && pet.hatched && pet.satiety >= MIN_SATIETY_TO_PLAY && playLeft <= 0;
  // Находки в открытом мире: возвращает, сколько кристаллов досталось
  const worldGain = (ev: Parameters<typeof worldEvent>[1]): number => {
    const r = worldEvent(exRef.current, ev);
    for (const q of r.done) toast("📜", "Задание выполнено", `${q.text} · заберите +${q.reward} 💎`);
    commit(r.e);
    if (r.gems > 1) pushLog(`Открытый мир · +${r.gems} 💎`, true);
    return r.gems;
  };
  // Питомец друга или прохожего становится напарником на арене
  const takeToTeam = (pet: Pet, owner: string) => {
    setAllies((cur) => (cur.some((a) => a.pet.key === pet.key) ? cur : [{ pet, owner }, ...cur]));
    setTeamMate(pet.key);
    try {
      localStorage.setItem("glimmo-arena-tab", "team");
    } catch {
      /* пусто */
    }
    go("arena");
  };
  // Итог мини-игры: кристаллы сразу, а опыт и настроение — обычной транзакцией play
  const finishGame = (game: "starfall" | "cups", score: number, lost = false) => {
    setModal(null);
    if (!pet) return;
    let e = exRef.current;
    const got = (id: string) => {
      const r = unlock(e, id);
      e = r.e;
      if (r.got) setTimeout(() => toast(r.got!.icon, "Достижение!", r.got!.name), 600);
    };
    got("first-game");
    let reward = 0;
    if (game === "starfall") {
      reward = 2 + Math.floor(score / 2);
      if (score >= 30) got("star-30");
      if (score >= 60) got("star-60");
      e = { ...e, bestStarfall: Math.max(e.bestStarfall, score) };
      e = track(e, "starfall").e;
      const r = track(e, "starScore", score);
      e = r.e;
      for (const q of r.done) toast("📜", "Задание выполнено", q.text);
    } else {
      reward = score * 6;
      const streak = lost ? 0 : e.cupsStreak + score;
      if (streak >= 3) got("cups-3");
      e = { ...e, cupsStreak: streak };
      if (score > 0) {
        const r = track(e, "cups", score);
        e = r.e;
        for (const q of r.done) toast("📜", "Задание выполнено", q.text);
      }
    }
    commit(e);
    addCrystals(reward, game === "starfall" ? `Звездопад: ${score} очков` : `Где звёздочка: угадано ${score}`);
    if (canPlay) play(pet, game === "starfall" ? "Звездопад" : "Где звёздочка");
    else particles.current?.burst("stars");
  };

  // Итог дуэли: рейтинг, кристаллы, задания и достижения
  const finishDuel = (o: DuelOutcome) => {
    let e = exRef.current;
    e = { ...e, rating: o.rating, wins: e.wins + (o.result === 0 ? 1 : 0), losses: e.losses + (o.result === 1 ? 1 : 0) };
    if (o.result === 0 && o.bot === 2) {
      const r = unlock(e, "champ");
      e = r.e;
      if (r.got) setTimeout(() => toast(r.got!.icon, "Достижение!", r.got!.name), 600);
    }
    for (const k of o.result === 0 ? (["duel", "duelWin"] as const) : (["duel"] as const)) {
      const r = track(e, k);
      e = r.e;
      for (const q of r.done) toast("📜", "Задание выполнено", `${q.text} · заберите +${q.reward} 💎`);
    }
    e = { ...e, crystals: e.crystals + o.reward };
    commit(e);
    pushLog(`Арена: ${o.result === 0 ? "победа" : o.result === 1 ? "поражение" : "ничья"} против ${o.foe} · +${o.reward} 💎`, o.result !== 1);
  };

  // Бой 2 на 2: та же награда и рейтинг тренировок, что у дуэли
  const finishTeam = (o: TeamOutcome) => finishDuel({ petKey: "", result: o.result, bot: o.bot, rating: o.rating, reward: o.reward, foe: o.foe });
  const incoming = friendList.filter((f) => f.status === "incoming").length;

  return (
    <div className={`app mode-${mode} ${arenaBusy && view === "arena" ? "in-battle" : ""}`}>
      {VIEWS[view] && <div key={view} className={`backdrop b-${view}`} style={{ "--wide": `url(${VIEWS[view][0]})`, "--tall": `url(${VIEWS[view][1]})` } as React.CSSProperties} aria-hidden />}
      <header className="topbar">
        <button className="logo" onClick={() => go("title")} title="Главный экран">
          <span className="logo-mark">◉</span>GLIMMO
          <small>питомцы на Solana</small>
        </button>
        <div className="mode-switch" role="tablist" aria-label="Режим игры">
          <button role="tab" aria-selected={mode === "demo"} className={mode === "demo" ? "on" : ""} onClick={() => setMode("demo")}>
            Демо
          </button>
          <button role="tab" aria-selected={mode === "chain"} className={mode === "chain" ? "on" : ""} onClick={() => setMode("chain")}>
            Devnet
          </button>
        </div>
        <div className="chips">
          {state && (
            <>
              <span className="chip" title="Баланс SOL">
                ◎ {state.sol.toFixed(3)}
              </span>
              <span className="chip chip-food" title="Еда FOOD (SPL-токен)">
                🍖 {state.food}
              </span>
              <span className="chip chip-gem" title="Кристаллы: награды за мини-игры и задания">
                💎 {ex.crystals}
              </span>
            </>
          )}
          <button className="chip chip-btn" title="Как играть" aria-label="Как играть" onClick={() => setModal("help")}>
            ?
          </button>
          <button
            className="chip chip-btn"
            title="Звук"
            aria-label={sound ? "Выключить звук" : "Включить звук"}
            onClick={() => setSettings({ sound: !sound })}
          >
            {sound ? "🔊" : "🔇"}
          </button>
          <SettingsButton />
          {mode === "chain" && !DEMO_ONLY && wallet && <WalletMultiButton />}
        </div>
      </header>

      {view !== "title" && (
        <nav className="nav" aria-label="Разделы">
          {NAV.map((n) => (
            <button key={n.id} className={view === n.id ? "on" : ""} onClick={() => go(n.id)} aria-label={n.label} aria-current={view === n.id ? "page" : undefined}>
              <Icon name={n.id} />
              <span className="nav-label">{n.label}</span>
              <span className="nav-short" aria-hidden>
                {n.short ?? n.label}
              </span>
              {n.id === "home" && quietBadge(ex, pets, t) && <i className="nav-dot" />}
              {n.id === "friends" && incoming > 0 && <i className="nav-dot" />}
            </button>
          ))}
        </nav>
      )}

      {view === "title" && (
        <TitleScreen
          totalPets={state?.totalPets ?? 0}
          maxGen={Math.max(0, ...board.map((p) => p.generation))}
          myPets={pets}
          outfits={ex.outfits}
          onPlay={() => {
            try {
              localStorage.setItem("glimmo-seen", "1");
            } catch {
              /* пусто */
            }
            go("home");
          }}
          onWallet={() => {
            try {
              localStorage.setItem("glimmo-seen", "1");
            } catch {
              /* пусто */
            }
            setMode("chain");
            go("home");
          }}
          onSection={(v) => {
            try {
              localStorage.setItem("glimmo-seen", "1");
            } catch {
              /* пусто */
            }
            go(v);
          }}
        />
      )}

      {view !== "title" && mode === "chain" && (!wallet || DEMO_ONLY) && (
        <DevnetGuide demoOnly={DEMO_ONLY} fullUrl={FULL_URL} onDemo={() => setMode("demo")} />
      )}
      {view === "home" && mode === "chain" && wallet && state && params && !pets.length && state.sol < solNeed(params.eggPrice) && (
        <DevnetGuide
          demoOnly={false}
          fullUrl={FULL_URL}
          wallet={wallet.publicKey.toBase58()}
          sol={state.sol}
          eggPrice={params.eggPrice}
          busy={busy !== null}
          onAirdrop={() => act("Тестовые SOL", () => (backend as ChainBackend).airdrop())}
          onDemo={() => setMode("demo")}
        />
      )}
      {view !== "title" && mode === "chain" && wallet && state && params && pets.length > 0 && state.sol < 0.06 && (
        <div className="panel sol-tip">
          <span>
            ◎ На кошельке мало тестовых SOL: яйцо стоит {(params.eggPrice / 1e9).toFixed(2)} SOL, плюс комиссии и место в блокчейне. Тестовые SOL бесплатные.
          </span>
          <div className="row-center">
            <button className="btn btn-play small" disabled={busy !== null} onClick={() => act("Тестовые SOL", () => (backend as ChainBackend).airdrop())}>
              Получить SOL
            </button>
            <FaucetButton wallet={wallet.publicKey.toBase58()} />
          </div>
        </div>
      )}
      {view === "home" && mode === "chain" && wallet && state && params && (pets.length > 0 || state.sol >= solNeed(params.eggPrice)) && (
        <Journey
          state={state}
          pets={pets}
          params={params}
          wallet={wallet.publicKey.toBase58()}
          busy={busy !== null}
          onAirdrop={() => act("Тестовые SOL", () => (backend as ChainBackend).airdrop())}
          onAdopt={() => setModal("adopt")}
          onHatch={(p) => {
            setSelected(p.key);
            act("Вылупить", () => backend!.hatch(p));
          }}
          onClaim={claimFood}
          onFeed={(p) => {
            setSelected(p.key);
            feed(p, 1);
          }}
          onGo={go}
        />
      )}
      {view !== "title" && loadErr && (
        <div className="hero">
          <h1>{loadErr.includes("не создана") ? "Devnet-версия ещё запускается" : "Не получилось загрузить игру"}</h1>
          <p>
            {loadErr.includes("не создана")
              ? "Программа Glimmo пока не опубликована в devnet. Пока можно играть в демо: там всё то же самое, только без кошелька."
              : loadErr}
          </p>
          {!loadErr.includes("не создана") && <Retry onRetry={() => refresh(true)} />}
          {mode === "chain" && !loadErr.includes("не создана") && (
            <>
              <ServerStatus />
              <OwnServer />
            </>
          )}
          <div className="row-center">
            <button className="btn" onClick={refresh}>
              Повторить
            </button>
            <button className="btn btn-play" onClick={() => setMode("demo")}>
              Играть в демо
            </button>
          </div>
        </div>
      )}

      {view !== "title" && mode === "chain" && wallet && !DEMO_ONLY && !state && !loadErr && <Connecting onDemo={() => setMode("demo")} />}

      {state && params && view === "world" && (
        <Suspense fallback={<p className="view muted">Загружаю мир…</p>}>
          <World
            pets={pets}
            params={params}
            selected={selected}
            outfits={ex.outfits}
            ex={ex}
            mode={mode}
            api={socialMissing ? null : social}
            busy={busy !== null}
            act={act}
            onEvent={worldGain}
            onTalk={() => progress("chat")}
            onExit={go}
            onTeam={takeToTeam}
            onView={setViewing}
          />
        </Suspense>
      )}
      {view !== "title" && state && params && view === "collection" && (
        <CollectionView
          pets={pets}
          params={params}
          selected={selected}
          outfits={ex.outfits}
          onSelect={setSelected}
          onCare={(k) => {
            setSelected(k);
            go("home");
          }}
          onAdopt={() => setModal("adopt")}
          onView={setViewing}
          is3D={is3D}
        />
      )}
      {view !== "title" && state && params && view === "friends" && (
        <Friends
          api={social}
          missing={socialMissing}
          params={params}
          busy={busy !== null}
          act={act}
          onFriends={setFriendList}
          onView={setViewing}
          onDemo={() => setMode("demo")}
          onTeam={takeToTeam}
          onGift={(to) => setGifting({ pet: selected, to })}
          gifts={gifts}
        />
      )}
      {view !== "title" && state && params && view === "shop" && (
        <div className="view shop-tabs">
          <div className="filters" role="tablist" aria-label="Магазин и рынок">
            <button role="tab" aria-selected={shopTab === "shop"} className={shopTab === "shop" ? "on" : ""} onClick={() => setShopTab("shop")}>
              🥚 Лавка
            </button>
            <button role="tab" aria-selected={shopTab === "market"} className={shopTab === "market" ? "on" : ""} onClick={() => setShopTab("market")}>
              🏷️ Рынок питомцев
            </button>
          </div>
        </div>
      )}
      {view !== "title" && state && params && view === "shop" && shopTab === "market" && (
        <Market
          key={who}
          api={backend as unknown as MarketApi}
          chain={mode === "chain"}
          pets={pets}
          params={params}
          outfits={ex.outfits}
          sol={state.sol}
          busy={busy !== null}
          act={act}
          selling={selling}
          onSelling={setSelling}
          onView={setViewing}
          onDemo={() => setMode("demo")}
          onSold={(l) => {
            sfx.coin();
            toast("💰", "Питомец продан!", `${l.pet.name}: +${l.price / 1e9} SOL`);
            pushLog(`Продан ${l.pet.name} · +${l.price / 1e9} SOL`, true);
            refresh(true);
          }}
          onBought={(l) => {
            sfx.chest();
            toast("🎉", "Питомец ваш!", `${l.pet.name} ждёт вас дома`);
          }}
        />
      )}
      {view !== "title" && state && params && view === "shop" && shopTab === "shop" && (
        <ShopView
          pet={pet && pet.hatched ? pet : pets.find((p) => p.hatched) ?? null}
          params={params}
          ex={ex}
          sol={state.sol}
          onAdopt={() => setModal("adopt")}
          onChest={chest}
          onBuy={buyAcc}
          onWear={wearAcc}
        />
      )}
      {view !== "title" && state && params && view === "board" && (
        <BoardView board={board} mine={new Set(pets.map((p) => p.key))} outfits={ex.outfits} onPick={(k) => setViewing(board.find((p) => p.key === k) ?? null)} />
      )}
      {view !== "title" && state && params && view === "profile" && (
        <ProfileView
          ex={ex}
          pets={pets}
          params={params}
          mode={mode}
          wallet={wallet?.publicKey.toBase58()}
          sol={state.sol}
          food={state.food}
        />
      )}
      {view !== "title" && state && params && view === "arena" && (
        <Arena pets={pets} params={params} outfits={ex.outfits} board={board} rating={ex.rating} wins={ex.wins} losses={ex.losses} onFinish={finishDuel} onBusy={setArenaBusy} pvp={backend as unknown as PvpApi} food={state.food} act={act} allies={allies} onTeamFinish={finishTeam} teamMate={teamMate} />
      )}
      {view !== "title" && state && params && view === "home" && (
        <main className="layout">
          {/* --- Стая --- */}
          <aside className="panel flock">
            <h2>
              Моя стая <span className="muted">{pets.length}</span>
            </h2>
            <div className="flock-list">
              {pets.map((p) => {
                const s = stageOf(p, params);
                const ready = !p.hatched && t >= p.hatchAt;
                return (
                  <button
                    key={p.key}
                    className={`pet-card ${p.key === selected ? "sel" : ""} ${ready ? "ready" : ""}`}
                    onClick={() => {
                      sfx.click();
                      setSelected(p.key);
                    }}
                  >
                    <PetSvg dna={p.hatched ? p.dna : eggDna(p)} stage={s} satiety={p.satiety} mood={p.mood} form={p.form} outfit={outfitOf(p.key)} eggProgress={Math.min(1, (t - p.bornAt) / Math.max(1, p.hatchAt - p.bornAt))} size={64} />
                    <div className="pet-card-info">
                      <b>{p.name}</b>
                      <span className="muted">
                        {s === 0 ? (ready ? "готов вылупиться!" : `яйцо · ${fmtDuration(p.hatchAt - t)}`) : `ур. ${p.level} · ${STAGE_NAMES[s]}`}
                      </span>
                      {s > 0 && (
                        <div className="mini-bars">
                          <i style={{ width: `${p.satiety}%` }} className="b-sat" />
                          <i style={{ width: `${p.mood}%` }} className="b-mood" />
                        </div>
                      )}
                    </div>
                    {p.hatched && traits(p.dna).shiny && <span className="shiny-tag">✦</span>}
                  </button>
                );
              })}
              <button className="pet-card adopt" onClick={() => setModal("adopt")}>
                <span className="adopt-egg">🥚</span>
                <div className="pet-card-info">
                  <b>Новое яйцо</b>
                  <span className="muted">{params.eggPrice / 1e9} SOL · NFT Token-2022</span>
                </div>
              </button>
            </div>
          </aside>

          {/* --- Сцена --- */}
          <section className="stage-panel">
            {!pet ? (
              <div className="empty">
                <h1>Здесь пока пусто</h1>
                <p>Купите первое яйцо — из него вылупится уникальный Глимм со своей ДНК.</p>
                <button className="btn btn-big" onClick={() => setModal("adopt")}>
                  🥚 Купить яйцо
                </button>
              </div>
            ) : (
              <>
                <div className="stage-head">
                  <button className="pet-name" disabled={!pet.hatched} onClick={() => setModal("rename")} title={pet.hatched ? "Переименовать" : ""}>
                    {pet.name} {pet.hatched && <span className="pencil">✎</span>}
                  </button>
                  <div className="badges">
                    {pet.hatched && (
                      <button className="badge badge-btn" onClick={() => setViewing(pet)}>
                        🔍 Рассмотреть
                      </button>
                    )}
                    {pet.hatched && (
                      <button className="badge badge-btn" onClick={() => setModal("wardrobe")}>
                        👗 Гардероб
                      </button>
                    )}
                    {pet.hatched && (
                      <button className="badge badge-btn" disabled={!!busy} onClick={() => setGifting({ pet: pet.key })}>
                        🎁 Подарить
                      </button>
                    )}
                    {pet.hatched && (
                      <button
                        className="badge badge-btn"
                        disabled={!!busy}
                        onClick={() => {
                          setShopTab("market");
                          setSelling(pet.key);
                          go("shop");
                        }}
                      >
                        🏷️ Продать
                      </button>
                    )}
                    <span className={`badge stage-${stage}`}>{STAGE_NAMES[stage]}</span>
                    {pet.hatched && <span className="badge">ур. {pet.level}</span>}
                    <span className="badge">пок. {pet.generation}</span>
                    {pet.hatched && <RarityBadge dna={pet.dna} />}
                    {pet.form > 0 && <span className={`badge form-${pet.form}`}>{FORM_NAMES[pet.form]}</span>}
                  </div>
                </div>

                <div className={`stage stage-s${stage} ${reaction} ${flash && Date.now() - flash < 1200 ? "flash" : ""}`}>
                  <div className="stage-floor" />
                  {pet.hatched && (
                    <div className="care-chips">
                      <span className="care-chip" title="Дней заботы подряд">🔥 {pet.streak}</span>
                      <span className="care-chip" title="Привязанность (растёт, если заходить каждый день)">💞 {pet.bond}</span>
                      <span className="care-chip" title="Множитель опыта: настроение и серия">×{(xpMultiplier(pet) / 100).toFixed(2)}</span>
                    </div>
                  )}
                  {pet.hatched && is3D ? (
                    <div className="pet-holder pet-holder-3d">
                      <Pet3DView dna={pet.dna} stage={stage} form={pet.form} outfit={outfitOf(pet.key)} sleepy={pet.mood < 25} onTap={pat} reaction={r3d} say={say} label={`${pet.name}: нажмите, чтобы погладить`} />
                    </div>
                  ) : (
                    <button className={`pet-holder ${!pet.hatched ? "is-egg" : ""}`} onClick={pat} disabled={!pet.hatched} aria-label={pet.hatched ? `Погладить ${pet.name}` : "Яйцо"}>
                      <PetSvg dna={pet.hatched ? pet.dna : eggDna(pet)} stage={stage} satiety={pet.satiety} mood={pet.mood} form={pet.form} outfit={outfitOf(pet.key)} eggProgress={eggProgress} size={330} />
                    </button>
                  )}
                  {pet.hatched && <div className="pat-hint">{is3D ? "нажмите — погладить, ведите пальцем — повернуть" : "нажмите, чтобы погладить"}</div>}
                  {pet.hatched && has3D() && (
                    <div className="stage-tools">
                      <button className="care-chip" onClick={() => set3D(!is3D)} title="Переключить вид">
                        {is3D ? "🖼 2D" : "🧊 3D"}
                      </button>
                      <button className="care-chip" onClick={() => setViewing(pet)} title="Рассмотреть поближе">
                        🔍
                      </button>
                    </div>
                  )}
                  {say && (
                    <div className="say" key={say.key}>
                      {say.text}
                    </div>
                  )}
                  {comet && (
                    <button className={`comet ${comet.dir < 0 ? "rtl" : ""}`} key={comet.id} style={{ top: `${comet.top}%` }} onClick={catchComet} aria-label="Поймать падающую звезду">
                      ⭐
                    </button>
                  )}
                  <Particles ref={particles} />
                  <div className="floats" aria-hidden>
                    {floats.map((f) => (
                      <span key={f.id} className={`float-num ${f.cls}`}>
                        {f.text}
                      </span>
                    ))}
                  </div>
                  <div className={`mood-bubble ${wish && wish.pet === pet.key && t < wish.until ? "wish" : ""}`}>
                    {wish && wish.pet === pet.key && t < wish.until ? (
                      <>
                        💭 {wish.text} <small>{wish.until - t} с</small>
                      </>
                    ) : (
                      moodWord(pet)
                    )}
                  </div>
                  {banner && (
                    <div className="banner-slot" role="status">
                      <div className="banner" key={banner.key}>
                        <b>{banner.title}</b>
                        <span>{banner.sub}</span>
                      </div>
                    </div>
                  )}
                </div>

                {pet.hatched ? (
                  <>
                    <div className="stats">
                      <Stat label="Сытость" icon="🍖" value={pet.satiety} cls="sat" />
                      <Stat label="Настроение" icon="💜" value={pet.mood} cls="mood" />
                      <div className="xp">
                        <div className="xp-level">{pet.level}</div>
                        <div className="xp-bar">
                          <i style={{ width: `${Math.min(100, (pet.xp / xpNeed(pet, params)) * 100)}%` }} />
                          <span>
                            опыт {pet.xp} / {xpNeed(pet, params)}
                            {stage < 3 && ` · взрослый на ур. ${params.adultLevel}`}
                          </span>
                        </div>
                      </div>
                    </div>
                    <div className="actions">
                      <button className="btn btn-feed" disabled={!!busy || state.food < 1 || pet.satiety >= 100} onClick={() => feed(pet, 1)}>
                        🍖 Покормить <small>1 FOOD</small>
                      </button>
                      <button className="btn btn-feed" disabled={!!busy || state.food < 1 || pet.satiety >= 100} onClick={() => feed(pet, 3)} title="Съест столько, сколько влезет (до 3)">
                        🍱 Пир <small>до 3 FOOD</small>
                      </button>
                      <button className="btn btn-play" disabled={!!busy} onClick={() => setModal("games")}>
                        🎮 Играть {playLeft > 0 ? <small>опыт через {fmtDuration(playLeft)}</small> : <small>мини-игры</small>}
                      </button>
                      <button className="btn btn-breed" disabled={!!busy || adults.length < 2} onClick={() => setModal("breed")} title={adults.length < 2 ? "Нужны два взрослых питомца" : ""}>
                        🧬 Скрестить
                      </button>
                    </div>
                    <p className="hint">{hintFor(pet, params, state.food)}</p>
                  </>
                ) : (
                  <div className="egg-panel">
                    {t >= pet.hatchAt ? (
                      <button className="btn btn-big btn-hatch" disabled={!!busy} onClick={() => act("Вылупить", () => backend!.hatch(pet))}>
                        🐣 Вылупить!
                      </button>
                    ) : (
                      <>
                        <div className="egg-timer">{fmtDuration(pet.hatchAt - t)}</div>
                        <div className="xp-bar">
                          <i style={{ width: `${eggProgress * 100}%` }} />
                          <span>яйцо греется…</span>
                        </div>
                      </>
                    )}
                    {pet.luckyUntil !== undefined && <EggLuck ready={t >= pet.hatchAt} left={pet.luckyUntil - t} />}
                  </div>
                )}
                {busy && (
                  <div className="busy" role="status">
                    ⏳ {busy}
                    {chainBusy}
                  </div>
                )}
              </>
            )}
          </section>

          {/* --- Правая колонка --- */}
          <aside className="side">
            <div className="panel feeder">
              <h2>Кормушка</h2>
              <p className="muted">
                Раз в {fmtDuration(params.foodCooldown)} бесплатно {params.foodPerClaim} FOOD.{mode === "chain" && " Подпись в Phantom не нужна."}
                {!state.hasPlayer && " Откроется после покупки первого яйца."}
              </p>
              <button className="btn btn-food" disabled={!foodReady || !!busy} onClick={claimFood}>
                {!state.hasPlayer ? "Сначала яйцо" : foodReady ? `Забрать ${params.foodPerClaim} 🍖` : `через ${fmtDuration(foodLeft)}`}
              </button>
              {mode === "chain" && !!state.waiting && (
                <p className="muted small feeder-note">
                  ⏳ Ждут записи: {state.waiting}. Уйдут в блокчейн вместе со следующим вашим действием, отдельная подпись не нужна.
                </p>
              )}
            </div>

            <QuestsPanel ex={ex} onClaim={claimQuest} onChest={chest} />

            <div className="panel log">
              <h2>Журнал транзакций</h2>
              {log.length === 0 && <p className="muted">Здесь появятся ваши действия{mode === "chain" ? " со ссылками на Explorer" : ""}.</p>}
              <ul>
                {log.map((l) => (
                  <li key={l.id} className={l.ok ? "ok" : "fail"}>
                    <span>
                      {l.ok ? "✔" : "✖"} {l.text}
                    </span>
                    {l.sig && mode === "chain" && (
                      <a href={explorerTx(l.sig)} target="_blank" rel="noreferrer">
                        tx ↗
                      </a>
                    )}
                  </li>
                ))}
              </ul>
              {mode === "demo" && (
                <button
                  className="link"
                  onClick={() => {
                    DemoBackend.reset();
                    location.reload();
                  }}
                >
                  Сбросить демо
                </button>
              )}
            </div>
          </aside>
        </main>
      )}

      {modal === "adopt" && params && (
        <NameModal
          title="Новое яйцо"
          text={`Яйцо стоит ${params.eggPrice / 1e9} SOL и приходит в кошелёк как NFT стандарта Token-2022. Гены определятся при вылуплении через ${fmtDuration(params.hatchSeconds)} — заранее их не узнать.${mode === "chain" ? " Не уходите далеко: сияющим ✦ питомец может стать, только если вылупить его сразу, как яйцо будет готово." : ""}`}
          cta="🥚 Купить яйцо"
          onClose={() => setModal(null)}
          onSubmit={(name) => {
            setModal(null);
            act("Новое яйцо", () => backend!.adopt(name), () => sfx.coin());
          }}
        />
      )}
      {modal === "rename" && pet && (
        <NameModal
          title="Новое имя"
          text="Имя меняется и в аккаунте питомца, и в метаданных NFT (Token-2022)."
          cta="Сохранить"
          initial={pet.name}
          onClose={() => setModal(null)}
          onSubmit={(name) => {
            setModal(null);
            act("Переименовать", () => backend!.rename(pet, name));
          }}
        />
      )}
      {modal === "breed" && params && state && adults.length >= 2 && (
        <BreedModal
          key={adults.map((a) => a.key).join()}
          pets={adults}
          first={pet && adults.some((a) => a.key === pet.key) ? pet : adults[0]}
          params={params}
          food={state.food}
          onClose={() => setModal(null)}
          onSubmit={(a, b, name) => {
            setModal(null);
            act("Скрещивание", () => backend!.breed(a, b, name), () => {
              sfx.hatch();
              particles.current?.burst("hearts");
            });
          }}
        />
      )}
      <FpsMeter />
      <SettingsWindow
        demo={mode === "demo"}
        onTitle={() => go("title")}
        onReset={() => {
          DemoBackend.reset();
          DemoSocial.reset();
          try {
            localStorage.removeItem(exKey);
          } catch {
            /* пусто */
          }
          location.reload();
        }}
        onHelp={() => setModal("help")}
      />
      {modal === "help" && <HelpModal onClose={() => setModal(null)} />}
      {modal === "games" && pet && (
        <Modal onClose={() => setModal(null)} wide label="Мини-игры">
          <h2>🎮 Во что поиграем?</h2>
          <p className="muted">
            За игру — кристаллы 💎{canPlay ? ", а питомец получит опыт и настроение (одна транзакция play)." : `. Опыт и настроение: ${pet.satiety < MIN_SATIETY_TO_PLAY ? "сначала покормите питомца" : `через ${fmtDuration(playLeft)}`}.`}
          </p>
          <div className="game-pick">
            <button className="game-card gc-star" onClick={() => setModal("starfall")}>
              <span className="gc-icon">🌠</span>
              <b>Звездопад</b>
              <span>Лови звёзды, уворачивайся от молний. Рекорд: {ex.bestStarfall}</span>
            </button>
            <button className="game-card gc-cups" onClick={() => setModal("cups")}>
              <span className="gc-icon">🥤</span>
              <b>Где звёздочка?</b>
              <span>Следи за стаканчиком. Три раунда, каждый быстрее</span>
            </button>
            <button className="game-card gc-quick" disabled={!canPlay || !!busy} onClick={() => { setModal(null); play(pet); }}>
              <span className="gc-icon">✨</span>
              <b>Просто поиграть</b>
              <span>{canPlay ? "Быстро, без мини-игры" : "Сейчас недоступно"}</span>
            </button>
          </div>
        </Modal>
      )}
      {modal === "starfall" && pet && params && (
        <Modal onClose={() => setModal(null)} wide label="Звездопад">
          <Starfall pet={{ dna: pet.dna, stage: stageOf(pet, params), form: pet.form, outfit: outfitOf(pet.key) }} best={ex.bestStarfall} onDone={(sc) => finishGame("starfall", sc)} />
        </Modal>
      )}
      {modal === "cups" && pet && (
        <Modal onClose={() => setModal(null)} wide label="Где звёздочка">
          <Cups onDone={(w, lost) => finishGame("cups", w, lost)} />
        </Modal>
      )}
      {modal === "wardrobe" && pet && params && (
        <Wardrobe
          pet={pet}
          stage={stageOf(pet, params)}
          ex={ex}
          onClose={() => setModal(null)}
          onBuy={(id) => buyAcc(id, pet)}
          onWear={(id) => wearAcc(id, pet)}
        />
      )}
      {gifting && params && (
        <Modal onClose={() => setGifting(null)} label="Подарить питомца">
          <Gift
            pets={pets.filter((p) => p.hatched)}
            first={gifting.pet}
            to={gifting.to}
            friends={friendList}
            chain={mode === "chain"}
            params={params}
            outfits={ex.outfits}
            onClose={() => setGifting(null)}
            onFriends={() => {
              setGifting(null);
              go("friends");
            }}
            onGift={gift}
          />
        </Modal>
      )}
      {viewing && params && (
        <PetViewer
          pet={pets.find((p) => p.key === viewing.key) ?? viewing}
          params={params}
          outfit={ex.outfits[viewing.key]}
          mine={pets.some((p) => p.key === viewing.key)}
          is3D={is3D}
          onClose={() => setViewing(null)}
          onCare={() => {
            setSelected(viewing.key);
            setViewing(null);
            go("home");
          }}
        />
      )}
      {busy && mode === "chain" && !free && (
        <div className="sign-pill" role="status">
          <span className="sign-spin" />
          <div>
            <b>{busy}</b>
            <small>{busy === "Тестовые SOL" ? "прошу SOL у крана devnet" : "подтвердите в окне Phantom, затем пара секунд на сеть"}</small>
          </div>
        </div>
      )}
      <div className="toasts" aria-live="polite">
        {toasts.map((x) => (
          <div key={x.id} className="toast">
            <span className="toast-icon">{x.icon}</span>
            <div>
              <b>{x.title}</b>
              <span>{x.sub}</span>
            </div>
          </div>
        ))}
      </div>
      <footer className="foot">
        {mode === "chain" ? (
          <>
            Программа в devnet: <ProgramIdLink />
            {params && ` · всего Глиммов: ${state?.totalPets ?? 0}`}
          </>
        ) : (
          <>
            Демо-режим: всё хранится в браузере, таймеры ускорены, «день заботы» длится минуту.{" "}
            <button className="link" onClick={() => setMode("chain")}>
              Как играть в devnet →
            </button>
          </>
        )}
      </footer>
    </div>
  );
}

function hintFor(p: Pet, params: Params, food: number): string {
  if (p.satiety < 25) return food > 0 ? "Питомец голоден — покормите, иначе испортится облик взрослого." : "FOOD закончилась — загляните в кормушку.";
  if (p.mood < 30) return "Поиграйте: весёлый питомец получает больше опыта.";
  if (stageOf(p, params) < 3) return `До взрослого — уровень ${params.adultLevel}. Облик зависит от того, сколько раз питомец голодал.`;
  if (p.children >= MAX_CHILDREN) return "Детей уже максимум — растите привязанность и поднимайтесь в рейтинге.";
  return "Взрослых можно скрестить — гены смешаются, возможны мутации и сияние.";
}

function ProgramIdLink() {
  const a = PROGRAM_ID.toBase58();
  return (
    <a href={explorerAddr(a)} target="_blank" rel="noreferrer">
      {a.slice(0, 6)}…{a.slice(-6)} ↗
    </a>
  );
}

function RarityBadge({ dna }: { dna: number[] }) {
  const score = rarityScore(dna);
  const tier = rarityTier(score);
  const shiny = traits(dna).shiny;
  return (
    <span className={`badge ${tier.cls}`} title={`Очки редкости: ${score}`}>
      {shiny ? "✦ " : ""}
      {tier.name}
    </span>
  );
}

function Stat({ label, icon, value, cls }: { label: string; icon: string; value: number; cls: string }) {
  return (
    <div className={`stat stat-${cls} ${value < 25 ? "low" : ""}`}>
      <div className="stat-top">
        <span>
          {icon} {label}
        </span>
        <b>{value}</b>
      </div>
      <div className="stat-bar" role="progressbar" aria-label={label} aria-valuenow={value} aria-valuemin={0} aria-valuemax={100}>
        <i style={{ width: `${value}%` }} />
      </div>
    </div>
  );
}

function Swatch({ h }: { h: number }) {
  return <i className="swatch" style={{ background: `hsl(${h} 85% 60%)` }} />;
}

/** Окно «Рассмотреть»: большой 3D-питомец, которого можно крутить и приближать. */
function PetViewer({ pet, params, outfit, mine, is3D, onClose, onCare }: { pet: Pet; params: Params; outfit?: Outfit; mine: boolean; is3D: boolean; onClose: () => void; onCare: () => void }) {
  const stage = stageOf(pet, params);
  const [spin, setSpin] = useState(true);
  const [joy, setJoy] = useState<{ kind: Reaction; key: number } | null>(null);
  const ref = useRef<PetStage3D | null>(null);
  const f = makeFighter(pet);
  const el = ELEMENTS[f.element];
  return (
    <Modal onClose={onClose} wide label={`Рассмотреть: ${pet.name}`}>
      <div className="viewer">
        <div className="viewer-stage">
          <button className="viewer-close" onClick={onClose} aria-label="Закрыть">
            ✕
          </button>
          {pet.hatched && is3D ? (
            <Pet3DView dna={pet.dna} stage={stage} form={pet.form} outfit={outfit} zoom autoRotate={spin} sleepy={pet.mood < 25} reaction={joy} stageRef={ref} onTap={() => setJoy({ kind: "pat", key: Date.now() })} label={`${pet.name} в 3D`} />
          ) : (
            <PetSvg dna={pet.hatched ? pet.dna : eggDna(pet)} stage={stage} satiety={pet.satiety} mood={pet.mood} form={pet.form} outfit={outfit} size={300} />
          )}
          {pet.hatched && is3D && (
            <>
              <p className="viewer-hint">Крутите пальцем или мышью · приближайте щипком или колесом</p>
              <div className="viewer-tools">
                <button className={`care-chip ${spin ? "on" : ""}`} onClick={() => setSpin(!spin)}>
                  ↻ {spin ? "Крутится" : "Стоит"}
                </button>
                <button className="care-chip" onClick={() => (setSpin(false), ref.current?.resetView())}>
                  ⟲ Спереди
                </button>
                <button className="care-chip" onClick={() => setJoy({ kind: "play", key: Date.now() })}>
                  🎉 Порадовать
                </button>
              </div>
            </>
          )}
        </div>
        <div className="viewer-info">
          <h2>
            {pet.name} {pet.hatched && traits(pet.dna).shiny && <span className="shiny-tag">✦</span>}
          </h2>
          <div className="badges">
            <span className={`badge stage-${stage}`}>{STAGE_NAMES[stage]}</span>
            {pet.hatched && <span className="badge">ур. {pet.level}</span>}
            <span className="badge">пок. {pet.generation}</span>
            {pet.hatched && <RarityBadge dna={pet.dna} />}
            {pet.form > 0 && <span className={`badge form-${pet.form}`}>{FORM_NAMES[pet.form]}</span>}
          </div>
          {pet.hatched && (
            <div className="viewer-stats">
              <span>
                {el.icon} {el.name}
              </span>
              <span>❤️ {f.maxHp}</span>
              <span>⚔️ {f.atk}</span>
              <span>🛡️ {f.def}</span>
              <span>💞 {pet.bond}</span>
            </div>
          )}
          <DnaPanel pet={pet} />
          {mine ? (
            <button className="btn btn-play" onClick={onCare}>
              🏠 Ухаживать
            </button>
          ) : (
            <p className="muted small">Питомец другого игрока{pet.owner ? ` · ${pet.owner.slice(0, 4)}…${pet.owner.slice(-4)}` : ""}</p>
          )}
        </div>
      </div>
    </Modal>
  );
}

function DnaPanel({ pet }: { pet: Pet }) {
  const tr = traits(pet.dna);
  const look = lookOf(pet.dna);
  return (
    <div className="panel dna">
      <h2>ДНК</h2>
      <div className={`dna-strip ${pet.hatched ? "" : "dna-unknown"}`}>
        {(pet.hatched ? pet.dna : Array(32).fill(0)).map((b: number, i: number) => (
          <i key={i} style={pet.hatched ? { background: `hsl(${(b / 256) * 360} 80% ${i < 8 ? 60 : 35}%)` } : { animationDelay: `${i * 0.04}s` }} title={pet.hatched ? `ген ${i}: ${b}` : "ещё неизвестно"} />
        ))}
      </div>
      {!pet.hatched ? (
        <p className="muted">
          {pet.generation > 0
            ? "Гены родителей уже лежат в яйце и смешаются при вылуплении."
            : "Гены выпадут при вылуплении из хеша будущего слота — заранее их не знает никто, даже вы."}
        </p>
      ) : (
        <dl className="traits">
          <dt>Вид</dt>
          <dd>{SPECIES[look.species].name}</dd>
          <dt>Характер</dt>
          <dd>
            {TEMPERS[look.temper].icon} {TEMPERS[look.temper].name}
          </dd>
          <dt>Знак на лбу</dt>
          <dd>{MARK_NAMES[look.mark]}</dd>
          <dt>Цвета</dt>
          <dd>
            <Swatch h={tr.hue} />
            <Swatch h={tr.hue2} />
          </dd>
          <dt>Узор</dt>
          <dd>{PATTERN_NAMES[tr.pattern]}</dd>
          <dt>Глаза</dt>
          <dd>{EYE_NAMES[tr.eyes]}</dd>
          <dt>Рожки</dt>
          <dd>{HORN_NAMES[tr.horns]}</dd>
          <dt>Хвост</dt>
          <dd>{TAIL_NAMES[tr.tail]}</dd>
          <dt>Редкость</dt>
          <dd>
            <RarityBadge dna={pet.dna} /> <span className="muted small">{rarityScore(pet.dna)} очк.</span>
          </dd>
        </dl>
      )}
      <p className="muted small">
        Покормлен {pet.timesFed} · играл {pet.timesPlayed} · детей {pet.children}/{MAX_CHILDREN} · промахов ухода {pet.careMistakes}
      </p>
    </div>
  );
}

function Leaderboard({ board, mine, outfits, onPick }: { board: Pet[]; mine: Set<string>; outfits: Record<string, Outfit>; onPick: (key: string) => void }) {
  const top = [...board].filter((p) => p.hatched).sort((a, b) => powerScore(b) - powerScore(a)).slice(0, 8);
  if (top.length === 0) return null;
  return (
    <div className="panel board">
      <h2>Рейтинг</h2>
      <ol>
        {top.map((p, i) => {
          const me = mine.has(p.key);
          return (
            <li key={p.key} className={me ? "me" : ""}>
              <button onClick={() => onPick(p.key)} title="Рассмотреть">
                <span className="place">{i + 1}</span>
                <PetSvg dna={p.dna} stage={3} satiety={80} mood={80} form={p.form} outfit={me ? outfits[p.key] : undefined} size={34} />
                <span className="b-name">
                  {p.name}
                  {me && <span className="muted small"> · ваш</span>}
                </span>
                <span className="b-score">{powerScore(p)}</span>
              </button>
            </li>
          );
        })}
      </ol>
      <p className="muted small">Очки = редкость × 10 + уровень × 15 + привязанность + поколение × 20</p>
    </div>
  );
}

function NameModal({ title, text, cta, initial, onClose, onSubmit }: { title: string; text: string; cta: string; initial?: string; onClose: () => void; onSubmit: (n: string) => void }) {
  const [name, setName] = useState(initial ?? randomName());
  const clean = name.trim();
  const ok = nameOk(clean);
  return (
    <Modal onClose={onClose} label={title}>
      <h2>{title}</h2>
      <p className="muted">{text}</p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (ok) onSubmit(clean);
        }}
      >
        <div className="name-row">
          <input value={name} onChange={(e) => setName(e.target.value)} autoFocus maxLength={20} aria-label="Имя" />
          <button type="button" className="btn btn-ghost" onClick={() => setName(randomName())} title="Случайное имя">
            🎲
          </button>
        </div>
        <p className={`muted small ${ok ? "" : "err"}`}>{[...clean].length} / 20 символов</p>
        <div className="modal-actions">
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Отмена
          </button>
          <button type="submit" className="btn" disabled={!ok}>
            {cta}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function GeneRow({ label, a, b, render }: { label: string; a: number; b: number; render: (v: number) => React.ReactNode }) {
  return (
    <div className="gene-row">
      <span className="gene-a">{render(a)}</span>
      <span className="gene-label">{label}</span>
      <span className="gene-b">{render(b)}</span>
    </div>
  );
}

function BreedModal({ pets, first, params, food, onClose, onSubmit }: { pets: Pet[]; first: Pet; params: Params; food: number; onClose: () => void; onSubmit: (a: Pet, b: Pet, name: string) => void }) {
  const [aKey, setAKey] = useState(first.key);
  const a = pets.find((p) => p.key === aKey) ?? pets[0];
  const others = pets.filter((p) => p.key !== a.key);
  const [bKey, setBKey] = useState(others[0]?.key ?? "");
  const b = others.find((p) => p.key === bKey) ?? others[0] ?? null;
  const [name, setName] = useState(randomName());
  const ta = traits(a.dna);
  const tb = b ? traits(b.dna) : null;
  const cost = b ? breedCost(params, a, b) : params.breedFoodCost;

  const problems: string[] = [];
  for (const p of b ? [a, b] : [a]) {
    if (p.satiety < MIN_SATIETY_TO_BREED) problems.push(`${p.name} голоден (нужно ≥ ${MIN_SATIETY_TO_BREED} сытости)`);
    if (p.mood < MIN_MOOD_TO_BREED) problems.push(`${p.name} грустит (нужно ≥ ${MIN_MOOD_TO_BREED} настроения)`);
    if (p.children >= MAX_CHILDREN) problems.push(`У ${p.name} уже ${MAX_CHILDREN} детей`);
    const w = breedWait(p, params);
    if (w > 0) problems.push(`${p.name} отдыхает ещё ${fmtDuration(w)}`);
  }
  if (b && related(a, b)) problems.push("Нельзя скрещивать родителя с его ребёнком");
  if (food < cost) problems.push(`Не хватает FOOD: нужно ${cost}, есть ${food}`);
  const okName = nameOk(name.trim());
  const bothShiny = !!tb && ta.shiny && tb.shiny;

  return (
    <Modal onClose={onClose} wide label="Скрещивание">
      <h2>🧬 Скрещивание</h2>
      <p className="muted">
        Каждый ген ребёнок берёт от случайного родителя, видимые гены с шансом 1 из 8 мутируют. Цена растёт с числом детей, а после скрещивания родители отдыхают всё дольше. Максимум {MAX_CHILDREN} детей.
      </p>
      <div className="breed-pair">
        <div className="parent">
          <PetSvg dna={a.dna} stage={3} satiety={a.satiety} mood={a.mood} form={a.form} size={130} />
          <select
            value={a.key}
            aria-label="Первый родитель"
            onChange={(e) => {
              setAKey(e.target.value);
              if (bKey === e.target.value) setBKey(pets.find((p) => p.key !== e.target.value)?.key ?? "");
            }}
          >
            {pets.map((p) => (
              <option key={p.key} value={p.key}>
                {p.name} · детей {p.children}
              </option>
            ))}
          </select>
        </div>
        <div className="heart">💞</div>
        <div className="parent">
          {b ? <PetSvg dna={b.dna} stage={3} satiety={b.satiety} mood={b.mood} form={b.form} size={130} /> : <div className="no-pet">?</div>}
          <select value={b?.key ?? ""} aria-label="Второй родитель" onChange={(e) => setBKey(e.target.value)}>
            {others.map((p) => (
              <option key={p.key} value={p.key}>
                {p.name} · детей {p.children}
              </option>
            ))}
          </select>
        </div>
      </div>
      {tb && (
        <div className="genes">
          <GeneRow label="вид" a={lookOf(a.dna).species} b={lookOf(b!.dna).species} render={(v) => SPECIES[v].name} />
          <GeneRow label="цвет" a={ta.hue} b={tb.hue} render={(v) => <Swatch h={v} />} />
          <GeneRow label="узор" a={ta.pattern} b={tb.pattern} render={(v) => PATTERN_NAMES[v]} />
          <GeneRow label="глаза" a={ta.eyes} b={tb.eyes} render={(v) => EYE_NAMES[v]} />
          <GeneRow label="рожки" a={ta.horns} b={tb.horns} render={(v) => HORN_NAMES[v]} />
          <div className="gene-row mut">+ шанс мутации · сияние ✦ {bothShiny ? "25% (оба родителя сияют!)" : "5%"}</div>
        </div>
      )}
      {problems.map((p) => (
        <p key={p} className="err small">
          {p}
        </p>
      ))}
      <div className="name-row">
        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={20} placeholder="Имя малыша" aria-label="Имя малыша" />
        <button className="btn btn-ghost" onClick={() => setName(randomName())}>
          🎲
        </button>
      </div>
      <div className="modal-actions">
        <button className="btn btn-ghost" onClick={onClose}>
          Отмена
        </button>
        <button className="btn btn-breed" disabled={!b || problems.length > 0 || !okName} onClick={() => b && onSubmit(a, b, name.trim())}>
          Скрестить · {cost} 🍖
        </button>
      </div>
    </Modal>
  );
}

/** Сеть не ответила: повторяем сами, с каждым разом чуть реже. */
function Retry({ onRetry }: { onRetry: () => Promise<unknown> }) {
  const [left, setLeft] = useState(6);
  const f = useRef(onRetry);
  f.current = onRetry;
  useEffect(() => {
    let n = 0;
    let s = 6;
    let busy = false;
    const i = setInterval(() => {
      if (busy || document.hidden) return;
      setLeft(--s);
      if (s > 0) return;
      busy = true;
      f.current().finally(() => {
        busy = false;
        s = Math.min(30, 6 + ++n * 6);
        setLeft(s);
      });
    }, 1000);
    return () => clearInterval(i);
  }, []);
  return <p className="muted small" role="status">{left > 0 ? `Попробую ещё раз сам через ${left} с` : "Пробую ещё раз…"}</p>;
}
/** Загрузка из блокчейна. Если она затянулась, объясняем почему. */
function Connecting({ onDemo }: { onDemo: () => void }) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setSlow(true), 4000);
    return () => clearTimeout(t);
  }, []);
  return (
    <div className="hero" role="status">
      <h1>Загружаю питомцев</h1>
      <p>{slow ? "Сеть Solana devnet отвечает медленно, подождите немного." : "Читаю данные из блокчейна…"}</p>
      {slow && (
        <div className="row-center">
          <button className="btn btn-play" onClick={onDemo}>
            Играть в демо
          </button>
        </div>
      )}
      {slow && (
        <>
          <ServerStatus />
          <OwnServer />
        </>
      )}
    </div>
  );
}

/** Сколько ещё яйцо может вылупиться сияющим: сеть помнит нужный хеш всего пару минут. */
function EggLuck({ ready, left }: { ready: boolean; left: number }) {
  if (left <= 0) return <p className="hint">Шанс на сияние ✦ прошёл: яйцо ждало слишком долго. Питомец всё равно вылупится, просто без сияния.</p>;
  return (
    <p className={`hint ${ready ? "warn" : ""}`}>
      {ready ? `Вылупите сейчас! Шанс на сияние ✦ есть ещё ${fmtDuration(left)}` : `Не закрывайте игру: шанс на сияние ✦ пропадёт через ${fmtDuration(left)}`}
    </p>
  );
}

function HelpModal({ onClose }: { onClose: () => void }) {
  return (
    <Modal onClose={onClose} wide label="Как играть">
      <h2>Как играть</h2>
      <ol className="help">
        <li>
          <b>Яйцо → малыш → подросток → взрослый.</b> Купите яйцо (NFT Token-2022), дождитесь вылупления. Гены выпадают в момент вылупления, поэтому «перебросить» редкого питомца нельзя. В devnet вылупляйте сразу: через пару минут после покупки шанс на сияние ✦ пропадает.
        </li>
        <li>
          <b>Кормите и играйте.</b> Сытость и настроение падают со временем. Весёлый питомец получает больше опыта (множитель до ×1,5).
        </li>
        <li>
          <b>Серия заботы 🔥 и привязанность 💞.</b> Заходите каждый день: серия растёт и даёт бонус к опыту, привязанность копится. Пропуск дня обнуляет серию и снижает привязанность.
        </li>
        <li>
          <b>Облик взрослого</b> зависит от ухода: почти не голодал — «Сияющий», часто голодал — «Ворчливый».
        </li>
        <li>
          <b>Скрещивание.</b> Два взрослых дают яйцо со смесью генов, мутациями и шансом сияния. У каждого не больше 5 детей, цена и отдых растут.
        </li>
        <li>
          <b>Рейтинг</b> считает редкость генов, уровень, привязанность и поколение.
        </li>
        <li>
          <b>Мини-игры и кристаллы 💎.</b> «Звездопад» и «Где звёздочка?» дают кристаллы, а питомец получает опыт. Ещё кристаллы приносят задания дня, сундук дня и падающие звёзды над сценой — ловите их нажатием.
        </li>
        <li>
          <b>Арена.</b> Дуэль один на один, бой 2 на 2 (ваши питомцы или питомец друга) и PvP на ставку FOOD. 🛡️ Защита отражает 👊 удар, ✨ стихия пробивает защиту, удар сбивает стихию.
        </li>
        <li>
          <b>Друзья и чат.</b> Отправьте заявку по адресу кошелька, общайтесь в чате и зовите питомца друга напарником. В devnet заявки и сообщения хранит программа glimmo_social.
        </li>
        <li>
          <b>Подарки.</b> Питомца можно подарить другу кнопкой 🎁 дома или в чате. NFT переходит к новому хозяину навсегда, уровень и опыт сохраняются.
        </li>
        <li>
          <b>Рынок.</b> В «Магазине» можно продать питомца за SOL или купить чужого. До продажи питомца хранит программа glimmo_market, обмен проходит одной транзакцией, комиссии игры нет.
        </li>
        <li>
          <b>3D.</b> Питомца можно рассмотреть: кнопка 🔍, вращение пальцем, приближение щипком или колесом.
        </li>
        <li>
          <b>Гардероб.</b> За кристаллы покупаются шапки, очки и украшения. Питомец иногда чего-то хочет 💭 — исполните желание вовремя и получите бонус.
        </li>
      </ol>
      <TokensCard compact />
      <div className="modal-actions">
        <button className="btn" onClick={onClose} autoFocus>
          Понятно
        </button>
      </div>
    </Modal>
  );
}

function QuestsPanel({ ex, onClaim, onChest }: { ex: Extras; onClaim: (id: string) => void; onChest: () => void }) {
  const ready = chestReady(ex);
  return (
    <div className="panel quests">
      <h2>Задания дня</h2>
      <button className={`chest ${ready ? "ready" : ""}`} disabled={!ready} onClick={onChest}>
        <span className="chest-icon">{ready ? "🎁" : "📦"}</span>
        <span>
          <b>{ready ? "Сундук дня ждёт!" : "Сундук открыт"}</b>
          <small>{ready ? "Чем дольше серия, тем больше кристаллов" : `серия ${ex.chestStreak} · завтра будет новый`}</small>
        </span>
      </button>
      <ul>
        {ex.quests.map((q) => {
          const done = q.progress >= q.goal;
          return (
            <li key={q.id} className={q.claimed ? "claimed" : done ? "done" : ""}>
              <div className="q-text">
                <span>{q.text}</span>
                <div className="q-bar">
                  <i style={{ width: `${(q.progress / q.goal) * 100}%` }} />
                </div>
              </div>
              {q.claimed ? (
                <span className="q-ok">✔</span>
              ) : (
                <button className="q-claim" disabled={!done} onClick={() => onClaim(q.id)}>
                  {done ? "Забрать" : `${q.progress}/${q.goal}`} <small>+{q.reward}💎</small>
                </button>
              )}
            </li>
          );
        })}
      </ul>
      <div className="achv" aria-label="Достижения">
        {ACHIEVEMENTS.map((a) => (
          <span key={a.id} className={ex.achievements.includes(a.id) ? "on" : ""} title={`${a.name}: ${a.text}`}>
            {a.icon}
          </span>
        ))}
      </div>
    </div>
  );
}

function Wardrobe({ pet, stage, ex, onClose, onBuy, onWear }: { pet: Pet; stage: number; ex: Extras; onClose: () => void; onBuy: (id: string) => void; onWear: (id: string) => void }) {
  return (
    <Modal onClose={onClose} wide label="Гардероб">
      <h2>👗 Гардероб · {pet.name}</h2>
      <WardrobeBody pet={pet} stage={stage} ex={ex} onBuy={onBuy} onWear={onWear} />
      <div className="modal-actions">
        <button className="btn" onClick={onClose}>
          Готово
        </button>
      </div>
    </Modal>
  );
}

function WardrobeBody({ pet, stage, ex, onBuy, onWear }: { pet: Pet; stage: number; ex: Extras; onBuy: (id: string) => void; onWear: (id: string) => void }) {
  const outfit = ex.outfits[pet.key] ?? {};
  const slots: [string, string][] = [
    ["hat", "На голову"],
    ["face", "На глаза"],
    ["neck", "На шею"],
  ];
  return (
    <>
      <div className="wardrobe">
        <div className="wr-preview">
          <PetSvg dna={pet.dna} stage={stage} satiety={pet.satiety} mood={Math.max(pet.mood, 70)} form={pet.form} outfit={outfit} size={170} />
          <span className="chip chip-gem">💎 {ex.crystals}</span>
        </div>
        <div className="wr-list">
          {slots.map(([slot, title]) => (
            <div key={slot}>
              <h3>{title}</h3>
              <div className="wr-items">
                {ACCESSORIES.filter((a) => a.slot === slot).map((a) => {
                  const own = ex.owned.includes(a.id);
                  const on = outfit[a.slot] === a.id;
                  return (
                    <button
                      key={a.id}
                      className={`wr-item ${on ? "on" : ""} ${own ? "own" : ""}`}
                      disabled={!own && ex.crystals < a.price}
                      onClick={() => (own ? onWear(a.id) : onBuy(a.id))}
                      title={a.name}
                    >
                      <span className="wr-icon">{a.icon}</span>
                      <span className="wr-name">{a.name}</span>
                      <small>{on ? "надето" : own ? "надеть" : `${a.price} 💎`}</small>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </div>
      <p className="muted small">Купленный аксессуар можно надевать на любого питомца. Кристаллы дают мини-игры, задания, сундук дня и падающие звёзды.</p>
    </>
  );
}

// ---------- Разделы ----------

/** Есть ли дома что-то, что ждёт игрока (точка на вкладке «Дом»). */
function quietBadge(ex: Extras, pets: Pet[], t: number) {
  return chestReady(ex) || ex.quests.some((q) => q.progress >= q.goal && !q.claimed) || pets.some((p) => !p.hatched && t >= p.hatchAt);
}

/** Питомцы заставки. pic — готовый портрет: при смене внешности питомцев его нужно снять заново. */
const TITLE_PETS: { dna: number[]; outfit: Outfit; form: number; pic: string }[] = [
  { dna: [12, 190, 40, 1, 0, 2, 140, 1, 9, 3, ...Array(22).fill(60)], outfit: { hat: "crown" }, form: 1, pic: titlePet1 },
  { dna: [1, 20, 44, 2, 2, 1, 90, 2, 20, 6, ...Array(22).fill(90)], outfit: { face: "shades", neck: "scarf" }, form: 2, pic: titlePet2 },
  { dna: [3, 120, 220, 3, 1, 3, 5, 1, 10, 1, ...Array(22).fill(30)], outfit: { hat: "tophat", neck: "bowtie" }, form: 1, pic: titlePet3 },
  { dna: [2, 230, 150, 1, 3, 0, 200, 0, 25, 8, ...Array(22).fill(140)], outfit: { hat: "bow", face: "hearts" }, form: 2, pic: titlePet4 },
];

function TitleScreen({
  totalPets,
  maxGen,
  myPets,
  outfits,
  onPlay,
  onWallet,
  onSection,
}: {
  totalPets: number;
  maxGen: number;
  myPets: Pet[];
  outfits: Record<string, Outfit>;
  onPlay: () => void;
  onWallet: () => void;
  onSection: (v: View) => void;
}) {
  const mine = myPets.filter((p) => p.hatched).slice(0, 4);
  const cast = mine.length >= 3 ? mine.map((p) => ({ dna: p.dna, outfit: outfits[p.key] ?? {}, form: p.form, pic: undefined })) : TITLE_PETS;
  return (
    <section className="title-screen">
      <div className="title-cast" aria-hidden>
        {cast.map((c, i) => (
          <div key={i} className={`cast cast-${i}`}>
            {c.pic ? (
              <img src={c.pic} width={i === 1 ? 210 : 150} height={i === 1 ? 210 : 150} className="pet-photo is-big" alt="" draggable={false} loading={i === 3 ? "lazy" : undefined} />
            ) : (
              <PetSvg dna={c.dna} stage={3} form={c.form} outfit={c.outfit} mood={95} satiety={90} size={i === 1 ? 210 : 150} />
            )}
          </div>
        ))}
        <div className="title-ring" />
      </div>
      <h1 className="title-logo">GLIMMO</h1>
      <p className="title-tag">Выведи светящегося питомца-NFT, корми, наряжай, скрещивай и выходи на арену. Всё живёт в блокчейне Solana.</p>
      <div className="title-cta">
        <button className="btn btn-big btn-play" onClick={onPlay}>
          ▶ {myPets.length ? "Продолжить" : "Играть"}
        </button>
        <button className="btn btn-big btn-ghost" onClick={onWallet}>
          👻 Играть в devnet
        </button>
      </div>
      <div className="title-stats">
        <span>
          <b>{totalPets}</b> питомцев выведено
        </span>
        <span>
          <b>{maxGen}</b> поколение — самое древнее
        </span>
        <span>
          <b>Token-2022</b> NFT с генами
        </span>
      </div>
      <div className="title-steps">
        {[
          ["🥚", "Яйцо", "Купите яйцо: это NFT, гены которого не знает никто до вылупления."],
          ["💜", "Забота", "Кормите, играйте, заходите каждый день. От ухода зависит облик взрослого."],
          ["🧬", "Потомство", "Скрещивайте взрослых: гены смешаются, бывают мутации и сияние."],
          ["⚔️", "Арена", "3D-бои один на один и 2 на 2: стихии, приёмы и рейтинг."],
          ["👥", "Друзья", "Заявки, чат и напарник друга в бою 2 на 2."],
        ].map(([icon, h, text]) => (
          <div key={h} className="title-step">
            <span>{icon}</span>
            <b>{h}</b>
            <p>{text}</p>
          </div>
        ))}
      </div>
      <div className="title-sections">
        {NAV.map((n) => (
          <button key={n.id} onClick={() => onSection(n.id)}>
            <Icon name={n.id} />
            {n.label}
          </button>
        ))}
      </div>
      <p className="muted small title-foot">Solana devnet · Anchor · Token-2022 · демо работает без кошелька</p>
    </section>
  );
}

type Filter = "all" | "adult" | "young" | "egg" | "shiny" | "rare";
function CollectionView({ pets, params, selected, outfits, onSelect, onCare, onAdopt, onView, is3D }: { pets: Pet[]; params: Params; selected: string | null; outfits: Record<string, Outfit>; onSelect: (k: string) => void; onCare: (k: string) => void; onAdopt: () => void; onView: (p: Pet) => void; is3D: boolean }) {
  const [filter, setFilter] = useState<Filter>("all");
  const [sort, setSort] = useState<"level" | "rarity" | "new">("level");
  const list = pets
    .filter((p) => {
      const s = stageOf(p, params);
      if (filter === "adult") return s === 3;
      if (filter === "young") return s === 1 || s === 2;
      if (filter === "egg") return s === 0;
      if (filter === "shiny") return p.hatched && traits(p.dna).shiny;
      if (filter === "rare") return p.hatched && rarityScore(p.dna) >= 12;
      return true;
    })
    .sort((a, b) => (sort === "level" ? b.level - a.level : sort === "rarity" ? rarityScore(b.dna) - rarityScore(a.dna) : b.id - a.id));
  const cur = pets.find((p) => p.key === selected) ?? pets[0];
  const byKey = (k: string | null) => (k ? pets.find((p) => p.key === k) : undefined);
  const children = cur ? pets.filter((p) => p.parentA === cur.key || p.parentB === cur.key) : [];
  const t = now();
  const filters: [Filter, string][] = [
    ["all", "Все"],
    ["adult", "Взрослые"],
    ["young", "Малыши"],
    ["egg", "Яйца"],
    ["shiny", "✦ Сияющие"],
    ["rare", "Редкие+"],
  ];
  const Mini = ({ p, label }: { p?: Pet; label: string }) => (
    <button className={`tree-node ${p ? "" : "empty"}`} disabled={!p} onClick={() => p && onSelect(p.key)}>
      {p ? <PetSvg dna={p.hatched ? p.dna : eggDna(p)} stage={stageOf(p, params)} form={p.form} outfit={outfits[p.key]} size={64} /> : <span className="tree-q">?</span>}
      <b>{p ? p.name : "неизвестно"}</b>
      <small>{label}</small>
    </button>
  );
  return (
    <main className="view">
      <div className="view-head">
        <h1>Коллекция</h1>
        <p className="muted">
          {pets.length} питомцев · самое старшее поколение {Math.max(0, ...pets.map((p) => p.generation))}
        </p>
      </div>
      <div className="filters">
        {filters.map(([id, label]) => (
          <button key={id} className={filter === id ? "on" : ""} onClick={() => setFilter(id)}>
            {label}
          </button>
        ))}
        <select value={sort} onChange={(e) => setSort(e.target.value as any)} aria-label="Сортировка">
          <option value="level">по уровню</option>
          <option value="rarity">по редкости</option>
          <option value="new">сначала новые</option>
        </select>
      </div>
      <div className="coll-layout">
        <div className="coll-grid">
          {list.map((p) => {
            const s = stageOf(p, params);
            return (
              <button key={p.key} className={`coll-card ${cur?.key === p.key ? "sel" : ""}`} onClick={() => onSelect(p.key)}>
                <PetSvg dna={p.hatched ? p.dna : eggDna(p)} stage={s} satiety={p.satiety} mood={p.mood} form={p.form} outfit={outfits[p.key]} eggProgress={Math.min(1, (t - p.bornAt) / Math.max(1, p.hatchAt - p.bornAt))} size={110} />
                <b>{p.name}</b>
                <span className="muted small">{s === 0 ? "яйцо" : `ур. ${p.level} · ${STAGE_NAMES[s]}`}</span>
                {p.hatched && <RarityBadge dna={p.dna} />}
              </button>
            );
          })}
          <button className="coll-card adopt" onClick={onAdopt}>
            <span className="adopt-egg">🥚</span>
            <b>Новое яйцо</b>
            <span className="muted small">{params.eggPrice / 1e9} SOL</span>
          </button>
          {list.length === 0 && <p className="muted">Под этот фильтр никто не подходит.</p>}
        </div>
        {cur && (
          <aside className="side">
            {cur.hatched && (
              <div className="panel coll-3d">
                {is3D ? (
                  <Pet3DView key={cur.key} dna={cur.dna} stage={stageOf(cur, params)} form={cur.form} outfit={outfits[cur.key]} sleepy={cur.mood < 25} onTap={() => onView(cur)} label={`${cur.name} в 3D`} />
                ) : (
                  <PetSvg dna={cur.dna} stage={stageOf(cur, params)} satiety={cur.satiety} mood={cur.mood} form={cur.form} outfit={outfits[cur.key]} size={200} />
                )}
                <button className="btn btn-ghost small" onClick={() => onView(cur)}>
                  🔍 Рассмотреть поближе
                </button>
              </div>
            )}
            <div className="panel tree">
              <h2>Родословная · {cur.name}</h2>
              {cur.generation === 0 && !cur.parentA ? (
                <p className="muted small">Основатель рода: вылупился из купленного яйца, поколение 0.</p>
              ) : (
                <div className="tree-row">
                  <Mini p={byKey(cur.parentA)} label="родитель" />
                  <Mini p={byKey(cur.parentB)} label="родитель" />
                </div>
              )}
              {(cur.generation > 0 || cur.parentA) && <div className="tree-line" />}
              <div className="tree-row">
                <Mini p={cur} label={`поколение ${cur.generation}`} />
              </div>
              {children.length > 0 && (
                <>
                  <div className="tree-line" />
                  <div className="tree-row">
                    {children.map((c) => (
                      <Mini key={c.key} p={c} label="ребёнок" />
                    ))}
                  </div>
                </>
              )}
              <button className="btn" onClick={() => onCare(cur.key)}>
                🏠 Ухаживать за {cur.name}
              </button>
            </div>
            <DnaPanel pet={cur} />
          </aside>
        )}
      </div>
    </main>
  );
}

function ShopView({ pet, params, ex, sol, onAdopt, onChest, onBuy, onWear }: { pet: Pet | null; params: Params; ex: Extras; sol: number; onAdopt: () => void; onChest: () => void; onBuy: (id: string, p: Pet) => void; onWear: (id: string, p: Pet) => void }) {
  const ready = chestReady(ex);
  return (
    <main className="view">
      <div className="view-head">
        <h1>Магазин</h1>
        <p className="muted">
          ◎ {sol.toFixed(3)} SOL · 💎 {ex.crystals} кристаллов
        </p>
      </div>
      <div className="shop-top">
        <div className="panel shop-card shop-egg">
          <span className="shop-icon">🥚</span>
          <div>
            <h2>Яйцо Глимма</h2>
            <p className="muted small">NFT Token-2022. Гены выпадут при вылуплении, шанс сияющего ≈5%.</p>
          </div>
          <button className="btn btn-feed" onClick={onAdopt}>
            {params.eggPrice / 1e9} SOL
          </button>
        </div>
        <div className={`panel shop-card ${ready ? "shop-ready" : ""}`}>
          <span className="shop-icon">{ready ? "🎁" : "📦"}</span>
          <div>
            <h2>Сундук дня</h2>
            <p className="muted small">{ready ? "Бесплатно раз в день, награда растёт с серией." : `Открыт сегодня · серия ${ex.chestStreak}`}</p>
          </div>
          <button className="btn btn-food" disabled={!ready} onClick={onChest}>
            {ready ? "Открыть" : "Завтра"}
          </button>
        </div>
      </div>
      <div className="panel">
        <h2>Аксессуары {pet ? `· примеряет ${pet.name}` : ""}</h2>
        {pet ? <WardrobeBody pet={pet} stage={stageOf(pet, params)} ex={ex} onBuy={(id) => onBuy(id, pet)} onWear={(id) => onWear(id, pet)} /> : <p className="muted">Сначала вырастите питомца из яйца.</p>}
      </div>
    </main>
  );
}

/** Сезон длится две недели; награды за место — косметика. */
function season() {
  const len = 14 * 86400000;
  const start = Date.UTC(2026, 0, 5);
  const n = Math.floor((Date.now() - start) / len);
  const end = start + (n + 1) * len;
  return { n: n + 1, left: Math.max(0, Math.floor((end - Date.now()) / 1000)) };
}

function BoardView({ board, mine, outfits, onPick }: { board: Pet[]; mine: Set<string>; outfits: Record<string, Outfit>; onPick: (k: string) => void }) {
  const s = season();
  const top = [...board].filter((p) => p.hatched).sort((a, b) => powerScore(b) - powerScore(a));
  const podium = top.slice(0, 3);
  const myBest = top.findIndex((p) => mine.has(p.key));
  return (
    <main className="view">
      <div className="view-head">
        <h1>Рейтинг</h1>
        <p className="muted">Сезон {s.n} · до конца {fmtDuration(s.left)}</p>
      </div>
      <div className="podium">
        {[1, 0, 2].map((i) =>
          podium[i] ? (
            <button key={i} className={`pod pod-${i + 1} ${mine.has(podium[i].key) ? "me" : ""}`} onClick={() => onPick(podium[i].key)} title="Рассмотреть">
              <PetSvg dna={podium[i].dna} stage={3} form={podium[i].form} outfit={mine.has(podium[i].key) ? outfits[podium[i].key] : i === 0 ? { hat: "crown" } : undefined} size={i === 0 ? 130 : 100} />
              <b>{podium[i].name}</b>
              <span>{powerScore(podium[i])}</span>
              <div className="pod-base">{i + 1}</div>
            </button>
          ) : null
        )}
      </div>
      <div className="board-layout">
        <Leaderboard board={board} mine={mine} outfits={outfits} onPick={onPick} />
        <div className="panel">
          <h2>Награды сезона</h2>
          <ul className="rewards">
            <li>🥇 1 место — 👑 корона и 150 💎</li>
            <li>🥈 2 место — 🏅 медаль и 100 💎</li>
            <li>🥉 3 место — 🎩 цилиндр и 60 💎</li>
            <li>Топ-10 — 30 💎</li>
          </ul>
          <p className="muted small">
            {myBest >= 0 ? `Ваш лучший питомец сейчас на ${myBest + 1} месте.` : "Ваших питомцев пока нет в рейтинге."} Очки = редкость × 10 + уровень × 15 + привязанность + поколение × 20. Скоро сюда добавится рейтинг арены.
          </p>
        </div>
      </div>
    </main>
  );
}

function ProfileView({ ex, pets, params, mode, wallet, sol, food }: { ex: Extras; pets: Pet[]; params: Params; mode: Mode; wallet?: string; sol: number; food: number }) {
  const hatched = pets.filter((p) => p.hatched);
  const stats: [string, string | number][] = [
    ["Питомцев", pets.length],
    ["Взрослых", pets.filter((p) => stageOf(p, params) === 3).length],
    ["Сумма уровней", hatched.reduce((a, p) => a + p.level, 0)],
    ["Старшее поколение", Math.max(0, ...pets.map((p) => p.generation))],
    ["Лучшая серия 🔥", Math.max(0, ...hatched.map((p) => p.streak))],
    ["Рекорд «Звездопада»", ex.bestStarfall],
    ["Заданий выполнено", ex.questsDone],
    ["Кристаллов 💎", ex.crystals],
  ];
  return (
    <main className="view">
      <div className="view-head">
        <h1>Профиль</h1>
        <p className="muted">{mode === "chain" ? (wallet ? `Кошелёк ${wallet.slice(0, 4)}…${wallet.slice(-4)} · devnet` : "Кошелёк не подключён") : "Демо-режим, всё хранится в этом браузере"}</p>
      </div>
      <div className="stat-grid">
        {stats.map(([k, v]) => (
          <div key={k} className="panel stat-tile">
            <b>{v}</b>
            <span>{k}</span>
          </div>
        ))}
      </div>
      {mode === "chain" && wallet && (
        <div className="panel wallet-panel">
          <h2>Кошелёк</h2>
          <div className="addr-row">
            <code>{wallet}</code>
            <CopyButton text={wallet} label="Адрес" />
          </div>
          <div className="wallet-bal">
            <span>
              ◎ <b>{sol.toFixed(3)}</b> SOL
            </span>
            <span>
              🍖 <b>{food}</b> FOOD
            </span>
            <span>
              🥚 <b>{pets.length}</b> NFT-питомцев
            </span>
          </div>
          <div className="row-center">
            <a className="btn btn-ghost small" href={explorerAddr(wallet)} target="_blank" rel="noreferrer">
              Кошелёк в Explorer ↗
            </a>
            <a className="btn btn-ghost small" href="https://faucet.solana.com" target="_blank" rel="noreferrer">
              Тестовые SOL ↗
            </a>
          </div>
        </div>
      )}
      <TokensCard />
      <div className="panel">
        <h2>
          Достижения <span className="muted">{ex.achievements.length} / {ACHIEVEMENTS.length}</span>
        </h2>
        <div className="achv-list">
          {ACHIEVEMENTS.map((a) => (
            <div key={a.id} className={`achv-item ${ex.achievements.includes(a.id) ? "on" : ""}`}>
              <span>{a.icon}</span>
              <div>
                <b>{a.name}</b>
                <small>{a.text}</small>
              </div>
            </div>
          ))}
        </div>
      </div>
      <div className="panel settings">
        <h2>Настройки</h2>
        <p className="muted">Графика, звук, управление, общение и сброс демо.</p>
        <button className="btn btn-ghost" onClick={() => showSettings(true)}>
          ⚙️ Открыть настройки
        </button>
      </div>
    </main>
  );
}

