// Парящий островок: на нём стоит питомец дома, а островок побольше служит ареной.
import * as THREE from "three";
import { Spot, crystalGeo, flowerGeo, glowInstanced, mushroomCapMap, mushroomGeo, noise, rng, rockGeo, scatter } from "./nature";

type Opts = { r: number; blades: number; seed?: number; /** радиус каменной площадки в центре */ court?: number };
export type Islet = { root: THREE.Group; update: (t: number) => void; dispose: () => void };

/** Каменный круг: плитка кольцами, стыки темнее. */
function courtTexture() {
  const c = document.createElement("canvas");
  c.width = c.height = 1024;
  const g = c.getContext("2d")!;
  g.fillStyle = "#5c5278";
  g.fillRect(0, 0, 1024, 1024);
  const r = rng(77);
  g.translate(512, 512);
  const rings = [0, 74, 150, 226, 302, 378, 446, 510];
  for (let k = 1; k < rings.length; k++) {
    const n = 6 + k * 5;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + k * 0.4;
      const b = ((i + 1) / n) * Math.PI * 2 + k * 0.4;
      const l = 62 + r() * 13;
      const accent = k === 3 ? 16 : 0;
      g.fillStyle = `hsl(${262 + r() * 26 + accent}, ${accent ? 46 : 24}%, ${l}%)`;
      g.beginPath();
      g.arc(0, 0, rings[k] - 4, a + 5 / rings[k], b - 5 / rings[k]);
      g.arc(0, 0, rings[k - 1] + 4, b - 5 / Math.max(rings[k - 1], 40), a + 5 / Math.max(rings[k - 1], 40), true);
      g.closePath();
      g.fill();
    }
  }
  for (let i = 0; i < 5000; i++) {
    g.fillStyle = `rgba(${r() < 0.5 ? "30,16,60" : "255,240,255"},${r() * 0.1})`;
    g.fillRect((r() - 0.5) * 1024, (r() - 0.5) * 1024, 2 + r() * 3, 2 + r() * 3);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

export function makeIslet({ r: R, blades, seed = 3, court = 0 }: Opts): Islet {
  const root = new THREE.Group();
  const trash: { dispose: () => void }[] = [];
  const keep = <T extends THREE.Mesh>(m: T) => {
    trash.push(m.geometry, m.material as THREE.Material);
    root.add(m);
    return m;
  };
  const r = rng(seed);
  // край островка неровный; та же функция ограничивает траву
  const edge = (a: number) => R * (0.9 + noise(Math.cos(a) * 1.7 + seed * 3 + 9, Math.sin(a) * 1.7 + 9) * 0.2);

  // земля: сверху дёрн, ниже камень, сужается книзу
  const prof: [number, number][] = [[0, 0], [0.55, 0], [0.9, -0.02], [1, -0.07], [1.0, -0.13], [0.86, -0.26], [0.62, -0.48], [0.36, -0.76], [0.14, -0.98], [0, -1.04]];
  const ground = new THREE.LatheGeometry(prof.map(([a, b]) => new THREE.Vector2(a, b)).reverse(), 72);
  const p = ground.getAttribute("position");
  const col = new Float32Array(p.count * 3);
  const c = new THREE.Color();
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const z = p.getZ(i);
    const y = p.getY(i);
    const a = Math.atan2(z, x);
    const k = Math.hypot(x, z);
    const rough = y < -0.15 ? 0.82 + noise(a * 2.2 + 20, y * 6 + 30) * 0.36 : 1;
    const e = edge(a) * rough;
    p.setXYZ(i, Math.cos(a) * k * e, y * R * (y < -0.15 ? 0.95 : 1), Math.sin(a) * k * e);
    if (y > -0.1) c.set(0x4b7f38);
    else if (y > -0.2) c.set(0x7a5a3c);
    else c.set(0x6d6488).lerp(new THREE.Color(0x3d3560), Math.min(1, -y));
    c.multiplyScalar(0.88 + noise(x * 9 + 40, z * 9 + y * 7 + 40) * 0.24);
    col.set([c.r, c.g, c.b], i * 3);
  }
  ground.setAttribute("color", new THREE.BufferAttribute(col, 3));
  ground.computeVertexNormals();
  keep(new THREE.Mesh(ground, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, side: THREE.DoubleSide }))).receiveShadow = true;

  if (court) {
    const tex = courtTexture();
    trash.push(tex);
    const disc = keep(new THREE.Mesh(new THREE.CylinderGeometry(court, court + 0.08, 0.1, 80), [new THREE.MeshStandardMaterial({ color: 0x7a6f9c, roughness: 0.9 }), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.75 }), new THREE.MeshStandardMaterial()] as any));
    trash.pop();
    trash.push(...(disc.material as unknown as THREE.Material[]));
    disc.position.y = 0.03;
    disc.receiveShadow = true;
  }

  // травинки качаются на ветру
  const uT = { value: 0 };
  const blade = new THREE.BufferGeometry();
  blade.setAttribute("position", new THREE.BufferAttribute(new Float32Array([-0.5, 0, 0, 0.5, 0, 0, -0.38, 0.45, 0, 0.38, 0.45, 0, 0, 1, 0]), 3));
  blade.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(Array.from({ length: 5 }, () => [0, 1, 0]).flat()), 3));
  blade.setIndex([0, 1, 2, 2, 1, 3, 2, 3, 4]);
  const gm = new THREE.MeshStandardMaterial({ roughness: 0.85, side: THREE.DoubleSide });
  gm.onBeforeCompile = (s) => {
    s.uniforms.uT = uT;
    s.vertexShader = s.vertexShader
      .replace("#include <common>", "#include <common>\nuniform float uT; varying float vK;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvK = position.y; float ph = instanceMatrix[3].x*2.1+instanceMatrix[3].z*1.7; transformed.x += (sin(uT*1.7+ph)*0.9+0.6)*vK*vK*1.6; transformed.z += cos(uT*1.3+ph)*vK*vK*0.9;")
      // трава освещается как поверхность, а не как отдельные листочки
      .replace("#include <beginnormal_vertex>", "vec3 objectNormal = vec3(0.0,1.0,0.0);")
      .replace("#include <defaultnormal_vertex>", "vec3 transformedNormal = normalMatrix * vec3(0.0,1.0,0.0);");
    s.fragmentShader = s.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying float vK;")
      .replace("#include <color_fragment>", "#include <color_fragment>\ndiffuseColor.rgb *= mix(0.4, 1.0, vK);")
      .replace("#include <normal_fragment_begin>", "vec3 normal = normalize(vNormal); vec3 nonPerturbedNormal = normal;");
  };
  const grass = new THREE.InstancedMesh(blade, gm, blades);
  const o = new THREE.Object3D();
  for (let i = 0; i < blades; i++) {
    let x = 0;
    let z = 0;
    let d = 0;
    let a = 0;
    do {
      a = r() * Math.PI * 2;
      d = Math.sqrt(r());
      x = Math.cos(a) * d * edge(a) * 0.98;
      z = Math.sin(a) * d * edge(a) * 0.98;
    } while (court && Math.hypot(x, z) < court + 0.05);
    // под лапами трава ниже
    const foot = court ? 1 : 0.35 + 0.65 * Math.min(1, Math.max(0, (Math.hypot(x, z) - 0.45) / 0.7));
    const h = (0.1 + r() * 0.13) * foot * (court ? 1.5 : 1);
    o.position.set(x, d > 0.88 ? (0.88 - d) * R * 0.5 : 0, z);
    o.rotation.set((r() - 0.5) * 0.5, r() * 6.28, (r() - 0.5) * 0.5);
    o.scale.set(0.022 * (court ? 1.5 : 1), h, 0.022);
    o.updateMatrix();
    grass.setMatrixAt(i, o.matrix);
    grass.setColorAt(i, c.setHSL(0.25 + r() * 0.07, 0.52, 0.3 + r() * 0.1));
  }
  grass.receiveShadow = true;
  keep(grass);

  // мелочи по краю: цветы, грибы, камни, кристаллы. Спереди пусто, чтобы не закрывать питомца
  const place = (n: number, lo: number, hi: number, s0: number, s1: number, tint: () => THREE.Color, back = false): Spot[] =>
    Array.from({ length: n }, () => {
      const a = back ? Math.PI * (1.06 + r() * 0.88) : r() * Math.PI * 2;
      const d = edge(a) * (lo + r() * (hi - lo));
      return { x: Math.cos(a) * d, y: 0, z: Math.sin(a) * d, s: s0 + r() * (s1 - s0), ry: r() * 6.28, c: tint() };
    });
  const u = court ? 1.5 : 1;
  const white = () => new THREE.Color().setHSL(r(), 0.75, 0.82);
  const add = (m: THREE.InstancedMesh) => keep(m);
  add(scatter(flowerGeo(), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6 }), place(court ? 26 : 9, court ? 0.8 : 0.62, 0.93, 0.34 * u, 0.55 * u, white)));
  add(scatter(rockGeo(4), new THREE.MeshStandardMaterial({ roughness: 0.95 }), place(court ? 12 : 4, 0.82, 0.96, 0.1 * u, 0.2 * u, () => new THREE.Color(0xa79fc0))));
  const mush = mushroomGeo();
  const ms = place(court ? 9 : 3, 0.78, 0.92, 0.2 * u, 0.42 * u, () => new THREE.Color().setHSL([0.47, 0.85, 0.75][Math.floor(r() * 3)], 0.8, 0.62), true);
  add(scatter(mush.cap, glowInstanced({ roughness: 0.35, clearcoat: 0.6, emissiveMap: mushroomCapMap(), gain: 0.35 }), ms));
  add(scatter(mush.stem, new THREE.MeshStandardMaterial({ roughness: 0.8 }), ms.map((q) => ({ ...q, c: new THREE.Color(0xf4e6dc) }))));
  add(scatter(crystalGeo(), glowInstanced({ roughness: 0.1, clearcoat: 1, flatShading: true, gain: 0.45 }), place(court ? 7 : 2, 0.84, 0.95, 0.13 * u, 0.26 * u, () => new THREE.Color().setHSL(0.5 + r() * 0.38, 0.85, 0.66), true)));

  return {
    root,
    update: (t) => {
      uT.value = t;
    },
    dispose: () => trash.forEach((d) => d.dispose()),
  };
}
