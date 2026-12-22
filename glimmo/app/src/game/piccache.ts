// Готовые снимки питомцев между посещениями: лежат в IndexedDB этого браузера.
// __LOOK__ меняется вместе с кодом внешности (см. vite.config.ts), и старые снимки стираются сами.
const LIMIT = 120;
let db: Promise<IDBDatabase | null> | undefined;

function open(): Promise<IDBDatabase | null> {
  return (db ??= new Promise((ok) => {
    try {
      const r = indexedDB.open("glimmo-pics", 1);
      r.onupgradeneeded = () => r.result.createObjectStore("pics").createIndex("t", "t");
      r.onsuccess = () => {
        tidy(r.result);
        ok(r.result);
      };
      r.onerror = r.onblocked = () => ok(null);
    } catch {
      ok(null); // приватный режим: просто рисуем заново
    }
  }));
}

/** Убираем снимки прошлых версий и самые старые сверх лимита. */
function tidy(d: IDBDatabase) {
  try {
    const s = d.transaction("pics", "readwrite").objectStore("pics");
    let n = 0;
    s.index("t").openKeyCursor(null, "prev").onsuccess = (e) => {
      const c = (e.target as IDBRequest<IDBCursor | null>).result;
      if (!c) return;
      if (!String(c.primaryKey).startsWith(`${__LOOK__}|`) || ++n > LIMIT) s.delete(c.primaryKey);
      c.continue();
    };
  } catch {
    /* пусто */
  }
}

export async function loadPic(key: string): Promise<string | undefined> {
  const d = await open();
  if (!d) return;
  return new Promise((ok) => {
    try {
      const r = d.transaction("pics").objectStore("pics").get(`${__LOOK__}|${key}`);
      r.onsuccess = () => ok(r.result?.url);
      r.onerror = () => ok(undefined);
    } catch {
      ok(undefined);
    }
  });
}

export async function savePic(key: string, url: string) {
  const d = await open();
  try {
    d?.transaction("pics", "readwrite").objectStore("pics").put({ url, t: Date.now() }, `${__LOOK__}|${key}`);
  } catch {
    /* место кончилось: не страшно */
  }
}
