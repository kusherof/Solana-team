// Подключение кошелька с выходом из зависания.
// Стандартная кнопка wallet-adapter в состоянии «Connecting …» не реагирует на нажатия, а Phantom
// иногда не показывает запрос (например, когда его боковая панель открыта на настройках).
// Здесь попытку всегда можно повторить, отменить или начать заново.
import { useCallback, useEffect, useRef, useState } from "react";
import { useWallet } from "@solana/wallet-adapter-react";
import { useWalletModal } from "@solana/wallet-adapter-react-ui";

const HINT_AFTER = 5000;

type Provider = { connect?: () => Promise<unknown> };

function phantomProvider(): Provider | null {
  try {
    const w = window as any;
    return w.phantom?.solana ?? (w.solana?.isPhantom ? w.solana : null);
  } catch {
    return null;
  }
}

function explain(e: any): string {
  const text = String(e?.message ?? e ?? "");
  if (e?.code === 4001 || /reject|declin|denied/i.test(text)) return "Запрос отклонён в кошельке. Нажмите ещё раз и подтвердите подключение.";
  if (e?.code === -32002 || /already pending/i.test(text)) return "Phantom уже ждёт ответа на прошлый запрос. Откройте его и подтвердите подключение.";
  return "Phantom не смог подключиться. Разблокируйте его и попробуйте ещё раз.";
}

/** Забыть прошлую попытку и открыть страницу заново: режим devnet при этом сохраняется. */
function restart() {
  try {
    localStorage.removeItem("walletName");
  } catch {
    /* пусто */
  }
  location.reload();
}

export default function ConnectWallet() {
  const { wallets, wallet, select, connect, connected, connecting } = useWallet();
  const { setVisible } = useWalletModal();
  const [asking, setAsking] = useState(false);
  const [slow, setSlow] = useState(false);
  const [error, setError] = useState("");
  const attempt = useRef(0);
  const mounted = useRef(true);
  const live = useRef({ connected, wallet, connect });
  live.current = { connected, wallet, connect };

  const phantom = wallets.find((w) => w.adapter.name === "Phantom");
  const waiting = asking || connecting;

  useEffect(() => {
    setSlow(false);
    if (!waiting) return;
    const t = setTimeout(() => setSlow(true), HINT_AFTER);
    return () => clearTimeout(t);
  }, [waiting]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const start = useCallback(async () => {
    if (!phantom) {
      setVisible(true);
      return;
    }
    const id = ++attempt.current;
    // ошибка старой попытки не важна, а вот её успех засчитываем: игрок мог подтвердить первый запрос
    const last = () => mounted.current && attempt.current === id;
    setError("");
    setAsking(true);
    try {
      // сначала спрашиваем сам Phantom: такой запрос можно повторить, даже если прошлый завис
      const provider = phantomProvider();
      if (provider?.connect) await provider.connect();
      if (!mounted.current || live.current.connected) return;
      if (live.current.wallet?.adapter.name === phantom.adapter.name) await live.current.connect();
      else select(phantom.adapter.name);
      if (!provider?.connect) return;
      // разрешение есть, но адаптер застрял на прошлой попытке: после перезагрузки он войдёт сам
      await new Promise((r) => setTimeout(r, 3000));
      if (mounted.current && !live.current.connected) location.reload();
    } catch (e) {
      if (last()) setError(explain(e));
    } finally {
      if (last()) setAsking(false);
    }
  }, [phantom, select, setVisible]);

  return (
    <div className="connect-wallet">
      <div className="row-center">
        <button className="btn btn-play small" disabled={waiting && !slow} onClick={start}>
          {waiting && !slow ? (
            <>
              <span className="sign-spin" aria-hidden /> Жду ответа Phantom…
            </>
          ) : slow || error ? (
            "Попробовать ещё раз"
          ) : phantom ? (
            "Подключить Phantom"
          ) : (
            "Выбрать кошелёк"
          )}
        </button>
        {slow && (
          <button className="btn btn-ghost small" onClick={restart}>
            Обновить страницу
          </button>
        )}
      </div>
      <div role="status">
        {error && <p className="connect-error">{error}</p>}
        {slow && (
          <div className="connect-help">
            <b>Phantom не отвечает. Сделайте так:</b>
            <ol className="guide-path">
              <li>Если панель Phantom открыта на настройках, закройте её крестиком.</li>
              <li>Нажмите на значок Phantom в браузере и введите пароль, если он просит.</li>
              <li>Появился запрос на подключение? Нажмите в нём «Подключить» (Connect).</li>
              <li>Запроса нет? Нажмите здесь «Попробовать ещё раз», а если не помогло, «Обновить страницу».</li>
              <li>
                Phantom всё равно молчит? Откройте <b>chrome://extensions</b>, выключите его и включите снова, затем обновите страницу. Удалять расширение не нужно.
              </li>
            </ol>
          </div>
        )}
      </div>
    </div>
  );
}
