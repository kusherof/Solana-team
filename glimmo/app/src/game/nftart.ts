// Картинки NFT. Их 192: 8 видов × 12 цветов × сияние. Адрес считается из ДНК,
// и программа (art_uri в programs/glimmo/src/nft.rs) считает его так же.
// Файл без зависимостей: его читают сайт, сборка (vite.config.ts) и тесты программы.
export const ART_BASE = "https://kusherof.github.io/Solana-team/nft/";
export const ART_HUES = 12;
/** Порядок — как в SPECIES (species.ts). */
export const ART_SPECIES = ["Искролис", "Мурлун", "Бурик", "Шёпот", "Аксолька", "Ухля", "Дракоша", "Лунокрол"];
const HUE_NAMES = ["Красный", "Оранжевый", "Жёлтый", "Лаймовый", "Зелёный", "Изумрудный", "Бирюзовый", "Голубой", "Синий", "Фиолетовый", "Пурпурный", "Розовый"];

export const artName = (species: number, hue: number, shiny: boolean) => `${species}-${String(hue).padStart(2, "0")}-${shiny ? 1 : 0}`;
export const artOf = (dna: ArrayLike<number>) => artName(dna[0] % 8, Math.floor((dna[1] * ART_HUES) / 256), dna[6] < 13);
export const artUri = (dna: ArrayLike<number>) => `${ART_BASE}${artOf(dna)}.json`;

/** Все варианты с описанием NFT, которое читает кошелёк. */
export function allArt() {
  const out: { name: string; species: number; hue: number; shiny: boolean; json: object }[] = [];
  for (let species = 0; species < 8; species++)
    for (let hue = 0; hue < ART_HUES; hue++)
      for (const shiny of [false, true]) {
        const name = artName(species, hue, shiny);
        const image = `${ART_BASE}art/${name}.webp`;
        out.push({
          name,
          species,
          hue,
          shiny,
          json: {
            name: `Glimmo · ${ART_SPECIES[species]}`,
            symbol: "GLIM",
            description: "Светящийся питомец из игры Glimmo на Solana. Картинка показывает вид, цвет и сияние, остальные черты видны в игре: они записаны в ДНК.",
            image,
            external_url: "https://kusherof.github.io/Solana-team/",
            attributes: [
              { trait_type: "Вид", value: ART_SPECIES[species] },
              { trait_type: "Цвет", value: HUE_NAMES[hue] },
              { trait_type: "Сияние", value: shiny ? "Да" : "Нет" },
            ],
            properties: { category: "image", files: [{ uri: image, type: "image/webp" }] },
          },
        });
      }
  return out;
}
