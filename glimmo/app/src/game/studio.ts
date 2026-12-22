// Общее для всех 3D-сцен: мягкий студийный свет и портреты питомцев.
import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { buildPet3D } from "./pet3d";
import { Outfit } from "./extras";

const envs = new WeakMap<THREE.WebGLRenderer, THREE.Texture>();
export function envFor(r: THREE.WebGLRenderer): THREE.Texture {
  const hit = envs.get(r);
  if (hit) return hit;
  const p = new THREE.PMREMGenerator(r);
  const t = p.fromScene(new RoomEnvironment(), 0.04).texture;
  p.dispose();
  envs.set(r, t);
  return t;
}

/** Три источника: тёплый ключевой, холодный контровой и мягкое заполнение. */
/** fill — сила подсветки сзади и сбоку: чем она меньше, тем заметнее тени. */
export function studioLights(s: THREE.Scene, shadow = 1024, fill = 1) {
  const key = new THREE.DirectionalLight(0xfff0dd, 2.5);
  key.position.set(2.2, 4.2, 4);
  key.castShadow = shadow > 0;
  key.shadow.mapSize.setScalar(shadow || 256);
  const c = key.shadow.camera;
  c.left = c.bottom = -2.4;
  c.right = c.top = 2.4;
  c.near = 0.5;
  c.far = 14;
  key.shadow.bias = -0.0015;
  key.shadow.normalBias = 0.03;
  const back = new THREE.DirectionalLight(0x9a8cff, 2.2 * fill);
  back.position.set(-3, 2.4, -4);
  const side = new THREE.DirectionalLight(0xff9ad8, 0.9 * fill);
  side.position.set(4, 1, -2);
  s.add(key, back, side);
  return key;
}

/* ---------- портреты ---------- */
export type Portrait = { dna: number[]; stage: number; form?: number; outfit?: Outfit };
const SIZE = 320;
let studio: { r: THREE.WebGLRenderer; s: THREE.Scene; c: THREE.PerspectiveCamera } | null | undefined;
const done = new Map<string, string>();
const wait = new Map<string, { p: Portrait; cb: ((u: string) => void)[] }>();
let running = false;

export const portraitKey = (p: Portrait) => `${p.dna.join()}|${p.stage}|${p.form ?? 0}|${JSON.stringify(p.outfit ?? {})}`;
export const portraitReady = (k: string) => done.get(k);

function open() {
  if (studio !== undefined) return studio;
  try {
    const r = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    r.setPixelRatio(1);
    r.setSize(SIZE, SIZE, false);
    r.toneMapping = THREE.NeutralToneMapping;
    r.setClearColor(0, 0);
    const s = new THREE.Scene();
    s.environment = envFor(r);
    s.environmentIntensity = 0.6;
    studioLights(s, 0);
    studio = { r, s, c: new THREE.PerspectiveCamera(26, 1, 0.1, 30) };
  } catch {
    studio = null;
  }
  return studio;
}
/** Снимок питомца для списков. Рисуется один раз в очереди, потом берётся из памяти. */
export function portrait(p: Portrait, cb: (url: string) => void): () => void {
  const k = portraitKey(p);
  const hit = done.get(k);
  if (hit) {
    cb(hit);
    return () => {};
  }
  const w = wait.get(k) ?? { p, cb: [] };
  w.cb.push(cb);
  wait.set(k, w);
  if (!running) {
    running = true;
    setTimeout(next, 0);
  }
  return () => {
    w.cb = w.cb.filter((f) => f !== cb);
  };
}
function next() {
  const first = wait.entries().next().value;
  const st = first && open();
  if (!first || !st) {
    wait.clear();
    running = false;
    return;
  }
  const [k, w] = first;
  wait.delete(k);
  if (w.cb.length) {
    try {
      const pet = buildPet3D(w.p.dna, w.p.stage, w.p.form ?? 0, w.p.outfit ?? {}, "mid");
      pet.root.rotation.y = 0.42;
      st.s.add(pet.root);
      pet.update({ t: 3, dt: 0.02, look: [0, 0], busy: true });
      const h = Math.max(1.15, pet.height + (w.p.outfit?.hat ? 0.22 : 0.08));
      const d = (h / 2 + 0.12) / Math.tan((13 * Math.PI) / 180) + 0.5;
      st.c.position.set(0, h * 0.5 + 0.45, d);
      st.c.lookAt(0, h * 0.5, 0);
      st.r.render(st.s, st.c);
      const url = st.r.domElement.toDataURL("image/png");
      st.s.remove(pet.root);
      pet.dispose();
      done.set(k, url);
      if (done.size > 160) done.delete(done.keys().next().value!);
      w.cb.forEach((f) => f(url));
    } catch {
      studio = null;
    }
  }
  setTimeout(next, 8);
}
