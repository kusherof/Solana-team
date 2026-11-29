// Мини-игры: «Звездопад» (ловить звёзды питомцем) и «Где звёздочка?» (напёрстки).
import { useEffect, useRef, useState } from "react";
import PetSvg from "./PetSvg";
import { Outfit } from "../game/extras";
import { sfx } from "../game/sound";

type PetProps = { dna: number[]; stage: number; form: number; outfit?: Outfit };

type Item = { id: number; x: number; y: number; v: number; kind: "star" | "gold" | "food" | "storm"; wob: number };
const ICON = { star: "⭐", gold: "🌟", food: "🍖", storm: "⚡" };
const GAME_TIME = 25;

export function Starfall({ pet, best, onDone }: { pet: PetProps; best: number; onDone: (score: number) => void }) {
  const area = useRef<HTMLDivElement>(null);
  const st = useRef({ x: 50, items: [] as Item[], score: 0, lives: 3, combo: 0, t0: 0, last: 0, spawn: 0, id: 1, over: false, pops: [] as { id: number; x: number; y: number; text: string; t: number }[] });
  const [, render] = useState(0);
  const [phase, setPhase] = useState<"ready" | "go" | "over">("ready");
  const keys = useRef({ l: false, r: false });

  useEffect(() => {
    if (phase !== "go") return;
    const s = st.current;
    s.t0 = performance.now();
    s.last = s.t0;
    let raf = 0;
    const loop = (now: number) => {
      const dt = Math.min(0.05, (now - s.last) / 1000);
      s.last = now;
      const elapsed = (now - s.t0) / 1000;
      if (keys.current.l) s.x = Math.max(6, s.x - 70 * dt);
      if (keys.current.r) s.x = Math.min(94, s.x + 70 * dt);
      // появление: чем дальше, тем чаще и быстрее
      s.spawn -= dt;
      if (s.spawn <= 0) {
        s.spawn = Math.max(0.28, 0.75 - elapsed * 0.018);
        const r = Math.random();
        const kind: Item["kind"] = r < 0.08 ? "gold" : r < 0.24 + elapsed * 0.006 ? "storm" : r < 0.34 + elapsed * 0.006 ? "food" : "star";
        s.items.push({ id: s.id++, x: 6 + Math.random() * 88, y: -6, v: 28 + Math.random() * 14 + elapsed * 1.6, kind, wob: Math.random() * 6 });
      }
      const keep: Item[] = [];
      for (const it of s.items) {
        it.y += it.v * dt;
        const caught = it.y > 76 && it.y < 92 && Math.abs(it.x - s.x) < 10;
        if (caught) {
          if (it.kind === "storm") {
            s.lives -= 1;
            s.combo = 0;
            sfx.error();
            s.pops.push({ id: it.id, x: it.x, y: 78, text: "−💜", t: now });
            area.current?.classList.remove("hurt");
            void area.current?.offsetWidth;
            area.current?.classList.add("hurt");
          } else {
            s.combo += 1;
            const base = it.kind === "gold" ? 3 : 1;
            const mult = s.combo >= 10 ? 3 : s.combo >= 5 ? 2 : 1;
            s.score += base * mult;
            it.kind === "gold" ? sfx.coin() : sfx.catch(s.combo);
            s.pops.push({ id: it.id, x: it.x, y: 78, text: `+${base * mult}`, t: now });
          }
        } else if (it.y < 104) keep.push(it);
        else if (it.kind !== "storm") s.combo = 0;
      }
      s.items = keep;
      s.pops = s.pops.filter((p) => now - p.t < 700);
      if (s.lives <= 0 || elapsed >= GAME_TIME) {
        s.over = true;
        setPhase("over");
        s.score > best ? sfx.level() : sfx.play();
        return;
      }
      render((n) => n + 1);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    const kd = (e: KeyboardEvent) => {
      if (e.key === "ArrowLeft" || e.key === "a") keys.current.l = e.type === "keydown";
      if (e.key === "ArrowRight" || e.key === "d") keys.current.r = e.type === "keydown";
    };
    window.addEventListener("keydown", kd);
    window.addEventListener("keyup", kd);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("keydown", kd);
      window.removeEventListener("keyup", kd);
    };
  }, [phase]);

  const move = (clientX: number) => {
    const r = area.current?.getBoundingClientRect();
    if (!r) return;
    st.current.x = Math.max(6, Math.min(94, ((clientX - r.left) / r.width) * 100));
  };
  const s = st.current;
  const left = phase === "go" ? Math.max(0, GAME_TIME - (performance.now() - s.t0) / 1000) : GAME_TIME;

  return (
    <div className="mg">
      <div className="mg-hud">
        <span>⭐ {s.score}</span>
        <span>{"💜".repeat(Math.max(0, s.lives))}{"🖤".repeat(3 - Math.max(0, s.lives))}</span>
        <span>⏱ {Math.ceil(left)}</span>
        {s.combo >= 5 && phase === "go" && <span className="mg-combo">комбо ×{s.combo >= 10 ? 3 : 2}</span>}
      </div>
      <div
        ref={area}
        className="mg-area starfall"
        onPointerMove={(e) => move(e.clientX)}
        onPointerDown={(e) => move(e.clientX)}
        onTouchMove={(e) => move(e.touches[0].clientX)}
      >
        {s.items.map((it) => (
          <span key={it.id} className={`mg-item k-${it.kind}`} style={{ left: `${it.x + Math.sin(it.y / 8 + it.wob) * 1.5}%`, top: `${it.y}%` }}>
            {ICON[it.kind]}
          </span>
        ))}
        {s.pops.map((p) => (
          <span key={p.id} className="mg-pop" style={{ left: `${p.x}%`, top: `${p.y}%` }}>
            {p.text}
          </span>
        ))}
        <div className="mg-catcher" style={{ left: `${s.x}%` }}>
          <PetSvg dna={pet.dna} stage={pet.stage} form={pet.form} outfit={pet.outfit} mood={90} satiety={90} size={78} />
        </div>
        {phase === "ready" && (
          <div className="mg-overlay">
            <b>Звездопад</b>
            <p>Води пальцем или мышкой (на компьютере ещё стрелками), лови ⭐ и 🌟, уворачивайся от ⚡. Пять поимок подряд удваивают очки, десять утраивают.</p>
            <button className="btn btn-play" onClick={() => { sfx.click(); setPhase("go"); }}>
              Старт!
            </button>
          </div>
        )}
        {phase === "over" && (
          <div className="mg-overlay">
            <b>{s.score > best ? "Новый рекорд!" : "Игра окончена"}</b>
            <p className="mg-score">⭐ {s.score}</p>
            <p className="muted">Рекорд: {Math.max(best, s.score)}</p>
            <button className="btn btn-play" onClick={() => onDone(s.score)}>
              Забрать награду
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

export function Cups({ onDone }: { onDone: (wins: number, streakBroken: boolean) => void }) {
  // pos[i] — в какой позиции стоит стаканчик i; звёздочка всегда под стаканчиком 0
  const [pos, setPos] = useState([0, 1, 2]);
  const [phase, setPhase] = useState<"ready" | "show" | "shuffle" | "pick" | "win" | "lose">("ready");
  const [round, setRound] = useState(1);
  const [wins, setWins] = useState(0);
  const [picked, setPicked] = useState<number | null>(null);
  const timers = useRef<number[]>([]);
  useEffect(() => () => timers.current.forEach(clearTimeout), []);

  const later = (ms: number, f: () => void) => timers.current.push(window.setTimeout(f, ms));

  function start(r = round) {
    setPicked(null);
    setPhase("show");
    sfx.click();
    later(1100, () => {
      setPhase("shuffle");
      const swaps = 4 + r * 2;
      const speed = Math.max(170, 420 - r * 70);
      let cur = [...pos];
      for (let k = 0; k < swaps; k++) {
        later(k * speed, () => {
          const a = Math.floor(Math.random() * 3);
          const b = (a + 1 + Math.floor(Math.random() * 2)) % 3;
          const ia = cur.indexOf(a);
          const ib = cur.indexOf(b);
          cur = [...cur];
          [cur[ia], cur[ib]] = [cur[ib], cur[ia]];
          setPos(cur);
          sfx.tick();
        });
      }
      later(swaps * speed + 250, () => setPhase("pick"));
    });
  }

  function pick(cup: number) {
    if (phase !== "pick") return;
    setPicked(cup);
    if (cup === 0) {
      sfx.coin();
      setWins((w) => w + 1);
      setPhase("win");
    } else {
      sfx.error();
      setPhase("lose");
    }
  }

  const lifted = (cup: number) => phase === "show" || ((phase === "win" || phase === "lose") && (cup === 0 || cup === picked));
  return (
    <div className="mg">
      <div className="mg-hud">
        <span>Раунд {round} из 3</span>
        <span>Угадано: {wins}</span>
      </div>
      <div className="mg-area cups">
        {[0, 1, 2].map((cup) => (
          <button
            key={cup}
            className={`cup ${lifted(cup) ? "up" : ""} ${phase === "pick" ? "can" : ""}`}
            style={{ left: `${18 + pos[cup] * 32}%`, transitionDuration: phase === "shuffle" ? `${Math.max(150, 380 - round * 70)}ms` : undefined }}
            onClick={() => pick(cup)}
            aria-label={`Стаканчик ${pos[cup] + 1}`}
          >
            <span className="cup-body" />
            {cup === 0 && <span className="cup-star">⭐</span>}
          </button>
        ))}
        {phase === "ready" && (
          <div className="mg-overlay">
            <b>Где звёздочка?</b>
            <p>Запомни, под каким стаканчиком звёздочка, и следи за ней, пока они перемешиваются. Три раунда, каждый быстрее.</p>
            <button className="btn btn-breed" onClick={() => start()}>
              Поехали!
            </button>
          </div>
        )}
        {phase === "pick" && <div className="mg-hint">Где звёздочка? Нажми на стаканчик</div>}
      </div>
      {(phase === "win" || phase === "lose") && (
        <div className="mg-after">
          <b>{phase === "win" ? "Угадал! 🎉" : "Мимо… 😿"}</b>
          {phase === "win" && round < 3 ? (
            <button
              className="btn btn-breed"
              onClick={() => {
                setRound(round + 1);
                start(round + 1);
              }}
            >
              Следующий раунд
            </button>
          ) : (
            <button className="btn btn-play" onClick={() => onDone(wins, phase === "lose")}>
              Забрать награду
            </button>
          )}
        </div>
      )}
    </div>
  );
}
