// 3D-Глимм из генов: тело лепит sculpt.ts по описанию вида из species.ts,
// здесь — мех и чешуя, глаза, усы, крылья, одежда и анимация скелета.
import * as THREE from "three";
import { traits } from "./model";
import { Outfit } from "./extras";
import { SculptData, Sculpt, RGB, furGeometry, toGeometry } from "./sculpt";
import { Look, Palette, Plan, SPECIES, lookOf, sculptSpecies } from "./species";

const hsl = (h: number, s: number, l: number) => new THREE.Color().setHSL((((h % 360) + 360) % 360) / 360, s / 100, l / 100);
const rgb = (c: THREE.Color): RGB => [c.r, c.g, c.b];
const rnd = (a: number, b: number) => a + Math.random() * (b - a);
export const ELEMENT_COLORS = [0xff7a3d, 0x3dc8ff, 0x6dff7a];

export type Quality = "high" | "mid" | "low";
const Q: Record<Quality, { cell: number; layers: number }> = {
  high: { cell: 0.027, layers: 16 },
  mid: { cell: 0.036, layers: 8 },
  low: { cell: 0.05, layers: 4 },
};
/** Телефону — меньше слоёв меха, картинка почти та же, а кадров больше. */
export const autoQuality = (): Quality => (typeof matchMedia !== "undefined" && matchMedia("(pointer: coarse)").matches ? "mid" : "high");

export type Emote = "wave" | "dance" | "jump" | "sit" | "love" | "spin" | "sleep";
export type Motion = {
  t: number;
  dt: number;
  /** 0 стоит, 1 идёт, 2 бежит */
  speed?: number;
  air?: boolean;
  sleepy?: boolean;
  /** поворот на ходу: −1 вправо … 1 влево */
  turn?: number;
  /** вертикальная скорость: уши и хвост отстают от прыжка */
  vy?: number;
  /** куда смотреть относительно носа: поворот и наклон, рад; без него питомец глядит по сторонам сам */
  look?: [number, number] | null;
  /** занят (например, в бою): без привычек */
  busy?: boolean;
};
/** Мелкие привычки: питомец делает их сам, пока стоит. */
type Habit = "yawn" | "shake" | "stretch" | "sniff" | "nod" | "chase";
/** У каждого характера свои любимые привычки. */
const HABITS: Habit[][] = [
  ["stretch", "shake", "nod"],
  ["sniff", "nod", "yawn"],
  ["chase", "shake", "nod"],
  ["yawn", "stretch", "yawn"],
  ["sniff", "sniff", "chase"],
  ["nod", "sniff", "stretch"],
  ["nod", "stretch", "sniff"],
  ["shake", "yawn", "stretch"],
];
export type Pet3D = {
  root: THREE.Group;
  body: THREE.Group;
  mats: THREE.MeshStandardMaterial[];
  shiny: boolean;
  hue: number;
  species: number;
  /** высота макушки с ушами, в единицах сцены */
  height: number;
  update: (m: Motion) => void;
  emote: (k: Emote) => void;
  /** шевелить ртом столько секунд */
  talk: (sec: number) => void;
  /** отряхнуться: после воды и дождя */
  shake: () => void;
  /** густота меха: 1, 0.5 или 0.25. Издали разницы не видно, а рисовать легче */
  fluff: (k: number) => void;
  dispose: () => void;
};

/* ---------- шейдер шкурки ---------- */

const NOISE = /* glsl */ `
float gh(vec3 p){ p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y) * p.z); }
float gn(vec3 p){ vec3 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
  return mix(mix(mix(gh(i),gh(i+vec3(1,0,0)),f.x),mix(gh(i+vec3(0,1,0)),gh(i+vec3(1,1,0)),f.x),f.y),
             mix(mix(gh(i+vec3(0,0,1)),gh(i+vec3(1,0,1)),f.x),mix(gh(i+vec3(0,1,1)),gh(i+vec3(1,1,1)),f.x),f.y),f.z); }
vec2 gvor(vec3 p){ vec3 i = floor(p), f = fract(p); float d = 9.0, id = 0.0;
  for(int x=-1;x<=1;x++)for(int y=-1;y<=1;y++)for(int z=-1;z<=1;z++){ vec3 g=vec3(x,y,z); vec3 c=i+g+100.0;
    vec3 o=g+0.5+0.35*(vec3(gh(c),gh(c+7.1),gh(c+13.7))*2.0-1.0)-f; float q=dot(o,o); if(q<d){d=q;id=gh(c+3.3);} }
  return vec2(sqrt(d),id); }
float markSdf(vec2 p, float kind){
  if(kind<1.5){ float a=atan(p.x,p.y), n=0.6283; float r=length(p); a=abs(mod(a+n,2.0*n)-n); return r*cos(a)+r*sin(a)*0.55-0.52; }
  if(kind<2.5){ return max(length(p)-0.78, 0.66-length(p-vec2(0.38,0.12))); }
  if(kind<3.5){ p.y-=-0.55; p.x=abs(p.x); p/=1.25; if(p.y+p.x>1.0) return (length(p-vec2(0.25,0.75))-0.3536)*1.25; vec2 a=p-vec2(0.0,1.0); vec2 b=p-0.5*max(p.x+p.y,0.0); return sqrt(min(dot(a,a),dot(b,b)))*sign(p.x-p.y)*1.25; }
  if(kind<4.5){ p.x+=p.y*0.35; float a=max(abs(p.x+0.13)-0.2, max(-p.y-0.12, p.y-0.95)); float b=max(abs(p.x-0.13)-0.2, max(p.y-0.12, -p.y-0.95)); a+=max(0.0,p.y)*-0.05; b=max(b, abs(p.x-0.13)*2.2-(p.y+0.95)*0.6); return min(a,b); }
  if(kind<5.5){ p.y+=0.18; float r=length(p); float k=clamp(p.y,0.0,1.0); return max(r-0.95, abs(p.x)-0.52*sqrt(max(0.0,1.0-k))*(1.0-0.2*k)) + (p.y<0.0? max(0.0,r-0.52)*0.8:0.0); }
  return abs(p.x)*1.45+abs(p.y)*0.95-0.8;
}`;

const FRAG_COLOR = /* glsl */ `
{
  vec3 R = vRest;
  float grain = gn(R*34.0)*0.5 + gn(R*80.0)*0.5;
  diffuseColor.rgb *= 0.9 + 0.2*grain*uGrain + 0.1*(1.0-uGrain);
  float pm = smoothstep(0.35, 0.75, vPat);
  if(uPattern > 0.5 && uPattern < 1.5){
    vec2 v = gvor(R*vec3(4.6,4.6,4.0) + uSeed);
    float s = (1.0 - smoothstep(0.2+v.y*0.16, 0.25+v.y*0.16, v.x + (grain-0.5)*0.05)) * step(0.25, v.y);
    diffuseColor.rgb = mix(diffuseColor.rgb, uAcc, s*pm*0.85);
  } else if(uPattern > 1.5 && uPattern < 2.5){
    float w = gn(R*3.0+uSeed)*2.2;
    float s = smoothstep(0.35, 0.6, sin((R.z*0.55 + R.y*1.0)*21.0 + w*2.2 - abs(R.x)*5.0));
    float face = smoothstep(0.0, 0.16, uFace.z - R.z + max(0.0, R.y-uFace.y-0.12)*1.6);
    diffuseColor.rgb = mix(diffuseColor.rgb, uDark, s*pm*face*0.85);
  } else if(uPattern > 2.5){
    float k = smoothstep(uFace.y+0.25, 0.1, R.y + gn(R*4.0+uSeed)*0.16);
    diffuseColor.rgb = mix(diffuseColor.rgb, uAcc, k*max(pm,0.25)*0.75);
  }
  float front = smoothstep(uFace.z-0.12, uFace.z+0.05, R.z);
  // личная маска
  if(uMask > 0.5 && uMask < 1.5){ float b = (1.0 - smoothstep(0.035, 0.075, abs(R.x) + (R.y-uFace.y-0.1)*0.09)) * front * smoothstep(uFace.y-0.12, uFace.y+0.0, R.y); diffuseColor.rgb = mix(diffuseColor.rgb, uLight, b*0.9); }
  else if(uMask > 1.5){ vec2 q = vec2(abs(R.x)-uEye.x*1.12, (R.y-uEye.y+0.02)*0.9); float b = (1.0 - smoothstep(uEye.z*1.35, uEye.z*1.9, length(q))) * front; diffuseColor.rgb = mix(diffuseColor.rgb, uDark, b*0.8); }
  // румянец и веснушки
  vec2 ck = vec2(abs(R.x)-uEye.x-0.09, R.y-uEye.y+0.145);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(1.0,0.22,0.33), exp(-dot(ck*vec2(1.0,1.5),ck*vec2(1.0,1.5))*170.0)*0.62*front);
  if(uFreck > 0.5){ float f = min(length(ck-vec2(-0.045,0.03)), min(length(ck-vec2(0.0,0.045)), length(ck-vec2(-0.012,0.0)))); diffuseColor.rgb = mix(diffuseColor.rgb, uDark, (1.0-smoothstep(0.009,0.015,f))*front*0.75); }
}`;

const FRAG_GLOW = /* glsl */ `
{
  vec3 R = vRest;
  if(uMark > 0.5){
    vec2 q = (R.xy - uMarkPos.xy)/uMarkPos.z;
    float d = markSdf(q, uMark) ;
    float front = step(uFace.z-0.25, R.z);
    float a = (1.0 - smoothstep(-0.03, 0.07, d))*front;
    diffuseColor.rgb = mix(diffuseColor.rgb, uMarkCol, a);
    totalEmissiveRadiance += uMarkCol*(a*(0.75+0.35*sin(uTime*2.0)) + exp(-max(d,0.0)*3.2)*0.10*front);
  }
  float rim = pow(1.0 - clamp(dot(normalize(vNormal), normalize(vViewPosition)), 0.0, 1.0), 3.0);
  totalEmissiveRadiance += uRim * rim * uRimK;
  if(uCoat > 3.5){
    float h = clamp((R.y-0.12)/0.5, 0.0, 1.0);
    totalEmissiveRadiance += uLight*(1.0-h)*0.22 + uAcc*pow(gn(R*3.0+vec3(0.0,-uTime*0.35,0.0)),3.0)*0.55;
    diffuseColor.a *= 0.12 + 0.82*smoothstep(0.0, 0.85, h + (gn(R*7.0+vec3(0.0,-uTime*0.6,0.0))-0.5)*0.3);
  }
}`;

const FRAG_BUMP = /* glsl */ `
{
  vec3 R = vRest; float hgt = 0.0; float amp = 0.0;
  if(uCoat > 1.5 && uCoat < 3.5){
    float r = length(vec2(R.x, R.z-0.02));
    vec2 uv = vec2(atan(R.x, R.z-0.02)*(uCoat<2.5?6.5:5.0), R.y*(uCoat<2.5?15.0:11.0));
    float row = floor(uv.y); uv.x += mod(row,2.0)*0.5; vec2 f = vec2(fract(uv.x)-0.5, fract(uv.y));
    float s = length(vec2(f.x*1.15, (f.y-1.0)*0.85)); // нижний край чешуйки
    float cover = smoothstep(0.3,0.7,vPat) * (1.0 - smoothstep(uFace.z-0.22, uFace.z+0.02, R.z)*step(uFace.y-0.32, R.y));
    if(uCoat > 2.5) cover = max(cover, 0.35*step(R.y, uFace.y-0.25));
    float edge = smoothstep(0.66, 0.86, s) * (1.0 - smoothstep(0.96, 1.02, s));
    diffuseColor.rgb = mix(diffuseColor.rgb, uDark, edge*0.42*cover);
    diffuseColor.rgb = mix(diffuseColor.rgb, uLight, smoothstep(0.62, 0.2, s)*0.22*cover);
    hgt = gn(R*30.0); amp = 0.0012;
  } else { hgt = gn(R*(uCoat<0.5?60.0:26.0)); amp = uCoat<0.5 ? 0.004 : 0.0016; }
  vec3 sx = dFdx(-vViewPosition), sy = dFdy(-vViewPosition);
  vec3 r1 = cross(sy, normal), r2 = cross(normal, sx); float det = dot(sx, r1);
  vec2 dH = vec2(dFdx(hgt), dFdy(hgt))*amp;
  vec3 g = sign(det)*(dH.x*r1 + dH.y*r2);
  normal = normalize(abs(det)*normal - g);
}`;

type Uni = Record<string, { value: any }>;
function patch(m: THREE.MeshPhysicalMaterial, u: Uni, fur: boolean) {
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", `#include <common>\nattribute float aFur; attribute float aPat; ${fur ? "attribute float aLayer; varying float vLayer; uniform float uFurLen; uniform float uTime;" : ""} varying vec3 vRest; varying float vPat; varying float vFurK;`)
      .replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
        vRest = position; vPat = aPat; vFurK = aFur;
        ${fur ? `vLayer = aLayer; float fl_ = uFurLen*aFur*aLayer;
        vec3 dir_ = normalize(objectNormal + vec3(sin(uTime*1.7+position.y*6.0)*0.10, -0.55, -0.28)*aLayer);
        transformed += dir_*fl_;` : ""}`,
      );
    const decl = `#include <common>
      varying vec3 vRest; varying float vPat; varying float vFurK; ${fur ? "varying float vLayer;" : ""}
      uniform float uPattern, uMark, uMask, uFreck, uTime, uCoat, uRimK, uGrain, uSeed; uniform vec3 uAcc, uDark, uLight, uMarkPos, uMarkCol, uFace, uEye, uRim;\n${NOISE}`;
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", decl)
      .replace(
        "#include <color_fragment>",
        `${fur ? `float furA = 1.0; { vec3 c = vRest*62.0; vec3 id = floor(c); vec3 o = vec3(gh(id+1.0),gh(id+5.0),gh(id+9.0))*0.5+0.25; float d = length(fract(c)-o); float h = gh(id+17.0);
          float rr = mix(0.80, 0.18, vLayer);
          if(vFurK < 0.05 || h*1.15 < vLayer - 0.12 || d > rr) discard; furA = smoothstep(rr, rr*0.55, d); }` : ""}
        #include <color_fragment>\n${FRAG_COLOR}
        ${fur ? "diffuseColor.rgb *= mix(0.70, 1.14, vLayer); diffuseColor.a = mix(1.0, furA, vLayer);" : "if(uCoat<0.5) diffuseColor.rgb *= mix(1.0, 0.78, clamp(vFurK*1.4,0.0,1.0));"}`,
      )
      .replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>\n${FRAG_GLOW}`);
    if (!fur) sh.fragmentShader = sh.fragmentShader.replace("#include <normal_fragment_maps>", `#include <normal_fragment_maps>\n${FRAG_BUMP}`);
  };
  m.customProgramCacheKey = () => (fur ? "glimmo-fur" : "glimmo-skin");
}

/* ---------- глаза ---------- */

const eyeCache = new Map<string, HTMLCanvasElement>();
function eyeCanvas(hue: number, kind: number): HTMLCanvasElement {
  const key = `${Math.round(hue)}|${kind}`;
  const hit = eyeCache.get(key);
  if (hit) return hit;
  const N = 256;
  const c = document.createElement("canvas");
  c.width = c.height = N;
  const g = c.getContext("2d")!;
  const H = (s: number, l: number, a = 1) => `hsla(${hue}, ${s}%, ${l}%, ${a})`;
  g.fillStyle = H(60, 7);
  g.fillRect(0, 0, N, N);
  // радужка: тёмная сверху, светится снизу
  let gr = g.createLinearGradient(0, 40, 0, 226);
  gr.addColorStop(0, H(80, 14));
  gr.addColorStop(0.45, H(85, 34));
  gr.addColorStop(0.8, H(95, 58));
  gr.addColorStop(1, H(100, 76));
  g.fillStyle = gr;
  g.beginPath();
  g.ellipse(128, 132, 102, 104, 0, 0, 7);
  g.fill();
  // лучики радужки
  g.save();
  g.globalAlpha = 0.22;
  g.strokeStyle = H(100, 85);
  for (let i = 0; i < 44; i++) {
    const a = (i / 44) * Math.PI * 2;
    g.lineWidth = 1.5 + (i % 3);
    g.beginPath();
    g.moveTo(128 + Math.cos(a) * 54, 134 + Math.sin(a) * 54);
    g.lineTo(128 + Math.cos(a) * 92, 134 + Math.sin(a) * 92);
    g.stroke();
  }
  g.restore();
  // зрачок
  g.fillStyle = H(70, 5);
  g.beginPath();
  if (kind === 2) {
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2 - Math.PI / 2;
      const r = i % 2 ? 26 : 62;
      g.lineTo(128 + Math.cos(a) * r, 132 + Math.sin(a) * r);
    }
    g.fillStyle = H(100, 90);
  } else g.ellipse(128, 128, kind === 3 ? 34 : 50, 56, 0, 0, 7);
  g.fill();
  // тень века
  gr = g.createLinearGradient(0, 0, 0, 120);
  gr.addColorStop(0, "rgba(5,2,18,0.95)");
  gr.addColorStop(1, "rgba(5,2,18,0)");
  g.fillStyle = gr;
  g.fillRect(0, 0, N, 120);
  // блики
  g.fillStyle = "#fff";
  g.beginPath();
  g.ellipse(90, 84, 31, 35, -0.35, 0, 7);
  g.fill();
  g.beginPath();
  g.ellipse(168, 176, 15, 16, 0, 0, 7);
  g.fill();
  g.globalAlpha = 0.8;
  g.beginPath();
  g.ellipse(140, 62, 9, 9, 0, 0, 7);
  g.fill();
  g.globalAlpha = 1;
  eyeCache.set(key, c);
  return c;
}

/* ---------- кэш вылепленных тел ---------- */

type Built = { data: SculptData; s: Sculpt; plan: Plan };
const bodyCache = new Map<string, Built>();
function sculpted(key: string, make: () => { s: Sculpt; plan: Plan }, cell: number): Built {
  const k = `${key}|${cell}`;
  const hit = bodyCache.get(k);
  if (hit) {
    bodyCache.delete(k);
    bodyCache.set(k, hit);
    return hit;
  }
  const { s, plan } = make();
  const b = { s, plan, data: s.mesh(cell) };
  bodyCache.set(k, b);
  if (bodyCache.size > 40) bodyCache.delete(bodyCache.keys().next().value!);
  return b;
}

export function paletteOf(dna: number[]) {
  const t = traits(dna);
  const k = ((dna[26] ?? 128) / 255) * 2 - 1;
  const sat = 62 + (t.sat - 70) * 0.95;
  // жёлтые и зелёные тона на экране ярче, поэтому берём их чуть темнее
  const l = 54 - 8 * Math.exp(-(((t.hue - 85) / 55) ** 2)) + k * 5;
  return {
    t,
    main: hsl(t.hue, sat, l),
    dark: hsl(t.hue - 18, Math.min(62, sat), 17),
    light: hsl(t.hue + 14 + k * 14, 62, 86),
    accent: hsl(t.hue2, 78, 60),
    skin: hsl(346, 62, 74),
  };
}

/* ---------- сборка ---------- */

export function buildPet3D(dna: number[], stage: number, form = 0, outfit: Outfit = {}, quality: Quality = autoQuality()): Pet3D {
  const { t, ...C } = paletteOf(dna);
  const L: Look = lookOf(dna);
  const sp = SPECIES[L.species];
  const P: Palette = { main: rgb(C.main), dark: rgb(C.dark), light: rgb(C.light), accent: rgb(C.accent), skin: rgb(C.skin) };
  const bigTail = t.tail === 2;
  const { s, plan, data } = sculpted(`${dna.join()}|${stage}`, () => sculptSpecies(sp.id, P, L, stage, bigTail), Q[quality].cell);

  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);
  const mats: THREE.MeshStandardMaterial[] = [];
  const extraMats: THREE.Material[] = [];
  const geos: THREE.BufferGeometry[] = [];
  const texs: THREE.Texture[] = [];

  /* скелет */
  const bones: THREE.Bone[] = [];
  const B: Record<string, THREE.Bone> = {};
  const rest: Record<string, THREE.Vector3> = {};
  for (const d of s.bones) {
    const b = new THREE.Bone();
    b.name = d.name;
    rest[d.name] = new THREE.Vector3(...d.p);
    b.position.copy(rest[d.name]);
    if (d.parent) {
      b.position.sub(rest[d.parent]);
      B[d.parent].add(b);
    }
    B[d.name] = b;
    bones.push(b);
  }
  body.add(B.root);
  body.updateMatrixWorld(true);
  const skeleton = new THREE.Skeleton(bones);

  /* шкурка */
  const hr = plan.headR;
  const hd = plan.head;
  const markAt = s.hit([0, hd[1] + hr[1] * 0.62, 2], [0, 0, -1]).p;
  const coatN = { fur: 0, skin: 1, scales: 2, feathers: 3, ghost: 4 }[plan.coat];
  const radiant = stage === 3 && form === 1;
  const markCol = radiant ? hsl(48, 100, 68) : hsl(t.hue2, 95, 66);
  const u: Uni = {
    uPattern: { value: t.pattern },
    uMark: { value: stage >= 2 ? L.mark : 0 },
    uMask: { value: L.mask },
    uFreck: { value: L.freckles ? 1 : 0 },
    uTime: { value: 0 },
    uCoat: { value: coatN },
    uRimK: { value: coatN === 4 ? 0.9 : coatN === 1 ? 0.4 : 0.26 },
    uGrain: { value: coatN === 0 || coatN === 3 ? 1 : 0.35 },
    uSeed: { value: (dna[28] ?? 0) * 0.37 },
    uAcc: { value: C.accent },
    uDark: { value: C.dark },
    uLight: { value: C.light },
    uMarkPos: { value: new THREE.Vector3(0, markAt.y, 0.082) },
    uMarkCol: { value: markCol },
    uFace: { value: new THREE.Vector3(0, plan.eye.y, hd[2] + hr[2] * 0.55) },
    uEye: { value: new THREE.Vector3(plan.eye.x, plan.eye.y, plan.eye.r) },
    uRim: { value: t.shiny ? hsl(t.hue2, 90, 70) : hsl(t.hue + 10, 85, 72) },
    uFurLen: { value: plan.furLen },
  };
  const skinOpt: Partial<THREE.MeshPhysicalMaterialParameters> = {
    fur: { roughness: 0.92, sheen: 0.5, sheenRoughness: 0.6, sheenColor: C.light },
    skin: { roughness: 0.32, clearcoat: 0.75, clearcoatRoughness: 0.25 },
    scales: { roughness: 0.42, clearcoat: 0.5, clearcoatRoughness: 0.3, metalness: 0.08 },
    feathers: { roughness: 0.8, sheen: 0.35, sheenRoughness: 0.6, sheenColor: C.light },
    ghost: { roughness: 0.45, clearcoat: 0.25, transparent: true },
  }[plan.coat];
  const skin = new THREE.MeshPhysicalMaterial({ color: 0xffffff, vertexColors: true, emissive: C.main.clone().multiplyScalar(0.05), ...skinOpt });
  patch(skin, u, false);
  mats.push(skin);
  const geo = toGeometry(data);
  geos.push(geo);
  const bodyMesh = new THREE.SkinnedMesh(geo, skin);
  bodyMesh.castShadow = true;
  bodyMesh.receiveShadow = true;
  bodyMesh.frustumCulled = false;
  body.add(bodyMesh);
  bodyMesh.bind(skeleton, new THREE.Matrix4());
  let fluff = (_k: number) => {};
  if (plan.furLen > 0) {
    const fg = furGeometry(data, Q[quality].layers);
    const all = fg.index!.count;
    fluff = (k) => fg.setDrawRange(0, Math.round(all * k));
    geos.push(fg);
    const fm = new THREE.MeshPhysicalMaterial({ color: 0xffffff, vertexColors: true, emissive: C.main.clone().multiplyScalar(0.05), ...skinOpt, roughness: 1, alphaToCoverage: true });
    patch(fm, u, true);
    mats.push(fm);
    const fur = new THREE.SkinnedMesh(fg, fm);
    fur.frustumCulled = false;
    fur.receiveShadow = true;
    fur.userData.noShadow = true;
    body.add(fur);
    fur.bind(skeleton, new THREE.Matrix4());
  }

  /* мелкие детали крепятся к костям в координатах позы покоя */
  const mat = (c: THREE.Color | number, o: Partial<THREE.MeshPhysicalMaterialParameters> = {}) => {
    const m = new THREE.MeshPhysicalMaterial({ color: c, roughness: 0.4, ...o });
    mats.push(m);
    return m;
  };
  const glow = (c: THREE.Color | number, k = 1.6, o: Partial<THREE.MeshPhysicalMaterialParameters> = {}) => mat(c, { emissive: c, emissiveIntensity: k, ...o });
  const holder = (bone: string) => {
    const g = new THREE.Group();
    g.position.copy(rest[bone]).negate();
    B[bone].add(g);
    return g;
  };
  const head = holder("head");
  const torso = holder("body");
  const mesh = (g: THREE.BufferGeometry, m: THREE.Material, parent: THREE.Object3D, shadow = true) => {
    geos.push(g);
    const x = new THREE.Mesh(g, m);
    x.castShadow = shadow;
    parent.add(x);
    return x;
  };
  const face = (x: number, y: number) => s.hit([x, y, 2], [0, 0, -1]);
  const stick = (o: THREE.Object3D, h: { p: THREE.Vector3; n: THREE.Vector3 }, lift = 0) => {
    o.position.copy(h.p).addScaledVector(h.n, lift);
    o.lookAt(o.position.clone().add(h.n));
    return o;
  };
  /** Трубка по лицу через точки (x, y) — рот, усы, брови. */
  const line = (pts: [number, number][], r: number, m: THREE.Material, lift = 0.002) => {
    const c = new THREE.CatmullRomCurve3(pts.map(([x, y]) => { const h = face(x, y); return h.p.addScaledVector(h.n, lift); }));
    return mesh(new THREE.TubeGeometry(c, pts.length * 5, r, 7), m, head, false);
  };

  /* глаза */
  const eyes: THREE.Group[] = [];
  const eyeTex: THREE.Texture[] = [];
  /** весёлые прищуренные глаза-дуги */
  const smiles: THREE.Group[] = [];
  const furLift = plan.furLen * 0.32;
  const eyeSpots: { p: THREE.Vector3; n: THREE.Vector3; r: number }[] = [];
  const er = plan.eye.r * (stage === 1 ? 1.1 : 1);
  for (const d of [-1, 1]) {
    const h = face(plan.eye.x * d, plan.eye.y);
    // взгляд чуть ближе к прямому, чем нормаль щеки
    h.n.lerp(new THREE.Vector3(0, 0.02, 1), sp.id === "axolotl" ? 0.25 : 0.42).normalize();
    const g = new THREE.Group();
    stick(g, h, furLift - er * 0.1);
    head.add(g);
    eyes.push(g);
    eyeSpots.push({ ...h, r: er });
    const hue = t.eyes === 3 && d > 0 ? t.hue + 150 : t.hue2;
    const tex = new THREE.CanvasTexture(eyeCanvas(hue, t.eyes));
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    texs.push(tex);
    eyeTex.push(tex);
    const eg = new THREE.SphereGeometry(er, 32, 24);
    const pos = eg.getAttribute("position");
    const uv = eg.getAttribute("uv") as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) uv.setXY(i, 0.5 + (pos.getX(i) / er) * 0.5, 0.5 + (pos.getY(i) / er) * 0.5);
    const em = mat(0xffffff, { map: tex, emissiveMap: tex, emissive: 0xffffff, emissiveIntensity: 0.32, roughness: 0.08, clearcoat: 1, clearcoatRoughness: 0.03 });
    const ball = mesh(eg, em, g, false);
    ball.scale.set(0.94, 1.16, 0.42);
    const sm = new THREE.Group();
    stick(sm, h, furLift + er * 0.12);
    head.add(sm);
    const arc = new THREE.QuadraticBezierCurve3(new THREE.Vector3(-er * 0.85, -er * 0.25, 0), new THREE.Vector3(0, er * 1.15, er * 0.16), new THREE.Vector3(er * 0.85, -er * 0.25, 0));
    mesh(new THREE.TubeGeometry(arc, 16, er * 0.13, 8), mat(C.dark.clone().multiplyScalar(0.3), { roughness: 0.6 }), sm, false);
    sm.visible = false;
    smiles.push(sm);
    // тёмная оправа и ресничка
    const ring = mesh(new THREE.SphereGeometry(er * 1.06, 28, 18), mat(C.dark.clone().multiplyScalar(0.35), { roughness: 0.9 }), g, false);
    ring.scale.set(0.95, 1.17, 0.36);
    ring.position.z = -er * 0.05;
    const lash = new THREE.QuadraticBezierCurve3(new THREE.Vector3(er * 0.82 * d, er * 0.72, er * 0.12), new THREE.Vector3(er * 1.15 * d, er * 0.84, er * 0.06), new THREE.Vector3(er * 1.32 * d, er * 1.12, 0));
    mesh(new THREE.TubeGeometry(lash, 6, er * 0.05, 6), ring.material, g, false);
    if (t.eyes === 1) {
      const lid = mesh(new THREE.SphereGeometry(er * 1.12, 28, 14, 0, Math.PI * 2, 0, Math.PI / 2), mat(C.main.clone().lerp(C.dark, 0.18), { roughness: 0.8 }), g, false);
      lid.scale.set(0.96, 1.16, 0.47);
      lid.position.y = er * 0.36;
      lid.rotation.x = 0.12;
    }
  }

  /* нос, рот, усы */
  const ink = mat(C.dark.clone().multiplyScalar(0.4), { roughness: 0.6 });
  const mw = plan.mouthW;
  let jaw: THREE.Object3D | null = null;
  const my = plan.mouthY;
  if (plan.nose === "button") {
    const n = mesh(new THREE.SphereGeometry(0.052, 20, 16), mat(0x140a18, { roughness: 0.15, clearcoat: 1 }), head, false);
    const h = sp.id === "fox" ? face(0, hd[1] - 0.12) : face(0, hd[1] - 0.05);
    stick(n, h, 0.012);
    n.scale.set(1.25, 0.95, 0.8);
  } else if (plan.nose === "triangle") {
    const n = mesh(new THREE.SphereGeometry(0.034, 16, 12), mat(hsl(346, 65, 62), { roughness: 0.25, clearcoat: 0.8 }), head, false);
    stick(n, face(0, my + 0.045), 0.008);
    n.scale.set(1.35, 0.85, 0.7);
  } else if (plan.nose === "beak") {
    const m = mat(hsl(36, 92, 56), { roughness: 0.3, clearcoat: 0.6 });
    const h = face(0, my + 0.05);
    const up = mesh(new THREE.ConeGeometry(0.068, 0.2, 18), m, head);
    up.position.copy(h.p).add(new THREE.Vector3(0, -0.035, 0.045));
    up.rotation.x = Math.PI - 0.62;
    up.scale.set(1, 1, 0.8);
    const lo = mesh(new THREE.ConeGeometry(0.045, 0.1, 14), m, head, false);
    lo.position.copy(h.p).add(new THREE.Vector3(0, -0.085, 0.015));
    lo.rotation.x = Math.PI - 0.5;
    jaw = lo;
  } else if (plan.nose === "dots") {
    for (const d of [-1, 1]) stick(mesh(new THREE.SphereGeometry(0.011, 8, 6), ink, head, false), face(0.035 * d, my + 0.085), 0);
  }
  if (mw > 0) {
    if (plan.nose === "triangle") {
      line([[-mw, my + 0.012], [-mw * 0.62, my - 0.024], [0, my + 0.018]], 0.0085, ink, furLift * 0.4);
      line([[mw, my + 0.012], [mw * 0.62, my - 0.024], [0, my + 0.018]], 0.0085, ink, furLift * 0.4);
    } else line([[-mw, my + 0.03], [-mw * 0.55, my - 0.006], [0, my - 0.018], [mw * 0.55, my - 0.006], [mw, my + 0.03]], 0.0095, ink, furLift * 0.3);
    if (sp.id === "ghost" || sp.id === "bear" || L.temper === 2) {
      const tg = mesh(new THREE.SphereGeometry(0.03, 14, 10), mat(0xff6f91, { roughness: 0.35 }), head, false);
      stick(tg, face(0, my - 0.045), 0);
      tg.scale.set(1, 0.95, 0.4);
    }
    if (sp.id === "dragon" || L.temper === 0) {
      const f = mesh(new THREE.ConeGeometry(0.014, 0.045, 8), mat(0xffffff, { roughness: 0.2 }), head, false);
      const h = face(mw * 0.55, my - 0.012);
      f.position.copy(h.p).addScaledVector(h.n, 0.008);
      f.rotation.x = Math.PI;
    }
  }
  // открытый рот: виден, когда питомец говорит, зевает или радуется
  let gap: THREE.Group | null = null;
  if (plan.nose !== "beak") {
    const w = Math.max(mw * 0.62, 0.05);
    gap = new THREE.Group();
    stick(gap, face(0, my - 0.03), furLift * 0.55 + 0.004);
    head.add(gap);
    const cave = mesh(new THREE.SphereGeometry(1, 22, 16), mat(0x4a0f24, { roughness: 0.55 }), gap, false);
    cave.scale.set(w, w * 0.95, 0.022);
    const tg = mesh(new THREE.SphereGeometry(1, 16, 12), mat(0xff7a96, { roughness: 0.35, clearcoat: 0.5 }), gap, false);
    tg.scale.set(w * 0.62, w * 0.42, 0.024);
    tg.position.set(0, -w * 0.45, 0.004);
    gap.visible = false;
  }
  if (plan.whiskers) {
    const wm = new THREE.MeshBasicMaterial({ color: C.light, transparent: true, opacity: 0.75 });
    extraMats.push(wm);
    for (const d of [-1, 1])
      for (const k of [-1, 0, 1]) {
        const a = face(0.12 * d, my + 0.02 + k * 0.02).p;
        const c = new THREE.QuadraticBezierCurve3(a, a.clone().add(new THREE.Vector3(0.18 * d, 0.03 * k + 0.02, 0.03)), a.clone().add(new THREE.Vector3(0.36 * d, 0.07 * k - 0.015, -0.05)));
        mesh(new THREE.TubeGeometry(c, 8, 0.0035, 4), wm, head, false);
      }
  }

  /* рожки, хохолок, светлячки */
  const spin: THREE.Object3D[] = [];
  const big = stage === 3 ? 1 : 0.72;
  const top = (x: number, z: number) => s.hit([x, 3, z], [0, -1, 0]);
  if (stage >= 2 && t.horns === 3) {
    const m = mat(C.accent.clone().lerp(new THREE.Color(1, 1, 1), 0.25), { roughness: 0.18, clearcoat: 1, emissive: C.accent, emissiveIntensity: 0.35 });
    for (const d of [-1, 1]) {
      const a = top(plan.horn.x * d, plan.horn.z).p;
      const c = new THREE.CatmullRomCurve3([a.clone().add(new THREE.Vector3(0, -0.04, 0)), a.clone().add(new THREE.Vector3(0.05 * d, 0.11, -0.01).multiplyScalar(big)), a.clone().add(new THREE.Vector3(0.06 * d, 0.22, -0.07).multiplyScalar(big)), a.clone().add(new THREE.Vector3(0.01 * d, 0.32, -0.1).multiplyScalar(big))]);
      const g = new THREE.TubeGeometry(c, 24, 0.045 * big, 12);
      // сужаем к кончику и добавляем кольца
      const p = g.getAttribute("position") as THREE.BufferAttribute;
      const v = new THREE.Vector3();
      for (let i = 0; i <= 24; i++) {
        const o = c.getPointAt(i / 24);
        const k = (1 - (i / 24) ** 1.6 * 0.94) * (1 + 0.09 * Math.sin(i * 1.9));
        for (let j = 0; j <= 12; j++) p.setXYZ(i * 13 + j, ...(v.fromBufferAttribute(p, i * 13 + j).sub(o).multiplyScalar(k).add(o).toArray() as [number, number, number]));
      }
      g.computeVertexNormals();
      mesh(g, m, head);
    }
  } else if (stage >= 2 && t.horns === 1) {
    const m = mat(C.accent.clone().lerp(C.main, 0.35), { roughness: 0.85, sheen: 1, sheenColor: C.light });
    for (let i = 0; i < 5; i++) {
      const a = top((i - 2) * 0.032, plan.horn.z - 0.05 - Math.abs(i - 2) * 0.02).p;
      const lean = (i - 2) * 0.42;
      const tuft = mesh(new THREE.SphereGeometry(1, 14, 12), m, head);
      const len = (0.12 - Math.abs(i - 2) * 0.025) * big * L.fluff;
      tuft.scale.set(0.04, len, 0.06);
      tuft.position.copy(a).add(new THREE.Vector3(Math.sin(lean) * len * 0.8, Math.cos(lean) * len * 0.72, -0.04));
      tuft.rotation.set(-0.35, 0, -lean);
    }
  } else if (stage >= 2 && t.horns === 2) {
    const g = new THREE.Group();
    g.position.set(0, plan.hatY + 0.36, hd[2]);
    head.add(g);
    for (let i = 0; i < 3; i++) {
      const o = mesh(new THREE.SphereGeometry(0.034, 14, 10), glow(C.accent, 2.6), g, false);
      const a = (i / 3) * Math.PI * 2;
      o.position.set(Math.cos(a) * 0.36, Math.sin(a * 2) * 0.05, Math.sin(a) * 0.36);
    }
    g.userData.w = 0.9;
    spin.push(g);
  }

  /* крылья дракона */
  if (sp.id === "dragon") {
    const wm = mat(C.accent, { roughness: 0.45, side: THREE.DoubleSide, emissive: C.accent, emissiveIntensity: 0.18, clearcoat: 0.4 });
    const bm = mat(C.main.clone().lerp(C.dark, 0.25), { roughness: 0.5 });
    const k = [0, 0.55, 0.78, 1][stage] * 0.95;
    for (const d of [-1, 1]) {
      const h = holder(`wing${d < 0 ? "L" : "R"}`);
      const w = new THREE.Group();
      w.position.copy(rest[`wing${d < 0 ? "L" : "R"}`]);
      w.scale.set(d * k, k, k);
      w.rotation.set(-0.1, d * -0.42, 0);
      h.add(w);
      const tips = [[0.3, 0.44], [0.78, 0.36], [0.74, -0.02], [0.46, -0.2]];
      const sh = new THREE.Shape();
      sh.moveTo(0, 0);
      sh.quadraticCurveTo(0.12, 0.34, tips[0][0], tips[0][1]);
      sh.quadraticCurveTo(0.56, 0.52, tips[1][0], tips[1][1]);
      sh.quadraticCurveTo(0.62, 0.16, tips[2][0], tips[2][1]);
      sh.quadraticCurveTo(0.54, 0.0, tips[3][0], tips[3][1]);
      sh.quadraticCurveTo(0.24, -0.02, 0, -0.1);
      const g = new THREE.ShapeGeometry(sh, 10);
      const p = g.getAttribute("position");
      for (let i = 0; i < p.count; i++) p.setZ(i, -0.18 * p.getX(i) ** 2);
      g.computeVertexNormals();
      mesh(g, wm, w);
      const z = (x: number) => -0.18 * x * x;
      const rib = (pts: number[][], r: number) => mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map(([x, y]) => new THREE.Vector3(x, y, z(x)))), 14, r, 7), bm, w);
      rib([[0, 0], [0.12, 0.25], tips[0]], 0.028);
      rib([tips[0], [0.55, 0.47], tips[1]], 0.018);
      rib([tips[0], [0.55, 0.26], tips[2]], 0.014);
      rib([tips[0], [0.4, 0.16], tips[3]], 0.014);
    }
  }

  /* огонёк на хвосте */
  const flames: THREE.Object3D[] = [];
  const flame = (parent: THREE.Object3D, at: THREE.Vector3, r: number, c: THREE.Color) => {
    const pts = [[0, 0], [0.6, 0.16], [0.86, 0.5], [0.72, 1], [0.36, 1.6], [0.1, 2.1], [0, 2.3]];
    const prof = new THREE.SplineCurve(pts.map(([x, y]) => new THREE.Vector2(x * r, y * r))).getPoints(20).map((p) => new THREE.Vector2(Math.max(0, p.x), p.y));
    const g = new THREE.Group();
    g.position.copy(at);
    parent.add(g);
    const o = mesh(new THREE.LatheGeometry(prof, 18), glow(c, 1.6, { transparent: true, opacity: 0.8, depthWrite: false }), g, false);
    o.position.y = -r * 0.4;
    const i = mesh(new THREE.LatheGeometry(prof, 14), glow(c.clone().lerp(new THREE.Color(1, 1, 0.85), 0.75), 2.4), g, false);
    i.scale.setScalar(0.55);
    i.position.y = -r * 0.25;
    flames.push(g);
  };
  if (stage === 3 && t.tail === 1) flame(holder("tail3"), new THREE.Vector3(...plan.tailTip), 0.1, C.accent);

  /* стихия взрослого: огоньки, капли или листья кружат вокруг */
  if (stage === 3) {
    const el = (dna[10] ?? 0) % 3;
    const col = new THREE.Color(ELEMENT_COLORS[el]);
    const g = new THREE.Group();
    g.position.y = 0.62;
    body.add(g);
    for (let i = 0; i < 3; i++) {
      const o = new THREE.Group();
      const a = (i / 3) * Math.PI * 2;
      o.position.set(Math.cos(a) * 0.82, (i - 1) * 0.2, Math.sin(a) * 0.82);
      o.rotation.y = -a;
      g.add(o);
      if (el === 0) flame(o, new THREE.Vector3(), 0.032, col);
      else if (el === 1) {
        const b = mesh(new THREE.SphereGeometry(0.042, 16, 12), mat(0xbfefff, { roughness: 0.03, clearcoat: 1, transparent: true, opacity: 0.75, emissive: col, emissiveIntensity: 0.55 }), o, false);
        b.scale.y = 1.15;
      } else {
        const sh = new THREE.Shape();
        sh.moveTo(0, -0.07);
        sh.quadraticCurveTo(0.055, 0, 0, 0.08);
        sh.quadraticCurveTo(-0.055, 0, 0, -0.07);
        const b = mesh(new THREE.ShapeGeometry(sh, 8), glow(col, 0.7, { side: THREE.DoubleSide }), o, false);
        b.rotation.set(0.6, 0.7, 0.4);
      }
    }
    g.userData.w = 0.55;
    spin.push(g);
  }

  /* облик взрослого */
  if (radiant) {
    const h = mesh(new THREE.TorusGeometry(0.21, 0.018, 12, 48), glow(hsl(47, 100, 66), 1.8), head, false);
    h.position.set(0, plan.hatY + (outfit.hat ? 0.52 : 0.27), hd[2] - 0.06);
    h.rotation.x = Math.PI / 2 - 0.22;
    h.name = "halo";
  }
  if ((stage === 3 && form === 3) || L.temper === 7) {
    const bw = er * 0.9;
    for (const d of [-1, 1]) line([[(plan.eye.x - bw) * d, plan.eye.y + er * 1.32], [plan.eye.x * d, plan.eye.y + er * 1.62], [(plan.eye.x + bw) * d, plan.eye.y + er * 1.75]], 0.016, ink, furLift + 0.006);
  }

  /* ---------- одежда ---------- */
  const hat = new THREE.Group();
  hat.position.set(0, plan.hatY - 0.02, hd[2] - 0.02);
  hat.rotation.set(-0.08, 0, 0.1);
  head.add(hat);
  const cloth = (c: number) => mat(c, { roughness: 0.95, sheen: 1, sheenColor: new THREE.Color(1, 1, 1), sheenRoughness: 0.5 });
  if (outfit.hat === "crown") {
    const gold = mat(0xffc93a, { metalness: 0.9, roughness: 0.22, emissive: 0x5a3a00 });
    const sh: THREE.Vector2[] = [new THREE.Vector2(0.2, 0), new THREE.Vector2(0.215, 0.02), new THREE.Vector2(0.2, 0.04), new THREE.Vector2(0.205, 0.11), new THREE.Vector2(0.19, 0.11), new THREE.Vector2(0.185, 0.0), new THREE.Vector2(0.2, 0)];
    mesh(new THREE.LatheGeometry(sh, 40), gold, hat);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      const c = mesh(new THREE.ConeGeometry(0.05, 0.13, 4), gold, hat);
      c.position.set(Math.sin(a) * 0.197, 0.165, Math.cos(a) * 0.197);
      c.rotation.y = a;
      c.scale.z = 0.35;
      const b = mesh(new THREE.SphereGeometry(0.019, 10, 8), glow([0xff3f7a, 0x5ef2ff][i % 2], 0.7), hat, false);
      b.position.set(Math.sin(a) * 0.21, 0.07, Math.cos(a) * 0.21);
      const tip = mesh(new THREE.SphereGeometry(0.02, 10, 8), gold, hat, false);
      tip.position.set(Math.sin(a) * 0.197, 0.235, Math.cos(a) * 0.197);
    }
    const vel = mesh(new THREE.SphereGeometry(0.183, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2), cloth(0xb01e5a), hat);
    vel.scale.y = 0.75;
  } else if (outfit.hat === "tophat") {
    const felt = cloth(0x1b1530);
    const pts = [[0, 0.4], [0.18, 0.4], [0.195, 0.385], [0.165, 0.05], [0.18, 0.02], [0.3, 0.03], [0.315, 0.015], [0.3, 0], [0, 0]].map(([x, y]) => new THREE.Vector2(x, y));
    mesh(new THREE.LatheGeometry(pts.reverse(), 40), felt, hat);
    const b = mesh(new THREE.CylinderGeometry(0.176, 0.171, 0.06, 36, 1, true), mat(0xff4f86, { roughness: 0.35 }), hat, false);
    b.position.y = 0.09;
  } else if (outfit.hat === "beanie") {
    const g = new THREE.SphereGeometry(0.27, 48, 24, 0, Math.PI * 2, 0, Math.PI / 2);
    const p = g.getAttribute("position");
    for (let i = 0; i < p.count; i++) {
      const a = Math.atan2(p.getZ(i), p.getX(i));
      const k = 1 + 0.02 * Math.cos(a * 24);
      p.setXYZ(i, p.getX(i) * k, p.getY(i) * 1.05, p.getZ(i) * k);
    }
    g.computeVertexNormals();
    const cap = mesh(g, cloth(0x6b4dff), hat);
    cap.position.y = -0.07;
    const rim = mesh(new THREE.TorusGeometry(0.265, 0.045, 14, 48), cloth(0x59e6f2), hat);
    rim.rotation.x = Math.PI / 2;
    rim.position.y = -0.05;
    const pom = mesh(new THREE.IcosahedronGeometry(0.08, 3), cloth(0xff7fd0), hat);
    pom.position.y = 0.24;
  } else if (outfit.hat === "bow" || outfit.hat === "flower") {
    const g = new THREE.Group();
    const a = outfit.hat === "bow" ? 1 : -1;
    stick(g, s.hit([hr[0] * 1.1 * a, hd[1] + hr[1] * 1.35, hd[2] + 0.5], [-0.62 * a, -0.72, -0.62]), 0.03);
    head.add(g);
    if (outfit.hat === "bow") {
      const m = mat(0xff5cb0, { roughness: 0.35, sheen: 1, sheenColor: new THREE.Color(1, 0.8, 0.95) });
      for (const d of [-1, 1]) {
        const w = mesh(new THREE.SphereGeometry(0.1, 20, 14), m, g);
        w.scale.set(1.05, 0.72, 0.42);
        w.position.set(0.095 * d, 0.01, 0.01);
        w.rotation.z = 0.35 * d;
        const r = mesh(new THREE.ConeGeometry(0.045, 0.15, 12), m, g);
        r.position.set(0.055 * d, -0.09, 0);
        r.rotation.z = 0.45 * d;
        r.scale.z = 0.35;
      }
      mesh(new THREE.SphereGeometry(0.038, 14, 10), mat(0xff2f93, { roughness: 0.3 }), g, false).position.z = 0.03;
    } else {
      const pm = mat(0xffd3ee, { roughness: 0.5, emissive: 0xff7ac0, emissiveIntensity: 0.12 });
      for (let i = 0; i < 6; i++) {
        const b = (i / 6) * Math.PI * 2;
        const pt = mesh(new THREE.SphereGeometry(0.062, 16, 12), pm, g);
        pt.scale.set(1.15, 0.72, 0.35);
        pt.position.set(Math.cos(b) * 0.075, Math.sin(b) * 0.075, 0.012);
        pt.rotation.z = b;
      }
      const c = mesh(new THREE.SphereGeometry(0.04, 14, 10), mat(0xffd23f, { roughness: 0.6 }), g, false);
      c.position.z = 0.025;
      c.scale.z = 0.6;
    }
  }
  if (outfit.face) {
    const frame = outfit.face === "monocle" ? mat(0xffc93a, { metalness: 0.9, roughness: 0.2 }) : outfit.face === "hearts" ? mat(0xff2f8e, { roughness: 0.25, clearcoat: 1 }) : mat(0x120c26, { roughness: 0.2, clearcoat: 1 });
    const lens = outfit.face === "shades" ? mat(0x0c0818, { roughness: 0.04, metalness: 0.5, clearcoat: 1 }) : mat(outfit.face === "hearts" ? 0xff5ca8 : 0xd8f4ff, { roughness: 0.05, transparent: true, opacity: outfit.face === "hearts" ? 0.42 : 0.2, clearcoat: 1 });
    eyeSpots.forEach((e, i) => {
      if (outfit.face === "monocle" && i === 0) return;
      const g = new THREE.Group();
      const zz = Math.max(e.p.z, eyeSpots[1 - i].p.z);
      g.position.copy(e.p).addScaledVector(e.n, furLift + e.r * 0.42);
      g.position.z = Math.max(g.position.z, zz + e.r * 0.3);
      g.lookAt(g.position.clone().add(e.n.clone().lerp(new THREE.Vector3(0, 0, 1), 0.55)));
      head.add(g);
      const r = e.r * 1.24;
      const sh = new THREE.Shape();
      if (outfit.face === "hearts") {
        const k = r * 1.25;
        sh.moveTo(0, -0.95 * k);
        sh.bezierCurveTo(-1.5 * k, 0.05 * k, -0.85 * k, 1.15 * k, 0, 0.45 * k);
        sh.bezierCurveTo(0.85 * k, 1.15 * k, 1.5 * k, 0.05 * k, 0, -0.95 * k);
      } else if (outfit.face === "shades") {
        const w = r * 1.12;
        sh.moveTo(-w, r * 0.75);
        sh.lineTo(w, r * 0.75);
        sh.quadraticCurveTo(w * 1.05, -r * 0.95, 0, -r * 0.95);
        sh.quadraticCurveTo(-w * 1.05, -r * 0.95, -w, r * 0.75);
      } else sh.absarc(0, 0, r * 1.1, 0, Math.PI * 2, false);
      const pts = sh.getPoints(20).map((p) => new THREE.Vector3(p.x, p.y, 0));
      mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, true, "catmullrom", 0.1), 60, r * 0.09, 8, true), frame, g, false);
      mesh(new THREE.ShapeGeometry(sh, 20), lens, g, false).position.z = 0.002;
      if (outfit.face === "monocle") {
        const c = new THREE.CatmullRomCurve3([new THREE.Vector3(r, -r * 0.4, 0), new THREE.Vector3(r * 1.7, -r * 1.7, -0.02), new THREE.Vector3(r * 1.5, -r * 3, -0.08)]);
        mesh(new THREE.TubeGeometry(c, 16, 0.006, 5), frame, g, false);
      }
    });
    if (outfit.face !== "monocle") {
      const z = Math.max(eyeSpots[0].p.z, face(0, plan.eye.y + er * 0.3).p.z) + furLift + er * 0.45;
      const x = plan.eye.x - er * 1.1;
      const c = new THREE.QuadraticBezierCurve3(new THREE.Vector3(-x, plan.eye.y + er * 0.35, z), new THREE.Vector3(0, plan.eye.y + er * 0.75, z + 0.02), new THREE.Vector3(x, plan.eye.y + er * 0.35, z));
      mesh(new THREE.TubeGeometry(c, 10, er * 0.09, 7), frame, head, false);
    }
  }
  if (outfit.neck) {
    // обхват шеи меряем по самому телу, поэтому шарф сидит на любом виде
    const tilt = plan.gait === "quad" ? 0.2 : 0.03;
    const around = (y0: number, lift: number) =>
      Array.from({ length: 28 }, (_, i) => {
        const a = (i / 28) * Math.PI * 2;
        const y = y0 - Math.cos(a) * tilt;
        const h = s.hit([Math.sin(a) * 0.72, y, plan.neck.z + Math.cos(a) * 0.72], [-Math.sin(a), 0, -Math.cos(a)]);
        return h.p.add(new THREE.Vector3(Math.sin(a), 0, Math.cos(a)).multiplyScalar(lift + furLift));
      });
    const ringAt = (y: number, r: number, m: THREE.Material, lift = 0.02) => mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(around(y, lift), true), 80, r, 12, true), m, torso);
    const ny = plan.neck.y;
    const frontP = around(ny, 0.02)[0];
    if (outfit.neck === "scarf") {
      const a = cloth(0xf2476a);
      const b = cloth(0xffe3ea);
      ringAt(ny + 0.03, 0.055, a);
      ringAt(ny - 0.025, 0.05, a, 0.035);
      ringAt(ny + 0.004, 0.022, b, 0.075);
      for (const [dx, len, rot] of [[0.1, 0.3, 0.12], [0.17, 0.22, 0.32]]) {
        const e = mesh(new THREE.BoxGeometry(0.1, len, 0.035, 3, 6, 1), a, torso);
        e.position.copy(frontP).add(new THREE.Vector3(dx, -len / 2 - 0.02, 0.03));
        e.rotation.set(-0.12, 0.2, rot);
        const st = mesh(new THREE.BoxGeometry(0.102, 0.04, 0.038), b, e, false);
        st.position.y = -len / 2 + 0.04;
      }
    } else if (outfit.neck === "bowtie") {
      ringAt(ny, 0.014, mat(0x1d1640), 0.004);
      const m = mat(0x35d6e8, { roughness: 0.35, sheen: 1 });
      for (const d of [-1, 1]) {
        const w = mesh(new THREE.ConeGeometry(0.085, 0.14, 4), m, torso);
        w.position.copy(frontP).add(new THREE.Vector3(0.07 * d, 0, 0.03));
        w.rotation.set(0, 0, (Math.PI / 2) * d);
        w.scale.z = 0.45;
      }
      const k = mesh(new THREE.SphereGeometry(0.034, 14, 10), mat(0x1fa9bd), torso, false);
      k.position.copy(frontP).add(new THREE.Vector3(0, 0, 0.04));
    } else if (outfit.neck === "medal") {
      ringAt(ny + 0.02, 0.018, mat(0x4d6bff, { roughness: 0.5 }), 0.004);
      const g = new THREE.Group();
      g.position.copy(frontP).add(new THREE.Vector3(0, -0.09, 0.035));
      g.rotation.x = -0.1;
      torso.add(g);
      const gold = mat(0xffc93a, { metalness: 0.9, roughness: 0.2, emissive: 0x5a3a00 });
      const c = mesh(new THREE.CylinderGeometry(0.085, 0.085, 0.022, 36), gold, g);
      c.rotation.x = Math.PI / 2;
      mesh(new THREE.TorusGeometry(0.085, 0.012, 10, 36), gold, g, false);
      const st = new THREE.Shape();
      for (let i = 0; i < 10; i++) {
        const a = (i / 10) * Math.PI * 2 + Math.PI / 2;
        const r = i % 2 ? 0.024 : 0.055;
        if (i) st.lineTo(Math.cos(a) * r, Math.sin(a) * r);
        else st.moveTo(Math.cos(a) * r, Math.sin(a) * r);
      }
      mesh(new THREE.ShapeGeometry(st), mat(0xfff3b8, { roughness: 0.3, emissive: 0xffd85a, emissiveIntensity: 0.4 }), g, false).position.z = 0.014;
    }
  }

  const scale = [1, 0.72, 0.87, 1][stage];
  root.scale.setScalar(scale);
  let height = 0;
  for (let i = 1; i < data.position.length; i += 3) height = Math.max(height, data.position[i]);

  /* ---------- анимация ---------- */
  const wob = 0.9 + ((dna[9] ?? 0) % 10) / 45;
  const off = ((dna[29] ?? 0) / 255) * 10;
  let phase = 0;
  let sp1 = 0; // сглаженная скорость
  let air = 0;
  let tn = 0;
  let em: { k: Emote; t0: number } | null = null;
  let emoteReq: Emote | null = null;
  let nextLook = 0;
  let look = [0, 0];
  let lookNow = [0, 0];
  let twitch = -1;
  let open = 0;
  let clock = 0;
  let talkTill = -1;
  let habit: { k: Habit; t0: number } | null = null;
  let habitAt = rnd(3, 9);
  // пружины: x качает уши и хвост вперёд-назад, y подбрасывает
  const spr = { x: 0, vx: 0, y: 0, vy: 0, last: 0, lastVy: 0 };
  let gaze = [0, 0];
  let blinkAt = rnd(1, 3);
  const all = Object.values(B);
  const restRoot = B.root.position.clone();
  const restBody = B.body.position.clone();
  const restHead = B.head.position.clone();
  const halo = head.getObjectByName("halo");

  const update = ({ t: T, dt, speed = 0, air: inAir = false, sleepy = false, turn = 0, vy = 0, look: aim = null, busy = false }: Motion) => {
    clock = T;
    const time = (T + off) * wob;
    u.uTime.value = T + off;
    sp1 += (speed - sp1) * Math.min(1, dt * 9);
    air += ((inAir ? 1 : 0) - air) * Math.min(1, dt * 12);
    phase += dt * (6.5 + sp1 * 4.2) * Math.min(1, sp1 * 2);
    for (const b of all) b.rotation.set(0, 0, 0);
    B.root.position.copy(restRoot);
    B.body.position.copy(restBody);
    B.body.scale.setScalar(1);
    if (emoteReq) (em = { k: emoteReq, t0: T }), (emoteReq = null);

    const w = Math.min(1, sp1);
    const run = Math.max(0, sp1 - 1);
    const calm = 1 - w;
    const br = Math.sin(time * (sleepy ? 1.2 : 2.1));
    // дыхание
    B.body.scale.set(1 + br * 0.012 * calm, 1 + br * 0.018 * calm, 1 + br * 0.014 * calm);
    // взгляд по сторонам
    if (T > nextLook) {
      nextLook = T + rnd(1.6, 4.5);
      look = Math.random() < 0.35 ? [0, 0] : [rnd(-0.5, 0.5), rnd(-0.12, 0.16)];
      if (Math.random() < 0.4) twitch = T;
    }
    // сначала туда смотрят глаза, потом поворачивается голова
    const goal = aim ? [Math.max(-0.95, Math.min(0.95, aim[0])), Math.max(-0.35, Math.min(0.45, aim[1]))] : [look[0] * calm, look[1] * calm];
    for (const i of [0, 1]) {
      lookNow[i] += (goal[i] - lookNow[i]) * Math.min(1, dt * 4);
      const g = Math.max(-1, Math.min(1, (goal[i] - lookNow[i]) * 2.4 + (aim ? 0 : look[i] * 0.7)));
      gaze[i] += (g - gaze[i]) * Math.min(1, dt * 16);
    }
    for (const x of eyeTex) x.offset.set(-gaze[0] * 0.075, -gaze[1] * 0.06);
    // уши и хвост на пружинах отстают от рывков и прыжков
    if (dt > 0) {
      const ax = Math.max(-14, Math.min(14, (speed - spr.last) / dt));
      const ay = Math.max(-60, Math.min(60, (vy - spr.lastVy) / dt));
      spr.last = speed;
      spr.lastVy = vy;
      const h = Math.min(dt, 0.033);
      spr.vx += (-spr.x * 130 - spr.vx * 9 - ax * 2.6) * h;
      spr.vy += (-spr.y * 120 - spr.vy * 8 - ay * 0.55 - vy * 2.2) * h;
      spr.x = Math.max(-0.6, Math.min(0.6, spr.x + spr.vx * h));
      spr.y = Math.max(-0.75, Math.min(0.75, spr.y + spr.vy * h));
    }
    B.head.rotation.set(-lookNow[1] + (sleepy ? 0.28 + br * 0.03 : br * 0.015), lookNow[0], Math.sin(time * 0.8) * 0.035 * calm);

    const amp = w * (0.55 + run * 0.35);
    const sn = Math.sin(phase);
    const cs = Math.cos(phase);
    if (plan.gait === "quad") {
      B.legFL.rotation.x = sn * amp;
      B.legBR.rotation.x = sn * amp * 0.95;
      B.legFR.rotation.x = -sn * amp;
      B.legBL.rotation.x = -sn * amp * 0.95;
      B.body.position.y += Math.abs(cs) * 0.05 * w + run * Math.max(0, Math.sin(phase * 2)) * 0.05;
      B.body.rotation.x = run * Math.sin(phase * 2) * 0.09;
      B.body.rotation.z = sn * 0.03 * w;
      B.head.rotation.x -= run * Math.sin(phase * 2) * 0.09;
      if (sp.id === "axolotl") B.body.rotation.y = sn * 0.12 * w;
    } else if (plan.gait === "biped") {
      B.legBL.rotation.x = sn * amp * 1.15;
      B.legBR.rotation.x = -sn * amp * 1.15;
      B.body.position.y += Math.abs(cs) * 0.06 * w;
      B.body.rotation.z = sn * 0.09 * w;
      B.body.rotation.x = run * 0.16;
      B.head.rotation.z -= sn * 0.06 * w;
      const swing = sp.id === "owl" ? 0 : amp;
      B.armL.rotation.x = -sn * swing;
      B.armR.rotation.x = sn * swing;
      const rel = Math.sin(time * 1.3) * 0.05 * calm;
      B.armL.rotation.z = -rel - (sp.id === "owl" ? run * 0.8 : 0);
      B.armR.rotation.z = rel + (sp.id === "owl" ? run * 0.8 : 0);
    } else {
      B.body.position.y += 0.1 + Math.sin(time * 1.7) * 0.07;
      B.body.rotation.x = w * 0.26;
      B.head.rotation.x -= w * 0.16;
      B.body.rotation.z = Math.sin(time * 1.1) * 0.05;
      B.armL.rotation.set(-0.2 + w * 0.8, 0, Math.sin(time * 1.9) * 0.22);
      B.armR.rotation.set(-0.2 + w * 0.8, 0, -Math.sin(time * 1.9 + 0.6) * 0.22);
    }
    // в повороте тело наклоняется внутрь, голова смотрит туда же
    tn += (Math.max(-1, Math.min(1, turn)) - tn) * Math.min(1, dt * 7);
    B.body.rotation.z -= tn * (0.1 + run * 0.12) * w;
    B.head.rotation.y += tn * 0.38 * w;
    // хвост: волна по трём костям, в повороте отстаёт
    const tw = (sleepy ? 0.8 : 1.9) + w * 4;
    const ta = (sp.id === "cat" ? 0.26 : sp.id === "bear" || sp.id === "bunny" ? 0.1 : 0.2) * (sleepy ? 0.4 : 1);
    B.tail1.rotation.set(-w * 0.12, Math.sin(time * tw) * ta - tn * 0.3, 0);
    B.tail2.rotation.set(Math.sin(time * tw * 0.5) * 0.05, Math.sin(time * tw - 0.7) * ta * 1.2 - tn * 0.35, 0);
    B.tail3.rotation.set(Math.sin(time * tw * 0.5 - 0.6) * 0.09, Math.sin(time * tw - 1.4) * ta * 1.5 - tn * 0.4, 0);
    // уши
    const tq = twitch > 0 && T - twitch < 0.35 ? Math.sin(((T - twitch) / 0.35) * Math.PI * 3) * 0.22 : 0;
    const gill = sp.id === "axolotl" ? Math.sin(time * 2.2) * 0.12 : 0;
    B.earL.rotation.set(-w * 0.14 - run * 0.4 - Math.abs(sn) * 0.08 * w + (sleepy ? -0.15 : 0), gill, tq + (sleepy ? 0.3 : 0));
    B.earR.rotation.set(-w * 0.14 - run * 0.4 - Math.abs(sn) * 0.08 * w + (sleepy ? -0.15 : 0), -gill, sleepy ? -0.3 : 0);
    if (B.wingL) {
      const f = air > 0.1 ? Math.sin(time * 15) * 0.75 * air : Math.sin(time * 1.8) * 0.09 - 0.12 + run * Math.sin(phase * 2) * 0.25;
      B.wingL.rotation.set(0, -f * 0.9, f * 0.5);
      B.wingR.rotation.set(0, f * 0.9, -f * 0.5);
    }
    if (air > 0.02) {
      if (sp.id === "owl") {
        const f = 0.9 + Math.sin(time * 15) * 0.6;
        B.armL.rotation.z = -f * air;
        B.armR.rotation.z = f * air;
      } else if (B.armL && plan.gait === "biped") {
        B.armL.rotation.z = -1.3 * air;
        B.armR.rotation.z = 1.3 * air;
      }
      for (const n of ["legBL", "legBR"]) if (B[n]) B[n].rotation.x += 0.45 * air;
      for (const n of ["legFL", "legFR"]) if (B[n]) B[n].rotation.x -= 0.55 * air;
    }
    B.earL.rotation.x += spr.x * 0.6 + spr.y * 0.5;
    B.earR.rotation.x += spr.x * 0.6 + spr.y * 0.5;
    B.earL.rotation.z += Math.abs(spr.y) * 0.25;
    B.earR.rotation.z -= Math.abs(spr.y) * 0.25;
    B.tail1.rotation.x += spr.y * 0.45;
    B.tail2.rotation.x += spr.y * 0.6 + spr.x * 0.3;
    B.tail3.rotation.x += spr.y * 0.7 + spr.x * 0.4;
    // привычки: раз в несколько секунд, если питомец стоит и ничем не занят
    let want = 0;
    let squint = false;
    if (calm > 0.95 && !inAir && !em && !sleepy && !busy) {
      if (!habit && T > habitAt) habit = { k: HABITS[L.temper % HABITS.length][Math.floor(Math.random() * 3)], t0: T };
    } else if (habit && habit.k !== "shake") habit = null;
    if (habit) {
      const len = { yawn: 2.1, shake: 0.95, stretch: 2.2, sniff: 1.5, nod: 1.2, chase: 1.9 }[habit.k];
      const k = (T - habit.t0) / len;
      const e = Math.sin(Math.max(0, Math.min(1, k)) * Math.PI);
      if (k >= 1 || k < 0) {
        habit = null;
        habitAt = T + rnd(5, 13);
      } else if (habit.k === "yawn") {
        want = Math.min(1, e * 1.3);
        squint = e > 0.45;
        B.head.rotation.x -= e * 0.34;
      } else if (habit.k === "shake") {
        // встряхивается от носа к хвосту
        const w0 = (d: number) => Math.sin(T * 34 - d) * Math.max(0, Math.sin(Math.min(1, Math.max(0, k * 1.35 - d * 0.12)) * Math.PI));
        B.head.rotation.z += w0(0) * 0.3;
        B.body.rotation.z += w0(1) * 0.15;
        B.earL.rotation.z += w0(0.6) * 0.5;
        B.earR.rotation.z += w0(0.6) * 0.5;
        B.tail1.rotation.y += w0(1.8) * 0.35;
        B.tail2.rotation.y += w0(2.4) * 0.5;
        squint = e > 0.2;
      } else if (habit.k === "stretch") {
        if (plan.gait === "quad") {
          // передние лапы вперёд, корма вверх
          B.body.rotation.x += 0.26 * e;
          B.legFL.rotation.x -= 0.85 * e;
          B.legFR.rotation.x -= 0.85 * e;
          B.legBL.rotation.x -= 0.26 * e;
          B.legBR.rotation.x -= 0.26 * e;
          B.head.rotation.x -= 0.4 * e;
          B.tail1.rotation.x -= 0.3 * e;
        } else {
          B.body.scale.y *= 1 + 0.07 * e;
          B.head.rotation.x -= 0.24 * e;
          if (B.armL) (B.armL.rotation.z -= 1.9 * e), (B.armR.rotation.z += 1.9 * e);
        }
        squint = e > 0.6;
      } else if (habit.k === "sniff") {
        B.head.rotation.x += 0.3 * e + Math.sin(T * 17) * 0.045 * e;
        B.head.position.z = restHead.z + (0.03 + Math.sin(T * 17) * 0.012) * e;
      } else if (habit.k === "nod") {
        B.head.rotation.z += e * 0.3;
        B.earL.rotation.z += e * 0.2;
      } else {
        // погоня за своим хвостом
        B.root.rotation.y = k * k * (3 - 2 * k) * Math.PI * 4;
        B.head.rotation.y += 0.6 * e;
        B.tail1.rotation.y -= 0.6 * e;
        B.body.position.y += Math.abs(Math.sin(T * 13)) * 0.05 * e;
      }
    }
    if (habit?.k !== "sniff") B.head.position.z = restHead.z;
    // эмоции
    if (em) {
      const dur = { wave: 1.8, dance: 4, jump: 0.8, sit: 6, love: 1.8, spin: 0.9, sleep: 7 }[em.k];
      const k = (T - em.t0) / dur;
      if (k >= 1 || (w > 0.3 && (em.k === "sit" || em.k === "sleep"))) em = null;
      else {
        const e = Math.min(1, k * 8, (1 - k) * 8);
        const arm = B.armR ?? B.legFR;
        if (em.k === "wave") {
          if (plan.gait === "quad") arm.rotation.set((-1.5 + Math.sin(T * 14) * 0.25) * e, 0, 0.2 * e);
          else arm.rotation.set(-0.3 * e, 0, (2.0 + Math.sin(T * 14) * 0.35) * e);
          B.head.rotation.z = 0.16 * e;
        } else if (em.k === "dance") {
          const q = T * 8;
          B.root.position.y += Math.abs(Math.sin(q)) * 0.12 * e;
          B.body.rotation.z += Math.sin(q) * 0.2 * e;
          B.body.rotation.y += Math.sin(q * 0.5) * 0.5 * e;
          B.head.rotation.z -= Math.sin(q) * 0.24 * e;
          if (B.armL) (B.armL.rotation.z = -(1.1 + Math.sin(q) * 0.8) * e), (B.armR.rotation.z = (1.1 - Math.sin(q) * 0.8) * e);
        } else if (em.k === "jump" || em.k === "spin") {
          B.root.position.y += Math.sin(k * Math.PI) * 0.7;
          if (em.k === "spin") B.root.rotation.y = k * Math.PI * 2;
        } else if (em.k === "love") {
          B.head.rotation.z = Math.sin(T * 5) * 0.2 * e;
          B.root.position.y += Math.abs(Math.sin(T * 7)) * 0.05 * e;
        } else if (plan.gait === "quad") {
          // сесть: корма вниз
          B.body.rotation.x = -0.42 * e;
          B.body.position.y -= 0.1 * e;
          B.legBL.rotation.x = B.legBR.rotation.x = -0.9 * e;
          B.legFL.rotation.x = B.legFR.rotation.x = 0.42 * e;
          B.head.rotation.x += (em.k === "sleep" ? 0.7 : 0.36) * e;
        } else {
          B.body.position.y -= (plan.gait === "float" ? 0.12 : 0.17) * e;
          if (B.legBL) B.legBL.rotation.x = B.legBR.rotation.x = -1.35 * e;
          if (em.k === "sleep") B.head.rotation.x = 0.4 * e;
        }
      }
    }
    // моргание
    const shut = sleepy || em?.k === "sleep";
    let lid = shut ? 0.14 : 1;
    if (!shut) {
      const q = T - blinkAt;
      if (q > 0) lid = q < 0.16 ? Math.max(0.08, Math.abs(q - 0.08) / 0.08) : 1;
      if (q > 0.16) blinkAt = T + (Math.random() < 0.2 ? 0.12 : rnd(1.8, 5));
      if (em?.k === "love" || em?.k === "dance") lid = Math.min(lid, 0.5);
    }
    if (squint) lid = Math.min(lid, 0.3);
    // от счастья глаза превращаются в дуги
    const glad = !shut && (em?.k === "love" || em?.k === "dance" || (em?.k === "jump" && T - em.t0 > 0.1));
    for (const e of eyes) (e.scale.y = lid), (e.visible = !glad);
    for (const e of smiles) e.visible = glad;
    // рот: говорит, зевает, радуется
    if (T < talkTill) want = Math.max(want, 0.16 + 0.6 * Math.abs(Math.sin(T * 11.3) * Math.sin(T * 6.1 + 1)));
    else if (glad) want = Math.max(want, 0.75);
    else if (run > 0.5) want = Math.max(want, 0.35);
    open += (want - open) * Math.min(1, dt * 18);
    if (gap) {
      gap.visible = open > 0.04;
      gap.scale.set(0.72 + open * 0.28, Math.max(0.05, open), 1);
    }
    if (jaw) jaw.rotation.x = Math.PI - 0.5 + open * 0.55;
    for (const o of spin) o.rotation.y = T * o.userData.w;
    flames.forEach((f, i) => f.scale.set(1 + Math.sin(T * 11 + i) * 0.08, 1 + Math.sin(T * 14 + i * 2) * 0.17, 1));
    if (halo) halo.position.y = plan.hatY + (outfit.hat ? 0.52 : 0.27) + Math.sin(T * 1.6) * 0.02;
    if (t.shiny) {
      // сияющий: переливается, как перламутр
      const h = ((t.hue + T * 34) % 360) / 360;
      (u.uRim.value as THREE.Color).setHSL(h, 0.95, 0.68);
      u.uRimK.value = 1.15;
      (u.uAcc.value as THREE.Color).setHSL((h + 0.4) % 1, 0.8, 0.62);
    }
  };
  update({ t: 0, dt: 0 });

  return {
    root,
    body,
    mats,
    shiny: t.shiny,
    hue: t.hue,
    species: L.species,
    height: height * scale,
    update,
    emote: (k) => (emoteReq = k),
    talk: (sec) => (talkTill = clock + sec),
    fluff,
    shake: () => (habit = { k: "shake", t0: clock }),
    dispose: () => {
      geos.forEach((g) => g.dispose());
      mats.forEach((m) => m.dispose());
      extraMats.forEach((m) => m.dispose());
      texs.forEach((x) => x.dispose());
      skeleton.dispose();
    },
  };
}
