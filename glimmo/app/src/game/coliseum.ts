// Древний каменный колизей для арены. Готовых моделей и картинок нет: камень, песок и небо
// один раз рисует видеокарта, а потом они работают как обычные текстуры.
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { rng } from "./nature";

export const FLOOR = 0.2; // высота пола, на нём стоят бойцы
const PAVE = 7.4;
/** Трибуны открыты к зрителю: дуга строится вокруг дальней стороны. */
const ARC0 = Math.PI - 1.86;
const ARC = 3.72;

const LIB = /* glsl */ `
float h1(vec2 p){ vec3 q=fract(vec3(p.xyx)*0.1031); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
vec2 h2(vec2 p){ return vec2(h1(p),h1(p+37.7)); }
float n2(vec2 p,float per){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(h1(mod(i,per)),h1(mod(i+vec2(1,0),per)),f.x),mix(h1(mod(i+vec2(0,1),per)),h1(mod(i+1.,per)),f.x),f.y); }
float fb(vec2 p,float per){ float s=0.,a=.5; for(int i=0;i<6;i++){ s+=a*n2(p,per); p*=2.; per*=2.; a*=.5; } return s; }
float edgeV(vec2 p){ vec2 i=floor(p),f=fract(p); float a=9.,b=9.; for(int x=-1;x<=1;x++)for(int y=-1;y<=1;y++){ vec2 g=vec2(x,y); float d=length(g+h2(i+g)-f); if(d<a){b=a;a=d;}else b=min(b,d);} return b-a; }
float seg(vec2 p,vec2 a,vec2 b){ vec2 q=p-a,d=b-a; return length(q-d*clamp(dot(q,d)/dot(d,d),0.,1.)); }
struct S{ vec3 c; float h; float r; float g; };
`;

/** Пол: плиты кольцами, трещины, мох в стыках, занесённые песком края, лужи и светящиеся руны. */
const FLOOR_GLSL = /* glsl */ `
#define W 14.8
float rune(vec2 q,float id){ float d=9.; for(int i=0;i<4;i++){ float k=float(i);
  vec2 a=floor(h2(vec2(id,k))*3.)-1., b=floor(h2(vec2(id+9.,k))*3.)-1.; if(distance(a,b)<.5) b=-a+vec2(0.,1.); d=min(d,seg(q,a*vec2(.55,.8),b*vec2(.55,.8))); } return d; }
S surf(vec2 uv){
  vec2 p=(uv-.5)*W; float r=length(p), a=atan(p.y,p.x)/6.28318+.5;
  float big=fb(p*.45+50.,512.), mid=fb(p*2.3+20.,512.), fine=fb(p*11.+70.,1024.);
  vec2 wob=(vec2(fb(p*3.+11.,512.),fb(p*3.+91.,512.))-.5)*.07;
  float rr=length(p+wob), w=.62, k=floor(rr/w), v=fract(rr/w)*w;
  float n=k<1.?1.:floor(4.+k*5.2), au=fract(a+h1(vec2(k,3.)))*n, id=floor(au), arc=6.28318*(k+.5)*w/n;
  float du=min(fract(au),1.-fract(au))*arc, dv=min(v,w-v);
  float d=k<1.?w-rr:min(du,dv);
  float cid=h1(vec2(id,k*7.+1.)), chip=(mid-.5)*.05;
  float body=smoothstep(.008,.05,d+chip);
  float band=(k==3.||k==8.)?1.:0.;
  vec3 warm=mix(vec3(.40,.345,.275),vec3(.56,.50,.41),cid);
  warm=mix(warm,vec3(.36,.36,.37),step(.72,h1(vec2(id+5.,k)))*.7);
  warm=mix(warm,mix(vec3(.13,.125,.14),vec3(.2,.18,.185),cid),band*.85);
  vec3 c=warm*(.62+.52*fine+.3*(mid-.5));
  float h=body*(.05+cid*.016)+ (fine-.5)*.022*body + (mid-.5)*.02;
  float ro=.8-.18*fine;
  // трещины и сколы не на каждой плите
  float cr=edgeV(p*1.55+wob*7.); float crack=(1.-smoothstep(.0,.035,cr))*step(.55,h1(vec2(id+2.,k+4.)))*body;
  h-=crack*.022; c*=1.-crack*.6;
  float pit=smoothstep(.68,.78,n2(p*17.,1024.)); h-=pit*.006*body; c*=1.-pit*.22;
  // стыки: земля и мох
  float gap=1.-body; c=mix(c,vec3(.10,.08,.06),gap*.85);
  float moss=smoothstep(.5,.72,big+gap*.24+(fine-.5)*.3)*smoothstep(1.2,4.5,r);
  c=mix(c,mix(vec3(.10,.15,.045),vec3(.22,.27,.08),fine),moss*(.3+.6*gap)); h+=moss*gap*.03; ro=mix(ro,.95,moss);
  // два выбитых жёлоба и руны между ними
  float g=0.;
  float l1=abs(r-3.72), l2=abs(r-4.34), l3=abs(r-1.12); float ch=min(min(l1,l2),l3);
  float gr=1.-smoothstep(.008,.024,ch);
  float cells=28.; float ra=a*cells; vec2 q=vec2((fract(ra)-.5)*6.28318*4.03/cells/.2,(r-4.03)/.2);
  float ru=rune(q,floor(ra)); gr=max(gr,1.-smoothstep(.05,.12,ru));
  // звезда в центре
  float sa=abs(mod(atan(p.y,p.x)+.3927,.7854)-.3927); float st=abs(r*cos(sa)+r*sin(sa)*1.1-.78); gr=max(gr,(1.-smoothstep(.014,.032,st))*step(r,1.1));
  float worn=smoothstep(.25,.5,mid+.08); gr*=mix(.35,1.,worn);
  h-=gr*.03; g=gr; c*=1.-gr*.55;
  // лужи
  float pu=smoothstep(.60,.645,fb(p*.62+7.,512.)+(1.-body)*.03)*(1.-smoothstep(5.2,6.4,r));
  c=mix(c,c*.42,pu); ro=mix(ro,.16,pu); h=mix(h,.055,pu);
  // песок по краям
  float sd=smoothstep(.42,.75,smoothstep(4.4,7.3,r)*.85+(big-.5)*.9+(mid-.5)*.3-body*.05);
  float rip=sin((p.x*1.3+p.y*.6+mid*2.2)*16.)*.5+.5;
  c=mix(c,mix(vec3(.50,.375,.235),vec3(.66,.52,.345),fine),sd); h=mix(h,.062+rip*.006+fine*.012,sd); ro=mix(ro,.96,sd); g*=1.-sd;
  return S(c,h,ro,g);
}`;

/** Кладка: ряды блоков со сбитыми краями. Повторяется без швов. */
const WALL_GLSL = /* glsl */ `
#define W 3.2
S surf(vec2 uv){
  vec2 p=uv*W; float fine=fb(uv*24.,24.), mid=fb(uv*7.,7.);
  vec2 q=p+(vec2(fb(uv*9.,9.),fb(uv*9.+.5,9.))-.5)*.05;
  float row=floor(q.y/.4), x=q.x/.8+mod(row,2.)*.5+.18*h1(vec2(mod(row,8.),2.)), id=mod(floor(x),4.);
  float d=min(min(fract(x),1.-fract(x))*.8,min(fract(q.y/.4),1.-fract(q.y/.4))*.4);
  float cid=h1(vec2(id,mod(row,8.)+3.)), body=smoothstep(.006,.045,d+(mid-.5)*.05);
  vec3 c=mix(vec3(.43,.37,.29),vec3(.62,.555,.455),cid); c=mix(c,vec3(.44,.43,.42),step(.78,h1(vec2(id+7.,mod(row,8.))))*.6);
  c*=.6+.62*fine+.35*(mid-.5); float pit=smoothstep(.66,.78,n2(uv*60.,60.)); c*=1.-.3*pit; c=mix(c,vec3(.12,.095,.07),(1.-body)*.8);
  return S(c, body*(.045+cid*.02)+(fine-.5)*.03+(mid-.5)*.02-pit*.008, .92-.12*fine, 0.);
}`;

/** Травертин: слоистый камень с порами, из него ступени, колонны и арки. */
const TRAV_GLSL = /* glsl */ `
#define W 2.4
S surf(vec2 uv){
  float fine=fb(uv*22.,22.), mid=fb(uv*5.,5.), lay=fb(vec2(uv.x*4.,uv.y*26.),64.);
  lay=mix(n2(vec2(uv.x*4.,uv.y*30.+mid*0.),120.),fine,.4);
  float pore=smoothstep(.70,.80,n2(vec2(uv.x*22.,uv.y*66.),66.*22.)*.75+mid*.42);
  vec3 c=mix(vec3(.50,.435,.345),vec3(.70,.635,.525),lay*.65+mid*.4); c*=.74+.45*fine; c*=1.-pore*.5;
  float cr=(1.-smoothstep(0.,.03,abs(mid-.5)))*smoothstep(.45,.6,n2(uv*3.,3.)); c*=1.-cr*.35;
  return S(c,(fine-.5)*.028+(mid-.5)*.05-pore*.016-cr*.012,.86-.1*fine,0.);
}`;

const SAND_GLSL = /* glsl */ `
#define W 4.
S surf(vec2 uv){
  float fine=fb(uv*40.,40.), mid=fb(uv*6.,6.); float rip=sin((uv.x*10.+uv.y*4.)*6.28318+mid*9.)*.5+.5;
  vec3 c=mix(vec3(.47,.35,.215),vec3(.67,.53,.355),fine*.6+rip*.25+mid*.2); float st=smoothstep(.76,.84,n2(uv*34.,34.)); c=mix(c,vec3(.36,.32,.28),st*.7);
  return S(c,rip*.014+fine*.02+mid*.05+st*.018,.96,0.);
}`;

type Baked = { map: THREE.Texture; normalMap: THREE.Texture; roughnessMap: THREE.Texture; glow?: THREE.Texture; dispose: () => void };

/** Нарисовать поверхность видеокартой: цвет, рельеф и шероховатость. */
function bake(r: THREE.WebGLRenderer, size: number, glsl: string, tile: number, glow = false): Baked {
  const mat = new THREE.ShaderMaterial({
    depthTest: false,
    depthWrite: false,
    uniforms: { uMode: { value: 0 }, uE: { value: 1 / size } },
    vertexShader: "varying vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position.xy,0.,1.); }",
    fragmentShader: `precision highp float; varying vec2 vUv; uniform int uMode; uniform float uE;\n${LIB}${glsl}
    void main(){ S s=surf(vUv);
      if(uMode==0) gl_FragColor=vec4(s.c,1.);
      else if(uMode==1){ float k=1./(uE*W); vec3 n=normalize(vec3(-(surf(vUv+vec2(uE,0.)).h-s.h)*k,-(surf(vUv+vec2(0.,uE)).h-s.h)*k,1.)); gl_FragColor=vec4(n*.5+.5,1.); }
      else if(uMode==2) gl_FragColor=vec4(1.,s.r,0.,1.);
      else gl_FragColor=vec4(vec3(s.g),1.); }`,
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat);
  quad.frustumCulled = false;
  const cam = new THREE.Camera();
  const targets: THREE.WebGLRenderTarget[] = [];
  const shot = (mode: number, srgb = false) => {
    const rt = new THREE.WebGLRenderTarget(size, size, {
      depthBuffer: false,
      generateMipmaps: true,
      minFilter: THREE.LinearMipmapLinearFilter,
      wrapS: THREE.RepeatWrapping,
      wrapT: THREE.RepeatWrapping,
      anisotropy: 8,
      colorSpace: srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace,
    });
    rt.texture.repeat.setScalar(1 / tile);
    mat.uniforms.uMode.value = mode;
    r.setRenderTarget(rt);
    r.render(quad, cam);
    targets.push(rt);
    return rt.texture;
  };
  const out = { map: shot(0, true), normalMap: shot(1), roughnessMap: shot(2), glow: glow ? shot(3) : undefined };
  r.setRenderTarget(null);
  quad.geometry.dispose();
  mat.dispose();
  return { ...out, dispose: () => targets.forEach((t) => t.dispose()) };
}

/* ---------- небо ---------- */
export const SUN = new THREE.Vector3(-0.6, 0.62, 0.5).normalize();
export const HAZE = new THREE.Color(0.8, 0.62, 0.5);
/** Предзакатное небо с облаками и горами. Рисуется один раз на куб: им же освещается сцена. */
function bakeSky(r: THREE.WebGLRenderer, size: number) {
  const m = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: { uSun: { value: SUN } },
    vertexShader: "varying vec3 vD; void main(){ vD=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }",
    fragmentShader: `precision highp float; varying vec3 vD; uniform vec3 uSun;\n${LIB}
    float cl(vec2 p){ return fb(p,4096.); }
    void main(){ vec3 d=normalize(vD); float y=d.y;
      vec3 c=mix(vec3(1.35,.62,.24),vec3(.86,.46,.38),smoothstep(0.,.3,y)); c=mix(c,vec3(.17,.30,.62),smoothstep(.17,.55,y)); c=mix(c,vec3(.05,.12,.36),smoothstep(.35,1.,y));
      float sd=max(dot(d,uSun),0.); c+=vec3(1.,.62,.3)*(pow(sd,6.)*.5+pow(sd,60.)*1.6);
      // кучевые облака: освещены со стороны солнца
      vec2 cp=d.xz/(max(y,0.)+.16)*1.15+40.; float n=cl(cp)+.25*(cl(cp*3.1)-.5), l=cl(cp+normalize(uSun.xz)*.22)+.25*(cl((cp+normalize(uSun.xz)*.1)*3.1)-.5);
      float cd=smoothstep(.50,.68,n)*smoothstep(.02,.14,y); float lit=clamp(.55+(n-l)*3.4,0.,1.);
      vec3 cc=mix(vec3(.46,.24,.30),vec3(2.1,1.15,.55),lit); cc=mix(cc,vec3(1.6,.68,.30),smoothstep(.3,.04,y)*.6); c=mix(c,cc,cd*.92);
      // три гряды гор тают в дымке
      float az=atan(d.x,-d.z);
      for(int i=0;i<3;i++){ float k=float(i); float rg=fb(vec2(az*(2.2+k*1.3)+k*31.+60.,k*3.),4096.); float top=(.30-k*.075)*rg*1.35+.015; float in_=smoothstep(top+.004,top-.004,y);
        float rock=fb(vec2(az*22.,y*50.+az*13.)+k*9.+90.,4096.); vec3 mc=mix(vec3(.50,.33,.42),vec3(.20,.15,.22),k*.5)*(.75+.5*rock); mc=mix(mc,vec3(1.05,.52,.27),smoothstep(top,0.,y)*(.75-k*.15)); c=mix(c,mc,in_); }
      if(y<0.) c=mix(c,vec3(.46,.33,.22),smoothstep(0.,-.12,y));
      gl_FragColor=vec4(c,1.); }`,
  });
  const s = new THREE.Scene();
  const dome = new THREE.Mesh(new THREE.SphereGeometry(10, 48, 32), m);
  s.add(dome);
  const rt = new THREE.WebGLCubeRenderTarget(size, { type: THREE.HalfFloatType });
  new THREE.CubeCamera(0.1, 50, rt).update(r, s);
  const pm = new THREE.PMREMGenerator(r);
  const env = pm.fromCubemap(rt.texture);
  pm.dispose();
  dome.geometry.dispose();
  m.dispose();
  return { sky: rt.texture, env: env.texture, dispose: () => (rt.dispose(), env.dispose()) };
}

/* ---------- геометрия ---------- */
/** Протянуть профиль (радиус, высота) по дуге. Каждая грань отдельная, поэтому рёбра острые. */
function sweep(prof: [number, number][], seg = 90) {
  const pos: number[] = [];
  const nor: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  let v = 0;
  for (let j = 0; j + 1 < prof.length; j++) {
    const [r0, y0] = prof[j];
    const [r1, y1] = prof[j + 1];
    const len = Math.hypot(r1 - r0, y1 - y0);
    const nr = -(y1 - y0) / len;
    const ny = (r1 - r0) / len;
    const base = pos.length / 3;
    for (let i = 0; i <= seg; i++) {
      const a = ARC0 + (i / seg) * ARC;
      const s = Math.sin(a);
      const c = Math.cos(a);
      pos.push(s * r0, y0, c * r0, s * r1, y1, c * r1);
      nor.push(s * nr, ny, c * nr, s * nr, ny, c * nr);
      uv.push(a * r0, v, a * r0, v + len);
      if (i < seg) {
        const q = base + i * 2;
        idx.push(q, q + 1, q + 2, q + 2, q + 1, q + 3);
      }
    }
    v += len;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

/** Пролёт аркады. broken: верх обвалился. */
function bayGeo(broken: number) {
  const w = 1.1;
  const s = new THREE.Shape();
  const top: [number, number][] = [[[w, 3.5], [-w, 3.5]], [[w, 3.5], [0.75, 3.42], [0.5, 3.0], [0.12, 2.86], [-0.2, 2.62], [-0.52, 2.7], [-0.8, 2.2], [-w, 1.96]], [[w, 1.5], [0.95, 1.72], [0.7, 1.4]]][broken] as [number, number][];
  s.moveTo(-w, 0);
  if (broken === 2) {
    // остались только два обломанных столба
    s.lineTo(-0.66, 0).lineTo(-0.66, 1.9).lineTo(-0.86, 2.15).lineTo(-w, 2.0).lineTo(-w, 0);
    const s2 = new THREE.Shape().moveTo(0.66, 0).lineTo(w, 0);
    top.forEach(([x, y]) => s2.lineTo(x, y));
    s2.lineTo(0.66, 0);
    return new THREE.ExtrudeGeometry([s, s2], { depth: 0.8, bevelSize: 0.02, bevelThickness: 0.02, bevelSegments: 1 }).translate(0, 0, -0.4);
  }
  s.lineTo(-0.66, 0).lineTo(-0.66, 1.55);
  s.absarc(0, 1.55, 0.66, Math.PI, 0, true);
  s.lineTo(0.66, 0).lineTo(w, 0);
  top.forEach(([x, y]) => s.lineTo(x, y));
  s.lineTo(-w, 0);
  return new THREE.ExtrudeGeometry(s, { depth: 0.8, bevelSize: 0.02, bevelThickness: 0.02, bevelSegments: 1, curveSegments: 14 }).translate(0, 0, -0.4);
}

/** Колонна с каннелюрами, базой и капителью. */
function columnGeo(h: number, cut = false) {
  const shaft = new THREE.CylinderGeometry(0.145, 0.17, h - 0.4, 40, 6, false);
  const p = shaft.getAttribute("position");
  for (let i = 0; i < p.count; i++) {
    const a = Math.atan2(p.getZ(i), p.getX(i));
    const k = 1 - 0.09 * Math.abs(Math.sin(a * 10)) ** 0.7;
    // у обломка верх скошен
    const y = cut && p.getY(i) > (h - 0.4) / 2 - 0.01 ? p.getY(i) + p.getX(i) * 0.9 + Math.sin(a * 3) * 0.05 : p.getY(i);
    p.setXYZ(i, p.getX(i) * k, y, p.getZ(i) * k);
  }
  shaft.translate(0, h / 2, 0);
  shaft.computeVertexNormals();
  const parts: THREE.BufferGeometry[] = [shaft, new THREE.BoxGeometry(0.5, 0.1, 0.5).translate(0, 0.05, 0), new THREE.TorusGeometry(0.175, 0.045, 10, 28).rotateX(Math.PI / 2).translate(0, 0.15, 0)];
  if (!cut) parts.push(new THREE.CylinderGeometry(0.25, 0.15, 0.14, 28).translate(0, h - 0.17, 0), new THREE.BoxGeometry(0.54, 0.1, 0.54).translate(0, h - 0.05, 0));
  return mergeGeometries(parts.map((g) => (g.index ? g.toNonIndexed() : g)))!;
}

/** Зритель на трибуне: маленький глимм. Цвет шкурки задаёт каждый экземпляр. */
function fanGeo() {
  const paint = (g: THREE.BufferGeometry, c: number) => {
    const q = new THREE.Color(c);
    const n = g.getAttribute("position").count;
    g.setAttribute("color", new THREE.Float32BufferAttribute(Array.from({ length: n }, () => [q.r, q.g, q.b]).flat(), 3));
    return g.index ? g.toNonIndexed() : g;
  };
  const ear = (x: number) => paint(new THREE.ConeGeometry(0.075, 0.22, 8).rotateZ(-x * 2.2).translate(x, 0.67, 0), 0xe8e0e0);
  const eye = (x: number) => paint(new THREE.SphereGeometry(0.036, 8, 6).translate(x, 0.5, 0.185), 0x050408);
  const g = mergeGeometries([
    paint(new THREE.SphereGeometry(0.2, 14, 10).scale(1, 1.1, 0.9).translate(0, 0.2, 0), 0xffffff),
    paint(new THREE.SphereGeometry(0.205, 16, 12).scale(1.05, 0.92, 0.95).translate(0, 0.49, 0), 0xffffff),
    paint(new THREE.SphereGeometry(0.13, 10, 8).scale(1, 1.1, 0.5).translate(0, 0.19, 0.13), 0xffffff),
    ear(-0.12), ear(0.12), eye(-0.078), eye(0.078),
  ])!;
  return g;
}

export type Coliseum = {
  root: THREE.Group;
  sun: THREE.DirectionalLight;
  /** цвет и сила свечения рун */
  runes: (c: THREE.Color, k: number) => void;
  /** трибуны радуются: 0..1 */
  cheer: (k: number) => void;
  /** где горит огонь */
  fires: THREE.Vector3[];
  update: (t: number) => void;
  dispose: () => void;
};

export function makeColiseum(r: THREE.WebGLRenderer, scene: THREE.Scene, colors: [number, number], small: boolean): Coliseum {
  const root = new THREE.Group();
  const trash: { dispose: () => void }[] = [];
  const own = <T extends { dispose: () => void }>(x: T) => (trash.push(x), x);
  const rand = rng(41);
  const uT = { value: 0 };
  const uCheer = { value: 0.12 };

  const air = own(bakeSky(r, small ? 512 : 1024));
  scene.background = air.sky;
  scene.environment = air.env;
  scene.environmentIntensity = 0.4;
  scene.fog = new THREE.FogExp2(HAZE, 0.0075);

  const big = small ? 1024 : 2048;
  const floorT = own(bake(r, big, FLOOR_GLSL, 1, true));
  const wallT = own(bake(r, 1024, WALL_GLSL, 3.2));
  const travT = own(bake(r, 1024, TRAV_GLSL, 2.4));
  const sandT = own(bake(r, small ? 512 : 1024, SAND_GLSL, 1));

  /** Следы времени: подтёки, пыль у земли и мох на горизонтальных гранях. */
  const weather = (m: THREE.MeshStandardMaterial, moss: number) => {
    m.onBeforeCompile = (s) => {
      s.uniforms.uMoss = { value: moss };
      s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vW;").replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
        { vec4 q=vec4(transformed,1.);
        #ifdef USE_INSTANCING
        q=instanceMatrix*q;
        #endif
        vW=(modelMatrix*q).xyz; }`,
      );
      s.fragmentShader = s.fragmentShader.replace("#include <common>", `#include <common>\nvarying vec3 vW; uniform float uMoss;\n${LIB.replace(/struct S.*/, "")}`).replace(
        "#include <normal_fragment_maps>",
        `#include <normal_fragment_maps>
        { vec3 wn=inverseTransformDirection(normal,viewMatrix); float az=atan(vW.x,vW.z)*11.;
          float bigN=fb(vec2(az*.35+40.,vW.y*.6+length(vW.xz)*.4+20.),4096.), st=fb(vec2(az*2.6+90.,vW.y*.35+30.),4096.);
          diffuseColor.rgb*=mix(.66,1.16,bigN)*mix(1.,.52,smoothstep(.5,.72,st)*(1.-abs(wn.y)));
          diffuseColor.rgb*=mix(.55,1.,smoothstep(${FLOOR.toFixed(2)},1.,vW.y));
          float mo=smoothstep(.48,.66,bigN+max(wn.y,0.)*.16-.08+(st-.5)*.3)*uMoss; diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.13,.17,.05)*(.6+st),mo*.8); }`,
      );
    };
    m.customProgramCacheKey = () => "glimmo-weather";
    return m;
  };
  const stone = (t: Baked, moss = 0.6, color = 0xffffff) => own(weather(new THREE.MeshStandardMaterial({ map: t.map, normalMap: t.normalMap, roughnessMap: t.roughnessMap, color, normalScale: new THREE.Vector2(1.2, 1.2) }), moss));
  const wallM = stone(wallT);
  const travM = stone(travT);

  const put = (g: THREE.BufferGeometry, m: THREE.Material, cast = true) => {
    const o = new THREE.Mesh(own(g), m);
    o.castShadow = cast;
    o.receiveShadow = true;
    root.add(o);
    return o;
  };
  const many = (g: THREE.BufferGeometry, m: THREE.Material, list: { p: [number, number, number]; ry?: number; rx?: number; rz?: number; s?: number | [number, number, number]; c?: THREE.Color }[], cast = true) => {
    const im = own(new THREE.InstancedMesh(own(g), m, list.length));
    const o = new THREE.Object3D();
    list.forEach((q, i) => {
      o.position.set(...q.p);
      o.rotation.set(q.rx ?? 0, q.ry ?? 0, q.rz ?? 0, "YXZ");
      if (Array.isArray(q.s)) o.scale.set(...q.s);
      else o.scale.setScalar(q.s ?? 1);
      o.updateMatrix();
      im.setMatrixAt(i, o.matrix);
      if (q.c) im.setColorAt(i, q.c);
    });
    im.castShadow = cast;
    im.receiveShadow = true;
    root.add(im);
    return im;
  };
  const at = (a: number, d: number, y: number): [number, number, number] => [Math.sin(a) * d, y, Math.cos(a) * d];

  // свет: низкое тёплое солнце с тенями и холодный отсвет неба сзади
  const sun = new THREE.DirectionalLight(0xffc98c, 5.2);
  sun.position.copy(SUN).multiplyScalar(26);
  sun.castShadow = true;
  sun.shadow.mapSize.setScalar(2048);
  Object.assign(sun.shadow.camera, { left: -12, right: 12, top: 11, bottom: -10, near: 4, far: 46 });
  sun.shadow.bias = -0.0006;
  sun.shadow.normalBias = 0.03;
  const rim = new THREE.DirectionalLight(0x9fb6ff, 0.32);
  rim.position.set(4, 4, -8);
  root.add(sun, rim);

  // пол и песок вокруг
  const floorM = own(new THREE.MeshStandardMaterial({ map: floorT.map, normalMap: floorT.normalMap, roughnessMap: floorT.roughnessMap, emissiveMap: floorT.glow, emissive: 0xffffff, normalScale: new THREE.Vector2(1.15, 1.15) }));
  const floor = put(new THREE.CircleGeometry(PAVE, 96).rotateX(-Math.PI / 2), floorM, false);
  floor.position.y = FLOOR;
  const sandG = new THREE.RingGeometry(PAVE - 0.1, 34, 96, 24).rotateX(-Math.PI / 2);
  const sp = sandG.getAttribute("position");
  const su = sandG.getAttribute("uv");
  for (let i = 0; i < sp.count; i++) {
    const x = sp.getX(i);
    const z = sp.getZ(i);
    const d = Math.hypot(x, z);
    sp.setY(i, FLOOR - 0.012 + Math.min(1, Math.max(0, (d - 7.6) / 6)) * (Math.sin(x * 0.6) * Math.cos(z * 0.5) * 0.12));
    su.setXY(i, x / 4, -z / 4);
  }
  sandG.computeVertexNormals();
  put(sandG, own(new THREE.MeshStandardMaterial({ map: sandT.map, normalMap: sandT.normalMap, roughnessMap: sandT.roughnessMap })), false);

  // подиум и ступени трибун
  put(sweep([[8, FLOOR], [8, 1.5]]), wallM);
  const TIERS = 5;
  const steps: [number, number][] = [[7.94, FLOOR], [7.94, 0.42], [8, 0.46], [8, 0.461]];
  put(sweep(steps), travM);
  const seat: [number, number][] = [[8, 1.5], [7.86, 1.5], [7.86, 1.56], [7.8, 1.6], [7.8, 1.72], [8.36, 1.72]];
  for (let j = 0; j < TIERS; j++) seat.push([8.36 + j * 0.74, 2.02 + j * 0.42], [8.3 + j * 0.74, 2.02 + j * 0.42], [8.3 + j * 0.74, 2.1 + j * 0.42], [9.1 + j * 0.74, 2.1 + j * 0.42]);
  const topR = 8.36 + TIERS * 0.74;
  const topY = 2.1 + (TIERS - 1) * 0.42 + 0.35;
  seat.push([topR, topY], [topR + 1.8, topY]);
  put(sweep(seat), travM);

  // аркада наверху: часть пролётов разрушена
  const BAYS = 21;
  const aR = topR + 0.85;
  const kinds: number[] = Array.from({ length: BAYS }, (_, i) => ([3, 14].includes(i) ? 1 : [4, 5, 15].includes(i) ? 2 : 0));
  const step = ARC / BAYS;
  for (const k of [0, 1, 2])
    many(bayGeo(k), wallM, kinds.flatMap((q, i) => (q === k ? [{ p: at(ARC0 + (i + 0.5) * step, aR, topY), ry: ARC0 + (i + 0.5) * step + Math.PI, s: [(aR * step) / 2.2, 1, 1] as [number, number, number] }] : [])));
  const whole = kinds.map((k) => k === 0);
  const posts = Array.from({ length: BAYS + 1 }, (_, i) => i);
  many(columnGeo(2.75), travM, posts.filter((i) => whole[i] || whole[i - 1]).map((i) => ({ p: at(ARC0 + i * step, aR - 0.58, topY), ry: ARC0 + i * step })));
  many(columnGeo(1.3, true), travM, posts.filter((i) => !whole[i] && !whole[i - 1]).map((i) => ({ p: at(ARC0 + i * step, aR - 0.58, topY), ry: rand() * 6 })));
  // карниз над целыми пролётами
  const corn = kinds.flatMap((k, i) => (k ? [] : [ARC0 + (i + 0.5) * step]));
  many(new THREE.BoxGeometry(aR * step + 0.02, 0.2, 1.5), travM, corn.map((a) => ({ p: at(a, aR - 0.12, topY + 2.86), ry: a })));
  many(new THREE.BoxGeometry(aR * step + 0.04, 0.16, 1.24), travM, corn.map((a) => ({ p: at(a, aR - 0.05, topY + 3.58), ry: a })));

  // двое ворот в подиуме: из них выходят бойцы
  const iron = own(new THREE.MeshStandardMaterial({ color: 0x2a2624, metalness: 0.85, roughness: 0.5 }));
  const dark = own(new THREE.MeshBasicMaterial({ color: 0x080504 }));
  const gate = new THREE.Shape().moveTo(-0.92, 0).lineTo(-0.62, 0).lineTo(-0.62, 0.72);
  gate.absarc(0, 0.72, 0.62, Math.PI, 0, true);
  gate.lineTo(0.62, 0).lineTo(0.92, 0).lineTo(0.92, 1.62).lineTo(-0.92, 1.62).lineTo(-0.92, 0);
  const gates = [Math.PI - 0.74, Math.PI + 0.74];
  many(new THREE.ExtrudeGeometry(gate, { depth: 0.3, bevelSize: 0.025, bevelThickness: 0.025, bevelSegments: 2, curveSegments: 16 }), travM, gates.map((a) => ({ p: at(a, 7.95, FLOOR), ry: a + Math.PI })));
  many(new THREE.PlaneGeometry(1.3, 1.4).translate(0, 0.7, 0), dark, gates.map((a) => ({ p: at(a, 7.9, FLOOR), ry: a + Math.PI })), false);
  many(new THREE.CylinderGeometry(0.024, 0.024, 1.36, 8).translate(0, 0.68, 0), iron, gates.flatMap((a) => [-3, -2, -1, 0, 1, 2, 3].map((k) => ({ p: at(a + (k * 0.16) / 7.8, 7.8, FLOOR), ry: a }))));
  many(new THREE.BoxGeometry(1.24, 0.045, 0.03), iron, gates.flatMap((a) => [0.35, 0.75, 1.08].map((y) => ({ p: at(a, 7.8, FLOOR + y), ry: a }))));

  // жаровни на постаментах
  const fa = [Math.PI - 1.12, Math.PI - 0.26, Math.PI + 0.26, Math.PI + 1.12];
  many(new THREE.BoxGeometry(0.62, 0.95, 0.62).translate(0, 0.475, 0), travM, fa.map((a) => ({ p: at(a, 7.1, FLOOR), ry: a })));
  many(mergeGeometries([new THREE.BoxGeometry(0.76, 0.12, 0.76).translate(0, 0.98, 0), new THREE.BoxGeometry(0.76, 0.14, 0.76).translate(0, 0.07, 0)])!, travM, fa.map((a) => ({ p: at(a, 7.1, FLOOR), ry: a })));
  const bronze = own(new THREE.MeshStandardMaterial({ color: 0x9a6232, metalness: 1, roughness: 0.34, side: THREE.DoubleSide }));
  const bowl = new THREE.LatheGeometry([[0.09, 0], [0.12, 0.05], [0.06, 0.12], [0.16, 0.18], [0.34, 0.3], [0.42, 0.46], [0.45, 0.47], [0.39, 0.44], [0.3, 0.32]].map(([x, y]) => new THREE.Vector2(x, y)), 36);
  many(bowl, bronze, fa.map((a) => ({ p: at(a, 7.1, FLOOR + 1.04) })));
  many(new THREE.IcosahedronGeometry(0.1, 0), own(new THREE.MeshStandardMaterial({ color: 0x1a0c06, emissive: 0xff4a10, emissiveIntensity: 2.4, roughness: 1 })), fa.flatMap((a) => Array.from({ length: 12 }, () => {
    const p = at(a, 7.1, FLOOR + 1.42 + rand() * 0.06);
    return { p: [p[0] + (rand() - 0.5) * 0.44, p[1], p[2] + (rand() - 0.5) * 0.44] as [number, number, number], ry: rand() * 6, rx: rand() * 6, s: 0.7 + rand() * 0.6 };
  })), false);

  // знамёна цветов обеих сторон колышутся на ветру
  const cloth = (color: number, list: { p: [number, number, number]; ry: number; s?: [number, number, number] }[]) => {
    const c = document.createElement("canvas");
    c.width = 256;
    c.height = 640;
    const g = c.getContext("2d")!;
    const col = new THREE.Color(color).multiplyScalar(0.42);
    g.fillStyle = `#${col.getHexString()}`;
    g.beginPath();
    g.moveTo(0, 0);
    g.lineTo(256, 0);
    g.lineTo(256, 560);
    g.lineTo(128, 640);
    g.lineTo(0, 560);
    g.fill();
    g.strokeStyle = "#caa24e";
    g.lineWidth = 9;
    g.strokeRect(20, -20, 216, 556);
    g.lineWidth = 11;
    g.beginPath();
    g.arc(128, 250, 62, 0, 7);
    g.stroke();
    g.fillStyle = "#d9b45c";
    g.beginPath();
    for (let i = 0; i < 16; i++) {
      const q = i % 2 ? 20 : 48;
      g.lineTo(128 + Math.sin((i * Math.PI) / 8) * q, 250 + Math.cos((i * Math.PI) / 8) * q);
    }
    g.fill();
    // нити ткани
    for (let y = 0; y < 640; y += 3) {
      g.fillStyle = `rgba(0,0,0,${0.05 + rand() * 0.09})`;
      g.globalCompositeOperation = "source-atop";
      g.fillRect(0, y, 256, 1);
    }
    const t = own(new THREE.CanvasTexture(c));
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    const m = own(new THREE.MeshStandardMaterial({ map: t, alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.88 }));
    m.onBeforeCompile = (s) => {
      s.uniforms.uT = uT;
      s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nuniform float uT;").replace(
        "#include <beginnormal_vertex>",
        `float ph=instanceMatrix[3].x*1.7+instanceMatrix[3].z; float dn=1.-uv.y; float wv=sin(dn*7.-uT*2.3+ph)+.5*sin(dn*13.+uv.x*4.-uT*3.7+ph);
        vec3 objectNormal=normalize(vec3(-.35*cos(uv.x*9.+dn*3.-uT*1.6+ph)*dn,-.4*cos(dn*7.-uT*2.3+ph)*dn,1.));`,
      ).replace("#include <begin_vertex>", "vec3 transformed=position; transformed.z+=(wv*.05+sin(uv.x*9.+dn*3.-uT*1.6+ph)*.035)*dn;");
    };
    many(new THREE.PlaneGeometry(0.62, 1.55, 8, 20).translate(0, -0.775, 0), m, list);
  };
  const flags = posts.filter((i) => whole[i] && whole[i - 1] && i % 2 === 0);
  [0, 1].forEach((side) =>
    cloth(colors[side], [
      // на арене слева от зрителя стоит сторона A
      ...flags.filter((i) => (ARC0 + i * step > Math.PI ? 0 : 1) === side).map((i) => ({ p: at(ARC0 + i * step, aR - 0.8, topY + 2.72), ry: ARC0 + i * step + Math.PI, s: [1.1, 1.25, 1] as [number, number, number] })),
      ...[0.44, 1.0].map((d) => ({ p: at(Math.PI + (side ? -d : d), 7.76, 1.68), ry: Math.PI + (side ? -d : d) + Math.PI, s: [0.95, 0.8, 1] as [number, number, number] })),
    ]),
  );

  // зрители: у каждого свой ритм
  const fanM = own(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 }));
  fanM.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, { uT, uCheer });
    s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nuniform float uT,uCheer;").replace(
      "#include <begin_vertex>",
      `#include <begin_vertex>
      { float ph=fract(sin(dot(instanceMatrix[3].xz,vec2(12.9,78.2)))*4375.5)*6.28; float b=abs(sin(uT*(3.+ph*.35)+ph));
        transformed.y*=1.+(b-.5)*.1*uCheer; transformed.y+=b*b*.42*uCheer; transformed.x+=sin(uT*1.3+ph)*.05*position.y; }`,
    );
  };
  const fans: { p: [number, number, number]; ry: number; s: number; c: THREE.Color }[] = [];
  for (let j = 0; j < TIERS; j++) {
    const d = 8.78 + j * 0.74;
    const n = Math.floor((ARC * d) / 0.56);
    for (let i = 0; i < n; i++) {
      if (rand() < 0.3) continue;
      const a = ARC0 + ((i + 0.5 + (rand() - 0.5) * 0.4) / n) * ARC;
      fans.push({ p: at(a, d, 2.1 + j * 0.42), ry: a + Math.PI + (rand() - 0.5) * 0.4, s: 0.72 + rand() * 0.34, c: new THREE.Color().setHSL(rand() < 0.7 ? 0.04 + rand() * 0.08 : rand(), 0.12 + rand() * 0.32, 0.16 + rand() ** 1.6 * 0.5) });
    }
  }
  many(fanGeo(), fanM, fans);

  // обломки, упавшие колонны и трава у стен
  const chunk = new THREE.IcosahedronGeometry(0.2, 2);
  const cp = chunk.getAttribute("position");
  for (let i = 0; i < cp.count; i++) {
    const v = new THREE.Vector3().fromBufferAttribute(cp, i);
    const k = 0.78 + 0.32 * Math.abs(Math.sin(v.x * 17 + v.y * 9) * Math.cos(v.z * 13 + v.y * 5));
    cp.setXYZ(i, Math.max(-0.15, Math.min(0.15, v.x * k)), Math.max(-0.11, Math.min(0.12, v.y * k)), v.z * k);
  }
  chunk.computeVertexNormals();
  many(chunk, travM, Array.from({ length: 46 }, () => {
    const a = ARC0 + rand() * ARC;
    return { p: at(a, 7.05 + rand() * 0.8, FLOOR + 0.03), ry: rand() * 6, rx: rand(), s: 0.3 + rand() ** 2 * 1.3 };
  }));
  many(columnGeo(1.5, true), travM, [
    { p: at(Math.PI - 1.42, 6.9, FLOOR + 0.24), rz: Math.PI / 2, ry: 0.7, s: 1.5 },
    { p: at(Math.PI + 1.4, 7.0, FLOOR), ry: 1, s: 1.5 },
  ]);
  const blade = new THREE.BufferGeometry();
  blade.setAttribute("position", new THREE.Float32BufferAttribute([-0.5, 0, 0, 0.5, 0, 0, -0.32, 0.5, 0.06, 0.32, 0.5, 0.06, 0, 1, 0.22], 3));
  blade.setAttribute("normal", new THREE.Float32BufferAttribute(Array.from({ length: 5 }, () => [0, 0.9, 0.4]).flat(), 3));
  blade.setIndex([0, 1, 2, 2, 1, 3, 2, 3, 4]);
  const grassM = own(new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, roughness: 0.8 }));
  grassM.onBeforeCompile = (s) => {
    s.uniforms.uT = uT;
    s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nuniform float uT; varying float vH;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvH=position.y; transformed.z+=sin(uT*1.8+instanceMatrix[3].x*2.+instanceMatrix[3].z)*.25*vH*vH;");
    s.fragmentShader = s.fragmentShader.replace("#include <common>", "#include <common>\nvarying float vH;").replace("#include <color_fragment>", "#include <color_fragment>\ndiffuseColor.rgb*=mix(.35,1.1,vH);");
  };
  many(blade, grassM, Array.from({ length: small ? 60 : 130 }, () => [ARC0 + rand() * ARC, 7.25 + rand() * 0.6] as const).flatMap(([a, d]) => Array.from({ length: 14 }, () => {
    const p = at(a, d, FLOOR);
    const h = 0.12 + rand() * 0.26;
    return { p: [p[0] + (rand() - 0.5) * 0.3, p[1], p[2] + (rand() - 0.5) * 0.3] as [number, number, number], ry: rand() * 6.28, rx: (rand() - 0.5) * 0.5, s: [0.022, h, h] as [number, number, number], c: new THREE.Color().setHSL(0.17 + rand() * 0.08, 0.42, 0.2 + rand() * 0.16) };
  })), false);

  const glow = new THREE.Color(1, 0.62, 0.25);
  return {
    root,
    sun,
    fires: fa.map((a) => new THREE.Vector3(...at(a, 7.1, FLOOR + 1.44))),
    runes: (c, k) => {
      glow.lerp(c, 0.12);
      floorM.emissive.copy(glow);
      floorM.emissiveIntensity = k;
    },
    cheer: (k) => (uCheer.value = k),
    update: (t) => (uT.value = t),
    dispose: () => trash.forEach((d) => d.dispose()),
  };
}
