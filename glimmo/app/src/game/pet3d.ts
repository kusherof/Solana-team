// 3D-питомец из тех же генов, что и SVG: форма тела, цвета, узор, глаза,
// рожки, хвост, облик взрослого и надетые аксессуары.
// Стиль — «мягкая игрушка»: гладкое тело с глянцем и светящимся контуром,
// большие глаза с бликами, румянец, ручки-лапки. Узоры нарисованы цветами
// вершин прямо на теле, поэтому не торчат отдельными кольцами.
import * as THREE from "three";
import { traits } from "./model";
import { Outfit } from "./extras";

const hsl = (h: number, s: number, l: number) => new THREE.Color().setHSL(h / 360, s / 100, l / 100);
const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Опорные точки профиля тела (радиус, высота), снизу вверх. Между ними — гладкий сплайн. */
const PROFILES: [number, number][][] = [
  // капля
  [[0, 0], [0.5, 0.03], [0.8, 0.2], [0.92, 0.52], [0.86, 0.88], [0.64, 1.2], [0.34, 1.5], [0.1, 1.7], [0, 1.76]],
  // облачко
  [[0, 0], [0.55, 0.03], [0.86, 0.2], [0.98, 0.58], [0.92, 0.96], [0.66, 1.27], [0.32, 1.42], [0, 1.46]],
  // бобик
  [[0, 0], [0.68, 0.03], [1.0, 0.22], [1.1, 0.55], [1.0, 0.88], [0.7, 1.1], [0.32, 1.21], [0, 1.23]],
  // привидение
  [[0, 0.02], [0.74, 0], [0.86, 0.2], [0.88, 0.62], [0.82, 1.0], [0.62, 1.32], [0.3, 1.5], [0, 1.55]],
];
const EYE_Y = [0.84, 0.8, 0.68, 0.9];

function profile(body: number): THREE.Vector2[] {
  const curve = new THREE.CatmullRomCurve3(
    PROFILES[body].map(([x, y]) => new THREE.Vector3(x, y, 0)),
    false,
    "centripetal",
  );
  return curve.getPoints(56).map((p) => new THREE.Vector2(Math.max(0, p.x), p.y));
}

/** Радиус тела на высоте y и наклон профиля dr/dy. */
function sampler(pts: THREE.Vector2[]) {
  const at = (y: number) => {
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1];
      const b = pts[i];
      if ((y - a.y) * (y - b.y) <= 0 && a.y !== b.y) return a.x + ((y - a.y) / (b.y - a.y)) * (b.x - a.x);
    }
    return 0;
  };
  return { r: at, slope: (y: number) => (at(y + 0.02) - at(y - 0.02)) / 0.04 };
}

/** Светящийся контур (френель): края тела мягко подсвечиваются. */
function addRim(m: THREE.MeshStandardMaterial, color: THREE.Color, power = 2.4, strength = 0.75) {
  m.onBeforeCompile = (sh) => {
    sh.uniforms.rimColor = { value: color };
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", "#include <common>\nuniform vec3 rimColor;")
      .replace(
        "#include <emissivemap_fragment>",
        `#include <emissivemap_fragment>
        float rimF = pow(1.0 - clamp(dot(normalize(vNormal), normalize(vViewPosition)), 0.0, 1.0), ${power.toFixed(1)});
        totalEmissiveRadiance += rimColor * rimF * ${strength.toFixed(2)};`,
      );
  };
}

export type Pet3D = { root: THREE.Group; body: THREE.Group; mats: THREE.MeshStandardMaterial[]; shiny: boolean; hue: number; dispose: () => void };

export function buildPet3D(dna: number[], stage: number, form = 0, outfit: Outfit = {}): Pet3D {
  const t = traits(dna);
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);
  const mats: THREE.MeshStandardMaterial[] = [];
  const extraMats: THREE.Material[] = [];
  const geos: THREE.BufferGeometry[] = [];
  const mat = (c: THREE.Color | number, o: Partial<THREE.MeshPhysicalMaterialParameters> = {}) => {
    const m = new THREE.MeshPhysicalMaterial({ color: c, roughness: 0.42, metalness: 0, clearcoat: 0.35, clearcoatRoughness: 0.35, ...o });
    mats.push(m);
    return m;
  };
  const flat = (c: THREE.Color | number, o: THREE.MeshBasicMaterialParameters = {}) => {
    const m = new THREE.MeshBasicMaterial({ color: c, ...o });
    extraMats.push(m);
    return m;
  };
  const mesh = (g: THREE.BufferGeometry, m: THREE.Material, parent: THREE.Object3D = body, shadow = true) => {
    geos.push(g);
    const x = new THREE.Mesh(g, m);
    x.castShadow = shadow;
    parent.add(x);
    return x;
  };

  const main = hsl(t.hue, Math.min(100, t.sat + 10), 54);
  const deep = hsl(t.hue, Math.min(100, t.sat + 10), 38);
  const dark = hsl(t.hue, Math.min(100, t.sat + 5), 30);
  const light = hsl(t.hue, 85, 78);
  const accent = hsl(t.hue2, 90, 62);
  const pts = profile(t.body);
  const top = pts[pts.length - 1].y;
  const eyeY = EYE_Y[t.body];
  const S = sampler(pts);
  const rEye = S.r(eyeY);

  /** Поставить объект на поверхность тела в точке (угол вокруг оси, высота), лицом наружу. */
  const onSurface = (o: THREE.Object3D, angle: number, y: number, lift = 0) => {
    const r = S.r(y);
    const n = new THREE.Vector3(Math.sin(angle), -S.slope(y), Math.cos(angle)).normalize();
    o.position.set(Math.sin(angle) * r, y, Math.cos(angle) * r).addScaledVector(n, lift);
    o.lookAt(o.position.clone().add(n));
    return o;
  };
  /** Угол, под которым точка на лице с горизонтальным смещением x видна спереди. */
  const angX = (x: number, y: number) => Math.asin(Math.max(-1, Math.min(1, x / Math.max(0.01, S.r(y)))));

  // ---------- тело ----------
  const bodyGeo = new THREE.LatheGeometry(pts, 72);
  bodyGeo.rotateY(Math.PI); // шов латки — на спине
  bodyGeo.computeVertexNormals();
  // цвета вершин: мягкий градиент + узор
  const pos = bodyGeo.getAttribute("position");
  const cols = new Float32Array(pos.count * 3);
  const c = new THREE.Color();
  const spots = Array.from({ length: 7 }, (_, i) => {
    const a = Math.PI * 0.55 + ((dna[10 + i] % 100) / 100) * Math.PI * 0.9 + (i % 2 ? 0.5 : -0.5);
    const y = 0.3 + ((dna[11 + i] % 90) / 100) * (top - 0.5);
    const r = S.r(y);
    return { p: new THREE.Vector3(Math.sin(a) * r, y, Math.cos(a) * r), s: 0.13 + (i % 3) * 0.05 };
  });
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const h = v.y / top;
    c.copy(deep).lerp(main, smooth(0.0, 0.35, h)).lerp(light, smooth(0.7, 1.05, h) * 0.35);
    const ang = Math.atan2(v.x, v.z); // 0 — лицо, ±π — спина
    if (t.pattern === 1) {
      for (const sp of spots) {
        const d = v.distanceTo(sp.p);
        c.lerp(accent, 1 - smooth(sp.s * 0.75, sp.s, d));
      }
    } else if (t.pattern === 2) {
      const back = smooth(1.0, 1.9, Math.abs(ang));
      const band = smooth(0.55, 0.75, Math.sin(v.y * 11 + Math.abs(ang) * 1.6));
      c.lerp(accent, back * band * 0.9);
    } else if (t.pattern === 3) {
      const ex = v.x / 0.52;
      const ey = (v.y - eyeY * 0.48) / (eyeY * 0.42);
      const belly = (1 - smooth(0.75, 1.0, ex * ex + ey * ey)) * smooth(0.0, 0.3, v.z);
      c.lerp(hsl(t.hue, 70, 88), belly);
    }
    cols.set([c.r, c.g, c.b], i * 3);
  }
  bodyGeo.setAttribute("color", new THREE.BufferAttribute(cols, 3));
  const bodyMat = mat(0xffffff, {
    vertexColors: true,
    roughness: 0.34,
    clearcoat: 0.8,
    clearcoatRoughness: 0.22,
    sheen: 0.25,
    sheenColor: light,
    emissive: main.clone().multiplyScalar(0.12),
  });
  addRim(bodyMat, hsl(t.hue, 95, 72), 2.6, 0.55);
  mesh(bodyGeo, bodyMat);
  // тот же материал без цветов вершин — для ручек, ушек и век
  const skinMat = mat(main, { roughness: 0.34, clearcoat: 0.8, clearcoatRoughness: 0.22, emissive: main.clone().multiplyScalar(0.12) });
  addRim(skinMat, hsl(t.hue, 95, 72), 2.6, 0.55);
  // тонкий тёмный контур, как в рисованной версии
  const hull = bodyGeo.clone();
  const hp = hull.getAttribute("position");
  const hn = hull.getAttribute("normal");
  for (let i = 0; i < hp.count; i++) {
    hp.setXYZ(i, hp.getX(i) + hn.getX(i) * 0.022, hp.getY(i) + hn.getY(i) * 0.022, hp.getZ(i) + hn.getZ(i) * 0.022);
  }
  hull.deleteAttribute("color");
  mesh(hull, flat(hsl(t.hue, 60, 14), { side: THREE.BackSide }), body, false);

  // лапки и ручки
  const pawMat = mat(dark, { roughness: 0.5, clearcoat: 0.2 });
  for (const s of [-1, 1]) {
    const foot = mesh(new THREE.SphereGeometry(0.2, 24, 16), pawMat);
    foot.scale.set(1.15, 0.6, 1.35);
    foot.position.set(0.36 * s, 0.07, 0.3);
    const armY = Math.min(0.4, eyeY * 0.46);
    const arm = mesh(new THREE.SphereGeometry(0.12, 20, 14), skinMat);
    arm.scale.set(0.9, 1.15, 0.9);
    onSurface(arm, s * 1.05, armY, 0.03);
    arm.rotateX(-0.2);
  }

  // ---------- лицо ----------
  const eyes = new THREE.Group();
  eyes.name = "eyes";
  eyes.userData.y = eyeY;
  body.add(eyes);
  const white = mat(0xffffff, { roughness: 0.15, clearcoat: 1, clearcoatRoughness: 0.05 });
  const irisMat = mat(hsl(t.hue2, 70, 30), { roughness: 0.2, clearcoat: 1, clearcoatRoughness: 0.05 });
  const pupilMat = mat(0x0b0620, { roughness: 0.1, clearcoat: 1, clearcoatRoughness: 0.05 });
  const shine = flat(0xffffff);
  const starGeo = (() => {
    const sh = new THREE.Shape();
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2 + Math.PI / 2;
      const rr = i % 2 ? 0.42 : 1;
      if (i === 0) sh.moveTo(Math.cos(a) * rr, Math.sin(a) * rr);
      else sh.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
    }
    const g = new THREE.ExtrudeGeometry(sh, { depth: 0.15, bevelEnabled: true, bevelThickness: 0.08, bevelSize: 0.06, bevelSegments: 3 });
    g.center();
    return g;
  })();
  geos.push(starGeo);
  const eye = (x: number, r: number) => {
    const unit = new THREE.Group();
    eyes.add(unit);
    onSurface(unit, angX(x, eyeY), eyeY, -r * 0.18);
    const sclera = mesh(new THREE.SphereGeometry(r, 32, 24), white, unit, false);
    sclera.scale.set(1, 1.15, 0.5);
    if (t.eyes === 2) {
      const st = mesh(starGeo, mat(hsl(t.hue2, 95, 55), { emissive: hsl(t.hue2, 95, 40), emissiveIntensity: 0.8 }), unit, false);
      st.scale.setScalar(r * 0.62);
      st.position.set(0, -r * 0.02, r * 0.5);
    } else {
      const iris = mesh(new THREE.SphereGeometry(r * 0.74, 28, 20), irisMat, unit, false);
      iris.scale.set(1, 1.1, 0.42);
      iris.position.set(0, -r * 0.08, r * 0.27);
      const pupil = mesh(new THREE.SphereGeometry(r * 0.48, 24, 16), pupilMat, unit, false);
      pupil.scale.set(1, 1.1, 0.42);
      pupil.position.set(0, -r * 0.08, r * 0.4);
    }
    const g1 = mesh(new THREE.SphereGeometry(r * 0.24, 16, 12), shine, unit, false);
    g1.position.set(-r * 0.28, r * 0.3, r * 0.56);
    g1.scale.z = 0.5;
    const g2 = mesh(new THREE.SphereGeometry(r * 0.11, 12, 8), shine, unit, false);
    g2.position.set(r * 0.25, -r * 0.3, r * 0.55);
    g2.scale.z = 0.5;
    if (t.eyes === 1) {
      // сонные веки — полусфера цвета тела
      const lid = mesh(new THREE.SphereGeometry(r * 1.08, 28, 12, 0, Math.PI * 2, 0, Math.PI / 2.1), skinMat, unit, false);
      lid.scale.set(1, 0.95, 0.62);
      lid.rotation.x = -0.25;
      lid.position.z = 0.01;
    }
  };
  const eyeR = t.body === 2 ? 0.24 : 0.22;
  const eyeX = t.body === 2 ? 0.32 : 0.29;
  if (t.eyes === 3) eye(0, 0.31);
  else {
    eye(-eyeX, eyeR);
    eye(eyeX, eyeR);
  }
  // рот
  const mouthY = eyeY - (t.eyes === 3 ? 0.36 : 0.27);
  const mouth = new THREE.Group();
  body.add(mouth);
  onSurface(mouth, 0, mouthY, 0.005);
  const smile = mesh(new THREE.TorusGeometry(0.075, 0.022, 10, 24, Math.PI), mat(0x2a0c22, { roughness: 0.5 }), mouth, false);
  smile.rotation.z = Math.PI;
  const tongue = mesh(new THREE.SphereGeometry(0.04, 12, 8), mat(0xff6f91), mouth, false);
  tongue.scale.set(1, 0.6, 0.4);
  tongue.position.set(0, -0.055, 0.005);
  // щёчки
  for (const s of [-1, 1]) {
    const ch = mesh(new THREE.CircleGeometry(0.085, 24), flat(0xff6fae, { transparent: true, opacity: 0.55, depthWrite: false }), body, false);
    ch.scale.set(1.35, 0.8, 1);
    const y = eyeY - 0.2;
    onSurface(ch, angX(s * (eyeX + 0.17), y), y, 0.012);
  }

  // ---------- рожки, ушки, антенна ----------
  const headY = Math.min(top - 0.1, eyeY + 0.45);
  if (stage >= 2) {
    if (t.horns === 1) {
      for (const s of [-1, 1]) {
        const ear = new THREE.Group();
        body.add(ear);
        onSurface(ear, s * 0.6, headY, -0.06);
        ear.lookAt(ear.position.clone().add(new THREE.Vector3(s * 0.55, 1, 0.15)));
        const outer = mesh(new THREE.ConeGeometry(0.17, 0.38, 24), skinMat, ear);
        outer.rotation.x = Math.PI / 2;
        outer.position.z = 0.17;
        const inner = mesh(new THREE.ConeGeometry(0.1, 0.24, 20), mat(0xff9cc8), ear, false);
        inner.rotation.x = Math.PI / 2;
        inner.position.set(0, 0.06, 0.16);
      }
    } else if (t.horns === 2) {
      const curve = new THREE.QuadraticBezierCurve3(new THREE.Vector3(0, top - 0.05, 0), new THREE.Vector3(0.02, top + 0.28, 0), new THREE.Vector3(0.16, top + 0.4, 0.02));
      mesh(new THREE.TubeGeometry(curve, 16, 0.025, 8), mat(dark));
      const orb = mesh(new THREE.SphereGeometry(0.1, 20, 16), mat(accent, { emissive: accent, emissiveIntensity: 1.3 }));
      orb.position.set(0.18, top + 0.44, 0.02);
    } else if (t.horns === 3) {
      for (const s of [-1, 1]) {
        const h = new THREE.Group();
        body.add(h);
        onSurface(h, s * 0.45, headY + 0.08, -0.04);
        h.lookAt(h.position.clone().add(new THREE.Vector3(s * 0.45, 1, 0.1)));
        const cone = mesh(new THREE.ConeGeometry(0.075, 0.3, 20), mat(accent, { emissive: accent, emissiveIntensity: 0.5, clearcoat: 1 }), h);
        cone.rotation.x = Math.PI / 2;
        cone.position.z = 0.13;
      }
    }
  }
  // хвост
  if (stage === 3 && t.tail === 1) {
    const fl = mesh(new THREE.ConeGeometry(0.18, 0.55, 20), mat(accent, { emissive: accent, emissiveIntensity: 1.2, transparent: true, opacity: 0.9 }));
    fl.position.set(0, 0.42, -S.r(0.42) - 0.08);
    fl.rotation.x = -0.9;
    fl.name = "flame";
  } else if (stage === 3 && t.tail === 2) {
    const tail = mesh(new THREE.TorusGeometry(0.18, 0.06, 12, 28, Math.PI * 1.4), pawMat);
    tail.position.set(0, 0.42, -S.r(0.42) - 0.02);
    tail.rotation.y = Math.PI / 2;
    tail.name = "tail";
  }
  // облик
  if (stage === 3 && form === 1) {
    const halo = mesh(new THREE.TorusGeometry(0.32, 0.035, 12, 48), mat(0xffe97a, { emissive: 0xffd23f, emissiveIntensity: 1.4 }));
    halo.rotation.x = Math.PI / 2;
    halo.position.y = top + (stage >= 2 && t.horns === 2 ? 0.2 : 0.3);
    halo.name = "halo";
  }
  if (stage === 3 && form === 3) {
    for (const s of [-1, 1]) {
      const brow = new THREE.Group();
      eyes.add(brow);
      const x = s * (t.eyes === 3 ? 0.13 : eyeX);
      onSurface(brow, angX(x, eyeY + 0.27), eyeY + 0.27, 0.01);
      const b = mesh(new THREE.CapsuleGeometry(0.025, 0.16, 4, 8), mat(0x1a0a2a), brow, false);
      b.rotation.z = Math.PI / 2 - 0.45 * s;
    }
  }

  // ---------- аксессуары ----------
  const ink = mat(0x1d1640);
  const hatY = t.body === 0 ? top - 0.28 : top - 0.06;
  const rHat = Math.max(0.28, S.r(hatY) * 0.9);
  if (outfit.hat === "crown") {
    const gold = mat(0xffd23f, { metalness: 0.8, roughness: 0.25, emissive: 0x6a4a00 });
    const band = mesh(new THREE.CylinderGeometry(rHat, rHat, 0.14, 32, 1, true), gold);
    band.position.y = hatY;
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2;
      const sp = mesh(new THREE.ConeGeometry(0.06, 0.18, 12), gold);
      sp.position.set(Math.sin(a) * rHat * 0.95, hatY + 0.15, Math.cos(a) * rHat * 0.95);
    }
    const gem = mesh(new THREE.OctahedronGeometry(0.05), mat(0xff3f7a, { emissive: 0xff3f7a, emissiveIntensity: 0.6 }));
    gem.position.set(0, hatY, rHat + 0.01);
  } else if (outfit.hat === "tophat") {
    const brim = mesh(new THREE.CylinderGeometry(rHat + 0.14, rHat + 0.14, 0.04, 32), ink);
    brim.position.y = hatY - 0.02;
    const crown = mesh(new THREE.CylinderGeometry(rHat * 0.8, rHat * 0.8, 0.42, 32), ink);
    crown.position.y = hatY + 0.2;
    const band = mesh(new THREE.CylinderGeometry(rHat * 0.81, rHat * 0.81, 0.08, 32), mat(0xff5c7a));
    band.position.y = hatY + 0.04;
  } else if (outfit.hat === "beanie") {
    const cap = mesh(new THREE.SphereGeometry(rHat + 0.08, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2), mat(0x7a5cff, { roughness: 0.8, clearcoat: 0 }));
    cap.position.y = hatY - 0.12;
    const pom = mesh(new THREE.SphereGeometry(0.1, 16, 12), mat(0xff6ad5, { roughness: 0.9, clearcoat: 0 }));
    pom.position.y = hatY + rHat - 0.02;
    const rim = mesh(new THREE.TorusGeometry(rHat + 0.07, 0.06, 12, 40), mat(0x5ef2ff, { roughness: 0.8, clearcoat: 0 }));
    rim.rotation.x = Math.PI / 2;
    rim.position.y = hatY - 0.1;
  } else if (outfit.hat === "bow") {
    const pink = mat(0xff6ad5);
    const g = new THREE.Group();
    body.add(g);
    onSurface(g, 0.55, headY, 0.02);
    for (const s of [-1, 1]) {
      const w = mesh(new THREE.ConeGeometry(0.12, 0.22, 16), pink, g);
      w.position.set(0.1 * s, 0, 0);
      w.rotation.z = (Math.PI / 2) * s;
    }
    mesh(new THREE.SphereGeometry(0.05, 12, 10), mat(0xff3fb4), g);
  } else if (outfit.hat === "flower") {
    const g = new THREE.Group();
    body.add(g);
    onSurface(g, -0.6, headY, 0.02);
    for (let i = 0; i < 5; i++) {
      const pt = mesh(new THREE.SphereGeometry(0.07, 12, 10), mat(0xffd1f0), g);
      const a = (i / 5) * Math.PI * 2;
      pt.position.set(Math.cos(a) * 0.08, Math.sin(a) * 0.08, 0);
      pt.scale.z = 0.4;
    }
    mesh(new THREE.SphereGeometry(0.05, 12, 10), mat(0xffe14a), g);
  }
  const ex = t.eyes === 3 ? [0] : [-eyeX, eyeX];
  const faceZ = (x: number, y: number) => Math.sqrt(Math.max(0, S.r(y) ** 2 - x * x));
  if (outfit.face === "shades") {
    for (const x of ex) {
      const l = mesh(new THREE.BoxGeometry(t.eyes === 3 ? 0.55 : 0.34, 0.2, 0.05), mat(0x1a1238, { metalness: 0.6, roughness: 0.1 }));
      l.position.set(x, eyeY, faceZ(x, eyeY) + 0.1);
    }
  } else if (outfit.face === "hearts") {
    for (const x of ex) {
      const h = mesh(new THREE.TorusGeometry(t.eyes === 3 ? 0.3 : 0.21, 0.03, 10, 28), mat(0xff2f8e, { emissive: 0xff2f8e, emissiveIntensity: 0.4 }));
      h.position.set(x, eyeY, faceZ(x, eyeY) + 0.08);
    }
  } else if (outfit.face === "monocle") {
    const x = ex[ex.length - 1];
    const m = mesh(new THREE.TorusGeometry(t.eyes === 3 ? 0.32 : 0.23, 0.025, 10, 28), mat(0xffd23f, { metalness: 0.8, roughness: 0.2 }));
    m.position.set(x, eyeY, faceZ(x, eyeY) + 0.08);
  }
  const ny = Math.max(0.3, eyeY - 0.47);
  const rNeck = S.r(ny) + 0.02;
  if (outfit.neck === "scarf") {
    const sc = mesh(new THREE.TorusGeometry(rNeck, 0.08, 12, 48), mat(0xff5c7a, { roughness: 0.8, clearcoat: 0 }));
    sc.rotation.x = Math.PI / 2;
    sc.position.y = ny;
    const end = mesh(new THREE.BoxGeometry(0.16, 0.4, 0.06), mat(0xff5c7a, { roughness: 0.8, clearcoat: 0 }));
    end.position.set(0.35, ny - 0.18, rNeck * 0.85);
    end.rotation.z = 0.25;
  } else if (outfit.neck === "bowtie") {
    for (const s of [-1, 1]) {
      const w = mesh(new THREE.ConeGeometry(0.1, 0.2, 16), mat(0x5ef2ff));
      w.position.set(0.1 * s, ny, rNeck);
      w.rotation.z = (-Math.PI / 2) * s;
    }
  } else if (outfit.neck === "medal") {
    const d = mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.03, 24), mat(0xffd23f, { metalness: 0.8, roughness: 0.25, emissive: 0x6a4a00 }));
    d.rotation.x = Math.PI / 2;
    d.position.set(0, ny - 0.12, S.r(ny - 0.12) + 0.03);
  }

  // «сияющий»: переливается
  if (t.shiny) {
    bodyMat.emissiveIntensity = 1.4;
    skinMat.emissiveIntensity = 1.4;
  }
  const scale = [1, 0.7, 0.85, 1][stage];
  root.scale.setScalar(scale);
  return {
    root,
    body,
    mats,
    shiny: t.shiny,
    hue: t.hue,
    dispose: () => {
      geos.forEach((g) => g.dispose());
      mats.forEach((m) => m.dispose());
      extraMats.forEach((m) => m.dispose());
    },
  };
}
