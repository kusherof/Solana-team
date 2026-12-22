// Игровой слой поверх блокчейна: кристаллы, ежедневные задания, сундук дня,
// гардероб аксессуаров, рекорды мини-игр и достижения.
// Это косметика и азарт: хранится в браузере и не влияет на правила программы.

export type Slot = "hat" | "face" | "neck";
export type Accessory = { id: string; name: string; slot: Slot; price: number; icon: string };

export const ACCESSORIES: Accessory[] = [
  { id: "bow", name: "Бантик", slot: "hat", price: 15, icon: "🎀" },
  { id: "flower", name: "Цветок", slot: "hat", price: 20, icon: "🌸" },
  { id: "beanie", name: "Шапочка", slot: "hat", price: 30, icon: "🧢" },
  { id: "tophat", name: "Цилиндр", slot: "hat", price: 45, icon: "🎩" },
  { id: "crown", name: "Корона", slot: "hat", price: 80, icon: "👑" },
  { id: "hearts", name: "Очки-сердечки", slot: "face", price: 25, icon: "💗" },
  { id: "shades", name: "Тёмные очки", slot: "face", price: 35, icon: "🕶️" },
  { id: "monocle", name: "Монокль", slot: "face", price: 40, icon: "🧐" },
  { id: "scarf", name: "Шарф", slot: "neck", price: 20, icon: "🧣" },
  { id: "bowtie", name: "Бабочка", slot: "neck", price: 25, icon: "🎗️" },
  { id: "medal", name: "Медаль", slot: "neck", price: 60, icon: "🏅" },
];
export const accById = (id?: string) => ACCESSORIES.find((a) => a.id === id);
export type Outfit = Partial<Record<Slot, string>>;

export type QuestKind = "feed" | "play" | "starfall" | "starScore" | "cups" | "pat" | "food" | "catch" | "duel" | "duelWin" | "shards" | "zones" | "chat";
export type Quest = { id: string; kind: QuestKind; goal: number; reward: number; text: string; progress: number; claimed: boolean };

const QUEST_POOL: Omit<Quest, "id" | "progress" | "claimed">[] = [
  { kind: "feed", goal: 3, reward: 12, text: "Покормить питомцев 3 раза" },
  { kind: "play", goal: 2, reward: 10, text: "Поиграть 2 раза" },
  { kind: "starfall", goal: 2, reward: 14, text: "Сыграть в «Звездопад» 2 раза" },
  { kind: "starScore", goal: 25, reward: 20, text: "Набрать 25 очков в «Звездопаде»" },
  { kind: "cups", goal: 2, reward: 15, text: "Дважды угадать в «Где звёздочка?»" },
  { kind: "pat", goal: 8, reward: 8, text: "Погладить питомца 8 раз" },
  { kind: "food", goal: 1, reward: 6, text: "Забрать еду из кормушки" },
  { kind: "catch", goal: 2, reward: 12, text: "Поймать 2 падающие звезды над сценой" },
  { kind: "duel", goal: 2, reward: 14, text: "Провести 2 дуэли на арене" },
  { kind: "duelWin", goal: 1, reward: 16, text: "Победить на арене" },
  { kind: "shards", goal: 15, reward: 14, text: "Собрать 15 осколков в открытом мире" },
  { kind: "zones", goal: 4, reward: 14, text: "Побывать в 4 местах острова" },
  { kind: "chat", goal: 1, reward: 6, text: "Поговорить с кем-нибудь в мире" },
];

export type Achievement = { id: string; name: string; text: string; icon: string };
export const ACHIEVEMENTS: Achievement[] = [
  { id: "first-game", name: "Первая игра", text: "Сыграть в мини-игру", icon: "🎮" },
  { id: "star-30", name: "Ловкие лапки", text: "30 очков в «Звездопаде»", icon: "⭐" },
  { id: "star-60", name: "Повелитель звёзд", text: "60 очков в «Звездопаде»", icon: "🌟" },
  { id: "cups-3", name: "Зоркий глаз", text: "Угадать 3 раза подряд", icon: "👀" },
  { id: "dress", name: "Модник", text: "Надеть первый аксессуар", icon: "👒" },
  { id: "full-look", name: "Звезда подиума", text: "Надеть 3 аксессуара на одного питомца", icon: "💃" },
  { id: "quests-3", name: "Трудяга", text: "Выполнить 3 задания", icon: "📜" },
  { id: "rich", name: "Копилка", text: "Накопить 100 кристаллов", icon: "💎" },
  { id: "first-win", name: "Первая кровь", text: "Победить на арене", icon: "⚔️" },
  { id: "champ", name: "Гроза чемпионов", text: "Победить «Чемпиона»", icon: "👑" },
  { id: "wins-10", name: "Гладиатор", text: "10 побед на арене", icon: "🏆" },
  { id: "zones-7", name: "Путешественник", text: "Побывать во всех местах острова", icon: "🗺️" },
  { id: "sky-chest", name: "Выше облаков", text: "Открыть сундук на парящих островах", icon: "☁️" },
  { id: "relics-8", name: "Искатель сокровищ", text: "Найти 8 золотых Глиммов", icon: "🏺" },
  { id: "rating-1100", name: "Восходящая звезда", text: "Рейтинг арены 1100", icon: "📈" },
];

/** Успехи в открытом мире. */
export type WorldLog = { relics: number[]; zones: string[]; day: string; shards: number; todayZones: string[]; chestDay: string; /** пойманные виды рыб, улов и голы за сегодня, лучший забег */ fish: string[]; catches: number; goals: number; best: number; raceDay: string; whale: boolean };
export type Extras = {
  world: WorldLog;
  crystals: number;
  day: string;
  quests: Quest[];
  chestDay: string;
  chestStreak: number;
  owned: string[];
  outfits: Record<string, Outfit>;
  bestStarfall: number;
  cupsStreak: number;
  questsDone: number;
  achievements: string[];
  rating: number;
  wins: number;
  losses: number;
};

const today = () => new Date().toISOString().slice(0, 10);
const yesterday = () => new Date(Date.now() - 86400000).toISOString().slice(0, 10);

function rollQuests(day: string): Quest[] {
  // Три задания на день, выбор зависит от даты
  let h = 0;
  for (const c of day) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const pool = [...QUEST_POOL];
  const out: Quest[] = [];
  while (out.length < 3) {
    h = (h * 1103515245 + 12345) >>> 0;
    const q = pool.splice(h % pool.length, 1)[0];
    out.push({ ...q, id: `${day}-${q.kind}`, progress: 0, claimed: false });
  }
  return out;
}

const fresh = (): Extras => ({
  world: { relics: [], zones: [], day: today(), shards: 0, todayZones: [], chestDay: "", fish: [], catches: 0, goals: 0, best: 0, raceDay: "", whale: false },
  crystals: 20,
  day: today(),
  quests: rollQuests(today()),
  chestDay: "",
  chestStreak: 0,
  owned: [],
  outfits: {},
  bestStarfall: 0,
  cupsStreak: 0,
  questsDone: 0,
  achievements: [],
  rating: 1000,
  wins: 0,
  losses: 0,
});

export function loadExtras(key: string): Extras {
  let e: Extras;
  try {
    const old = JSON.parse(localStorage.getItem(key) || "null");
    e = { ...fresh(), ...old };
    e.world = { ...fresh().world, ...old?.world };
  } catch {
    e = fresh();
  }
  if (e.world.day !== today()) e = { ...e, world: { ...e.world, day: today(), shards: 0, todayZones: [], catches: 0, goals: 0 } };
  if (e.day !== today()) e = { ...e, day: today(), quests: rollQuests(today()) };
  return e;
}

export function saveExtras(key: string, e: Extras) {
  try {
    localStorage.setItem(key, JSON.stringify(e));
  } catch {
    /* пусто */
  }
}

/** Засчитать событие для заданий. Возвращает новые данные и задания, которые только что выполнены. */
export function track(e: Extras, kind: QuestKind, amount = 1): { e: Extras; done: Quest[] } {
  const done: Quest[] = [];
  const quests = e.quests.map((q) => {
    if (q.kind !== kind || q.progress >= q.goal) return q;
    const progress = kind === "starScore" ? Math.max(q.progress, amount) : Math.min(q.goal, q.progress + amount);
    const n = { ...q, progress: Math.min(q.goal, progress) };
    if (n.progress >= n.goal) done.push(n);
    return n;
  });
  return { e: { ...e, quests }, done };
}

export const chestReady = (e: Extras) => e.chestDay !== today();
/** Сундук дня: награда растёт с серией (как ежедневный вход в мобильных играх). */
export function openChest(e: Extras): { e: Extras; reward: number } {
  const streak = e.chestDay === yesterday() ? e.chestStreak + 1 : 1;
  const reward = 10 + Math.min(streak, 7) * 5;
  return { e: { ...e, chestDay: today(), chestStreak: streak, crystals: e.crystals + reward }, reward };
}

/** Сундук на вершине парящих островов: тоже раз в день, но до него надо допрыгать. */
export const SKY_REWARD = 30;
export const RELIC_REWARD = 15;
/** Осколки: +1 💎 за каждые 3, не больше 90 осколков в день. */
export const SHARD_CAP = 90;
export const skyChestReady = (e: Extras) => e.world.chestDay !== today();
/** Новый вид рыбы, первый забег дня, кристаллы за улов и голы (не больше стольких раз в день). */
export const NEW_FISH = 5;
export const RACE_REWARD = 10;
export const CATCH_CAP = 15;
export const GOAL_CAP = 5;
export type WorldAct = { shard: true } | { zone: string } | { relic: number } | { chest: true } | { fish: string; gems: number } | { race: number } | { goal: true } | { whale: true };
export type WorldGain = { e: Extras; gems: number; done: Quest[] };
export function worldEvent(e: Extras, ev: WorldAct): WorldGain {
  const w = { ...e.world };
  let gems = 0;
  let done: Quest[] = [];
  if ("shard" in ev) {
    w.shards++;
    if (w.shards <= SHARD_CAP && w.shards % 3 === 0) gems = 1;
    const r = track(e, "shards");
    e = r.e;
    done = r.done;
  } else if ("zone" in ev) {
    if (!w.zones.includes(ev.zone)) w.zones = [...w.zones, ev.zone];
    if (!w.todayZones.includes(ev.zone)) {
      w.todayZones = [...w.todayZones, ev.zone];
      const r = track(e, "zones");
      e = r.e;
      done = r.done;
    }
  } else if ("relic" in ev) {
    if (!w.relics.includes(ev.relic)) {
      w.relics = [...w.relics, ev.relic];
      gems = RELIC_REWARD;
    }
  } else if ("fish" in ev) {
    if (w.catches < CATCH_CAP) gems = ev.gems;
    w.catches++;
    if (!w.fish.includes(ev.fish)) {
      w.fish = [...w.fish, ev.fish];
      gems += NEW_FISH;
    }
  } else if ("race" in ev) {
    if (w.raceDay !== today()) gems = RACE_REWARD;
    w.raceDay = today();
    w.best = w.best ? Math.min(w.best, ev.race) : ev.race;
  } else if ("goal" in ev) {
    if (w.goals < GOAL_CAP) gems = 1;
    w.goals++;
  } else if ("whale" in ev) {
    if (!w.whale) gems = 10;
    w.whale = true;
  } else if (skyChestReady(e)) {
    w.chestDay = today();
    gems = SKY_REWARD;
  }
  return { e: { ...e, world: w, crystals: e.crystals + gems }, gems, done };
}

export function unlock(e: Extras, id: string): { e: Extras; got?: Achievement } {
  if (e.achievements.includes(id)) return { e };
  return { e: { ...e, achievements: [...e.achievements, id] }, got: ACHIEVEMENTS.find((a) => a.id === id) };
}

// ---------- Реплики питомца ----------
type Mood = { satiety: number; mood: number; hatched: boolean; level: number; streak: number };
const pick = <T,>(a: T[]) => a[Math.floor(Math.random() * a.length)];

export function petSays(p: Mood, name: string): string {
  if (!p.hatched) return pick(["…тук-тук…", "*шевелится в скорлупе*", "Скоро увидимся!"]);
  if (p.satiety < 20) return pick(["Я голодный! 🍖", "Живот урчит…", "Покорми меня, пожалуйста!"]);
  if (p.mood < 25) return pick(["Мне скучно…", "Давай поиграем? 🥺", "Хнык…"]);
  if (p.streak >= 3) return pick([`Ты заходишь уже ${p.streak} дня подряд! 💞`, "Ты лучший хозяин!", "Обожаю наши дни вместе!"]);
  return pick([
    "Ещё! Ещё! 💜",
    "Хи-хи, щекотно!",
    `${name} любит тебя!`,
    "Пойдём ловить звёзды? ⭐",
    "Мне идёт эта шапочка?",
    `Я уже ${p.level} уровня!`,
    "Мур-р-р… то есть глим-м-м!",
    "Блестю! ✨",
  ]);
}

export type Wish = { kind: "feed" | "play" | "pat" | "dress"; text: string; until: number };
export function rollWish(t: number): Wish {
  const w = pick<Omit<Wish, "until">>([
    { kind: "feed", text: "Хочу вкусняшку!" },
    { kind: "play", text: "Поиграй со мной!" },
    { kind: "pat", text: "Погладь меня 3 раза!" },
    { kind: "dress", text: "Хочу обновку!" },
  ]);
  return { ...w, until: t + 60 };
}
