// Связь с Solana. Публичный сервер devnet отвечает ошибкой 429, если запросов слишком много
// (не больше 100 за 10 секунд с одного адреса), поэтому все запросы игры идут через одну очередь:
// одинаковые объединяются, при перегрузке очередь ждёт, а чтение переходит на запасной сервер.
import { Connection } from "@solana/web3.js";
import { OWN_HOSTS } from "./rpchosts";

export const PUBLIC_RPC = "https://api.devnet.solana.com";
/** Открытый devnet-сервер OnFinality, ключ не нужен. Туда уходит только чтение, транзакции никогда. */
export const SPARE_RPC = "https://solana-devnet.api.onfinality.io/public";

/* ---------- свой сервер игрока: адрес с ключом хранится только в его браузере ---------- */
const OWN_KEY = "glimmo-rpc";
const DEVNET_GENESIS = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
/** Приводит ввод к адресу. Подходит и один ключ Helius без адреса. */
export function ownUrl(text: string): string | null {
  const t = text.trim();
  if (/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(t)) return `https://devnet.helius-rpc.com/?api-key=${t}`;
  try {
    const u = new URL(t);
    // только известные поставщики: чужой сервер мог бы показывать игроку выдуманные данные
    return u.protocol === "https:" && !u.port && OWN_HOSTS.some((h) => u.hostname.endsWith(`.${h}`)) ? u.href : null;
  } catch {
    return null;
  }
}
function readOwn(): string | null {
  try {
    return ownUrl(localStorage.getItem(OWN_KEY) ?? "");
  } catch {
    return null;
  }
}
/** Записывает свой сервер или убирает его. Действует после перезагрузки страницы. */
export function saveOwn(url: string | null) {
  if (url) localStorage.setItem(OWN_KEY, url);
  else localStorage.removeItem(OWN_KEY);
}
export const OWN_RPC = readOwn();
const BASE_RPC: string = import.meta.env.VITE_RPC_URL || PUBLIC_RPC;
export const RPC_URL: string = OWN_RPC ?? BASE_RPC;

/** Отдых считаем отдельно для простых запросов и для тяжёлых списков: отказ в списке не должен задерживать саму игру. */
type Calm = { rest: number; fails: number };
type Host = { url: string; gap: number; next: number; light: Calm; heavy: Calm };
type Kind = "light" | "heavy";
const host = (url: string, gap: number): Host => ({ url, gap, next: 0, light: { rest: 0, fails: 0 }, heavy: { rest: 0, fails: 0 } });
const HEAVY = /"method"\s*:\s*"(getProgramAccounts|getTokenAccountsByOwner)"/;
const main = host(RPC_URL, 110);
/** По порядку предпочтения. Транзакции уходят только на первый. */
const hosts: Host[] = [main];
if (OWN_RPC) hosts.push(host(BASE_RPC, 110));
if (BASE_RPC === PUBLIC_RPC) hosts.push(host(SPARE_RPC, 230));

/** Первый сервер, который сейчас не отдыхает, а если отдыхают все, то тот, что освободится раньше. */
const pickHost = (k: Kind) => hosts.find((h) => h[k].rest <= Date.now()) ?? hosts.reduce((a, b) => (b[k].rest < a[k].rest ? b : a));

export type ServerCheck = { name: string; ok: boolean; note: string };
/** Прямой вопрос серверу мимо очереди: отвечает ли он этому браузеру и тестовая ли это сеть. */
export async function checkServer(url: string): Promise<ServerCheck> {
  const name = new URL(url).hostname; // без пути и ключа, чтобы ключ не попал на снимок экрана
  const stop = new AbortController();
  const t = setTimeout(() => stop.abort(), 8000);
  const from = Date.now();
  try {
    const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: '{"jsonrpc":"2.0","id":"1","method":"getGenesisHash"}', signal: stop.signal });
    if (r.status === 429) return { name, ok: false, note: "слишком много запросов (429)" };
    if (r.status === 401 || r.status === 403) return { name, ok: false, note: `не пускает (${r.status})` };
    if (!r.ok) return { name, ok: false, note: `ошибка ${r.status}` };
    const j = await r.json();
    if (j.error) return { name, ok: false, note: `ошибка ${j.error.code ?? ""}`.trim() };
    if (j.result !== DEVNET_GENESIS) return { name, ok: false, note: "это не devnet" };
    return { name, ok: true, note: `отвечает, ${Date.now() - from} мс` };
  } catch {
    return { name, ok: false, note: stop.signal.aborted ? "молчит 8 секунд" : "браузер не смог соединиться" };
  } finally {
    clearTimeout(t);
  }
}
export const checkServers = () => Promise.all(hosts.map((h) => checkServer(h.url)));

const TRIES = 6;
const TIMEOUT = 12_000;
/** Если есть кому ответить вместо него, молчащий сервер долго не ждём. */
const IMPATIENT = 4_000;
const MAX_ACTIVE = 4;
let active = 0;
const line: (() => void)[] = [];
const sleep = (ms: number) => new Promise<void>((ok) => setTimeout(ok, ms));

async function slot<T>(f: () => Promise<T>): Promise<T> {
  if (active >= MAX_ACTIVE) await new Promise<void>((ok) => line.push(ok));
  else active++;
  try {
    return await f();
  } finally {
    const next = line.shift();
    if (next) next();
    else active--;
  }
}

/** Ждём своей очереди на этом сервере, чтобы не выйти за его предел. */
async function turn(h: Host, k: Kind) {
  const at = Math.max(Date.now(), h.next, h[k].rest);
  h.next = at + h.gap;
  if (at > Date.now()) await sleep(at - Date.now());
}
/** Сервер отказал: даём ему отдохнуть, с каждым разом дольше. */
function tired(h: Calm, after: string | null) {
  const asked = Number(after) * 1000;
  h.fails++;
  h.rest = Date.now() + (asked > 0 ? Math.min(asked, 20_000) : Math.min(12_000, 1000 * 2 ** (h.fails - 1)));
}

async function once(h: Host, body: string, read: boolean, init?: RequestInit): Promise<Response> {
  const k: Kind = HEAVY.test(body) ? "heavy" : "light";
  await turn(h, k);
  const stop = new AbortController();
  const other = hosts.some((x) => x !== h && x[k].rest <= Date.now());
  const t = read ? setTimeout(() => stop.abort(), other ? IMPATIENT : TIMEOUT) : undefined;
  try {
    const r = await fetch(h.url, { ...init, body, signal: read ? stop.signal : undefined });
    const text = await r.text(); // внутри ожидания, чтобы предел времени действовал и на тело ответа
    return new Response(text, { status: r.status, statusText: r.statusText, headers: r.headers });
  } finally {
    clearTimeout(t);
  }
}

/** Отказ внутри успешного ответа: некоторые серверы так сообщают о лимите или о закрытом методе. */
const refused = (text: string) => /"error"\s*:\s*\{/.test(text.slice(0, 400)) && /"code"\s*:\s*(429|403|-32005|-32429|-32601|-32603|-32052|-32053)\b/.test(text.slice(0, 600));

async function ask(body: string, read: boolean, init?: RequestInit): Promise<Response> {
  let last: Response | null = null;
  let err: unknown;
  let cuts = 0;
  const k: Kind = HEAVY.test(body) ? "heavy" : "light";
  for (let i = 0; i < TRIES; i++) {
    const h = read ? pickHost(k) : main;
    try {
      const r = await once(h, body, read, init);
      if (r.ok && !(read && refused(await r.clone().text()))) {
        h[k].fails = 0;
        return r;
      }
      if (!read && r.status !== 429) return r;
      // 429 — слишком часто, 403 — сервер нас не пускает, 5xx — ему самому плохо.
      // Остальное у главного сервера — ошибка самого запроса, а у запасного он мог просто не уметь ответить
      if (h === main && !OWN_RPC && !r.ok && r.status !== 429 && r.status !== 403 && r.status < 500) return r;
      if (h === main || !last) last = r;
      tired(h[k], r.headers.get("retry-after"));
    } catch (e) {
      // отказ по лимиту иногда приходит без разрешения для браузера и выглядит как обрыв связи
      err = e;
      if (!read) throw e;
      tired(h[k], null);
      if (++cuts >= 4) break;
    }
  }
  if (last) return last;
  throw err;
}

const flying = new Map<string, Promise<{ id: string; r: Response }>>();
const ID = /"id"\s*:\s*"([^"]*)"/;

/** Замена fetch для Connection. */
export async function rpcFetch(_url: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const body = String(init?.body ?? "");
  let method = "";
  let id = "";
  let key = "";
  try {
    const q = JSON.parse(body);
    method = q.method ?? "";
    id = q.id ?? "";
    key = method + JSON.stringify(q.params ?? null);
  } catch {
    /* пусто */
  }
  // кран отвечает 429 по своей причине: повторять и останавливать из-за него очередь не нужно
  if (method === "requestAirdrop") return slot(() => once(main, body, false, init));
  if (method === "sendTransaction") return slot(() => ask(body, false, init));
  if (!method) return slot(() => ask(body, true, init));

  // тот же вопрос уже в пути: ждём один ответ на всех
  let p = flying.get(key);
  if (!p) {
    p = slot(() => ask(body, true, init)).then((r) => ({ id, r }));
    flying.set(key, p);
    const done = () => void flying.delete(key);
    p.then(done, done);
  }
  const got = await p;
  const text = await got.r.clone().text();
  return new Response(got.id === id ? text : text.replace(ID, (m, was) => (was === got.id ? `"id":"${id}"` : m)), { status: got.r.status, statusText: got.r.statusText });
}

let shared: Connection | null = null;
/** Одно соединение на всю игру: питомцы, друзья и дуэли не открывают каждый своё. */
export const connection = () => (shared ??= new Connection(RPC_URL, { commitment: "confirmed", fetch: rpcFetch as any, disableRetryOnRateLimit: true }));
