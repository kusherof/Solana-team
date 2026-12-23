// Связь с Solana. Публичный сервер devnet отвечает ошибкой 429, если запросов слишком много
// (не больше 100 за 10 секунд с одного адреса), поэтому все запросы игры идут через одну очередь:
// одинаковые объединяются, при перегрузке очередь ждёт, а чтение переходит на запасной сервер.
import { Connection } from "@solana/web3.js";

export const PUBLIC_RPC = "https://api.devnet.solana.com";
/** Открытый devnet-сервер OnFinality, ключ не нужен. Туда уходит только чтение, транзакции никогда. */
export const SPARE_RPC = "https://solana-devnet.api.onfinality.io/public";
export const RPC_URL: string = import.meta.env.VITE_RPC_URL || PUBLIC_RPC;

type Host = { url: string; gap: number; next: number; rest: number; fails: number };
const host = (url: string, gap: number): Host => ({ url, gap, next: 0, rest: 0, fails: 0 });
const main = host(RPC_URL, 110);
const spare = RPC_URL === PUBLIC_RPC ? host(SPARE_RPC, 230) : null;

const TRIES = 6;
const TIMEOUT = 12_000;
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
async function turn(h: Host) {
  const at = Math.max(Date.now(), h.next, h.rest);
  h.next = at + h.gap;
  if (at > Date.now()) await sleep(at - Date.now());
}
/** Сервер отказал: даём ему отдохнуть, с каждым разом дольше. */
function tired(h: Host, after: string | null) {
  const asked = Number(after) * 1000;
  h.fails++;
  h.rest = Date.now() + (asked > 0 ? Math.min(asked, 20_000) : Math.min(12_000, 1000 * 2 ** (h.fails - 1)));
}

async function once(h: Host, body: string, read: boolean, init?: RequestInit): Promise<Response> {
  await turn(h);
  const stop = new AbortController();
  const t = read ? setTimeout(() => stop.abort(), TIMEOUT) : undefined;
  try {
    const r = await fetch(h.url, { ...init, body, signal: read ? stop.signal : undefined });
    const text = await r.text(); // внутри ожидания, чтобы предел времени действовал и на тело ответа
    return new Response(text, { status: r.status, statusText: r.statusText, headers: r.headers });
  } finally {
    clearTimeout(t);
  }
}

async function ask(body: string, read: boolean, init?: RequestInit): Promise<Response> {
  let last: Response | null = null;
  let err: unknown;
  for (let i = 0; i < TRIES; i++) {
    const h = read && spare && main.rest > Date.now() && spare.rest <= Date.now() ? spare : main;
    try {
      const r = await once(h, body, read, init);
      if (r.ok) {
        h.fails = 0;
        return r;
      }
      last = r;
      // 429 — слишком часто, 403 — сервер нас не пускает, 5xx — ему самому плохо
      if (r.status !== 429 && r.status !== 403 && r.status < 500) return r;
      if (!read && r.status !== 429) return r;
      tired(h, r.headers.get("retry-after"));
    } catch (e) {
      // отказ по лимиту иногда приходит без разрешения для браузера и выглядит как обрыв связи
      err = e;
      last = null;
      if (!read) throw e;
      tired(h, null);
      if (i >= 3) break;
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
