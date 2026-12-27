// What people type and recipes say in the app's other languages (shared/speech.ts and the words in web/src/languages):
// amounts, ingredients, times and sections.
import { ingredientItem } from "../shared/ingredients.ts";
import { amountOf } from "../shared/purchase.ts";
import { sectionIn, speak, type Speech } from "../shared/speech.ts";
import { timesIn } from "../shared/times.ts";
import { amount, parseEntry } from "../web/src/parse.ts";

let passed = 0,
  failed = 0;
/** Each line's answer beside the right one. */
const all = (name: string, read: (s: string) => string, of: Record<string, string>) => {
  const wrong = Object.entries(of).filter(([s, want]) => read(s) !== want);
  wrong.length ? failed++ : passed++;
  console.log(`${wrong.length ? "FAIL" : "PASS"}  ${name}`);
  for (const [s, want] of wrong) console.log(`        ${s}: "${read(s)}", not "${want}"`);
};
const use = async (l: string) => {
  const { speech } = (await import(`../web/src/languages/${l}.ts`)) as { speech: Speech };
  speak(speech);
};
/** "2 kg Papas" */
const typed = (s: string) => {
  const e = parseEntry(s);
  return [amount(e.qty, e.unit), e.name].filter(Boolean).join(" ");
};
/** "3 tbsp-size amounts | Aceite de oliva": how much, in the measure prices are compared in, and of what. */
const line = (s: string) => {
  const i = ingredientItem(s),
    a = amountOf(s);
  return i ? `${Math.round(a.n * 100) / 100} ${a.unit} ${i.name}${i.pantry ? " (pantry)" : ""}`.replace("  ", " ") : "";
};
const minutes = (s: string) =>
  timesIn(s)
    .map(t => `${s.slice(t.at, t.end)}=${t.ms / 60000}`)
    .join("|");
const section = (s: string) => sectionIn(s) ?? "";

await use("es");
all("es: what is typed into the add box", typed, {
  "2 kg de papas": "2 kg Papas",
  "3 latas de atún": "3 latas Atún",
  "12 huevos": "×12 Huevos",
  "pan x2": "×2 Pan",
  leche: "Leche",
});
all("es: ingredients", line, {
  "900 g de muslos de pollo": "31.75 oz Muslos de pollo",
  "700 g de papas pequeñas, en mitades": "24.69 oz Papas",
  "4 dientes de ajo, picados": "4 clove Ajo",
  "3 cucharadas de aceite de oliva": "1.5 fl oz Aceite de oliva",
  "1½ tazas de harina": "12 fl oz Harina",
  "2 latas de tomates enteros": "2 can Tomates enteros",
  "1 cebolla grande picada": "1 Cebolla",
  "2 o 3 zanahorias": "3 Zanahorias",
  "Sal y pimienta": "1 Sal y pimienta (pantry)",
  "Para la salsa:": "",
});
all("es: times", minutes, {
  "Hornea de 40 a 45 minutos.": "40 a 45 minutos=40",
  "Cocina 1 hora y media.": "1 hora y media=90",
  "Deja reposar media hora.": "media hora=30",
  "Agrega un segundo huevo.": "",
});
all("es: sections", section, {
  Papas: "Produce",
  Leche: "Dairy & Eggs",
  "Pechuga de pollo": "Meat & Seafood",
  "Papel higiénico": "Household",
  "Jugo de naranja": "Drinks",
  Pan: "Bakery",
  Arroz: "Pantry",
  "Helado de fresa": "Frozen",
  "Comida para perros": "Pets",
  "Pasta de dientes": "Personal Care",
  Zzz: "",
});

await use("fr");
all("fr: what is typed into the add box", typed, {
  "2 kg de pommes de terre": "2 kg Pommes de terre",
  "2 bouteilles d'eau": "2 bouteilles Eau",
  "1 kg d'oranges": "1 kg Oranges",
  "6 œufs": "×6 Œufs",
  lait: "Lait",
});
all("fr: ingredients", line, {
  "900 g de hauts de cuisse de poulet": "31.75 oz Hauts de cuisse de poulet",
  "4 gousses d'ail, hachées": "4 clove Ail",
  "3 cuillères à soupe d'huile d'olive": "1.5 fl oz Huile d'olive",
  "2 c. à soupe de sucre": "1 fl oz Sucre",
  "50 cl de lait": "16.91 fl oz Lait",
  "2 cœurs d'artichaut": "2 Cœurs d'artichaut",
  "1 oignon finement émincé": "1 Oignon",
  "Sel et poivre": "1 Sel et poivre (pantry)",
  "Pour la sauce :": "",
});
all("fr: times", minutes, {
  "Faites rôtir 40 à 45 minutes.": "40 à 45 minutes=40",
  "Cuire 1 h 30.": "1 h 30=90",
  "Laissez reposer une demi-heure.": "une demi-heure=30",
  "Cuire 1 heure et demie.": "1 heure et demie=90",
});
all("fr: sections", section, {
  "Pommes de terre": "Produce",
  Œufs: "Dairy & Eggs",
  "Blanc de poulet": "Meat & Seafood",
  "Papier toilette": "Household",
  "Jus d'orange": "Drinks",
  Baguette: "Bakery",
  Riz: "Pantry",
  "Glace à la vanille": "Frozen",
  Dentifrice: "Personal Care",
  Zzz: "",
});

await use("de");
all("de: what is typed into the add box", typed, {
  "2 kg Kartoffeln": "2 kg Kartoffeln",
  "3 Dosen Mais": "3 Dosen Mais",
  "1 Glas Honig": "1 Glas Honig",
  Gläser: "Gläser",
  "6 Eier": "×6 Eier",
});
all("de: ingredients", line, {
  "900 g Hähnchenschenkel": "31.75 oz Hähnchenschenkel",
  "4 Zehen Knoblauch, gehackt": "4 clove Knoblauch",
  "3 EL Olivenöl": "1.5 fl oz Olivenöl",
  "2 gehackte Zwiebeln": "2 Zwiebeln",
  "ca. 500 g Hackfleisch": "17.64 oz Hackfleisch",
  "2-3 Karotten": "3 Karotten",
  "1 Prise Salz": "1 pinch Salz (pantry)",
  "Für die Soße:": "",
});
all("de: times", minutes, {
  "40 bis 45 Minuten braten": "40 bis 45 Minuten=40",
  "1 1/2 Stunden kochen": "1 1/2 Stunden=90",
  "eine halbe Stunde ruhen lassen": "eine halbe Stunde=30",
  "zweieinhalb Stunden": "zweieinhalb Stunden=150",
});
all("de: sections", section, {
  Kartoffeln: "Produce",
  Vollmilch: "Dairy & Eggs",
  Hähnchenbrust: "Meat & Seafood",
  Toilettenpapier: "Household",
  Orangensaft: "Drinks",
  Vollkornbrot: "Bakery",
  Reis: "Pantry",
  "Schokolade mit Mandeln": "Snacks",
  Vanilleeis: "Frozen",
  Zahnpasta: "Personal Care",
  Katzenfutter: "Pets",
  Zzz: "",
});

speak(null);
all("en: read as before, without another language's words", line, {
  "3 tbsp olive oil": "1.5 fl oz Olive oil",
  "2 cloves garlic, minced": "2 clove Garlic",
});
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
