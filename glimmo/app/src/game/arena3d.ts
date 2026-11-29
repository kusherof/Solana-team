// 3D-арена на Three.js: светящаяся платформа в космосе, два питомца из генов
// и анимации приёмов. Логика боя живёт в battle.ts, здесь только картинка.
import * as THREE from "three";
import { buildPet3D, Pet3D } from "./pet3d";
import { Outfit } from "./extras";
import { ELEMENTS, Element, RoundResult } from "./battle";

export type ArenaPet = { dna: number[]; stage: number; form: number; outfit?: Outfit; element: Element };
export type FloatFn = (text: string, cls: string, x: number, y: number) => void;

type Tween = { t0: number; dur: number; fn: (k: number) => void; done?: () => void };
const ease = (k: number) => 1 - (1 - k) ** 3;
const SIDE_X = 1.9;

export class Arena3D {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(38, 1, 0.1, 200);
  private pets: [Pet3D, Pet3D];
  private holders: [THREE.Group, THREE.Group] = [new THREE.Group(), new THREE.Group()];
  private shields: [THREE.Mesh, THREE.Mesh];
  private tweens: Tween[] = [];
  private raf = 0;
  private t0 = performance.now();
  private shake = 0;
  private ko: [boolean, boolean] = [false, false];
  private cheer: [boolean, boolean] = [false, false];
  private sparks: THREE.Points;
  private disposables: { dispose: () => void }[] = [];
  private ro: ResizeObserver;

  constructor(private host: HTMLElement, a: ArenaPet, b: ArenaPet, private onFloat: FloatFn) {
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

    this.pets = [buildPet3D(a.dna, a.stage, a.form, a.outfit), buildPet3D(b.dna, b.stage, b.form, b.outfit)];
    this.shields = [a, b].map((p) => {
      const m = new THREE.Mesh(
        new THREE.SphereGeometry(1.25, 32, 20),
        new THREE.MeshStandardMaterial({ color: ELEMENTS[p.element].color, emissive: ELEMENTS[p.element].color, emissiveIntensity: 0.8, transparent: true, opacity: 0, depthWrite: false }),
      );
      m.position.y = 0.8;
      m.visible = false;
      this.track(m);
      return m;
    }) as unknown as [THREE.Mesh, THREE.Mesh];
    for (const i of [0, 1] as const) {
      const h = this.holders[i];
      h.position.x = i === 0 ? -SIDE_X : SIDE_X;
      h.rotation.y = i === 0 ? 0.75 : -0.75;
      h.add(this.pets[i].root, this.shields[i]);
      s.add(h);
      // кольцо стихии под ногами
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(0.95, 1.08, 48),
        new THREE.MeshBasicMaterial({ color: ELEMENTS[[a, b][i].element].color, transparent: true, opacity: 0.85, side: THREE.DoubleSide }),
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(h.position.x, 0.215, 0);
      ring.name = "ering";
      this.track(ring);
      s.add(ring);
    }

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
    const dist = 8.2 * Math.max(1, 1.2 / aspect);
    const ang = Math.sin(t * 0.18) * 0.32;
    const sh = this.shake > 0 ? (Math.random() - 0.5) * this.shake : 0;
    this.shake = Math.max(0, this.shake - 0.02);
    this.camera.position.set(Math.sin(ang) * dist + sh, 3.1 + dist * 0.12 + sh * 0.5, Math.cos(ang) * dist);
    this.camera.lookAt(0, 0.95, 0);
    // дыхание и покачивание
    for (const i of [0, 1] as const) {
      const p = this.pets[i];
      if (this.ko[i]) continue;
      const ph = t * 2.2 + i * 1.7;
      const jump = this.cheer[i] ? Math.abs(Math.sin(t * 6)) * 0.6 : 0;
      p.body.position.y = Math.abs(Math.sin(ph)) * 0.06 + jump;
      p.body.scale.set(1 + Math.sin(ph * 2) * 0.015, 1 - Math.sin(ph * 2) * 0.02, 1 + Math.sin(ph * 2) * 0.015);
      const fl = p.body.getObjectByName("flame");
      if (fl) fl.scale.set(1, 0.85 + Math.sin(t * 14 + i) * 0.15, 1);
      const halo = p.body.getObjectByName("halo");
      if (halo) halo.rotation.z = t;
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
  private screenOf(i: 0 | 1, dy = 2) {
    const v = new THREE.Vector3(this.holders[i].position.x, dy, 0).project(this.camera);
    const w = this.host.clientWidth;
    const h = this.host.clientHeight;
    return [((v.x + 1) / 2) * w, ((1 - v.y) / 2) * h] as const;
  }
  private say(i: 0 | 1, text: string, cls: string, dy = 2.2) {
    const [x, y] = this.screenOf(i, dy);
    this.onFloat(text, cls, x, y);
  }

  private flash(i: 0 | 1) {
    const mats = this.pets[i].mats;
    const old = mats.map((m) => [m.emissive.clone(), m.emissiveIntensity] as const);
    return this.tween(380, (k) => {
      mats.forEach((m, j) => {
        m.emissive.copy(old[j][0]).lerp(new THREE.Color(0xffffff), 1 - k);
        m.emissiveIntensity = old[j][1] + (1 - k) * 1.2;
      });
    });
  }

  private knock(i: 0 | 1, power: number) {
    const dir = i === 0 ? -1 : 1;
    const p = this.pets[i].root;
    return this.tween(420, (k) => {
      const s = Math.sin(k * Math.PI);
      p.position.x = dir * s * 0.35 * power;
      p.rotation.z = -dir * s * 0.25 * power;
    });
  }

  private dash(i: 0 | 1) {
    const dir = i === 0 ? 1 : -1;
    const h = this.holders[i];
    const x0 = h.position.x;
    return this.tween(520, (k) => {
      const s = k < 0.45 ? ease(k / 0.45) : 1 - ease((k - 0.45) / 0.55);
      h.position.x = x0 + dir * s * 1.6;
      this.pets[i].root.rotation.x = s * 0.25;
    });
  }

  private shield(i: 0 | 1) {
    const m = this.shields[i];
    const mat = m.material as THREE.MeshStandardMaterial;
    m.visible = true;
    return this.tween(900, (k) => {
      const s = k < 0.2 ? ease(k / 0.2) : 1;
      m.scale.setScalar(0.6 + s * 0.4);
      mat.opacity = (k < 0.75 ? 0.32 : 0.32 * (1 - (k - 0.75) / 0.25)) * s;
      if (k >= 1) m.visible = false;
    });
  }

  private projectile(i: 0 | 1, element: Element, broken: boolean) {
    const color = ELEMENTS[element].color;
    const ball = new THREE.Mesh(new THREE.IcosahedronGeometry(0.28, 1), new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 2.5 }));
    const light = new THREE.PointLight(color, 25, 5);
    ball.add(light);
    const from = this.holders[i].position.x;
    const to = this.holders[1 - i].position.x;
    ball.position.set(from, 1, 0);
    this.scene.add(ball);
    const trail: THREE.Mesh[] = [];
    let last = 0;
    return this.tween(broken ? 380 : 560, (k) => {
      const kk = broken ? k * 0.5 : k;
      ball.position.x = from + (to - from) * kk;
      ball.position.y = 1 + Math.sin(kk * Math.PI) * 0.9;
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

  /** Проиграть раунд: приёмы, попадания, цифры урона. */
  async play(r: RoundResult, elements: [Element, Element], energyBefore: [number, number]) {
    const acts: Promise<void>[] = [];
    for (const i of [0, 1] as const) {
      const m = r.moves[i];
      if (r.fizzled[i] && m === 0 && energyBefore[i] < 2) this.say(i, "мало энергии", "fx-note", 2.6);
      if (m === 0) acts.push(this.dash(i));
      else if (m === 1) acts.push(this.shield(i));
      else acts.push(this.projectile(i, elements[i], r.fizzled[i]));
    }
    await this.wait(r.moves.includes(2) ? 470 : 260);
    for (const i of [0, 1] as const) {
      const hits = r.hits[i];
      if (!hits.length) continue;
      const total = hits.reduce((s, h) => s + h.dmg, 0);
      const big = hits.some((h) => h.kind === "special" || h.crit);
      this.flash(i);
      this.knock(i, big ? 1.4 : 0.8);
      this.shake = Math.max(this.shake, big ? 0.35 : 0.15);
      hits.forEach((h, j) =>
        setTimeout(() => this.say(i, `${h.crit ? "КРИТ " : ""}−${h.dmg}`, h.kind === "special" ? "fx-special" : h.kind === "counter" ? "fx-counter" : h.crit ? "fx-crit" : "fx-dmg"), j * 180),
      );
      if (total === 0) this.say(i, "мимо", "fx-note");
    }
    for (const i of [0, 1] as const) if (r.moves[i] === 2 && r.fizzled[i]) this.say(i, "стихия сбита!", "fx-note", 2.6);
    await Promise.all(acts);
    await this.wait(200);
  }

  /** Финал: проигравший падает, победитель прыгает от радости. */
  finish(w: 0 | 1 | 2, hp: [number, number]) {
    for (const i of [0, 1] as const) {
      if (hp[i] <= 0) {
        this.ko[i] = true;
        const p = this.pets[i];
        const dir = i === 0 ? -1 : 1;
        this.tween(700, (k) => {
          p.body.rotation.z = -dir * ease(k) * 1.45;
          p.body.position.y = -ease(k) * 0.35;
        });
        this.say(i, "K.O.", "fx-ko", 2.4);
      }
    }
    if (w !== 2) {
      this.cheer[w] = true;
      this.burst(new THREE.Vector3(this.holders[w].position.x, 2.2, 0), 0xffd23f, 26);
      this.burst(new THREE.Vector3(this.holders[w].position.x, 1.6, 0), 0xff6ad5, 12);
    }
  }

  dispose() {
    cancelAnimationFrame(this.raf);
    this.ro.disconnect();
    this.pets.forEach((p) => p.dispose());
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
