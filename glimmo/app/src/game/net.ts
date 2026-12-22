// Живые игроки в открытом мире. Сервера нет: браузеры находят друг друга через публичные
// реле Nostr и дальше общаются напрямую по WebRTC (библиотека trystero).
// Всё, что приходит от других игроков, считается недоверенным: проверяем и обрезаем.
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
const APP = "glimmo-world-v1";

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
type Peer = { profile: Profile | null; pose: Pose | null; chat: Limit; emote: Limit; prof: Limit };

export class WorldNet {
  private peers = new Map<string, Peer>();
  private room: any = null;
  private act: Record<string, any> = {};
  private stop = false;
  private last = "";
  private lastAt = 0;
  private timer = 0;
  private watch = 0;
  private mine = new Limit(5, 8000);

  constructor(private me: Profile, private ev: NetEvents) {}

  async join(roomId = "island-1") {
    this.ev.onState("connecting");
    try {
      const { joinRoom, getRelaySockets } = await import("trystero");
      if (this.stop) return;
      // ?relay=ws://… — своё реле для проверки
      const own = import.meta.env.DEV ? new URLSearchParams(location.search).get("relay") : null;
      const room: any = joinRoom({ appId: APP, identity: "none", ...(own ? { relayConfig: { urls: [own] } } : {}) } as any, roomId);
      this.room = room;
      for (const k of ["prof", "pos", "chat", "emo"]) this.act[k] = room.makeAction(k);
      room.onPeerJoin(({ peerId }: { peerId: string }) => {
        if (this.peers.size >= MAX_PEERS) return;
        this.peer(peerId);
        this.send("prof", this.me, peerId);
        if (this.last) this.send("pos", JSON.parse(this.last), peerId);
      });
      room.onPeerLeave(({ peerId }: { peerId: string }) => {
        const p = this.peers.get(peerId);
        this.peers.delete(peerId);
        if (p?.profile) this.ev.onLeave(peerId);
      });
      this.act.prof.onMessage((d: any, { peerId }: any) => {
        const p = this.peers.get(peerId);
        const prof = p && p.prof.ok() ? readProfile(d) : null;
        if (!p || !prof) return;
        p.profile = prof;
        this.ev.onJoin(peerId, prof, p.pose);
      });
      this.act.pos.onMessage((d: any, { peerId }: any) => {
        const p = this.peers.get(peerId);
        const pose = p && readPose(d);
        if (!p || !pose) return;
        p.pose = pose;
        if (p.profile) this.ev.onMove(peerId, pose);
      });
      this.act.chat.onMessage((d: any, { peerId }: any) => {
        const p = this.peers.get(peerId);
        if (!p?.profile || !p.chat.ok()) return;
        const text = tidy(cleanText(d?.t, MAX_CHAT));
        const ch: Channel = d?.c === "near" || d?.c === "pm" ? d.c : "world";
        if (text) this.ev.onChat(peerId, ch, text);
      });
      this.act.emo.onMessage((d: any, { peerId }: any) => {
        const p = this.peers.get(peerId);
        if (p?.profile && EMOTES.includes(d) && p.emote.ok()) this.ev.onEmote(peerId, d);
      });
      // честный статус: «в сети», только когда открыто хотя бы одно реле или уже есть собеседник
      const since = performance.now();
      let shown: NetState = "connecting";
      this.watch = window.setInterval(() => {
        const open = this.peers.size > 0 || Object.values(getRelaySockets()).some((x) => x?.readyState === 1);
        const s: NetState = open ? "on" : performance.now() - since > 15000 ? "error" : "connecting";
        if (s !== shown) this.ev.onState((shown = s));
      }, 700);
    } catch (e) {
      console.warn("Сеть мира недоступна", e);
      if (!this.stop) this.ev.onState("error");
    }
  }
  private peer(id: string) {
    let p = this.peers.get(id);
    if (!p) this.peers.set(id, (p = { profile: null, pose: null, chat: new Limit(6, 8000), emote: new Limit(6, 5000), prof: new Limit(6, 10000) }));
    return p;
  }
  private send(k: string, d: any, target?: string | string[]) {
    try {
      const r = this.act[k]?.send(d, target ? { target } : undefined);
      r?.catch?.(() => {});
    } catch {
      /* собеседник уже отключился */
    }
  }
  /** Раздаём своё положение 8 раз в секунду, а на месте — раз в 3 секунды. */
  startPose(get: () => Pose) {
    this.timer = window.setInterval(() => {
      if (!this.peers.size) return;
      const p = get();
      const r = (v: number) => Math.round(v * 100) / 100;
      const a = [r(p.x), r(p.y), r(p.z), r(p.yaw), r(p.speed), p.air ? 1 : 0];
      const s = JSON.stringify(a);
      const now = performance.now();
      if (s === this.last && now - this.lastAt < 3000) return;
      this.last = s;
      this.lastAt = now;
      this.send("pos", a);
    }, 125);
  }
  setMe(p: Profile) {
    this.me = p;
    if (this.peers.size) this.send("prof", p);
  }
  /** false — слишком часто пишете. */
  chat(ch: Channel, text: string, to?: string[]): boolean {
    if (!this.mine.ok()) return false;
    if (to && !to.length) return true;
    this.send("chat", { c: ch, t: text }, to);
    return true;
  }
  emote(k: Emote) {
    this.send("emo", k);
  }
  profile = (id: string) => this.peers.get(id)?.profile ?? null;
  leave() {
    this.stop = true;
    clearInterval(this.timer);
    clearInterval(this.watch);
    try {
      this.room?.leave();
    } catch {
      /* пусто */
    }
    this.peers.clear();
    this.ev.onState("off");
  }
}
