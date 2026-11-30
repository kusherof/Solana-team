// 3D-питомец из тех же генов, что и SVG: форма тела, цвета, узор, глаза,
// рожки, хвост, облик взрослого и надетые аксессуары.
import * as THREE from "three";
import { traits } from "./model";
import { Outfit } from "./extras";

const hsl = (h: number, s: number, l: number) => new THREE.Color().setHSL(h / 360, s / 100, l / 100);

/** Профили тел для LatheGeometry (радиус, высота), снизу вверх. */
function bodyProfile(body: number): THREE.Vector2[] {
  const pts: [number, number][] =
    body === 0
      ? [[0, 0], [0.55, 0.05], [0.8, 0.3], [0.86, 0.6], [0.72, 0.95], [0.45, 1.25], [0.18, 1.5], [0, 1.62]] // капля
      : body === 1
        ? [[0, 0], [0.6, 0.04], [0.88, 0.3], [0.95, 0.7], [0.85, 1.08], [0.55, 1.34], [0, 1.42]] // облачко
        : body === 2
          ? [[0, 0], [0.75, 0.04], [1.05, 0.3], [1.08, 0.62], [0.92, 0.95], [0.55, 1.15], [0, 1.2]] // бобик
          : [[0, 0.02], [0.82, 0], [0.84, 0.5], [0.82, 0.9], [0.68, 1.25], [0.4, 1.48], [0, 1.55]]; // привидение
  return pts.map(([x, y]) => new THREE.Vector2(x, y));
}
const TOP = [1.62, 1.42, 1.2, 1.55];
const EYE_Y = [0.92, 0.88, 0.78, 0.95];
const RADIUS_AT_EYES = [0.78, 0.9, 1.02, 0.82];

export type Pet3D = { root: THREE.Group; body: THREE.Group; mats: THREE.MeshStandardMaterial[]; shiny: boolean; hue: number; dispose: () => void };

export function buildPet3D(dna: number[], stage: number, form = 0, outfit: Outfit = {}): Pet3D {
  const t = traits(dna);
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);
  const mats: THREE.MeshStandardMaterial[] = [];
  const geos: THREE.BufferGeometry[] = [];
  const mat = (c: THREE.Color | number, o: Partial<THREE.MeshStandardMaterialParameters> = {}) => {
    const m = new THREE.MeshStandardMaterial({ color: c, roughness: 0.45, metalness: 0.05, ...o });
    mats.push(m);
    return m;
  };
  const mesh = (g: THREE.BufferGeometry, m: THREE.Material, parent: THREE.Object3D = body) => {
    geos.push(g);
    const x = new THREE.Mesh(g, m);
    x.castShadow = true;
    parent.add(x);
    return x;
  };
  const main = hsl(t.hue, t.sat, 58);
  const dark = hsl(t.hue, t.sat, 34);
  const accent = hsl(t.hue2, 90, 62);
  const top = TOP[t.body];
  const eyeY = EYE_Y[t.body];
  const rEye = RADIUS_AT_EYES[t.body];

  // тело
  const bodyMat = mat(main, { emissive: main.clone().multiplyScalar(0.18), roughness: 0.35 });
  const bodyMesh = mesh(new THREE.LatheGeometry(bodyProfile(t.body), 40), bodyMat);
  bodyMesh.receiveShadow = true;
  // ножки
  for (const s of [-1, 1]) {
    const foot = mesh(new THREE.SphereGeometry(0.22, 16, 12), mat(dark));
    foot.scale.set(1.2, 0.55, 1.4);
    foot.position.set(0.35 * s, 0.05, 0.15);
  }
  // узор
  const accentMat = mat(accent, { emissive: accent.clone().multiplyScalar(0.25) });
  if (t.pattern === 1) {
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + 0.6;
      const y = 0.35 + (dna[10 + i] % 50) / 100;
      const sp = mesh(new THREE.SphereGeometry(0.1 + (i % 3) * 0.03, 12, 10), accentMat);
      const rr = rEye * (y < 0.5 ? 0.98 : 1.02);
      sp.position.set(Math.sin(a) * rr, y, Math.cos(a) * rr * 0.98);
      sp.scale.set(1, 1, 0.4);
      sp.lookAt(0, y, 0);
      if (Math.cos(a) > 0.55) sp.visible = false; // лицо оставляем чистым
    }
  } else if (t.pattern === 2) {
    for (const y of [0.45, 0.75, 1.05]) {
      if (y > top - 0.15) continue;
      const ring = mesh(new THREE.TorusGeometry(rEye * (y > 1 ? 0.8 : 1.0), 0.04, 8, 40), accentMat);
      ring.rotation.x = Math.PI / 2;
      ring.position.y = y;
    }
  } else if (t.pattern === 3) {
    const belly = mesh(new THREE.SphereGeometry(0.55, 24, 16), mat(hsl(t.hue, 70, 86)));
    belly.scale.set(1, 0.8, 0.5);
    belly.position.set(0, 0.42, rEye * 0.62);
  }

  // глаза
  const eyes = new THREE.Group();
  eyes.name = "eyes";
  eyes.userData.y = eyeY;
  body.add(eyes);
  const white = mat(0xffffff, { roughness: 0.2 });
  const pupil = mat(0x120a2a, { roughness: 0.15 });
  const eye = (x: number, r: number) => {
    const e = mesh(new THREE.SphereGeometry(r, 20, 16), white, eyes);
    e.position.set(x, eyeY, rEye * 0.92);
    e.scale.z = 0.55;
    if (t.eyes === 2) {
      const st = mesh(new THREE.OctahedronGeometry(r * 0.55), mat(hsl(t.hue2, 95, 55), { emissive: hsl(t.hue2, 95, 45) }), eyes);
      st.position.set(x, eyeY, rEye * 0.92 + r * 0.45);
      st.rotation.z = Math.PI / 4;
    } else {
      const p = mesh(new THREE.SphereGeometry(r * 0.58, 16, 12), pupil, eyes);
      p.position.set(x + 0.01, eyeY - 0.01, rEye * 0.92 + r * 0.3);
      p.scale.z = 0.5;
    }
    const gl = mesh(new THREE.SphereGeometry(r * 0.22, 8, 8), white, eyes);
    gl.position.set(x - r * 0.3, eyeY + r * 0.35, rEye * 0.92 + r * 0.55);
    if (t.eyes === 1) {
      const lid = mesh(new THREE.SphereGeometry(r * 1.05, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2), bodyMat, eyes);
      lid.position.copy(e.position);
      lid.scale.z = 0.6;
    }
  };
  if (t.eyes === 3) eye(0, 0.24);
  else {
    eye(-0.24, 0.15);
    eye(0.24, 0.15);
  }
  // рот и щёчки
  const mouth = mesh(new THREE.TorusGeometry(0.1, 0.022, 8, 20, Math.PI), mat(0x120a2a), body);
  mouth.position.set(0, eyeY - 0.24, rEye * 0.95);
  mouth.rotation.z = Math.PI;
  for (const s of [-1, 1]) {
    const ch = mesh(new THREE.SphereGeometry(0.08, 12, 8), mat(0xff7ab8, { transparent: true, opacity: 0.6 }));
    ch.scale.set(1.3, 0.7, 0.3);
    ch.position.set(0.38 * s, eyeY - 0.18, rEye * 0.88);
  }

  // рожки, ушки, антенна
  if (stage >= 2) {
    const darkMat = mat(dark);
    if (t.horns === 1) {
      for (const s of [-1, 1]) {
        const ear = mesh(new THREE.ConeGeometry(0.16, 0.42, 4), darkMat);
        ear.position.set(0.3 * s, top - 0.12, 0);
        ear.rotation.z = -0.4 * s;
      }
    } else if (t.horns === 2) {
      const stick = mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.4), darkMat);
      stick.position.set(0.05, top + 0.15, 0);
      stick.rotation.z = -0.2;
      const orb = mesh(new THREE.SphereGeometry(0.1, 16, 12), mat(accent, { emissive: accent, emissiveIntensity: 1.2 }));
      orb.position.set(0.1, top + 0.38, 0);
    } else if (t.horns === 3) {
      for (const s of [-1, 1]) {
        const h = mesh(new THREE.ConeGeometry(0.08, 0.34, 10), mat(accent, { emissive: accent, emissiveIntensity: 0.6 }));
        h.position.set(0.22 * s, top - 0.02, 0.05);
        h.rotation.z = -0.35 * s;
      }
    }
  }
  // хвост
  if (stage === 3 && t.tail === 1) {
    const fl = mesh(new THREE.ConeGeometry(0.2, 0.6, 12), mat(accent, { emissive: accent, emissiveIntensity: 1.1, transparent: true, opacity: 0.9 }));
    fl.position.set(0, 0.45, -rEye * 0.95);
    fl.rotation.x = -0.9;
    fl.name = "flame";
  } else if (stage === 3 && t.tail === 2) {
    const tail = mesh(new THREE.TorusGeometry(0.2, 0.06, 8, 20, Math.PI * 1.4), mat(dark));
    tail.position.set(0, 0.45, -rEye * 0.9);
    tail.rotation.y = Math.PI / 2;
    tail.name = "tail";
  }
  // облик
  if (stage === 3 && form === 1) {
    const halo = mesh(new THREE.TorusGeometry(0.32, 0.035, 8, 40), mat(0xffe97a, { emissive: 0xffd23f, emissiveIntensity: 1.4 }));
    halo.rotation.x = Math.PI / 2;
    halo.position.y = top + 0.32;
    halo.name = "halo";
  }
  if (stage === 3 && form === 3) {
    for (const s of [-1, 1]) {
      const brow = mesh(new THREE.BoxGeometry(0.22, 0.04, 0.04), mat(0x120a2a), eyes);
      brow.position.set(0.24 * s * (t.eyes === 3 ? 0.4 : 1), eyeY + 0.22, rEye * 0.98);
      brow.rotation.z = 0.45 * s;
    }
  }

  // аксессуары
  const ink = mat(0x1d1640);
  if (outfit.hat === "crown") {
    const gold = mat(0xffd23f, { metalness: 0.8, roughness: 0.25, emissive: 0x6a4a00 });
    const band = mesh(new THREE.CylinderGeometry(0.3, 0.3, 0.14, 24, 1, true), gold);
    band.position.y = top - 0.02;
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2;
      const sp = mesh(new THREE.ConeGeometry(0.06, 0.18, 6), gold);
      sp.position.set(Math.sin(a) * 0.28, top + 0.13, Math.cos(a) * 0.28);
    }
    const gem = mesh(new THREE.OctahedronGeometry(0.05), mat(0xff3f7a, { emissive: 0xff3f7a, emissiveIntensity: 0.6 }));
    gem.position.set(0, top, 0.31);
  } else if (outfit.hat === "tophat") {
    const brim = mesh(new THREE.CylinderGeometry(0.42, 0.42, 0.04, 28), ink);
    brim.position.y = top - 0.04;
    const crown = mesh(new THREE.CylinderGeometry(0.26, 0.26, 0.42, 24), ink);
    crown.position.y = top + 0.18;
    const band = mesh(new THREE.CylinderGeometry(0.265, 0.265, 0.08, 24), mat(0xff5c7a));
    band.position.y = top + 0.02;
  } else if (outfit.hat === "beanie") {
    const cap = mesh(new THREE.SphereGeometry(0.42, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2), mat(0x7a5cff));
    cap.position.y = top - 0.2;
    const pom = mesh(new THREE.SphereGeometry(0.1, 12, 10), mat(0xff6ad5));
    pom.position.y = top + 0.24;
    const rim = mesh(new THREE.TorusGeometry(0.42, 0.06, 8, 30), mat(0x5ef2ff));
    rim.rotation.x = Math.PI / 2;
    rim.position.y = top - 0.18;
  } else if (outfit.hat === "bow") {
    const pink = mat(0xff6ad5);
    for (const s of [-1, 1]) {
      const w = mesh(new THREE.ConeGeometry(0.12, 0.22, 4), pink);
      w.position.set(0.32 + 0.11 * s, top - 0.05, 0.1);
      w.rotation.z = (Math.PI / 2) * s;
    }
    const k = mesh(new THREE.SphereGeometry(0.05, 10, 8), mat(0xff3fb4));
    k.position.set(0.32, top - 0.05, 0.12);
  } else if (outfit.hat === "flower") {
    const g = new THREE.Group();
    g.position.set(-0.3, top - 0.08, 0.1);
    body.add(g);
    for (let i = 0; i < 5; i++) {
      const pt = mesh(new THREE.SphereGeometry(0.07, 10, 8), mat(0xffd1f0), g);
      const a = (i / 5) * Math.PI * 2;
      pt.position.set(Math.cos(a) * 0.08, Math.sin(a) * 0.08, 0);
      pt.scale.z = 0.4;
    }
    mesh(new THREE.SphereGeometry(0.05, 10, 8), mat(0xffe14a), g);
  }
  const ex = t.eyes === 3 ? [0] : [-0.24, 0.24];
  if (outfit.face === "shades") {
    for (const x of ex) {
      const l = mesh(new THREE.BoxGeometry(t.eyes === 3 ? 0.5 : 0.3, 0.17, 0.05), mat(0x1a1238, { metalness: 0.6, roughness: 0.1 }));
      l.position.set(x, eyeY, rEye * 0.92 + 0.12);
    }
  } else if (outfit.face === "hearts") {
    for (const x of ex) {
      const h = mesh(new THREE.TorusGeometry(t.eyes === 3 ? 0.22 : 0.14, 0.03, 8, 24), mat(0xff2f8e, { emissive: 0xff2f8e, emissiveIntensity: 0.4 }));
      h.position.set(x, eyeY, rEye * 0.92 + 0.1);
    }
  } else if (outfit.face === "monocle") {
    const m = mesh(new THREE.TorusGeometry(t.eyes === 3 ? 0.26 : 0.17, 0.025, 8, 24), mat(0xffd23f, { metalness: 0.8, roughness: 0.2 }));
    m.position.set(ex[ex.length - 1], eyeY, rEye * 0.92 + 0.1);
  }
  const ny = eyeY - 0.45;
  const rNeck = rEye * 1.0;
  if (outfit.neck === "scarf") {
    const sc = mesh(new THREE.TorusGeometry(rNeck, 0.08, 10, 40), mat(0xff5c7a));
    sc.rotation.x = Math.PI / 2;
    sc.position.y = ny;
    const end = mesh(new THREE.BoxGeometry(0.16, 0.4, 0.06), mat(0xff5c7a));
    end.position.set(0.35, ny - 0.18, rNeck * 0.85);
    end.rotation.z = 0.25;
  } else if (outfit.neck === "bowtie") {
    for (const s of [-1, 1]) {
      const w = mesh(new THREE.ConeGeometry(0.1, 0.2, 4), mat(0x5ef2ff));
      w.position.set(0.1 * s, ny, rNeck * 0.98);
      w.rotation.z = (-Math.PI / 2) * s;
    }
  } else if (outfit.neck === "medal") {
    const d = mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.03, 20), mat(0xffd23f, { metalness: 0.8, roughness: 0.25, emissive: 0x6a4a00 }));
    d.rotation.x = Math.PI / 2;
    d.position.set(0, ny - 0.12, rNeck * 0.98);
  }

  // «сияющий»: переливается
  if (t.shiny) bodyMat.emissiveIntensity = 1.4;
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
    },
  };
}
