// Карта острова: маленькая у края экрана (следит за питомцем) и большая с местами, занятиями и игроками.
import { useEffect, useMemo, useRef, useState } from "react";
import { Place, RELICS, Target, World3D } from "../game/world3d";
import { ZONES, terrainPicture } from "../game/nature";
import { sfx } from "../game/sound";

const MAP = 200; // сторона карты в метрах
const MINI = 84; // сколько метров видно на маленькой карте
const ICONS: Record<string, string> = { shop: "👒", portal: "⚔️", fire: "🔥", chest: "🎁", fish: "🎣", race: "🏁", ball: "⚽" };
const icon = (p: Place) => (p.kind === "zone" ? ZONES.find((z) => z.id === p.id)!.icon : ICONS[p.kind] ?? "📍");

type Ref = React.MutableRefObject<World3D | null>;
type Who = { id: string; name: string; bot?: boolean };
type Pick = { key: string; icon: string; label: string; about: string; x: number; z: number; place?: Place };
/** Где на экране точка острова: k — увеличение, x и z — что в середине. */
type Eye = { k: number; x: number; z: number };

/** Примерный круг вокруг золотого Глимма: сам он всегда внутри, но не в середине. */
const hint = (id: number) => ({ x: RELICS[id].x + Math.cos(id * 2.4 + 1) * 7, z: RELICS[id].z + Math.sin(id * 2.4 + 1) * 7, r: 12 });

let picture: HTMLCanvasElement | null = null;
const ground = () => (picture ??= terrainPicture(400, MAP));

function paint(c: HTMLCanvasElement, w: World3D, eye: Eye, big: boolean, pins: Place[], spin: number) {
  const g = c.getContext("2d")!;
  const S = c.width;
  const px = (S / MAP) * eye.k; // точек на метр
  const X = (v: number) => (v - eye.x) * px + S / 2;
  const Z = (v: number) => (v - eye.z) * px + S / 2;
  const u = S / (big ? 640 : 150); // чтобы значки не зависели от размера холста
  g.fillStyle = "#3a54b0";
  g.fillRect(0, 0, S, S);
  g.imageSmoothingQuality = "high";
  g.drawImage(ground(), X(-MAP / 2), Z(-MAP / 2), MAP * px, MAP * px);
  const ring = (x: number, z: number, r: number, line: string, fill?: string) => {
    g.beginPath();
    g.arc(X(x), Z(z), r, 0, 7);
    if (fill) (g.fillStyle = fill), g.fill();
    g.strokeStyle = line;
    g.stroke();
  };
  g.lineWidth = 2 * u;
  if (big) {
    g.setLineDash([7 * u, 5 * u]);
    for (const r of w.relicSpots()) {
      const h = hint(r.id);
      ring(h.x, h.z, h.r * px, "#ffd35a", "rgba(255, 200, 60, .22)");
    }
    g.setLineDash([]);
  }
  // оставшийся путь
  const way = w.way();
  if (way.length > 1) {
    g.beginPath();
    way.forEach((p, i) => (i ? g.lineTo(X(p.x), Z(p.z)) : g.moveTo(X(p.x), Z(p.z))));
    g.lineJoin = g.lineCap = "round";
    g.strokeStyle = "rgba(42, 22, 88, .75)";
    g.lineWidth = 7 * u;
    g.stroke();
    g.strokeStyle = "#ffe08a";
    g.lineWidth = 3.5 * u;
    g.stroke();
  }
  if (!big) {
    g.font = `${15 * u}px sans-serif`;
    g.textAlign = "center";
    g.textBaseline = "middle";
    for (const p of pins) g.fillText(icon(p), X(p.x), Z(p.z));
  }
  g.lineWidth = 3 * u;
  const go = w.raceSpot();
  if (go) ring(go.x, go.z, 8 * u, "#ffc24a");
  for (const o of w.map()) {
    if (o.kind === "mate" || o.kind === "me") continue;
    g.lineWidth = 1.5 * u;
    ring(o.x, o.z, (o.kind === "player" ? 6.5 : 4.5) * u, "rgba(20,10,50,.8)", o.kind === "player" ? "#5ef2ff" : "#ffcf5a");
  }
  const t = w.aim;
  if (t) {
    // метка за краем маленькой карты прижимается к её ободку
    let a = X(t.x) - S / 2;
    let b = Z(t.z) - S / 2;
    const m = Math.hypot(a, b) / (S / 2 - 11 * u);
    if (!big && m > 1) (a /= m), (b /= m);
    g.beginPath();
    g.arc(a + S / 2, b + S / 2, (big ? 9 : 7) * u + Math.sin(spin * 5) * u, 0, 7);
    g.fillStyle = "#ff4f9a";
    g.fill();
    g.strokeStyle = "#fff";
    g.lineWidth = 2.5 * u;
    g.stroke();
  }
  const me = w.myPose();
  g.save();
  g.translate(X(me.x), Z(me.z));
  g.rotate(-me.yaw + Math.PI);
  g.scale(u * (big ? 1.25 : 1), u * (big ? 1.25 : 1));
  g.beginPath();
  g.moveTo(0, -11);
  g.lineTo(8, 9);
  g.lineTo(0, 4.5);
  g.lineTo(-8, 9);
  g.closePath();
  g.strokeStyle = "#2a1658";
  g.lineWidth = 3;
  g.stroke();
  g.fillStyle = "#fff";
  g.fill();
  g.restore();
}

/** Рисует карту несколько раз в секунду, пока она на экране. */
function usePaint(cv: React.RefObject<HTMLCanvasElement>, world: Ref, eye: () => Eye, big: boolean, pins: Place[]) {
  const f = useRef(eye);
  f.current = eye;
  useEffect(() => {
    let n = 0;
    const draw = () => {
      if (cv.current && world.current && !document.hidden) paint(cv.current, world.current, f.current(), big, pins, (n += 0.12));
    };
    draw();
    const i = setInterval(draw, 120);
    return () => clearInterval(i);
  }, [cv, world, big, pins]);
}

export function MiniMap({ world, ready, open, onOpen }: { world: Ref; ready: boolean; open: boolean; onOpen: () => void }) {
  const cv = useRef<HTMLCanvasElement>(null);
  const pins = useMemo(() => (ready ? world.current?.places() ?? [] : []), [ready, world]);
  usePaint(
    cv,
    world,
    () => {
      const p = world.current!.myPose();
      return { k: MAP / MINI, x: p.x, z: p.z };
    },
    false,
    pins,
  );
  return (
    <button className="w-mini" onClick={onOpen} aria-label="Открыть карту" aria-expanded={open}>
      <canvas ref={cv} width={300} height={300} />
    </button>
  );
}

type BigProps = { world: Ref; seen: string[]; relics: number; chest: boolean; people: Who[]; onClose: () => void; onNote: (t: string) => void };

export function BigMap({ world, seen, relics, chest, people, onClose, onNote }: BigProps) {
  const cv = useRef<HTMLCanvasElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const places = useMemo(() => world.current?.places() ?? [], [world]);
  const [eye, setEye] = useState<Eye>({ k: 1, x: 0, z: 0 });
  const [pick, setPick] = useState<Pick | null>(null);
  const [, tick] = useState(0);
  // расстояния в списке обновляются сами
  useEffect(() => {
    const i = setInterval(() => tick((n) => n + 1), 700);
    return () => clearInterval(i);
  }, []);
  useEffect(() => box.current?.focus({ preventScroll: true }), []);
  usePaint(cv, world, () => eye, true, places);

  const w = world.current;
  const me = w?.myPose() ?? { x: 0, z: 0 };
  const far = (p: { x: number; z: number }) => Math.round(Math.hypot(p.x - me.x, p.z - me.z));
  const clampEye = (e: Eye): Eye => {
    const k = Math.min(4, Math.max(1, e.k));
    const m = (MAP / 2) * (1 - 1 / k);
    return { k, x: Math.min(m, Math.max(-m, e.x)), z: Math.min(m, Math.max(-m, e.z)) };
  };
  const pos = (p: { x: number; z: number }) => ({ left: `${(((p.x - eye.x) * eye.k) / MAP + 0.5) * 100}%`, top: `${(((p.z - eye.z) * eye.k) / MAP + 0.5) * 100}%` });
  const onMap = (p: { x: number; z: number }) => Math.max(Math.abs(p.x - eye.x), Math.abs(p.z - eye.z)) * eye.k < MAP / 2;

  const choose = (p: Pick, look = false) => {
    sfx.click();
    setPick(p);
    if (look) setEye((e) => clampEye({ k: Math.max(e.k, 2), x: p.x, z: p.z }));
  };
  const ofPlace = (p: Place): Pick => ({
    key: p.id,
    icon: icon(p),
    label: p.label,
    x: p.x,
    z: p.z,
    place: p,
    about: p.kind === "zone" ? ZONES.find((z) => z.id === p.id)!.about : p.kind === "chest" ? (chest ? "Ждёт на вершине, наверх нужно допрыгать" : "Сегодня уже открыт, завтра будет полный") : "Занятие на острове",
  });
  const aim = (run: boolean) => {
    if (!w || !pick) return;
    const p = pick.place;
    const sky = p?.kind === "chest" ? places.find((q) => q.id === "sky")!.to : undefined;
    const t: Target = { ...(p ? p.to : { x: pick.x, z: pick.z }), label: pick.label, icon: pick.icon, ...(sky && { via: sky, y: w.chestY }) };
    if (!w.setTarget(t, run)) {
      onNote("Туда не дойти, но метка стоит");
      return onClose();
    }
    sfx.click();
    if (run) onClose();
  };
  const jump = () => {
    const p = pick?.place;
    if (!w || !p) return;
    sfx.level();
    w.setTarget(null);
    if (p.kind === "zone") w.teleport(p.id as (typeof ZONES)[number]["id"]);
    else if (p.kind === "chest") w.teleport("sky");
    else w.teleportTo(p.to);
    onClose();
  };

  /* перетаскивание, щипок и нажатие по карте */
  const fingers = useRef(new Map<number, { x: number; y: number }>());
  const moved = useRef(0);
  const size = () => cv.current!.getBoundingClientRect();
  const down = (e: React.PointerEvent) => {
    if (!fingers.current.size) moved.current = 0;
    fingers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const move = (e: React.PointerEvent) => {
    const f = fingers.current.get(e.pointerId);
    if (!f) return;
    const dx = e.clientX - f.x;
    const dy = e.clientY - f.y;
    moved.current += Math.hypot(dx, dy);
    const b = size().width;
    const other = [...fingers.current].find(([id]) => id !== e.pointerId)?.[1];
    const zoom = other ? Math.hypot(e.clientX - other.x, e.clientY - other.y) / Math.max(20, Math.hypot(f.x - other.x, f.y - other.y)) : 1;
    f.x = e.clientX;
    f.y = e.clientY;
    const part = other ? 0.5 : 1;
    setEye((v) => clampEye({ k: v.k * zoom, x: v.x - (dx * part * MAP) / (b * v.k), z: v.z - (dy * part * MAP) / (b * v.k) }));
  };
  const up = (e: React.PointerEvent) => {
    if (!fingers.current.delete(e.pointerId) || moved.current > 8 || e.type === "pointercancel" || !w) return;
    const b = size();
    const x = ((e.clientX - b.left) / b.width - 0.5) * (MAP / eye.k) + eye.x;
    const z = ((e.clientY - b.top) / b.height - 0.5) * (MAP / eye.k) + eye.z;
    if (!w.reachable(x, z)) return setPick(null), onNote("Там глубоко, выберите место на суше");
    choose({ key: "point", icon: "📍", label: "Точка на карте", about: "Питомец сам найдёт дорогу", x, z });
  };

  const folk = (w?.map() ?? [])
    .filter((u) => u.kind === "player" || u.kind === "npc")
    .map((u) => ({ ...u, who: people.find((p) => p.id === u.id) }))
    .filter((u) => u.who)
    .sort((a, b) => Number(!!a.who!.bot) - Number(!!b.who!.bot) || far(a) - far(b));
  const row = (p: Pick, mark = "") => (
    <button key={p.key} type="button" className={pick?.key === p.key ? "on" : ""} aria-pressed={pick?.key === p.key} onClick={() => choose(p, true)}>
      <i aria-hidden>{p.icon}</i>
      <span>{p.label}</span>
      <small>{mark || `${far(p)} м`}</small>
    </button>
  );
  const t = w?.aim;

  return (
    <div className="w-atlas" onClick={onClose}>
      <div className="w-atlas-box" role="dialog" aria-modal="true" aria-label="Карта острова" tabIndex={-1} ref={box} onClick={(e) => e.stopPropagation()}>
        <div className="w-atlas-map">
          <canvas
            ref={cv}
            width={960}
            height={960}
            onPointerDown={down}
            onPointerMove={move}
            onPointerUp={up}
            onPointerCancel={up}
            onWheel={(e) => setEye((v) => clampEye({ ...v, k: v.k * (e.deltaY < 0 ? 1.2 : 1 / 1.2) }))}
          />
          {places.filter(onMap).map((p) => (
            <button key={p.id} type="button" className={`w-pin ${p.kind === "zone" ? "zone" : ""} ${((p.z - eye.z) * eye.k) / MAP > 0.4 ? "up" : ""} ${pick?.key === p.id ? "on" : ""}`} style={pos(p)} onClick={() => choose(ofPlace(p))} aria-label={p.label}>
              <span>{icon(p)}</span>
              {(p.kind === "zone" || eye.k >= 2) && <small>{p.label}</small>}
            </button>
          ))}
          {pick?.key === "point" && onMap(pick) && (
            <span className="w-pin on" style={pos(pick)} aria-hidden>
              <span>📍</span>
            </span>
          )}
          <div className="w-atlas-zoom">
            <button type="button" onClick={() => setEye((v) => clampEye({ ...v, k: v.k * 1.6 }))} aria-label="Приблизить">
              ＋
            </button>
            <button type="button" onClick={() => setEye((v) => clampEye({ ...v, k: v.k / 1.6 }))} aria-label="Отдалить">
              −
            </button>
            <button type="button" onClick={() => setEye(clampEye({ k: 2.4, x: me.x, z: me.z }))} aria-label="Где я" title="Где я">
              ◎
            </button>
          </div>
        </div>
        <div className="w-atlas-side">
          <div className="w-atlas-head">
            <h2>Карта острова</h2>
            <button type="button" className="set-x" onClick={onClose} aria-label="Закрыть карту">
              ✕
            </button>
          </div>
          <div className="w-atlas-list">
            <h3>Занятия</h3>
            {places.filter((p) => p.kind !== "zone").map((p) => row(ofPlace(p), p.kind === "chest" && !chest ? "✓ открыт" : ""))}
            <h3>
              Места <small>{places.filter((p) => p.kind === "zone" && seen.includes(p.id)).length} из {ZONES.length} открыто</small>
            </h3>
            {places.filter((p) => p.kind === "zone").map((p) => row({ ...ofPlace(p), label: seen.includes(p.id) ? p.label : `${p.label} · новое` }))}
            <h3>
              Золотые Глиммы <small>{relics} из {RELICS.length}</small>
            </h3>
            <p>{relics < RELICS.length ? "Ищите внутри золотых кругов на карте." : "Все найдены!"}</p>
            {folk.length > 0 && <h3>Кто на острове</h3>}
            {folk.map((u) => row({ key: u.id, icon: u.who!.bot ? "🟡" : "🔵", label: u.who!.name, about: u.who!.bot ? "Житель острова" : "Игрок", x: u.x, z: u.z }))}
          </div>
          <div className="w-atlas-go">
            {pick ? (
              <>
                <b>
                  {pick.icon} {pick.label}
                </b>
                <small>{pick.about}</small>
                <div>
                  <button type="button" className="btn btn-play small" onClick={() => aim(true)}>
                    Бежать туда
                  </button>
                  {pick.place ? (
                    <button type="button" className="btn btn-ghost small" onClick={jump}>
                      Перенестись
                    </button>
                  ) : (
                    <button type="button" className="btn btn-ghost small" onClick={() => aim(false)}>
                      Только метка
                    </button>
                  )}
                </div>
              </>
            ) : t ? (
              <>
                <b>
                  {t.icon} Метка: {t.label}
                </b>
                <small>До неё {far(t)} м</small>
                <div>
                  <button type="button" className="btn btn-ghost small" onClick={() => (sfx.click(), w!.setTarget(null))}>
                    Убрать метку
                  </button>
                </div>
              </>
            ) : (
              <small>Выберите место в списке или нажмите на карту: питомец добежит сам.</small>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
