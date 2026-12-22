// Пошаговый вход в devnet-версию: кошелёк, тестовая сеть, подключение, тестовые SOL.
// И короткое объяснение, зачем в игре SOL, FOOD и кристаллы.
import { useEffect, useState } from "react";
import type { GameState, Params, Pet } from "../game/model";
import { fmtDuration, now } from "../game/model";
import ConnectWallet from "./ConnectWallet";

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
  // узнать режим из страницы нельзя, поэтому игрок отмечает шаг сам
  const [testnet, setTestnet] = useState(() => {
    try {
      return localStorage.getItem("glimmo-testnet") === "1";
    } catch {
      return false;
    }
  });
  const markTestnet = (v: boolean) => {
    setTestnet(v);
    try {
      localStorage.setItem("glimmo-testnet", v ? "1" : "0");
    } catch {
      /* пусто */
    }
  };
  const siteUrl = demoOnly ? fullUrl : location.href.split("#")[0];
  const enoughSol = sol !== undefined && sol >= solNeed(eggPrice);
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
    done: testnet,
    title: testnet ? "Тестовая сеть включена" : "Включите тестовую сеть",
    body: (
      <>
        <ol className="guide-path">
          <li>Откройте Phantom и нажмите на свой аватар слева вверху.</li>
          <li>
            <b>Settings</b> (Настройки) → <b>Developer Settings</b> (Настройки разработчика).
          </li>
          <li>
            Включите <b>Testnet Mode</b> и выберите у Solana сеть <b>Devnet</b>.
          </li>
        </ol>
        <p className="muted small">
          Когда режим включён, вверху Phantom появляется полоска о тестовой сети. Без него Phantom показывает баланс настоящей сети (обычно 0) и пугает
          предупреждениями, хотя сама игра всегда работает только в devnet. Настоящие SOL игра не тратит.
        </p>
        <div className="row-center">
          <button className="btn btn-play small" onClick={() => markTestnet(true)}>
            ✓ Включил
          </button>
        </div>
      </>
    ),
  });

  if (!demoOnly) {
    steps.push({
      done: !!wallet,
      title: wallet ? `Кошелёк подключён · ${wallet.slice(0, 4)}…${wallet.slice(-4)}` : "Подключите кошелёк",
      body: wallet ? (
        <p>Игра видит ваш адрес. Phantom спросит подтверждение только для важного: купить яйцо, вылупить, потратить FOOD, сразиться на ставку. Бесплатная еда и игры идут без подписи.</p>
      ) : (
        <>
          <p>Закройте настройки Phantom, нажмите кнопку и подтвердите подключение в окне кошелька.</p>
          <ConnectWallet />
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
                  {busy ? "Прошу SOL у крана…" : "Получить SOL в один клик"}
                </button>
              )}
              <FaucetButton wallet={wallet} />
            </div>
            <p className="muted small">
              Кран в игре часто занят. Тогда нажмите вторую кнопку: адрес скопируется, а на сайте крана останется вставить его, выбрать Devnet и 0,5 или 1 SOL.
              Обычно можно взять дважды за 8 часов. Вернитесь сюда: баланс обновится сам.
            </p>
          </>
        ) : (
          <p className="muted small">
            После подключения здесь появится ваш адрес и кнопка «Получить SOL в один клик». Или возьмите их на{" "}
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
        <h1>Играть в devnet</h1>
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

/** Сколько SOL нужно на первое яйцо вместе с местом в блокчейне и комиссиями. */
export const solNeed = (eggPrice: number) => eggPrice / 1e9 + 0.015;

/** Копирует адрес и сразу открывает кран, чтобы осталось только вставить. */
export function FaucetButton({ wallet, className = "btn btn-ghost small" }: { wallet: string; className?: string }) {
  const [done, setDone] = useState(false);
  return (
    <a className={className} href={FAUCET} target="_blank" rel="noreferrer" onClick={() => void copyText(wallet).then(setDone)}>
      {done ? "✓ Адрес скопирован, вставьте на сайте" : "Скопировать адрес и открыть кран ↗"}
    </a>
  );
}

type JourneyProps = {
  state: GameState;
  pets: Pet[];
  params: Params;
  wallet: string;
  busy: boolean;
  onAirdrop: () => void;
  onAdopt: () => void;
  onHatch: (p: Pet) => void;
  onClaim: () => void;
  onFeed: (p: Pet) => void;
  onGo: (v: "arena" | "friends" | "world") => void;
};
/** Первые шаги в devnet: что сделать дальше и куда потратить токены. Каждый шаг — одна кнопка. */
export function Journey({ state, pets, params, wallet, busy, onAirdrop, onAdopt, onHatch, onClaim, onFeed, onGo }: JourneyProps) {
  const key = `glimmo-journey-${wallet}`;
  const [closed, setClosed] = useState(false);
  useEffect(() => {
    try {
      setClosed(localStorage.getItem(key) === "1");
    } catch {
      /* пусто */
    }
  }, [key]);
  if (closed) return null;
  const egg = pets.find((p) => !p.hatched);
  const pet = pets.find((p) => p.hatched);
  const wait = egg ? egg.hatchAt - now() : 0;
  const claimed = !!state.lastFoodClaim;
  const fed = pets.some((p) => p.timesFed > 0);
  const steps: { icon: string; title: string; done: boolean; text: string; cta?: React.ReactNode }[] = [
    {
      icon: "◎",
      title: "Тестовые SOL",
      done: pets.length > 0 || state.sol >= solNeed(params.eggPrice),
      text: `На кошельке ◎ ${state.sol.toFixed(3)}. На первое яйцо нужно ${solNeed(params.eggPrice).toFixed(3)}.`,
      cta: (
        <>
          <button className="btn btn-play small" disabled={busy} onClick={onAirdrop}>
            Получить SOL
          </button>
          <FaucetButton wallet={wallet} />
        </>
      ),
    },
    {
      icon: "🥚",
      title: "Купить яйцо",
      done: pets.length > 0,
      text: `Тратим ${params.eggPrice / 1e9} SOL: в кошелёк придёт NFT. Phantom попросит подтвердить транзакцию.`,
      cta: (
        <button className="btn btn-play small" disabled={busy} onClick={onAdopt}>
          Купить яйцо
        </button>
      ),
    },
    {
      icon: "🍖",
      title: "Забрать FOOD",
      done: claimed,
      text: `Кормушка бесплатно даёт ${params.foodPerClaim} FOOD раз в ${fmtDuration(params.foodCooldown)}. Подпись не нужна: еда запишется в блокчейн вместе со следующим вашим действием.`,
      cta: (
        <button className="btn btn-food small" disabled={busy} onClick={onClaim}>
          Забрать {params.foodPerClaim} 🍖
        </button>
      ),
    },
    {
      icon: "🐣",
      title: "Вылупить питомца",
      done: !!pet,
      text: wait > 0 ? `Яйцо греется, осталось ${fmtDuration(wait)}. Пока можно прогуляться по острову.` : "Гены и вид определятся прямо сейчас.",
      cta:
        wait > 0 || !egg ? (
          <button className="btn btn-ghost small" onClick={() => onGo("world")}>
            🌍 На остров
          </button>
        ) : (
          <button className="btn btn-play small" disabled={busy} onClick={() => onHatch(egg)}>
            Вылупить!
          </button>
        ),
    },
    {
      icon: "😋",
      title: "Потратить первый FOOD",
      done: fed,
      text: "1 FOOD сгорает и превращается в сытость и опыт питомца.",
      cta: (
        <button className="btn btn-feed small" disabled={busy || !pet || state.food < 1 || (pet?.satiety ?? 100) >= 100} onClick={() => pet && onFeed(pet)}>
          {pet && pet.satiety >= 100 ? "Питомец сыт, загляните позже" : "Покормить · 1 🍖"}
        </button>
      ),
    },
  ];
  const cur = steps.findIndex((s) => !s.done);
  const finish = () => {
    setClosed(true);
    try {
      localStorage.setItem(key, "1");
    } catch {
      /* пусто */
    }
  };
  return (
    <section className="panel journey" aria-label="Первые шаги в devnet">
      <ol className="journey-line">
        {steps.map((s, i) => (
          <li key={s.title} className={s.done ? "done" : i === cur ? "now" : ""}>
            <span>{s.done ? "✓" : s.icon}</span>
            <small>{s.title}</small>
          </li>
        ))}
      </ol>
      {cur >= 0 ? (
        <div className="journey-now">
          <div>
            <b>
              Шаг {cur + 1} из {steps.length}. {steps[cur].title}
            </b>
            <p className="muted">{steps[cur].text}</p>
          </div>
          <div className="row-center">{steps[cur].cta}</div>
        </div>
      ) : (
        <div className="journey-now">
          <div>
            <b>Готово, вы в игре! Куда ещё тратить токены</b>
            <p className="muted">
              🍖 FOOD: кормить, скрещивать взрослых (от {params.breedFoodCost}) и ставить в PvP. ◎ SOL: новые яйца и заявки в друзья.
            </p>
          </div>
          <div className="row-center">
            <button className="btn btn-ghost small" onClick={() => onGo("arena")}>
              ⚔️ PvP на FOOD
            </button>
            <button className="btn btn-ghost small" onClick={() => onGo("friends")}>
              👥 Друзья
            </button>
            <button className="btn btn-play small" onClick={finish}>
              Понятно
            </button>
          </div>
        </div>
      )}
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
            <li>комиссия сети за подтверждённое действие — около 0,00001 SOL</li>
            <li>место в блокчейне для питомца, его NFT и дружбы с другими игроками</li>
          </ul>
          <em>В devnet SOL бесплатные: их выдаёт кран.</em>
        </div>
        <div className="token">
          <span className="token-ico">🍖</span>
          <b>FOOD</b>
          <small>свой токен игры (SPL Token-2022)</small>
          <ul>
            <li>берётся бесплатно в кормушке раз в несколько минут</li>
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
