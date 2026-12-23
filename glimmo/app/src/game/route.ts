// Путь по острову: в обход воды, скал, домов и деревьев. A* по клеткам, потом лишние повороты спрямляются.
export type Point = { x: number; z: number };
const CELL = 1.5;
const N = 144;
const HALF = (N * CELL) / 2;
/** Круче питомец не поднимется. */
const CLIMB = 1.35;

export class Paths {
  /** высота клетки, NaN — пройти нельзя; считается по мере надобности */
  private h = new Float32Array(N * N);
  private known = new Uint8Array(N * N);
  constructor(private height: (x: number, z: number) => number, private free: (x: number, z: number, y: number) => boolean) {}

  private at(i: number, j: number) {
    if (i < 0 || j < 0 || i >= N || j >= N) return NaN;
    const k = j * N + i;
    if (!this.known[k]) {
      this.known[k] = 1;
      this.h[k] = this.probe((i + 0.5) * CELL - HALF, (j + 0.5) * CELL - HALF);
    }
    return this.h[k];
  }
  private probe(x: number, z: number) {
    const y = this.height(x, z);
    return y > -0.25 && this.free(x, z, y) ? y : NaN;
  }
  private cell = (v: number) => Math.floor((v + HALF) / CELL);
  /** Ближайшая проходимая клетка: цель бывает у стены или на причале. */
  private near(p: Point): [number, number] | null {
    const a = this.cell(p.x);
    const b = this.cell(p.z);
    for (let r = 0; r < 9; r++) {
      let best: [number, number] | null = null;
      let bd = 1e9;
      for (let j = -r; j <= r; j++)
        for (let i = -r; i <= r; i++) {
          if (Math.max(Math.abs(i), Math.abs(j)) !== r || isNaN(this.at(a + i, b + j))) continue;
          const d = Math.hypot((a + i + 0.5) * CELL - HALF - p.x, (b + j + 0.5) * CELL - HALF - p.z);
          if (d < bd) (bd = d), (best = [a + i, b + j]);
        }
      if (best) return best;
    }
    return null;
  }
  /** Можно ли дойти сюда хотя бы рядом: в открытом море нельзя. */
  reachable = (p: Point) => !!this.near(p);

  /** Прямая без препятствий и крутых подъёмов. */
  private clear(a: Point, b: Point) {
    const d = Math.hypot(b.x - a.x, b.z - a.z);
    const n = Math.max(1, Math.ceil(d / 0.6));
    let y = this.probe(a.x, a.z);
    for (let i = 1; i <= n; i++) {
      const v = this.probe(a.x + ((b.x - a.x) * i) / n, a.z + ((b.z - a.z) * i) / n);
      if (!(v - y < (d / n) * CLIMB)) return false;
      y = v;
    }
    return true;
  }

  find(from: Point, to: Point): Point[] | null {
    const s = this.near(from);
    const e = this.near(to);
    if (!s || !e) return null;
    const S = s[1] * N + s[0];
    const E = e[1] * N + e[0];
    const cost = new Float32Array(N * N).fill(Infinity);
    const back = new Int32Array(N * N).fill(-1);
    const done = new Uint8Array(N * N);
    // очередь с приоритетом: двоичная куча
    const heap: [number, number][] = [];
    const push = (f: number, k: number) => {
      let i = heap.push([f, k]) - 1;
      while (i) {
        const u = (i - 1) >> 1;
        if (heap[u][0] <= heap[i][0]) break;
        [heap[u], heap[i]] = [heap[i], heap[u]];
        i = u;
      }
    };
    const pop = () => {
      const top = heap[0];
      const last = heap.pop()!;
      if (heap.length) {
        heap[0] = last;
        for (let i = 0; ; ) {
          let m = i;
          for (const c of [2 * i + 1, 2 * i + 2]) if (c < heap.length && heap[c][0] < heap[m][0]) m = c;
          if (m === i) break;
          [heap[m], heap[i]] = [heap[i], heap[m]];
          i = m;
        }
      }
      return top[1];
    };
    cost[S] = 0;
    push(0, S);
    while (heap.length) {
      const k = pop();
      if (k === E) break;
      if (done[k]) continue;
      done[k] = 1;
      const i = k % N;
      const j = (k / N) | 0;
      const y = this.at(i, j);
      for (let b = -1; b <= 1; b++)
        for (let a = -1; a <= 1; a++) {
          if (!a && !b) continue;
          const v = this.at(i + a, j + b);
          const d = a && b ? Math.SQRT2 : 1;
          if (!(v - y < d * CELL * CLIMB)) continue;
          // между двумя стволами по диагонали не протиснуться
          if (a && b && (isNaN(this.at(i + a, j)) || isNaN(this.at(i, j + b)))) continue;
          const q = (j + b) * N + i + a;
          const c = cost[k] + d + Math.abs(v - y) * 0.5;
          if (c < cost[q]) {
            cost[q] = c;
            back[q] = k;
            push(c + Math.hypot(i + a - e[0], j + b - e[1]), q);
          }
        }
    }
    if (E !== S && back[E] < 0) return null;
    const pts: Point[] = [];
    for (let k = E; k >= 0; k = back[k]) pts.unshift({ x: ((k % N) + 0.5) * CELL - HALF, z: (((k / N) | 0) + 0.5) * CELL - HALF });
    // спрямляем: от каждой точки идём к самой дальней, до которой есть прямая дорога
    const out: Point[] = [];
    let cur = from;
    for (let i = 0; i < pts.length; ) {
      let far = i;
      for (let q = Math.min(pts.length - 1, i + 24); q > i; q--)
        if (this.clear(cur, pts[q])) {
          far = q;
          break;
        }
      cur = pts[far];
      out.push(cur);
      i = far + 1;
    }
    // последний шаг к самой цели
    if (Math.hypot(cur.x - to.x, cur.z - to.z) < CELL * 3) out.push({ x: to.x, z: to.z });
    return out;
  }
}
