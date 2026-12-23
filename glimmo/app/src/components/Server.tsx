// Связь с Solana: какие серверы отвечают этому браузеру и свой сервер игрока.
import { useEffect, useState } from "react";
import { OWN_RPC, ServerCheck, checkServer, checkServers, ownUrl, saveOwn } from "../game/rpc";

/** Проверка каждого сервера: по ней видно, где именно обрывается связь. */
export function ServerStatus() {
  const [list, setList] = useState<ServerCheck[] | null>(null);
  const run = () => {
    setList(null);
    checkServers().then(setList);
  };
  useEffect(run, []);
  return (
    <div className="srv" role="status">
      {list ? (
        list.map((s) => (
          <div key={s.name}>
            <span aria-hidden>{s.ok ? "🟢" : "🔴"}</span> <b>{s.name}</b> <span>{s.note}</span>
          </div>
        ))
      ) : (
        <div>Проверяю серверы Solana…</div>
      )}
      {list && (
        <button type="button" className="link-btn" onClick={run}>
          Проверить ещё раз
        </button>
      )}
    </div>
  );
}

/** Свой адрес сервера. Сохраняется, только если сервер ответил и это devnet. */
export function OwnServer() {
  const [text, setText] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const url = ownUrl(text);
    if (!url) return setNote("Нужен адрес devnet от Helius, QuickNode, Alchemy или OnFinality либо ключ Helius");
    setBusy(true);
    setNote("Проверяю…");
    const r = await checkServer(url);
    setBusy(false);
    if (!r.ok) return setNote(`Не подошёл: ${r.note}`);
    try {
      saveOwn(url);
      location.reload();
    } catch {
      setNote("Браузер не даёт сохранить адрес");
    }
  };
  if (OWN_RPC)
    return (
      <div className="srv-own">
        <span className="small">
          Свой сервер: <b>{new URL(OWN_RPC).hostname}</b>
        </span>
        <button type="button" className="btn btn-ghost small" onClick={() => (saveOwn(null), location.reload())}>
          Убрать
        </button>
      </div>
    );
  return (
    <form className="srv-own" onSubmit={save}>
      <input type="password" autoComplete="off" spellCheck={false} aria-label="Адрес своего сервера Solana или ключ Helius" placeholder="Адрес devnet или ключ Helius" value={text} onChange={(e) => setText(e.target.value)} />
      <button className="btn btn-ghost small" disabled={busy || !text.trim()}>
        Сохранить
      </button>
      <small className="muted" role="status">
        {note || "Адрес останется только в этом браузере"}
      </small>
    </form>
  );
}
