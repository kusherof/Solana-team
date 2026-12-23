// Открытый мир Glimmo: остров, по которому питомец бегает, прыгает и встречает других игроков.
// Здесь сцена, управление, камера, столкновения и сбор находок. Сеть — в net.ts, интерфейс — в World.tsx.
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { ShaderPass } from "three/examples/jsm/postprocessing/ShaderPass.js";
import { Emote, Pet3D, buildPet3D } from "./pet3d";
import { Outfit } from "./extras";
import { Governor, Pace, fitRatio, resting } from "./perf";
import { Paths, Point } from "./route";
import { Settings, onSettings, settings } from "./settings";
import { envFor, resizeShadow, warmUp } from "./studio";
import { IslandLife, LifeEvents, Weather } from "./life";
import {
  Daylight, GLNOISE, SIZE, SKY, Shared, Spot, TREES, Terrain, ZONES, ZoneId, branch, crystalGeo, daylight, flowerGeo, glowInstanced, leafMaterial, makeGrass, makeMotes, makeShared,
  makeSky, makeWater, mushroomCapMap, mushroomGeo, noise, pathDist, rng, rockGeo, scatter, sstep,
} from "./nature";

export type Avatar = { name: string; dna: number[]; stage: number; form: number; outfit?: Outfit };
export type NearKind = "player" | "portal" | "chest" | "fire" | "shop" | "npc" | "fish" | "race";
export type Near = { kind: NearKind; id: string; label: string } | null;
export type WorldEvents = LifeEvents & {
  onZone: (z: ZoneId) => void;
  onShard: () => void;
  onRelic: (id: number) => void;
  onNear: (n: Near) => void;
  onAct: (n: NonNullable<Near>) => void;
  onReady: () => void;
  /** дошли до метки с карты; up — цель выше, дальше нужно прыгать */
  onArrive: (t: Target, up: boolean) => void;
};
/** Место на карте: куда можно дойти или перенестись. */
export type Place = { id: string; kind: NearKind | "zone" | "ball"; label: string; x: number; z: number; /** куда на самом деле идти: середина озера или вершина островов не подойдут */ to: Point };
export type Target = { x: number; z: number; label: string; icon: string; /** цель выше земли: добежать можно только до via */ y?: number; via?: Point };
/** Удобное место для прихода в каждую зону. */
const ENTRY: Record<ZoneId, [number, number]> = { plaza: [2, 19], forest: [-46, -14], crystal: [44, -40], lake: [32, 27], sakura: [-34, 38], sky: [8, -60], beach: [4, 84] };
export type Pose = { x: number; y: number; z: number; yaw: number; speed: number; air: boolean };
type Unit = {
  id: string;
  pet: Pet3D;
  g: THREE.Group;
  pose: Pose;
  /** куда плавно двигаемся: сеть или прогулка жителя */
  to: Pose;
  tag: HTMLDivElement;
  bubble: HTMLDivElement;
  bubbleTill: number;
  kind: "me" | "player" | "npc" | "mate";
  walk?: { zone: ZoneId; wait: number; tx: number; tz: number; stuck: number };
  shadow: THREE.Mesh;
  /** пружина: приседает при приземлении и вытягивается в прыжке */
  /** скорость по последним двум точкам: между пакетами игрок движется, а не прыгает */
  nv: { x: number; z: number; t: number };
  sq: number;
  base: number;
  sqv: number;
  wasAir: boolean;
  lastYaw: number; lastY: number; vy: number; wet: number; look: [number, number] | null; lookAt: number;
  step: number;
};
/** hover — камера сама идёт за курсором; drag — только с зажатой кнопкой */

/** Лучи солнца сквозь листву, лёгкая виньетка и цвет кадра. */
const GRADE = {
  uniforms: { tDiffuse: { value: null }, uS: { value: new THREE.Vector2(0.5, 0.5) }, uK: { value: 0 }, uC: { value: new THREE.Color(1, 0.8, 0.6) } },
  vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
  fragmentShader: `varying vec2 vUv; uniform sampler2D tDiffuse; uniform vec2 uS; uniform float uK; uniform vec3 uC;
    float ign(vec2 p){ return fract(52.9829189*fract(dot(p, vec2(0.06711056,0.00583715)))); }
    void main(){ vec4 t = texture2D(tDiffuse, vUv); vec3 c = clamp(t.rgb, 0.0, 24.0);
      if(uK > 0.01){ vec2 d = (uS-vUv)/16.0*0.85; vec2 p = vUv + d*ign(gl_FragCoord.xy); float s = 0.0, w = 1.0;
        for(int i=0;i<16;i++){ vec3 q = clamp(texture2D(tDiffuse, clamp(p,0.001,0.999)).rgb, 0.0, 24.0); s += smoothstep(0.85,1.5,dot(q,vec3(0.3,0.5,0.2)))*w; w *= 0.93; p += d; }
        c += uC*s*0.045*uK; }
      float l = dot(c, vec3(0.3,0.55,0.15)); c = mix(vec3(l), c, 1.08);
      c *= mix(vec3(0.95,0.96,1.06), vec3(1.03,1.01,0.96), smoothstep(0.05,0.7,l));
      vec2 q = vUv-0.5; c *= 1.0-dot(q,q)*0.42;
      gl_FragColor = vec4(c, 1.0); }`,
};

/** Где спрятаны золотые Глиммы. */
export const RELICS: { x: number; z: number; y?: number; hint: string }[] = [
  { x: -17.5, z: -19, hint: "за домиками на площади" },
  { x: -74, z: -30, hint: "в глубине леса светлячков" },
  { x: 62, z: -60, hint: "на вершине кристальных холмов" },
  { x: 63, z: 57, hint: "на дальнем берегу озера" },
  { x: -61, z: 60, hint: "за последней сакурой" },
  { x: SKY[5].x, z: SKY[5].z, y: SKY[5].y, hint: "на полпути к небу" },
  { x: 22, z: 92, hint: "в песке у моря" },
  { x: 84, z: -4, hint: "на восточном мысу" },
];
export const SHARDS = 46;
const SPAWN = { x: 2, z: 19 };
const GRAV = 22;

let dotTex: THREE.CanvasTexture | null = null;
/** Мягкая круглая искра вместо квадратной точки. */
function dotMap() {
  if (dotTex) return dotTex;
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = c.getContext("2d")!;
  const k = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  k.addColorStop(0, "#fff");
  k.addColorStop(0.35, "rgba(255,255,255,.7)");
  k.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = k;
  g.fillRect(0, 0, 64, 64);
  return (dotTex = new THREE.CanvasTexture(c));
}
export class World3D {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(52, 1, 0.1, 460);
  private composer: EffectComposer | null = null;
  private bloom: UnrealBloomPass | null = null;
  private grade: ShaderPass | null = null;
  private sh: Shared = makeShared();
  private ter: Terrain;
  private sky: ReturnType<typeof makeSky>;
  private water: ReturnType<typeof makeWater>;
  private grass: ReturnType<typeof makeGrass>;
  private flies: ReturnType<typeof makeMotes>;
  private petals: ReturnType<typeof makeMotes>;
  private sun = new THREE.DirectionalLight(0xffffff, 2);
  private hemi = new THREE.HemisphereLight(0xffffff, 0x444444, 1);
  private fireLight = new THREE.PointLight(0xff8a3d, 0, 18, 1.6);
  private solids = new Map<number, { x: number; z: number; r: number; top: number }[]>();
  private units = new Map<string, Unit>();
  private me!: Unit;
  private overlay: HTMLDivElement;
  private raf = 0;
  private last = 0;
  private T = 0;
  private keys = new Set<string>();
  private joy = { x: 0, y: 0 };
  private runHeld = false;
  private vx = 0;
  private vz = 0;
  private vy = 0;
  /** прыжок засчитывается и чуть раньше касания земли, и сразу после края */
  private jumpAsked = -9;
  private leftGround = -9;
  private goal: { x: number; z: number; stuck: number; far?: boolean; best?: number } | null = null;
  private marker!: THREE.Mesh;
  /** метка с карты: столб света в мире и стрелка на экране */
  private target: Target | null = null;
  private beacon!: THREE.Mesh;
  private arrow!: HTMLDivElement;
  private paths: Paths | null = null;
  /** точки пути, которые остались после текущей goal */
  private route: Point[] = [];
  private tries = 0;
  private yawV = 0;
  private distTo2 = 7;
  private camD = 7;
  private dip = 0;
  private idle = 0;
  private pads = { a: false, x: false };
  private ctl: Settings = settings();
  private unset = onSettings((s) => this.setControls(s));
  private puffs!: THREE.InstancedMesh;
  private puffList: { x: number; y: number; z: number; vx: number; vy: number; vz: number; t: number; life: number; s: number }[] = [];
  private puffI = 0;
  private jumps = 0;
  private grounded = true;
  private yaw = 0;
  private pitch = 0.3;
  private dist = 7;
  private camPos = new THREE.Vector3();
  private look = new THREE.Vector3();
  private drag: { id: number; x: number; y: number; moved: number; t: number } | null = null;
  private pinch = new Map<number, { x: number; y: number }>();
  private pinchD = 0;
  private zone: ZoneId | "" = "";
  private near: Near = null;
  private shards: { m: THREE.Object3D; x: number; y: number; z: number; back: number }[] = [];
  private relics: { m: THREE.Object3D; id: number; x: number; y: number; z: number }[] = [];
  private spinners: ((t: number) => void)[] = [];
  private windows: THREE.MeshStandardMaterial[] = [];
  private lampMat!: THREE.MeshPhysicalMaterial;
  private glowMats: { m: THREE.MeshPhysicalMaterial; day: number; night: number }[] = [];
  private spots: { kind: NearKind; id: string; label: string; x: number; z: number; r: number; y?: number }[] = [];
  private chestLid: THREE.Object3D | null = null;
  private chestOpen = false;
  private gov = new Governor((l) => this.ease(l));
  private level = this.gov.look;
  private pace = new Pace();
  private frameN = 0;
  private dead = false;
  private frustum = new THREE.Frustum();
  private mobile: boolean;
  private paused = false;
  life!: IslandLife;
  private ro: ResizeObserver;
  private sfxPoof: { m: THREE.Points; t0: number }[] = [];
  /** 0..1 — время суток; null — идёт само */
  dayFixed: number | null = null;
  private dayStart: number;

  constructor(private host: HTMLElement, me: Avatar, private ev: WorldEvents, opts: { mobile: boolean; relicsFound: number[]; chestOpen: boolean; day?: number }) {
    this.mobile = opts.mobile;
    this.dayStart = opts.day ?? 0.66;
    this.chestOpen = opts.chestOpen;
    const r = (this.renderer = new THREE.WebGLRenderer({ antialias: opts.mobile, powerPreference: "high-performance" }));
    r.setPixelRatio(this.ratio());
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFSoftShadowMap;
    r.toneMapping = THREE.NeutralToneMapping;
    r.domElement.className = "world-canvas";
    host.appendChild(r.domElement);
    this.overlay = document.createElement("div");
    this.overlay.className = "world-tags";
    host.appendChild(this.overlay);

    const s = this.scene;
    s.environment = envFor(r);
    s.environmentIntensity = 0.3;
    s.fog = new THREE.FogExp2(0xffffff, 0.007);
    this.ter = new Terrain(this.sh);
    this.sky = makeSky(this.sh);
    this.water = makeWater(this.sh, this.ter);
    this.grass = makeGrass(this.sh, this.ter, opts.mobile ? 16000 : 60000, opts.mobile ? 32 : 46);
    this.flies = makeMotes(this.sh, opts.mobile ? 60 : 130, 44, "fly");
    this.petals = makeMotes(this.sh, opts.mobile ? 90 : 220, 30, "petal");
    s.add(this.ter.mesh, this.sky.mesh, this.water.mesh, this.grass.mesh, this.flies.pts, this.petals.pts, this.hemi, this.sun, this.sun.target);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.setScalar(opts.mobile ? 1536 : 2048);
    const c = this.sun.shadow.camera;
    const R = this.R;
    c.left = c.bottom = -R;
    c.right = c.top = R;
    c.near = 1;
    c.far = 130;
    this.sun.shadow.bias = -0.0006;
    this.sun.shadow.normalBias = 0.05;
    this.plant();
    this.village();
    this.skyIslands();
    this.treasures(opts.relicsFound);
    this.groundAo();
    this.makeFx();
    this.life = new IslandLife(
      {
        scene: s,
        ter: this.ter,
        sh: this.sh,
        mobile: opts.mobile,
        solid: (x, z, k, top) => this.solid(x, z, k, top),
        blocked: (x, z, y, k) => this.blocked(x, z, y, k),
        puff: (x, y, z, n, k) => this.puff(x, y, z, n, k),
        poof: (x, y, z, k) => this.poof(x, y, z, k),
      },
      ev,
    );
    this.spots.push(...this.life.spots);

    this.me = this.spawn("me", me, "me", { x: SPAWN.x, z: SPAWN.z, yaw: Math.PI });
    this.yaw = 0;

    if (!opts.mobile) {
      const rt = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 });
      this.composer = new EffectComposer(r, rt);
      this.composer.addPass(new RenderPass(s, this.camera));
      this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.35, 0.6, 0.92);
      // одна сломанная точка (деление на ноль на некоторых видеокартах) размывалась бы свечением в чёрный квадрат
      const hp = this.bloom.materialHighPassFilter;
      hp.fragmentShader = hp.fragmentShader.replace("texture2D( tDiffuse, vUv )", "clamp(texture2D( tDiffuse, vUv ), 0.0, 24.0)");
      this.composer.addPass(this.bloom);
      this.composer.addPass((this.grade = new ShaderPass(GRADE)));
      this.composer.addPass(new OutputPass());
    }
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(host);
    this.resize();
    const el = r.domElement;
    el.addEventListener("pointerdown", this.onDown);
    el.addEventListener("pointermove", this.onMove);
    el.addEventListener("pointerup", this.onUp);
    el.addEventListener("pointercancel", this.onUp);
    el.addEventListener("pointerleave", this.onLeave);
    el.addEventListener("wheel", this.onWheel, { passive: false });
    el.addEventListener("contextmenu", this.noMenu);
    window.addEventListener("keydown", this.onKey);
    window.addEventListener("keyup", this.offKey);
    window.addEventListener("blur", this.clearKeys);
    this.step(0.016);
    this.camPos.copy(this.camera.position);
    // такие же искры потом появятся в игре: материал должен быть готов заранее
    const spare = new THREE.Points(new THREE.BufferGeometry(), new THREE.PointsMaterial({ size: 0.3, map: dotMap(), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    spare.visible = false;
    s.add(spare);
    void this.open();
  }
  /** Все материалы готовятся под экраном загрузки, а не рывками во время прогулки. */
  private async open() {
    // даём войти жителям и напарнику: их добавляют сразу после создания мира
    await new Promise((ok) => setTimeout(ok, 0));
    if (this.dead) return;
    this.ease(this.level);
    const r = this.renderer;
    r.setRenderTarget(this.composer?.renderTarget1 ?? null);
    const ready = warmUp(r, this.scene, this.camera);
    r.setRenderTarget(null);
    await ready;
    if (this.dead) return;
    this.loop(performance.now());
    requestAnimationFrame(() => this.dead || this.ev.onReady());
  }

  private ratio() {
    const high = this.ctl.quality === "high";
    const top = this.mobile ? 1.5 : high ? 2 : 1.5;
    return fitRatio(this.host.clientWidth, this.host.clientHeight, top, high ? 4 : 2.1) * [1, 1, 0.9, 0.8, 0.66][this.level];
  }
  /** Ступени упрощения: сначала незаметное (трава вдали, сглаживание), потом лучи и свечение, в конце чёткость. */
  private ease(l: number) {
    this.level = l;
    if (this.bloom) this.bloom.enabled = l < 3 && this.ctl.glow;
    if (this.grade) this.grade.enabled = l < 4;
    const g = this.grass.mesh.geometry as THREE.InstancedBufferGeometry;
    // травы меньше, но рядом с питомцем она такая же густая: сжимается только круг, где она растёт
    const k = [1, 0.84, 0.72, 0.6, 0.48][l];
    g.instanceCount = Math.round(g.getAttribute("off").count * k * k * this.ctl.grass);
    this.grass.mesh.visible = this.ctl.grass > 0;
    this.sun.castShadow = this.ctl.shadows;
    this.grass.u.uSpan.value = k;
    resizeShadow(this.sun, l < 2 ? (this.mobile ? 1536 : 2048) : 1024);
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.shadowMap.needsUpdate = true;
    for (const t of this.composer ? [this.composer.renderTarget1, this.composer.renderTarget2] : []) {
      const n = l < 1 ? 4 : 2;
      if (t.samples !== n) (t.samples = n), t.dispose();
    }
    this.resize();
  }
  private get R() {
    return this.mobile ? 18 : 25;
  }
  /** Игрок поменял настройки: управление действует сразу, картинка перестраивается, только если нужно. */
  private setControls(c: Settings) {
    const o = this.ctl;
    this.ctl = c;
    if (this.dead || (o.quality === c.quality && o.shadows === c.shadows && o.glow === c.glow && o.grass === c.grass)) return;
    this.gov.rest();
    this.ease(this.gov.look);
  }
  private groundAo() {
    const seen = new Set<object>();
    const l: { x: number; z: number; r: number; k: number }[] = [];
    for (const c of this.solids.values())
      for (const s of c) {
        if (seen.has(s)) continue;
        seen.add(s);
        l.push({ x: s.x, z: s.z, r: s.r + 1.9, k: 0.5 });
      }
    this.ter.shade(l);
  }
  private makeFx() {
    // пыль из-под лап и брызги: один набор комочков на всё
    const g = new THREE.IcosahedronGeometry(1, 2);
    const pm = new THREE.MeshStandardMaterial({ roughness: 1, emissive: 0x3a4048, transparent: true, opacity: 0.5, depthWrite: false });
    // к краю пыль прозрачная, поэтому выглядит облачком, а не шариком
    pm.onBeforeCompile = (s) => {
      s.fragmentShader = s.fragmentShader.replace("#include <opaque_fragment>", "float soft = abs(dot(normalize(vNormal), normalize(vViewPosition))); diffuseColor.a *= soft*soft*soft;\n#include <opaque_fragment>");
    };
    this.puffs = new THREE.InstancedMesh(g, pm, 64);
    this.puffs.frustumCulled = false;
    this.puffs.count = 64;
    const z = new THREE.Matrix4().makeScale(0, 0, 0);
    for (let i = 0; i < 64; i++) this.puffs.setMatrixAt(i, z), this.puffs.setColorAt(i, new THREE.Color(1, 1, 1));
    const r = new THREE.RingGeometry(0.34, 0.46, 40);
    r.rotateX(-Math.PI / 2);
    this.marker = new THREE.Mesh(r, new THREE.MeshBasicMaterial({ color: 0xfff2c0, transparent: true, depthWrite: false }));
    this.marker.visible = false;
    // столб света над меткой: внизу ярче, вверху растворяется; источника света нет, поэтому нагрузки почти не даёт
    const bg = new THREE.CylinderGeometry(0.55, 0.55, 26, 20, 1, true);
    bg.translate(0, 13, 0);
    const at = bg.getAttribute("position");
    const cs = new Float32Array(at.count * 4);
    for (let i = 0; i < at.count; i++) {
      const k = Math.max(0, 1 - at.getY(i) / 26);
      cs.set([1, 0.5 + 0.3 * k, 0.35, k * k], i * 4);
    }
    bg.setAttribute("color", new THREE.BufferAttribute(cs, 4));
    this.beacon = new THREE.Mesh(bg, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.7, depthWrite: false, side: THREE.DoubleSide, fog: false }));
    this.beacon.visible = false;
    this.arrow = document.createElement("div");
    this.arrow.className = "w-target";
    this.arrow.hidden = true;
    this.arrow.append(document.createElement("i"), document.createElement("span"));
    this.overlay.append(this.arrow);
    this.scene.add(this.puffs, this.marker, this.beacon);
  }
  private puff(x: number, y: number, z: number, n: number, power: number) {
    const sea = (this.ter.at(x, z) < -0.05 || Math.hypot(x, z) > 120) && y < 0.5;
    // большая волна от кита — большие брызги
    const big = power > 3 ? power * 1.5 : 1;
    const path = pathDist(x, z) < 2.2 || Math.hypot(x, z) < 16;
    const c = new THREE.Color(sea ? 0xe6fbff : path ? 0xe2cdb0 : this.ter.at(x, z) < 1.6 ? 0xf0dcb4 : 0xcfe0a8);
    for (let i = 0; i < n; i++) {
      const a = Math.random() * 6.28;
      const k = (this.puffI = (this.puffI + 1) % 64);
      this.puffList[k] = { x: x + Math.cos(a) * 0.15, y: (sea ? 0 : y) + 0.06, z: z + Math.sin(a) * 0.15, vx: Math.cos(a) * power, vy: (sea ? 2.6 : 0.7) * (big > 1 ? 2.6 : 1) * (0.5 + Math.random() * 0.7), vz: Math.sin(a) * power, t: 0, life: (0.4 + Math.random() * 0.3) * (big > 1 ? 2.4 : 1), s: big * (sea ? 0.05 : 0.085) * (0.7 + Math.random() * 0.8) };
      this.puffs.setColorAt(k, c);
    }
    if (this.puffs.instanceColor) this.puffs.instanceColor.needsUpdate = true;
  }
  private runFx(dt: number) {
    const m = new THREE.Matrix4();
    for (let i = 0; i < 64; i++) {
      const p = this.puffList[i];
      if (!p || p.t >= p.life) continue;
      p.t += dt;
      const k = Math.min(1, p.t / p.life);
      p.x += p.vx * dt * (1 - k);
      p.z += p.vz * dt * (1 - k);
      p.y += p.vy * dt;
      p.vy -= (p.s < 0.09 ? 9 : 1.2) * dt;
      const s = p.s * Math.sin(Math.PI * Math.min(1, 0.18 + k * 0.82)) * (1 + k);
      m.makeScale(s, s, s).setPosition(p.x, p.y, p.z);
      this.puffs.setMatrixAt(i, k >= 1 ? m.makeScale(0, 0, 0) : m);
    }
    this.puffs.instanceMatrix.needsUpdate = true;
  }
  private noMenu = (e: Event) => e.preventDefault();

  /* ---------- наполнение ---------- */
  private solid(x: number, z: number, r: number, top = 99) {
    // сетка 8×8 метров, чтобы искать соседей быстро
    for (let i = Math.floor((x - r) / 8); i <= Math.floor((x + r) / 8); i++)
      for (let j = Math.floor((z - r) / 8); j <= Math.floor((z + r) / 8); j++) {
        const k = i * 1000 + j;
        (this.solids.get(k) ?? this.solids.set(k, []).get(k)!).push({ x, z, r, top });
      }
  }
  private inst(geo: THREE.BufferGeometry, mat: THREE.Material, spots: Spot[], shadow = true) {
    if (!spots.length) return;
    // делим по кускам карты: то, что за спиной, не рисуется
    const cells = new Map<string, Spot[]>();
    for (const p of spots) {
      const k = `${Math.floor(p.x / 66)}|${Math.floor(p.z / 66)}`;
      (cells.get(k) ?? cells.set(k, []).get(k)!).push(p);
    }
    for (const l of cells.values()) this.scene.add(scatter(geo, mat, l, shadow));
  }
  private plant() {
    const r = rng(77);
    const C = (h: number, s: number, l: number) => new THREE.Color().setHSL(h, s, l);
    const kinds: Record<"round" | "tall" | "sakura", Spot[]> = { round: [], tall: [], sakura: [] };
    const caps: Spot[] = [];
    const small: Spot[] = [];
    const cry: Spot[] = [];
    const rocks: Spot[] = [];
    const flowers: Spot[] = [];
    const zd = (id: ZoneId, x: number, z: number) => {
      const o = ZONES.find((k) => k.id === id)!;
      return Math.hypot(x - o.x, z - o.z);
    };
    const taken: [number, number, number][] = [];
    const free = (x: number, z: number, d: number) => {
      for (const [a, b, c] of taken) if ((a - x) ** 2 + (b - z) ** 2 < (c + d) ** 2) return false;
      taken.push([x, z, d]);
      return true;
    };
    for (const q of RELICS) taken.push([q.x, q.z, 1.6]);
    const tries = this.mobile ? 2600 : 3600;
    for (let i = 0; i < tries; i++) {
      const x = (r() - 0.5) * 216;
      const z = (r() - 0.5) * 216;
      const y = this.ter.at(x, z);
      if (y < 2.1 || pathDist(x, z) < 3 || Math.hypot(x, z) < 26) continue;
      const sl = this.ter.slope(x, z);
      const dF = zd("forest", x, z);
      const dS = zd("sakura", x, z);
      const dC = zd("crystal", x, z);
      const dK = zd("sky", x, z);
      const n = noise(x * 0.05 + 3, z * 0.05 + 3);
      const u = r();
      if (dC < 34) {
        if (u < 0.34 && free(x, z, 1.5)) {
          const s = 0.7 + r() * 1.7;
          cry.push({ x, y: y - 0.1, z, s, ry: r() * 6.3, c: C([0.52, 0.62, 0.78, 0.88][Math.floor(r() * 4)], 0.85, 0.6), tilt: 0.18 });
          this.solid(x, z, 0.55 * s, y + 2.4 * s);
        } else if (u < 0.5 && free(x, z, 1.4)) rocks.push({ x, y, z, s: 0.5 + r() * 1.3, ry: r() * 6.3, c: C(0.68, 0.14, 0.4 + r() * 0.15) });
        continue;
      }
      if (sl > 0.7) continue;
      if (dF < 34) {
        if (u < 0.22 && free(x, z, 2.4)) {
          const s = 1.6 + r() * 3.2;
          caps.push({ x, y: y - 0.05, z, s, ry: r() * 6.3, c: C([0.5, 0.86, 0.75, 0.42][Math.floor(r() * 4)], 0.8, 0.56), tilt: 0.1 });
          this.solid(x, z, 0.2 * s, y + 1.2 * s);
        } else if (u < 0.62 && free(x, z, 1.9)) kinds[r() < 0.6 ? "tall" : "round"].push({ x, y, z, s: 0.95 + r() * 0.75, ry: r() * 6.3, c: C(0.42 + r() * 0.1, 0.55, 0.22 + r() * 0.1) });
        else small.push({ x, y, z, s: 0.25 + r() * 0.5, ry: r() * 6.3, c: C([0.5, 0.86, 0.12][Math.floor(r() * 3)], 0.85, 0.6), tilt: 0.2 });
        continue;
      }
      if (dS < 32) {
        if (u < 0.3 && free(x, z, 2.9)) kinds.sakura.push({ x, y, z, s: 1.05 + r() * 0.6, ry: r() * 6.3, c: C(0.93 + r() * 0.04, 0.75, 0.66 + r() * 0.1) });
        else if (u > 0.5) flowers.push({ x, y, z, s: 0.8 + r() * 0.8, ry: r() * 6.3, c: C([0.92, 0.8, 0.14, 0.0][Math.floor(r() * 4)], 0.85, 0.68), tilt: 0.2 });
        continue;
      }
      if (dK < 22) {
        if (u < 0.06 && free(x, z, 2)) rocks.push({ x, y, z, s: 0.8 + r(), ry: r() * 6.3, c: C(0.65, 0.12, 0.5) });
        else if (u > 0.8) flowers.push({ x, y, z, s: 0.9, ry: r() * 6.3, c: C(0.58, 0.8, 0.7) });
        continue;
      }
      if (zd("lake", x, z) < 24) {
        if (u < 0.1) flowers.push({ x, y, z, s: 1 + r() * 0.5, ry: r() * 6.3, c: C(0.6 + r() * 0.2, 0.7, 0.7) });
        continue;
      }
      if (n > 0.42 && u < 0.4 && free(x, z, 2.5)) kinds[r() < 0.72 ? "round" : "tall"].push({ x, y, z, s: 0.9 + r() * 0.7, ry: r() * 6.3, c: C(0.24 + r() * 0.1, 0.52, 0.27 + r() * 0.1) });
      else if (u > 0.95 && free(x, z, 1.5)) rocks.push({ x, y, z, s: 0.4 + r() * 1.1, ry: r() * 6.3, c: C(0.64, 0.08, 0.45 + r() * 0.12) });
      else if (u > 0.72 && n < 0.55) flowers.push({ x, y, z, s: 0.75 + r() * 0.7, ry: r() * 6.3, c: C([0.13, 0.0, 0.92, 0.6, 0.78][Math.floor(r() * 5)], 0.85, 0.66), tilt: 0.2 });
    }
    const bark = new THREE.MeshStandardMaterial({ roughness: 1 });
    const leaf = leafMaterial(this.sh, 0.05);
    const barkC = { round: new THREE.Color(0x5a3d2b), tall: new THREE.Color(0x4a3230), sakura: new THREE.Color(0x4d2f35) };
    for (const k of ["round", "tall", "sakura"] as const) {
      const t = TREES[k]();
      this.inst(t.trunk, bark, kinds[k].map((p) => ({ ...p, c: barkC[k] })));
      this.inst(t.leaf, leaf, kinds[k]);
      for (const p of kinds[k]) this.solid(p.x, p.z, 0.36 * p.s);
    }
    const mg = mushroomGeo();
    const cap = glowInstanced({ emissiveMap: mushroomCapMap(), roughness: 0.4, clearcoat: 0.4, side: THREE.DoubleSide, gain: 0.7 });
    const stem = new THREE.MeshStandardMaterial({ roughness: 0.7, emissive: 0x8fb8c8, emissiveIntensity: 0.12 });
    this.glowMats.push({ m: cap, day: 0.3, night: 1.25 });
    const white = new THREE.Color(0xe9dfd2);
    this.inst(mg.cap, cap, [...caps, ...small]);
    this.inst(mg.stem, stem, [...caps, ...small].map((p) => ({ ...p, c: white })));
    const cm = glowInstanced({ roughness: 0.08, clearcoat: 1, flatShading: true, gain: 0.5, transparent: true, opacity: 0.93 });
    this.glowMats.push({ m: cm, day: 0.28, night: 0.95 });
    this.inst(crystalGeo(), cm, cry);
    this.inst(rockGeo(), new THREE.MeshStandardMaterial({ roughness: 0.95, flatShading: false }), rocks);
    for (const p of rocks) this.solid(p.x, p.z, p.s * 0.8, p.y + p.s * 0.66);
    const fm = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, side: THREE.DoubleSide });
    this.inst(flowerGeo(), fm, flowers, false);

    // кувшинки и ракушки
    const pad = new THREE.CircleGeometry(0.6, 20, 0.3, 5.7);
    pad.rotateX(-Math.PI / 2);
    const pads: Spot[] = [];
    const lotus: Spot[] = [];
    for (let i = 0; i < 90; i++) {
      const a = r() * 6.28;
      const d = 5 + r() * 14;
      const x = 48 + Math.cos(a) * d;
      const z = 41 + Math.sin(a) * d * 0.9;
      if (this.ter.at(x, z) > -0.5) continue;
      pads.push({ x, y: 0.03, z, s: 0.6 + r() * 1.1, ry: r() * 6.3, c: C(0.36 + r() * 0.06, 0.55, 0.34) });
      if (r() < 0.35) lotus.push({ x, y: 0.02, z, s: 0.9 + r() * 0.5, ry: r() * 6, c: C([0.92, 0.75, 0.55][Math.floor(r() * 3)], 0.8, 0.75) });
    }
    this.inst(pad, new THREE.MeshStandardMaterial({ roughness: 0.5, side: THREE.DoubleSide }), pads, false);
    const lo = mergeGeometries(
      [0, 1].flatMap((k) =>
        Array.from({ length: 7 }, (_, i) => {
          const p = new THREE.SphereGeometry(0.1, 8, 6);
          p.scale(0.6, 1.7, 0.3);
          p.translate(0, 0.14, 0);
          p.rotateX(0.95 - k * 0.55);
          p.rotateY((i / 7) * 6.283 + k * 0.4);
          return p;
        }),
      ),
    );
    const lm = glowInstanced({ roughness: 0.4, gain: 0.4 });
    this.glowMats.push({ m: lm, day: 0.15, night: 0.8 });
    this.inst(lo, lm, lotus, false);
    const shell: Spot[] = [];
    for (let i = 0; i < 500 && shell.length < 70; i++) {
      const a = r() * 6.28;
      const d = 80 + r() * 32;
      const x = Math.cos(a) * d;
      const z = Math.sin(a) * d;
      const y = this.ter.at(x, z);
      if (y > 0.25 && y < 1.4) shell.push({ x, y: y + 0.04, z, s: 0.5 + r() * 0.8, ry: r() * 6.3, c: C([0.05, 0.94, 0.12][Math.floor(r() * 3)], 0.6, 0.78), tilt: 0.4 });
    }
    const sg = new THREE.SphereGeometry(0.22, 18, 10, 0, Math.PI * 2, 0, Math.PI / 2);
    const sp = sg.getAttribute("position");
    for (let i = 0; i < sp.count; i++) {
      const a = Math.atan2(sp.getZ(i), sp.getX(i));
      const k = 1 + 0.09 * Math.cos(a * 11);
      sp.setXYZ(i, sp.getX(i) * k, sp.getY(i) * 0.6, sp.getZ(i) * k * 0.8);
    }
    sg.computeVertexNormals();
    this.inst(sg, new THREE.MeshPhysicalMaterial({ roughness: 0.3, clearcoat: 0.6 }), shell, false);
  }

  private add(g: THREE.BufferGeometry, m: THREE.Material, x: number, y: number, z: number, parent: THREE.Object3D = this.scene, shadow = true) {
    const o = new THREE.Mesh(g, m);
    o.position.set(x, y, z);
    o.castShadow = shadow;
    o.receiveShadow = true;
    parent.add(o);
    return o;
  }

  private village() {
    const y0 = (x: number, z: number) => this.ter.at(x, z);
    const wood = new THREE.MeshStandardMaterial({ color: 0x7a5236, roughness: 0.9 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x4a3028, roughness: 0.95 });
    const stoneM = new THREE.MeshStandardMaterial({ color: 0x8c86a0, roughness: 0.9 });
    this.lampMat = new THREE.MeshPhysicalMaterial({ color: 0xffd9a0, emissive: 0xffb45a, emissiveIntensity: 1.5, roughness: 0.3 });
    const r = rng(12);

    /* Древо Глиммо */
    {
      const g = new THREE.Group();
      g.position.set(0, y0(0, 0) - 0.1, 0);
      this.scene.add(g);
      const bark = new THREE.MeshStandardMaterial({ color: 0x5b4150, roughness: 1 });
      this.add(branch([[0, -0.5, 0], [0.4, 2, 0.2], [-0.2, 4.4, -0.1], [0.3, 7, 0.1]], 1.25, 0.5, 14), bark, 0, 0, 0, g);
      for (let i = 0; i < 7; i++) {
        const a = (i / 7) * 6.283 + 0.3;
        this.add(branch([[Math.cos(a) * 0.6, 0.9, Math.sin(a) * 0.6], [Math.cos(a) * 1.5, 0.35, Math.sin(a) * 1.5], [Math.cos(a) * 2.6, -0.25, Math.sin(a) * 2.6]], 0.42, 0.12), bark, 0, 0, 0, g);
        const h = 4 + (i % 3) * 0.8;
        this.add(branch([[0, h, 0], [Math.cos(a) * 1.8, h + 1.2, Math.sin(a) * 1.8], [Math.cos(a) * 3.6, h + 2.2, Math.sin(a) * 3.6]], 0.34, 0.1), bark, 0, 0, 0, g);
      }
      // та же крона, что у сакуры, но крупнее и со светом внутри
      const lm = leafMaterial(this.sh, 0.32);
      const leaf = TREES.round().leaf;
      const spots: Spot[] = [{ x: 0, y: 0.4, z: 0, s: 2.0, ry: 0, c: new THREE.Color(0x3fd8b0) }];
      for (let i = 0; i < 7; i++) {
        const a = (i / 7) * 6.283 + 0.3;
        spots.push({ x: Math.cos(a) * 3.3, y: 0.6 + (i % 3) * 0.8, z: Math.sin(a) * 3.3, s: 1.42, ry: a, c: new THREE.Color().setHSL(0.44 + (i % 3) * 0.05, 0.62, 0.46) });
      }
      const inst = scatter(leaf, lm, spots);
      g.add(inst);
      // светящиеся плоды
      const fm = glowInstanced({ roughness: 0.2, gain: 1.4 });
      this.glowMats.push({ m: fm, day: 0.7, night: 2.4 });
      const fr: Spot[] = [];
      for (let i = 0; i < 34; i++) {
        const a = r() * 6.283;
        const d = 1.6 + r() * 3.6;
        fr.push({ x: Math.cos(a) * d, y: 4.6 + r() * 1.7 - d * 0.1, z: Math.sin(a) * d, s: 0.8 + r() * 0.7, ry: 0, c: new THREE.Color().setHSL([0.13, 0.9, 0.5][i % 3], 0.95, 0.62) });
      }
      g.add(scatter(new THREE.SphereGeometry(0.14, 14, 10), fm, fr, false));
      this.solid(0, 0, 1.5);
    }

    /* мощёный круг */
    {
      const c = document.createElement("canvas");
      c.width = c.height = 1024;
      const g = c.getContext("2d")!;
      g.translate(512, 512);
      g.fillStyle = "#6c6580";
      g.beginPath();
      g.arc(0, 0, 512, 0, 7);
      g.fill();
      for (let ring = 0; ring < 9; ring++) {
        const a0 = 70 + ring * 49;
        const n = 10 + ring * 6;
        for (let i = 0; i < n; i++) {
          const a = ((i + (ring % 2) * 0.5) / n) * 6.283;
          const b = a + 6.283 / n;
          const l = 52 + r() * 16;
          g.fillStyle = `hsl(${ring === 4 ? 265 : 255 + r() * 22}, ${ring === 4 ? 34 : 13}%, ${ring === 4 ? l + 2 : l}%)`;
          g.beginPath();
          g.arc(0, 0, a0 + 44, a + 0.014, b - 0.014);
          g.arc(0, 0, a0 + 3, b - 0.014 - 0.01, a + 0.024, true);
          g.closePath();
          g.fill();
        }
      }
      const tex = new THREE.CanvasTexture(c);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = 8;
      const cg = new THREE.CircleGeometry(12.5, 72, 0, Math.PI * 2);
      cg.rotateX(-Math.PI / 2);
      const p = cg.getAttribute("position");
      for (let i = 0; i < p.count; i++) p.setY(i, 0.05);
      const o = this.add(cg, new THREE.MeshStandardMaterial({ map: tex, roughness: 0.85, polygonOffset: true, polygonOffsetFactor: -2 }), 0, 3, 0, this.scene, false);
      o.name = "plaza";
    }

    /* фонари: столбик и бумажный шар */
    const post = branch([[0, -0.2, 0], [0.03, 1.4, 0], [0, 2.5, 0], [0.35, 2.85, 0], [0.6, 2.7, 0]], 0.09, 0.05);
    const ball = new THREE.LatheGeometry([[0, -0.32], [0.16, -0.3], [0.27, -0.12], [0.29, 0.02], [0.22, 0.2], [0.13, 0.28], [0, 0.29]].map(([a, b]) => new THREE.Vector2(a, b)), 20);
    const lampAt: [number, number, number][] = [];
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * 6.283 + 0.39;
      lampAt.push([Math.cos(a) * 13.4, Math.sin(a) * 13.4, -a + Math.PI]);
    }
    for (const [x, z] of [[-26, 5], [-40, -7], [26, -22], [40, -35], [27, 24], [-22, 28], [-34, 38], [2, -32], [7, 42], [3, 64]]) lampAt.push([x + 2.1, z + 1.6, r() * 6]);
    const lampSpots: Spot[] = lampAt.map(([x, z, a]) => ({ x, y: y0(x, z), z, s: 1, ry: a, c: new THREE.Color(1, 1, 1) }));
    this.scene.add(scatter(post, dark, lampSpots));
    this.scene.add(scatter(ball, this.lampMat, lampSpots.map((p) => ({ ...p, x: p.x + Math.cos(p.ry) * 0.6, z: p.z - Math.sin(p.ry) * 0.6, y: p.y + 2.36 })), false));
    for (const p of lampSpots) this.solid(p.x, p.z, 0.2);

    /* грибные домики */
    const capG = new THREE.LatheGeometry([[0, 2.1], [1.4, 2.0], [2.15, 1.75], [2.3, 1.95], [2.05, 2.6], [1.45, 3.35], [0.75, 3.8], [0, 3.95]].map(([a, b]) => new THREE.Vector2(a, b)), 40);
    capG.computeVertexNormals();
    const wallG = new THREE.LatheGeometry([[1.5, -0.4], [1.52, 0.2], [1.36, 1.1], [1.3, 2.1]].map(([a, b]) => new THREE.Vector2(a, b)), 36);
    const win = (hue: number) => {
      const m = new THREE.MeshStandardMaterial({ color: 0xffe2a8, emissive: new THREE.Color().setHSL(hue, 1, 0.6), emissiveIntensity: 1, roughness: 0.4 });
      this.windows.push(m);
      return m;
    };
    const houses: [number, number, number, number][] = [[14.5, -14, 0.96, 1.05], [-13.5, -14.5, 0.78, 1.15], [3, -19.5, 0.55, 0.95]];
    houses.forEach(([x, z, hue, sc], i) => {
      const g = new THREE.Group();
      g.position.set(x, y0(x, z), z);
      g.rotation.y = Math.atan2(-x, -z);
      g.scale.setScalar(sc);
      this.scene.add(g);
      this.add(wallG, new THREE.MeshStandardMaterial({ color: 0xf3e6d2, roughness: 0.85 }), 0, 0, 0, g);
      const cm = new THREE.MeshPhysicalMaterial({ color: new THREE.Color().setHSL(hue, 0.62, 0.5), roughness: 0.45, clearcoat: 0.4, side: THREE.DoubleSide });
      this.add(capG, cm, 0, 0, 0, g);
      const dot = new THREE.MeshStandardMaterial({ color: 0xfff6e8, roughness: 0.6 });
      for (let k = 0; k < 11; k++) {
        const a = k * 2.4;
        const t = 0.15 + ((k * 0.37) % 0.8);
        const rr = 2.12 - t * 1.15;
        const yy = 2.45 + t * 1.15;
        const d = this.add(new THREE.SphereGeometry(0.2 + (k % 3) * 0.08, 14, 10), dot, Math.cos(a) * rr * 0.97, yy, Math.sin(a) * rr * 0.97, g, false);
        d.scale.set(1, 1, 0.3);
        d.lookAt(g.localToWorld(new THREE.Vector3(Math.cos(a) * 6, yy + 3, Math.sin(a) * 6)));
      }
      const ds = new THREE.Shape();
      ds.moveTo(-0.42, 0);
      ds.lineTo(-0.42, 0.75);
      ds.absarc(0, 0.75, 0.42, Math.PI, 0, true);
      ds.lineTo(0.42, 0);
      const door = this.add(new THREE.ExtrudeGeometry(ds, { depth: 0.12, bevelEnabled: true, bevelSize: 0.04, bevelThickness: 0.04, bevelSegments: 2 }), wood, 0, 0.02, 1.37, g);
      this.add(new THREE.SphereGeometry(0.045, 10, 8), this.lampMat, 0.26, 0.6, 1.58, g, false);
      door.rotation.x = -0.06;
      for (const d of [-1, 1]) {
        const w = this.add(new THREE.CylinderGeometry(0.25, 0.25, 0.1, 24), win(0.1), Math.sin(d * 0.95) * 1.36, 1.2, Math.cos(d * 0.95) * 1.36, g, false);
        w.rotation.set(Math.PI / 2, 0, -d * 0.95);
        const f = this.add(new THREE.TorusGeometry(0.26, 0.045, 10, 28), wood, Math.sin(d * 0.95) * 1.41, 1.2, Math.cos(d * 0.95) * 1.41, g, false);
        f.rotation.y = d * 0.95;
      }
      const ch = this.add(new THREE.CylinderGeometry(0.16, 0.2, 0.9, 12), stoneM, 0.9, 3.5, -0.4, g);
      ch.rotation.z = -0.12;
      this.solid(x, z, 1.75 * sc);
      if (i === 0) {
        // прилавок лавки
        const c = new THREE.Group();
        c.position.set(1.9, 0, 1.9);
        c.rotation.y = 0.5;
        g.add(c);
        this.add(new THREE.BoxGeometry(1.7, 0.75, 0.6), wood, 0, 0.37, 0, c);
        const aw = new THREE.CylinderGeometry(0.95, 0.95, 1.9, 20, 1, true, 0, Math.PI);
        const am = new THREE.MeshStandardMaterial({ color: 0xff7fb8, roughness: 0.7, side: THREE.DoubleSide });
        const a = this.add(aw, am, 0, 1.5, 0, c);
        a.rotation.set(0, 0, Math.PI / 2);
        a.scale.set(0.45, 1, 0.8);
        for (const d of [-0.85, 0.85]) this.add(new THREE.CylinderGeometry(0.04, 0.04, 1.5, 8), dark, d, 0.8, 0.3, c);
        [0xff3f7a, 0x5ef2ff, 0xffd23f].forEach((q, k) => this.add(new THREE.OctahedronGeometry(0.13), new THREE.MeshPhysicalMaterial({ color: q, emissive: q, emissiveIntensity: 0.6, roughness: 0.1 }), -0.5 + k * 0.5, 0.93, 0.05, c, false));
        const w = g.localToWorld(new THREE.Vector3(2.1, 0, 2.6));
        this.spots.push({ kind: "shop", id: "shop", label: "Лавка нарядов", x: w.x, z: w.z, r: 2.4 });
        this.solid(g.localToWorld(new THREE.Vector3(1.9, 0, 1.9)).x, g.localToWorld(new THREE.Vector3(1.9, 0, 1.9)).z, 0.8, y0(x, z) + 0.8);
      }
    });

    /* костёр */
    {
      const x = 8.6;
      const z = 9.6;
      const g = new THREE.Group();
      g.position.set(x, 3.05, z);
      this.scene.add(g);
      for (let i = 0; i < 9; i++) {
        const a = (i / 9) * 6.283;
        const o = this.add(rockGeo(i + 3), stoneM, Math.cos(a) * 0.78, 0.05, Math.sin(a) * 0.78, g);
        o.scale.setScalar(0.22 + (i % 3) * 0.03);
      }
      for (let i = 0; i < 5; i++) {
        const a = (i / 5) * 6.283;
        const l = this.add(new THREE.CylinderGeometry(0.075, 0.09, 1, 9), dark, Math.cos(a) * 0.22, 0.3, Math.sin(a) * 0.22, g);
        l.rotation.set(Math.sin(a) * 0.65, 0, -Math.cos(a) * -0.65);
      }
      const fm = new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        uniforms: { uTime: this.sh.uTime },
        vertexShader: "varying vec2 u; void main(){ u = uv; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }",
        fragmentShader: `varying vec2 u; uniform float uTime;\n${GLNOISE}
        void main(){ vec2 p = u; float n = vfbm(vec2(p.x*3.0, p.y*2.2-uTime*1.7)); float w = abs(p.x-0.5+ (n-0.5)*0.35*p.y)*2.0;
          float s = smoothstep(0.62*(1.0-p.y)*(0.65+n*0.7)+0.02, 0.0, w-0.05); s *= smoothstep(1.0,0.35,p.y+ (n-0.5)*0.5); s*= smoothstep(0.0,0.06,p.y);
          vec3 c = mix(vec3(1.0,0.22,0.05), vec3(1.0,0.85,0.35), s*s); gl_FragColor = vec4(c*s*1.9, s); 
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
      });
      for (let i = 0; i < 3; i++) this.add(new THREE.PlaneGeometry(1.35, 1.9), fm, 0, 1.05, 0, g, false).rotation.y = (i / 3) * Math.PI;
      this.fireLight.position.set(x, 4.3, z);
      this.scene.add(this.fireLight);
      this.solid(x, z, 0.95, 3.6);
      for (let i = 0; i < 4; i++) {
        const a = i * 1.45 + 0.5;
        const lx = x + Math.cos(a) * 2.7;
        const lz = z + Math.sin(a) * 2.7;
        const l = this.add(new THREE.CylinderGeometry(0.27, 0.3, 1.7, 14), wood, lx, 3.25, lz);
        l.rotation.set(Math.PI / 2, 0, a);
        l.rotation.order = "YXZ";
        l.rotation.set(Math.PI / 2, -a, 0);
        this.solid(lx, lz, 0.55, 3.55);
      }
      this.spots.push({ kind: "fire", id: "fire", label: "Погреться у костра", x, z, r: 3.4 });
    }

    /* портал на арену */
    {
      const x = -12.2;
      const z = 7.6;
      const g = new THREE.Group();
      g.position.set(x, 3, z);
      g.rotation.y = Math.atan2(-x, -z) + 0.1;
      this.scene.add(g);
      const ringM = new THREE.MeshStandardMaterial({ color: 0x6d6688, roughness: 0.8 });
      for (let i = 0; i < 15; i++) {
        const a = -0.42 + (i / 14) * (Math.PI + 0.84);
        const b = this.add(new THREE.BoxGeometry(0.62, 0.52, 0.7, 2, 2, 2), ringM, Math.cos(a) * 1.95, 1.75 + Math.sin(a) * 1.95, 0, g);
        b.rotation.z = a;
        if (i % 3 === 1) {
          const q = this.add(new THREE.OctahedronGeometry(0.13), this.lampMat, Math.cos(a) * 1.95, 1.75 + Math.sin(a) * 1.95, 0.4, g, false);
          q.scale.z = 0.6;
        }
      }
      for (let i = 0; i < 2; i++) this.add(new THREE.CylinderGeometry(2.6 - i * 0.35, 2.75 - i * 0.35, 0.18, 36), stoneM, 0, 0.05 + i * 0.16, 0, g);
      const pm = new THREE.ShaderMaterial({
        transparent: true,
        side: THREE.DoubleSide,
        depthWrite: false,
        uniforms: { uTime: this.sh.uTime },
        vertexShader: "varying vec2 u; void main(){ u = uv*2.0-1.0; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }",
        fragmentShader: `varying vec2 u; uniform float uTime;\n${GLNOISE}
        void main(){ float r = length(u); float a = atan(u.y,u.x); float n = vfbm(vec2(a*1.6+r*4.0-uTime*0.9, r*5.0-uTime*0.6)); float s = vfbm(vec2(cos(a),sin(a))*2.2+r*3.0-uTime*0.8);
          vec3 c = mix(vec3(0.25,0.1,0.95), vec3(1.0,0.35,0.85), s*1.3); c = mix(c, vec3(0.45,0.95,1.0), pow(n,3.0)*2.4); c += exp(-r*4.0)*0.5;
          float al = smoothstep(1.0,0.9,r)*(0.72+0.28*n); gl_FragColor = vec4(c*(0.7+r*0.75), al);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
      });
      this.add(new THREE.CircleGeometry(1.75, 48), pm, 0, 1.78, 0, g, false);
      this.solid(x, z, 1.1, 3.3);
      const w = g.localToWorld(new THREE.Vector3(0, 0, 1.7));
      this.spots.push({ kind: "portal", id: "portal", label: "Портал на арену", x: w.x, z: w.z, r: 2.6 });
    }

    /* причал на озере */
    {
      const g = new THREE.Group();
      g.position.set(34.6, 0.62, 30.6);
      g.rotation.y = -0.72;
      this.scene.add(g);
      for (let i = 0; i < 17; i++) this.add(new THREE.BoxGeometry(0.5, 0.1, 2.1), wood, i * 0.55, 0.0 + (i % 3) * 0.012, 0, g);
      for (let i = 0; i < 5; i++) for (const d of [-1, 1]) this.add(new THREE.CylinderGeometry(0.1, 0.12, 2.6, 9), dark, 0.2 + i * 2.1, -0.7, d, g);
      g.updateMatrixWorld();
      for (let i = 0; i < 9; i++) {
        const w = g.localToWorld(new THREE.Vector3(i * 1.08, 0, 0));
        this.decks.push({ x: w.x, z: w.z, y: 0.68, r: 1.05 });
      }
    }
  }
  /** Ровные площадки над землёй: причал и парящие острова. */
  private decks: { x: number; z: number; y: number; r: number }[] = [];

  private skyIslands() {
    const r = rng(8);
    const top = new THREE.MeshStandardMaterial({ color: 0x5fae52, roughness: 0.95 });
    const rock = new THREE.MeshStandardMaterial({ color: 0x7d7596, roughness: 0.95 });
    const cg = crystalGeo();
    const cm = glowInstanced({ roughness: 0.1, clearcoat: 1, flatShading: true, gain: 0.6 });
    this.glowMats.push({ m: cm, day: 0.35, night: 1.2 });
    const cr: Spot[] = [];
    const fl: Spot[] = [];
    SKY.forEach((o, i) => {
      const body = new THREE.LatheGeometry(
        [[0, -o.r * 1.25], [o.r * 0.25, -o.r * 0.95], [o.r * 0.5, -o.r * 0.55], [o.r * 0.85, -0.42], [o.r, -0.14]].map(([a, b]) => new THREE.Vector2(a, b)),
        22,
      );
      const p = body.getAttribute("position");
      for (let k = 0; k < p.count; k++) {
        const a = Math.atan2(p.getZ(k), p.getX(k));
        const n = 0.86 + noise(Math.cos(a) * 2 + i * 9 + 9, Math.sin(a) * 2 + p.getY(k) * 1.4 + 20) * 0.3;
        p.setXYZ(k, p.getX(k) * n, p.getY(k), p.getZ(k) * n);
      }
      body.computeVertexNormals();
      this.add(body, rock, o.x, o.y, o.z);
      const cap = new THREE.CylinderGeometry(o.r * 1.0, o.r * 0.97, 0.3, 30, 1);
      this.add(cap, top, o.x, o.y - 0.15, o.z);
      this.decks.push({ x: o.x, z: o.z, y: o.y, r: o.r });
      for (let k = 0; k < 3; k++) {
        const a = r() * 6.28;
        cr.push({ x: o.x + Math.cos(a) * o.r * 0.5, y: o.y - o.r * 0.55, z: o.z + Math.sin(a) * o.r * 0.5, s: 0.5 + r() * 0.4, ry: r() * 6, c: new THREE.Color().setHSL(0.5 + r() * 0.35, 0.85, 0.62), tilt: 2.6 });
        const b = r() * 6.28;
        fl.push({ x: o.x + Math.cos(b) * o.r * 0.78, y: o.y, z: o.z + Math.sin(b) * o.r * 0.78, s: 1, ry: r() * 6, c: new THREE.Color().setHSL(r(), 0.8, 0.7) });
      }
    });
    this.scene.add(scatter(cg, cm, cr, false), scatter(flowerGeo(), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6 }), fl, false));
    // первая ступенька с земли
    const f = SKY[0];
    for (let i = 1; i <= 2; i++) {
      const x = f.x + 3.4 * i;
      const z = f.z + 2.4 * i;
      const g = this.ter.at(x, z);
      const y = f.y - 1.7 * i;
      if (y < g + 0.4) continue;
      const o = this.add(rockGeo(i), rock, x, y - 0.6, z);
      o.scale.set(1.5, 0.9, 1.5);
      this.decks.push({ x, z, y: y, r: 1.25 });
      const c = this.add(new THREE.CylinderGeometry(1.25, 1.2, 0.2, 20), top, x, y - 0.1, z);
      c.receiveShadow = true;
    }
    // сундук
    const t = SKY[SKY.length - 1];
    const g = new THREE.Group();
    g.position.set(t.x, t.y, t.z);
    this.scene.add(g);
    const wood = new THREE.MeshStandardMaterial({ color: 0x8a4f2c, roughness: 0.7 });
    const gold = new THREE.MeshStandardMaterial({ color: 0xffc93a, metalness: 0.85, roughness: 0.25, emissive: 0x4a3000 });
    this.add(new THREE.BoxGeometry(1.3, 0.62, 0.85), wood, 0, 0.32, 0, g);
    const lid = new THREE.Group();
    lid.position.set(0, 0.63, -0.42);
    g.add(lid);
    const lg = new THREE.CylinderGeometry(0.425, 0.425, 1.3, 20, 1, false, 0, Math.PI);
    lg.rotateZ(Math.PI / 2);
    lg.rotateX(-Math.PI / 2);
    this.add(lg, wood, 0, 0, 0.42, lid).rotation.x = Math.PI / 2;
    for (const x of [-0.5, 0, 0.5]) {
      this.add(new THREE.BoxGeometry(0.1, 0.66, 0.9), gold, x, 0.32, 0, g);
      const h = this.add(new THREE.TorusGeometry(0.43, 0.05, 8, 20, Math.PI), gold, x, 0, 0.42, lid);
      h.rotation.y = Math.PI / 2;
    }
    this.add(new THREE.SphereGeometry(0.11, 14, 10), gold, 0, 0.6, 0.45, g);
    this.chestLid = lid;
    if (this.chestOpen) lid.rotation.x = -1.9;
    this.solid(t.x, t.z, 0.85, t.y + 0.9);
    this.spots.push({ kind: "chest", id: "chest", label: "Небесный сундук", x: t.x, z: t.z, r: 2.5, y: t.y });
  }

  private treasures(found: number[]) {
    // звёздная пыль: места меняются каждый день
    const r = rng(Math.floor(Date.now() / 86400000) * 7 + 3);
    const sg = new THREE.OctahedronGeometry(0.2, 0);
    sg.scale(0.8, 1.25, 0.8);
    const cols = [0x5ef2ff, 0xff8ae0, 0xffe07a];
    const mats = cols.map((c) => new THREE.MeshPhysicalMaterial({ color: c, emissive: c, emissiveIntensity: 1.3, roughness: 0.1, clearcoat: 1 }));
    const put = (x: number, y: number, z: number) => {
      const m = new THREE.Mesh(sg, mats[this.shards.length % 3]);
      m.position.set(x, y + 0.7, z);
      this.scene.add(m);
      this.shards.push({ m, x, y: y + 0.7, z, back: 0 });
    };
    for (let i = 1; i < SKY.length - 1; i += 2) put(SKY[i].x, SKY[i].y, SKY[i].z);
    for (let i = 0; i < 900 && this.shards.length < SHARDS; i++) {
      const z0 = ZONES[Math.floor(r() * ZONES.length)];
      const a = r() * 6.28;
      const d = 5 + r() * z0.r;
      const x = z0.x + Math.cos(a) * d;
      const z = z0.z + Math.sin(a) * d;
      const y = this.ter.at(x, z);
      if (y < 0.5 || this.ter.slope(x, z) > 0.7 || this.blocked(x, z, y, 0.6)) continue;
      put(x, y, z);
    }
    // золотые Глиммы
    const gold = new THREE.MeshPhysicalMaterial({ color: 0xffc93a, metalness: 0.9, roughness: 0.18, emissive: 0xff9a1a, emissiveIntensity: 0.45, clearcoat: 1 });
    const eye = new THREE.MeshBasicMaterial({ color: 0x3a1a00 });
    RELICS.forEach((q, id) => {
      if (found.includes(id)) return;
      const g = new THREE.Group();
      const y = q.y ?? this.ter.at(q.x, q.z);
      const b = new THREE.LatheGeometry([[0, 0], [0.24, 0.02], [0.3, 0.2], [0.24, 0.4], [0.1, 0.58], [0, 0.66]].map(([a, c]) => new THREE.Vector2(a, c)), 24);
      this.add(b, gold, 0, 0, 0, g);
      for (const d of [-1, 1]) {
        this.add(new THREE.SphereGeometry(0.035, 10, 8), eye, 0.09 * d, 0.3, 0.255, g, false);
        this.add(new THREE.SphereGeometry(0.07, 12, 8), gold, 0.28 * d, 0.2, 0.05, g, false);
      }
      const h = this.add(new THREE.TorusGeometry(0.42, 0.018, 8, 40), this.lampMat, 0, 0.06, 0, g, false);
      h.rotation.x = Math.PI / 2;
      g.position.set(q.x, y + 0.2, q.z);
      this.scene.add(g);
      this.relics.push({ m: g, id, x: q.x, y: y + 0.4, z: q.z });
    });
  }

  /* ---------- физика ---------- */
  private blocked(x: number, z: number, y: number, r: number) {
    for (const s of this.solids.get(Math.floor(x / 8) * 1000 + Math.floor(z / 8)) ?? []) if (y < s.top - 0.15 && Math.hypot(x - s.x, z - s.z) < s.r + r) return true;
    return false;
  }
  private pushOut(p: { x: number; z: number }, y: number, r: number) {
    for (const s of this.solids.get(Math.floor(p.x / 8) * 1000 + Math.floor(p.z / 8)) ?? []) {
      if (y > s.top - 0.15) continue;
      const dx = p.x - s.x;
      const dz = p.z - s.z;
      const d = Math.hypot(dx, dz);
      const m = s.r + r;
      if (d < m) {
        const k = d < 0.001 ? 1 : m / d;
        p.x = s.x + (d < 0.001 ? m : dx * k);
        p.z = s.z + dz * k;
      }
    }
  }
  /** Высота опоры под точкой: земля, причал, островок или плоская макушка камня. */
  ground(x: number, z: number, y: number) {
    let g = this.ter.at(x, z);
    if (Math.hypot(x, z) < 12.5) g = Math.max(g, 3.05);
    for (const d of this.decks) if (d.y > g && y >= d.y - 0.55 && Math.hypot(x - d.x, z - d.z) < d.r + 0.12) g = d.y;
    for (const s of this.solids.get(Math.floor(x / 8) * 1000 + Math.floor(z / 8)) ?? []) if (s.top < 90 && s.top > g && y >= s.top - 0.15 && Math.hypot(x - s.x, z - s.z) < s.r) g = s.top;
    return g;
  }

  /* ---------- жители и игроки ---------- */
  private spawn(id: string, a: Avatar, kind: Unit["kind"], at: { x: number; z: number; y?: number; yaw?: number }): Unit {
    this.drop(id);
    const pet = buildPet3D(a.dna, Math.max(1, a.stage), a.form, a.outfit ?? {}, kind === "me" ? (this.mobile ? "mid" : "high") : this.mobile ? "low" : "mid");
    const g = new THREE.Group();
    g.add(pet.root);
    const y = at.y ?? this.ground(at.x, at.z, 99);
    g.position.set(at.x, y, at.z);
    this.scene.add(g);
    // мягкое пятно под лапами: держит питомца на земле и там, где нет теней
    const shadow = new THREE.Mesh(new THREE.PlaneGeometry(1.7, 1.7), new THREE.MeshBasicMaterial({ color: 0x0a0618, map: dotMap(), transparent: true, opacity: 0.5, depthWrite: false }));
    shadow.rotation.x = -Math.PI / 2;
    g.add(shadow);
    const tag = document.createElement("div");
    tag.className = `wtag wtag-${kind}`;
    tag.textContent = a.name;
    const bubble = document.createElement("div");
    bubble.className = "wbubble";
    bubble.hidden = true;
    this.overlay.append(tag, bubble);
    const pose: Pose = { x: at.x, y, z: at.z, yaw: at.yaw ?? 0, speed: 0, air: false };
    const u: Unit = { id, pet, g, pose, to: { ...pose }, tag, bubble, bubbleTill: 0, kind, shadow, nv: { x: 0, z: 0, t: 0 }, base: pet.root.scale.x, sq: 0, sqv: 0, wasAir: false, lastYaw: pose.yaw, step: 0, lastY: y, vy: 0, wet: 0, look: null, lookAt: 0 };
    this.units.set(id, u);
    return u;
  }
  private drop(id: string) {
    const u = this.units.get(id);
    if (!u) return;
    this.scene.remove(u.g);
    u.pet.dispose();
    (u.shadow.material as THREE.Material).dispose();
    u.shadow.geometry.dispose();
    u.tag.remove();
    u.bubble.remove();
    this.units.delete(id);
  }
  setMe(a: Avatar) {
    const p = { ...this.me.pose };
    this.me = this.spawn("me", a, "me", p);
    this.me.pose = p;
  }
  addPlayer(id: string, a: Avatar, at?: Partial<Pose>) {
    this.spawn(id, a, "player", { x: at?.x ?? SPAWN.x, z: at?.z ?? SPAWN.z, y: at?.y, yaw: at?.yaw });
    this.poof(at?.x ?? SPAWN.x, (at?.y ?? 3) + 0.6, at?.z ?? SPAWN.z, 0x9d7aff);
  }
  movePlayer(id: string, p: Pose) {
    const u = this.units.get(id);
    if (!u) return;
    if (Math.hypot(p.x - u.pose.x, p.z - u.pose.z) > 14) Object.assign(u.pose, p);
    const dt = this.T - u.nv.t;
    const ok = dt > 0.05 && dt < 1 && p.speed > 0;
    const v = (a: number, b: number) => (ok ? Math.max(-9, Math.min(9, (a - b) / dt)) : 0);
    u.nv = { x: v(p.x, u.to.x), z: v(p.z, u.to.z), t: this.T };
    u.to = p;
  }
  addNpc(id: string, a: Avatar, zone: ZoneId) {
    const z = ZONES.find((k) => k.id === zone)!;
    let x = z.x;
    let q = z.z;
    for (let i = 0; i < 60; i++) {
      const an = Math.random() * 6.28;
      const d = 5 + Math.random() * z.r * 0.6;
      x = z.x + Math.cos(an) * d;
      q = z.z + Math.sin(an) * d;
      if (this.ter.at(x, q) > 1 && this.ter.slope(x, q) < 0.6 && !this.blocked(x, q, this.ter.at(x, q), 0.6)) break;
    }
    const u = this.spawn(id, a, "npc", { x, z: q, yaw: Math.random() * 6 });
    u.walk = { zone, wait: 1 + Math.random() * 5, tx: x, tz: q, stuck: 0 };
  }
  /** Младший питомец стаи, который бежит следом. */
  setMate(a: Avatar | null) {
    if (!a) return this.drop("mate");
    const p = this.me.pose;
    this.spawn("mate", a, "mate", { x: p.x + 1.4, z: p.z + 1.2, y: p.y });
  }
  remove(id: string) {
    const u = this.units.get(id);
    if (u) this.poof(u.pose.x, u.pose.y + 0.6, u.pose.z, 0x9d7aff);
    this.drop(id);
  }
  has = (id: string) => this.units.has(id);
  say(id: string, text: string) {
    const u = this.units.get(id);
    if (!u) return;
    u.bubble.textContent = text;
    u.bubble.hidden = false;
    u.pet.talk(Math.min(4, 0.6 + text.length * 0.055));
    u.bubbleTill = this.T + 3 + Math.min(5, text.length * 0.07);
  }
  emote(id: string, k: Emote) {
    const u = this.units.get(id);
    if (!u) return;
    u.pet.emote(k);
    if (k === "love") this.poof(u.pose.x, u.pose.y + 1.6, u.pose.z, 0xff5c9a);
    if (id !== "me" || k !== "wave") return;
    // жители рядом машут в ответ
    for (const o of this.units.values()) if (o.kind === "npc" && Math.hypot(o.pose.x - u.pose.x, o.pose.z - u.pose.z) < 6) setTimeout(() => this.units.has(o.id) && (this.faceMe(o), o.pet.emote("wave")), 500);
  }
  private faceMe(u: Unit) {
    const p = this.me.pose;
    u.to.yaw = Math.atan2(p.x - u.pose.x, p.z - u.pose.z);
    if (u.walk) Object.assign(u.walk, { wait: 6, tx: u.pose.x, tz: u.pose.z });
  }
  /** На кого смотрит питомец: на собеседника рядом, если тот не за спиной. */
  private watch(u: Unit): [number, number] | null {
    const q = u.pose;
    if (q.speed > 1.2) return null;
    let best = u.kind === "me" ? 4.2 : 6;
    let r: [number, number] | null = null;
    for (const o of this.units.values()) {
      if (o === u) continue;
      const dx = o.pose.x - q.x;
      const dz = o.pose.z - q.z;
      // хозяин и игроки интереснее соседей
      const d = Math.hypot(dx, dz) * (o.kind === "me" ? 0.7 : 1);
      if (d > best || d < 0.3) continue;
      let a = Math.atan2(dx, dz) - q.yaw;
      a = Math.atan2(Math.sin(a), Math.cos(a));
      if (Math.abs(a) > 1.7) continue;
      best = d;
      r = [a, Math.atan2(o.pose.y + o.pet.height * 0.6 - q.y - u.pet.height * 0.6, Math.max(0.8, Math.hypot(dx, dz)))];
    }
    return r;
  }
  greet(id: string) {
    const u = this.units.get(id);
    if (!u) return;
    if (u.kind === "npc") this.faceMe(u);
    this.me.pose.yaw = Math.atan2(u.pose.x - this.me.pose.x, u.pose.z - this.me.pose.z);
  }
  distTo(id: string) {
    const u = this.units.get(id);
    return u ? Math.hypot(u.pose.x - this.me.pose.x, u.pose.z - this.me.pose.z) : 1e9;
  }
  myPose(): Pose {
    return { ...this.me.pose };
  }
  map(): { id: string; x: number; z: number; kind: Unit["kind"]; yaw: number }[] {
    return [...this.units.values()].map((u) => ({ id: u.id, x: u.pose.x, z: u.pose.z, kind: u.kind, yaw: u.pose.yaw }));
  }
  raceSpot = () => this.life.target();
  relicSpots = () => this.relics.map((r) => ({ id: r.id, x: r.x, z: r.z }));
  cameraYaw = () => this.yaw;

  /* ---------- метка и путь с карты ---------- */
  places(): Place[] {
    const b = this.life.pitch;
    return [
      ...ZONES.map((z) => ({ id: z.id as string, kind: "zone" as const, label: z.name, x: z.x + (z.id === "lake" ? 7 : 0), z: z.z + (z.id === "lake" ? 5 : z.id === "sky" ? 11 : 0), to: { x: ENTRY[z.id][0], z: ENTRY[z.id][1] } })),
      ...this.spots.map(({ id, kind, label, x, z }) => ({ id, kind, label, x, z, to: { x, z } })),
      { id: "ball", kind: "ball" as const, ...b, to: { x: b.x - 2.4, z: b.z } },
    ];
  }
  private pathMap() {
    return (this.paths ??= new Paths(
      (x, z) => (Math.hypot(x, z) < 12.5 ? Math.max(this.ter.at(x, z), 3.05) : this.ter.at(x, z)),
      (x, z, y) => !this.blocked(x, z, y, 0.5),
    ));
  }
  reachable = (x: number, z: number) => this.pathMap().reachable({ x, z });
  /** Остаток пути, начиная с питомца. */
  way(): Point[] {
    return this.goal?.far ? [{ x: this.me.pose.x, z: this.me.pose.z }, this.goal, ...this.route] : [];
  }
  get chestY() {
    return this.spots.find((s) => s.kind === "chest")?.y;
  }
  get aim() {
    return this.target;
  }
  /** Ставит метку. go — питомец сразу бежит к ней сам. false — дороги нет. */
  setTarget(t: Target | null, go = false): boolean {
    this.target = t;
    this.route = [];
    if (this.goal) this.goal = null;
    this.beacon.visible = !!t;
    this.arrow.hidden = !t;
    if (!t) return true;
    this.arrow.firstElementChild!.textContent = t.icon;
    this.beacon.position.set(t.x, Math.max(0, this.ground(t.x, t.z, 0)) - 0.2, t.z);
    this.tries = 0;
    return !go || this.runTo(t.via ?? t);
  }
  private runTo(t: Point): boolean {
    this.life.stopRace();
    this.life.stopFishing();
    // причал узкий: по нему идём строго по доскам, от берега к краю или обратно
    const pier = this.decks.filter((d) => d.y < 1.5).sort((a, b) => this.ter.at(b.x, b.z) - this.ter.at(a.x, a.z));
    const onPier = (p: Point) => this.ter.at(p.x, p.z) < 0 && pier.some((d) => Math.hypot(p.x - d.x, p.z - d.z) < d.r + 0.2);
    const shore = pier[0];
    const along = pier.map(({ x, z }) => ({ x, z })).sort((a, b) => Math.hypot(a.x - shore.x, a.z - shore.z) - Math.hypot(b.x - shore.x, b.z - shore.z));
    const here = this.me.pose;
    const off = onPier(here);
    const on = onPier(t);
    let way: Point[] | null;
    if (off && on) way = [{ x: t.x, z: t.z }];
    else {
      way = this.pathMap().find(off ? shore : here, on ? shore : t);
      const back = (p: Point) => Math.hypot(p.x - shore.x, p.z - shore.z);
      if (way && off) way = [...along.filter((d) => back(d) < back(here)).reverse(), ...way];
      if (way && on) way = [...way, ...along.filter((d) => back(d) < back(t)), { x: t.x, z: t.z }];
    }
    if (!way?.length) return false;
    this.route = way;
    this.nextLeg();
    return true;
  }
  private nextLeg() {
    const q = this.route.shift();
    this.goal = q ? { x: q.x, z: q.z, stuck: 0, far: true } : null;
    // цель у стены или за прилавком: ближе не подойти, значит, пришли
    const t = this.target;
    if (!q && t?.via) this.ev.onArrive(t, true);
    else if (!q && t && Math.hypot(t.x - this.me.pose.x, t.z - this.me.pose.z) < 7) this.arrive(t);
  }
  private arrive(t: Target) {
    this.setTarget(null);
    this.ev.onArrive(t, false);
  }
  /** Дошли до метки? Заодно двигаем столб света и стрелку. */
  private aimStep(T: number, W: number, H: number) {
    const t = this.target;
    if (!t) return;
    const p = this.me.pose;
    const d = Math.hypot(t.x - p.x, t.z - p.z);
    if (d < 2.6 && (t.y === undefined || Math.abs(p.y - t.y) < 2)) return this.arrive(t);
    const k = 1 + Math.sin(T * 2.4) * 0.12;
    this.beacon.scale.set(k, 1, k);
    // вблизи столб бледнеет, чтобы не закрывать саму цель
    (this.beacon.material as THREE.MeshBasicMaterial).opacity = 0.7 * Math.min(1, Math.max(0.15, (d - 2) / 14));
    const v = new THREE.Vector3(t.x, (t.y ?? this.beacon.position.y) + 2.4, t.z).project(this.camera);
    const behind = v.z > 1;
    let x = behind ? -v.x : v.x;
    let y = behind ? -v.y : v.y;
    // держим стрелку в средней части экрана, где нет кнопок
    const lx = Math.max(0.3, 1 - 340 / W);
    const m = Math.max(Math.abs(x) / lx, Math.abs(y) / 0.42);
    if (behind || m > 1) (x /= Math.max(m, 0.001)), (y /= Math.max(m, 0.001));
    this.arrow.style.transform = `translate(${(((x + 1) / 2) * W).toFixed(1)}px, ${(((1 - y) / 2) * H).toFixed(1)}px) translate(-50%, -50%)`;
    const text = `${Math.round(d)} м`;
    const s = this.arrow.lastElementChild!;
    if (s.textContent !== text) s.textContent = text;
  }
  /** Перенос к занятию: рядом с ним, лицом к нему. */
  teleportTo(q: Point) {
    const at = this.pathMap().find(this.me.pose, q)?.slice(-2)[0] ?? q;
    this.jumpTo(Math.hypot(at.x - q.x, at.z - q.z) < 8 ? at : q, q);
  }
  private jumpTo(at: Point, face: Point) {
    this.life.stopRace();
    this.life.stopFishing();
    const p = this.me.pose;
    this.poof(p.x, p.y + 0.6, p.z, 0x5ef2ff);
    [p.x, p.z] = [at.x, at.z];
    p.y = this.ground(p.x, p.z, 1) + 1;
    this.vx = this.vy = this.vz = 0;
    this.goal = null;
    this.route = [];
    if (Math.hypot(face.x - p.x, face.z - p.z) > 0.3) p.yaw = Math.atan2(face.x - p.x, face.z - p.z);
    this.yaw = p.yaw + Math.PI;
    this.snap = true;
    this.poof(p.x, p.y, p.z, 0x5ef2ff);
  }
  teleport(id: ZoneId) {
    this.route = [];
    const z = ZONES.find((k) => k.id === id)!;
    // срезать забег по карте нельзя
    this.life.stopRace();
    const p = this.me.pose;
    this.poof(p.x, p.y + 0.6, p.z, 0x5ef2ff);
    [p.x, p.z] = ENTRY[id];
    p.y = this.ground(p.x, p.z, 0) + 1;
    this.vx = this.vy = this.vz = 0;
    this.goal = null;
    p.yaw = Math.atan2(z.x - p.x, z.z - p.z);
    if (id === "plaza") p.yaw = Math.PI;
    this.yaw = p.yaw + Math.PI;
    this.snap = true;
    this.poof(p.x, p.y, p.z, 0x5ef2ff);
  }
  private snap = false;
  openChest() {
    this.chestOpen = true;
    const p = SKY[SKY.length - 1];
    this.poof(p.x, p.y + 1, p.z, 0xffd23f);
    this.poof(p.x, p.y + 1.4, p.z, 0xff8ae0);
  }
  private poof(x: number, y: number, z: number, c: number) {
    const n = 26;
    const g = new THREE.BufferGeometry();
    const v = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) v.set(new THREE.Vector3().randomDirection().multiplyScalar(0.4 + Math.random() * 0.8).toArray(), i * 3);
    g.setAttribute("position", new THREE.BufferAttribute(v, 3));
    const m = new THREE.Points(g, new THREE.PointsMaterial({ color: c, size: 0.3, map: dotMap(), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    m.position.set(x, y, z);
    m.scale.setScalar(0.2);
    this.scene.add(m);
    this.sfxPoof.push({ m, t0: this.T });
  }

  /* ---------- управление ---------- */
  setJoy(x: number, y: number) {
    if (x || y) this.goal = null;
    this.joy = { x, y };
    this.runHeld = Math.hypot(x, y) > 0.82;
  }
  jump() {
    const p = this.me.pose;
    const edge = !this.grounded && this.jumps === 1 && this.T - this.leftGround < 0.13 && this.vy <= 0;
    if (this.grounded || edge) {
      this.vy = 8.8;
      this.jumps = 1;
      this.leftGround = -9;
      this.me.sqv = 5;
      this.puff(p.x, p.y, p.z, 5, 1.4);
    } else if (this.jumps < 2) {
      this.vy = 7.8;
      this.jumps = 2;
      this.me.sqv = 4;
      this.poof(p.x, p.y, p.z, 0xffffff);
    } else {
      // нажали чуть раньше касания: прыгнем сразу, как приземлимся
      this.jumpAsked = this.T;
      return;
    }
    this.grounded = false;
  }
  /** Отпустили кнопку рано — прыжок ниже. */
  jumpEnd() {
    if (this.vy > 4.5) this.vy = 4.5;
  }
  act() {
    if (this.life.isFishing) return this.life.hook();
    if (this.near) this.ev.onAct(this.near);
  }
  setPaused(v: boolean) {
    this.paused = v;
    this.hover = null;
    if (v) this.clearKeys();
  }
  private typing = () => {
    const a = document.activeElement;
    return a instanceof HTMLInputElement || a instanceof HTMLTextAreaElement || a instanceof HTMLSelectElement;
  };
  private onKey = (e: KeyboardEvent) => {
    if (this.paused || this.typing() || e.ctrlKey || e.metaKey || e.altKey) return;
    const c = e.code;
    if (/^(Key[WASDEQR]|Arrow|Space|Shift)/.test(c)) {
      if (c !== "ShiftLeft" && c !== "ShiftRight") e.preventDefault();
      if (!e.repeat) {
        if (c === "Space") this.jump();
        else if (c === "KeyE") this.act();
      }
      this.keys.add(c);
    }
  };
  private offKey = (e: KeyboardEvent) => {
    if (e.code === "Space") this.jumpEnd();
    this.keys.delete(e.code);
  };
  private clearKeys = () => {
    this.keys.clear();
    this.joy = { x: 0, y: 0 };
  };
  private onDown = (e: PointerEvent) => {
    (document.activeElement as HTMLElement | null)?.blur?.();
    try {
      (e.target as HTMLElement).setPointerCapture(e.pointerId);
    } catch {
      /* пусто */
    }
    this.pinch.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.pinch.size === 1) this.drag = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: 0, t: performance.now() };
    this.pinchD = 0;
  };
  /** Курсор над миром: где он был и сколько поворота камера ещё не доехала. */
  private hover: { x: number; y: number } | null = null;
  private turnX = 0;
  private turnY = 0;
  private onLeave = () => {
    this.hover = null;
  };
  /** Камера идёт за курсором без нажатия. У края экрана поворот продолжается сам (см. lookStep). */
  private onHover(e: PointerEvent) {
    const was = this.hover;
    this.hover = { x: e.clientX, y: e.clientY };
    if (!was || this.paused || this.ctl.mouse !== "hover") return;
    const k = this.ctl.sens;
    this.turnX -= (e.clientX - was.x) * 0.0034 * k;
    this.turnY += (e.clientY - was.y) * 0.0022 * k * (this.ctl.invert ? -1 : 1);
    this.lastDrag = this.T;
    this.yawV = 0;
  }
  private lookStep(dt: number) {
    if (this.paused || this.ctl.mouse !== "hover") {
      this.turnX = this.turnY = 0;
      return;
    }
    if (this.hover && !this.drag) {
      const b = this.renderer.domElement.getBoundingClientRect();
      const x = (this.hover.x - b.left) / b.width;
      const edge = Math.max(0, (x - 0.88) / 0.12) - Math.max(0, (0.12 - x) / 0.12);
      if (edge) {
        this.yaw -= Math.sign(edge) * edge * edge * 2 * this.ctl.sens * dt;
        this.lastDrag = this.T;
      }
    }
    const k = 1 - Math.exp(-dt * 16);
    this.yaw += this.turnX * k;
    this.pitch = Math.max(-0.12, Math.min(1.25, this.pitch + this.turnY * k));
    this.turnX -= this.turnX * k;
    this.turnY -= this.turnY * k;
  }
  private onMove = (e: PointerEvent) => {
    const p = this.pinch.get(e.pointerId);
    if (!p) {
      if (e.pointerType === "mouse") this.onHover(e);
      return;
    }
    if (e.pointerType === "mouse") this.hover = { x: e.clientX, y: e.clientY };
    p.x = e.clientX;
    p.y = e.clientY;
    if (this.pinch.size === 2) {
      const [a, b] = [...this.pinch.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (this.pinchD) this.distTo2 = Math.max(3.2, Math.min(14, (this.distTo2 * this.pinchD) / d));
      this.pinchD = d;
      return;
    }
    const d = this.drag;
    if (!d || d.id !== e.pointerId) return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    d.x = e.clientX;
    d.y = e.clientY;
    d.moved += Math.abs(dx) + Math.abs(dy);
    const k = this.ctl.sens;
    this.yaw -= dx * 0.0062 * k;
    this.yawV = -dx * 0.0062 * k * 30;
    this.pitch = Math.max(-0.12, Math.min(1.25, this.pitch + dy * 0.0045 * k * (this.ctl.invert ? -1 : 1)));
    this.lastDrag = this.T;
  };
  private lastDrag = -9;
  private onUp = (e: PointerEvent) => {
    this.pinch.delete(e.pointerId);
    const d = this.drag;
    if (d && d.id === e.pointerId) {
      if (d.moved < 8 && performance.now() - d.t < 350) this.tap(e.clientX, e.clientY);
      this.drag = null;
    }
  };
  /** Встать у края причала и закинуть удочку. */
  fish() {
    if (!this.grounded || this.life.isFishing) return;
    this.vx = this.vz = 0;
    this.goal = null;
    this.life.startFishing(this.me.g, this.me.pose);
    this.yaw = this.me.pose.yaw + Math.PI + 0.55;
  }
  /** Нажатие на игрока или жителя открывает его карточку. */
  tap(x: number, y: number) {
    const b = this.renderer.domElement.getBoundingClientRect();
    const v = new THREE.Vector3();
    let best: { u: Unit; d: number } | null = null;
    for (const u of this.units.values()) {
      if (u.kind !== "player" && u.kind !== "npc") continue;
      v.set(u.pose.x, u.pose.y + 0.8, u.pose.z).project(this.camera);
      if (v.z > 1) continue;
      const d = Math.hypot(((v.x + 1) / 2) * b.width + b.left - x, ((1 - v.y) / 2) * b.height + b.top - y);
      if (d < 60 && this.distTo(u.id) < 25 && (!best || d < best.d)) best = { u, d };
    }
    if (this.life.isFishing) this.life.hook();
    else if (best) this.ev.onAct({ kind: best.u.kind as NearKind, id: best.u.id, label: "" });
    else this.walkTo(((x - b.left) / b.width) * 2 - 1, 1 - ((y - b.top) / b.height) * 2);
  }
  /** Нажатие на землю: питомец сам идёт туда. */
  private walkTo(nx: number, ny: number) {
    const o = this.camera.position;
    const d = new THREE.Vector3(nx, ny, 0.5).unproject(this.camera).sub(o).normalize();
    for (let s = 1; s < 60; s += 0.25) {
      const x = o.x + d.x * s;
      const z = o.z + d.z * s;
      const h = this.ground(x, z, o.y + d.y * s + 0.3);
      if (o.y + d.y * s > h) continue;
      if (h < -0.3) return;
      this.route = [];
      this.goal = { x, z, stuck: 0 };
      this.marker.position.set(x, h + 0.08, z);
      return;
    }
  }
  private onWheel = (e: WheelEvent) => {
    e.preventDefault();
    this.distTo2 = Math.max(3.2, Math.min(14, this.distTo2 * (1 + Math.sign(e.deltaY) * 0.12)));
  };

  private resize() {
    const w = this.host.clientWidth || 1;
    const h = this.host.clientHeight || 1;
    this.renderer.setPixelRatio(this.ratio());
    this.renderer.setSize(w, h, false);
    this.composer?.setPixelRatio(this.ratio());
    this.composer?.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.fov = w < h ? 64 : 52;
    this.camera.updateProjectionMatrix();
    const px = h * this.ratio() * 0.0022;
    this.flies.u.uPx.value = px * 1.0;
    this.petals.u.uPx.value = px * 0.6;
    this.life?.setPx(px);
  }

  /* ---------- кадр ---------- */
  private loop = (now: number) => {
    this.raf = requestAnimationFrame(this.loop);
    if (document.hidden) {
      this.last = now;
      return;
    }
    // игрок отошёл, открыл меню или другое окно: мир живёт дальше, но рисуется реже
    const calm = !this.goal && (this.paused || (!this.keys.size && !this.joy.x && !this.joy.y && resting(now)));
    if (!this.pace.tick(now, calm ? 30 : this.gov.cap)) return;
    const raw = (now - (this.last || now)) / 1000;
    this.last = now;
    this.step(Math.min(0.05, raw));
    this.render();
    // если устройство не тянет, упрощаем картинку, а не плавность
    if (raw > 3 || calm) this.gov.rest();
    else if (raw) this.gov.frame(raw, this.pace.hz);
  };
  render() {
    // карта теней обновляется через кадр; когда кадров мало, то каждый
    this.renderer.shadowMap.needsUpdate = ++this.frameN % 2 === 0 || this.pace.hz < 40;
    if (this.composer) this.composer.render();
    else this.renderer.render(this.scene, this.camera);
  }
  dayTime() {
    // полный круг — 12 минут
    return this.dayFixed ?? (this.dayStart + this.T / 720) % 1;
  }

  step(dt: number) {
    const T = (this.T += dt);
    this.sh.uTime.value = T;
    const me = this.me;
    const p = me.pose;

    /* движение */
    let ix = this.joy.x;
    let iy = this.joy.y;
    const K = (a: string, b: string) => (this.keys.has(a) || this.keys.has(b) ? 1 : 0);
    if (!this.paused) {
      ix += K("KeyD", "ArrowRight") - K("KeyA", "ArrowLeft");
      iy += K("KeyW", "ArrowUp") - K("KeyS", "ArrowDown");
    }
    const pad = this.paused ? null : this.gamepad(dt);
    if (pad) (ix += pad.x), (iy += pad.y);
    let run = this.runHeld || !!pad?.run || this.keys.has("ShiftLeft") || this.keys.has("ShiftRight");
    if (Math.hypot(ix, iy) > 0.12) this.goal = null;
    let auto = 0;
    if (this.goal && !this.paused) {
      const gx = this.goal.x - p.x;
      const gz = this.goal.z - p.z;
      const gd = Math.hypot(gx, gz);
      // стоит на месте или кружит и не приближается
      if (Math.hypot(this.vx, this.vz) < 0.6 || (this.goal.far && gd > (this.goal.best ?? 1e9) - 0.02)) this.goal.stuck += dt;
      else this.goal.stuck = Math.max(0, this.goal.stuck - dt);
      this.goal.best = Math.min(this.goal.best ?? 1e9, gd);
      if (this.goal.far && gd < (this.route.length ? 1 : 0.6)) this.nextLeg();
      else if (this.goal.far && this.goal.stuck > 0.6) {
        // зацепились: перепрыгиваем и ищем дорогу заново с этого места
        if (this.target && this.tries++ < 4 && this.runTo(this.target.via ?? this.target)) this.jump();
        else (this.goal = null), (this.route = []);
      } else if (gd < 0.35 || this.goal.stuck > 0.8) this.goal = null;
      else {
        auto = Math.atan2(gx, gz);
        iy = this.route.length ? 1 : Math.min(1, 0.35 + gd * 0.5);
        ix = 0;
        run = gd > 7 || this.route.length > 0;
      }
    }
    const walking = !!this.goal;
    this.marker.visible = walking && !this.goal?.far;
    if (walking) {
      const k = 1 + Math.sin(T * 6) * 0.12;
      this.marker.scale.set(k, 1, k);
    }
    const len = Math.hypot(ix, iy);
    let want = 0;
    let dir = p.yaw;
    if (len > 0.12) {
      want = (run ? 8.6 : 4.4) * Math.min(1, len);
      dir = walking ? auto : this.yaw + Math.PI - Math.atan2(ix, iy);
    }
    // разгон и торможение: на земле быстро, в воздухе плавно
    const ac = 1 - Math.exp(-dt * (this.grounded ? (want ? 11 : 13) : 3.2));
    this.vx += (Math.sin(dir) * want - this.vx) * ac;
    this.vz += (Math.cos(dir) * want - this.vz) * ac;
    const v0 = Math.hypot(this.vx, this.vz);
    if (v0 > 0.8 || !this.grounded) this.life.stopFishing();
    if (v0 > 0.08) {
      let d = dir - p.yaw;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      if (want) p.yaw += d * (1 - Math.exp(-dt * 11));
      const depth = 0 - this.ter.at(p.x, p.z);
      const wade = p.y < 0.2 && depth > 0.2 ? 0.55 : 1;
      const nx = p.x + this.vx * wade * dt;
      const nz = p.z + this.vz * wade * dt;
      const g0 = this.ground(nx, nz, p.y);
      // слишком крутой склон и глубокая вода не пускают, а по причалу над ней ходить можно
      const steep = g0 - p.y > Math.max(0.12, v0 * dt * 1.9) && this.grounded;
      if (!steep && g0 > -1.5 && Math.hypot(nx, nz) < SIZE / 2 - 6) {
        p.x = nx;
        p.z = nz;
      } else {
        // скользим вдоль препятствия
        for (const [ax, az] of [[nx, p.z], [p.x, nz]]) {
          if (this.ground(ax, az, p.y) - p.y < Math.max(0.12, v0 * dt * 1.9) && this.ground(ax, az, p.y) > -1.5) {
            p.x = ax;
            p.z = az;
            break;
          }
        }
      }
      this.pushOut(p, p.y, 0.4);
    }
    const g = Math.max(this.ground(p.x, p.z, p.y), -0.45);
    this.vy -= GRAV * dt;
    p.y += this.vy * dt;
    if (p.y <= g || (this.grounded && this.vy <= 0 && p.y - g < 0.35)) {
      p.y = this.grounded ? p.y + (g - p.y) * Math.min(1, dt * 22) : g;
      if (p.y < g) p.y = g;
      if (!this.grounded && this.vy < -7) this.dip = Math.min(0.35, -this.vy * 0.022);
      this.vy = 0;
      this.grounded = true;
      this.jumps = 0;
      const up = this.life.bounce(p);
      if (up) {
        this.vy = up;
        this.jumps = 1;
        this.grounded = false;
        me.sqv = 9;
      } else if (T - this.jumpAsked < 0.13) (this.jumpAsked = -9), this.jump();
    } else {
      if (this.grounded) (this.jumps = 1), (this.leftGround = T);
      this.grounded = false;
    }
    p.speed = v0 < 0.25 ? 0 : v0 > 4.4 ? Math.min(2, 1 + (v0 - 4.4) / 3.6) : Math.max(0.35, v0 / 4.4);
    p.air = !this.grounded && p.y - g > 0.25;

    // постоял без дела — занялся собой
    this.idle = v0 > 0.2 || !this.grounded || this.life.isFishing ? 0 : this.idle + dt;
    if (this.idle > 11) {
      this.idle = -6;
      this.me.pet.emote((["sit", "spin", "dance"] as Emote[])[Math.floor(Math.random() * 3)]);
    }

    /* остальные */
    for (const u of this.units.values()) {
      if (u.kind === "me") continue;
      const q = u.pose;
      if (u.kind === "player") {
        const k = Math.min(1, dt * 9);
        const lead = Math.min(0.4, T - u.nv.t);
        q.x += (u.to.x + u.nv.x * lead - q.x) * k;
        q.y += (u.to.y - q.y) * k;
        q.z += (u.to.z + u.nv.z * lead - q.z) * k;
        const d = u.to.yaw - q.yaw;
        q.yaw += Math.atan2(Math.sin(d), Math.cos(d)) * k;
        q.speed = u.to.speed;
        q.air = u.to.air;
      } else this.wander(u, dt);
    }

    /* погода, живность, занятия */
    this.life.step(T, dt, p, { x: this.vx, z: this.vz }, this.units.values());

    /* свет и время суток */
    const day = this.cloudy(daylight(this.dayTime()), this.life.weather);
    this.applyDay(day, T);

    /* камера */
    const tx = p.x;
    const ty = p.y + 1.15;
    const tz = p.z;
    // при беге камера сама плавно заходит за спину
    if (len > 0.3 && !walking && T - this.lastDrag > 1.2 && !this.drag) this.yaw += Math.max(-1, Math.min(1, ix)) * -dt * 0.85;
    // бежит по карте сам: камера плавно держится за спиной, пока её не трогают
    if (this.goal?.far && T - this.lastDrag > 1.2 && !this.drag) {
      const d = p.yaw + Math.PI - this.yaw;
      this.yaw += Math.atan2(Math.sin(d), Math.cos(d)) * (1 - Math.exp(-dt * 1.6));
    }
    if (!this.paused) this.yaw += (K("KeyQ", "") - K("KeyR", "")) * dt * 2.2 * this.ctl.sens;
    this.lookStep(dt);
    // отпустили палец на ходу: камера доезжает по инерции
    if (!this.drag) {
      if (T - this.lastDrag < 0.6) this.yaw += this.yawV * dt * 0.5;
      this.yawV *= Math.exp(-dt * 7);
    }
    this.dist += (this.distTo2 - this.dist) * (1 - Math.exp(-dt * 10));
    this.dip *= Math.exp(-dt * 9);
    const tgt = new THREE.Vector3(tx + this.vx * 0.09, ty - this.dip, tz + this.vz * 0.09);
    if (this.look.distanceTo(tgt) > 12 || this.snap) this.look.copy(tgt);
    this.look.lerp(tgt, Math.min(1, dt * 12));
    let D = this.dist * (this.camera.aspect < 1 ? 1.1 : 1);
    const cx = Math.sin(this.yaw) * Math.cos(this.pitch);
    const cy = Math.sin(this.pitch);
    const cz = Math.cos(this.yaw) * Math.cos(this.pitch);
    for (let i = 1; i <= 8; i++) {
      const s = (D * i) / 8;
      const gy = Math.max(this.ter.at(this.look.x + cx * s, this.look.z + cz * s), 0) + 0.45;
      const px = this.look.x + cx * s;
      const pz = this.look.z + cz * s;
      if (this.look.y + cy * s < gy || (s > 1.2 && this.wall(px, pz, this.look.y + cy * s))) {
        D = Math.max(1.6, (D * (i - 0.5)) / 8);
        break;
      }
    }
    // к стене камера прижимается сразу, а отъезжает не спеша
    this.camD = this.snap || D < this.camD ? D : this.camD + (D - this.camD) * (1 - Math.exp(-dt * 4));
    D = this.camD;
    const want3 = new THREE.Vector3(this.look.x + cx * D, this.look.y + cy * D, this.look.z + cz * D);
    want3.y = Math.max(want3.y, Math.max(this.ter.at(want3.x, want3.z), 0) + 0.4);
    if (this.snap) this.camPos.copy(want3);
    this.snap = false;
    this.camPos.lerp(want3, Math.min(1, dt * 14));
    this.camera.position.copy(this.camPos);
    const fov = (this.camera.aspect < 1 ? 64 : 52) + Math.max(0, v0 - 4.6) * 1.5;
    if (Math.abs(fov - this.camera.fov) > 0.02) {
      this.camera.fov += (fov - this.camera.fov) * (1 - Math.exp(-dt * 4));
      this.camera.updateProjectionMatrix();
    }
    this.camera.lookAt(this.look.x, this.look.y + 0.25, this.look.z);
    this.camera.updateMatrixWorld();

    /* рисуем питомцев и подписи */
    this.frustum.setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse));
    const ball = new THREE.Sphere(new THREE.Vector3(), 2.6);
    const v = new THREE.Vector3();
    const W = this.host.clientWidth;
    const H = this.host.clientHeight;
    for (const u of this.units.values()) {
      const q = u.pose;
      u.g.position.set(q.x, q.y, q.z);
      u.g.rotation.y = q.yaw;
      const far = v.set(q.x, q.y, q.z).distanceTo(this.camera.position);
      // кого нет в кадре, того не рисуем и не считаем
      ball.center.set(q.x, q.y + 0.9, q.z);
      u.g.visible = u.kind === "me" || (far < 90 && this.frustum.intersectsSphere(ball));
      if (u.g.visible) {
        const lv = this.level + (far > 26 ? 3 : far > 13 ? 2 : 0);
        u.pet.fluff(lv < 2 ? 1 : lv < 4 ? 0.5 : 0.25);
        const dy = Math.atan2(Math.sin(q.yaw - u.lastYaw), Math.cos(q.yaw - u.lastYaw));
        if (dt > 0) u.vy += (Math.max(-14, Math.min(14, (q.y - u.lastY) / dt)) - u.vy) * Math.min(1, dt * 30);
        if (T > u.lookAt) (u.lookAt = T + 0.12), (u.look = this.watch(u));
        u.pet.update({ t: T, dt, speed: q.speed, air: q.air, turn: dt > 0 ? dy / dt / 4.5 : 0, vy: q.air ? u.vy : 0, look: u.look });
        if (u.wasAir && !q.air) {
          u.sqv -= 6.5;
          if (far < 30) this.puff(q.x, q.y, q.z, 8, 2);
        }
        u.sqv += (-u.sq * 190 - u.sqv * 15) * dt;
        u.sq = Math.max(-0.28, Math.min(0.28, u.sq + u.sqv * dt));
        u.pet.root.scale.set(u.base * (1 - u.sq * 0.5), u.base * (1 + u.sq), u.base * (1 - u.sq * 0.5));
        // пыль на бегу, брызги в воде
        u.step += q.speed * dt * 4.4;
        const wet = q.y < 0.1 && this.ter.at(q.x, q.z) < 0;
        // промок в воде или под дождём — остановился и отряхнулся, во все стороны капли
        u.wet = Math.min(8, Math.max(0, u.wet + dt * (wet ? 5 : this.life.weather.rain > 0.4 ? 0.35 : -0.05)));
        if (u.wet > 4 && !wet && q.speed < 0.1 && !q.air && far < 40) {
          u.wet = 0;
          u.pet.shake();
          for (let i = 0; i < 3; i++) setTimeout(() => this.units.get(u.id) === u && this.puff(q.x, q.y + 0.5, q.z, 6, 2.4), 150 + i * 180);
        }
        if (u.step > 2.1 && !q.air) {
          u.step = 0;
          if (far < 26 && (q.speed > 1.5 || wet)) this.puff(q.x - Math.sin(q.yaw) * 0.3, q.y, q.z - Math.cos(q.yaw) * 0.3, wet ? 4 : 2, 0.7);
        }
      }
      u.wasAir = q.air;
      u.lastYaw = q.yaw;
      u.lastY = q.y;
      u.shadow.position.y = this.ground(q.x, q.z, q.y) - q.y + 0.03;
      (u.shadow.material as THREE.MeshBasicMaterial).opacity = 0.62 * Math.max(0.15, 1 + u.shadow.position.y * 0.3);
      v.set(q.x, q.y + u.pet.height + 0.35, q.z).project(this.camera);
      const on = v.z < 1 && far < 34 && Math.abs(v.x) < 1.15 && Math.abs(v.y) < 1.2;
      const showB = on && this.T < u.bubbleTill;
      const px = ((v.x + 1) / 2) * W;
      const py = ((1 - v.y) / 2) * H;
      const sc = Math.max(0.72, Math.min(1, 11 / far));
      u.tag.style.display = on && u.kind !== "me" ? "" : "none";
      if (on) u.tag.style.transform = `translate(${px.toFixed(1)}px, ${py.toFixed(1)}px) translate(-50%, -100%) scale(${sc.toFixed(2)})`;
      u.bubble.hidden = !showB;
      if (showB) u.bubble.style.transform = `translate(${px.toFixed(1)}px, ${(py - (u.kind === "me" ? 2 : 24) * sc).toFixed(1)}px) translate(-50%, -100%) scale(${sc.toFixed(2)})`;
    }

    this.aimStep(T, W, H);
    this.runFx(dt);
    this.pickups(T);
    this.sfxPoof = this.sfxPoof.filter((o) => {
      const k = (T - o.t0) / 0.8;
      if (k >= 1) {
        this.scene.remove(o.m);
        o.m.geometry.dispose();
        (o.m.material as THREE.Material).dispose();
        return false;
      }
      o.m.scale.setScalar(0.3 + (1 - (1 - k) ** 3) * 1.5);
      (o.m.material as THREE.PointsMaterial).opacity = 1 - k;
      return true;
    });
    if (this.chestLid) {
      const a = this.chestOpen ? -1.9 : Math.max(0, Math.sin(T * 1.5) - 0.93) * -2;
      this.chestLid.rotation.x += (a - this.chestLid.rotation.x) * Math.min(1, dt * 5);
    }
    this.sh.uMe.value.set(p.x, p.y, p.z);
    this.grass.center.set(p.x, p.z);
    this.flies.u.uC.value.set(p.x, g, p.z);
    this.petals.u.uC.value.set(p.x, g, p.z);
    const sak = ZONES[4];
    this.petals.u.uK.value = sstep(sak.r + 14, sak.r - 6, Math.hypot(p.x - sak.x, p.z - sak.z));
    this.petals.pts.visible = this.petals.u.uK.value > 0.02;
    this.flies.u.uK.value = 0.12 + day.night * 0.95;
    this.flies.pts.visible = day.night > 0.05 || Math.hypot(p.x - ZONES[1].x, p.z - ZONES[1].z) < 40;
    for (const f of this.spinners) f(T);
  }

  /** Тучи приглушают солнце, небо сереет, вдали стоит дымка. */
  private cloudy(d: Daylight, w: Weather): Daylight {
    const r = w.rain;
    this.sh.uRain.value = r;
    this.sh.uBow.value = w.bow;
    if (r < 0.005) return d;
    const grey = new THREE.Color(0x8d97b4).multiplyScalar(1 - d.night * 0.78);
    d.top.lerp(grey, 0.62 * r);
    d.mid.lerp(grey, 0.66 * r);
    d.hor.lerp(grey, 0.6 * r);
    d.fog.lerp(grey, 0.7 * r);
    d.sky.lerp(new THREE.Color(0xb4c0e0), 0.5 * r);
    d.si *= 1 - 0.66 * r;
    d.hi *= 1 - 0.08 * r;
    return d;
  }
  private applyDay(d: Daylight, T: number) {
    const k = this.sky.u;
    k.top.value.copy(d.top);
    k.mid.value.copy(d.mid);
    k.hor.value.copy(d.hor);
    k.moon.value = d.moon ? 1 : 0;
    this.water.hor.value.copy(d.mid).lerp(d.hor, 0.5);
    this.sh.uSun.value.copy(d.dir);
    this.sh.uSunC.value.copy(d.sun).multiplyScalar(d.si * 0.5);
    this.sh.uAmb.value.copy(d.sky).multiplyScalar(d.hi * 0.56);
    this.sh.uFog.value.copy(d.fog);
    const fog = 0.0075 * (1 + this.life.weather.rain * 0.8);
    this.sh.uFogD.value = fog;
    this.sh.uNight.value = d.night;
    (this.scene.fog as THREE.FogExp2).color.copy(d.fog);
    (this.scene.fog as THREE.FogExp2).density = fog;
    this.hemi.color.copy(d.sky);
    this.hemi.groundColor.copy(d.gnd);
    this.hemi.intensity = d.hi * (0.66 + d.night * 0.3);
    this.sun.color.copy(d.sun);
    this.sun.intensity = d.si * (1.5 - d.night * 0.3);
    // тень едет за игроком шагами, чтобы её край не дрожал
    const p = this.me.pose;
    // и смещена вперёд по взгляду: за спиной камеры тени не нужны
    const f = this.R * 0.38;
    const c = new THREE.Vector3(p.x - Math.sin(this.yaw) * f, p.y, p.z - Math.cos(this.yaw) * f);
    const rx = new THREE.Vector3(0, 1, 0).cross(d.dir).normalize();
    const ry = d.dir.clone().cross(rx);
    const q = (this.R * 2) / this.sun.shadow.mapSize.x;
    const a = c.dot(rx);
    const b = c.dot(ry);
    c.addScaledVector(rx, Math.round(a / q) * q - a).addScaledVector(ry, Math.round(b / q) * q - b);
    this.sun.target.position.copy(c);
    this.sun.position.copy(c).addScaledVector(d.dir, 60);
    const sm = this.sun.shadow.map;
    this.sh.uSMk.value = sm && this.sun.castShadow ? 1 : 0;
    if (sm) (this.sh.uSM.value = sm.texture), this.sh.uSMx.value.copy(this.sun.shadow.matrix);
    if (this.grade?.enabled) {
      const s = new THREE.Vector3().copy(this.camera.position).addScaledVector(d.dir, 100).project(this.camera);
      const front = this.camera.getWorldDirection(new THREE.Vector3()).dot(d.dir);
      const u = this.grade.uniforms;
      u.uS.value.set(s.x * 0.5 + 0.5, s.y * 0.5 + 0.5);
      u.uK.value = d.moon || this.level > 1 ? 0 : sstep(0.35, 0.85, front) * (1 - this.life.weather.rain);
      u.uC.value.copy(d.sun);
    }
    this.scene.environmentIntensity = 0.24 - d.night * 0.05;
    this.fireLight.intensity = (14 + d.night * 46) * (0.9 + Math.sin(T * 11) * 0.06 + Math.sin(T * 17.3) * 0.05);
    this.lampMat.emissiveIntensity = 0.5 + d.night * 2.4;
    for (const w of this.windows) w.emissiveIntensity = 0.15 + d.night * 1.9;
    for (const g of this.glowMats) g.m.emissiveIntensity = g.day + (g.night - g.day) * d.night;
    if (this.bloom) this.bloom.strength = 0.16 + d.night * 0.34;
  }

  /** Стена дома или толстый ствол между камерой и питомцем. */
  private wall(x: number, z: number, y: number) {
    for (const s of this.solids.get(Math.floor(x / 8) * 1000 + Math.floor(z / 8)) ?? []) if (s.r > 1.1 && y < Math.min(s.top, this.ter.at(s.x, s.z) + s.r * 2.2) && Math.hypot(x - s.x, z - s.z) < s.r + 0.15) return true;
    return false;
  }
  private gamepad(dt: number) {
    const g = navigator.getGamepads?.().find((k) => k?.connected && k.mapping === "standard");
    if (!g) return null;
    const dz = (v: number) => (Math.abs(v) < 0.16 ? 0 : v);
    const k = this.ctl.sens;
    this.yaw -= dz(g.axes[2]) * dt * 2.6 * k;
    this.pitch = Math.max(-0.12, Math.min(1.25, this.pitch + dz(g.axes[3]) * dt * 1.6 * k * (this.ctl.invert ? -1 : 1)));
    const a = g.buttons[0]?.pressed;
    const x = g.buttons[2]?.pressed;
    if (a && !this.pads.a) this.jump();
    if (!a && this.pads.a) this.jumpEnd();
    if (x && !this.pads.x) this.act();
    this.pads = { a: !!a, x: !!x };
    return { x: dz(g.axes[0]), y: -dz(g.axes[1]), run: !!g.buttons[7]?.pressed || !!g.buttons[10]?.pressed };
  }

  private wander(u: Unit, dt: number) {
    const q = u.pose;
    const turn = (yaw: number, k: number) => {
      const d = yaw - q.yaw;
      q.yaw += Math.atan2(Math.sin(d), Math.cos(d)) * Math.min(1, dt * k);
    };
    let tx: number;
    let tz: number;
    let sp: number;
    if (u.kind === "mate") {
      const p = this.me.pose;
      const d = Math.hypot(p.x - q.x, p.z - q.z);
      if (d > 20) {
        q.x = p.x - Math.sin(p.yaw) * 2;
        q.z = p.z - Math.cos(p.yaw) * 2;
        q.y = p.y;
      }
      if (d < 2.1) {
        q.speed = 0;
        q.y += (Math.max(this.ground(q.x, q.z, q.y + 0.3), -0.45) - q.y) * Math.min(1, dt * 14);
        q.air = false;
        return;
      }
      // бежит чуть сбоку, чтобы не заслонять хозяина
      [tx, tz] = [p.x + Math.cos(p.yaw) * 1.5, p.z - Math.sin(p.yaw) * 1.5];
      sp = d > 5 ? 9 : 4.8;
    } else {
      const w = u.walk!;
      if (w.wait > 0) {
        w.wait -= dt;
        q.speed = 0;
        turn(u.to.yaw, 5);
        if (w.wait <= 0) {
          const z = ZONES.find((k) => k.id === w.zone)!;
          for (let i = 0; i < 12; i++) {
            const a = Math.random() * 6.28;
            const d = 3 + Math.random() * z.r * 0.7;
            const x = z.x + Math.cos(a) * d;
            const y = z.z + Math.sin(a) * d;
            if (this.ter.at(x, y) > 1 && this.ter.slope(x, y) < 0.55 && !this.blocked(x, y, this.ter.at(x, y), 0.6)) {
              [w.tx, w.tz] = [x, y];
              break;
            }
          }
          w.stuck = 0;
        }
        return;
      }
      [tx, tz] = [w.tx, w.tz];
      sp = 2.6;
      if (Math.hypot(tx - q.x, tz - q.z) < 0.6 || w.stuck > 2.5) {
        w.wait = 2 + Math.random() * 7;
        u.to.yaw = q.yaw;
        if (Math.random() < 0.35) u.pet.emote((["dance", "sit", "jump", "spin", "love"] as Emote[])[Math.floor(Math.random() * 5)]);
        return;
      }
    }
    turn(Math.atan2(tx - q.x, tz - q.z), 6);
    const nx = q.x + Math.sin(q.yaw) * sp * dt;
    const nz = q.z + Math.cos(q.yaw) * sp * dt;
    const was = { x: q.x, z: q.z };
    if (u.kind === "mate" || (this.ter.at(nx, nz) > 0.4 && this.ter.slope(nx, nz) < 0.85)) {
      q.x = nx;
      q.z = nz;
    }
    this.pushOut(q, q.y, 0.42);
    if (u.walk && Math.hypot(q.x - was.x, q.z - was.z) < sp * dt * 0.4) u.walk.stuck += dt;
    q.y += (Math.max(this.ground(q.x, q.z, q.y + (u.kind === "mate" ? 0.6 : 0.2)), -0.45) - q.y) * Math.min(1, dt * 14);
    if (u.kind === "mate" && this.me.pose.y - q.y > 1.2) q.y += (this.me.pose.y - q.y) * Math.min(1, dt * 3);
    q.speed = sp > 6 ? 2 : sp / 4.4;
    q.air = false;
  }

  private pickups(T: number) {
    const p = this.me.pose;
    for (const s of this.shards) {
      if (s.back > T) {
        s.m.visible = false;
        continue;
      }
      s.m.visible = Math.hypot(s.x - p.x, s.z - p.z) < 70;
      s.m.rotation.y = T * 1.6 + s.x;
      s.m.position.y = s.y + Math.sin(T * 2 + s.z) * 0.12;
      if (Math.hypot(s.x - p.x, s.z - p.z) < 1.0 && Math.abs(s.y - p.y - 0.6) < 1.5) {
        s.back = T + 100;
        this.poof(s.x, s.y, s.z, 0x5ef2ff);
        this.ev.onShard();
      }
    }
    this.relics = this.relics.filter((r) => {
      r.m.rotation.y = T * 1.2;
      r.m.position.y = r.y - 0.2 + Math.sin(T * 2.2) * 0.1;
      if (Math.hypot(r.x - p.x, r.z - p.z) < 1.2 && Math.abs(r.y - p.y) < 1.8) {
        this.poof(r.x, r.y + 0.3, r.z, 0xffd23f);
        this.scene.remove(r.m);
        this.ev.onRelic(r.id);
        return false;
      }
      return true;
    });
    // зона
    let z: ZoneId | "" = "";
    let bd = 1;
    for (const o of ZONES) {
      const k = Math.hypot(o.x - p.x, o.z - p.z) / o.r;
      if (k < bd) (bd = k), (z = o.id);
    }
    if (z && z !== this.zone) this.ev.onZone((this.zone = z));
    // что рядом
    let n: Near = null;
    let best = 1e9;
    for (const u of this.units.values()) {
      if (u.kind !== "player" && u.kind !== "npc") continue;
      const d = Math.hypot(u.pose.x - p.x, u.pose.z - p.z);
      if (d < 2.7 && d < best && Math.abs(u.pose.y - p.y) < 2) (best = d), (n = { kind: u.kind as NearKind, id: u.id, label: u.tag.textContent ?? "" });
    }
    for (const s of this.spots) {
      const d = Math.hypot(s.x - p.x, s.z - p.z);
      if (s.kind === "chest" && this.chestOpen) continue;
      if (d < s.r && d < best && (s.y === undefined || Math.abs(p.y - s.y) < 1.5)) (best = d), (n = { kind: s.kind, id: s.id, label: s.label });
    }
    if (n?.id !== this.near?.id) this.ev.onNear((this.near = n));
  }

  dispose() {
    this.dead = true;
    cancelAnimationFrame(this.raf);
    this.ro.disconnect();
    window.removeEventListener("keydown", this.onKey);
    window.removeEventListener("keyup", this.offKey);
    window.removeEventListener("blur", this.clearKeys);
    for (const id of [...this.units.keys()]) this.drop(id);
    this.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.geometry) m.geometry.dispose();
      const mt = m.material as THREE.Material | THREE.Material[] | undefined;
      for (const x of Array.isArray(mt) ? mt : mt ? [mt] : []) x.dispose();
    });
    this.puffs.dispose();
    this.grade?.dispose();
    this.unset();
    this.composer?.dispose();
    this.bloom?.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
    this.overlay.remove();
  }
}
