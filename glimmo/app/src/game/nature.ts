// Природа мира: рельеф острова, трава, деревья, грибы, кристаллы, небо и вода.
// Всё строится кодом, без загрузки моделей, поэтому мир открывается быстро.
import * as THREE from "three";
import { mergeGeometries, mergeVertices } from "three/examples/jsm/utils/BufferGeometryUtils.js";

/* ---------- случайность и шум ---------- */
export function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const h2 = (x: number, y: number) => {
  let h = Math.imul(x, 374761393) + Math.imul(y, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};
export function noise(x: number, y: number) {
  const i = Math.floor(x);
  const j = Math.floor(y);
  const f = x - i;
  const g = y - j;
  const u = f * f * (3 - 2 * f);
  const v = g * g * (3 - 2 * g);
  return h2(i, j) * (1 - u) * (1 - v) + h2(i + 1, j) * u * (1 - v) + h2(i, j + 1) * (1 - u) * v + h2(i + 1, j + 1) * u * v;
}
const fbm = (x: number, y: number, o = 4) => {
  let s = 0;
  let a = 0.5;
  for (let i = 0; i < o; i++) {
    s += a * noise(x, y);
    x = x * 2.03 + 17.1;
    y = y * 2.03 + 9.7;
    a *= 0.5;
  }
  return s;
};
export const sstep = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/* ---------- карта ---------- */
export type ZoneId = "plaza" | "forest" | "crystal" | "lake" | "sakura" | "sky" | "beach";
export const ZONES: { id: ZoneId; name: string; icon: string; x: number; z: number; r: number; about: string }[] = [
  { id: "plaza", name: "Площадь Огней", icon: "🏮", x: 0, z: 4, r: 24, about: "Древо Глиммо, костёр и портал на арену" },
  { id: "forest", name: "Лес Светлячков", icon: "🍄", x: -56, z: -22, r: 30, about: "Грибы выше деревьев светятся всю ночь" },
  { id: "crystal", name: "Кристальные холмы", icon: "💎", x: 54, z: -50, r: 32, about: "Самое высокое место острова" },
  { id: "lake", name: "Зеркальное озеро", icon: "🪷", x: 46, z: 40, r: 27, about: "Тихая вода и кувшинки" },
  { id: "sakura", name: "Лепестковая роща", icon: "🌸", x: -44, z: 46, r: 29, about: "Лепестки кружат круглый год" },
  { id: "sky", name: "Парящие острова", icon: "☁️", x: -4, z: -74, r: 26, about: "Допрыгайте до сундука на вершине" },
  { id: "beach", name: "Берег ракушек", icon: "🐚", x: 4, z: 88, r: 22, about: "Тёплый песок и шум прибоя" },
];
export const SIZE = 264;
const N = 257;
const STEP = SIZE / (N - 1);
const PATHS: [number, number][][] = [
  [[0, 14], [-22, 6], [-40, -10], [-56, -22]],
  [[8, -8], [24, -24], [40, -36], [54, -50]],
  [[12, 10], [26, 22], [38, 26]],
  [[-8, 14], [-24, 30], [-44, 46]],
  [[-2, -14], [2, -34], [-4, -56]],
  [[2, 18], [8, 44], [4, 66], [4, 86]],
];
/** Парящие острова: по ним можно допрыгать до сундука. */
export const SKY: { x: number; z: number; y: number; r: number }[] = [];
{
  let a = 0.9;
  let y = 6.2;
  for (let i = 0; i < 11; i++) {
    const R = 15 - i * 0.55;
    SKY.push({ x: -4 + Math.cos(a) * R, z: -76 + Math.sin(a) * R, y, r: i === 10 ? 4.6 : 2.7 + (i % 3) * 0.35 });
    a += 0.52 + i * 0.012;
    y += 1.75;
  }
  SKY[10].x = -4;
  SKY[10].z = -76;
}

function rawHeight(x: number, z: number) {
  const r = Math.hypot(x, z);
  const ang = Math.atan2(z, x);
  const edge = 112 + (fbm(Math.cos(ang) * 2.2 + 5, Math.sin(ang) * 2.2 + 5, 3) - 0.45) * 40;
  let h = 1.4 + fbm(x * 0.018 + 40, z * 0.018 + 40) * 8 + (fbm(x * 0.07, z * 0.07, 3) - 0.45) * 1.8;
  // холмы с кристаллами
  const c = Math.exp(-((x - 58) ** 2 + (z + 54) ** 2) / 620);
  h += c * (13 + fbm(x * 0.06 + 3, z * 0.06, 4) * 13);
  // роща — мягкие волны
  h = lerp(h, 3.6 + Math.sin(x * 0.11) * 0.7 + Math.cos(z * 0.13) * 0.7, sstep(34, 18, Math.hypot(x + 44, z - 46)) * 0.8);
  // озеро
  h = lerp(h, 2.4, sstep(36, 26, Math.hypot(x - 46, (z - 40) * 1.12)) * 0.8);
  h = lerp(h, -3.4, sstep(23, 11, Math.hypot(x - 48, (z - 41) * 1.12) + (noise(x * 0.12, z * 0.12) - 0.5) * 7));
  // площадь
  h = lerp(h, 3, sstep(30, 17, r));
  // берег
  const m = sstep(edge, edge - 40, r);
  h = lerp(-8, h, m);
  if (r > edge - 34) h = Math.min(h, lerp(h, 1.1, sstep(edge - 34, edge - 16, r)));
  return h;
}
const segDist = (x: number, z: number, a: [number, number], b: [number, number]) => {
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz)));
  return Math.hypot(x - a[0] - dx * t, z - a[1] - dz * t);
};
export const pathDist = (x: number, z: number) => {
  let d = 99;
  for (const p of PATHS) for (let i = 1; i < p.length; i++) d = Math.min(d, segDist(x, z, p[i - 1], p[i]));
  return d + (noise(x * 0.25, z * 0.25) - 0.5) * 1.6;
};

export class Terrain {
  h = new Float32Array(N * N);
  hTex: THREE.DataTexture;
  zTex: THREE.DataTexture;
  mesh: THREE.Mesh;
  private half = new Uint16Array(N * N * 4);
  constructor(sh: Shared) {
    const half = this.half;
    const zone = new Uint8Array(N * N * 4);
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) this.h[j * N + i] = rawHeight(i * STEP - SIZE / 2, j * STEP - SIZE / 2);
    const H = (i: number, j: number) => this.h[Math.max(0, Math.min(N - 1, j)) * N + Math.max(0, Math.min(N - 1, i))];
    const base = new THREE.Color(0x7fae5a);
    const cols: [ZoneId, THREE.Color, number][] = [
      ["forest", new THREE.Color(0x4a8f7c), 42],
      ["crystal", new THREE.Color(0x7f97bd), 44],
      ["sakura", new THREE.Color(0xa6bf70), 40],
      ["lake", new THREE.Color(0x6fae78), 38],
      ["sky", new THREE.Color(0x78b07c), 30],
    ];
    const c = new THREE.Color();
    for (let j = 0; j < N; j++)
      for (let i = 0; i < N; i++) {
        const q = j * N + i;
        const x = i * STEP - SIZE / 2;
        const z = j * STEP - SIZE / 2;
        const slope = Math.hypot(H(i + 1, j) - H(i - 1, j), H(i, j + 1) - H(i, j - 1)) / (2 * STEP);
        const path = Math.max(1 - sstep(1.5, 2.7, pathDist(x, z)), 1 - sstep(15.5, 17.5, Math.hypot(x, z) + (noise(x * 0.4, z * 0.4) - 0.5) * 2));
        const h = this.h[q];
        const dens = (1 - path) * sstep(1.3, 2.3, h) * (1 - sstep(0.55, 0.85, slope)) * (0.65 + 0.35 * sstep(0.3, 0.5, noise(x * 0.09 + 7, z * 0.09)));
        half[q * 4] = THREE.DataUtils.toHalfFloat(h);
        half[q * 4 + 1] = THREE.DataUtils.toHalfFloat(dens);
        half[q * 4 + 2] = THREE.DataUtils.toHalfFloat(slope);
        half[q * 4 + 3] = THREE.DataUtils.toHalfFloat(1);
        c.copy(base);
        for (const [id, col, r] of cols) {
          const o = ZONES.find((k) => k.id === id)!;
          c.lerp(col, sstep(r, r * 0.45, Math.hypot(x - o.x, z - o.z)));
        }
        const v = 0.86 + noise(x * 0.06, z * 0.06) * 0.3;
        zone.set([Math.min(255, c.r * 255 * v), Math.min(255, c.g * 255 * v), Math.min(255, c.b * 255 * v), path * 255], q * 4);
      }
    this.hTex = new THREE.DataTexture(half, N, N, THREE.RGBAFormat, THREE.HalfFloatType);
    this.zTex = new THREE.DataTexture(zone, N, N, THREE.RGBAFormat, THREE.UnsignedByteType);
    for (const t of [this.hTex, this.zTex]) {
      t.magFilter = t.minFilter = THREE.LinearFilter;
      t.needsUpdate = true;
    }
    const g = new THREE.PlaneGeometry(SIZE, SIZE, N - 1, N - 1);
    g.rotateX(-Math.PI / 2);
    const p = g.getAttribute("position");
    for (let i = 0; i < p.count; i++) p.setY(i, this.h[i]);
    g.computeVertexNormals();
    const m = new THREE.MeshStandardMaterial({ roughness: 0.95 });
    m.onBeforeCompile = (s) => {
      s.uniforms.zTex = { value: this.zTex };
      s.uniforms.hTex = { value: this.hTex };
      s.uniforms.uT = sh.uTime;
      s.uniforms.uNt = sh.uNight;
      s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 wP;").replace("#include <begin_vertex>", "#include <begin_vertex>\nwP = position;");
      s.fragmentShader = s.fragmentShader
        .replace("#include <common>", `#include <common>\nvarying vec3 wP; uniform sampler2D zTex, hTex; uniform float uT, uNt;\n${GLNOISE}`)
        .replace(
          "#include <color_fragment>",
          `vec2 tuv = (wP.xz/${SIZE.toFixed(1)}+0.5)*${((N - 1) / N).toFixed(6)}+${(0.5 / N).toFixed(6)};
          vec4 zn = texture2D(zTex, tuv); vec4 hn = texture2D(hTex, tuv); float slope = hn.z;
          float n1 = vn(wP.xz*0.9), n2 = vn(wP.xz*5.0), n3 = vn(wP.xz*17.0);
          float n4 = vn(wP.xz*46.0); vec3 grass = zn.rgb*(0.66+0.35*n1+0.12*n3+0.16*n4) + vec3(0.05,0.05,0.0)*n1;
          vec3 sand = mix(vec3(0.72,0.56,0.36), vec3(0.86,0.72,0.50), n2*0.6+n3*0.4);
          vec3 dirt = mix(vec3(0.55,0.42,0.32), vec3(0.68,0.54,0.40), vn(wP.xz*1.6)*0.7+n2*0.3)*(0.84+0.14*n3+0.16*n4);
          // камешки на тропинках
          vec2 cell = floor(wP.xz*1.7); vec2 cf = fract(wP.xz*1.7)-0.5-0.24*(vec2(vh(cell),vh(cell+7.3))-0.5)*2.0; float cr = 0.20+0.16*vh(cell+3.1);
          float stone = (1.0-smoothstep(cr*0.82,cr,length(cf*vec2(1.0,1.25))))*step(0.45,vh(cell+11.0));
          float rim = (1.0-smoothstep(cr*0.95,cr*1.25,length(cf*vec2(1.0,1.25))))*step(0.45,vh(cell+11.0)); dirt *= 1.0-0.32*rim*(1.0-stone);
          dirt = mix(dirt, mix(vec3(0.60,0.57,0.62),vec3(0.70,0.64,0.62),vh(cell+5.0))*(0.86+0.12*n3+0.12*n4), stone);
          vec3 rock = mix(vec3(0.24,0.22,0.30), vec3(0.44,0.41,0.52), vn(vec2(wP.x+wP.z,wP.y*2.2)*0.8))*(0.8+0.35*n3);
          rock = mix(rock, vec3(0.30,0.30,0.52), smoothstep(8.0,18.0,wP.y));
          vec3 col = mix(grass, dirt, smoothstep(0.35,0.6, zn.a + (n2-0.5)*0.3));
          col = mix(sand, col, smoothstep(1.0, 1.9, wP.y + (n1-0.5)*0.7));
          col = mix(col, rock, smoothstep(0.62, 0.92, slope + (n2-0.5)*0.22));
          col *= mix(0.55, 1.0, smoothstep(-0.6, 0.35, wP.y)); // мокрый песок
          diffuseColor.rgb = pow(max(col, 0.0), vec3(1.7));
          // затенение под деревьями и домами, тени облаков днём
          diffuseColor.rgb *= hn.w*mix(vec3(0.62,0.66,0.82), vec3(1.0), max(cloudShade(wP.xz,uT), uNt));`,
        );
    };
    this.mesh = new THREE.Mesh(g, m);
    this.mesh.receiveShadow = true;
  }
  /** Мягкое затенение земли у подножия предметов: без него они будто висят в воздухе. */
  shade(list: { x: number; z: number; r: number; k: number }[]) {
    const ao = new Float32Array(N * N).fill(1);
    for (const s of list) {
      const i0 = (s.x + SIZE / 2) / STEP;
      const j0 = (s.z + SIZE / 2) / STEP;
      const R = s.r / STEP;
      for (let j = Math.max(0, Math.floor(j0 - R)); j <= Math.min(N - 1, j0 + R); j++)
        for (let i = Math.max(0, Math.floor(i0 - R)); i <= Math.min(N - 1, i0 + R); i++) ao[j * N + i] *= 1 - s.k * sstep(R, 0, Math.hypot(i - i0, j - j0));
    }
    for (let q = 0; q < N * N; q++) this.half[q * 4 + 3] = THREE.DataUtils.toHalfFloat(Math.max(0.42, ao[q]));
    this.hTex.needsUpdate = true;
  }
  at(x: number, z: number) {
    const u = Math.max(0, Math.min(N - 1.001, (x + SIZE / 2) / STEP));
    const v = Math.max(0, Math.min(N - 1.001, (z + SIZE / 2) / STEP));
    const i = Math.floor(u);
    const j = Math.floor(v);
    const f = u - i;
    const g = v - j;
    const q = j * N + i;
    // та же диагональ, что у PlaneGeometry
    const a = this.h[q];
    const b = this.h[q + 1];
    const c = this.h[q + N];
    const d = this.h[q + N + 1];
    return f + g <= 1 ? a + (b - a) * f + (c - a) * g : d + (c - d) * (1 - f) + (b - d) * (1 - g);
  }
  slope(x: number, z: number) {
    return Math.hypot(this.at(x + 0.6, z) - this.at(x - 0.6, z), this.at(x, z + 0.6) - this.at(x, z - 0.6)) / 1.2;
  }
}
export const GLNOISE = /* glsl */ `
float vh(vec2 p){ vec3 q = fract(vec3(p.xyx)*0.1031); q += dot(q, q.yzx+33.33); return fract((q.x+q.y)*q.z); }
float vn(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(vh(i),vh(i+vec2(1,0)),f.x), mix(vh(i+vec2(0,1)),vh(i+vec2(1,1)),f.x), f.y); }
float vfbm(vec2 p){ float s=0.0,a=0.5; for(int i=0;i<4;i++){ s+=a*vn(p); p=p*2.03+17.1; a*=0.5; } return s; }
// тени облаков медленно плывут по острову
float cloudShade(vec2 p, float t){ return smoothstep(0.34,0.6, vn(p*0.021+t*vec2(0.021,0.012))*0.68+vn(p*0.055+t*vec2(0.03,0.02))*0.32); }`;

/* ---------- общие настройки света ---------- */
export type Shared = {
  uTime: { value: number };
  uSun: { value: THREE.Vector3 };
  uSunC: { value: THREE.Color };
  uAmb: { value: THREE.Color };
  uFog: { value: THREE.Color };
  uFogD: { value: number };
  uNight: { value: number };
  uMe: { value: THREE.Vector3 };
  /** карта теней солнца: по ней тень ложится и на траву */
  uSM: { value: THREE.Texture | null };
  uSMx: { value: THREE.Matrix4 };
  uSMk: { value: number };
  /** дождь и радуга: 0..1 */
  uRain: { value: number };
  uBow: { value: number };
};
export const makeShared = (): Shared => ({
  uTime: { value: 0 },
  uSun: { value: new THREE.Vector3(0.4, 0.6, 0.5).normalize() },
  uSunC: { value: new THREE.Color(1, 0.9, 0.75) },
  uAmb: { value: new THREE.Color(0.5, 0.55, 0.7) },
  uFog: { value: new THREE.Color(0.6, 0.6, 0.8) },
  uFogD: { value: 0.007 },
  uNight: { value: 0 },
  uMe: { value: new THREE.Vector3() },
  uSM: { value: null },
  uSMx: { value: new THREE.Matrix4() },
  uSMk: { value: 0 },
  uRain: { value: 0 },
  uBow: { value: 0 },
});

/* ---------- время суток ---------- */
type Key = { t: number; top: number; mid: number; hor: number; sun: number; si: number; sky: number; gnd: number; hi: number; fog: number };
const DAY: Key[] = [
  { t: 0.0, top: 0x0b0a32, mid: 0x2a2068, hor: 0x5a3f98, sun: 0x9fb4ff, si: 1.15, sky: 0x6f7fe0, gnd: 0x2a2450, hi: 1.15, fog: 0x382a78 }, // полночь
  { t: 0.2, top: 0x1a1850, mid: 0x54408f, hor: 0xe08aa0, sun: 0xffb0a0, si: 1.3, sky: 0x9088dd, gnd: 0x403058, hi: 1.15, fog: 0x8a629a },
  { t: 0.29, top: 0x3a6fcf, mid: 0x9fb8ee, hor: 0xffd2a4, sun: 0xffd6a0, si: 2.5, sky: 0xb8ccff, gnd: 0x6a6048, hi: 1.05, fog: 0xd8c4cc }, // рассвет
  { t: 0.5, top: 0x2f7fe0, mid: 0x74b8f4, hor: 0xcfeeff, sun: 0xfff1d6, si: 3.0, sky: 0xc4e0ff, gnd: 0x6f7a50, hi: 1.05, fog: 0xb4d8f0 }, // полдень
  { t: 0.7, top: 0x4a5fc8, mid: 0xc48fc0, hor: 0xffb47a, sun: 0xffb060, si: 2.7, sky: 0xc8a8e0, gnd: 0x70503c, hi: 1.05, fog: 0xe0a090 }, // золотой час
  { t: 0.79, top: 0x241f66, mid: 0x7a4596, hor: 0xff7f74, sun: 0xff9080, si: 1.5, sky: 0x9a80d8, gnd: 0x44305a, hi: 1.1, fog: 0x99589a },
  { t: 0.88, top: 0x0e0c3a, mid: 0x302474, hor: 0x6a489f, sun: 0x9fb4ff, si: 1.15, sky: 0x6f7fe0, gnd: 0x2a2450, hi: 1.15, fog: 0x3e2e80 },
  { t: 1.0, top: 0x0b0a32, mid: 0x2a2068, hor: 0x5a3f98, sun: 0x9fb4ff, si: 1.15, sky: 0x6f7fe0, gnd: 0x2a2450, hi: 1.15, fog: 0x382a78 },
];
export type Daylight = { top: THREE.Color; mid: THREE.Color; hor: THREE.Color; sun: THREE.Color; si: number; sky: THREE.Color; gnd: THREE.Color; hi: number; fog: THREE.Color; night: number; dir: THREE.Vector3; moon: boolean };
export function daylight(t: number): Daylight {
  let i = 1;
  while (i < DAY.length - 1 && DAY[i].t < t) i++;
  const a = DAY[i - 1];
  const b = DAY[i];
  const k = sstep(a.t, b.t, t);
  const C = (n: keyof Key) => new THREE.Color(a[n]).lerp(new THREE.Color(b[n]), k);
  const night = t < 0.5 ? 1 - sstep(0.2, 0.3, t) : sstep(0.74, 0.86, t);
  const moon = t < 0.24 || t > 0.82;
  // солнце идёт с востока на запад, ночью его сменяет луна
  const day = (t - 0.24) / 0.58;
  const ang = moon ? 0.9 : Math.PI * (0.08 + 0.84 * day);
  const el = moon ? 0.85 : Math.max(0.2, Math.sin(ang));
  const dir = new THREE.Vector3(Math.cos(ang) * 0.9, el, 0.5).normalize();
  return { top: C("top"), mid: C("mid"), hor: C("hor"), sun: C("sun"), si: lerp(a.si, b.si, k), sky: C("sky"), gnd: C("gnd"), hi: lerp(a.hi, b.hi, k), fog: C("fog"), night, dir, moon };
}

/* ---------- небо ---------- */
export function makeSky(sh: Shared) {
  const u = { ...sh, top: { value: new THREE.Color() }, mid: { value: new THREE.Color() }, hor: { value: new THREE.Color() }, moon: { value: 0 } };
  const m = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: u,
    vertexShader: `varying vec3 vD; void main(){ vD = position; vec4 p = projectionMatrix*mat4(mat3(modelViewMatrix))*vec4(position,1.0); gl_Position = p.xyww; }`,
    fragmentShader: `varying vec3 vD; uniform vec3 top, mid, hor, uSun, uSunC, uFog; uniform float uTime, uNight, moon, uRain, uBow;\n${GLNOISE}
    void main(){ vec3 d = normalize(vD); float y = d.y;
      vec3 c = mix(hor, mid, smoothstep(0.0,0.28,y)); c = mix(c, top, smoothstep(0.18,0.75,y));
      c = mix(c, uFog, smoothstep(0.05,-0.06,y));
      float sd = max(dot(d, uSun), 0.0);
      if(moon < 0.5){ c += uSunC*(pow(sd,900.0)*3.0 + pow(sd,60.0)*0.35 + pow(sd,8.0)*0.18); }
      else { // луна с кратерами
        vec3 mr = normalize(cross(uSun, vec3(0,1,0))); vec3 mu = cross(mr, uSun); vec2 q = vec2(dot(d,mr),dot(d,mu))/0.075; float r = length(q);
        if(dot(d,uSun)>0.0){ float disc = 1.0-smoothstep(0.95,1.0,r); float cr = vfbm(q*2.6+3.0); c = mix(c, vec3(1.0,0.96,0.88)*(0.75+0.45*cr), disc); c += vec3(0.55,0.6,1.0)*exp(-r*0.75)*0.38*(1.0-disc); } }
      // звёзды
      vec2 sp = d.xz/(abs(y)+0.35)*46.0; vec2 si = floor(sp); float s = vh(si); vec2 so = fract(sp)-0.5-(vec2(vh(si+3.0),vh(si+9.0))-0.5)*0.6;
      float tw = 0.6+0.4*sin(uTime*(1.0+s*3.0)+s*40.0);
      c += vec3(0.9,0.93,1.0)*step(0.86,s)*exp(-dot(so,so)*mix(260.0,70.0,vh(si+21.0)))*tw*uNight*smoothstep(0.02,0.25,y)*1.6;
      // северное сияние
      float ay = max(y,0.0)+0.25; float ax = d.x/ay, az = d.z/ay;
      float band = vfbm(vec2(ax*0.9+uTime*0.015, az*0.35)); float cw = (az+1.7+sin(ax*1.4+uTime*0.06)*0.5+band*0.9)*1.5; float cur = exp(-cw*cw);
      c += (vec3(0.15,0.95,0.7)*cur*0.5 + vec3(0.6,0.3,1.0)*cur*vn(vec2(ax*6.0,uTime*0.1))*0.4)*uNight*smoothstep(0.05,0.35,y)*smoothstep(0.95,0.4,y);
      // облака
      vec2 cp = d.xz/(max(y,0.0)+0.12)*0.85; float cl = vfbm(cp+uTime*0.006); float cd = smoothstep(0.5-uRain*0.4,0.78-uRain*0.3,cl)*smoothstep(0.015,0.2,y);
      float lit = smoothstep(0.45,0.8,vfbm(cp+uSun.xz*0.18+uTime*0.006));
      vec3 cc = mix(mix(hor,vec3(1.0),0.55), mix(mid,uFog,0.4), lit); cc = mix(cc, mix(mid,hor,0.35)*1.05, uNight);
      c = mix(c, cc, cd*mix(0.85,0.5,uNight));
      // радуга встаёт напротив солнца, вторая дуга бледнее
      vec3 an = normalize(vec3(-uSun.x,-0.12,-uSun.z)); float ba = acos(clamp(dot(d,an),-1.0,1.0)); float bk = (ba-0.66)/0.085; float bk2 = (0.92-ba)/0.1;
      vec3 sp1 = clamp(vec3(1.5-abs(bk*4.0-3.4), 1.5-abs(bk*4.0-2.1), 1.5-abs(bk*4.0-0.8)),0.0,1.0)*smoothstep(0.0,0.12,bk)*smoothstep(1.0,0.88,bk);
      vec3 sp2 = clamp(vec3(1.5-abs(bk2*4.0-3.4), 1.5-abs(bk2*4.0-2.1), 1.5-abs(bk2*4.0-0.8)),0.0,1.0)*smoothstep(0.0,0.2,bk2)*smoothstep(1.0,0.8,bk2);
      c += (sp1*0.5+sp2*0.13)*uBow*(1.0-uNight)*smoothstep(-0.02,0.12,y);
      gl_FragColor = vec4(c,1.0);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(100, 40, 24), m);
  mesh.renderOrder = -10;
  mesh.frustumCulled = false;
  return { mesh, u };
}

/* ---------- вода ---------- */
export function makeWater(sh: Shared, ter: Terrain) {
  const deep = { value: new THREE.Color(0x0f4f86) };
  const hor = { value: new THREE.Color() };
  const m = new THREE.ShaderMaterial({
    transparent: true,
    uniforms: { ...sh, hTex: { value: ter.hTex }, deep, hor },
    vertexShader: `varying vec3 wP; void main(){ vec4 w = modelMatrix*vec4(position,1.0); wP = w.xyz; gl_Position = projectionMatrix*viewMatrix*w; }`,
    fragmentShader: `varying vec3 wP; uniform sampler2D hTex; uniform vec3 uSun, uSunC, uAmb, uFog, deep, hor, uMe; uniform float uTime, uFogD, uNight;\n${GLNOISE}
    float wv(vec2 p){ return vn(p*0.55+uTime*vec2(0.35,0.2))*0.6 + vn(p*1.3-uTime*vec2(0.3,0.45))*0.3 + vn(p*3.1+uTime*vec2(0.7,-0.5))*0.13; }
    void main(){
      vec2 uv = wP.xz/${SIZE.toFixed(1)}+0.5; float gh = (uv.x<0.0||uv.y<0.0||uv.x>1.0||uv.y>1.0) ? -8.0 : texture2D(hTex, uv).x;
      float dep = max(0.0, wP.y-gh);
      float e = 0.12; float h = wv(wP.xz); vec3 n = normalize(vec3(h-wv(wP.xz+vec2(e,0.0)), 0.55, h-wv(wP.xz+vec2(0.0,e))));
      vec3 V = normalize(cameraPosition-wP); float f = pow(clamp(1.0-dot(n,V),0.0,1.0), 4.0)*0.85+0.08;
      vec3 shallow = vec3(0.16,0.72,0.70); vec3 lightC = uAmb*0.75+uSunC*0.5;
      vec3 c = mix(shallow, deep, smoothstep(0.0,4.5,dep))*lightC;
      vec3 R = reflect(-V,n); vec3 sky = mix(hor, uFog, 0.35)*1.05; c = mix(c, sky, f);
      c += uSunC*pow(clamp(dot(R,uSun),0.0,1.0),220.0)*2.2;
      // ночью вода у берега мерцает
      c += vec3(0.1,0.9,0.85)*uNight*pow(vn(wP.xz*1.7+uTime*0.3),5.0)*smoothstep(3.0,0.2,dep)*0.9;
      // круги на воде вокруг питомца
      float ml = length(wP.xz-uMe.xz); float rip = (1.0-smoothstep(0.0,0.35,uMe.y))*exp(-ml*1.5)*smoothstep(0.2,0.45,ml)*smoothstep(0.55,0.95,sin(ml*8.0-uTime*6.0));
      c += vec3(0.8,0.95,1.0)*lightC*rip*0.9;
      float foam = smoothstep(0.42,0.0,dep-0.12*sin(uTime*1.3+vn(wP.xz*0.5)*9.0))*smoothstep(0.35,0.6,vn(wP.xz*3.0+uTime*0.4)+0.18);
      c = mix(c, vec3(0.95,0.98,1.0)*lightC*1.2, foam*0.8);
      float d = length(cameraPosition-wP); c = mix(uFog, c, exp(-d*d*uFogD*uFogD));
      gl_FragColor = vec4(c, mix(0.55,0.95,smoothstep(0.0,2.2,dep)) + foam*0.3);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
  });
  const g = new THREE.CircleGeometry(420, 64);
  g.rotateX(-Math.PI / 2);
  const mesh = new THREE.Mesh(g, m);
  return { mesh, hor };
}

/* ---------- трава ---------- */
export function makeGrass(sh: Shared, ter: Terrain, count: number, span: number) {
  const blade = new THREE.BufferGeometry();
  const w = 0.03;
  blade.setAttribute("position", new THREE.BufferAttribute(new Float32Array([-w, 0, 0, w, 0, 0, -w * 0.75, 0.4, 0, w * 0.75, 0.4, 0, -w * 0.4, 0.75, 0, w * 0.4, 0.75, 0, 0, 1, 0]), 3));
  blade.setIndex([0, 1, 2, 2, 1, 3, 2, 3, 4, 4, 3, 5, 4, 5, 6]);
  const g = new THREE.InstancedBufferGeometry();
  g.index = blade.index;
  g.setAttribute("position", blade.getAttribute("position"));
  const off = new Float32Array(count * 4);
  const r = rng(5);
  for (let i = 0; i < count; i++) off.set([r() * span, r() * span, r() * Math.PI * 2, r()], i * 4);
  g.setAttribute("off", new THREE.InstancedBufferAttribute(off, 4));
  g.instanceCount = count;
  const m = new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: { ...sh, hTex: { value: ter.hTex }, zTex: { value: ter.zTex }, uC: { value: new THREE.Vector2() }, uSpan: { value: 1 } },
    vertexShader: `attribute vec4 off; uniform float uSpan; uniform sampler2D hTex, zTex, uSM; uniform mat4 uSMx; uniform float uSMk; uniform vec2 uC; uniform vec3 uMe, uSun; uniform float uTime, uNight; varying vec3 vC; varying float vH, vD, vS, vB;
    #include <packing>
    float smp(vec3 s){ return step(s.z, unpackRGBAToDepth(texture2D(uSM, s.xy))); }
    ${GLNOISE}
    void main(){
      float S = ${span.toFixed(1)}*uSpan;
      vec2 p = uC + mod(off.xy*uSpan-uC, S) - S*0.5; p = p; // плитка вокруг игрока
      vec2 uv = (p/${SIZE.toFixed(1)}+0.5)*${((N - 1) / N).toFixed(6)}+${(0.5 / N).toFixed(6)};
      vec4 h = texture2D(hTex, uv); vec4 z = texture2D(zTex, uv);
      float edge = 1.0-smoothstep(S*0.36,S*0.49,length(p-uC));
      float tall = mix(0.55,1.35,vn(p*0.35)); 
      float on = step(off.w, h.y)*edge;
      float H = (0.24+0.34*fract(off.w*7.3))*tall*on;
      float a = off.z; vec3 q = position; float k = q.y;
      float gust = smoothstep(0.45,0.8,vn(p*0.07-uTime*vec2(0.42,0.2))); // порывы идут волной по полю
      float wind = sin(uTime*1.6+p.x*0.35+p.y*0.25)*0.35+vn(p*0.25+uTime*0.6)*0.9-0.25+gust*(1.5+0.25*sin(uTime*7.0+off.w*30.0));
      vec2 bend = vec2(cos(a),sin(a))*0.28*fract(off.w*13.7) + vec2(0.7,0.35)*wind*0.3;
      vec2 dm = p-uMe.xz; float dl = length(dm); float push = (1.0-smoothstep(0.25,1.0,dl))*step(abs(uMe.y-h.x),1.2);
      bend += dm/max(dl,0.05)*push*1.3;
      vec3 w = vec3(p.x, h.x-0.03, p.y); w.xz += vec2(cos(a+1.57),sin(a+1.57))*q.x*(0.8+tall*0.5)*step(0.001,H); w.y += k*H*(1.0-push*0.45); w.xz += bend*k*k*H;
      vS = 1.0;
      if(uSMk > 0.5){ vec4 sc = uSMx*vec4(p.x, h.x+0.12+H*0.3*k, p.y, 1.0); vec3 s = sc.xyz/sc.w; s.z -= 0.0022;
        if(s.x>0.01&&s.y>0.01&&s.x<0.99&&s.y<0.99&&s.z<1.0){ float o = 0.0016; vS = (smp(s+vec3(o,o*0.4,0.0))+smp(s+vec3(-o*0.4,o,0.0))+smp(s+vec3(-o,-o*0.4,0.0))+smp(s+vec3(o*0.4,-o,0.0)))*0.25; } }
      vS *= mix(0.5, 1.0, max(cloudShade(p,uTime), uNight));
      vec3 vd = normalize(w-cameraPosition); vB = pow(max(dot(vd, uSun),0.0),3.0); // просвет против солнца
      vH = k; vC = z.rgb*mix(0.82,1.22,fract(off.w*3.7))*h.w*(1.0+gust*0.12*k); vec4 mv = viewMatrix*vec4(w,1.0); vD = -mv.z; gl_Position = projectionMatrix*mv; }`,
    fragmentShader: `uniform vec3 uSun, uSunC, uAmb, uFog; uniform float uFogD, uNight; varying vec3 vC; varying float vH, vD, vS, vB;
    void main(){ vec3 g = pow(max(vC, 0.0), vec3(1.7)); vec3 c = mix(g*0.8, g*1.9+vec3(0.09,0.11,0.02), vH*vH*0.6+vH*0.4);
      vec3 l = uAmb*(0.5+0.2*vH) + uSunC*(0.46+0.24*vH)*max(uSun.y,0.25)*vS; c *= l*1.15; c += g*vec3(1.5,1.6,0.5)*uSunC*vB*vS*vH*0.5;
      c = mix(uFog, c, exp(-vD*vD*uFogD*uFogD)); gl_FragColor = vec4(c,1.0);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
  });
  const mesh = new THREE.Mesh(g, m);
  mesh.frustumCulled = false;
  return { mesh, u: m.uniforms, center: m.uniforms.uC.value as THREE.Vector2 };
}

/* ---------- деревья ---------- */
let leafTex: THREE.CanvasTexture | null = null;
function leaves() {
  if (leafTex) return leafTex;
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const g = c.getContext("2d")!;
  const r = rng(11);
  for (let i = 0; i < 26; i++) {
    const a = r() * Math.PI * 2;
    const d = Math.sqrt(r()) * 42;
    const l = 175 + r() * 80;
    g.save();
    g.translate(64 + Math.cos(a) * d, 64 + Math.sin(a) * d);
    g.rotate(a + (r() - 0.5));
    g.fillStyle = `rgb(${l},${l},${l})`;
    g.beginPath();
    g.moveTo(-14, 0);
    g.quadraticCurveTo(0, -10, 15, 0);
    g.quadraticCurveTo(0, 10, -14, 0);
    g.fill();
    g.restore();
  }
  leafTex = new THREE.CanvasTexture(c);
  leafTex.colorSpace = THREE.SRGBColorSpace;
  return leafTex;
}
function foliage(blobs: [number, number, number, number][], per: number, size: number, seed: number, flat = 0.85) {
  const r = rng(seed);
  const pos: number[] = [];
  const nor: number[] = [];
  const uv: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  const minY = Math.min(...blobs.map((b) => b[1] - b[3]));
  const maxY = Math.max(...blobs.map((b) => b[1] + b[3]));
  const q = new THREE.Quaternion();
  const v = new THREE.Vector3();
  const n = new THREE.Vector3();
  for (const [x, y, z, R] of blobs)
    for (let i = 0; i < per; i++) {
      n.set(r() * 2 - 1, r() * 2 - 1, r() * 2 - 1).normalize();
      const rad = R * (0.72 + r() * 0.3);
      const cx = x + n.x * rad;
      const cy = y + n.y * rad * flat;
      const cz = z + n.z * rad;
      q.setFromUnitVectors(new THREE.Vector3(0, 0, 1), n.clone().add(new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5).multiplyScalar(1.1)).normalize());
      const s = size * (0.75 + r() * 0.6);
      const spin = r() * 6.28;
      const base = pos.length / 3;
      const ao = 0.42 + 0.58 * sstep(minY, maxY, cy) * (0.8 + r() * 0.35);
      for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        v.set((a * Math.cos(spin) - b * Math.sin(spin)) * s, (a * Math.sin(spin) + b * Math.cos(spin)) * s, 0).applyQuaternion(q);
        pos.push(cx + v.x, cy + v.y, cz + v.z);
        nor.push(n.x * 0.8, n.y * 0.6 + 0.4, n.z * 0.8);
        uv.push((a + 1) / 2, (b + 1) / 2);
        col.push(ao, ao, ao);
      }
      idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  return g;
}
export function branch(pts: number[][], r0: number, r1: number, seg = 8) {
  const c = new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(p[0], p[1], p[2])));
  const n = pts.length * 4;
  const g = new THREE.TubeGeometry(c, n, 1, seg);
  const p = g.getAttribute("position") as THREE.BufferAttribute;
  const v = new THREE.Vector3();
  for (let i = 0; i <= n; i++) {
    const o = c.getPointAt(i / n);
    const k = lerp(r0, r1, (i / n) ** 0.8);
    for (let j = 0; j <= seg; j++) {
      v.fromBufferAttribute(p, i * (seg + 1) + j).sub(o).multiplyScalar(k).add(o);
      p.setXYZ(i * (seg + 1) + j, v.x, v.y, v.z);
    }
  }
  g.computeVertexNormals();
  return g;
}
export function leafMaterial(sh: Shared, glow = 0) {
  const m = new THREE.MeshStandardMaterial({ map: leaves(), alphaTest: 0.45, side: THREE.DoubleSide, vertexColors: true, roughness: 0.85, emissive: 0xffffff, emissiveIntensity: glow });
  m.onBeforeCompile = (s) => {
    s.uniforms.uT = sh.uTime;
    s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nuniform float uT;").replace(
      "#include <begin_vertex>",
      `#include <begin_vertex>
      { vec3 io = vec3(0.0);\n#ifdef USE_INSTANCING\n io = instanceMatrix[3].xyz;\n#endif
      float k = position.y*0.12; transformed.x += sin(uT*1.3+io.x*0.3+position.y*0.7)*0.05*k*3.0; transformed.z += cos(uT*1.1+io.z*0.3+position.x)*0.04*k*3.0;
      transformed += normal*sin(uT*3.0+position.x*5.0+position.z*7.0)*0.018; }`,
    );
    // листья освещаются как одна пышная крона, а не как плоские карточки
    s.fragmentShader = s.fragmentShader
      .replace("#include <normal_fragment_begin>", THREE.ShaderChunk.normal_fragment_begin.replace("gl_FrontFacing ? 1.0 : - 1.0", "1.0"))
      .replace("#include <emissivemap_fragment>", "totalEmissiveRadiance *= diffuseColor.rgb;")
      // листва прямо перед камерой растворяется и не закрывает питомца
      .replace("#include <alphatest_fragment>", "#include <alphatest_fragment>\n{ float nd = length(vViewPosition); if(nd < 4.5 && fract(52.9829*fract(dot(gl_FragCoord.xy, vec2(0.0671,0.00584)))) > smoothstep(2.2, 4.5, nd)) discard; }");
  };
  m.customProgramCacheKey = () => "leaf";
  return m;
}
/** Цвет экземпляра светится сам: грибы, кристаллы, фонари. */
export function glowInstanced(o: THREE.MeshPhysicalMaterialParameters & { gain?: number }) {
  const { gain = 1, ...rest } = o;
  const m = new THREE.MeshPhysicalMaterial({ emissive: 0xffffff, emissiveIntensity: gain, ...rest });
  m.onBeforeCompile = (s) => {
    s.fragmentShader = s.fragmentShader.replace("#include <emissivemap_fragment>", "#include <emissivemap_fragment>\n#if defined(USE_COLOR) || defined(USE_INSTANCING_COLOR)\n totalEmissiveRadiance *= vColor.rgb;\n#endif");
  };
  m.customProgramCacheKey = () => "glowinst";
  return m;
}

export type Spot = { x: number; y: number; z: number; s: number; ry: number; c: THREE.Color; tilt?: number };
export function scatter(geo: THREE.BufferGeometry, mat: THREE.Material, spots: Spot[], shadow = true) {
  const m = new THREE.InstancedMesh(geo, mat, spots.length);
  const o = new THREE.Object3D();
  spots.forEach((p, i) => {
    o.position.set(p.x, p.y, p.z);
    o.rotation.set((p.tilt ?? 0) * Math.sin(p.ry * 3), p.ry, (p.tilt ?? 0) * Math.cos(p.ry * 5));
    o.scale.setScalar(p.s);
    o.updateMatrix();
    m.setMatrixAt(i, o.matrix);
    m.setColorAt(i, p.c);
  });
  m.castShadow = shadow;
  m.receiveShadow = true;
  m.computeBoundingSphere();
  return m;
}
export const TREES = {
  round: () => ({
    trunk: mergeGeometries([branch([[0, -0.4, 0], [0.12, 0.9, 0.05], [-0.05, 2, 0], [0.1, 3, 0.05]], 0.34, 0.14), branch([[0, 1.5, 0], [0.6, 2.2, 0.2], [1, 2.8, 0.3]], 0.13, 0.06), branch([[0, 1.7, 0], [-0.6, 2.5, -0.2], [-0.9, 3, -0.2]], 0.12, 0.05)]),
    leaf: foliage([[0, 3.9, 0, 1.45], [1.05, 3.2, 0.35, 1.0], [-1.0, 3.35, -0.3, 1.05], [0.15, 3.2, -1.0, 0.95], [-0.2, 3.1, 1.0, 0.95], [0.3, 4.8, 0.1, 0.95]], 58, 0.44, 3),
  }),
  tall: () => ({
    trunk: branch([[0, -0.4, 0], [0.05, 2, 0], [0, 4.6, 0]], 0.28, 0.08),
    leaf: foliage([[0, 2.0, 0, 1.35], [0.1, 2.9, 0, 1.15], [-0.05, 3.8, 0, 0.92], [0.05, 4.7, 0, 0.66], [0, 5.5, 0, 0.38]], 62, 0.36, 8, 0.5),
  }),
  sakura: () => ({
    trunk: mergeGeometries([branch([[0, -0.4, 0], [0.25, 0.8, 0.05], [0.05, 1.7, -0.1], [0.4, 2.7, 0]], 0.3, 0.11), branch([[0.12, 1.3, 0], [-0.7, 2.0, 0.2], [-1.4, 2.6, 0.3]], 0.16, 0.06), branch([[0.1, 1.6, 0], [1, 2.2, -0.3], [1.7, 2.5, -0.4]], 0.14, 0.05)]),
    leaf: foliage([[0.4, 3.3, 0, 1.2], [-1.35, 2.95, 0.3, 0.95], [1.6, 2.85, -0.4, 0.95], [0.5, 2.9, 1.0, 0.85], [-0.3, 3.1, -1.1, 0.9]], 62, 0.4, 21, 0.62),
  }),
};

/* ---------- грибы, кристаллы, камни, цветы ---------- */
export function mushroomGeo() {
  const cap = new THREE.LatheGeometry(
    [[0, 0.72], [0.35, 0.7], [0.62, 0.62], [0.74, 0.66], [0.72, 0.78], [0.58, 1.0], [0.34, 1.17], [0.12, 1.24], [0, 1.25]].map(([x, y]) => new THREE.Vector2(x, y)),
    28,
  );
  const stem = branch([[0, -0.1, 0], [0.05, 0.3, 0.02], [0, 0.74, 0]], 0.17, 0.11, 12);
  return { cap, stem };
}
let capTex: THREE.CanvasTexture | null = null;
export function mushroomCapMap() {
  if (capTex) return capTex;
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 128;
  const g = c.getContext("2d")!;
  // v: низ шляпки → верх; снизу пластинки светятся, сверху пятнышки
  g.fillStyle = "#5a5a5a";
  g.fillRect(0, 0, 256, 128);
  g.fillStyle = "#fff";
  g.fillRect(0, 84, 256, 44);
  g.fillStyle = "#8a8a8a";
  for (let i = 0; i < 64; i++) g.fillRect(i * 4, 84, 1.6, 44);
  const r = rng(4);
  g.fillStyle = "#fff";
  for (let i = 0; i < 26; i++) {
    g.beginPath();
    g.ellipse(r() * 256, 8 + r() * 58, 5 + r() * 9, 3 + r() * 5, 0, 0, 7);
    g.fill();
  }
  capTex = new THREE.CanvasTexture(c);
  capTex.wrapS = THREE.RepeatWrapping;
  return capTex;
}
export function crystalGeo() {
  const r = rng(9);
  const list: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 6; i++) {
    const h = i === 0 ? 2.2 : 0.8 + r() * 0.9;
    const w = i === 0 ? 0.34 : 0.14 + r() * 0.12;
    const g = new THREE.CylinderGeometry(w * 0.82, w * 0.6, h, 6, 1).toNonIndexed();
    const t = new THREE.ConeGeometry(w * 0.82, w * 1.7, 6, 1).toNonIndexed();
    t.translate(0, h / 2 + w * 0.85, 0);
    const m = mergeGeometries([g, t]);
    m.translate(0, h / 2 - 0.2, 0);
    const a = r() * 6.28;
    if (i) {
      m.rotateZ(0.35 + r() * 0.4);
      m.rotateY(a);
      m.translate(Math.cos(a) * -0.25, 0, Math.sin(a) * 0.25);
    }
    list.push(m);
  }
  const g = mergeGeometries(list);
  g.computeVertexNormals();
  return g;
}
export function rockGeo(seed = 2) {
  const ico = new THREE.IcosahedronGeometry(1, 5);
  ico.deleteAttribute("uv");
  ico.deleteAttribute("normal");
  const g = mergeVertices(ico); // общие вершины дают гладкие камни
  const p = g.getAttribute("position");
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const n = noise(v.x * 1.6 + seed * 5 + 9, v.y * 1.6 + v.z * 1.6 + 9);
    v.multiplyScalar(0.72 + n * 0.55);
    v.y = Math.max(-0.35, v.y * 0.72);
    p.setXYZ(i, v.x, v.y, v.z);
  }
  g.computeVertexNormals();
  return g;
}
export function flowerGeo() {
  const list: THREE.BufferGeometry[] = [];
  const paint = (g: THREE.BufferGeometry, c: number[]) => {
    const n = g.getAttribute("position").count;
    g.setAttribute("color", new THREE.Float32BufferAttribute(Array.from({ length: n * 3 }, (_, i) => c[i % 3]), 3));
    return g;
  };
  const stem = new THREE.CylinderGeometry(0.012, 0.016, 0.42, 5);
  stem.translate(0, 0.21, 0);
  list.push(paint(stem, [0.1, 0.3, 0.08]));
  for (let i = 0; i < 6; i++) {
    const p = new THREE.SphereGeometry(0.07, 8, 6);
    p.scale(1.1, 0.28, 0.62);
    p.translate(0.085, 0, 0);
    p.rotateZ(0.35);
    p.rotateY((i / 6) * Math.PI * 2);
    p.translate(0, 0.42, 0);
    list.push(paint(p, [1, 1, 1]));
  }
  const c = new THREE.SphereGeometry(0.045, 8, 6);
  c.translate(0, 0.44, 0);
  list.push(paint(c, [1.4, 0.9, 0.25]));
  return mergeGeometries(list);
}

/* ---------- парящие точки: светлячки и лепестки ---------- */
export function makeMotes(sh: Shared, count: number, span: number, kind: "fly" | "petal") {
  const g = new THREE.BufferGeometry();
  const p = new Float32Array(count * 3);
  const s = new Float32Array(count);
  const r = rng(kind === "fly" ? 31 : 32);
  for (let i = 0; i < count; i++) {
    p.set([r() * span, r() * 7, r() * span], i * 3);
    s[i] = r();
  }
  g.setAttribute("position", new THREE.BufferAttribute(p, 3));
  g.setAttribute("sd", new THREE.BufferAttribute(s, 1));
  const m = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: kind === "fly" ? THREE.AdditiveBlending : THREE.NormalBlending,
    uniforms: { ...sh, uC: { value: new THREE.Vector3() }, uK: { value: 1 }, uPx: { value: 1 } },
    vertexShader: `attribute float sd; uniform vec3 uC; uniform float uTime, uPx, uK; varying float vA, vS;
    void main(){ float S=${span.toFixed(1)}; vec3 p = position;
      ${kind === "fly" ? "p.x += sin(uTime*0.5+sd*40.0)*1.6; p.z += cos(uTime*0.43+sd*70.0)*1.6; p.y = 0.4+mod(p.y+sin(uTime*0.6+sd*30.0)*0.6,5.0);" : "p.y = 6.5-mod(uTime*(0.45+sd*0.4)+p.y,7.0); p.x += uTime*0.6+sin(uTime*1.3+sd*50.0)*0.6; p.z += uTime*0.25+cos(uTime+sd*20.0)*0.5;"}
      p.xz = uC.xz + mod(p.xz-uC.xz, S)-S*0.5; p.y += uC.y; vec4 mv = viewMatrix*vec4(p,1.0); gl_Position = projectionMatrix*mv;
      vA = ${kind === "fly" ? "(0.35+0.65*pow(0.5+0.5*sin(uTime*(1.2+sd*1.5)+sd*60.0),2.0))" : "0.95"}*uK*(1.0-smoothstep(S*0.32,S*0.5,length(p.xz-uC.xz))); vS = sd;
      gl_PointSize = uPx*${kind === "fly" ? "(70.0+sd*70.0)" : "(80.0+sd*50.0)"}/max(1.0,-mv.z); }`,
    fragmentShader: `uniform float uTime; uniform vec3 uSunC, uAmb; varying float vA, vS; void main(){ vec2 q = gl_PointCoord-0.5; float d = length(q);
      ${kind === "fly" ? "vec3 c = mix(vec3(1.0,0.9,0.4),vec3(0.4,1.0,0.8),step(0.6,vS)); float a = exp(-d*d*42.0)+0.0; gl_FragColor = vec4(c*(1.0+exp(-d*d*300.0)*2.0), a*vA);" : "float a = uTime*(1.0+vS*2.0)+vS*30.0; q = mat2(cos(a),-sin(a),sin(a),cos(a))*q; q.x *= 1.6+0.9*sin(uTime*2.0+vS*20.0); float k = 1.0-smoothstep(0.34,0.4,length(q)); if(k*vA<0.05) discard; gl_FragColor = vec4(mix(vec3(1.0,0.62,0.78),vec3(1.0,0.85,0.92),vS)*(uAmb*0.6+uSunC*0.35), k*vA);"}
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
  });
  const pts = new THREE.Points(g, m);
  pts.frustumCulled = false;
  return { pts, u: m.uniforms };
}

/** Карта острова сверху: вода, пляж, зоны, тропинки и лёгкая тень рельефа. */
export function terrainPicture(px: number, span: number): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = c.height = px;
  const g = c.getContext("2d")!;
  const im = g.createImageData(px, px);
  const tint: Record<ZoneId, [number, number, number]> = { plaza: [176, 158, 214], forest: [64, 142, 128], crystal: [146, 138, 206], lake: [110, 184, 132], sakura: [240, 170, 200], sky: [150, 200, 160], beach: [240, 214, 160] };
  for (let j = 0; j < px; j++)
    for (let i = 0; i < px; i++) {
      const x = (i / px - 0.5) * span;
      const z = (j / px - 0.5) * span;
      const h = rawHeight(x, z);
      let col: [number, number, number];
      if (h < 0) col = h < -2 ? [58, 84, 176] : [92, 150, 214];
      else if (h < 1.4) col = [242, 218, 166];
      else {
        col = [138, 196, 104];
        for (const o of ZONES) {
          const k = sstep(o.r * 1.1, o.r * 0.35, Math.hypot(x - o.x, z - o.z));
          col = col.map((v, q) => v + (tint[o.id][q] - v) * k) as typeof col;
        }
        if (pathDist(x, z) < 1.9) col = [226, 196, 148];
      }
      const sh = h > 0 ? 1 + Math.max(-0.3, Math.min(0.3, (h - rawHeight(x + 1.2, z + 1.2)) * 0.22)) : 1;
      im.data.set([col[0] * sh, col[1] * sh, col[2] * sh, 255], (j * px + i) * 4);
    }
  g.putImageData(im, 0, 0);
  return c;
}
