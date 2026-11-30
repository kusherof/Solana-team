// Пошаговый вход в devnet-версию: кошелёк, тестовая сеть, подключение, тестовые SOL.
// И короткое объяснение, зачем в игре SOL, FOOD и кристаллы.
import { useState } from "react";
import { WalletMultiButton } from "@solana/wallet-adapter-react-ui";

export const IS_MOBILE = typeof navigator !== "undefined" && /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
const IS_IOS = typeof navigator !== "undefined" && /iPhone|iPad|iPod/i.test(navigator.userAgent);
const FAUCET = "https://faucet.solana.com";
const PHANTOM_DESKTOP = "https://phantom.com/download";
const PHANTOM_IOS = "https://apps.apple.com/app/phantom-solana-wallet/id1598432977";
const PHANTOM_ANDROID = "https://play.google.com/store/apps/details?id=app.phantom";

/** Есть ли в этом браузере кошелёк Phantom (расширение или встроенный браузер приложения). */
export function hasPhantom(): boolean {
  try {
    const w = window as any;
    return !!(w.phantom?.solana?.isPhantom || w.solana?.isPhantom);
  } catch {
    return false;
  }
}

/** Открыть страницу во встроенном браузере Phantom (сработает, только если приложение установлено). */
export const phantomBrowseLink = (url: string) => `https://phantom.app/ul/browse/${encodeURIComponent(url)}?ref=${encodeURIComponent(new URL(url).origin)}`;

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  }
}

export function CopyButton({ text, label = "Скопировать" }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      className="btn btn-ghost small"
      onClick={async () => {
        if (await copyText(text)) {
          setDone(true);
          setTimeout(() => setDone(false), 1600);
        }
      }}
    >
      {done ? "✓ Скопировано" : `⧉ ${label}`}
    </button>
  );
}

type Props = {
  /** Сборка «только демо» (копия игры внутри Claude): кошелёк здесь не подключить. */
  demoOnly: boolean;
  fullUrl: string;
  wallet?: string;
  sol?: number;
  eggPrice?: number;
  busy?: boolean;
  onAirdrop?: () => void;
  onDemo: () => void;
};

export function DevnetGuide({ demoOnly, fullUrl, wallet, sol, eggPrice = 50_000_000, busy, onAirdrop, onDemo }: Props) {
  const phantom = !demoOnly && hasPhantom();
  const siteUrl = demoOnly ? fullUrl : location.href.split("#")[0];
  const enoughSol = sol !== undefined && sol >= eggPrice / 1e9 + 0.01;
  const steps: { done: boolean; title: string; body: React.ReactNode }[] = [];

  if (demoOnly) {
    steps.push({
      done: false,
      title: "Откройте сайт игры",
      body: (
        <>
          <p>Эта копия игры открыта внутри Claude, а сюда кошелёк подключиться не может. Devnet-версия живёт на сайте проекта.</p>
          <div className="row-center">
            <a className="btn btn-play small" href={fullUrl} target="_blank" rel="noreferrer">
              Открыть сайт ↗
            </a>
            <CopyButton text={fullUrl} label="Скопировать ссылку" />
          </div>
          <p className="muted small">Если кнопка ничего не открыла, скопируйте ссылку и вставьте её в адресную строку браузера.</p>
        </>
      ),
    });
  }

  steps.push({
    done: phantom,
    title: phantom ? "Phantom найден" : "Установите кошелёк Phantom",
    body: phantom ? (
      <p>Кошелёк уже есть в этом браузере.</p>
    ) : IS_MOBILE ? (
      <>
        <p>На телефоне кошелёк работает внутри приложения Phantom: у него свой браузер, и игру нужно открыть там.</p>
        <div className="row-center">
          <a className="btn btn-ghost small" href={IS_IOS ? PHANTOM_IOS : PHANTOM_ANDROID} target="_blank" rel="noreferrer">
            {IS_IOS ? "App Store ↗" : "Google Play ↗"}
          </a>
        </div>
        <p>Когда приложение установлено:</p>
        <div className="row-center">
          <a className="btn btn-play small" href={phantomBrowseLink(siteUrl)}>
            Открыть игру в Phantom
          </a>
          <CopyButton text={siteUrl} label="Скопировать ссылку" />
        </div>
        <p className="muted small">
          Без установленного Phantom эта кнопка ведёт на пустую страницу. Тогда откройте Phantom, нажмите 🔍 внизу и вставьте скопированную ссылку.
        </p>
      </>
    ) : (
      <>
        <p>Это бесплатное расширение для Chrome, Edge, Brave и Firefox. После установки создайте кошелёк и обновите эту страницу.</p>
        <div className="row-center">
          <a className="btn btn-play small" href={PHANTOM_DESKTOP} target="_blank" rel="noreferrer">
            Скачать Phantom ↗
          </a>
        </div>
      </>
    ),
  });

  steps.push({
    done: false,
    title: "Включите тестовую сеть",
    body: (
      <p>
        В Phantom: <b>⚙ Настройки → Developer Settings → Testnet Mode</b>, сеть <b>Solana Devnet</b>. Игра и так работает в devnet, а этот режим нужен, чтобы
        Phantom показывал тестовый баланс и не предупреждал о незнакомой сети.
      </p>
    ),
  });

  if (!demoOnly) {
    steps.push({
      done: !!wallet,
      title: wallet ? `Кошелёк подключён · ${wallet.slice(0, 4)}…${wallet.slice(-4)}` : "Подключите кошелёк",
      body: wallet ? (
        <p>Игра видит ваш адрес. Каждое действие будет транзакцией, Phantom попросит её подписать.</p>
      ) : (
        <>
          <p>Нажмите кнопку и выберите Phantom.</p>
          <div className="row-center">
            <WalletMultiButton />
          </div>
          {!phantom && <p className="muted small">Если в списке нет Phantom, кошелёк не установлен в этом браузере (шаг выше).</p>}
        </>
      ),
    });
  }

  steps.push({
    done: enoughSol,
    title: enoughSol ? `Тестовые SOL есть · ◎ ${sol!.toFixed(3)}` : "Получите тестовые SOL",
    body: (
      <>
        <p>
          Тестовые SOL бесплатные и ничего не стоят. Нужно примерно <b>0,1 SOL</b>: {(eggPrice / 1e9).toFixed(2)} за яйцо и копейки на комиссии.
        </p>
        {wallet ? (
          <>
            <div className="addr-row">
              <code>{wallet}</code>
              <CopyButton text={wallet} label="Адрес" />
            </div>
            <div className="row-center">
              {onAirdrop && (
                <button className="btn btn-play small" disabled={busy} onClick={onAirdrop}>
                  Получить 1 SOL в один клик
                </button>
              )}
              <a className="btn btn-ghost small" href={FAUCET} target="_blank" rel="noreferrer">
                faucet.solana.com ↗
              </a>
            </div>
            <p className="muted small">
              Если кнопка не сработала (кран часто занят), откройте faucet.solana.com, вставьте адрес, выберите Devnet и 1 SOL. Через полминуты баланс обновится
              сам.
            </p>
          </>
        ) : (
          <p className="muted small">
            После подключения здесь появится ваш адрес и кнопка «Получить 1 SOL». Или возьмите их на{" "}
            <a href={FAUCET} target="_blank" rel="noreferrer">
              faucet.solana.com
            </a>
            : вставьте адрес из Phantom и выберите Devnet.
          </p>
        )}
      </>
    ),
  });

  steps.push({
    done: false,
    title: "Купите первое яйцо",
    body: <p>Дальше всё как в демо, только питомец станет NFT в вашем кошельке, а прогресс сохранится в блокчейне навсегда.</p>,
  });

  const current = steps.findIndex((s) => !s.done);
  return (
    <section className="view guide">
      <div className="view-head">
        <h1>👻 Играть в devnet</h1>
        <p className="muted">Devnet — тестовая сеть Solana. Всё по-настоящему: транзакции, NFT, токены. Только деньги игрушечные.</p>
      </div>
      <ol className="guide-steps">
        {steps.map((s, i) => (
          <li key={s.title} className={`panel guide-step ${s.done ? "done" : i === current ? "now" : ""}`}>
            <span className="guide-num">{s.done ? "✓" : i + 1}</span>
            <div>
              <h2>{s.title}</h2>
              {!s.done || i === current ? s.body : null}
            </div>
          </li>
        ))}
      </ol>
      <TokensCard />
      <div className="row-center">
        <button className="btn btn-ghost" onClick={onDemo}>
          Пока поиграть в демо (без кошелька)
        </button>
      </div>
    </section>
  );
}

/** Зачем нужны SOL, FOOD и кристаллы. */
export function TokensCard({ compact }: { compact?: boolean }) {
  return (
    <div className={`panel tokens ${compact ? "compact" : ""}`}>
      <h2>Зачем в игре токены</h2>
      <div className="token-grid">
        <div className="token">
          <span className="token-ico">◎</span>
          <b>SOL</b>
          <small>деньги сети Solana</small>
          <ul>
            <li>покупка яйца — 0,05 SOL уходят в казну игры</li>
            <li>комиссия сети за каждое действие — около 0,00001 SOL</li>
            <li>место в блокчейне для питомца, его NFT и дружбы с другими игроками</li>
          </ul>
          <em>В devnet SOL бесплатные: их выдаёт кран.</em>
        </div>
        <div className="token">
          <span className="token-ico">🍖</span>
          <b>FOOD</b>
          <small>свой токен игры (SPL Token-2022)</small>
          <ul>
            <li>берётся бесплатно в кормушке раз в несколько часов</li>
            <li>кормление: 1 FOOD = сытость и опыт</li>
            <li>скрещивание двух взрослых стоит FOOD</li>
            <li>ставка в PvP-дуэли: победитель забирает обе</li>
          </ul>
          <em>Выпускает только программа игры, купить его нельзя.</em>
        </div>
        <div className="token">
          <span className="token-ico">💎</span>
          <b>Кристаллы</b>
          <small>игровая валюта, не в блокчейне</small>
          <ul>
            <li>за мини-игры, задания, бои на арене и падающие звёзды</li>
            <li>тратятся на шапки, очки и украшения в гардеробе</li>
          </ul>
          <em>Сам питомец — NFT в вашем кошельке, его можно передать другу.</em>
        </div>
      </div>
    </div>
  );
}
