// Боевые эффекты арены: частицы, пламя, стихийные шары, щит и круги на камне.
import * as THREE from "three";

const N = /* glsl */ `
float h3(vec3 p){ p=fract(p*vec3(.1031,.1030,.0973)); p+=dot(p,p.yxz+33.33); return fract((p.x+p.y)*p.z); }
float n3(vec3 p){ vec3 i=floor(p),f=fract(p); f=f*f*(3.-2.*f); return mix(mix(mix(h3(i),h3(i+vec3(1,0,0)),f.x),mix(h3(i+vec3(0,1,0)),h3(i+vec3(1,1,0)),f.x),f.y),mix(mix(h3(i+vec3(0,0,1)),h3(i+vec3(1,0,1)),f.x),mix(h3(i+vec3(0,1,1)),h3(i+vec3(1,1,1)),f.x),f.y),f.z); }
float f3(vec3 p){ return n3(p)*.55+n3(p*2.1)*.3+n3(p*4.3)*.15; }`;
/** Яркость больше единицы уходит в свечение, а цвет сохраняется и без него. */
const OUT = "\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n";

export const enum Kind { Glow, Smoke, Leaf, Drop }
export type Puff = { at: THREE.Vector3; vel: THREE.Vector3; life: number; size: number; color: THREE.Color; kind: Kind; /** ускорение вниз; меньше нуля — всплывает */ g?: number; drag?: number; grow?: number };

/** Облако частиц: процессор задаёт только старт, а полёт считает видеокарта. */
export class Puffs {
  readonly points: THREE.Points;
  private i = 0;
  private a: Record<string, THREE.BufferAttribute> = {};
  private u = { uT: { value: 0 }, uH: { value: 600 } };
  constructor(private n: number, additive: boolean) {
    const g = new THREE.BufferGeometry();
    const add = (k: string, s: number) => g.setAttribute(k, (this.a[k] = new THREE.BufferAttribute(new Float32Array(n * s), s).setUsage(THREE.DynamicDrawUsage)));
    add("position", 3);
    add("aV", 3);
    add("aC", 3);
    add("aT", 4); // рождение, жизнь, размер, вид
    add("aP", 3); // тяжесть, торможение, рост
    const m = new THREE.ShaderMaterial({
      uniforms: this.u,
      transparent: true,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      vertexShader: `attribute vec3 aV,aC,aP; attribute vec4 aT; uniform float uT,uH; varying vec3 vC; varying vec3 vK;
      void main(){ float t=uT-aT.x, k=t/max(aT.y,.001); vC=aC; vK=vec3(k,aT.w,aT.x*13.);
        if(k<0.||k>=1.){ gl_Position=vec4(2.,2.,2.,1.); gl_PointSize=0.; return; }
        vec3 p=position+aV*(1.-exp(-aP.y*t))/aP.y; p.y=max(p.y-.5*aP.x*t*t,.22);
        if(aT.w>1.5&&aT.w<2.5) p.xz+=vec2(sin(t*5.+vK.z),cos(t*4.+vK.z))*.12;
        vec4 mv=modelViewMatrix*vec4(p,1.); gl_Position=projectionMatrix*mv; gl_PointSize=aT.z*(1.+aP.z*k)*uH/-mv.z; }`,
      fragmentShader: `varying vec3 vC; varying vec3 vK;\n${N}
      void main(){ vec2 q=gl_PointCoord*2.-1.; float r=length(q), a=0.; vec3 c=vC; float fade=1.-vK.x;
        if(vK.y<.5){ a=exp(-r*r*5.)*(1.-smoothstep(.8,1.,r))*fade; c*=1.+2.*exp(-r*r*18.); }
        else if(vK.y<1.5){ float n=f3(vec3(q*1.7+vK.z,vK.x*1.6+vK.z)); a=smoothstep(1.,.1,r+(n-.5)*.9)*smoothstep(0.,.12,vK.x)*fade*fade*.55; c*=.65+.7*n; }
        else if(vK.y<2.5){ float w=vK.z+vK.x*9.; q=mat2(cos(w),-sin(w),sin(w),cos(w))*q; q.y/=.35+.6*abs(sin(w*1.7)); a=step(length(vec2(q.x*2.1/(1.-q.y*q.y*.75),q.y)),.95)*step(abs(q.y),.98)*min(1.,fade*3.); c*=.6+.6*smoothstep(0.,.08,abs(q.x))+.3*q.y; }
        else { a=smoothstep(1.,.75,r)*min(1.,fade*3.); c=c*(.35+.5*r)+vec3(1.4)*smoothstep(.3,.05,length(q-vec2(-.3,-.35))); }
        if(a<.004) discard; gl_FragColor=vec4(c,a);${OUT}}`,
    });
    this.points = new THREE.Points(g, m);
    this.points.frustumCulled = false;
  }
  add(p: Puff) {
    const i = (this.i = (this.i + 1) % this.n);
    this.a.position.setXYZ(i, p.at.x, p.at.y, p.at.z);
    this.a.aV.setXYZ(i, p.vel.x, p.vel.y, p.vel.z);
    this.a.aC.setXYZ(i, p.color.r, p.color.g, p.color.b);
    this.a.aT.setXYZW(i, this.u.uT.value, p.life, p.size, p.kind);
    this.a.aP.setXYZ(i, p.g ?? 0, p.drag ?? 1, p.grow ?? 0);
    for (const k in this.a) this.a[k].needsUpdate = true;
  }
  /** h — высота кадра в точках: размер частиц не зависит от экрана. */
  update(t: number, h: number, fov: number) {
    this.u.uT.value = t;
    this.u.uH.value = h / (2 * Math.tan((fov * Math.PI) / 360));
  }
  dispose() {
    this.points.geometry.dispose();
    (this.points.material as THREE.Material).dispose();
  }
}

/** Языки пламени: плоскость всегда повёрнута к камере, форму рисует шум. */
export function makeFlames(at: THREE.Vector3[]) {
  const uT = { value: 0 };
  const m = new THREE.ShaderMaterial({
    uniforms: { uT },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: `varying vec2 vUv; varying float vS; void main(){ vUv=uv; vS=instanceMatrix[3].x*3.1; vec4 mv=viewMatrix*vec4(instanceMatrix[3].xyz,1.);
      vec3 up=(viewMatrix*vec4(0.,1.,0.,0.)).xyz; mv.xyz+=vec3(1.,0.,0.)*position.x+up*position.y+vec3(0.,0.,.1); gl_Position=projectionMatrix*mv; }`,
    fragmentShader: `varying vec2 vUv; varying float vS; uniform float uT;\n${N}
    void main(){ vec2 p=vec2(vUv.x*2.-1.,vUv.y); float t=uT*1.7+vS;
      p.x+=(f3(vec3(p.x*1.4,p.y*2.6-t*1.6,t*.4+vS))-.5)*1.1*p.y;
      float n=f3(vec3(p.x*3.2,p.y*2.9-t*2.1,t*.7+vS)); float w=mix(.62,.05,pow(max(p.y,0.),.75))*smoothstep(-.02,.1,p.y);
      float d=smoothstep(w,w*.12,abs(p.x))*smoothstep(1.,.25,p.y+(n-.5)*.9); d*=.45+1.1*n;
      vec3 c=mix(vec3(.8,.07,.0),vec3(1.9,.55,.05),smoothstep(.15,.6,d)); c=mix(c,vec3(2.9,1.75,.55),smoothstep(.62,1.15,d));
      float a=smoothstep(.03,.4,d); gl_FragColor=vec4(c*a,1.);${OUT}}`,
  });
  const mesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(1.15, 1.5).translate(0, 0.66, 0), m, at.length);
  at.forEach((p, i) => mesh.setMatrixAt(i, new THREE.Matrix4().makeTranslation(p)));
  mesh.frustumCulled = false;
  return { mesh, update: (t: number) => void (uT.value = t), dispose: () => (mesh.geometry.dispose(), m.dispose(), mesh.dispose()) };
}

/** Стихийный шар: 0 — огонь, 1 — вода, 2 — лист. */
export function makeOrb() {
  const u = { uT: { value: 0 }, uK: { value: 0 }, uA: { value: 0 } };
  const m = new THREE.ShaderMaterial({
    uniforms: u,
    transparent: true,
    depthWrite: false,
    vertexShader: `uniform float uT,uK; varying vec3 vP,vN,vV;\n${N}
    void main(){ vP=position; float a=uK<.5?.34:.2; vec3 p=position*(1.+(f3(position*2.6+vec3(0.,-uT*3.,uT))-.45)*a*2.); vec4 mv=modelViewMatrix*vec4(p,1.); vN=normalize(normalMatrix*normal); vV=normalize(-mv.xyz); gl_Position=projectionMatrix*mv; }`,
    fragmentShader: `uniform float uT,uK,uA; varying vec3 vP,vN,vV;\n${N}
    void main(){ float f=1.-clamp(dot(normalize(vN),normalize(vV)),0.,1.); float n=f3(vP*3.4+vec3(0.,-uT*3.4,uT*1.2)); vec3 c; float a=1.;
      if(uK<.5){ float d=n*1.25+(1.-f)*.35; c=mix(vec3(.45,.03,.0),vec3(1.5,.36,.03),smoothstep(.45,.75,d)); c=mix(c,vec3(3.,1.7,.45),smoothstep(.8,1.12,d)); a=smoothstep(1.,.55,f+(n-.5)*.5); }
      else if(uK<1.5){ vec3 nn=normalize(vN+(vec3(n3(vP*7.+uT*2.),n3(vP*7.+9.-uT*2.),0.)-.5)*.7); float s=pow(max(dot(reflect(-normalize(vV),nn),normalize(vec3(-.4,.7,.6))),0.),40.);
        c=mix(vec3(.02,.16,.32),vec3(.25,.95,1.5),pow(f,1.6))+vec3(3.)*s+vec3(.1,.5,.8)*smoothstep(.55,.75,n)*.6; a=.72+.28*f; }
      else { float v=abs(sin(vP.y*9.+n*7.-uT*6.)); c=mix(vec3(.04,.22,.03),vec3(.65,2.2,.35),pow(1.-v,3.))+vec3(.5,1.7,.25)*pow(f,2.); a=.55+.45*f; }
      gl_FragColor=vec4(c,a*uA);${OUT}}`,
  });
  const mesh = new THREE.Mesh(new THREE.IcosahedronGeometry(0.3, 12), m);
  mesh.visible = false;
  return { mesh, u };
}

/** Щит: соты проступают у краёв и там, куда пришёлся удар. */
export function makeShield(color: number) {
  const u = { uT: { value: 0 }, uA: { value: 0 }, uHit: { value: 9 }, uC: { value: new THREE.Color(color) } };
  const m = new THREE.ShaderMaterial({
    uniforms: u,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: "varying vec3 vP,vN,vV; void main(){ vP=normalize(position); vec4 mv=modelViewMatrix*vec4(position,1.); vN=normalize(normalMatrix*normal); vV=normalize(-mv.xyz); gl_Position=projectionMatrix*mv; }",
    fragmentShader: `uniform float uT,uA,uHit; uniform vec3 uC; varying vec3 vP,vN,vV;
    float hex(vec2 p){ vec2 s=vec2(1.,1.732); vec4 c=floor(vec4(p,p-vec2(.5,1.))/s.xyxy)+.5; vec4 h=vec4(p-c.xy*s,p-(c.zw+.5)*s); vec2 q=dot(h.xy,h.xy)<dot(h.zw,h.zw)?h.xy:h.zw; q=abs(q); return .5-max(dot(q,s*.5),q.x); }
    void main(){ float f=pow(max(1.-abs(dot(normalize(vN),normalize(vV))),0.),2.4); vec2 q=vec2(atan(vP.x,vP.z)*3.2,asin(vP.y)*3.6); float e=smoothstep(.07,.01,hex(q*1.6));
      float d=acos(clamp(vP.z,-1.,1.)); float w=exp(-pow(abs(d-uHit*4.)*4.,2.))*exp(-uHit*2.); float sweep=smoothstep(.25,0.,abs(fract(vP.y*.5-uT*.6)-.5));
      float a=f*1.1+e*(.13+.5*f+sweep*.3+w*2.)+w*.9; gl_FragColor=vec4(uC*a*1.7*uA,1.);${OUT}}`,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1.18, 48, 32), m);
  mesh.visible = false;
  return { mesh, u };
}

/** Тонкий магический круг под бойцом. */
export function makeSigil(color: number, target = false) {
  const u = { uT: { value: 0 }, uC: { value: new THREE.Color(color) }, uA: { value: 1 } };
  const m = new THREE.ShaderMaterial({
    uniforms: u,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    blending: THREE.AdditiveBlending,
    vertexShader: "varying vec2 vQ; void main(){ vQ=position.xy; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }",
    fragmentShader: `uniform float uT,uA; uniform vec3 uC; varying vec2 vQ; float ln(float d,float w){ return smoothstep(w,0.,abs(d)); }
    void main(){ float r=length(vQ), a=atan(vQ.y,vQ.x); float v=0.;
      ${target
        ? "float k=abs(fract((a+uT*.8)/1.5708)-.5); v=ln(r-1.1,.035)*step(.17,k)*1.5+ln(r-1.1-.1*smoothstep(.12,0.,k-.38),.05)*step(.38,k)+exp(-abs(r-1.1)*9.)*.25;"
        : "float s=a+uT*.25, s2=a-uT*.4; v=ln(r-.98,.018)+ln(r-.8,.012)*.8*step(.12,fract(s2*4./6.28318)); v+=ln(r-.89,.035)*step(.62,fract(s*36./6.28318))*step(.3,fract(s*6./6.28318))*.8; v+=exp(-abs(r-.96)*10.)*.22;"}
      v*=smoothstep(1.4,1.2,r); gl_FragColor=vec4(uC*v*1.6*uA,1.);${OUT}}`,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2.9, 2.9), m);
  mesh.rotation.x = -Math.PI / 2;
  return { mesh, u };
}

/** Кольцо ударной волны, бегущее по полу, и вспышка в точке удара. */
export function makeShock() {
  const u = { uK: { value: 1 }, uC: { value: new THREE.Color(1, 1, 1) } };
  const mk = (frag: string, vert: string) => new THREE.ShaderMaterial({ uniforms: u, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, vertexShader: vert, fragmentShader: `uniform float uK; uniform vec3 uC; varying vec2 vQ; void main(){ ${frag}${OUT}}` });
  const ring = new THREE.Mesh(
    new THREE.PlaneGeometry(2, 2),
    mk("float r=length(vQ),k=1.-pow(1.-uK,2.5); float v=smoothstep(.16,0.,abs(r-k*.86))*smoothstep(k*.86+.05,k*.86-.02,r)*(1.-uK)*(1.-uK); gl_FragColor=vec4(uC*v*1.6,1.);", "varying vec2 vQ; void main(){ vQ=position.xy; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }"),
  );
  ring.rotation.x = -Math.PI / 2;
  ring.scale.setScalar(2.4);
  const star = new THREE.Mesh(
    new THREE.PlaneGeometry(2, 2),
    mk("float r=length(vQ),a=atan(vQ.y,vQ.x); float ray=pow(abs(cos(a*3.+1.)),14.)+pow(abs(cos(a*2.5)),22.)*.7; float k=max(0.,1.-uK*3.2); float v=(exp(-r*r*26.)*2.5+ray*exp(-r*4.5))*k*(1.-smoothstep(.7,1.,r)); gl_FragColor=vec4(mix(uC,vec3(1.),.55)*v*2.,1.);", "varying vec2 vQ; void main(){ vQ=position.xy; vec4 mv=modelViewMatrix*vec4(0.,0.,0.,1.); mv.xy+=position.xy*1.3; mv.z+=.9; gl_Position=projectionMatrix*mv; }"),
  );
  ring.visible = star.visible = false;
  return { ring, star, u };
}
