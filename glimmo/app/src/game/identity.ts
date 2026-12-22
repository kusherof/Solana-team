// Кто вы на острове. Пара ключей живёт в браузере (наружу её нельзя достать даже отсюда), а id игрока —
// отпечаток открытого ключа. Кошелёк можно привязать к id бесплатной подписью: без неё адрес никому не показывается.
import { ed25519 } from "@noble/curves/ed25519";
import { PublicKey } from "@solana/web3.js";

export type Proof = { a: string; t: number; s: string };
export type Identity = { sign: CryptoKeyPair; dh: CryptoKeyPair; v: string; e: string; id: string; proof?: Proof };

export const EC = { name: "ECDSA", namedCurve: "P-256" } as const;
export const DH = { name: "ECDH", namedCurve: "P-256" } as const;
export const b64 = (b: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(b as ArrayBuffer))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
export const unb64 = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
export const idOf = async (raw: Uint8Array) => b64(await crypto.subtle.digest("SHA-256", raw as BufferSource)).slice(0, 22);

/** Подтверждение действует неделю. */
const WEEK = 7 * 86400_000;
const SITE = import.meta.env.VITE_SITE || "kusherof.github.io/Solana-team";
const proofText = (id: string, addr: string, till: number) =>
  `Glimmo: это мой кошелёк\n\nПодпись бесплатная. Это не транзакция, доступа к средствам она не даёт.\n\nСайт: ${SITE}\nКошелёк: ${addr}\nИгрок: ${id}\nДействует до: ${new Date(till).toISOString()}`;

export async function makeProof(id: string, addr: string, signMessage: (m: Uint8Array) => Promise<Uint8Array>): Promise<Proof> {
  const t = Date.now() + WEEK;
  const p = { a: addr, t, s: b64(await signMessage(new TextEncoder().encode(proofText(id, addr, t)))) };
  if (!checkProof(id, p)) throw new Error("Кошелёк вернул неверную подпись");
  return p;
}
/** Адрес кошелька, если подпись верна, не просрочена и сделана именно для этого игрока. */
export function checkProof(id: string, p: any): string | null {
  try {
    const now = Date.now();
    if (typeof p?.a !== "string" || typeof p.s !== "string" || typeof p.t !== "number" || p.a.length > 44 || p.s.length !== 86) return null;
    if (!(p.t > now && p.t < now + WEEK + 600_000)) return null;
    const key = new PublicKey(p.a);
    if (key.toBase58() !== p.a) return null;
    return ed25519.verify(unb64(p.s), new TextEncoder().encode(proofText(id, p.a, p.t)), key.toBytes(), { zip215: false }) ? p.a : null;
  } catch {
    return null;
  }
}

/* ---------- хранение ---------- */
const store = <T,>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>) =>
  new Promise<T>((ok, no) => {
    const o = indexedDB.open("glimmo", 1);
    o.onupgradeneeded = () => o.result.createObjectStore("me");
    o.onerror = () => no(o.error);
    o.onsuccess = () => {
      const q = f(o.result.transaction("me", mode).objectStore("me"));
      q.onsuccess = () => (ok(q.result), o.result.close());
      q.onerror = () => (no(q.error), o.result.close());
    };
  });
export const saveIdentity = (me: Identity) => store("readwrite", (s) => s.put(me, "id")).catch(() => {});

async function create(): Promise<Identity> {
  const sign = (await crypto.subtle.generateKey(EC, false, ["sign", "verify"])) as CryptoKeyPair;
  const dh = (await crypto.subtle.generateKey(DH, false, ["deriveKey"])) as CryptoKeyPair;
  const v = new Uint8Array(await crypto.subtle.exportKey("raw", sign.publicKey));
  return { sign, dh, v: b64(v), e: b64(await crypto.subtle.exportKey("raw", dh.publicKey)), id: await idOf(v) };
}
/** Эта вкладка держит постоянный id; вторая вкладка того же браузера получит временный. */
const holdsId = () =>
  new Promise<boolean>((ok) => {
    if (typeof navigator === "undefined" || !navigator.locks) return ok(false);
    navigator.locks.request("glimmo-id", { ifAvailable: true }, (l) => (ok(!!l), l ? new Promise<void>(() => {}) : undefined)).catch(() => ok(false));
  });
let mine: Promise<Identity> | null = null;
export const myIdentity = () =>
  (mine ??= (async () => {
    if (!(await holdsId())) return create();
    const old = await store<Identity | undefined>("readonly", (s) => s.get("id")).catch(() => undefined);
    if (old?.sign?.privateKey && old.dh?.privateKey && old.id) return old;
    const me = await create();
    await saveIdentity(me);
    return me;
  })());
export const freshIdentity = create;
