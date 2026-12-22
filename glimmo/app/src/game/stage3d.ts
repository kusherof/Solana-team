// 3D-сцена одного питомца: дом, коллекция и окно «Рассмотреть».
// Питомца можно крутить пальцем или мышью, в окне просмотра ещё и приближать.
import * as THREE from "three";
import { autoQuality, buildPet3D, Pet3D } from "./pet3d";
import { Islet, makeIslet } from "./diorama";
import { breath, envFor, resizeShadow, studioLights, warmUp } from "./studio";
import { Governor, Pace, fitRatio, resting } from "./perf";
import { onSettings, settings } from "./settings";
import { Outfit } from "./extras";

export type StagePet = { dna: number[]; stage: number; form: number; outfit?: Outfit };
export type StageOpts = {
  /** приближение колесом и щипком */
  zoom?: boolean;
  /** медленно поворачиваться, пока никто не трогает */
  autoRotate?: boolean;
  /** короткое нажатие без поворота (погладить) */
  onTap?: () => void;
  /** первый кадр готов: можно убирать картинку */
  onReady?: () => void;
  /** спокойный снимок сцены, его покажем при следующем открытии */
  onSnap?: (url: string, aspect: number) => void;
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
  private pitch = 0.2;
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
  private islet: Islet | null = null;
  private dead = false;
  private next: StagePet;
  private frames = 0;
  private snapAt = 0;
  private last = 0;
  private focusY = 0.85;
  private petScale = 1;
  private gov = new Governor((l) => this.ease(l));
  private pace = new Pace();
  private unset = onSettings(() => this.dead || this.ease(this.gov.look));
  private under = false;
  private underAt = 0;
  private key!: THREE.DirectionalLight;

  constructor(private host: HTMLElement, pet: StagePet, private opts: StageOpts = {}) {
    this.next = pet;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(this.ratio());
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.NeutralToneMapping;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.setClearColor(0x000000, 0);
    const el = this.renderer.domElement;
    el.className = "pet3d-canvas";
    host.appendChild(el);

    const s = this.scene;
    s.environmentIntensity = 0.5;
    // солнце сбоку: на траве видна тень питомца
    const key = (this.key = studioLights(s, this.gov.look > 1 ? 1024 : 2048, 0.6));
    key.intensity = 3.2;
    key.position.set(3.4, 4.4, 2.2);
    key.shadow.radius = 5;
    s.add(this.turn);

    // управление
    el.style.touchAction = opts.zoom ? "none" : "pan-y";
    window.addEventListener("pointermove", this.onMouse, { passive: true });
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
    void this.build();
  }

  /** Сцена собирается по частям: между ними страница успевает ответить на нажатия. */
  private async build() {
    const steps = [
      () => (this.scene.environment = envFor(this.renderer)),
      () => {
        this.islet = makeIslet({ r: 1.72, blades: 2600 });
        this.turn.add(this.islet.root);
      },
      () => this.setPet(this.next),
    ];
    for (const step of steps) {
      await breath();
      if (this.dead) return;
      step();
    }
    this.aim();
    await breath();
    if (this.dead) return;
    await warmUp(this.renderer, this.scene, this.camera);
    if (!this.dead) this.loop();
  }

  setPet(p: StagePet) {
    if (p !== this.next) {
      this.snapAt = -1; // снимок обещан только для первого питомца
      if (!this.pet) {
        this.next = p; // сцена ещё собирается, питомца поставит она
        return;
      }
    }
    if (this.pet) {
      this.turn.remove(this.pet.root);
      this.pet.dispose();
    }
    this.pet = buildPet3D(p.dna, p.stage, p.form, p.outfit ?? {}, autoQuality());
    this.pet.fluff(this.gov.look < 2 ? 1 : this.gov.look < 4 ? 0.5 : 0.25);
    this.petScale = this.pet.root.scale.y;
    this.turn.add(this.pet.root);
    // камера смотрит в центр питомца: малыши ниже, взрослые выше
    this.focusY = this.pet.height * 0.5 - 0.02;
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
    // у самого питомца есть свои движения, сцена добавляет только прыжок и поворот
    if (kind === "pat") this.pet?.emote("love");
    if (kind === "play") this.pet?.emote("dance");
    if (kind === "level") this.pet?.emote("spin");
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

  private ratio() {
    return fitRatio(this.host.clientWidth, this.host.clientHeight, 2, 1.6) * [1, 0.95, 0.85, 0.75, 0.65][this.gov.look];
  }
  /** Слабое устройство: снижаем чёткость и густоту меха, чтобы движения остались плавными. */
  private ease(l: number) {
    this.key.castShadow = settings().shadows;
    this.renderer.setPixelRatio(this.ratio());
    this.resize();
    this.pet?.fluff(l < 2 ? 1 : l < 4 ? 0.5 : 0.25);
    if (l > 1 && this.key.shadow.mapSize.x > 1024) resizeShadow(this.key, 1024);
  }

  /** Поверх сцены открыто окно: под ним рисовать незачем. */
  private covered(now: number) {
    if (now - this.underAt > 250) {
      this.underAt = now;
      const all = document.querySelectorAll(".modal-back");
      const top = all[all.length - 1];
      this.under = this.frames > 2 && !!top && !top.contains(this.host);
    }
    return this.under;
  }

  /** Питомец следит глазами за мышкой рядом со сценой. */
  private mouse = { x: 0, y: 0, t: -1e9 };
  private onMouse = (e: PointerEvent) => {
    if (e.pointerType === "mouse") this.mouse = { x: e.clientX, y: e.clientY, t: performance.now() };
  };
  private gaze(now: number): [number, number] | null {
    if (now - this.mouse.t > 2500 || this.pointers.size) return null;
    const b = this.host.getBoundingClientRect();
    const x = (this.mouse.x - b.left - b.width / 2) / b.height;
    const y = (this.mouse.y - b.top - b.height * 0.45) / b.height;
    if (Math.hypot(x, y) > 1.6) return null;
    const a = Math.atan2(Math.sin(this.yaw), Math.cos(this.yaw));
    return Math.abs(a) > 1.2 ? null : [Math.max(-0.9, Math.min(0.9, x * 1.1)) - a, Math.max(-0.35, Math.min(0.35, -y * 0.7))];
  }
  talk(text: string) {
    this.pet?.talk(Math.min(3.5, 0.5 + text.length * 0.05));
  }

  private loop = () => {
    this.raf = requestAnimationFrame(this.loop);
    const now = performance.now();
    if (!this.visible || document.hidden || !this.pet || this.covered(now)) {
      this.gov.rest();
      this.last = 0;
      return;
    }
    // питомец просто дышит и смотрит по сторонам: 30 кадров достаточно, на касания отвечаем полной скоростью
    const calm = !this.react && !this.pointers.size && resting(now, 4000);
    if (!this.pace.tick(now, calm ? 30 : this.gov.cap)) return;
    if (calm) this.gov.rest();
    else if (this.last) this.gov.frame((now - this.last) / 1000, this.pace.hz);
    const beat = this.last ? Math.min(3, ((now - this.last) / 1000) * 60) : 1;
    const t = (now - this.t0) / 1000;
    const idle = now - this.lastTouch > 2500;
    if (idle && !this.pointers.size) {
      if (this.opts.autoRotate) this.yaw += 0.006 * beat;
      else {
        // плавно поворачивается обратно лицом к зрителю
        const full = Math.PI * 2;
        const near = Math.round(this.yaw / full) * full;
        this.yaw += (near - this.yaw) * (1 - Math.pow(0.96, beat));
      }
    }
    this.turn.rotation.y = this.yaw;

    const p = this.pet;
    let y = 0;
    let sx = 1;
    let sy = 1;
    let ry = 0;
    let rx = 0;
    if (this.react) {
      const dur = { feed: 650, play: 900, pat: 600, no: 450, level: 1200 }[this.react.kind];
      const k = Math.min(1, (now - this.react.t0) / dur);
      const s = Math.sin(k * Math.PI);
      switch (this.react.kind) {
        case "feed":
          rx = Math.abs(Math.sin(k * Math.PI * 3)) * 0.16;
          sy = 1 - Math.sin(k * Math.PI * 3) * 0.05;
          sx = 1 + Math.sin(k * Math.PI * 3) * 0.05;
          break;
        case "play":
          y = s * 0.5;
          break;
        case "no":
          ry = Math.sin(k * Math.PI * 4) * 0.4;
          break;
        case "level":
          y = s * 0.7;
          ry = ease(k) * Math.PI * 4;
          break;
      }
      if (k >= 1) this.react = null;
    }
    const base = this.petScale;
    p.root.position.y = y;
    p.root.rotation.set(rx, ry, 0);
    p.root.scale.set(base * sx, base * sy, base * sx);
    p.update({ t, dt: Math.min(0.05, (now - (this.last || now)) / 1000), sleepy: this.sleepy, look: this.gaze(now) });
    this.last = now;
    this.islet?.update(t);

    this.aim();
    this.renderer.render(this.scene, this.camera);
    if (++this.frames === 2) {
      this.opts.onReady?.();
      if (!this.snapAt) this.snapAt = now + 2500;
    }
    if (this.snapAt > 0 && now > this.snapAt && !this.react && !this.sleepy && Math.abs(this.yaw) < 0.02) this.snap();
  };

  /** Камера: на узком экране отходит дальше, чтобы питомец помещался. */
  private aim() {
    const fit = Math.max(1, 0.95 / this.camera.aspect);
    const d = this.dist * fit;
    this.camera.position.set(0, this.focusY + Math.sin(this.pitch) * d, Math.cos(this.pitch) * d);
    this.camera.lookAt(0, this.focusY, 0);
  }
  private snap() {
    this.snapAt = -1;
    const cb = this.opts.onSnap;
    if (!cb || this.renderer.getContext().isContextLost()) return;
    const aspect = this.camera.aspect;
    this.renderer.domElement.toBlob(
      (b) => {
        if (!b) return;
        const r = new FileReader();
        r.onload = () => cb(r.result as string, aspect);
        r.readAsDataURL(b);
      },
      "image/webp",
      0.85
    );
  }

  dispose() {
    this.dead = true;
    this.unset();
    cancelAnimationFrame(this.raf);
    this.ro.disconnect();
    this.io.disconnect();
    const el = this.renderer.domElement;
    window.removeEventListener("pointermove", this.onMouse);
    el.removeEventListener("pointerdown", this.onDown);
    el.removeEventListener("pointermove", this.onMove);
    el.removeEventListener("pointerup", this.onUp);
    el.removeEventListener("pointercancel", this.onUp);
    el.removeEventListener("pointerleave", this.onUp);
    el.removeEventListener("wheel", this.onWheel);
    this.pet?.dispose();
    this.islet?.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    el.remove();
  }
}
