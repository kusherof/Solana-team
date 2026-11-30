// 3D-арена на Three.js: светящаяся платформа в космосе, питомцы из генов
// и анимации приёмов. Бой один на один или 2 на 2. Логика боя живёт в battle.ts и team.ts, здесь только картинка.
import * as THREE from "three";
import { buildPet3D, Pet3D } from "./pet3d";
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

  /** a и b — один питомец или команда из двух. Бойцы нумеруются: сначала сторона A, потом B. */
  constructor(private host: HTMLElement, a: ArenaPet | ArenaPet[], b: ArenaPet | ArenaPet[], private onFloat: FloatFn) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    host.appendChild(this.renderer.domElement);

    const s = this.scene;
    s.background = new THREE.Color(0x0a0720);
    s.fog = new THREE.FogExp2(0x0a0720, 0.035);
    this.buildWorld();

    const sides = [Array.isArray(a) ? a : [a], Array.isArray(b) ? b : [b]];
    this.team = sides[0].length > 1 || sides[1].length > 1;
    sides.forEach((list, side) =>
      list.forEach((p, slot) => {
        const pet = buildPet3D(p.dna, p.stage, p.form, p.outfit);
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

    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(host);
    this.resize();
    this.loop();
  }

  private track<T extends THREE.Mesh | THREE.Points>(m: T) {
    this.disposables.push(m.geometry, m.material as THREE.Material);
    return m;
  }

  private buildWorld() {
    const s = this.scene;
    s.add(new THREE.HemisphereLight(0x9c8cff, 0x1a1030, 0.9));
    const sun = new THREE.DirectionalLight(0xffffff, 1.6);
    sun.position.set(3, 9, 6);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    sun.shadow.camera.left = -6;
    sun.shadow.camera.right = 6;
    sun.shadow.camera.top = 6;
    sun.shadow.camera.bottom = -6;
    s.add(sun);
    const fill = new THREE.DirectionalLight(0xfff2f8, 0.6);
    fill.position.set(0, 3, 9);
    s.add(fill);
    const c1 = new THREE.PointLight(0x5ef2ff, 30, 14);
    c1.position.set(-4.5, 3, 2);
    const c2 = new THREE.PointLight(0xff6ad5, 30, 14);
    c2.position.set(4.5, 3, 2);
    s.add(c1, c2);

    // платформа
    const base = this.track(new THREE.Mesh(new THREE.CylinderGeometry(4.3, 4.7, 0.42, 72), new THREE.MeshStandardMaterial({ color: 0x1b1440, roughness: 0.6, metalness: 0.3 })));
    base.receiveShadow = true;
    s.add(base);
    const top = this.track(new THREE.Mesh(new THREE.CircleGeometry(4.2, 72), new THREE.MeshStandardMaterial({ color: 0x241a58, roughness: 0.35, metalness: 0.4 })));
    top.rotation.x = -Math.PI / 2;
    top.position.y = 0.212;
    top.receiveShadow = true;
    s.add(top);
    const glow = (r: number, w: number, color: number, y = 0.214) => {
      const m = this.track(new THREE.Mesh(new THREE.RingGeometry(r, r + w, 96), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.9, side: THREE.DoubleSide })));
      m.rotation.x = -Math.PI / 2;
      m.position.y = y;
      s.add(m);
      return m;
    };
    glow(4.05, 0.08, 0x5ef2ff);
    glow(2.6, 0.03, 0x7a5cff).name = "spin";
    glow(0.4, 0.04, 0xff6ad5);
    const edge = this.track(new THREE.Mesh(new THREE.TorusGeometry(4.5, 0.05, 8, 96), new THREE.MeshBasicMaterial({ color: 0xff6ad5 })));
    edge.rotation.x = Math.PI / 2;
    edge.position.y = -0.05;
    s.add(edge);

    // колонны с огоньками
    // только по задней дуге, чтобы колонны не заслоняли бойцов
    for (let i = 0; i < 7; i++) {
      const a = Math.PI * (1.02 + (i / 6) * 0.96);
      const x = Math.cos(a) * 6.4;
      const z = Math.sin(a) * 6.4 - 0.5;
      const h = 2.2 + (i % 2) * 0.8;
      const col = this.track(new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.3, h, 16), new THREE.MeshStandardMaterial({ color: 0x2a2060, roughness: 0.5 })));
      col.position.set(x, h / 2 - 0.2, z);
      col.castShadow = true;
      s.add(col);
      const color = i % 2 ? 0xff6ad5 : 0x5ef2ff;
      const orb = this.track(new THREE.Mesh(new THREE.SphereGeometry(0.22, 16, 12), new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 2 })));
      orb.position.set(x, h + 0.05, z);
      orb.name = "orb";
      orb.userData.phase = i;
      s.add(orb);
    }

    // звёзды
    const n = 700;
    const pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const v = new THREE.Vector3().randomDirection().multiplyScalar(30 + Math.random() * 25);
      v.y = Math.abs(v.y) * 0.8 - 4;
      pos.set([v.x, v.y, v.z], i * 3);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    s.add(this.track(new THREE.Points(g, new THREE.PointsMaterial({ color: 0xffffff, size: 0.18, sizeAttenuation: true, fog: false }))));

    // планета вдали
    const planet = this.track(new THREE.Mesh(new THREE.SphereGeometry(5, 32, 24), new THREE.MeshStandardMaterial({ color: 0x7a5cff, emissive: 0x3a1f9a, emissiveIntensity: 0.6, roughness: 0.9, fog: false })));
    planet.position.set(-16, 9, -34);
    s.add(planet);
    const pring = this.track(new THREE.Mesh(new THREE.RingGeometry(6.5, 8.5, 64), new THREE.MeshBasicMaterial({ color: 0xff9ad5, transparent: true, opacity: 0.35, side: THREE.DoubleSide, fog: false })));
    pring.position.copy(planet.position);
    pring.rotation.set(1.2, 0.3, 0);
    s.add(pring);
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
    const t = (now - this.t0) / 1000;
    // твины
    this.tweens = this.tweens.filter((tw) => {
      const k = Math.min(1, (now - tw.t0) / tw.dur);
      tw.fn(k);
      if (k >= 1) tw.done?.();
      return k < 1;
    });
    // камера: медленный облёт, на узком экране отходит дальше
    const aspect = this.camera.aspect;
    const dist = (this.team ? 9 : 8.2) * Math.max(1, (this.team ? 1.35 : 1.2) / aspect);
    const ang = Math.sin(t * 0.18) * 0.32;
    const sh = this.shake > 0 ? (Math.random() - 0.5) * this.shake : 0;
    this.shake = Math.max(0, this.shake - 0.02);
    this.camera.position.set(Math.sin(ang) * dist + sh, 3.1 + dist * 0.14 + sh * 0.5, Math.cos(ang) * dist);
    this.camera.lookAt(0, this.team ? 0.7 : 0.95, 0);
    // дыхание и покачивание
    this.units.forEach((u, i) => {
      if (u.ko) return;
      const p = u.pet;
      const ph = t * 2.2 + i * 1.7;
      const jump = u.cheer ? Math.abs(Math.sin(t * 6 + i)) * 0.6 : 0;
      p.body.position.y = Math.abs(Math.sin(ph)) * 0.06 + jump;
      p.body.scale.set(1 + Math.sin(ph * 2) * 0.015, 1 - Math.sin(ph * 2) * 0.02, 1 + Math.sin(ph * 2) * 0.015);
      const fl = p.body.getObjectByName("flame");
      if (fl) fl.scale.set(1, 0.85 + Math.sin(t * 14 + i) * 0.15, 1);
      const halo = p.body.getObjectByName("halo");
      if (halo) halo.rotation.z = t;
    });
    if (this.marker.visible) {
      this.marker.rotation.z = t * 1.5;
      (this.marker.material as THREE.MeshBasicMaterial).opacity = 0.55 + Math.sin(t * 6) * 0.35;
    }
    this.scene.traverse((o) => {
      if (o.name === "orb") o.position.y += Math.sin(t * 2 + o.userData.phase) * 0.004;
      else if (o.name === "spin") o.rotation.z = t * 0.3;
    });
    const sp = this.sparks.geometry.getAttribute("position") as THREE.BufferAttribute;
    for (let i = 0; i < sp.count; i++) {
      let y = sp.getY(i) + 0.006;
      if (y > 5) y = 0.2;
      sp.setY(i, y);
    }
    sp.needsUpdate = true;
    this.renderer.render(this.scene, this.camera);
  };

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
    const ball = new THREE.Mesh(new THREE.IcosahedronGeometry(0.28, 1), new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 2.5 }));
    const light = new THREE.PointLight(color, 25, 5);
    ball.add(light);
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
      if (k - last > 0.08) {
        last = k;
        const t = new THREE.Mesh(new THREE.SphereGeometry(0.12, 8, 6), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.7 }));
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
        // разлёт осколков
        this.burst(ball.position.clone(), color, broken ? 10 : 18);
        for (const t of [ball, ...trail]) {
          this.scene.remove(t);
          t.geometry.dispose();
          (t.material as THREE.Material).dispose();
        }
      }
    });
  }

  private burst(at: THREE.Vector3, color: number, n: number) {
    const parts: { m: THREE.Mesh; v: THREE.Vector3 }[] = [];
    const geo = new THREE.OctahedronGeometry(0.07);
    const mat = new THREE.MeshBasicMaterial({ color, transparent: true });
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
        geo.dispose();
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
      this.shake = Math.max(this.shake, big ? 0.35 : 0.15);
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
      x.pet.body.rotation.z = -dir * ease(k) * 1.45;
      x.pet.body.position.y = -ease(k) * 0.35;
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
        this.burst(new THREE.Vector3(x.home.x, 2.2, x.home.z), 0xffd23f, 26);
        this.burst(new THREE.Vector3(x.home.x, 1.6, x.home.z), 0xff6ad5, 12);
      });
  }

  dispose() {
    cancelAnimationFrame(this.raf);
    this.ro.disconnect();
    this.units.forEach((u) => u.pet.dispose());
    this.disposables.forEach((d) => d.dispose());
    this.renderer.dispose();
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
