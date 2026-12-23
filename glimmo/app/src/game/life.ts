// Жизнь острова: погода, бабочки, птицы, рыбы, крабы, кит и занятия — рыбалка, забег по огонькам,
// мяч, грибы-батуты и музыкальные плитки. Всё рисуется дёшево: стаи живут в шейдере, а не в цикле.
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { SIZE, Shared, Terrain, ZONES, rng, sstep } from "./nature";
import { sfx } from "./sound";

/* ---------- погода ---------- */
export type Weather = { rain: number; bow: number };
const SLOT = 360_000;
/** Погода считается от времени, поэтому дождь у всех игроков идёт одновременно. */
export function weatherAt(ms: number): Weather {
  const n = Math.floor(ms / SLOT);
  const h = Math.abs(Math.sin(n * 91.7 + 13.3) * 43758.5453) % 1;
  if (h > 0.34) return { rain: 0, bow: 0 };
  const s = (ms % SLOT) / 1000;
  return { rain: sstep(0, 22, s) * (1 - sstep(185, 220, s)), bow: sstep(200, 230, s) * (1 - sstep(320, 350, s)) };
}

/* ---------- рыбалка ---------- */
export type Fish = { id: string; name: string; icon: string; w: number; gems: number; night?: boolean; rain?: boolean };
export const FISH: Fish[] = [
  { id: "spark", name: "Карасик-искорка", icon: "🐟", w: 30, gems: 1 },
  { id: "petal", name: "Лепестковый окунь", icon: "🐠", w: 24, gems: 1 },
  { id: "puff", name: "Шар-пузырь", icon: "🐡", w: 16, gems: 2 },
  { id: "shell", name: "Рачок-светлячок", icon: "🦐", w: 14, gems: 2 },
  { id: "moon", name: "Лунный скат", icon: "🌙", w: 9, gems: 4, night: true },
  { id: "storm", name: "Дождевой угорь", icon: "⚡", w: 12, gems: 4, rain: true },
  { id: "crystal", name: "Кристальная щука", icon: "💠", w: 4, gems: 6 },
  { id: "gold", name: "Золотой Глимм-карп", icon: "👑", w: 1.5, gems: 15 },
];
export function rollFish(night: boolean, rain: boolean, r = Math.random()): Fish {
  const list = FISH.filter((f) => (!f.night || night) && (!f.rain || rain));
  let k = r * list.reduce((a, f) => a + f.w, 0);
  return list.find((f) => (k -= f.w) < 0) ?? list[0];
}

export type LifeEvents = {
  onFishing: (s: "wait" | "bite" | null) => void;
  onCatch: (f: Fish | null) => void;
  /** t — время в секундах; null — забег закончен; done — финиш */
  onRace: (r: { t: number; at: number; of: number } | null, done?: number) => void;
  onGoal: () => void;
  onWhale: () => void;
};
type Who = { x: number; y: number; z: number; yaw: number; speed: number };
type Host = {
  scene: THREE.Scene;
  ter: Terrain;
  sh: Shared;
  mobile: boolean;
  solid: (x: number, z: number, r: number, top?: number) => void;
  blocked: (x: number, z: number, y: number, r: number) => boolean;
  puff: (x: number, y: number, z: number, n: number, k: number) => void;
  poof: (x: number, y: number, z: number, c: number) => void;
};
const LAKE = ZONES[3];
const DOCK = { x: 40.4, y: 0.68, z: 35.7 };
const RACE: [number, number][] = [[13, 27], [20, 39], [18, 54], [11, 68], [3, 81], [-10, 72], [-20, 62], [-32, 53], [-37, 40], [-29, 29], [-16, 22], [-4, 23]];
const START = { x: 7, z: 21 };
const BALL = { x: 9, z: 69.5 };
const GOAL = { x: 20, z: 69 };
const NOTES = [523.25, 587.33, 659.25, 783.99, 880, 1046.5, 1174.66, 1318.51];

const TILE = `float S = SPAN; vec2 tileXZ(vec2 p, vec2 c, float s){ return c + mod(p-c, s) - s*0.5; }`;
const OUT = `
  #include <tonemapping_fragment>
  #include <colorspace_fragment>`;

export class IslandLife {
  weather: Weather = { rain: 0, bow: 0 };
  /** только для проверки: своя погода */
  fixed: Weather | null = null;
  private rainK = { value: 0 };
  private dayK = { value: 1 };
  private uC = { value: new THREE.Vector3() };
  private px = { value: 1 };
  private rainObj: THREE.Object3D[] = [];
  private flutter: THREE.Object3D[] = [];
  private leap!: THREE.Mesh;
  private leapAt = 4;
  private leapFrom = { x: 0, z: 0, a: 0, t: -1 };
  private whale!: THREE.Group;
  private whaleAt = 25;
  private whaleT = -1;
  private crabs!: THREE.InstancedMesh;
  private crab: { x: number; z: number; a: number; go: number; dir: number; hx: number; hz: number }[] = [];
  private star!: THREE.Mesh;
  private starAt = 5;
  private starT = -1;
  private pads: { g: THREE.Group; x: number; z: number; top: number; hit: number }[] = [];
  private tiles: { m: THREE.MeshPhysicalMaterial; x: number; z: number; glow: number; on: Set<string> }[] = [];
  private ball!: THREE.Mesh;
  private bp = new THREE.Vector3();
  private bv = new THREE.Vector3();
  private gates: THREE.Vector3[] = [];
  private gate!: THREE.Group;
  private race: { t: number; at: number } | null = null;
  private raceShown = 0;
  private rod!: THREE.Group;
  private bob!: THREE.Group;
  private cord!: THREE.Line;
  private fishing: { s: "wait" | "bite"; till: number } | null = null;
  private T = 0;

  constructor(private h: Host, private ev: LifeEvents) {
    this.makeRain();
    this.makeFlocks();
    this.makeWhale();
    this.makeCrabs();
    this.makePads();
    this.makeTiles();
    this.makeBall();
    this.makeRace();
    this.makeFishing();
  }
  setPx(v: number) {
    this.px.value = v;
  }
  get spots() {
    return [
      { kind: "fish" as const, id: "fish", label: "Порыбачить", x: DOCK.x, z: DOCK.z, r: 2.2, y: DOCK.y },
      { kind: "race" as const, id: "race", label: "Забег по огонькам", x: START.x, z: START.z, r: 2.6 },
    ];
  }
  /** лужайка с мячом */
  readonly pitch = { label: "Мяч и ворота", ...BALL };
  get night() {
    return this.h.sh.uNight.value > 0.6;
  }
  private put(g: THREE.BufferGeometry, m: THREE.Material, x: number, y: number, z: number, p: THREE.Object3D = this.h.scene, shadow = true) {
    const o = new THREE.Mesh(g, m);
    o.position.set(x, y, z);
    o.castShadow = shadow;
    o.receiveShadow = shadow;
    p.add(o);
    return o;
  }

  /* ---------- дождь, круги на земле, падающая звезда ---------- */
  private makeRain() {
    const { sh, ter, mobile, scene } = this.h;
    const r = rng(77);
    const n = mobile ? 650 : 1700;
    const p = new Float32Array(n * 6);
    const e = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) {
      const a = [r() * 30, r() * 16, r() * 30];
      p.set([...a, ...a], i * 6);
      e.set([0, 1], i * 2);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(p, 3));
    g.setAttribute("e", new THREE.BufferAttribute(e, 1));
    const u = { ...sh, uC: this.uC, uK: this.rainK, uPx: this.px, hTex: { value: ter.hTex } };
    const m = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: u,
      vertexShader: `attribute float e; uniform vec3 uC; uniform float uTime, uK; varying float vA;
      ${TILE.replace("SPAN", "30.0")}
      void main(){ vec3 p = position; float sp = 15.0+fract(p.x*7.7)*5.0; float y = mod(p.y-uTime*sp, 16.0); p.y = uC.y-3.0+y+e*0.62; p.x += y*-0.16-e*0.1;
        p.xz = tileXZ(p.xz-e*0.0, uC.xz, S); vec4 mv = viewMatrix*vec4(p,1.0); gl_Position = projectionMatrix*mv;
        vA = step(fract(position.z*13.3), uK)*(0.16+0.3*e)*smoothstep(15.0,9.0,length(p.xz-uC.xz))*smoothstep(0.6,2.0,-mv.z); }`,
      fragmentShader: `uniform vec3 uAmb, uSunC; varying float vA; void main(){ if(vA<0.01) discard; gl_FragColor = vec4(uAmb*0.9+uSunC*0.25+0.18, vA);${OUT} }`,
    });
    const lines = new THREE.LineSegments(g, m);
    // брызги: у каждой капли новое место на каждый удар о землю или воду
    const k = mobile ? 170 : 420;
    const s = new Float32Array(k * 3);
    for (let i = 0; i < k; i++) s.set([r() * 26, r(), r() * 26], i * 3);
    const g2 = new THREE.BufferGeometry();
    g2.setAttribute("position", new THREE.BufferAttribute(s, 3));
    const m2 = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: u,
      vertexShader: `uniform sampler2D hTex; uniform vec3 uC; uniform float uTime, uK, uPx; varying float vK, vA;
      ${TILE.replace("SPAN", "26.0")}
      void main(){ float t = uTime*2.1+position.y*9.0; float c = floor(t); vK = fract(t);
        vec2 p = position.xz + vec2(fract(sin(c*12.9+position.x)*437.5), fract(sin(c*78.2+position.z)*437.5))*26.0; p = tileXZ(p, uC.xz, S);
        float h = max(texture2D(hTex, p/${SIZE.toFixed(1)}+0.5).x, 0.0); if(length(p)<12.5) h = max(h, 3.05);
        vec4 mv = viewMatrix*vec4(p.x, h+0.05, p.y, 1.0); gl_Position = projectionMatrix*mv;
        vA = step(fract(position.x*5.1), uK)*(1.0-vK)*smoothstep(13.0,8.0,length(p-uC.xz)); gl_PointSize = uPx*150.0*(0.25+vK)/max(1.0,-mv.z); }`,
      fragmentShader: `uniform vec3 uAmb, uSunC; varying float vK, vA; void main(){ vec2 q = (gl_PointCoord-0.5)*vec2(2.0,4.6); float d = length(q);
        float a = smoothstep(0.35,0.7,d)*smoothstep(1.0,0.8,d)*vA*0.75; if(a<0.02) discard; gl_FragColor = vec4(uAmb*0.8+uSunC*0.3+0.2, a);${OUT} }`,
    });
    const rings = new THREE.Points(g2, m2);
    for (const o of [lines, rings]) {
      o.frustumCulled = false;
      o.visible = false;
      o.renderOrder = 3;
      scene.add(o);
      this.rainObj.push(o);
    }
    const sg = new THREE.PlaneGeometry(26, 0.5);
    this.star = this.put(
      sg,
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        fog: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        uniforms: { a: { value: 0 } },
        vertexShader: "varying vec2 u; void main(){ u = uv; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }",
        fragmentShader: "varying vec2 u; uniform float a; void main(){ float w = abs(u.y-0.5)*2.0; float k = pow(u.x,3.0)*smoothstep(u.x*0.9+0.05,0.0,w); gl_FragColor = vec4(vec3(0.85,0.93,1.0)*k*2.0, k*a); }",
      }),
      0, 0, 0, scene, false,
    );
    this.star.visible = false;
    this.star.frustumCulled = false;
  }

  /* ---------- бабочки, птицы, рыбы ---------- */
  private makeFlocks() {
    const { sh, ter, mobile, scene } = this.h;
    const r = rng(41);
    const lit = "uniform vec3 uAmb, uSunC, uFog; uniform float uFogD;";
    const inst = (g: THREE.BufferGeometry, n: number, home: (i: number) => number[], hue: (i: number) => THREE.Color, vs: string, fs: string, k: { value: number }) => {
      const ig = new THREE.InstancedBufferGeometry();
      ig.index = g.index;
      for (const a of Object.keys(g.attributes)) ig.setAttribute(a, g.getAttribute(a));
      ig.instanceCount = n;
      ig.setAttribute("home", new THREE.InstancedBufferAttribute(new Float32Array(Array.from({ length: n }, (_, i) => home(i)).flat()), 4));
      ig.setAttribute("tint", new THREE.InstancedBufferAttribute(new Float32Array(Array.from({ length: n }, (_, i) => hue(i).toArray()).flat()), 3));
      const m = new THREE.ShaderMaterial({ side: THREE.DoubleSide, uniforms: { ...sh, uK: k, hTex: { value: ter.hTex } }, vertexShader: `attribute vec4 home; attribute vec3 tint; uniform float uTime, uK; uniform vec3 uMe; varying vec3 vC; varying vec2 vU; varying float vD; ${vs}`, fragmentShader: `${lit} varying vec3 vC; varying vec2 vU; varying float vD; ${fs}` });
      const o = new THREE.Mesh(ig, m);
      o.frustumCulled = false;
      scene.add(o);
      return o;
    };
    // бабочки: два крыла, взмах вокруг тела, рядом с игроком вспархивают
    const wing = new THREE.PlaneGeometry(1, 1.3, 3, 1);
    wing.translate(0.5, 0, 0);
    const left = wing.clone().scale(-1, 1, 1);
    const bg = mergeGeometries([wing, left])!;
    const spots: number[][] = [];
    for (let i = 0; i < 600 && spots.length < (mobile ? 40 : 90); i++) {
      const z = ZONES[[0, 3, 4, 4, 1, 0][i % 6]];
      const a = r() * 6.28;
      const d = 6 + r() * z.r;
      const x = z.x + Math.cos(a) * d;
      const q = z.z + Math.sin(a) * d;
      if (ter.at(x, q) > 0.8) spots.push([x, ter.at(x, q), q, r()]);
    }
    const pal = [0xff9f43, 0x5ec8ff, 0xff7ac8, 0xfff07a, 0xb78cff, 0xffffff];
    this.flutter.push(
      inst(
        bg, spots.length, (i) => spots[i], (i) => new THREE.Color(pal[i % pal.length]),
        `void main(){ float s = home.w*60.0, t = uTime*(0.7+home.w*0.4)+s;
          vec3 c = home.xyz + vec3(sin(t*0.7)*2.2+sin(t*1.9)*0.5, 0.9+sin(t*1.3)*0.45+sin(t*4.1)*0.12, cos(t*0.6)*2.2+cos(t*2.3)*0.4);
          vec2 vel = vec2(cos(t*0.7)*1.54+cos(t*1.9)*0.95, -sin(t*0.6)*1.32-sin(t*2.3)*0.92); vec2 f = normalize(vel+0.001);
          float near = 1.0-smoothstep(0.8,2.6,length(c.xz-uMe.xz)); c.y += near*1.3; c.xz += normalize(c.xz-uMe.xz+0.01)*near*0.8;
          float a = sin(uTime*(15.0+home.w*7.0)+s)*1.05+0.25; vec3 p = position; float w = abs(p.x); vec3 q = vec3(sign(p.x)*w*cos(a), w*sin(a), p.y)*0.25*uK;
          vec3 wp = c + vec3(f.y,0.0,-f.x)*q.x + vec3(f.x,0.0,f.y)*q.z + vec3(0.0,q.y,0.0);
          vC = tint; vU = vec2(w, p.y/1.3+0.5); vec4 mv = viewMatrix*vec4(wp,1.0); vD = -mv.z; gl_Position = projectionMatrix*mv; }`,
        `void main(){ vec2 a = (vU-vec2(0.42,0.68))/vec2(0.5,0.32), b = (vU-vec2(0.34,0.27))/vec2(0.36,0.27); float d = min(length(a),length(b)); if(d>1.0 && vU.x>0.06) discard;
          vec3 c = mix(vC, vC*0.18, smoothstep(0.72,0.86,d)); c = mix(c, vec3(1.0,0.98,0.9), smoothstep(0.26,0.18,length(vU-vec2(0.55,0.72))*1.2)); if(vU.x<0.06) c = vec3(0.08,0.05,0.07);
          c *= uAmb*0.85+uSunC*0.55; gl_FragColor = vec4(mix(uFog,c,exp(-vD*vD*uFogD*uFogD)),1.0);${OUT} }`,
        this.dayK,
      ),
    );
    // птицы клином над островом
    const bird = new THREE.BufferGeometry();
    bird.setAttribute("position", new THREE.BufferAttribute(new Float32Array([0, 0, 0.75, 0.09, 0, 0, 0, 0, -0.6, -0.09, 0, 0, 0.06, 0, 0.3, 0.75, 0, 0.2, 0.06, 0, -0.15, 1.45, 0, -0.25, -0.06, 0, 0.3, -0.75, 0, 0.2, -0.06, 0, -0.15, -1.45, 0, -0.25]), 3));
    bird.setIndex([0, 1, 2, 0, 2, 3, 4, 5, 6, 5, 7, 6, 8, 10, 9, 9, 10, 11]);
    this.flutter.push(
      inst(
        bird, 13, (i) => [((i + 1) >> 1) * (i % 2 ? 1 : -1) * 2.1, r() * 0.8, -((i + 1) >> 1) * 1.9, r()], () => new THREE.Color(0xf4f1ff),
        `void main(){ float t = uTime*0.055; float R = 62.0+sin(t*1.7)*18.0; vec3 c = vec3(cos(t)*R, 33.0+sin(t*2.3)*5.0, sin(t)*R); vec2 f = vec2(-sin(t), cos(t));
          float ph = uTime*5.2+home.w*3.0; float glide = smoothstep(-0.2,0.5,sin(uTime*0.4+home.w*2.0)); float fl = sin(ph)*glide;
          vec3 p = position; float w = abs(p.x); p.y += w*w*0.33*fl+w*0.12+cos(ph)*0.06*glide; p *= 1.25*uK; p += home.xyz + vec3(sin(uTime*0.7+home.w*9.0)*0.3,0.0,0.0);
          vec3 wp = c + vec3(f.y,0.0,-f.x)*p.x + vec3(f.x,0.0,f.y)*p.z + vec3(0.0,p.y,0.0); vC = tint*(0.75+0.25*fl); vU = vec2(w/1.45,0.0); vec4 mv = viewMatrix*vec4(wp,1.0); vD = -mv.z; gl_Position = projectionMatrix*mv; }`,
        `void main(){ vec3 c = mix(vC, vC*0.3, smoothstep(0.72,0.9,vU.x))*(uAmb*0.8+uSunC*0.45); gl_FragColor = vec4(mix(uFog,c,exp(-vD*vD*uFogD*uFogD*0.4)),1.0);${OUT} }`,
        this.dayK,
      ),
    );
    // карпы под самой водой
    const fg = this.fishGeo();
    const one = { value: 1 };
    inst(
      fg, mobile ? 12 : 22, () => [LAKE.x + (r() - 0.5) * 9, 2.5 + r() * 7.5, LAKE.z + (r() - 0.5) * 9, r()], (i) => new THREE.Color([0xff7a2f, 0xfff4e6, 0xffb52e, 0xff5a4a, 0xf2f2ff][i % 5]),
      `uniform sampler2D hTex; void main(){ float d = home.w>0.5?1.0:-1.0; float t = uTime*(0.12+home.w*0.12)*d+home.w*40.0; vec2 c = home.xz+vec2(cos(t),sin(t))*home.y; vec2 f = vec2(-sin(t),cos(t))*d;
        float h = texture2D(hTex, c/${SIZE.toFixed(1)}+0.5).x; float ok = smoothstep(-0.35,-0.7,h); vec3 p = position*(0.75+home.w*0.5)*ok; p.x += sin(uTime*6.0+home.w*30.0+p.z*5.0)*0.09*(0.5-p.z);
        float y = max(h+0.2, -0.2-0.12*sin(uTime*0.5+home.w*9.0)); vec3 wp = vec3(c.x,y,c.y)+vec3(f.y,0.0,-f.x)*p.x+vec3(f.x,0.0,f.y)*p.z+vec3(0.0,p.y,0.0);
        vC = mix(tint, vec3(1.0), step(0.55,fract(sin(floor(position.z*4.0+home.w*9.0)*17.0)*43.0))*0.7); vU = vec2(0.0); vec4 mv = viewMatrix*vec4(wp,1.0); vD = -mv.z; gl_Position = projectionMatrix*mv; }`,
      `void main(){ vec3 c = vC*(uAmb*0.9+uSunC*0.5); gl_FragColor = vec4(mix(uFog,c,exp(-vD*vD*uFogD*uFogD)),1.0);${OUT} }`,
      one,
    );
    this.leap = this.put(fg, new THREE.MeshPhysicalMaterial({ color: 0xff9a4a, roughness: 0.2, clearcoat: 1, side: THREE.DoubleSide }), 0, -5, 0);
    this.leap.scale.setScalar(0.8);
    this.leap.visible = false;
  }
  private fishGeo() {
    const b = new THREE.SphereGeometry(0.5, 12, 8);
    b.scale(0.34, 0.42, 1);
    const p = b.getAttribute("position");
    for (let i = 0; i < p.count; i++) if (p.getZ(i) < 0) p.setX(i, p.getX(i) * (1 + p.getZ(i) * 1.4));
    const t = new THREE.BufferGeometry();
    t.setAttribute("position", new THREE.BufferAttribute(new Float32Array([0, 0, -0.42, 0, 0.26, -0.8, 0, -0.26, -0.8, 0, 0, -0.66, 0.05, 0, 0.1, 0.36, -0.1, -0.12, -0.05, 0, 0.1, -0.36, -0.1, -0.12, 0, 0.15, 0.15, 0, 0.36, -0.08, 0, 0.12, -0.25]), 3));
    t.setIndex([0, 1, 3, 0, 3, 2, 4, 5, 0, 6, 0, 7, 8, 9, 10]);
    b.deleteAttribute("uv");
    b.deleteAttribute("normal");
    const g = mergeGeometries([b, t])!;
    g.computeVertexNormals();
    return g;
  }

  /* ---------- кит ---------- */
  private makeWhale() {
    const g = new THREE.Group();
    const prof = [[0, -5.4], [0.22, -5], [0.5, -4], [1.05, -2.4], [1.62, -0.4], [1.85, 1.4], [1.75, 3], [1.3, 4.3], [0.6, 5], [0, 5.2]].map(([a, b]) => new THREE.Vector2(a, b));
    const body = new THREE.LatheGeometry(new THREE.SplineCurve(prof).getPoints(40).map((q) => new THREE.Vector2(Math.max(0, q.x), q.y)), 30);
    body.rotateX(Math.PI / 2);
    const p = body.getAttribute("position");
    const col = new Float32Array(p.count * 3);
    const top = new THREE.Color(0x4f8fd0);
    const low = new THREE.Color(0xeaf3ff);
    const c = new THREE.Color();
    for (let i = 0; i < p.count; i++) {
      const y = p.getY(i);
      const groove = 0.86 + 0.14 * Math.cos(p.getX(i) * 16);
      c.copy(top).lerp(low, sstep(-0.15, -0.75, y / 1.7));
      if (y < -0.5) c.multiplyScalar(groove);
      col.set(c.toArray(), i * 3);
      p.setY(i, y * 0.92);
    }
    body.setAttribute("color", new THREE.BufferAttribute(col, 3));
    body.computeVertexNormals();
    this.put(body, new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.3, clearcoat: 0.8, emissive: 0x2a4664, emissiveIntensity: 0.6 }), 0, 0, 0, g, false);
    const fm = new THREE.MeshPhysicalMaterial({ color: 0x356498, roughness: 0.3, clearcoat: 0.6, side: THREE.DoubleSide });
    for (const d of [-1, 1]) {
      const fl = new THREE.SphereGeometry(1, 14, 8);
      fl.scale(1.35, 0.1, 0.55);
      const t = this.put(fl, fm, 1.05 * d, 0, -5.5, g, false);
      t.rotation.y = 0.55 * d;
      const f = this.put(fl, fm, 2.1 * d, -0.7, 2, g, false);
      f.rotation.set(0.2, 0.6 * d, -0.55 * d);
      this.put(new THREE.SphereGeometry(0.13, 12, 8), new THREE.MeshBasicMaterial({ color: 0x0b1020 }), 1.52 * d, -0.15, 3.35, g, false);
    }
    g.visible = false;
    this.h.scene.add(g);
    this.whale = g;
  }

  /* ---------- крабы ---------- */
  private makeCrabs() {
    const { ter, scene, mobile } = this.h;
    const col = (g: THREE.BufferGeometry, c: number) => {
      const q = g.index ? g.toNonIndexed() : g;
      q.deleteAttribute("uv");
      const k = new THREE.Color(c);
      q.setAttribute("color", new THREE.BufferAttribute(new Float32Array(Array.from({ length: q.getAttribute("position").count }, () => k.toArray()).flat()), 3));
      return q;
    };
    const parts: THREE.BufferGeometry[] = [];
    const shell = new THREE.SphereGeometry(0.2, 16, 10);
    shell.scale(1.25, 0.62, 0.95);
    shell.translate(0, 0.17, 0);
    parts.push(col(shell, 0xff6a4d));
    for (const d of [-1, 1]) {
      const st = new THREE.CylinderGeometry(0.014, 0.018, 0.13, 6);
      st.translate(0.075 * d, 0.33, 0.1);
      parts.push(col(st, 0xff8a66));
      const e = new THREE.SphereGeometry(0.036, 10, 8);
      e.translate(0.075 * d, 0.41, 0.1);
      parts.push(col(e, 0xffffff));
      const pu = new THREE.SphereGeometry(0.02, 8, 6);
      pu.translate(0.075 * d, 0.41, 0.132);
      parts.push(col(pu, 0x1a1020));
      const claw = new THREE.SphereGeometry(0.085, 10, 8);
      claw.scale(1, 0.75, 1.3);
      claw.translate(0.28 * d, 0.2, 0.2);
      parts.push(col(claw, 0xff5238));
      for (let i = 0; i < 3; i++) {
        const l = new THREE.CylinderGeometry(0.018, 0.01, 0.22, 5);
        l.rotateZ(0.95 * d);
        l.translate(0.29 * d, 0.09, -0.12 + i * 0.1);
        parts.push(col(l, 0xe8553c));
      }
    }
    const g = mergeGeometries(parts)!;
    const r = rng(93);
    const b = ZONES[6];
    for (let i = 0; i < 500 && this.crab.length < (mobile ? 6 : 11); i++) {
      const x = b.x + (r() - 0.5) * 50;
      const z = b.z - 14 + r() * 30;
      const y = ter.at(x, z);
      if (y > 0.25 && y < 1.6) this.crab.push({ x, z, a: r() * 6, go: 0, dir: 1, hx: x, hz: z });
    }
    const m = (this.crabs = new THREE.InstancedMesh(g, new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.4, clearcoat: 0.6 }), Math.max(1, this.crab.length)));
    m.castShadow = true;
    m.frustumCulled = false;
    scene.add(m);
  }

  /* ---------- грибы-батуты ---------- */
  private makePads() {
    const { ter, solid, blocked, scene } = this.h;
    const cap = new THREE.LatheGeometry([[0, 0.52], [0.7, 0.5], [1.12, 0.42], [1.2, 0.56], [1.02, 0.78], [0.6, 0.92], [0, 0.96]].map(([a, b]) => new THREE.Vector2(a, b)), 32);
    const stem = new THREE.LatheGeometry([[0.42, -0.3], [0.36, 0.2], [0.44, 0.56]].map(([a, b]) => new THREE.Vector2(a, b)), 20);
    const sm = new THREE.MeshStandardMaterial({ color: 0xf5ead8, roughness: 0.8 });
    const dm = new THREE.MeshStandardMaterial({ color: 0xfffaf0, roughness: 0.6 });
    const want: [number, number, number][] = [[-46, -18, 0.92], [-60, -12, 0.78], [-64, -30, 0.55], [20, -46, 0.5], [-20, 38, 0.93]];
    want.forEach(([x0, z0, hue], i) => {
      let x = x0;
      let z = z0;
      for (let k = 0; k < 40 && (blocked(x, z, ter.at(x, z), 1.5) || ter.slope(x, z) > 0.35); k++) (x = x0 + Math.cos(k * 2.4) * k * 0.25), (z = z0 + Math.sin(k * 2.4) * k * 0.25);
      const y = ter.at(x, z);
      const g = new THREE.Group();
      g.position.set(x, y, z);
      scene.add(g);
      const c = new THREE.Color().setHSL(hue, 0.75, 0.56);
      this.put(stem, sm, 0, 0, 0, g);
      this.put(cap, new THREE.MeshPhysicalMaterial({ color: c, roughness: 0.35, clearcoat: 0.7, emissive: c, emissiveIntensity: 0.22, side: THREE.DoubleSide }), 0, 0, 0, g);
      for (let k = 0; k < 7; k++) {
        const a = k * 2.4 + i;
        const d = 0.25 + (k % 3) * 0.3;
        const o = this.put(new THREE.SphereGeometry(0.12, 12, 8), dm, Math.cos(a) * d, 0.95 - d * d * 0.27, Math.sin(a) * d, g, false);
        o.scale.y = 0.35;
      }
      solid(x, z, 1.05, y + 0.95);
      this.pads.push({ g, x, z, top: y + 0.95, hit: -9 });
    });
  }
  /** Приземлились на гриб: скорость, с которой он подбросит. */
  bounce(p: Who): number {
    for (const b of this.pads)
      if (Math.hypot(p.x - b.x, p.z - b.z) < 1.15 && Math.abs(p.y - b.top) < 0.25) {
        b.hit = this.T;
        sfx.boing();
        return 15.5;
      }
    return 0;
  }

  /* ---------- музыкальные плитки вокруг Древа ---------- */
  private makeTiles() {
    const g = new THREE.CylinderGeometry(0.78, 0.84, 0.1, 6);
    NOTES.forEach((_, i) => {
      const a = 0.42 + (i / 7) * 2.3;
      const x = Math.cos(a) * 7;
      const z = Math.sin(a) * 7;
      const c = new THREE.Color().setHSL(i / 8.5, 0.85, 0.6);
      const m = new THREE.MeshPhysicalMaterial({ color: c, emissive: c, emissiveIntensity: 0.25, roughness: 0.2, clearcoat: 1 });
      this.put(g, m, x, 3.06, z).rotation.y = -a;
      this.tiles.push({ m, x, z, glow: 0, on: new Set() });
    });
  }

  /* ---------- мяч и ворота ---------- */
  private makeBall() {
    const g = new THREE.SphereGeometry(0.5, 32, 20);
    const p = g.getAttribute("position");
    const col = new Float32Array(p.count * 3);
    const pal = [0xff5f7e, 0xffffff, 0x4dc9ff, 0xffffff, 0xffd23f, 0xffffff].map((c) => new THREE.Color(c));
    for (let i = 0; i < p.count; i++) {
      const a = (Math.atan2(p.getZ(i), p.getX(i)) / 6.2832 + 1) % 1;
      col.set((Math.abs(p.getY(i)) > 0.44 ? pal[1] : pal[Math.floor(a * 6 + 1e-4) % 6]).toArray(), i * 3);
    }
    g.setAttribute("color", new THREE.BufferAttribute(col, 3));
    this.ball = this.put(g, new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.25, clearcoat: 1 }), 0, 0, 0);
    this.resetBall();
    const wood = new THREE.MeshStandardMaterial({ color: 0xfff2dc, roughness: 0.6 });
    const y = this.h.ter.at(GOAL.x, GOAL.z);
    const f = new THREE.Group();
    f.position.set(GOAL.x, y, GOAL.z);
    f.rotation.y = -Math.PI / 2;
    this.h.scene.add(f);
    for (const d of [-1, 1]) {
      this.put(new THREE.CylinderGeometry(0.09, 0.09, 2.6, 12), wood, 1.9 * d, 0.9, 0, f);
      this.h.solid(GOAL.x, GOAL.z + 1.9 * d, 0.14, y + 2.2);
    }
    this.put(new THREE.CylinderGeometry(0.09, 0.09, 3.98, 12), wood, 0, 2.2, 0, f).rotation.z = Math.PI / 2;
    const cv = document.createElement("canvas");
    cv.width = cv.height = 64;
    const k = cv.getContext("2d")!;
    k.strokeStyle = "rgba(255,255,255,.95)";
    k.lineWidth = 7;
    k.strokeRect(0, 0, 64, 64);
    const tex = new THREE.CanvasTexture(cv);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(13, 9);
    const net = new THREE.PlaneGeometry(3.8, 2.7, 12, 8);
    const q = net.getAttribute("position");
    for (let i = 0; i < q.count; i++) q.setZ(i, -0.25 - (1.35 - q.getY(i)) * 0.38);
    this.put(net, new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: 0.75, side: THREE.DoubleSide, alphaTest: 0.25 }), 0, 0.88, 0, f, false);
  }
  private resetBall() {
    this.bp.set(BALL.x, this.h.ter.at(BALL.x, BALL.z) + 2.5, BALL.z);
    this.bv.set(0, 0, 0);
  }

  /* ---------- забег ---------- */
  private makeRace() {
    const { ter, blocked, scene } = this.h;
    this.gates = RACE.map(([x0, z0]) => {
      let x = x0;
      let z = z0;
      for (let k = 0; k < 90 && (ter.at(x, z) < 0.5 || ter.slope(x, z) > 0.5 || blocked(x, z, ter.at(x, z), 1.2)); k++) (x = x0 + Math.cos(k * 2.4) * k * 0.12), (z = z0 + Math.sin(k * 2.4) * k * 0.12);
      return new THREE.Vector3(x, ter.at(x, z), z);
    });
    const glow = (c: number, o = 1) => new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: o, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false });
    const g = (this.gate = new THREE.Group());
    this.put(new THREE.TorusGeometry(1.5, 0.09, 12, 48), new THREE.MeshBasicMaterial({ color: 0xffb52e, fog: false }), 0, 1.45, 0, g, false);
    this.put(new THREE.TorusGeometry(1.5, 0.22, 10, 48), glow(0xff8a3d, 0.28), 0, 1.45, 0, g, false);
    const beam = new THREE.CylinderGeometry(0.5, 0.9, 26, 20, 1, true);
    this.put(beam, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, vertexShader: "varying float v; void main(){ v = uv.y; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }", fragmentShader: "varying float v; void main(){ gl_FragColor = vec4(1.0,0.72,0.3,pow(1.0-v,2.0)*0.2); }" }), 0, 13, 0, g, false);
    g.visible = false;
    scene.add(g);
    // стартовая арка с флажками
    const a = new THREE.Group();
    a.position.set(START.x, ter.at(START.x, START.z), START.z);
    a.rotation.y = 0.75;
    scene.add(a);
    const wood = new THREE.MeshStandardMaterial({ color: 0x8a5a3a, roughness: 0.8 });
    for (const d of [-1, 1]) {
      this.put(new THREE.CylinderGeometry(0.09, 0.12, 3.4, 10), wood, 1.7 * d, 1.4, 0, a);
      const w = a.localToWorld(new THREE.Vector3(1.7 * d, 0, 0));
      this.h.solid(w.x, w.z, 0.18);
    }
    const cloth = new THREE.PlaneGeometry(3.4, 0.62, 16, 1);
    const p = cloth.getAttribute("position");
    for (let i = 0; i < p.count; i++) p.setY(i, p.getY(i) - 0.16 * (1 - (p.getX(i) / 1.7) ** 2));
    const cv = document.createElement("canvas");
    cv.width = 512;
    cv.height = 96;
    const k = cv.getContext("2d")!;
    k.fillStyle = "#ff8a3d";
    k.fillRect(0, 0, 512, 96);
    for (let i = 0; i < 32; i++) for (const r of [0, 1]) if ((i + r) % 2) (k.fillStyle = "#fff"), k.fillRect(i * 16, r ? 80 : 0, 16, 16);
    k.fillStyle = "#fff";
    k.font = "900 46px Unbounded, sans-serif";
    k.textAlign = "center";
    k.fillText("ЗАБЕГ", 256, 65);
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    // две стороны, чтобы надпись читалась и спереди, и сзади
    const cm = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.8 });
    this.put(cloth, cm, 0, 2.85, 0.01, a);
    this.put(cloth, cm, 0, 2.85, -0.01, a).rotation.y = Math.PI;
  }
  startRace() {
    this.race = { t: 0, at: 0 };
    this.raceShown = 0;
    this.ev.onRace({ t: 0, at: 0, of: this.gates.length });
    this.showGate();
    sfx.level();
  }
  stopRace() {
    if (!this.race) return;
    this.race = null;
    this.gate.visible = false;
    this.ev.onRace(null);
  }
  /** Следующий огонёк для карты. */
  target = () => (this.race ? this.gates[this.race.at] : null);
  private showGate() {
    const r = this.race!;
    const p = this.gates[r.at];
    const n = this.gates[r.at - 1] ?? new THREE.Vector3(START.x, 0, START.z);
    this.gate.visible = true;
    this.gate.position.copy(p);
    this.gate.rotation.y = Math.atan2(p.x - n.x, p.z - n.z);
  }

  /* ---------- удочка ---------- */
  private makeFishing() {
    const rod = (this.rod = new THREE.Group());
    const st = new THREE.CylinderGeometry(0.012, 0.03, 2.1, 8);
    st.translate(0, 1.05, 0);
    this.put(st, new THREE.MeshStandardMaterial({ color: 0x9a6a3c, roughness: 0.6 }), 0, 0, 0, rod);
    rod.rotation.x = 0.95;
    rod.position.set(0.42, 0.45, 0.3);
    rod.visible = false;
    const b = (this.bob = new THREE.Group());
    this.put(new THREE.SphereGeometry(0.11, 16, 10, 0, 7, 0, Math.PI / 2), new THREE.MeshPhysicalMaterial({ color: 0xff4d5e, roughness: 0.2, clearcoat: 1 }), 0, 0, 0, b, false);
    this.put(new THREE.SphereGeometry(0.11, 16, 10, 0, 7, Math.PI / 2, Math.PI / 2), new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.3 }), 0, 0, 0, b, false);
    b.visible = false;
    this.h.scene.add(b);
    const lg = new THREE.BufferGeometry();
    lg.setAttribute("position", new THREE.BufferAttribute(new Float32Array(13 * 3), 3));
    this.cord = new THREE.Line(lg, new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.6 }));
    this.cord.frustumCulled = false;
    this.cord.visible = false;
    this.h.scene.add(this.cord);
  }
  get isFishing() {
    return !!this.fishing;
  }
  startFishing(body: THREE.Object3D, p: Who) {
    p.x = DOCK.x;
    p.z = DOCK.z;
    p.yaw = Math.atan2(LAKE.x - p.x, LAKE.z - p.z);
    body.add(this.rod);
    const d = 3.4 + Math.random() * 1.2;
    this.bob.position.set(p.x + Math.sin(p.yaw) * d, 0, p.z + Math.cos(p.yaw) * d);
    this.rod.visible = this.bob.visible = this.cord.visible = true;
    // в дождь клюёт чаще
    this.fishing = { s: "wait", till: this.T + (2 + Math.random() * 5) * (1 - this.weather.rain * 0.4) };
    this.h.puff(this.bob.position.x, 0, this.bob.position.z, 4, 0.8);
    sfx.whoosh();
    this.ev.onFishing("wait");
  }
  /** Подсечь: поймаем, только если уже клюёт. */
  hook() {
    if (!this.fishing) return;
    const hit = this.fishing.s === "bite";
    const b = this.bob.position;
    this.h.puff(b.x, 0, b.z, hit ? 12 : 4, 1.6);
    this.stopFishing();
    this.ev.onCatch(hit ? rollFish(this.night, this.weather.rain > 0.4) : null);
  }
  stopFishing() {
    if (!this.fishing) return;
    this.fishing = null;
    this.rod.visible = this.bob.visible = this.cord.visible = false;
    this.ev.onFishing(null);
  }

  /* ---------- кадр ---------- */
  step(T: number, dt: number, me: Who, vel: { x: number; z: number }, all: Iterable<{ id: string; pose: { x: number; y: number; z: number } }>) {
    this.T = T;
    const { ter, sh } = this.h;
    const W = (this.weather = this.fixed ?? weatherAt(Date.now()));
    this.rainK.value = W.rain;
    for (const o of this.rainObj) o.visible = W.rain > 0.01;
    this.uC.value.set(me.x, me.y, me.z);
    const day = Math.max(0, 1 - sh.uNight.value * 1.4) * (1 - W.rain);
    this.dayK.value += (day - this.dayK.value) * Math.min(1, dt * 0.8);
    for (const o of this.flutter) o.visible = this.dayK.value > 0.03;

    // рыба выпрыгивает из озера
    const L = this.leapFrom;
    if (L.t < 0 && T > this.leapAt) {
      this.leapAt = T + 3 + Math.random() * 6;
      const a = Math.random() * 6.28;
      const d = 2 + Math.random() * 7;
      const x = LAKE.x + Math.cos(a) * d;
      const z = LAKE.z + Math.sin(a) * d;
      if (Math.hypot(me.x - x, me.z - z) < 45 && ter.at(x, z) < -0.7) {
        Object.assign(L, { x, z, a: Math.random() * 6.28, t: 0 });
        this.h.puff(x, 0, z, 5, 1.2);
      }
    }
    if (L.t >= 0) {
      L.t += dt / 0.95;
      const k = L.t;
      this.leap.visible = k < 1;
      this.leap.position.set(L.x + Math.sin(L.a) * k * 1.8, -0.2 + Math.sin(k * Math.PI) * 1.25, L.z + Math.cos(L.a) * k * 1.8);
      this.leap.rotation.set((k - 0.5) * 2.2, L.a, Math.sin(T * 25) * 0.12, "YXZ");
      if (k >= 1) this.h.puff(this.leap.position.x, 0, this.leap.position.z, 8, 1.4), (L.t = -1);
    }

    this.stepWhale(T, dt, me);
    this.stepStar(T, dt, me);
    this.stepCrabs(T, dt, me);

    for (const b of this.pads) {
      const t = T - b.hit;
      const k = t < 1.2 ? Math.exp(-t * 4) * Math.cos(t * 20) * 0.35 : Math.sin(T * 1.7 + b.x) * 0.02;
      b.g.scale.set(1 + k * 0.5, 1 - k, 1 + k * 0.5);
    }
    for (let i = 0; i < this.tiles.length; i++) {
      const o = this.tiles[i];
      for (const u of all) {
        const on = Math.hypot(u.pose.x - o.x, u.pose.z - o.z) < 0.85 && Math.abs(u.pose.y - 3.05) < 0.3;
        if (on && !o.on.has(u.id)) {
          o.on.add(u.id);
          o.glow = 1;
          const d = Math.hypot(u.pose.x - me.x, u.pose.z - me.z);
          if (d < 24) sfx.note(NOTES[i], 0.13 * (1 - d / 26));
          this.h.poof(o.x, 3.4, o.z, o.m.color.getHex());
        } else if (!on) o.on.delete(u.id);
      }
      o.glow *= Math.exp(-dt * 2.2);
      o.m.emissiveIntensity = 0.22 + sh.uNight.value * 0.5 + o.glow * 2.6;
    }
    this.stepBall(dt, me, vel);
    this.stepRace(T, dt, me);
    this.stepFishing(T);
  }
  private stepWhale(T: number, dt: number, me: Who) {
    const w = this.whale;
    if (this.whaleT < 0) {
      if (T < this.whaleAt) return;
      this.whaleAt = T + 45 + Math.random() * 40;
      // кит показывается тому, кто вышел к морю
      const r = Math.hypot(me.x, me.z);
      if (r < 62) return void (this.whaleAt = T + 6);
      const a = Math.atan2(me.z, me.x) + (Math.random() - 0.5) * 0.5;
      const R = 142;
      w.position.set(Math.cos(a) * R, -7, Math.sin(a) * R);
      w.rotation.set(0, -a + (Math.random() < 0.5 ? 0 : Math.PI), 0, "YXZ");
      this.whaleT = 0;
      this.h.puff(w.position.x, 0.2, w.position.z, 14, 5);
      this.ev.onWhale();
    }
    const k = (this.whaleT += dt / 4.6);
    w.visible = k < 1;
    w.position.y = -6 + Math.sin(Math.min(1, k) * Math.PI) * 10.5;
    const f = 7.5 * dt;
    w.position.x += Math.sin(w.rotation.y) * f;
    w.position.z += Math.cos(w.rotation.y) * f;
    w.rotation.x = -0.95 + k * 1.9;
    w.rotation.z = Math.sin(k * 5) * 0.35;
    if (k > 0.12 && k < 0.3 && Math.random() < dt * 14) this.h.puff(w.position.x, 0.4, w.position.z, 6, 5);
    if (k >= 0.86 && k - dt / 4.6 < 0.86) for (let i = 0; i < 4; i++) this.h.puff(w.position.x + (Math.random() - 0.5) * 7, 0.3, w.position.z + (Math.random() - 0.5) * 7, 10, 7);
    if (k >= 1) this.whaleT = -1;
  }
  private stepStar(T: number, dt: number, me: Who) {
    const s = this.star;
    if (this.starT < 0) {
      if (T < this.starAt) return;
      this.starAt = T + 5 + Math.random() * 12;
      if (this.h.sh.uNight.value < 0.8 || this.weather.rain > 0.3) return;
      const a = Math.random() * 6.28;
      const n = new THREE.Vector3(Math.cos(a), 0.45 + Math.random() * 0.3, Math.sin(a)).normalize();
      s.position.set(me.x, me.y, me.z).addScaledVector(n, 190);
      s.lookAt(me.x, me.y, me.z);
      s.rotateZ((Math.random() < 0.5 ? -0.5 : Math.PI + 0.5) + (Math.random() - 0.5) * 0.4);
      this.starT = 0;
    }
    const k = (this.starT += dt / 0.8);
    s.visible = k < 1;
    s.translateX(dt * 95);
    (s.material as THREE.ShaderMaterial).uniforms.a.value = Math.sin(Math.min(1, k) * Math.PI);
    if (k >= 1) this.starT = -1;
  }
  private stepCrabs(T: number, dt: number, me: Who) {
    if (Math.hypot(me.x - ZONES[6].x, me.z - ZONES[6].z) > 75) return;
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const e = new THREE.Euler();
    this.crab.forEach((c, i) => {
      const dx = c.x - me.x;
      const dz = c.z - me.z;
      const d = Math.hypot(dx, dz);
      let sp = 0;
      if (d < 3 && Math.abs(me.y - this.h.ter.at(c.x, c.z)) < 2) {
        // краб удирает боком
        const want = Math.atan2(dx, dz) - Math.PI / 2;
        c.a += Math.atan2(Math.sin(want - c.a), Math.cos(want - c.a)) * Math.min(1, dt * 9);
        c.dir = 1;
        sp = 4.2;
      } else if (c.go > 0) (c.go -= dt), (sp = 0.7);
      else if (Math.random() < dt * 0.4) {
        c.go = 0.6 + Math.random() * 1.4;
        const back = Math.hypot(c.x - c.hx, c.z - c.hz) > 7;
        c.a = back ? Math.atan2(c.hx - c.x, c.hz - c.z) - Math.PI / 2 : Math.random() * 6.28;
      }
      const nx = c.x + Math.sin(c.a + Math.PI / 2) * sp * dt * c.dir;
      const nz = c.z + Math.cos(c.a + Math.PI / 2) * sp * dt * c.dir;
      const y = this.h.ter.at(nx, nz);
      if (y > 0.05 && y < 2.4) (c.x = nx), (c.z = nz);
      const run = sp > 0 ? 1 : 0;
      e.set(0, c.a, Math.sin(T * (sp > 2 ? 34 : 18) + i) * 0.13 * run, "YXZ");
      m.compose(new THREE.Vector3(c.x, this.h.ter.at(c.x, c.z) + Math.abs(Math.sin(T * 17 + i)) * 0.04 * run, c.z), q.setFromEuler(e), new THREE.Vector3().setScalar(0.9 + (i % 3) * 0.15));
      this.crabs.setMatrixAt(i, m);
    });
    this.crabs.instanceMatrix.needsUpdate = true;
  }
  private stepBall(dt: number, me: Who, vel: { x: number; z: number }) {
    const p = this.bp;
    const v = this.bv;
    if (Math.hypot(me.x - p.x, me.z - p.z) > 70) return;
    const { ter } = this.h;
    v.y -= 16 * dt;
    const g = Math.max(ter.at(p.x, p.z), -0.15) + 0.5;
    const before = p.clone();
    p.addScaledVector(v, dt);
    if (p.y < g) {
      p.y = g;
      const e = 0.6;
      const nx = (ter.at(p.x - e, p.z) - ter.at(p.x + e, p.z)) / (2 * e);
      const nz = (ter.at(p.x, p.z - e) - ter.at(p.x, p.z + e)) / (2 * e);
      v.x += nx * 7 * dt;
      v.z += nz * 7 * dt;
      v.y = v.y < -1.6 ? -v.y * 0.58 : 0;
      const f = Math.exp(-dt * (Math.hypot(v.x, v.z) < 0.6 ? 3.5 : 0.75));
      v.x *= f;
      v.z *= f;
    }
    const dx = p.x - me.x;
    const dz = p.z - me.z;
    const d = Math.hypot(dx, dz) || 0.01;
    if (d < 0.95 && p.y - me.y < 1.6 && p.y - me.y > -0.6) {
      const hit = Math.max(0, (vel.x * dx + vel.z * dz) / d);
      p.x = me.x + (dx / d) * 0.95;
      p.z = me.z + (dz / d) * 0.95;
      if (hit > 0.5) {
        v.x = (dx / d) * hit * 1.35 + vel.x * 0.25;
        v.z = (dz / d) * hit * 1.35 + vel.z * 0.25;
        v.y = Math.max(v.y, 1 + hit * 0.45);
        if (hit > 2) sfx.kick();
      }
    }
    if (this.h.blocked(p.x, p.z, p.y - 0.3, 0.45)) {
      p.x = before.x;
      p.z = before.z;
      v.x *= -0.6;
      v.z *= -0.6;
    }
    if (before.x < GOAL.x && p.x >= GOAL.x && Math.abs(p.z - GOAL.z) < 1.75 && p.y < ter.at(GOAL.x, GOAL.z) + 2.1) {
      this.h.poof(p.x, p.y + 0.6, p.z, 0xffd23f);
      this.h.poof(p.x, p.y + 1.2, p.z, 0x5ef2ff);
      this.ev.onGoal();
      this.resetBall();
    } else if (Math.hypot(p.x - BALL.x, p.z - BALL.z) > 42 || ter.at(p.x, p.z) < -1.6) this.resetBall();
    this.ball.position.copy(p);
    const s = Math.hypot(v.x, v.z);
    if (s > 0.05) this.ball.rotateOnWorldAxis(new THREE.Vector3(v.z / s, 0, -v.x / s), (s * dt) / 0.5);
  }
  private stepRace(T: number, dt: number, me: Who) {
    const r = this.race;
    if (!r) return;
    r.t += dt;
    const p = this.gates[r.at];
    this.gate.scale.setScalar(1 + Math.sin(T * 5) * 0.04);
    if (Math.hypot(me.x - p.x, me.z - p.z) < 2.3 && Math.abs(me.y - p.y) < 3.5) {
      this.h.poof(p.x, p.y + 1.4, p.z, 0xffc24a);
      sfx.catch(r.at);
      if (++r.at >= this.gates.length) {
        const t = r.t;
        this.race = null;
        this.gate.visible = false;
        this.ev.onRace(null, t);
        return;
      }
      this.showGate();
      this.raceShown = 0;
    }
    if (r.t > 150) return this.stopRace();
    if (r.t - this.raceShown > 0.1) {
      this.raceShown = r.t;
      this.ev.onRace({ t: r.t, at: r.at, of: this.gates.length });
    }
  }
  private stepFishing(T: number) {
    const f = this.fishing;
    if (!f) return;
    if (Math.hypot(this.uC.value.x - DOCK.x, this.uC.value.z - DOCK.z) > 1.5) return this.stopFishing();
    if (T > f.till) {
      if (f.s === "wait") {
        f.s = "bite";
        f.till = T + 1.3;
        sfx.bite();
        this.h.puff(this.bob.position.x, 0, this.bob.position.z, 8, 1.2);
        this.ev.onFishing("bite");
      } else {
        this.stopFishing();
        this.ev.onCatch(null);
        return;
      }
    }
    this.bob.position.y = f.s === "bite" ? -0.12 + Math.sin(T * 30) * 0.07 : Math.sin(T * 2.4) * 0.03 + 0.02;
    this.bob.rotation.z = Math.sin(T * 1.9) * 0.15;
    this.rod.rotation.x = 0.95 + (f.s === "bite" ? 0.18 + Math.sin(T * 26) * 0.05 : Math.sin(T * 1.3) * 0.03);
    const a = this.rod.localToWorld(new THREE.Vector3(0, 2.1, 0));
    const b = this.bob.position;
    const p = this.cord.geometry.getAttribute("position") as THREE.BufferAttribute;
    for (let i = 0; i <= 12; i++) {
      const k = i / 12;
      p.setXYZ(i, a.x + (b.x - a.x) * k, a.y + (b.y + 0.1 - a.y) * k - Math.sin(k * Math.PI) * (f.s === "bite" ? 0.05 : 0.35), a.z + (b.z - a.z) * k);
    }
    p.needsUpdate = true;
  }
}
