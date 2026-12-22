// Защита игроков в чатах: ссылки, выманивание секретов и свой список блокировок.

const LINK = new RegExp(
  [
    String.raw`(?:https?|wss?|ftp|ipfs|tg|phantom|solana):\/*\S+`,
    // точку в адресе любят отбивать пробелами: «сайт . com»
    String.raw`(?<![\p{L}\d.])[\p{L}\d-]+\s?[.。]\s?(?:com|net|org|xyz|io|ru|kz)(?![\p{L}\d])(?:[/?#]\S*)?`,
    String.raw`(?<![\p{L}\d.])(?:[\p{L}\d-]+[.。])+(?:com|net|org|io|app|xyz|gg|ru|kz|рф|su|site|online|top|link|click|fun|finance|exchange|shop|club|live|pro|info|biz|dev|store|space|website|icu|vip|bet|cash|money|zip|mov)(?![\p{L}\d])(?:[/?#]\S*)?`,
    // короткие адреса вроде t.me/имя узнаём по косой черте
    String.raw`(?<![\p{L}\d.])(?:[\p{L}\d-]+[.。])+[\p{L}]{2,}\/\S+`,
  ].join("|"),
  "giu",
);
/** Ссылки из чужих сообщений не показываем: через них чаще всего и крадут кошельки. */
export const maskLinks = (s: string) => s.replace(LINK, "[ссылка скрыта]");

const BAIT = /(?:сид|seed)[\s-]*(?:фраз|phrase)|секретн\S*\s+(?:фраз|слов|ключ)|приватн\S*\s+ключ|private\s*key|secret\s*(?:phrase|key|recovery)|recovery\s*phrase|мнемоник|mnemonic|(?:12|24|двенадцать)\s+(?:слов|words)|(?:connect|verify|подтверд\S*|подключ\S*)\s+(?:your\s+|свой\s+)?(?:wallet|кош\S*)|(?:раздач|удво)\S*\s+(?:sol|сол)|free\s+(?:sol|nft)|claim\s+(?:your|now)/iu;
/** Похоже на попытку выманить секрет от кошелька. */
export const isBait = (s: string) => BAIT.test(s);

/** Похоже на сид-фразу или приватный ключ: такое нельзя отправлять никому. */
export function looksSecret(s: string): boolean {
  if (/(?<![1-9A-HJ-NP-Za-km-z])[1-9A-HJ-NP-Za-km-z]{80,90}(?![1-9A-HJ-NP-Za-km-z])/.test(s) || /(?:\d{1,3}\s*,\s*){31,}\d{1,3}/.test(s)) return true;
  // двенадцать и больше английских слов подряд, как в списке BIP-39: от 3 до 8 букв
  let run = 0;
  for (const w of s.toLowerCase().split(/[\s,;.]+|\d+[.)]/)) {
    if (!w) continue;
    run = /^[a-z]{3,8}$/.test(w) ? run + 1 : 0;
    if (run >= 12) return true;
  }
  return false;
}
export const SECRET_WARN = "Это похоже на секретную фразу или ключ. Не отправляйте их никому, даже «поддержке»";

/* ---------- блокировки: хранятся в браузере и действуют при каждом входе ---------- */
export type Block = { id: string; addr?: string; name: string };
const KEY = "glimmo-blocks";
export function readBlocks(): Block[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || "[]");
    return Array.isArray(v) ? v.filter((b) => typeof b?.id === "string" && typeof b?.name === "string").slice(-200) : [];
  } catch {
    return [];
  }
}
export function writeBlocks(b: Block[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(b.slice(-200)));
  } catch {
    /* пусто */
  }
}
export const isBlocked = (list: Block[], id: string, addr?: string) => list.some((b) => b.id === id || (!!addr && b.addr === addr));
