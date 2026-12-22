// «Скульптор»: собирает персонажа из мягко сплавленных объёмов (поле расстояний, SDF)
// и превращает его в одну гладкую сетку со скелетом. Голова перетекает в шею, лапы — в тело,
// без видимых стыков, а кости позволяют питомцу ходить, махать хвостом и шевелить ушами.
import * as THREE from "three";

export type V3 = [number, number, number];
export type RGB = [number, number, number];

export type PrimOpts = {
  /** сила сплавления с тем, что уже слеплено */
  k?: number;
  /** длина меха в этом месте, 0..1 */
  fur?: number;
  /** ложится ли сюда узор из генов (мордочка и животик обычно чистые) */
  pat?: number;
  /** поворот эллипсоида, радианы */
  rot?: V3;
  /** сплющить по оси z во столько раз (уши, плавники) */
  flat?: number;
  /** вырезать, а не добавить (ушные раковины) */
  carve?: boolean;
  /** средний радиус капсулы — для пухлых хвостов */
  mid?: number;
};

type Prim = {
  ell: boolean;
  bone: number;
  col: RGB;
  a: V3;
  b: V3;
  ra: number;
  rb: number;
  rm: number;
  r: V3;
  m: number[] | null;
  k: number;
  fur: number;
  pat: number;
  flat: number;
  carve: boolean;
  /** центр и радиус охватывающей сферы */
  bc: V3;
  br: number;
};

export type BoneDef = { name: string; p: V3; parent: string | null };

export type SculptData = {
  position: Float32Array;
  normal: Float32Array;
  color: Float32Array;
  aFur: Float32Array;
  aPat: Float32Array;
  skinIndex: Uint16Array;
  skinWeight: Float32Array;
  index: Uint32Array;
};

export class Sculpt {
  prims: Prim[] = [];
  bones: BoneDef[] = [];
  private boneIdx = new Map<string, number>();
  private d = new Float32Array(64);

  bone(name: string, p: V3, parent: string | null = null) {
    this.boneIdx.set(name, this.bones.length);
    this.bones.push({ name, p, parent });
  }
  private bi(name: string) {
    const i = this.boneIdx.get(name);
    if (i === undefined) throw new Error(`Нет кости ${name}`);
    return i;
  }

  /** Эллипсоид. */
  ell(bone: string, col: RGB, c: V3, r: V3 | number, o: PrimOpts = {}) {
    const rr: V3 = typeof r === "number" ? [r, r, r] : r;
    let m: number[] | null = null;
    if (o.rot) {
      const e = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(...o.rot)).transpose().elements;
      m = [e[0], e[4], e[8], e[1], e[5], e[9], e[2], e[6], e[10]];
    }
    this.push({ ell: true, bone: this.bi(bone), col, a: c, b: c, ra: 0, rb: 0, rm: 0, r: rr, m, bc: c, br: Math.max(...rr) }, o);
  }
  /** Капсула с разными радиусами на концах. */
  cone(bone: string, col: RGB, a: V3, b: V3, ra: number, rb: number, o: PrimOpts = {}) {
    const rm = o.mid ?? (ra + rb) / 2;
    const bc: V3 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    this.push({ ell: false, bone: this.bi(bone), col, a, b, ra, rb, rm, r: [1, 1, 1], m: null, bc, br: len / 2 + Math.max(ra, rb, rm) }, o);
  }
  private push(p: Omit<Prim, "k" | "fur" | "pat" | "flat" | "carve">, o: PrimOpts) {
    this.prims.push({ ...p, k: o.k ?? 0.08, fur: o.fur ?? 0.5, pat: o.pat ?? 1, flat: o.flat ?? 1, carve: !!o.carve });
    if (this.prims.length > this.d.length) this.d = new Float32Array(this.d.length * 2);
  }

  private primDist(q: Prim, x: number, y: number, z: number): number {
    if (q.ell) {
      let px = x - q.a[0];
      let py = y - q.a[1];
      let pz = z - q.a[2];
      if (q.m) {
        const m = q.m;
        const tx = m[0] * px + m[1] * py + m[2] * pz;
        const ty = m[3] * px + m[4] * py + m[5] * pz;
        pz = m[6] * px + m[7] * py + m[8] * pz;
        px = tx;
        py = ty;
      }
      const [rx, ry, rz] = q.r;
      const ux = px / rx;
      const uy = py / ry;
      const uz = pz / rz;
      const k0 = Math.sqrt(ux * ux + uy * uy + uz * uz);
      if (k0 < 1e-5) return -Math.min(rx, ry, rz);
      const vx = ux / rx;
      const vy = uy / ry;
      const vz = uz / rz;
      return (k0 * (k0 - 1)) / Math.sqrt(vx * vx + vy * vy + vz * vz);
    }
    const [ax, ay, az] = q.a;
    const bx = q.b[0] - ax;
    const by = q.b[1] - ay;
    const bz = q.b[2] - az;
    const px = x - ax;
    const py = y - ay;
    let pz = z - az;
    const bb = bx * bx + by * by + bz * bz;
    let t = (px * bx + py * by + pz * bz) / bb;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    // сплющивание меряем от оси капсулы, чтобы уши оставались тонкими и при наклоне
    if (q.flat !== 1) pz = bz * t + (pz - bz * t) * q.flat;
    const dx = px - bx * t;
    const dy = py - by * t;
    const dz = pz - bz * t;
    const r = (1 - t) * (1 - t) * q.ra + 2 * t * (1 - t) * (2 * q.rm - (q.ra + q.rb) / 2) + t * t * q.rb;
    const d = Math.sqrt(dx * dx + dy * dy + dz * dz) - r;
    return q.flat > 1 ? d / Math.sqrt(q.flat) : d;
  }

  /** Расстояние до поверхности; заодно запоминает расстояния до каждой части. */
  dist(x: number, y: number, z: number): number {
    let d = 1e3;
    const n = this.prims.length;
    for (let i = 0; i < n; i++) {
      const q = this.prims[i];
      const cx = x - q.bc[0];
      const cy = y - q.bc[1];
      const cz = z - q.bc[2];
      const far = Math.sqrt(cx * cx + cy * cy + cz * cz) - q.br;
      // далёкая часть ни на что не влияет
      if (far > 0.35 && far > d + q.k) {
        this.d[i] = far;
        continue;
      }
      const e = this.primDist(q, x, y, z);
      this.d[i] = e;
      const h = Math.max(q.k - Math.abs(q.carve ? d + e : d - e), 0) / q.k;
      if (q.carve) d = Math.max(d, -e) + h * h * q.k * 0.25;
      else d = Math.min(d, e) - h * h * q.k * 0.25;
    }
    return d;
  }
  normal(x: number, y: number, z: number, e = 0.004): V3 {
    const nx = this.dist(x + e, y, z) - this.dist(x - e, y, z);
    const ny = this.dist(x, y + e, z) - this.dist(x, y - e, z);
    const nz = this.dist(x, y, z + e) - this.dist(x, y, z - e);
    const l = Math.hypot(nx, ny, nz) || 1;
    return [nx / l, ny / l, nz / l];
  }

  /** Точка поверхности вдоль луча — чтобы посадить глаз, нос или шапку ровно на тело. */
  hit(o: V3, dir: V3): { p: THREE.Vector3; n: THREE.Vector3 } {
    const l = Math.hypot(...dir);
    const d: V3 = [dir[0] / l, dir[1] / l, dir[2] / l];
    let t = 0;
    let [x, y, z] = o;
    for (let i = 0; i < 160 && t < 6; i++) {
      const s = this.dist(x, y, z);
      if (s < 0.0015) break;
      t += Math.max(0.0015, s * 0.6);
      x = o[0] + d[0] * t;
      y = o[1] + d[1] * t;
      z = o[2] + d[2] * t;
    }
    return { p: new THREE.Vector3(x, y, z), n: new THREE.Vector3(...this.normal(x, y, z)) };
  }

  /** Сетка методом surface nets; вершины затем притягиваются точно к поверхности. */
  mesh(cell: number): SculptData {
    const lo: V3 = [1e3, 1e3, 1e3];
    const hi: V3 = [-1e3, -1e3, -1e3];
    for (const q of this.prims) {
      if (q.carve) continue;
      for (let a = 0; a < 3; a++) {
        lo[a] = Math.min(lo[a], q.bc[a] - q.br);
        hi[a] = Math.max(hi[a], q.bc[a] + q.br);
      }
    }
    const B = 4;
    const n = [0, 1, 2].map((a) => Math.ceil((hi[a] - lo[a] + cell * 4) / cell / B) * B + 1);
    const o = lo.map((v) => v - cell * 2);
    const [nx, ny, nz] = n;
    const val = new Float32Array(nx * ny * nz).fill(1);
    const id = (i: number, j: number, k: number) => i + nx * (j + ny * k);
    // сначала грубо: блоки вдали от поверхности пропускаем
    const skip = cell * B * 1.5 + 0.03;
    const live = new Uint8Array(((nx - 1) / B) * ((ny - 1) / B) * ((nz - 1) / B));
    const bx = (nx - 1) / B;
    const by = (ny - 1) / B;
    const bz = (nz - 1) / B;
    for (let k = 0; k < bz; k++)
      for (let j = 0; j < by; j++)
        for (let i = 0; i < bx; i++) {
          const d = this.dist(o[0] + (i + 0.5) * B * cell, o[1] + (j + 0.5) * B * cell, o[2] + (k + 0.5) * B * cell);
          const on = Math.abs(d) < skip;
          live[i + bx * (j + by * k)] = on ? 1 : 0;
          if (!on && d < 0) for (let c = 0; c <= B; c++) for (let b = 0; b <= B; b++) for (let a = 0; a <= B; a++) val[id(i * B + a, j * B + b, k * B + c)] = -1;
        }
    const seen = new Uint8Array(val.length);
    for (let k = 0; k < bz; k++)
      for (let j = 0; j < by; j++)
        for (let i = 0; i < bx; i++) {
          if (!live[i + bx * (j + by * k)]) continue;
          for (let c = 0; c <= B; c++)
            for (let b = 0; b <= B; b++)
              for (let a = 0; a <= B; a++) {
                const q = id(i * B + a, j * B + b, k * B + c);
                if (seen[q]) continue;
                seen[q] = 1;
                val[q] = this.dist(o[0] + (i * B + a) * cell, o[1] + (j * B + b) * cell, o[2] + (k * B + c) * cell);
              }
        }

    const vid = new Int32Array(val.length).fill(-1);
    const P: number[] = [];
    const corner = [0, 1, nx, nx + 1, nx * ny, nx * ny + 1, nx * ny + nx, nx * ny + nx + 1];
    const edges = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
    for (let k = 0; k < nz - 1; k++)
      for (let j = 0; j < ny - 1; j++)
        for (let i = 0; i < nx - 1; i++) {
          const q = id(i, j, k);
          let mask = 0;
          for (let c = 0; c < 8; c++) if (val[q + corner[c]] < 0) mask |= 1 << c;
          if (mask === 0 || mask === 255) continue;
          let x = 0;
          let y = 0;
          let z = 0;
          let m = 0;
          for (const [a, b] of edges) {
            if (((mask >> a) & 1) === ((mask >> b) & 1)) continue;
            const va = val[q + corner[a]];
            const vb = val[q + corner[b]];
            const t = va / (va - vb);
            x += (a & 1) + t * ((b & 1) - (a & 1));
            y += ((a >> 1) & 1) + t * (((b >> 1) & 1) - ((a >> 1) & 1));
            z += (a >> 2) + t * ((b >> 2) - (a >> 2));
            m++;
          }
          vid[q] = P.length / 3;
          P.push(o[0] + (i + x / m) * cell, o[1] + (j + y / m) * cell, o[2] + (k + z / m) * cell);
        }
    const I: number[] = [];
    const quad = (a: number, b: number, c: number, d: number, flip: boolean) => {
      if (a < 0 || b < 0 || c < 0 || d < 0) return;
      if (flip) I.push(a, c, b, a, d, c);
      else I.push(a, b, c, a, c, d);
    };
    for (let k = 1; k < nz - 1; k++)
      for (let j = 1; j < ny - 1; j++)
        for (let i = 1; i < nx - 1; i++) {
          const q = id(i, j, k);
          const s = val[q] < 0;
          const X = 1;
          const Y = nx;
          const Z = nx * ny;
          if (s !== val[q + X] < 0) quad(vid[q - Y - Z], vid[q - Z], vid[q], vid[q - Y], !s);
          if (s !== val[q + Y] < 0) quad(vid[q - X - Z], vid[q - X], vid[q], vid[q - Z], !s);
          if (s !== val[q + Z] < 0) quad(vid[q - X - Y], vid[q - Y], vid[q], vid[q - X], !s);
        }

    const nv = P.length / 3;
    const out: SculptData = {
      position: new Float32Array(P),
      normal: new Float32Array(nv * 3),
      color: new Float32Array(nv * 3),
      aFur: new Float32Array(nv),
      aPat: new Float32Array(nv),
      skinIndex: new Uint16Array(nv * 4),
      skinWeight: new Float32Array(nv * 4),
      index: new Uint32Array(I),
    };
    const bw = new Float32Array(this.bones.length);
    for (let v = 0; v < nv; v++) {
      let x = P[v * 3];
      let y = P[v * 3 + 1];
      let z = P[v * 3 + 2];
      let N = this.normal(x, y, z);
      for (let s = 0; s < 2; s++) {
        const d = Math.max(-cell, Math.min(cell, this.dist(x, y, z)));
        x -= N[0] * d;
        y -= N[1] * d;
        z -= N[2] * d;
      }
      N = this.normal(x, y, z);
      this.dist(x, y, z);
      let cw = 0;
      let r = 0;
      let g = 0;
      let b = 0;
      let fur = 0;
      let pat = 0;
      bw.fill(0);
      for (let i = 0; i < this.prims.length; i++) {
        const q = this.prims[i];
        const di = this.d[i];
        const w = q.carve ? Math.exp(-Math.abs(di) / 0.014) * 6 : Math.exp(-Math.max(-0.12, di) / 0.024);
        cw += w;
        r += q.col[0] * w;
        g += q.col[1] * w;
        b += q.col[2] * w;
        fur += q.fur * w;
        pat += q.pat * w;
        if (!q.carve) bw[q.bone] += Math.exp(-Math.max(-0.15, di) / 0.05);
      }
      out.position.set([x, y, z], v * 3);
      out.normal.set(N, v * 3);
      out.color.set([r / cw, g / cw, b / cw], v * 3);
      out.aFur[v] = fur / cw;
      out.aPat[v] = pat / cw;
      let sum = 0;
      for (let s = 0; s < 4; s++) {
        let best = 0;
        for (let i = 1; i < bw.length; i++) if (bw[i] > bw[best]) best = i;
        out.skinIndex[v * 4 + s] = best;
        out.skinWeight[v * 4 + s] = bw[best];
        sum += bw[best];
        bw[best] = 0;
      }
      for (let s = 0; s < 4; s++) out.skinWeight[v * 4 + s] /= sum || 1;
    }
    return out;
  }
}

export function toGeometry(d: SculptData): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(d.position, 3));
  g.setAttribute("normal", new THREE.BufferAttribute(d.normal, 3));
  g.setAttribute("color", new THREE.BufferAttribute(d.color, 3));
  g.setAttribute("aFur", new THREE.BufferAttribute(d.aFur, 1));
  g.setAttribute("aPat", new THREE.BufferAttribute(d.aPat, 1));
  g.setAttribute("skinIndex", new THREE.BufferAttribute(d.skinIndex, 4));
  g.setAttribute("skinWeight", new THREE.BufferAttribute(d.skinWeight, 4));
  g.setIndex(new THREE.BufferAttribute(d.index, 1));
  return g;
}

/** Те же вершины, повторённые слоями наружу: так рисуется настоящий мех за один вызов. */
export function furGeometry(d: SculptData, layers: number): THREE.BufferGeometry {
  // голые места (нос, лапки, уши изнутри) в слои не берём
  const tri: number[] = [];
  for (let i = 0; i < d.index.length; i += 3) {
    const [a, b, c] = [d.index[i], d.index[i + 1], d.index[i + 2]];
    if (Math.max(d.aFur[a], d.aFur[b], d.aFur[c]) > 0.06) tri.push(a, b, c);
  }
  const map = new Int32Array(d.aFur.length).fill(-1);
  const used: number[] = [];
  for (const v of tri) if (map[v] < 0) (map[v] = used.length), used.push(v);
  const n = used.length;
  const rep = <T extends Float32Array | Uint16Array>(src: T, size: number): T => {
    const out = new (src.constructor as any)(n * size * layers) as T;
    for (let l = 0; l < layers; l++) for (let v = 0; v < n; v++) for (let s = 0; s < size; s++) out[(l * n + v) * size + s] = src[used[v] * size + s];
    return out;
  };
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(rep(d.position, 3), 3));
  g.setAttribute("normal", new THREE.BufferAttribute(rep(d.normal, 3), 3));
  g.setAttribute("color", new THREE.BufferAttribute(rep(d.color, 3), 3));
  g.setAttribute("aFur", new THREE.BufferAttribute(rep(d.aFur, 1), 1));
  g.setAttribute("aPat", new THREE.BufferAttribute(rep(d.aPat, 1), 1));
  g.setAttribute("skinIndex", new THREE.BufferAttribute(rep(d.skinIndex, 4), 4));
  g.setAttribute("skinWeight", new THREE.BufferAttribute(rep(d.skinWeight, 4), 4));
  const layer = new Float32Array(n * layers);
  for (let l = 0; l < layers; l++) layer.fill((l + 1) / layers, l * n, (l + 1) * n);
  g.setAttribute("aLayer", new THREE.BufferAttribute(layer, 1));
  const idx = new Uint32Array(tri.length * layers);
  // порядок слоёв: каждый четвёртый, затем через один, затем остальные — издали можно рисовать только начало
  const rank = (l: number) => ((l + 1) % 4 === 0 ? 0 : (l + 1) % 2 === 0 ? 1 : 2);
  const order = Array.from({ length: layers }, (_, l) => l).sort((a, b) => rank(a) - rank(b) || a - b);
  order.forEach((l, k) => {
    for (let i = 0; i < tri.length; i++) idx[k * tri.length + i] = map[tri[i]] + l * n;
  });
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  return g;
}
