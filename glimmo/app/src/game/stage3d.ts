// 3D-сцена одного питомца: дом, коллекция и окно «Рассмотреть».
// Питомца можно крутить пальцем или мышью, в окне просмотра ещё и приближать.
import * as THREE from "three";
import { buildPet3D, Pet3D } from "./pet3d";
import { Outfit } from "./extras";

export type StagePet = { dna: number[]; stage: number; form: number; outfit?: Outfit };
export type StageOpts = {
  /** приближение колесом и щипком */
  zoom?: boolean;
  /** медленно поворачиваться, пока никто не трогает */
  autoRotate?: boolean;
  /** короткое нажатие без поворота (погладить) */
  onTap?: () => void;
};
export type Reaction = "feed" | "play" | "pat" | "no" | "level";

const ease = (k: number) => 1 - (1 - k) ** 3;

export class PetStage3D {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(32, 1, 0.1, 100);
  private pet: Pet3D | null = null;
  private turn = new THREE.Group();
  private raf = 0;
  private t0 = performance.now();
  private yaw = 0;
  private pitch = 0.18;
  private dist = 5.4;
  private lastTouch = 0;
  private react: { kind: Reaction; t0: number } | null = null;
  private sleepy = false;
  private visible = true;
  private ro: ResizeObserver;
  private io: IntersectionObserver;
  private pointers = new Map<number, { x: number; y: number }>();
  private down: { x: number; y: number; t: number; moved: boolean } | null = null;
  private pinch = 0;
  private disposables: { dispose: () => void }[] = [];
  private focusY = 0.85;

  constructor(private host: HTMLElement, pet: StagePet, private opts: StageOpts = {}) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.setClearColor(0x000000, 0);
    const el = this.renderer.domElement;
    el.className = "pet3d-canvas";
    host.appendChild(el);

    const s = this.scene;
    s.add(new THREE.HemisphereLight(0xb8a8ff, 0x1a1030, 1.1));
    const sun = new THREE.DirectionalLight(0xffffff, 1.7);
    sun.position.set(2.5, 6, 4);
    sun.castShadow = true;
    sun.shadow.mapSize.set(512, 512);
    sun.shadow.camera.left = -2;
    sun.shadow.camera.right = 2;
    sun.shadow.camera.top = 3;
    sun.shadow.camera.bottom = -1;
    s.add(sun);
    const rimA = new THREE.PointLight(0x5ef2ff, 14, 9);
    rimA.position.set(-2.6, 2.2, -1.6);
    const rimB = new THREE.PointLight(0xff6ad5, 14, 9);
    rimB.position.set(2.6, 2.2, -1.6);
    s.add(rimA, rimB);
    const fill = new THREE.DirectionalLight(0xfff2f8, 0.7);
    fill.position.set(0, 1.5, 6);
    s.add(fill);

    // светящийся постамент и мягкая тень
    const disc = new THREE.Mesh(new THREE.CylinderGeometry(1.25, 1.4, 0.16, 64), new THREE.MeshStandardMaterial({ color: 0x241a58, roughness: 0.4, metalness: 0.4 }));
    disc.position.y = -0.08;
    disc.receiveShadow = true;
    const glow = new THREE.Mesh(new THREE.TorusGeometry(1.32, 0.03, 8, 80), new THREE.MeshBasicMaterial({ color: 0x5ef2ff }));
    glow.rotation.x = Math.PI / 2;
    glow.position.y = -0.01;
    glow.name = "glow";
    const shadow = new THREE.Mesh(new THREE.CircleGeometry(1.2, 48), new THREE.ShadowMaterial({ opacity: 0.35 }));
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.y = 0.005;
    shadow.receiveShadow = true;
    for (const m of [disc, glow, shadow]) {
      this.disposables.push(m.geometry, m.material as THREE.Material);
      this.turn.add(m);
    }
    s.add(this.turn);
    this.setPet(pet);

    // управление
    el.style.touchAction = opts.zoom ? "none" : "pan-y";
    el.addEventListener("pointerdown", this.onDown);
    el.addEventListener("pointermove", this.onMove);
    el.addEventListener("pointerup", this.onUp);
    el.addEventListener("pointercancel", this.onUp);
    el.addEventListener("pointerleave", this.onUp);
    if (opts.zoom) el.addEventListener("wheel", this.onWheel, { passive: false });

    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(host);
    this.io = new IntersectionObserver((e) => (this.visible = e[0]?.isIntersecting ?? true));
    this.io.observe(host);
    this.resize();
    this.loop();
  }

  setPet(p: StagePet) {
    if (this.pet) {
      this.turn.remove(this.pet.root);
      this.pet.dispose();
    }
    this.pet = buildPet3D(p.dna, p.stage, p.form, p.outfit ?? {});
    this.pet.root.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) o.castShadow = true;
    });
    this.turn.add(this.pet.root);
    // камера смотрит в центр питомца: малыши ниже, взрослые выше
    this.focusY = 0.8 * this.pet.root.scale.y + 0.05;
  }

  setSleepy(v: boolean) {
    this.sleepy = v;
  }
  setAutoRotate(v: boolean) {
    this.opts.autoRotate = v;
  }
  /** Вернуть вид спереди. */
  resetView() {
    this.yaw = this.yaw % (Math.PI * 2);
    this.pitch = 0.18;
    this.dist = 5.4;
    this.lastTouch = 0;
  }
  play(kind: Reaction) {
    this.react = { kind, t0: performance.now() };
  }

  private onDown = (e: PointerEvent) => {
    try {
      this.renderer.domElement.setPointerCapture(e.pointerId);
    } catch {
      /* пусто */
    }
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.pointers.size === 1) this.down = { x: e.clientX, y: e.clientY, t: performance.now(), moved: false };
    if (this.pointers.size === 2) this.pinch = this.pinchDist();
  };
  private onMove = (e: PointerEvent) => {
    const p = this.pointers.get(e.pointerId);
    if (!p) return;
    const dx = e.clientX - p.x;
    const dy = e.clientY - p.y;
    p.x = e.clientX;
    p.y = e.clientY;
    if (this.pointers.size === 2 && this.opts.zoom) {
      const d = this.pinchDist();
      if (this.pinch) this.zoomBy(this.pinch / d);
      this.pinch = d;
      if (this.down) this.down.moved = true;
      return;
    }
    if (!this.down) return;
    if (Math.abs(e.clientX - this.down.x) + Math.abs(e.clientY - this.down.y) > 6) this.down.moved = true;
    if (!this.down.moved) return;
    this.yaw += dx * 0.012;
    if (this.opts.zoom) this.pitch = Math.max(-0.25, Math.min(0.85, this.pitch + dy * 0.006));
    this.lastTouch = performance.now();
  };
  private onUp = (e: PointerEvent) => {
    if (!this.pointers.has(e.pointerId)) return;
    this.pointers.delete(e.pointerId);
    if (this.pointers.size < 2) this.pinch = 0;
    if (this.pointers.size === 0 && this.down) {
      const quick = performance.now() - this.down.t < 450;
      if (!this.down.moved && quick && e.type === "pointerup") this.opts.onTap?.();
      this.down = null;
    }
  };
  private onWheel = (e: WheelEvent) => {
    e.preventDefault();
    this.zoomBy(Math.exp(e.deltaY * 0.0012));
  };
  private pinchDist() {
    const [a, b] = [...this.pointers.values()];
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) || 1 : 1;
  }
  private zoomBy(f: number) {
    this.dist = Math.max(2.6, Math.min(9, this.dist * f));
    this.lastTouch = performance.now();
  }

  private resize() {
    const w = this.host.clientWidth || 1;
    const h = this.host.clientHeight || 1;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  private loop = () => {
    this.raf = requestAnimationFrame(this.loop);
    if (!this.visible || document.hidden || !this.pet) return;
    const now = performance.now();
    const t = (now - this.t0) / 1000;
    const idle = now - this.lastTouch > 2500;
    if (idle && !this.pointers.size) {
      if (this.opts.autoRotate) this.yaw += 0.006;
      else {
        // плавно поворачивается обратно лицом к зрителю
        const full = Math.PI * 2;
        const near = Math.round(this.yaw / full) * full;
        this.yaw += (near - this.yaw) * 0.04;
      }
    }
    this.turn.rotation.y = this.yaw;

    const p = this.pet;
    const slow = this.sleepy ? 0.45 : 1;
    const ph = t * 2.2 * slow;
    let y = Math.abs(Math.sin(ph)) * 0.06;
    let sx = 1 + Math.sin(ph * 2) * 0.015;
    let sy = 1 - Math.sin(ph * 2) * 0.02;
    let ry = Math.sin(t * 0.7) * 0.18; // оглядывается по сторонам
    let rz = 0;
    let rx = this.sleepy ? 0.12 : 0;
    if (this.react) {
      const dur = { feed: 650, play: 900, pat: 600, no: 450, level: 1200 }[this.react.kind];
      const k = Math.min(1, (now - this.react.t0) / dur);
      const s = Math.sin(k * Math.PI);
      switch (this.react.kind) {
        case "feed":
          sy *= 1 - Math.sin(k * Math.PI * 3) * 0.12;
          sx *= 1 + Math.sin(k * Math.PI * 3) * 0.1;
          break;
        case "play":
          y += s * 0.9;
          ry += ease(k) * Math.PI * 2;
          break;
        case "pat":
          rz = Math.sin(k * Math.PI * 2) * 0.12;
          sy *= 1 - s * 0.08;
          break;
        case "no":
          ry += Math.sin(k * Math.PI * 4) * 0.4;
          break;
        case "level":
          y += s * 1.2;
          ry += ease(k) * Math.PI * 4;
          sx *= 1 + s * 0.15;
          sy *= 1 + s * 0.15;
          break;
      }
      if (k >= 1) this.react = null;
    }
    p.body.position.y = y;
    p.body.scale.set(sx, sy, sx);
    p.body.rotation.set(rx, ry, rz);
    // моргание
    const eyes = p.body.getObjectByName("eyes");
    if (eyes) {
      const b = t % 4.2;
      const s = this.sleepy ? 0.25 : b > 4.05 ? 0.1 : 1;
      eyes.scale.y = s;
      eyes.position.y = (eyes.userData.y as number) * (1 - s);
    }
    const fl = p.body.getObjectByName("flame");
    if (fl) fl.scale.set(1, 0.85 + Math.sin(t * 14) * 0.15, 1);
    const tail = p.body.getObjectByName("tail");
    if (tail) tail.rotation.z = Math.sin(t * 4) * 0.3;
    const halo = p.body.getObjectByName("halo");
    if (halo) halo.rotation.z = t;
    if (p.shiny) {
      for (const m of p.mats.slice(0, 2)) m.emissive.setHSL(((p.hue + t * 40) % 360) / 360, 0.8, 0.35);
    }
    const glow = this.turn.getObjectByName("glow") as THREE.Mesh | undefined;
    if (glow) (glow.material as THREE.MeshBasicMaterial).color.setHSL(0.5 + Math.sin(t * 0.6) * 0.15, 1, 0.65);

    // камера: на узком экране отходит дальше, чтобы питомец помещался
    const fit = Math.max(1, 0.95 / this.camera.aspect);
    const d = this.dist * fit;
    this.camera.position.set(0, this.focusY + Math.sin(this.pitch) * d, Math.cos(this.pitch) * d);
    this.camera.lookAt(0, this.focusY, 0);
    this.renderer.render(this.scene, this.camera);
  };

  dispose() {
    cancelAnimationFrame(this.raf);
    this.ro.disconnect();
    this.io.disconnect();
    const el = this.renderer.domElement;
    el.removeEventListener("pointerdown", this.onDown);
    el.removeEventListener("pointermove", this.onMove);
    el.removeEventListener("pointerup", this.onUp);
    el.removeEventListener("pointercancel", this.onUp);
    el.removeEventListener("pointerleave", this.onUp);
    el.removeEventListener("wheel", this.onWheel);
    this.pet?.dispose();
    this.disposables.forEach((d) => d.dispose());
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    el.remove();
  }
}
