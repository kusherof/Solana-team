// Живые игроки в открытом мире. Прямых соединений между игроками нет, поэтому IP-адреса друг друга
// они не видят: всё идёт через публичные почтовые серверы MQTT. Адрес видит только сам сервер.
//
// Сервер и посторонние считаются недоверенными:
//  • у каждого входа своя пара ключей, id игрока — отпечаток открытого ключа, все сообщения подписаны,
//    так что писать или двигаться за другого нельзя;
//  • личные сообщения зашифрованы (ECDH P-256 + AES-GCM), сервер видит только шифр;
//  • всё, что пришло, проверяется и обрезается.
import { Mqtt } from "./mqtt";
import type { Emote } from "./pet3d";
import type { Avatar, Pose } from "./world3d";
import { ACCESSORIES, Outfit } from "./extras";

export type Channel = "world" | "near" | "pm";
export type Profile = Avatar & { player: string; level: number; addr?: string };
export type NetState = "off" | "connecting" | "on" | "error";
export type NetEvents = {
  onState: (s: NetState) => void;
  onJoin: (id: string, p: Profile, at: Pose | null) => void;
  onLeave: (id: string) => void;
  onMove: (id: string, p: Pose) => void;
  onChat: (id: string, ch: Channel, text: string) => void;
  onEmote: (id: string, k: Emote) => void;
};

export const MAX_CHAT = 160;
export const MAX_PEERS = 24;
const EMOTES: Emote[] = ["wave", "dance", "jump", "sit", "love", "spin", "sleep"];

const num = (v: unknown, lo: number, hi: number, d = lo) => (typeof v === "number" && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d);
/** Без управляющих символов, меток направления текста и лишних пробелов. */
export function cleanText(v: unknown, max: number): string {
  if (typeof v !== "string") return "";
  const s = v
    .slice(0, max * 4)
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g, " ")
    .replace(/\p{M}{3,}/gu, "")
    .replace(/\s+/g, " ")
    .trim();
  return [...s].slice(0, max).join("");
}
const BAD = /(?<![а-яё])(?:(?:на|по|о|ни|до|а|за)?ху[йеяию][а-яё]*|[а-яё]{0,5}пизд[а-яё]*|бля(?:д[а-яё]*|ть)?|[а-яё]{0,3}[её]б(?:а[нлт]|уч|ну|ло|ись)[а-яё]*|муда[а-яё]*|пид[ао]р[а-яё]*|сук[аи]|шлюх[а-яё]*|гандон[а-яё]*)(?![а-яё])|\b(?:fuck\w*|shit\w*|bitch\w*|cunt\w*|nigg\w*|fag\w*|whore\w*)\b/giu;
/** Мягкий фильтр: грубое слово превращается в звёздочки. */
export const tidy = (s: string) => s.replace(BAD, (m) => "✱".repeat(Math.min(6, m.length)));

export function readProfile(v: any): Profile | null {
  if (!v || typeof v !== "object" || !Array.isArray(v.dna) || v.dna.length !== 32) return null;
  const outfit: Outfit = {};
  for (const slot of ["hat", "face", "neck"] as const) {
    const a = ACCESSORIES.find((x) => x.id === v.outfit?.[slot] && x.slot === slot);
    if (a) outfit[slot] = a.id;
  }
  const addr = typeof v.addr === "string" && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(v.addr) ? v.addr : undefined;
  return {
    player: tidy(cleanText(v.player, 20)) || "Игрок",
    name: tidy(cleanText(v.name, 20)) || "Глимм",
    dna: v.dna.map((x: unknown) => Math.round(num(x, 0, 255))),
    stage: Math.round(num(v.stage, 1, 3)),
    form: Math.round(num(v.form, 0, 3)),
    level: Math.round(num(v.level, 1, 99)),
    outfit,
    addr,
  };
}
const readPose = (v: any): Pose | null =>
  Array.isArray(v) && v.length === 6
    ? { x: num(v[0], -140, 140, 0), y: num(v[1], -5, 80, 3), z: num(v[2], -140, 140, 0), yaw: num(v[3], -1e4, 1e4, 0) % (Math.PI * 2), speed: num(v[4], 0, 14, 0), air: !!v[5] }
    : null;

/** Не больше `n` событий за `ms`: защита от спама. */
class Limit {
  private t: number[] = [];
  constructor(private n: number, private ms: number) {}
  ok() {
    const now = performance.now();
    this.t = this.t.filter((x) => now - x < this.ms);
    if (this.t.length >= this.n) return false;
    this.t.push(now);
    return true;
  }
}
type Peer = { profile: Profile; pose: Pose | null; key: CryptoKey; dh: string; seq: number; seen: number; chat: Limit; emote: Limit; prof: Limit };
type Kind = "hi" | "pos" | "chat" | "emo" | "bye";
type Wire = { i: string; n: number; k: Kind; d: any };

const BROKERS = ["wss://broker.emqx.io:8084/mqtt", "wss://broker.hivemq.com:8884/mqtt"];
const EC = { name: "ECDSA", namedCurve: "P-256" } as const;
const DH = { name: "ECDH", namedCurve: "P-256" } as const;
const SIG = { name: "ECDSA", hash: "SHA-256" } as const;
/** Молчащий столько миллисекунд игрок считается ушедшим. */
const GONE = 14000;
const enc = new TextEncoder();
const dec = new TextDecoder();
const b64 = (b: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(b as ArrayBuffer))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64 = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const idOf = async (raw: Uint8Array) => b64(await crypto.subtle.digest("SHA-256", raw as BufferSource)).slice(0, 22);

export class WorldNet {
  private peers = new Map<string, Peer>();
  private links: Mqtt[] = [];
  private topic = "";
  private id = "";
  private sign!: CryptoKeyPair;
  private dh!: CryptoKeyPair;
  private pub = { v: "", e: "" };
  private secrets = new Map<string, Promise<CryptoKey>>();
  private seq = 0;
  private stop = false;
  private last = "";
  private lastAt = 0;
  private timers: number[] = [];
  private mine = new Limit(5, 8000);
  private strangers = new Limit(60, 10000);
  private hiAt = -1e9;
  private hiSoon = 0;
  /** сообщения разбираем строго по очереди: проверка подписи асинхронная */
  private queue: Promise<void> = Promise.resolve();
  private queued = 0;

  constructor(private me: Profile, private ev: NetEvents) {}

  async join(roomId = "island-1") {
    this.ev.onState("connecting");
    try {
      this.topic = `glimmo/world-v2/${roomId}`;
      this.sign = (await crypto.subtle.generateKey(EC, false, ["sign", "verify"])) as CryptoKeyPair;
      this.dh = (await crypto.subtle.generateKey(DH, false, ["deriveKey"])) as CryptoKeyPair;
      const v = new Uint8Array(await crypto.subtle.exportKey("raw", this.sign.publicKey));
      this.pub = { v: b64(v), e: b64(await crypto.subtle.exportKey("raw", this.dh.publicKey)) };
      this.id = await idOf(v);
      if (this.stop) return;
      // ?relay=ws://… — свой сервер для проверки
      const own = import.meta.env.DEV ? new URLSearchParams(location.search).get("relay") : null;
      this.links = (own ? [own] : BROKERS).map((url) => new Mqtt(url, this.topic, (b) => this.receive(b), () => this.hello(true)));
      const since = performance.now();
      let shown: NetState = "connecting";
      this.timers.push(
        window.setInterval(() => {
          const s: NetState = this.links.some((l) => l.open) ? "on" : performance.now() - since > 15000 ? "error" : "connecting";
          if (s !== shown) this.ev.onState((shown = s));
          const now = performance.now();
          for (const [id, p] of this.peers) if (now - p.seen > GONE) this.drop(id);
        }, 700),
        window.setInterval(() => this.hello(false), 20000),
      );
    } catch (e) {
      console.warn("Сеть мира недоступна", e);
      if (!this.stop) this.ev.onState("error");
    }
  }
  private drop(id: string) {
    if (this.peers.delete(id)) this.ev.onLeave(id);
    this.secrets.delete(id);
  }
  /** ask — попросить остальных тоже представиться. */
  private hello(ask: boolean) {
    this.hiAt = performance.now();
    this.send("hi", { p: this.me, ...this.pub, ask });
    if (this.last) this.send("pos", JSON.parse(this.last));
  }

  private receive(b: Uint8Array) {
    // очередь ограничена: лавина чужих пакетов не повесит игру
    if (b.length < 70 || b.length > 4096 || this.queued > 200) return;
    this.queued++;
    this.queue = this.queue.then(() => this.handle(b)).catch(() => {}).finally(() => void this.queued--);
  }
  private async handle(b: Uint8Array) {
    if (this.stop) return;
    const sig = b.slice(0, 64);
    const body = b.slice(64);
    const m = JSON.parse(dec.decode(body)) as Wire;
    if (typeof m?.i !== "string" || m.i === this.id || typeof m.n !== "number" || !Number.isFinite(m.n)) return;
    let p = this.peers.get(m.i);
    if (p && m.n <= p.seq) return; // повтор или копия со второго сервера
    let key = p?.key;
    if (!key) {
      // незнакомец сначала представляется, а его id обязан совпасть с отпечатком ключа
      if (m.k !== "hi" || this.peers.size >= MAX_PEERS || Math.abs(Date.now() - m.n) > 600_000 || !this.strangers.ok()) return;
      if (typeof m.d?.v !== "string" || typeof m.d?.e !== "string" || m.d.v.length > 100 || m.d.e.length > 100) return;
      const raw = unb64(m.d.v);
      if ((await idOf(raw)) !== m.i) return;
      key = await crypto.subtle.importKey("raw", raw as BufferSource, EC, false, ["verify"]);
    }
    if (!(await crypto.subtle.verify(SIG, key, sig as BufferSource, body as BufferSource)) || this.stop) return;
    if (p) {
      p.seq = m.n;
      p.seen = performance.now();
    }
    switch (m.k) {
      case "hi": {
        const prof = !p || p.prof.ok() ? readProfile(m.d.p) : null;
        if (!prof) return;
        const fresh = !p;
        const same = p && JSON.stringify(p.profile) === JSON.stringify(prof);
        if (p) p.profile = prof;
        else this.peers.set(m.i, (p = { profile: prof, pose: null, key, dh: m.d.e, seq: m.n, seen: performance.now(), chat: new Limit(6, 8000), emote: new Limit(6, 5000), prof: new Limit(6, 10000) }));
        if (!same) this.ev.onJoin(m.i, prof, p.pose);
        // новичку отвечаем с небольшим разбросом, чтобы не говорить хором
        if ((fresh || m.d.ask) && !this.hiSoon)
          this.hiSoon = window.setTimeout(() => {
            this.hiSoon = 0;
            if (!this.stop) this.hello(false);
          }, Math.max(1500 - (performance.now() - this.hiAt), 0) + Math.random() * 500);
        return;
      }
      case "bye":
        return this.drop(m.i);
      case "pos": {
        const pose = readPose(m.d);
        if (!p || !pose) return;
        p.pose = pose;
        return this.ev.onMove(m.i, pose);
      }
      case "emo":
        if (p && EMOTES.includes(m.d) && p.emote.ok()) this.ev.onEmote(m.i, m.d);
        return;
      case "chat": {
        if (!p || !p.chat.ok()) return;
        const ch: Channel = m.d?.c === "near" || m.d?.c === "pm" ? m.d.c : "world";
        if (ch !== "world" && !(Array.isArray(m.d.to) && m.d.to.includes(this.id))) return;
        const text = tidy(cleanText(ch === "pm" ? await this.open(m.i, p.dh, m.d) : m.d?.t, MAX_CHAT));
        if (text) this.ev.onChat(m.i, ch, text);
      }
    }
  }

  /* ---------- личные сообщения ---------- */
  private secret(id: string, dh: string) {
    let k = this.secrets.get(id);
    if (!k) {
      k = crypto.subtle
        .importKey("raw", unb64(dh) as BufferSource, DH, false, [])
        .then((pub) => crypto.subtle.deriveKey({ name: "ECDH", public: pub }, this.dh.privateKey, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]));
      this.secrets.set(id, k);
    }
    return k;
  }
  private async open(id: string, dh: string, d: any) {
    if (typeof d?.x !== "string" || typeof d?.iv !== "string") return "";
    const k = await this.secret(id, dh);
    return dec.decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(d.iv) as BufferSource }, k, unb64(d.x) as BufferSource));
  }
  private async whisper(id: string, text: string) {
    const p = this.peers.get(id);
    if (!p) return;
    const iv = crypto.getRandomValues(new Uint8Array(12));
    // добиваем до одной длины: по размеру шифра не видно, сколько написано
    const x = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await this.secret(id, p.dh), enc.encode(text.padEnd(MAX_CHAT, " ")));
    this.send("chat", { c: "pm", to: [id], iv: b64(iv), x: b64(x) });
  }

  private send(k: Kind, d: any) {
    if (!this.id) return;
    // номер растёт всегда: старый пакет нельзя прислать повторно
    this.seq = Math.max(this.seq + 1, Date.now());
    const body = enc.encode(JSON.stringify({ i: this.id, n: this.seq, k, d } satisfies Wire));
    crypto.subtle
      .sign(SIG, this.sign.privateKey, body as BufferSource)
      .then((s) => {
        const out = new Uint8Array(64 + body.length);
        out.set(new Uint8Array(s));
        out.set(body, 64);
        for (const l of this.links) l.publish(out);
      })
      .catch(() => {});
  }
  /** Раздаём своё положение 4 раза в секунду, а на месте — раз в 3 секунды. */
  startPose(get: () => Pose) {
    this.timers.push(
      window.setInterval(() => {
        const p = get();
        const r = (v: number) => Math.round(v * 100) / 100;
        const a = [r(p.x), r(p.y), r(p.z), r(p.yaw % (Math.PI * 2)), r(p.speed), p.air ? 1 : 0];
        const s = JSON.stringify(a);
        const now = performance.now();
        if (s === this.last && now - this.lastAt < 3000) return;
        this.last = s;
        // пока на острове никого, сеть не нагружаем
        if (!this.peers.size && now - this.lastAt < 3000) return;
        this.lastAt = now;
        this.send("pos", a);
      }, 250),
    );
  }
  setMe(p: Profile) {
    this.me = p;
    if (this.id) this.hello(false);
  }
  /** false — слишком часто пишете. */
  chat(ch: Channel, text: string, to?: string[]): boolean {
    if (!this.mine.ok()) return false;
    if (to && !to.length) return true;
    if (ch === "pm") to?.forEach((id) => void this.whisper(id, text).catch(() => {}));
    else this.send("chat", { c: ch, t: text, ...(to ? { to } : {}) });
    return true;
  }
  emote(k: Emote) {
    this.send("emo", k);
  }
  profile = (id: string) => this.peers.get(id)?.profile ?? null;
  leave() {
    this.send("bye", 0);
    this.stop = true;
    this.timers.forEach(clearInterval);
    clearTimeout(this.hiSoon);
    // даём прощанию уйти
    const l = this.links;
    setTimeout(() => l.forEach((x) => x.close()), 250);
    this.peers.clear();
    this.ev.onState("off");
  }
}
