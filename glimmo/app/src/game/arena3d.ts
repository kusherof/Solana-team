// 3D-арена на Three.js: колизей (coliseum.ts), боевые эффекты (arenafx.ts), питомцы из генов
// и анимации приёмов. Бой один на один или 2 на 2. Логика боя живёт в battle.ts и team.ts, здесь только картинка.
import * as THREE from "three";
import { autoQuality, buildPet3D, Pet3D } from "./pet3d";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { GTAOPass } from "three/examples/jsm/postprocessing/GTAOPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { Coliseum, FLOOR, makeColiseum } from "./coliseum";
import { Kind, Puffs, makeFlames, makeOrb, makeShield, makeShock, makeSigil } from "./arenafx";
import { Governor, Pace, fitRatio, resting } from "./perf";
import { onSettings, settings } from "./settings";
import { resizeShadow, warmUp } from "./studio";
import { Outfit } from "./extras";
import { ELEMENTS, Element, Hit, Move, RoundResult } from "./battle";
import type { TeamRound } from "./team";

export type ArenaPet = { dna: number[]; stage: number; form: number; outfit?: Outfit; element: Element };
export type FloatFn = (text: string, cls: string, x: number, y: number) => void;

type Tween = { t0: number; dur: number; fn: (k: number) => void; done?: () => void };
type Unit = { pet: Pet3D; holder: THREE.Group; shield: ReturnType<typeof makeShield>; side: 0 | 1; element: Element; home: THREE.Vector3; ko: boolean; cheer: boolean };
type Act = { u: number; move: Move; target: number; fizzled: boolean; noEnergy: boolean };
type Orb = ReturnType<typeof makeOrb> & { busy: boolean };
type Shock = ReturnType<typeof makeShock> & { busy: boolean };
type GHit = Hit & { to: number; from: number };
const ease = (k: number) => 1 - (1 - k) ** 3;
const SIDE_X = 1.75;
const TAU = Math.PI * 2;
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const rnd = (a: number, b: number) => a + Math.random() * (b - a);
const DUST = new THREE.Color(0.56, 0.44, 0.32);
/** Из чего сделана стихия: светящиеся искры и то, что разлетается вокруг. */
const FX: { glow: THREE.Color; bit: THREE.Color; kind: Kind; size: number }[] = [
  { glow: new THREE.Color(2.4, 0.75, 0.12), bit: new THREE.Color(0.12, 0.1, 0.1), kind: Kind.Smoke, size: 0.5 },
  { glow: new THREE.Color(0.3, 1.1, 2), bit: new THREE.Color(0.35, 0.75, 1), kind: Kind.Drop, size: 0.09 },
  { glow: new THREE.Color(0.6, 1.8, 0.3), bit: new THREE.Color(0.25, 0.52, 0.1), kind: Kind.Leaf, size: 0.2 },
];

export class Arena3D {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(38, 1, 0.1, 200);
  private units: Unit[] = [];
  private tweens: Tween[] = [];
  private raf = 0;
  private t0 = performance.now();
  private shake = 0;
  private marker: ReturnType<typeof makeSigil>;
  private markerAt = -1;
  private disposables: { dispose: () => void }[] = [];
  private ro: ResizeObserver;
  private team: boolean;
  private place: Coliseum;
  /** всё прозрачное лежит отдельно: расчёт мягких теней его пропускает */
  private fx = new THREE.Group();
  private bright = new Puffs(900, true);
  private soft = new Puffs(500, false);
  private flames: ReturnType<typeof makeFlames>;
  private fireLights: THREE.PointLight[] = [];
  private sigils: ReturnType<typeof makeSigil>[] = [];
  private orbs: Orb[] = [];
  private shocks: Shock[] = [];
  private composer: EffectComposer;
  private ao: GTAOPass;
  private bloom: UnrealBloomPass;
  private plain = false;
  private t = 0;
  private born = 0;
  private emitAt = 0;
  private excite = 0;
  private runeK = 0;
  private runeC = new THREE.Color(1, 0.62, 0.25);
  /** камера: наезд на удар и куда смотреть */
  private push = 0;
  private focus = V(0, 1, 0);
  private look = V(0, 1, 0);
  /** удар дошёл до цели: здесь включается звук */
  onImpact?: () => void;
  private last = 0;
  private dead = false;
  private gov = new Governor((l) => this.ease(l));
  private pace = new Pace();
  private unset = onSettings(() => this.dead || this.ease(this.gov.look));
  private key: THREE.DirectionalLight;
  /** Один свет на все стихийные шары. Он есть в сцене всегда: новый источник заставил бы пересобрать все материалы прямо в бою. */
  private spell = new THREE.PointLight(0xffffff, 0, 7);

  /** a и b — один питомец или команда из двух. Бойцы нумеруются: сначала сторона A, потом B. */
  constructor(private host: HTMLElement, a: ArenaPet | ArenaPet[], b: ArenaPet | ArenaPet[], private onFloat: FloatFn) {
    this.renderer = new THREE.WebGLRenderer({ antialias: false, alpha: false, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(this.ratio());
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    host.appendChild(this.renderer.domElement);

    const s = this.scene;
    this.renderer.toneMappingExposure = 1;
    const first = (x: ArenaPet | ArenaPet[]) => ELEMENTS[(Array.isArray(x) ? x[0] : x).element].color;
    const small = autoQuality() !== "high";
    this.place = makeColiseum(this.renderer, s, [first(a), first(b)].map((c) => new THREE.Color(c).getHex()) as [number, number], small);
    this.key = this.place.sun;
    s.add(this.place.root, this.fx);

    const sides = [Array.isArray(a) ? a : [a], Array.isArray(b) ? b : [b]];
    this.team = sides[0].length > 1 || sides[1].length > 1;
    sides.forEach((list, side) =>
      list.forEach((p, slot) => {
        const pet = buildPet3D(p.dna, p.stage, p.form, p.outfit ?? {}, autoQuality());
        const shield = makeShield(new THREE.Color(ELEMENTS[p.element].color).getHex());
        shield.mesh.position.y = 0.85;
        this.track(shield.mesh);
        const dir = side === 0 ? -1 : 1;
        // в команде первый боец впереди, второй сзади и чуть дальше от центра
        const home = list.length > 1 ? new THREE.Vector3(dir * (slot === 0 ? 1.45 : 2.45), 0, slot === 0 ? 1.05 : -1.05) : new THREE.Vector3(dir * SIDE_X, 0, 0);
        const holder = new THREE.Group();
        holder.position.copy(home);
        holder.rotation.y = side === 0 ? 0.75 : -0.75;
        if (list.length > 1) holder.scale.setScalar(0.86);
        holder.add(pet.root);
        s.add(holder);
        // щит живёт в слое эффектов и ходит за бойцом
        shield.mesh.position.x = home.x;
        shield.mesh.position.z = home.z;
        shield.mesh.rotation.y = side === 0 ? Math.PI / 2 : -Math.PI / 2;
        this.fx.add(shield.mesh);
        const ring = makeSigil(new THREE.Color(ELEMENTS[p.element].color).getHex());
        ring.mesh.position.set(home.x, FLOOR + 0.012, home.z);
        ring.mesh.scale.setScalar(holder.scale.x);
        this.track(ring.mesh);
        this.fx.add(ring.mesh);
        this.sigils.push(ring);
        this.units.push({ pet, holder, shield, side: side as 0 | 1, element: p.element, home, ko: false, cheer: false });
      }),
    );

    // метка цели в бою 2 на 2
    this.marker = makeSigil(0xffc23f, true);
    this.track(this.marker.mesh);
    this.marker.mesh.visible = false;
    this.fx.add(this.marker.mesh);

    // огонь в жаровнях: свет дают две средние
    this.flames = makeFlames(this.place.fires);
    this.fx.add(this.flames.mesh, this.bright.points, this.soft.points);
    for (const i of [1, 2]) {
      const l = new THREE.PointLight(0xff8a3c, 14, 9);
      l.position.copy(this.place.fires[i]).add(V(0, 0.6, 0.4));
      this.fireLights.push(l);
      s.add(l);
    }
    for (let i = 0; i < 4; i++) {
      const o = { ...makeOrb(), busy: false };
      const k = { ...makeShock(), busy: false };
      for (const m of [o.mesh, k.ring, k.star]) this.track(m), this.fx.add(m);
      this.orbs.push(o);
      this.shocks.push(k);
    }

    // кадр проходит через мягкие тени в углах, свечение и плёночные цвета
    const rt = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: 4 });
    this.composer = new EffectComposer(this.renderer, rt);
    this.composer.addPass(new RenderPass(s, this.camera));
    this.ao = new GTAOPass(s, this.camera, 4, 4);
    this.ao.updateGtaoMaterial({ radius: 0.45, distanceExponent: 1.4, thickness: 1, scale: 1.25, samples: 12 });
    // мягкие тени размыты, им хватает половины точек
    const size = this.ao.setSize.bind(this.ao);
    this.ao.setSize = (w, h) => size(Math.ceil(w / 2), Math.ceil(h / 2));
    const draw = this.ao.render.bind(this.ao);
    this.ao.render = (...x) => {
      this.fx.visible = false;
      draw(...x);
      this.fx.visible = true;
    };
    this.composer.addPass(this.ao);
    this.bloom = new UnrealBloomPass(new THREE.Vector2(4, 4), 0.42, 0.55, 1.15);
    // одна сломанная точка размывалась бы свечением в чёрный квадрат, как раньше в мире
    const hp = this.bloom.materialHighPassFilter;
    hp.fragmentShader = hp.fragmentShader.replace("texture2D( tDiffuse, vUv )", "clamp(texture2D( tDiffuse, vUv ), 0.0, 24.0)");
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());

    if (import.meta.env.DEV) (window as any).__arena = this;
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(host);
    this.resize();
    s.add(this.spell);
    this.ease(this.gov.look);
    this.born = settings().calm ? -9 : 0;
    this.aim(0);
    // материалы готовятся под тот же вид кадра, в котором их потом рисуют
    if (!this.plain) this.renderer.setRenderTarget(this.composer.renderTarget1);
    const hidden: THREE.Object3D[] = [];
    this.fx.traverse((o) => !o.visible && hidden.push(o));
    hidden.forEach((o) => (o.visible = true));
    const ready = warmUp(this.renderer, s, this.camera);
    hidden.forEach((o) => (o.visible = false));
    this.renderer.setRenderTarget(null);
    void ready.then(() => {
      if (this.dead) return;
      this.t0 = performance.now();
      this.loop();
    });
  }
  private ratio() {
    return fitRatio(this.host.clientWidth, this.host.clientHeight, 2, 2) * [1, 0.9, 0.8, 0.7, 0.6][this.gov.look];
  }
  /** Устройство не успевает: упрощаем тени, мех и чёткость, чтобы бой шёл плавно. */
  private ease(l: number) {
    this.key.castShadow = settings().shadows;
    this.renderer.setPixelRatio(this.ratio());
    this.resize();
    this.units.forEach((u) => u.pet.fluff(l < 1 ? 1 : l < 3 ? 0.5 : 0.25));
    if (l > 1) resizeShadow(this.key, 1024);
    this.ao.enabled = l < 1;
    this.bloom.enabled = settings().glow;
    // на слабых устройствах рисуем сразу на экран, без обработки кадра
    this.plain = l > 2;
  }

  private track<T extends THREE.Mesh>(m: T) {
    this.disposables.push(m.geometry, m.material as THREE.Material);
    return m;
  }

  private resize() {
    const w = this.host.clientWidth || 1;
    const h = this.host.clientHeight || 1;
    this.renderer.setSize(w, h, false);
    this.composer?.setPixelRatio(this.renderer.getPixelRatio());
    this.composer?.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  /** Подсветить цель (номер бойца) или убрать метку (-1). */
  setTarget(u: number) {
    this.markerAt = u;
    const x = this.units[u];
    this.marker.mesh.visible = !!x && !x.ko;
    if (x) this.marker.mesh.position.set(x.home.x, FLOOR + 0.016, x.home.z);
  }

  private loop = () => {
    this.raf = requestAnimationFrame(this.loop);
    const now = performance.now();
    // между ударами, когда игрок отошёл, арене хватает 30 кадров
    const calm = !this.tweens.length && resting(now);
    if (!this.pace.tick(now, calm ? 30 : this.gov.cap)) return;
    const t = (this.t = (now - this.t0) / 1000);
    // твины
    this.tweens = this.tweens.filter((tw) => {
      const k = Math.min(1, (now - tw.t0) / tw.dur);
      tw.fn(k);
      if (k >= 1) tw.done?.();
      return k < 1;
    });
    this.aim(t, Math.min(3, ((now - (this.last || now)) / 1000) * 60));
    // питомцы живут своими движениями, победители прыгают
    const raw = (now - (this.last || now)) / 1000;
    if (raw > 3 || calm) this.gov.rest();
    else if (raw) this.gov.frame(raw, this.pace.hz);
    const dt = Math.min(0.05, raw);
    this.last = now;
    this.units.forEach((u, i) => {
      if (u.ko) return;
      u.pet.root.position.y = FLOOR + (u.cheer ? Math.abs(Math.sin(t * 6 + i)) * 0.5 : 0);
      u.pet.update({ t: t + i * 1.7, dt, busy: true });
    });
    this.live(t, dt);
    if (this.plain) this.renderer.render(this.scene, this.camera);
    else this.composer.render(dt);
  };

  /** Огонь, пыль, трибуны и руны живут всё время. */
  private live(t: number, dt: number) {
    this.place.update(t);
    this.flames.update(t);
    this.fireLights.forEach((l, i) => (l.intensity = 13 + Math.sin(t * 11 + i * 4) * 2 + Math.sin(t * 23 + i) * 1.6));
    const h = this.renderer.domElement.height;
    this.bright.update(t, h, this.camera.fov);
    this.soft.update(t, h, this.camera.fov);
    for (const u of this.sigils) u.u.uT.value = t;
    for (const o of this.orbs) o.u.uT.value = t;
    this.units.forEach((u, i) => {
      u.shield.u.uT.value = t;
      u.shield.u.uHit.value += dt;
      this.sigils[i].u.uA.value = u.ko ? 0 : 0.8 + Math.sin(t * 2 + i) * 0.2;
    });
    this.marker.u.uT.value = t;
    this.excite = Math.max(this.units.some((u) => u.cheer) ? 1 : 0.1, this.excite - dt * 0.45);
    this.place.cheer(this.excite);
    this.runeK = Math.max(0, this.runeK - dt * 1.3);
    this.place.runes(this.runeC, 0.8 + Math.sin(t * 1.4) * 0.25 + this.runeK * 2.6);
    // искры и дым жаровен, пылинки в лучах солнца
    if (t < this.emitAt) return;
    this.emitAt = t + 0.06;
    const f = this.place.fires[Math.floor(Math.random() * 4)];
    this.bright.add({ at: f.clone().add(V(rnd(-0.2, 0.2), rnd(0.1, 0.5), rnd(-0.2, 0.2))), vel: V(rnd(-0.2, 0.4), rnd(0.7, 1.6), rnd(-0.2, 0.2)), life: rnd(1, 2.6), size: rnd(0.03, 0.06), color: FX[0].glow, kind: Kind.Glow, drag: 0.5 });
    if (Math.random() < 0.3) this.soft.add({ at: f.clone().add(V(0, 1, 0)), vel: V(rnd(0, 0.3), rnd(0.5, 0.9), 0), life: 3.4, size: 0.5, color: new THREE.Color(0.2, 0.17, 0.16), kind: Kind.Smoke, drag: 0.3, grow: 2.2 });
    if (Math.random() < 0.6) this.bright.add({ at: V(rnd(-5, 5), rnd(0.4, 3.6), rnd(-5, 4)), vel: V(rnd(0.05, 0.3), rnd(-0.05, 0.12), rnd(-0.1, 0.1)), life: rnd(3, 6), size: rnd(0.015, 0.035), color: new THREE.Color(0.8, 0.55, 0.3), kind: Kind.Glow, drag: 0.15 });
  }

  /** Камера: низкий ракурс и медленный облёт. В начале боя слетает с трибун, на ударе наезжает. */
  private aim(t: number, beat = 1) {
    const aspect = this.camera.aspect;
    const fit = Math.max(1, (this.team ? 1.5 : 1.3) / aspect);
    const k = ease(Math.min(1, Math.max(0, (t - this.born) / 2.8)));
    const far = 1 - k;
    const calm = settings().calm;
    this.push = Math.max(0, this.push - 0.022 * beat);
    const p = calm ? 0 : this.push * this.push * (3 - 2 * this.push);
    const dist = (this.team ? 8.3 : 6.9) * fit * (1 - p * 0.13) + far * 3;
    const ang = (calm ? 0 : Math.sin(t * 0.17) * 0.24) + far * 0.75;
    const amp = this.shake > 0 ? this.shake : 0;
    this.shake = Math.max(0, this.shake - 0.016 * beat);
    // дрожь из двух волн: мягче, чем случайные скачки
    const sx = Math.sin(t * 61) * amp * 0.3 + Math.sin(t * 97) * amp * 0.16;
    const sy = Math.sin(t * 73 + 1) * amp * 0.26;
    this.camera.position.set(Math.sin(ang) * dist + sx, 1.75 + (dist - 7) * 0.16 + far * 4.2 - p * 0.25 + sy, Math.cos(ang) * dist);
    const mid = V(0, (this.team ? 1.35 : 1.5) + (fit - 1) * 0.5, 0);
    this.look.lerp(mid.lerp(this.focus, p * 0.4), Math.min(1, 0.14 * beat));
    this.camera.lookAt(this.look);
    const fov = 38 - p * 4;
    if (Math.abs(this.camera.fov - fov) > 0.01) {
      this.camera.fov = fov;
      this.camera.updateProjectionMatrix();
    }
  }

  private tween(dur: number, fn: (k: number) => void) {
    return new Promise<void>((done) => this.tweens.push({ t0: performance.now(), dur, fn, done }));
  }
  private wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

  /** Экранные координаты точки над питомцем (для цифр урона). */
  private screenOf(u: number, dy = 2) {
    const h0 = this.units[u].home;
    const v = new THREE.Vector3(h0.x, dy * this.units[u].holder.scale.y, h0.z).project(this.camera);
    const w = this.host.clientWidth;
    const h = this.host.clientHeight;
    return [((v.x + 1) / 2) * w, ((1 - v.y) / 2) * h] as const;
  }
  private say(u: number, text: string, cls: string, dy = 2.2) {
    const [x, y] = this.screenOf(u, dy);
    this.onFloat(text, cls, x, y);
  }

  private flash(u: number) {
    const mats = this.units[u].pet.mats;
    const old = mats.map((m) => [m.emissive.clone(), m.emissiveIntensity] as const);
    return this.tween(380, (k) => {
      mats.forEach((m, j) => {
        m.emissive.copy(old[j][0]).lerp(new THREE.Color(0.42, 0.2, 0.12), 1 - k);
        m.emissiveIntensity = old[j][1] + (1 - k) ** 2 * 0.3;
      });
    });
  }

  /** Отбросить бойца от того, кто ударил. */
  private knock(u: number, from: number, power: number) {
    // направление «от удара» в системе координат питомца (он повёрнут к центру)
    const d = this.units[u].home.clone().sub(this.units[from].home).setY(0).normalize().applyAxisAngle(new THREE.Vector3(0, 1, 0), -this.units[u].holder.rotation.y);
    const p = this.units[u].pet.root;
    const side = this.units[u].side === 0 ? -1 : 1;
    return this.tween(460, (k) => {
      const s = Math.sin(Math.min(1, k * 1.4) ** 0.6 * Math.PI) * (k < 0.72 ? 1 : 0);
      p.position.x = d.x * s * 0.35 * power;
      p.position.z = d.z * s * 0.35 * power;
      p.rotation.z = -side * s * 0.25 * power;
    });
  }

  /** Прыжок к цели: присел, прыгнул, ударил, вернулся. clash — соперник прыгает навстречу. */
  private dash(u: number, target: number, clash: boolean) {
    const h = this.units[u].holder;
    const from = this.units[u].home;
    const d = this.units[target].home.clone().sub(from).setY(0);
    const len = clash ? d.length() * 0.5 - 0.62 : d.length() - 1.35;
    d.normalize();
    this.dust(from, 6, d.clone().multiplyScalar(-1));
    const body = this.units[u].pet.root;
    let landed = false;
    return this.tween(900, (k) => {
      const crouch = k < 0.2 ? Math.sin((k / 0.2) * Math.PI) : 0;
      const go = k < 0.16 ? 0 : k < 0.44 ? ((k - 0.16) / 0.28) ** 1.6 : k < 0.54 ? 1 : 1 - ease((k - 0.54) / 0.46);
      const fly = k > 0.16 && k < 0.44 ? Math.sin(((k - 0.16) / 0.28) * Math.PI) : 0;
      const back = k > 0.54 ? Math.sin(((k - 0.54) / 0.46) * Math.PI) : 0;
      h.position.set(from.x + d.x * (len * go - crouch * 0.18), fly * 0.42 + back * 0.22, from.z + d.z * (len * go - crouch * 0.18));
      body.rotation.x = -crouch * 0.18 + fly * 0.3 + (k > 0.4 && k < 0.56 ? 0.34 : 0);
      body.scale.y = this.scaleOf(u) * (1 - crouch * 0.16);
      if (k > 0.97 && !landed) (landed = true), this.dust(from, 4);
      if (k >= 1) h.position.copy(from), (body.rotation.x = 0);
    });
  }
  private scales = new Map<number, number>();
  private scaleOf(u: number) {
    if (!this.scales.has(u)) this.scales.set(u, this.units[u].pet.root.scale.y);
    return this.scales.get(u)!;
  }

  private shieldUp(u: number) {
    const s = this.units[u].shield;
    const size = this.units[u].holder.scale.x;
    s.mesh.visible = true;
    s.u.uHit.value = 0;
    return this.tween(1050, (k) => {
      const q = k < 0.2 ? ease(k / 0.2) : 1;
      s.mesh.scale.setScalar(size * (0.5 + q * 0.5));
      s.u.uA.value = q * (k < 0.75 ? 1 : 1 - (k - 0.75) / 0.25);
      if (k >= 1) s.mesh.visible = false;
    });
  }

  /** Стихия: сила собирается перед питомцем, потом летит в цель. broken — сбита на полпути. */
  private projectile(u: number, target: number, broken: boolean) {
    const orb = this.orbs.find((o) => !o.busy);
    if (!orb) return Promise.resolve();
    orb.busy = true;
    const el = this.units[u].element;
    const x = FX[el];
    orb.u.uK.value = el;
    const from = this.units[u].home;
    const to = this.units[target].home;
    const dir = to.clone().sub(from).normalize();
    const a = from.clone().addScaledVector(dir, 0.75).setY(1.15);
    const b = to.clone().addScaledVector(dir, -0.45).setY(0.95);
    const m = orb.mesh;
    m.visible = true;
    this.spell.color.copy(x.glow).multiplyScalar(0.5);
    this.runeC.copy(x.glow).multiplyScalar(0.5);
    this.runeK = 1;
    let next = 0;
    return this.tween(broken ? 640 : 760, (k) => {
      const charge = Math.min(1, k / 0.42);
      const fly = Math.max(0, (k - 0.42) / 0.58) * (broken ? 0.5 : 1);
      m.position.lerpVectors(a, b, fly ** 1.25);
      m.position.y += Math.sin(fly * Math.PI) * 0.55;
      m.scale.setScalar(ease(charge) * (1 + Math.sin(k * 40) * 0.04));
      m.rotation.set(k * 5, k * 7, 0);
      orb.u.uA.value = 1;
      this.spell.position.copy(m.position);
      this.spell.intensity = 13 * charge;
      if (k >= next) {
        next = k + 0.022;
        if (charge < 1) {
          // искры слетаются к шару
          const off = V().randomDirection().multiplyScalar(rnd(0.6, 1));
          this.bright.add({ at: m.position.clone().add(off), vel: off.multiplyScalar(-3), life: 0.34, size: 0.09, color: x.glow, kind: Kind.Glow, drag: 0.6 });
        } else {
          for (let i = 0; i < 2; i++) this.bright.add({ at: m.position.clone().add(V().randomDirection().multiplyScalar(0.16)), vel: V().randomDirection().multiplyScalar(0.5), life: rnd(0.3, 0.7), size: rnd(0.12, 0.3), color: x.glow, kind: Kind.Glow, drag: 2 });
          this.soft.add({ at: m.position.clone(), vel: V().randomDirection().multiplyScalar(0.7), life: rnd(0.6, 1), size: x.size * rnd(0.6, 1), color: x.bit, kind: x.kind, g: el === 0 ? -0.6 : 4, drag: 1.5, grow: el === 0 ? 1 : 0 });
        }
      }
      if (k >= 1) {
        this.spell.intensity = 0;
        m.visible = orb.busy = false;
        this.blast(m.position, el, broken ? 0.5 : 1);
      }
    });
  }

  /** Стихия взорвалась: вспышка, волна и разлёт. */
  private blast(at: THREE.Vector3, el: Element, k: number) {
    const x = FX[el];
    this.shock(at, x.glow, k);
    for (let i = 0; i < 34 * k; i++) this.bright.add({ at, vel: V().randomDirection().multiplyScalar(rnd(1.5, 5)).add(V(0, 1, 0)), life: rnd(0.4, 1.1), size: rnd(0.05, 0.16), color: x.glow, kind: Kind.Glow, g: 5, drag: 1.6 });
    for (let i = 0; i < 26 * k; i++) this.soft.add({ at, vel: V().randomDirection().multiplyScalar(rnd(1, 3.6)).add(V(0, 1.4, 0)), life: rnd(0.8, 1.7), size: x.size * rnd(0.6, 1.3), color: x.bit, kind: x.kind, g: [-0.5, 8, 2.4][el], drag: 1.4, grow: el === 0 ? 1.4 : 0 });
  }

  private dust(at: THREE.Vector3, n: number, dir?: THREE.Vector3) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * TAU;
      const v = V(Math.cos(a), rnd(0.15, 0.5), Math.sin(a)).multiplyScalar(rnd(0.5, 1.4));
      if (dir) v.addScaledVector(dir, 1.1);
      this.soft.add({ at: V(at.x + Math.cos(a) * 0.25, FLOOR + 0.1, at.z + Math.sin(a) * 0.25), vel: v, life: rnd(0.7, 1.4), size: rnd(0.3, 0.6), color: DUST, kind: Kind.Smoke, g: -0.1, drag: 2, grow: 1.6 });
    }
  }

  private shock(at: THREE.Vector3, color: THREE.Color, k: number) {
    const s = this.shocks.find((q) => !q.busy);
    if (!s) return;
    s.busy = true;
    s.u.uC.value.copy(color);
    s.ring.position.set(at.x, FLOOR + 0.03, at.z);
    s.star.position.copy(at);
    s.ring.scale.setScalar(1.3 + k * 1.3);
    s.ring.visible = s.star.visible = true;
    void this.tween(650, (q) => {
      s.u.uK.value = q;
      if (q >= 1) s.busy = s.ring.visible = s.star.visible = false;
    });
  }

  /** Удар лапой: искры, вспышка и пыль из-под ног. */
  private smack(u: number, from: number, big: boolean) {
    const h = this.units[u].home;
    const d = h.clone().sub(this.units[from].home).setY(0).normalize();
    const at = h.clone().addScaledVector(d, -0.55).setY(0.95);
    this.shock(at, new THREE.Color(1.6, 1.15, 0.7), big ? 1 : 0.5);
    for (let i = 0; i < (big ? 30 : 16); i++) this.bright.add({ at, vel: V().randomDirection().multiplyScalar(rnd(1, 3.4)).addScaledVector(d, 1.8), life: rnd(0.25, 0.7), size: rnd(0.04, 0.09), color: new THREE.Color(2.2, 1.3, 0.5), kind: Kind.Glow, g: 6, drag: 1.2 });
    this.dust(h, big ? 12 : 7, d);
  }

  private confetti(at: THREE.Vector3) {
    for (let i = 0; i < 60; i++) {
      const c = new THREE.Color().setHSL(Math.random(), 0.8, 0.5);
      this.soft.add({ at, vel: V(rnd(-2.4, 2.4), rnd(2, 5.5), rnd(-2, 2)), life: rnd(1.8, 3.4), size: rnd(0.1, 0.18), color: c, kind: Kind.Leaf, g: 2.6, drag: 1 });
      if (i % 2) this.bright.add({ at, vel: V(rnd(-2, 2), rnd(2, 5), rnd(-2, 2)), life: rnd(0.8, 2), size: rnd(0.04, 0.1), color: new THREE.Color(2.2, 1.5, 0.4), kind: Kind.Glow, g: 2, drag: 0.9 });
    }
  }

  /** Общая анимация раунда: приёмы, попадания, цифры урона. */
  private async playActs(acts: Act[], hits: GHit[]) {
    const run: Promise<void>[] = [];
    for (const a of acts) {
      if (a.noEnergy) this.say(a.u, "мало энергии", "fx-note", 2.6);
      if (a.move === 0) run.push(this.dash(a.u, a.target, acts.some((b) => b.u === a.target && b.move === 0 && b.target === a.u)));
      else if (a.move === 1) run.push(this.shieldUp(a.u));
      else run.push(this.projectile(a.u, a.target, a.fizzled));
    }
    this.push = 1;
    this.focus.copy(hits.length ? this.units[hits[0].to].home : V()).setY(1);
    await this.wait(acts.some((a) => a.move === 2 && !a.fizzled) ? 750 : 390);
    if (this.dead) return;
    if (hits.length) this.onImpact?.();
    const hitUnits = [...new Set(hits.map((h) => h.to))];
    for (const u of hitUnits) {
      const mine = hits.filter((h) => h.to === u);
      const big = mine.some((h) => h.kind === "special" || h.crit);
      this.flash(u);
      this.knock(u, mine[0].from, big ? 1.4 : 0.8);
      this.units[u].shield.u.uHit.value = 0;
      if (mine.some((h) => h.kind !== "special")) this.smack(u, mine[0].from, big);
      else this.dust(this.units[u].home, 8);
      this.push = 1;
      this.excite = Math.max(this.excite, big ? 1 : 0.6);
      if (settings().shake) this.shake = Math.max(this.shake, big ? 0.38 : 0.18);
      mine.forEach((h, j) =>
        setTimeout(() => this.say(u, `${h.crit ? "КРИТ " : ""}−${h.dmg}`, h.kind === "special" ? "fx-special" : h.kind === "counter" ? "fx-counter" : h.crit ? "fx-crit" : "fx-dmg"), j * 180),
      );
    }
    for (const a of acts) if (a.move === 2 && a.fizzled) this.say(a.u, "стихия сбита!", "fx-note", 2.6);
    await Promise.all(run);
    await this.wait(200);
  }

  /** Раунд дуэли один на один. */
  async play(r: RoundResult, _elements: [Element, Element], energyBefore: [number, number]) {
    const acts: Act[] = ([0, 1] as const).map((i) => ({
      u: i,
      move: r.moves[i],
      target: 1 - i,
      fizzled: r.fizzled[i],
      noEnergy: r.fizzled[i] && r.moves[i] === 0 && energyBefore[i] < 2,
    }));
    const hits: GHit[] = ([0, 1] as const).flatMap((i) => r.hits[i].map((h) => ({ ...h, to: i, from: 1 - i })));
    await this.playActs(acts, hits);
  }

  /** Раунд 2 на 2. energyBefore — энергия до раунда, по бойцам (A0, A1, B0, B1). */
  async playTeam(r: TeamRound, energyBefore: number[]) {
    const idx = (side: number, slot: number) => side * 2 + slot;
    const acts: Act[] = [];
    for (const s of [0, 1])
      for (const k of [0, 1]) {
        if (r.out[s][k]) continue;
        const u = idx(s, k);
        acts.push({ u, move: r.moves[s][k], target: idx(1 - s, r.targets[s][k]), fizzled: r.fizzled[s][k], noEnergy: r.fizzled[s][k] && r.moves[s][k] === 0 && energyBefore[u] < 2 });
      }
    const hits: GHit[] = r.hits.map((h) => ({ ...h, to: idx(h.to.side, h.to.slot), from: idx(h.from.side, h.from.slot) }));
    await this.playActs(acts, hits);
    // упавшие в этом раунде
    r.hp.forEach((hs, s) => hs.forEach((hp, k) => hp <= 0 && !this.units[idx(s, k)].ko && this.down(idx(s, k))));
    if (this.markerAt >= 0 && this.units[this.markerAt]?.ko) this.marker.mesh.visible = false;
  }

  private down(u: number) {
    const x = this.units[u];
    x.ko = true;
    const dir = x.side === 0 ? -1 : 1;
    this.tween(700, (k) => {
      x.pet.root.rotation.z = -dir * ease(k) * 1.45;
      x.pet.root.position.y = FLOOR + ease(k) * 0.18;
    });
    setTimeout(() => !this.dead && this.dust(x.home, 12), 420);
    this.say(u, "K.O.", "fx-ko", 2.4);
  }

  /** Финал: проигравшие падают, победители прыгают от радости. hp — по бойцам в порядке A…, B…. */
  finish(w: 0 | 1 | 2, hp: number[]) {
    this.marker.mesh.visible = false;
    this.units.forEach((x, u) => {
      if (hp[u] <= 0 && !x.ko) this.down(u);
    });
    if (w !== 2)
      this.units.forEach((x) => {
        if (x.side !== w || x.ko) return;
        x.cheer = true;
        x.pet.emote("dance");
        this.confetti(V(x.home.x, 1.9, x.home.z));
      });
  }

  dispose() {
    this.dead = true;
    this.unset();
    cancelAnimationFrame(this.raf);
    this.ro.disconnect();
    this.units.forEach((u) => u.pet.dispose());
    this.disposables.forEach((d) => d.dispose());
    for (const x of [this.place, this.flames, this.bright, this.soft, this.composer, this.ao, this.bloom]) x.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
  }
}

export function webglOk(): boolean {
  try {
    const c = document.createElement("canvas");
    return !!(c.getContext("webgl2") || c.getContext("webgl"));
  } catch {
    return false;
  }
}
