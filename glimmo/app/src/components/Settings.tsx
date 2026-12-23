// Окно настроек: одно на всю игру, открывается кнопкой ⚙ в любом разделе, в мире и на арене.
import { useEffect, useRef, useState } from "react";
import { DEFAULTS, Settings as S, setSettings, showSettings, useSettings, useSettingsOpen } from "../game/settings";
import { gpuKind, gpuShort } from "../game/gpu";
import { meter } from "../game/perf";
import { Block, readBlocks, writeBlocks } from "../game/safety";
import { sfx } from "../game/sound";
import { GpuSteps } from "./GpuHint";
import { has3D } from "./Pet3D";
import { OwnServer, ServerStatus } from "./Server";

const touch = typeof matchMedia !== "undefined" && matchMedia("(pointer: coarse)").matches;
const TABS = [
  ["video", "🖼️", "Графика"],
  ["sound", "🔊", "Звук"],
  ["keys", "🎮", "Управление"],
  ["people", "💬", "Общение"],
  ["game", "🐾", "Игра"],
] as const;
type Tab = (typeof TABS)[number][0];
let lastTab: Tab = "video";

export function SettingsButton({ className = "chip chip-btn" }: { className?: string }) {
  return (
    <button className={className} title="Настройки" aria-label="Настройки" onClick={() => (sfx.click(), showSettings(true))}>
      ⚙️
    </button>
  );
}

function Row({ name, note, children }: { name: string; note?: string; children: React.ReactNode }) {
  return (
    <div className="set-row">
      <div>
        <b>{name}</b>
        {note && <small className="muted">{note}</small>}
      </div>
      {children}
    </div>
  );
}
function Seg<T extends string | number>({ name, note, value, items, onPick }: { name: string; note?: string; value: T; items: [T, string][]; onPick: (v: T) => void }) {
  return (
    <Row name={name} note={note}>
      <div className="seg" role="group" aria-label={name}>
        {items.map(([v, label]) => (
          <button key={v} type="button" className={value === v ? "on" : ""} aria-pressed={value === v} onClick={() => onPick(v)}>
            {label}
          </button>
        ))}
      </div>
    </Row>
  );
}
function Switch({ name, note, value, onPick, disabled }: { name: string; note?: string; value: boolean; onPick: (v: boolean) => void; disabled?: boolean }) {
  return (
    <Row name={name} note={note}>
      <button type="button" role="switch" className="switch" aria-checked={value} aria-label={name} disabled={disabled} onClick={() => onPick(!value)}>
        <i />
      </button>
    </Row>
  );
}
function Slider({ name, value, min, max, onPick, onDone }: { name: string; value: number; min: number; max: number; onPick: (v: number) => void; onDone?: () => void }) {
  return (
    <Row name={name}>
      <span className="set-range">
        <input type="range" aria-label={name} min={min} max={max} step={0.05} value={value} onChange={(e) => onPick(+e.target.value)} onPointerUp={onDone} onKeyUp={onDone} />
        <output>{Math.round(value * 100)}%</output>
      </span>
    </Row>
  );
}

type Props = { demo: boolean; onReset: () => void; onHelp: () => void; onTitle: () => void };

export default function SettingsWindow(p: Props) {
  return useSettingsOpen() ? <Window {...p} /> : null;
}

function Window({ demo, onReset, onHelp, onTitle }: Props) {
  const s = useSettings();
  const set = (v: Partial<S>) => setSettings(v);
  const [tab, setTabState] = useState<Tab>(lastTab);
  const setTab = (t: Tab) => setTabState((lastTab = t));
  const [blocks, setBlocks] = useState<Block[]>(readBlocks);
  const [sure, setSure] = useState<"" | "settings" | "demo">("");
  const box = useRef<HTMLDivElement>(null);
  const close = () => showSettings(false);
  useEffect(() => {
    const was = document.activeElement as HTMLElement | null;
    box.current?.focus();
    const k = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("keydown", k);
    return () => {
      window.removeEventListener("keydown", k);
      // в мире пробел — это прыжок, поэтому кнопка не должна оставаться выбранной
      if (was?.closest(".world")) was.blur();
      else was?.focus?.();
    };
  }, []);
  const unblock = (id: string) => {
    const left = readBlocks().filter((b) => b.id !== id);
    writeBlocks(left);
    setBlocks(left);
    window.dispatchEvent(new Event("glimmo-blocks"));
  };
  const leave = (f: () => void) => () => (close(), f());

  return (
    <div className="modal-back" onClick={close}>
      <div className="modal modal-wide set" role="dialog" aria-modal="true" aria-label="Настройки" tabIndex={-1} ref={box} onClick={(e) => e.stopPropagation()}>
        <div className="set-head">
          <h2>Настройки</h2>
          <button className="set-x" onClick={close} aria-label="Закрыть">
            ✕
          </button>
        </div>
        <div className="set-tabs" role="tablist" aria-label="Разделы настроек">
          {TABS.map(([id, icon, name]) => (
            <button key={id} role="tab" id={`set-${id}`} aria-selected={tab === id} aria-controls="set-body" className={tab === id ? "on" : ""} onClick={() => setTab(id)}>
              <span aria-hidden>{icon}</span>
              {name}
            </button>
          ))}
        </div>
        <div className="set-body" id="set-body" role="tabpanel" aria-labelledby={`set-${tab}`}>
          {tab === "video" && (
            <>
              <Seg name="Качество" note="Авто само подстраивается под устройство" value={s.quality} items={[["auto", "Авто"], ["high", "Красиво"], ["mid", "Средне"], ["low", "Быстро"]]} onPick={(quality) => set({ quality })} />
              <Seg name="Кадров в секунду" note="30 меньше всего греет устройство" value={s.fps} items={[[30, "30"], [60, "60"], [240, "Максимум"]]} onPick={(fps) => set({ fps })} />
              <Switch name="Тени" value={s.shadows} onPick={(shadows) => set({ shadows })} />
              {!touch && <Switch name="Свечение в мире" value={s.glow} onPick={(glow) => set({ glow })} />}
              <Seg name="Трава в мире" value={s.grass} items={[[0, "Нет"], [0.5, "Меньше"], [1, "Густая"]]} onPick={(grass) => set({ grass })} />
              <Switch name="Питомцы в 3D" note={has3D() ? "Дома и в коллекции" : "Этот браузер не умеет показывать 3D"} value={s.pets3d && has3D()} disabled={!has3D()} onPick={(pets3d) => set({ pets3d })} />
              <Switch name="Счётчик кадров" value={s.meter} onPick={(v) => set({ meter: v })} />
              {gpuShort() && (
                <Row name="Видеокарта">
                  <small className="muted set-gpu">{gpuShort()}</small>
                </Row>
              )}
              {!touch && gpuKind() !== "ok" && (
                <div className="small muted">
                  <GpuSteps />
                </div>
              )}
            </>
          )}
          {tab === "sound" && (
            <>
              <Switch name="Звук" value={s.sound} onPick={(sound) => (set({ sound }), sound && sfx.click())} />
              <Slider name="Громкость" value={s.volume} min={0} max={1} onPick={(volume) => set({ volume })} onDone={() => sfx.pat()} />
              {touch && <Switch name="Вибрация" value={s.buzz} onPick={(buzz) => set({ buzz })} />}
            </>
          )}
          {tab === "keys" && (
            <>
              {!touch && <Seg name="Камера мышью" value={s.mouse} items={[["hover", "За курсором"], ["drag", "С зажатой кнопкой"]]} onPick={(mouse) => set({ mouse })} />}
              <Slider name="Скорость камеры" value={s.sens} min={0.4} max={2} onPick={(sens) => set({ sens })} />
              <Switch name="Перевернуть по вертикали" value={s.invert} onPick={(invert) => set({ invert })} />
              {!touch && (
                <dl className="set-keys">
                  {[
                    ["W A S D", "идти"],
                    ["Shift", "бежать"],
                    ["Пробел", "прыжок"],
                    ["E", "действие"],
                    ["Q R", "повернуть камеру"],
                    ["Enter", "чат"],
                    ["M", "карта"],
                    ["1–6", "эмоции"],
                  ].map(([k, v]) => (
                    <div key={k}>
                      <dt>{k}</dt>
                      <dd>{v}</dd>
                    </div>
                  ))}
                </dl>
              )}
            </>
          )}
          {tab === "people" && (
            <>
              <Switch name="Гулять с другими игроками" note="Действует со следующего входа в мир" value={s.online} onPick={(online) => set({ online })} />
              <Seg name="Кто может писать мне лично" note="✓ — игроки с подтверждённым кошельком" value={s.pmFrom} items={[["all", "Все"], ["ok", "Только ✓"], ["none", "Никто"]]} onPick={(pmFrom) => set({ pmFrom })} />
              <Row name="Заблокированные">
                {blocks.length ? (
                  <div className="set-blocks">
                    {blocks.map((b) => (
                      <button key={b.id} type="button" onClick={() => unblock(b.id)} aria-label={`Разблокировать: ${b.name}`}>
                        {b.name} ✕
                      </button>
                    ))}
                  </div>
                ) : (
                  <small className="muted">Никого</small>
                )}
              </Row>
            </>
          )}
          {tab === "game" && (
            <>
              <Switch name="Меньше движения" note="Без парящих и мигающих элементов на страницах" value={s.calm} onPick={(calm) => set({ calm })} />
              <Switch name="Тряска камеры в бою" value={s.shake} onPick={(shake) => set({ shake })} />
              {import.meta.env.VITE_DEMO_ONLY !== "1" && (
                <Row name="Связь с Solana devnet" note="Если питомцы не загружаются, помогает свой бесплатный сервер">
                  <div className="srv-box">
                    <ServerStatus />
                    <OwnServer />
                  </div>
                </Row>
              )}
              <div className="set-acts">
                <button className="btn btn-ghost small" onClick={leave(onHelp)}>
                  Правила игры
                </button>
                <button className="btn btn-ghost small" onClick={leave(onTitle)}>
                  Главный экран
                </button>
                <button
                  className="btn btn-ghost small"
                  onClick={() => {
                    if (sure !== "settings") return setSure("settings");
                    set(DEFAULTS);
                    setSure("");
                  }}
                >
                  {sure === "settings" ? "Точно сбросить настройки?" : "Сбросить настройки"}
                </button>
                {demo && (
                  <button className="btn btn-ghost small danger" onClick={() => (sure === "demo" ? leave(onReset)() : setSure("demo"))}>
                    {sure === "demo" ? "Точно? Питомцы демо исчезнут" : "Начать демо заново"}
                  </button>
                )}
              </div>
            </>
          )}
        </div>
        <button className="btn btn-play set-done" onClick={close}>
          Готово
        </button>
      </div>
    </div>
  );
}

/** Счётчик кадров: считает кадры 3D-сцены, которая сейчас на экране. */
export function FpsMeter() {
  const { meter: on } = useSettings();
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!on) return;
    let was = meter.frames;
    let at = performance.now();
    const i = setInterval(() => {
      const now = performance.now();
      setN(Math.round(((meter.frames - was) * 1000) / (now - at)));
      was = meter.frames;
      at = now;
    }, 1000);
    return () => clearInterval(i);
  }, [on]);
  return on ? <div className="fps-meter">{n ? `${n} к/с` : "3D отдыхает"}</div> : null;
}
