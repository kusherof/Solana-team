// Общее для всех 3D-сцен: мягкий студийный свет и портреты питомцев.
import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { buildPet3D } from "./pet3d";
import { Outfit } from "./extras";
import { loadPic, savePic } from "./piccache";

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

export function resizeShadow(l: THREE.DirectionalLight, size: number) {
  if (l.shadow.mapSize.x === size) return;
  l.shadow.mapSize.setScalar(size);
  l.shadow.map?.dispose();
  l.shadow.map = null;
}

/** Тяжёлая работа ждёт паузы, чтобы кнопки отвечали сразу. */
export function whenIdle(f: () => void, timeout = 1200): () => void {
  if (typeof requestIdleCallback === "function") {
    const id = requestIdleCallback(f, { timeout });
    return () => cancelIdleCallback(id);
  }
  const id = setTimeout(f, 60);
  return () => clearTimeout(id);
}
/** Короткая пауза между частями работы: успевают пройти нажатия и кадр. */
export const breath = () => new Promise<void>((ok) => setTimeout(ok, 24));
const idle = () => new Promise<void>((ok) => whenIdle(ok, 500));

/** Видеокарта готовит материалы в фоне, страница в это время живёт. */
export async function warmUp(r: THREE.WebGLRenderer, s: THREE.Scene, c: THREE.Camera) {
  r.debug.checkShaderErrors = import.meta.env.DEV;
  r.compile(s, c);
  const until = performance.now() + 6000;
  const ready = () => ((r.info.programs ?? []) as unknown as { isReady(): boolean }[]).every((p) => p.isReady());
  while (!ready() && performance.now() < until) await new Promise((ok) => setTimeout(ok, 16));
}

/* ---------- портреты ---------- */
export type Portrait = { dna: number[]; stage: number; form?: number; outfit?: Outfit };
const SIZE = 320;
let studio: { r: THREE.WebGLRenderer; s: THREE.Scene; c: THREE.PerspectiveCamera } | null | undefined;
const done = new Map<string, string>();
const wait = new Map<string, { p: Portrait; cb: ((u: string) => void)[] }>();
const queue: string[] = [];
let running = false;

export const portraitKey = (p: Portrait) => `${p.dna.join()}|${p.stage}|${p.form ?? 0}|${JSON.stringify(p.outfit ?? {})}`;
export const portraitReady = (k: string) => done.get(k);

function open() {
  // видеокарта сбросила сцену: заводим новую, иначе портреты выйдут пустыми
  if (studio?.r.getContext().isContextLost()) {
    studio.r.dispose();
    studio = undefined;
  }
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
/** Снимок питомца для списков. Рисуется один раз в паузах, потом берётся из памяти или из браузера. */
export function portrait(p: Portrait, cb: (url: string) => void): () => void {
  const k = portraitKey(p);
  const hit = done.get(k);
  if (hit) {
    cb(hit);
    return () => {};
  }
  let w = wait.get(k);
  if (!w) {
    w = { p, cb: [] };
    wait.set(k, w);
    loadPic(k).then((url) => {
      if (url) return give(k, url);
      queue.push(k);
      if (!running) {
        running = true;
        void work();
      }
    });
  }
  const mine = w;
  mine.cb.push(cb);
  return () => {
    mine.cb = mine.cb.filter((f) => f !== cb);
  };
}
function give(k: string, url: string) {
  done.set(k, url);
  if (done.size > 160) done.delete(done.keys().next().value!);
  const w = wait.get(k);
  wait.delete(k);
  w?.cb.forEach((f) => f(url));
}
async function work() {
  for (let k = queue.shift(); k !== undefined; k = queue.shift()) {
    const w = wait.get(k);
    if (!w) continue;
    await idle();
    // пока ждали, карточку могли закрыть
    if (!w.cb.length) {
      wait.delete(k);
      continue;
    }
    try {
      const url = await shoot(w.p);
      if (!url) {
        wait.delete(k);
        continue;
      }
      give(k, url);
      void savePic(k, url);
    } catch {
      wait.delete(k);
      studio = null;
    }
  }
  running = false;
}
async function shoot(p: Portrait): Promise<string | undefined> {
  const st = open();
  if (!st) return;
  await breath();
  const pet = buildPet3D(p.dna, p.stage, p.form ?? 0, p.outfit ?? {}, "mid");
  try {
    pet.root.rotation.y = 0.42;
    st.s.add(pet.root);
    pet.update({ t: 3, dt: 0.02, look: [0, 0], busy: true });
    const h = Math.max(1.15, pet.height + (p.outfit?.hat ? 0.22 : 0.08));
    const d = (h / 2 + 0.12) / Math.tan((13 * Math.PI) / 180) + 0.5;
    st.c.position.set(0, h * 0.5 + 0.45, d);
    st.c.lookAt(0, h * 0.5, 0);
    await warmUp(st.r, st.s, st.c);
    await idle();
    st.r.render(st.s, st.c);
    if (st.r.getContext().isContextLost()) return;
    return st.r.domElement.toDataURL("image/webp", 0.92);
  } finally {
    st.s.remove(pet.root);
    pet.dispose();
  }
}
