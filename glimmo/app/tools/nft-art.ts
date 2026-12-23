// Рисует 192 картинки NFT той же 3D-моделью, что и в игре, и сохраняет их в public/nft/art.
// Только для разработки: npm run dev → http://localhost:5173/tools/nft-art.html
import "../src/polyfills";
import { ART_HUES, allArt } from "../src/game/nftart";
import { portrait } from "../src/game/studio";

const SIZE = 512;
// питомцы моргают в случайный момент около снимка: сдвигаем, чтобы у всех были открыты глаза
const random = Math.random;
Math.random = () => random() * 0.9;
const state = document.getElementById("state")!;
const out = document.getElementById("out")!;

/** ДНК-образец: вид, цвет и сияние заданы, остальное спокойное и одинаковое. */
function sample(species: number, hue: number, shiny: boolean): number[] {
  const dna = Array(32).fill(128);
  dna[0] = species;
  dna[1] = Math.floor(((hue + 0.5) * 256) / ART_HUES);
  dna[2] = (dna[1] + 110) % 256; // второй цвет — контрастный
  dna[3] = species % 4;
  dna[4] = 0;
  dna[5] = hue % 4;
  dna[6] = shiny ? 0 : 200;
  dna[7] = hue % 3;
  dna[31] = 1; // не брать снимки, которые браузер запомнил раньше
  return dna;
}
const load = (src: string) =>
  new Promise<HTMLImageElement>((ok, no) => {
    const i = new Image();
    i.onload = () => ok(i);
    i.onerror = no;
    i.src = src;
  });

async function draw(a: ReturnType<typeof allArt>[number]) {
  const url = await new Promise<string>((ok) => portrait({ dna: sample(a.species, a.hue, a.shiny), stage: 3, form: 2 }, ok));
  const c = document.createElement("canvas");
  c.width = c.height = SIZE;
  const g = c.getContext("2d")!;
  const h = ((a.hue + 0.5) * 360) / ART_HUES;
  const bg = g.createRadialGradient(SIZE / 2, SIZE * 0.45, 20, SIZE / 2, SIZE / 2, SIZE * 0.75);
  bg.addColorStop(0, `hsl(${h + 180} 45% ${a.shiny ? 72 : 46}%)`);
  bg.addColorStop(1, "#1a0f3d");
  g.fillStyle = bg;
  g.fillRect(0, 0, SIZE, SIZE);
  if (a.shiny) {
    // сияющего видно сразу: золотая рамка и искры
    g.strokeStyle = "#ffe97a";
    g.lineWidth = 10;
    g.strokeRect(5, 5, SIZE - 10, SIZE - 10);
    g.fillStyle = "#fff6c4";
    for (const [x, y, r] of [[70, 90, 22], [440, 120, 16], [90, 400, 14], [430, 390, 24], [256, 50, 12]]) {
      g.beginPath();
      g.moveTo(x, y - r);
      g.quadraticCurveTo(x, y, x + r, y);
      g.quadraticCurveTo(x, y, x, y + r);
      g.quadraticCurveTo(x, y, x - r, y);
      g.quadraticCurveTo(x, y, x, y - r);
      g.fill();
    }
  }
  g.drawImage(await load(url), -24, -34, SIZE + 48, SIZE + 48); // вокруг питомца в портрете много воздуха
  const blob = await new Promise<Blob>((ok) => c.toBlob((b) => ok(b!), "image/webp", 0.82));
  const r = await fetch(`/__nft-art/${a.name}`, { method: "POST", headers: { "x-glimmo": "art" }, body: blob });
  if (!r.ok) throw new Error(`не сохранилось: ${a.name}`);
  const img = await load(URL.createObjectURL(blob));
  img.style.width = "100%";
  img.title = a.name;
  out.append(img);
}

const all = allArt();
try {
  for (const [i, a] of all.entries()) {
    await draw(a);
    state.textContent = `Готово ${i + 1} из ${all.length}`;
  }
} catch (e) {
  state.textContent = `Ошибка: ${e}`;
}
