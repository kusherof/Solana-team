// 3D-арена на Three.js: каменный круг на парящем острове, питомцы из генов
// и анимации приёмов. Бой один на один или 2 на 2. Логика боя живёт в battle.ts и team.ts, здесь только картинка.
import * as THREE from "three";
import { autoQuality, buildPet3D, Pet3D } from "./pet3d";
import { Islet, makeIslet } from "./diorama";
import { daylight, makeShared, makeSky } from "./nature";
import { Governor, Pace, fitRatio, resting } from "./perf";
import { onSettings, settings } from "./settings";
import { envFor, resizeShadow, studioLights, warmUp } from "./studio";
import { Outfit } from "./extras";
import { ELEMENTS, Element, Hit, Move, RoundResult } from "./battle";
import type { TeamRound } from "./team";

export type ArenaPet = { dna: number[]; stage: number; form: number; outfit?: Outfit; element: Element };
export type FloatFn = (text: string, cls: string, x: number, y: number) => void;

type Tween = { t0: number; dur: number; fn: (k: number) => void; done?: () => void };
type Unit = { pet: Pet3D; holder: THREE.Group; shield: THREE.Mesh; side: 0 | 1; element: Element; home: THREE.Vector3; ko: boolean; cheer: boolean };
type Act = { u: number; move: Move; target: number; fizzled: boolean; noEnergy: boolean };
type GHit = Hit & { to: number; from: number };
const ease = (k: number) => 1 - (1 - k) ** 3;
const SIDE_X = 1.9;

export class Arena3D {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(38, 1, 0.1, 200);
  private units: Unit[] = [];
  private tweens: Tween[] = [];
  private raf = 0;
  private t0 = performance.now();
  private shake = 0;
  private sparks: THREE.Points;
  private marker: THREE.Mesh;
  private markerAt = -1;
  private disposables: { dispose: () => void }[] = [];
  private ro: ResizeObserver;
  private team: boolean;
  private islets: Islet[] = [];
  private shared = makeShared();
  private last = 0;
  private dead = false;
  private gov = new Governor((l) => this.ease(l));
  private pace = new Pace();
  private unset = onSettings(() => this.dead || this.ease(this.gov.look));
  private key!: THREE.DirectionalLight;
  /** Один свет на все стихийные шары. Он есть в сцене всегда: новый источник заставил бы пересобрать все материалы прямо в бою. */
  private spell = new THREE.PointLight(0xffffff, 0, 5);
  private ballGeo = new THREE.IcosahedronGeometry(0.28, 1);
  private trailGeo = new THREE.SphereGeometry(0.12, 8, 6);
  private bitGeo = new THREE.OctahedronGeometry(0.07);

  /** a и b — один питомец или команда из двух. Бойцы нумеруются: сначала сторона A, потом B. */
  constructor(private host: HTMLElement, a: ArenaPet | ArenaPet[], b: ArenaPet | ArenaPet[], private onFloat: FloatFn) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(this.ratio());
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.NeutralToneMapping;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    host.appendChild(this.renderer.domElement);

    const s = this.scene;
    this.buildWorld();

    const sides = [Array.isArray(a) ? a : [a], Array.isArray(b) ? b : [b]];
    this.team = sides[0].length > 1 || sides[1].length > 1;
    sides.forEach((list, side) =>
      list.forEach((p, slot) => {
        const pet = buildPet3D(p.dna, p.stage, p.form, p.outfit ?? {}, autoQuality());
        const shield = new THREE.Mesh(
          new THREE.SphereGeometry(1.25, 32, 20),
          new THREE.MeshStandardMaterial({ color: ELEMENTS[p.element].color, emissive: ELEMENTS[p.element].color, emissiveIntensity: 0.8, transparent: true, opacity: 0, depthWrite: false }),
        );
        shield.position.y = 0.8;
        shield.visible = false;
        this.track(shield);
        const dir = side === 0 ? -1 : 1;
        // в команде первый боец впереди, второй сзади и чуть дальше от центра
        const home = list.length > 1 ? new THREE.Vector3(dir * (slot === 0 ? 1.45 : 2.45), 0, slot === 0 ? 1.05 : -1.05) : new THREE.Vector3(dir * SIDE_X, 0, 0);
        const holder = new THREE.Group();
        holder.position.copy(home);
        holder.rotation.y = side === 0 ? 0.75 : -0.75;
        if (list.length > 1) holder.scale.setScalar(0.86);
        holder.add(pet.root, shield);
        s.add(holder);
        // кольцо стихии под ногами
        const ring = new THREE.Mesh(
          new THREE.RingGeometry(0.95, 1.08, 48),
          new THREE.MeshBasicMaterial({ color: ELEMENTS[p.element].color, transparent: true, opacity: 0.85, side: THREE.DoubleSide }),
        );
        ring.rotation.x = -Math.PI / 2;
        ring.position.set(home.x, 0.215, home.z);
        ring.scale.setScalar(holder.scale.x);
        ring.name = "ering";
        this.track(ring);
        s.add(ring);
        this.units.push({ pet, holder, shield, side: side as 0 | 1, element: p.element, home, ko: false, cheer: false });
      }),
    );

    // метка цели в бою 2 на 2
    this.marker = this.track(new THREE.Mesh(new THREE.RingGeometry(1.12, 1.24, 6), new THREE.MeshBasicMaterial({ color: 0xffd23f, transparent: true, opacity: 0.9, side: THREE.DoubleSide })));
    this.marker.rotation.x = -Math.PI / 2;
    this.marker.visible = false;
    s.add(this.marker);

    // искры, которые медленно поднимаются над ареной
    const n = 120;
    const pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const r = Math.random() * 4.2;
      const a2 = Math.random() * Math.PI * 2;
      pos.set([Math.cos(a2) * r, Math.random() * 5, Math.sin(a2) * r], i * 3);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    this.sparks = new THREE.Points(g, new THREE.PointsMaterial({ color: 0xb9a8ff, size: 0.05, transparent: true, opacity: 0.8 }));
    this.track(this.sparks);
    s.add(this.sparks);

    if (import.meta.env.DEV) (window as any).__arena = this;
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(host);
    this.resize();
    s.add(this.spell);
    // образцы боевых эффектов: материалы готовятся до боя, а не в момент удара
    for (const m of [this.ballMat(0xffffff), this.trailMat(0xffffff), this.bitMat(0xffffff)]) {
      const o = new THREE.Mesh(this.bitGeo, m);
      o.visible = false;
      this.track(o);
      s.add(o);
    }
    this.ease(this.gov.look);
    this.aim(0);
    void warmUp(this.renderer, s, this.camera).then(() => {
      if (!this.dead) this.loop();
    });
  }
  private ballMat = (color: number) => new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 2.5 });
  private trailMat = (color: number) => new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.7 });
  private bitMat = (color: number) => new THREE.MeshBasicMaterial({ color, transparent: true });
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
  }

  private track<T extends THREE.Mesh | THREE.Points>(m: T) {
    this.disposables.push(m.geometry, m.material as THREE.Material);
    return m;
  }

  private buildWorld() {
    const s = this.scene;
    s.environment = envFor(this.renderer);
    s.environmentIntensity = 0.45;
    const key = (this.key = studioLights(s, 2048, 0.3));
    key.intensity = 3.1;
    key.position.set(4.6, 6.6, 4);
    key.shadow.radius = 4;
    Object.assign(key.shadow.camera, { left: -5, right: 5, top: 5, bottom: -5, far: 22 });
    key.shadow.camera.updateProjectionMatrix();

    // вечернее небо острова со звёздами
    const day = daylight(0.8);
    this.shared.uNight.value = 0.75;
    const sky = makeSky(this.shared);
    sky.u.top.value.copy(day.top);
    sky.u.mid.value.copy(day.mid);
    sky.u.hor.value.copy(day.hor);
    this.shared.uSunC.value.copy(day.sun);
    this.shared.uFog.value.copy(day.fog);
    this.shared.uSun.value.set(-0.7, 0.28, -0.75).normalize();
    this.track(sky.mesh);
    s.add(sky.mesh);

    // большой остров с каменным кругом и маленькие вдали
    const main = makeIslet({ r: 5.3, blades: 5200, seed: 12, court: 4.05 });
    main.root.position.y = 0.13;
    this.islets.push(main);
    s.add(main.root);
    [
      [-9, -1.6, -11, 1.5],
      [8.5, 0.6, -14, 1.8],
      [-3.5, 2.6, -19, 1.3],
      [14, -2.4, -9, 1.2],
      [-15, 1.4, -17, 1.7],
    ].forEach(([x, y, z, r], i) => {
      const it = makeIslet({ r, blades: 420, seed: 21 + i });
      it.root.position.set(x, y, z);
      it.root.userData.y = y;
      this.islets.push(it);
      s.add(it.root);
    });
    const glow = (r: number, w: number, color: number) => {
      const m = this.track(new THREE.Mesh(new THREE.RingGeometry(r, r + w, 96), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.75, side: THREE.DoubleSide })));
      m.rotation.x = -Math.PI / 2;
      m.position.y = 0.214;
      s.add(m);
    };
    glow(3.92, 0.06, 0x5ef2ff);

    // светильники по задней дуге, чтобы не заслонять бойцов
    for (let i = 0; i < 6; i++) {
      const a = Math.PI * (1.08 + (i / 5) * 0.84);
      const x = Math.cos(a) * 4.55;
      const z = Math.sin(a) * 4.55;
      const post = this.track(new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.08, 1.5, 12), new THREE.MeshStandardMaterial({ color: 0x4a3230, roughness: 0.8 })));
      post.position.set(x, 0.85, z);
      post.castShadow = true;
      const color = i % 2 ? 0xffc46a : 0xff9ad5;
      const orb = this.track(new THREE.Mesh(new THREE.SphereGeometry(0.2, 20, 14), new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 1.6 })));
      orb.position.set(x, 1.7, z);
      orb.name = "orb";
      orb.userData.phase = i;
      s.add(post, orb);
    }
  }

  private resize() {
    const w = this.host.clientWidth || 1;
    const h = this.host.clientHeight || 1;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  /** Подсветить цель (номер бойца) или убрать метку (-1). */
  setTarget(u: number) {
    this.markerAt = u;
    const x = this.units[u];
    this.marker.visible = !!x && !x.ko;
    if (x) this.marker.position.set(x.home.x, 0.22, x.home.z);
  }

  private loop = () => {
    this.raf = requestAnimationFrame(this.loop);
    const now = performance.now();
    // между ударами, когда игрок отошёл, арене хватает 30 кадров
    const calm = !this.tweens.length && resting(now);
    if (!this.pace.tick(now, calm ? 30 : this.gov.cap)) return;
    const t = (now - this.t0) / 1000;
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
    const beat = dt * 60; // скорость мелочей не зависит от частоты кадров
    this.last = now;
    this.units.forEach((u, i) => {
      if (u.ko) return;
      u.pet.root.position.y = 0.2 + (u.cheer ? Math.abs(Math.sin(t * 6 + i)) * 0.5 : 0);
      u.pet.update({ t: t + i * 1.7, dt, busy: true });
    });
    this.shared.uTime.value = t;
    this.islets.forEach((q, i) => {
      q.update(t);
      if (i) q.root.position.y = q.root.userData.y + Math.sin(t * 0.5 + i * 2) * 0.18;
    });
    if (this.marker.visible) {
      this.marker.rotation.z = t * 1.5;
      (this.marker.material as THREE.MeshBasicMaterial).opacity = 0.55 + Math.sin(t * 6) * 0.35;
    }
    this.scene.traverse((o) => {
      if (o.name === "orb") o.position.y += Math.sin(t * 2 + o.userData.phase) * 0.004 * beat;
    });
    const sp = this.sparks.geometry.getAttribute("position") as THREE.BufferAttribute;
    for (let i = 0; i < sp.count; i++) {
      let y = sp.getY(i) + 0.006 * beat;
      if (y > 5) y = 0.2;
      sp.setY(i, y);
    }
    sp.needsUpdate = true;
    this.renderer.render(this.scene, this.camera);
  };

  /** Камера: медленный облёт, на узком экране отходит дальше. */
  private aim(t: number, beat = 1) {
    const aspect = this.camera.aspect;
    const dist = (this.team ? 9 : 8.2) * Math.max(1, (this.team ? 1.35 : 1.2) / aspect);
    const ang = Math.sin(t * 0.18) * 0.32;
    const sh = this.shake > 0 ? (Math.random() - 0.5) * this.shake : 0;
    this.shake = Math.max(0, this.shake - 0.02 * beat);
    this.camera.position.set(Math.sin(ang) * dist + sh, 3.1 + dist * 0.14 + sh * 0.5, Math.cos(ang) * dist);
    this.camera.lookAt(0, this.team ? 0.7 : 0.95, 0);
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
        m.emissive.copy(old[j][0]).lerp(new THREE.Color(0xffffff), 1 - k);
        m.emissiveIntensity = old[j][1] + (1 - k) * 1.2;
      });
    });
  }

  /** Отбросить бойца от того, кто ударил. */
  private knock(u: number, from: number, power: number) {
    // направление «от удара» в системе координат питомца (он повёрнут к центру)
    const d = this.units[u].home.clone().sub(this.units[from].home).setY(0).normalize().applyAxisAngle(new THREE.Vector3(0, 1, 0), -this.units[u].holder.rotation.y);
    const p = this.units[u].pet.root;
    const side = this.units[u].side === 0 ? -1 : 1;
    return this.tween(420, (k) => {
      const s = Math.sin(k * Math.PI);
      p.position.x = d.x * s * 0.35 * power;
      p.position.z = d.z * s * 0.35 * power;
      p.rotation.z = -side * s * 0.25 * power;
    });
  }

  private dash(u: number, target: number) {
    const h = this.units[u].holder;
    const from = this.units[u].home;
    const d = this.units[target].home.clone().sub(from).setY(0);
    const len = Math.min(1.6, d.length() * 0.45);
    d.normalize().multiplyScalar(len);
    return this.tween(520, (k) => {
      const s = k < 0.45 ? ease(k / 0.45) : 1 - ease((k - 0.45) / 0.55);
      h.position.set(from.x + d.x * s, 0, from.z + d.z * s);
      this.units[u].pet.root.rotation.x = s * 0.25;
    });
  }

  private shieldUp(u: number) {
    const m = this.units[u].shield;
    const mat = m.material as THREE.MeshStandardMaterial;
    m.visible = true;
    return this.tween(900, (k) => {
      const s = k < 0.2 ? ease(k / 0.2) : 1;
      m.scale.setScalar(0.6 + s * 0.4);
      mat.opacity = (k < 0.75 ? 0.32 : 0.32 * (1 - (k - 0.75) / 0.25)) * s;
      if (k >= 1) m.visible = false;
    });
  }

  private projectile(u: number, target: number, broken: boolean) {
    const color = ELEMENTS[this.units[u].element].color;
    const ball = new THREE.Mesh(this.ballGeo, this.ballMat(color));
    const light = this.spell;
    light.color.setHex(color);
    light.intensity = 25;
    const from = this.units[u].home;
    const to = this.units[target].home;
    ball.position.set(from.x, 1, from.z);
    this.scene.add(ball);
    const trail: THREE.Mesh[] = [];
    let last = 0;
    return this.tween(broken ? 380 : 560, (k) => {
      const kk = broken ? k * 0.5 : k;
      ball.position.set(from.x + (to.x - from.x) * kk, 1 + Math.sin(kk * Math.PI) * 0.9, from.z + (to.z - from.z) * kk);
      ball.rotation.set(k * 8, k * 6, 0);
      light.position.copy(ball.position);
      if (k - last > 0.08) {
        last = k;
        const t = new THREE.Mesh(this.trailGeo, this.trailMat(color));
        t.position.copy(ball.position);
        this.scene.add(t);
        trail.push(t);
      }
      trail.forEach((t) => {
        const mm = t.material as THREE.MeshBasicMaterial;
        mm.opacity *= 0.9;
        t.scale.multiplyScalar(0.94);
      });
      if (k >= 1) {
        light.intensity = 0;
        // разлёт осколков
        this.burst(ball.position.clone(), color, broken ? 10 : 18);
        for (const t of [ball, ...trail]) {
          this.scene.remove(t);
          (t.material as THREE.Material).dispose();
        }
      }
    });
  }

  private burst(at: THREE.Vector3, color: number, n: number) {
    const parts: { m: THREE.Mesh; v: THREE.Vector3 }[] = [];
    const geo = this.bitGeo;
    const mat = this.bitMat(color);
    for (let j = 0; j < n; j++) {
      const m = new THREE.Mesh(geo, mat);
      m.position.copy(at);
      this.scene.add(m);
      parts.push({ m, v: new THREE.Vector3().randomDirection().multiplyScalar(0.06 + Math.random() * 0.06) });
    }
    this.tween(600, (k) => {
      for (const p of parts) {
        p.m.position.add(p.v);
        p.v.y -= 0.004;
      }
      mat.opacity = 1 - k;
      if (k >= 1) {
        parts.forEach((p) => this.scene.remove(p.m));
        mat.dispose();
      }
    });
  }

  /** Общая анимация раунда: приёмы, попадания, цифры урона. */
  private async playActs(acts: Act[], hits: GHit[]) {
    const run: Promise<void>[] = [];
    for (const a of acts) {
      if (a.noEnergy) this.say(a.u, "мало энергии", "fx-note", 2.6);
      if (a.move === 0) run.push(this.dash(a.u, a.target));
      else if (a.move === 1) run.push(this.shieldUp(a.u));
      else run.push(this.projectile(a.u, a.target, a.fizzled));
    }
    await this.wait(acts.some((a) => a.move === 2) ? 470 : 260);
    const hitUnits = [...new Set(hits.map((h) => h.to))];
    for (const u of hitUnits) {
      const mine = hits.filter((h) => h.to === u);
      const big = mine.some((h) => h.kind === "special" || h.crit);
      this.flash(u);
      this.knock(u, mine[0].from, big ? 1.4 : 0.8);
      if (settings().shake) this.shake = Math.max(this.shake, big ? 0.35 : 0.15);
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
    if (this.markerAt >= 0 && this.units[this.markerAt]?.ko) this.marker.visible = false;
  }

  private down(u: number) {
    const x = this.units[u];
    x.ko = true;
    const dir = x.side === 0 ? -1 : 1;
    this.tween(700, (k) => {
      x.pet.root.rotation.z = -dir * ease(k) * 1.45;
      x.pet.root.position.y = 0.2 + ease(k) * 0.18;
    });
    this.say(u, "K.O.", "fx-ko", 2.4);
  }

  /** Финал: проигравшие падают, победители прыгают от радости. hp — по бойцам в порядке A…, B…. */
  finish(w: 0 | 1 | 2, hp: number[]) {
    this.marker.visible = false;
    this.units.forEach((x, u) => {
      if (hp[u] <= 0 && !x.ko) this.down(u);
    });
    if (w !== 2)
      this.units.forEach((x) => {
        if (x.side !== w || x.ko) return;
        x.cheer = true;
        x.pet.emote("dance");
        this.burst(new THREE.Vector3(x.home.x, 2.2, x.home.z), 0xffd23f, 26);
        this.burst(new THREE.Vector3(x.home.x, 1.6, x.home.z), 0xff6ad5, 12);
      });
  }

  dispose() {
    this.dead = true;
    this.unset();
    for (const g of [this.ballGeo, this.trailGeo, this.bitGeo]) g.dispose();
    cancelAnimationFrame(this.raf);
    this.ro.disconnect();
    this.units.forEach((u) => u.pet.dispose());
    this.disposables.forEach((d) => d.dispose());
    this.islets.forEach((q) => q.dispose());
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
