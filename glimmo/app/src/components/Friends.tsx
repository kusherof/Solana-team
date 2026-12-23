// Раздел «Друзья»: имя игрока, заявки, список друзей и чат.
import { useCallback, useEffect, useRef, useState } from "react";
import PetSvg from "./PetSvg";
import { CopyButton } from "./DevnetGuide";
import { Pet, Params, TxResult, stageOf } from "../game/model";
import { Friend, MAX_TEXT, Msg, Player, SocialApi, nameOk, shortAddr, textOk } from "../game/social";
import { humanError } from "../game/chain";
import { sfx } from "../game/sound";
import { SECRET_WARN, looksSecret } from "../game/safety";

type Props = {
  api: SocialApi | null;
  /** программа друзей ещё не опубликована в devnet */
  missing: boolean;
  params: Params;
  busy: boolean;
  act: (label: string, f: () => Promise<TxResult>, after?: () => void) => Promise<void>;
  onTeam: (pet: Pet, owner: string) => void;
  onView: (pet: Pet) => void;
  onDemo: () => void;
  /** открыть окно подарка для этого друга */
  onGift: (addr: string) => void;
  /** меняется после подарка: питомцев друзей нужно прочитать заново */
  gifts: number;
  /** обновление списка друзей (бейдж в меню, напарники для 2 на 2) */
  onFriends: (f: Friend[]) => void;
};

const fmtTime = (ts: number) => new Date(ts * 1000).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
const QUICK = ["👋 Привет!", "Сыграем 2 на 2?", "Покажи своих Глиммов", "Вызываю на дуэль ⚔️"];

export default function Friends({ api, missing, params, busy, act, onTeam, onView, onDemo, onGift, gifts, onFriends }: Props) {
  const [name, setName] = useState<string | null>(null);
  const [draftName, setDraftName] = useState("");
  const [players, setPlayers] = useState<Player[]>([]);
  const [friends, setFriends] = useState<Friend[]>([]);
  const [pets, setPets] = useState<Record<string, Pet[]>>({});
  const [chat, setChat] = useState<string | null>(null);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [text, setText] = useState("");
  const [add, setAdd] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const list = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    if (!api) return;
    try {
      const [n, pl, fr] = await Promise.all([api.myName(), api.players(), api.friends()]);
      setName(n);
      setDraftName((d) => d || n || "");
      setPlayers(pl);
      setFriends(fr);
      onFriends(fr);
      setErr(null);
    } catch (e: any) {
      setErr(api.kind === "chain" ? humanError(e).message : e?.message ?? String(e));
    } finally {
      setLoading(false);
    }
  }, [api]);
  const loadChat = useCallback(async () => {
    if (!api || !chat) return;
    try {
      setMsgs(await api.messages(chat));
    } catch {
      /* пусто */
    }
  }, [api, chat]);

  useEffect(() => {
    load();
    const i = setInterval(() => !document.hidden && load(), api?.kind === "chain" ? 20000 : 1500);
    return () => clearInterval(i);
  }, [load]);
  useEffect(() => {
    loadChat();
    const i = setInterval(() => !document.hidden && loadChat(), api?.kind === "chain" ? 6000 : 800);
    return () => clearInterval(i);
  }, [loadChat]);
  useEffect(() => {
    list.current?.scrollTo({ top: list.current.scrollHeight, behavior: "smooth" });
  }, [msgs.length, chat]);
  useEffect(() => setPets({}), [gifts]);
  // питомцы друзей: аватарки и напарники для 2 на 2
  useEffect(() => {
    if (!api) return;
    const need = [...friends.map((f) => f.addr), ...players.map((p) => p.addr)].filter((a) => !(a in pets)).slice(0, 12);
    if (!need.length) return;
    Promise.all(need.map((a) => api.petsOf(a).catch(() => [] as Pet[]))).then((res) =>
      setPets((cur) => {
        const next = { ...cur };
        need.forEach((a, i) => (next[a] = res[i].filter((p) => p.hatched)));
        return next;
      }),
    );
  }, [api, friends, players]);

  if (missing || !api) {
    return (
      <main className="view">
        <div className="view-head">
          <h1>Друзья</h1>
        </div>
        <div className="panel hero">
          <h2>Друзья и чат скоро появятся в devnet</h2>
          <p>Программа glimmo_social ещё публикуется. А в демо друзья уже есть: игроки-боты принимают заявки, отвечают в чате и выходят напарниками в бой 2 на 2.</p>
          <button className="btn btn-play" onClick={onDemo}>
            Открыть демо
          </button>
        </div>
      </main>
    );
  }

  const incoming = friends.filter((f) => f.status === "incoming");
  const outgoing = friends.filter((f) => f.status === "outgoing");
  const mates = friends.filter((f) => f.status === "friend").sort((a, b) => (b.last?.ts ?? b.since) - (a.last?.ts ?? a.since));
  const known = new Set(friends.map((f) => f.addr));
  const suggest = players.filter((p) => !known.has(p.addr)).slice(0, 8);
  const cur = mates.find((f) => f.addr === chat) ?? null;
  const chain = api.kind === "chain";
  const avatar = (addr: string, size = 46) => {
    const p = pets[addr]?.[0];
    return p ? <PetSvg dna={p.dna} stage={stageOf(p, params)} form={p.form} mood={p.mood} satiety={p.satiety} size={size} /> : <span className="fr-noava">👤</span>;
  };
  const doAct = (label: string, f: () => Promise<TxResult>, after?: () => void) =>
    act(label, f, () => {
      after?.();
      load();
      loadChat();
    });
  const send = (t = text) => {
    if (!chat || !textOk(t) || busy) return;
    if (looksSecret(t)) return setErr(SECRET_WARN);
    sfx.click();
    doAct("Сообщение", () => api.send(chat, t), () => setText(""));
  };
  const bytes = new TextEncoder().encode(text.trim()).length;

  return (
    <main className={`view friends-view ${cur ? "has-chat" : ""}`}>
      <div className="view-head">
        <h1>Друзья</h1>
        <p className="muted">
          {chain ? "Заявки и сообщения хранятся в программе glimmo_social в devnet: каждое действие — транзакция." : "Демо: игроки-боты принимают заявки и отвечают в чате."}
        </p>
      </div>
      {err && <p className="err">{err}</p>}
      <div className="friends-layout">
        <div className="friends-side">
          <div className="panel">
            <h2>Ваш профиль</h2>
            <div className="fr-form">
              <input value={draftName} maxLength={24} placeholder="Ваше имя в игре" onChange={(e) => setDraftName(e.target.value)} aria-label="Имя" />
              <button className="btn btn-play small" disabled={busy || !nameOk(draftName) || draftName.trim() === name} onClick={() => doAct("Имя игрока", () => api.setName(draftName))}>
                {name ? "Сохранить" : "Создать"}
              </button>
            </div>
            {!name && <p className="muted small">Имя увидят друзья и те, кто ищет игроков.{chain && " Профиль создаётся одной транзакцией."}</p>}
            {chain && (
              <div className="addr-row">
                <code>{api.myAddr}</code>
                <CopyButton text={api.myAddr} label="Мой адрес" />
              </div>
            )}
            {chain && <p className="muted small">Отправьте этот адрес другу, чтобы он добавил вас.</p>}
          </div>

          <div className="panel">
            <h2>Добавить друга</h2>
            <div className="fr-form">
              <input value={add} placeholder={chain ? "Адрес кошелька друга" : "Имя игрока"} onChange={(e) => setAdd(e.target.value)} aria-label="Адрес друга" />
              <button className="btn btn-play small" disabled={busy || !add.trim()} onClick={() => doAct("Заявка в друзья", () => api.request(add), () => setAdd(""))}>
                Отправить
              </button>
            </div>
            {chain && <p className="muted small">Заявка занимает место в блокчейне (≈0,02 SOL). SOL вернутся, если дружбу удалить.</p>}
            {suggest.length > 0 && (
              <>
                <h3 className="fr-sub">Игроки</h3>
                <ul className="fr-list">
                  {suggest.map((p) => (
                    <li key={p.addr} className="fr-row">
                      {avatar(p.addr, 40)}
                      <div className="fr-info">
                        <b>{p.name}</b>
                        <small className="muted">{p.bot ? `${pets[p.addr]?.length ?? 0} питомца` : shortAddr(p.addr)}</small>
                      </div>
                      <button className="btn btn-ghost small" disabled={busy} onClick={() => doAct("Заявка в друзья", () => api.request(p.addr))}>
                        ＋ В друзья
                      </button>
                    </li>
                  ))}
                </ul>
              </>
            )}
            {chain && !loading && suggest.length === 0 && <p className="muted small">Пока других игроков с профилем нет. Позовите друга по ссылке на игру.</p>}
          </div>
        </div>

        <div className="friends-main">
          {(incoming.length > 0 || outgoing.length > 0) && (
            <div className="panel">
              <h2>Заявки</h2>
              <ul className="fr-list">
                {incoming.map((f) => (
                  <li key={f.addr} className="fr-row incoming">
                    {avatar(f.addr, 40)}
                    <div className="fr-info">
                      <b>{f.name}</b>
                      <small className="muted">хочет дружить</small>
                    </div>
                    <button className="btn btn-play small" disabled={busy} onClick={() => doAct("Принять заявку", () => api.accept(f.addr), () => setChat(f.addr))}>
                      Принять
                    </button>
                    <button className="btn btn-ghost small" disabled={busy} onClick={() => doAct("Отклонить заявку", () => api.remove(f.addr))}>
                      ✕
                    </button>
                  </li>
                ))}
                {outgoing.map((f) => (
                  <li key={f.addr} className="fr-row">
                    {avatar(f.addr, 40)}
                    <div className="fr-info">
                      <b>{f.name}</b>
                      <small className="muted">ждём ответа…</small>
                    </div>
                    <button className="btn btn-ghost small" disabled={busy} onClick={() => doAct("Отменить заявку", () => api.remove(f.addr))}>
                      Отменить
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {cur ? (
            <div className="panel chat">
              <div className="chat-head">
                <button className="btn btn-ghost small chat-back" onClick={() => setChat(null)} aria-label="Назад к друзьям">
                  ←
                </button>
                {avatar(cur.addr, 44)}
                <div className="fr-info">
                  <b>{cur.name}</b>
                  <small className="muted">{chain ? shortAddr(cur.addr) : "друг"}</small>
                </div>
                <button className="btn btn-ghost small" disabled={busy} onClick={() => onGift(cur.addr)}>
                  🎁 Подарить
                </button>
              </div>
              {(pets[cur.addr]?.length ?? 0) > 0 && (
                <div className="chat-pets">
                  {pets[cur.addr]!.slice(0, 4).map((p) => (
                    <div key={p.key} className="chat-pet">
                      <button className="chat-pet-btn" onClick={() => onView(p)} title="Рассмотреть">
                        <PetSvg dna={p.dna} stage={stageOf(p, params)} form={p.form} size={54} />
                        <small>
                          {p.name} · ур. {p.level}
                        </small>
                      </button>
                      <button className="btn btn-ghost small" onClick={() => onTeam(p, cur.name)}>
                        👥 В команду
                      </button>
                    </div>
                  ))}
                </div>
              )}
              <div className="chat-list" ref={list}>
                {msgs.length === 0 && <p className="muted small chat-empty">Сообщений пока нет. Напишите первым!</p>}
                {msgs.map((m, i) => (
                  <div key={i} className={`bubble ${m.mine ? "mine" : ""}`}>
                    <span>{m.text}</span>
                    <small>{fmtTime(m.ts)}</small>
                  </div>
                ))}
              </div>
              <div className="chat-quick">
                {QUICK.map((q) => (
                  <button key={q} className="care-chip" disabled={busy} onClick={() => send(q)}>
                    {q}
                  </button>
                ))}
              </div>
              <form
                className="fr-form chat-input"
                onSubmit={(e) => {
                  e.preventDefault();
                  send();
                }}
              >
                <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Сообщение" aria-label="Сообщение" maxLength={MAX_TEXT} />
                <button className="btn btn-play small" disabled={busy || !textOk(text)}>
                  ➤
                </button>
              </form>
              <p className="muted small chat-foot">
                {bytes}/{MAX_TEXT} байт{chain && " · хранятся последние 16 сообщений, каждое подписывается в Phantom. Они лежат в открытом блокчейне: прочитать их может кто угодно"}
              </p>
              <button className="link danger" disabled={busy} onClick={() => doAct("Удалить из друзей", () => api.remove(cur.addr), () => setChat(null))}>
                Удалить из друзей
              </button>
            </div>
          ) : (
            <div className="panel">
              <h2>
                Друзья <span className="muted">{mates.length}</span>
              </h2>
              {loading && <p className="muted">Загружаю…</p>}
              {!loading && mates.length === 0 && <p className="muted">Друзей пока нет. Отправьте заявку игроку из списка{incoming.length ? " или примите входящую" : ""}.</p>}
              <ul className="fr-list">
                {mates.map((f) => (
                  <li key={f.addr}>
                    <button className="fr-row fr-btn" onClick={() => (sfx.click(), setChat(f.addr))}>
                      {avatar(f.addr)}
                      <div className="fr-info">
                        <b>{f.name}</b>
                        <small className="muted">{f.last ? `${f.last.mine ? "вы: " : ""}${f.last.text}` : "напишите первым"}</small>
                      </div>
                      <span className="fr-go">💬</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </div>
    </main>
  );
}
