// What people type and recipes say in the app's other languages (shared/speech.ts and the words in web/src/languages):
// amounts, ingredients, times and sections.
import { languageFile } from "../scripts/words.ts";
import { ingredientItem } from "../shared/ingredients.ts";
import { amountOf, scaleLine } from "../shared/purchase.ts";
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
  speak(speech, l, languageFile(l).form);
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

for (const [l, of] of Object.entries<Record<string, string>>({
  id: { "1.000 g gula": "1000 g Gula", "1,5 kg beras": "1500 g Beras", "1.000 gram gula": "1000 g Gula" },
  de: { "1.500 kg Mehl": "1500 g Mehl", "1.234,5 g Mehl": "1235 g Mehl", "1'000 g Mehl": "1000 g Mehl" },
  fr: { "1 000 g farine": "1000 g Farine", "1\u202f000 g farine": "1000 g Farine" },
  hi: { "1,000 ग्राम चीनी": "1000 g चीनी" },
})) {
  await use(l);
  all(`${l}: thousands`, typed, of);
}
await use("id");
all("id: …in a recipe, and scaled", s => scaleLine(s, 2), {
  "1.000 g gula": "2000 g gula",
  "1,5 kg beras": "3 kg beras",
});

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

await use("it");
all("it: what is typed into the add box", typed, {
  "2 kg di patate": "2 kg Patate",
  "3 scatole di tonno": "3 scatole Tonno",
  "2 bottiglie d'acqua": "2 bottiglie Acqua",
  "6 uova": "×6 Uova",
  latte: "Latte",
});
all("it: ingredients", line, {
  "900 g di cosce di pollo": "31.75 oz Cosce di pollo",
  "4 spicchi d'aglio, tritati": "4 clove Aglio",
  "3 cucchiai di olio d'oliva": "1.5 fl oz Olio d'oliva",
  "1 cucchiaino di sale": "0.17 fl oz Sale (pantry)",
  "1 cipolla tritata finemente": "1 Cipolla",
  "2 o 3 carote": "3 Carote",
  "2 petti di pollo": "2 Petti di pollo",
  "sale e pepe q.b.": "1 Sale e pepe (pantry)",
  "Per il condimento:": "",
});
all("it: times", minutes, {
  "Cuocere per 40-45 minuti.": "40-45 minuti=40",
  "Cuocere 1 ora e mezza.": "1 ora e mezza=90",
  "Lasciare riposare mezz'ora.": "mezz'ora=30",
  "Aggiungere un secondo uovo.": "",
});
all("it: sections", section, {
  Patate: "Produce",
  Zucchine: "Produce",
  Uova: "Dairy & Eggs",
  "Petto di pollo": "Meat & Seafood",
  "Carta igienica": "Household",
  "Succo d'arancia": "Drinks",
  "Pane integrale": "Bakery",
  Riso: "Pantry",
  "Gelato alla vaniglia": "Frozen",
  "Spinaci surgelati": "Frozen",
  "Cibo per gatti": "Pets",
  Dentifricio: "Personal Care",
  Zzz: "",
});

await use("pt-BR");
all("pt-BR: what is typed into the add box", typed, {
  "2 kg de batata": "2 kg Batata",
  "3 latas de atum": "3 latas Atum",
  "1 dúzia de ovos": "1 dúzia Ovos",
  "6 pães": "×6 Pães",
  leite: "Leite",
});
all("pt-BR: ingredients", line, {
  "900 g de coxas de frango": "31.75 oz Coxas de frango",
  "4 dentes de alho picados": "4 clove Alho",
  "3 colheres (sopa) de azeite": "1.5 fl oz Azeite",
  "3 colheres de sopa de azeite": "1.5 fl oz Azeite",
  "1 colher (chá) de sal": "0.17 fl oz Sal (pantry)",
  "2 xícaras (chá) de farinha": "16 fl oz Farinha",
  "1 cebola média picada": "1 Cebola",
  "2 ou 3 cenouras": "3 Cenouras",
  "Sal e pimenta a gosto": "1 Sal e pimenta (pantry)",
  "Para o molho:": "",
});
all("pt-BR: times", minutes, {
  "Asse por 40 a 45 minutos.": "40 a 45 minutos=40",
  "Cozinhe por 1 hora e meia.": "1 hora e meia=90",
  "Deixe descansar por meia hora.": "meia hora=30",
});
all("pt-BR: sections", section, {
  Batatas: "Produce",
  Limões: "Produce",
  "Leite integral": "Dairy & Eggs",
  "Peito de frango": "Meat & Seafood",
  "Papel higiênico": "Household",
  "Suco de laranja": "Drinks",
  "Pão de forma": "Bakery",
  "Feijão preto": "Pantry",
  "Sorvete de morango": "Frozen",
  "Ração para gatos": "Pets",
  "Pasta de dente": "Personal Care",
  Zzz: "",
});

await use("nl");
all("nl: what is typed into the add box, a pond and an ons too", typed, {
  "2 kg aardappelen": "2 kg Aardappelen",
  "3 blikken tomaten": "3 blikken Tomaten",
  "1 pak melk": "1 pak Melk",
  "1 pond gehakt": "500 g Gehakt",
  "2 ons kaas": "200 g Kaas",
  "anderhalve kilo uien": "1500 g Uien",
  "gehakt 2 pond": "1000 g Gehakt",
  "6 eieren": "×6 Eieren",
  "potje jam": "Potje jam",
});
all("nl: ingredients", line, {
  "900 g kippendijen": "31.75 oz Kippendijen",
  "4 teentjes knoflook, fijngehakt": "4 clove Knoflook",
  "3 el olijfolie": "1.5 fl oz Olijfolie",
  "2 volle eetlepels bloem": "1 fl oz Bloem",
  "1 theelepel zout": "0.17 fl oz Zout (pantry)",
  "1 gesnipperde ui": "1 Ui",
  "2 grote tomaten, in blokjes": "2 Tomaten",
  "3 ons spekjes": "10.58 oz Spekjes",
  "ca. 500 g gehakt": "17.64 oz Gehakt",
  "2 tot 3 wortels": "3 Wortels",
  "peper en zout naar smaak": "1 Peper en zout (pantry)",
  "Voor de saus:": "",
});
all("nl: a recipe made for more", s => scaleLine(s, 2), {
  "3 ons spekjes": "600 g spekjes",
  "1 el azijn": "2 el azijn",
  "2-3 wortels": "4-6 wortels",
});
all("nl: times", minutes, {
  "Bak 40 tot 45 minuten.": "40 tot 45 minuten=40",
  "Laat een half uur rusten.": "een half uur=30",
  "Kook anderhalf uur.": "anderhalf uur=90",
  "Na drie kwartier": "drie kwartier=45",
  "1 uur en 15 minuten": "1 uur en 15 minuten=75",
});
all("nl: sections", section, {
  Aardappelen: "Produce",
  Cherrytomaatjes: "",
  Trostomaten: "Produce",
  "Halfvolle melk": "Dairy & Eggs",
  Eieren: "Dairy & Eggs",
  Kipfilet: "Meat & Seafood",
  Volkorenbrood: "Bakery",
  Sinaasappelsap: "Drinks",
  "Chocolade met noten": "Snacks",
  Pindakaas: "Pantry",
  Vanilleijs: "Frozen",
  Wasmiddel: "Household",
  Tandpasta: "Personal Care",
  Luiers: "Baby",
  Kattenvoer: "Pets",
  Zzz: "",
});

await use("pl");
all("pl: what is typed into the add box, by the name it has without an amount", typed, {
  "2 kg ziemniaków": "2 kg Ziemniaki",
  "25 dag szynki": "250 g Szynka",
  "1,5 kg mąki pszennej": "1500 g Mąka pszenna",
  "pół kilo pieczarek": "500 g Pieczarki",
  "3 puszki kukurydzy": "3 puszki Kukurydza",
  "10 jajek": "×10 Jajka",
  "2 butelki wody gazowanej": "2 butelki Woda gazowana",
  "2 kostki wasabi": "×2 Kostki wasabi",
  ziemniaków: "Ziemniaków",
  mleko: "Mleko",
});
all("pl: ingredients", line, {
  "900 g udek z kurczaka": "31.75 oz Udka z kurczaka",
  "4 ząbki czosnku, posiekane": "4 clove Czosnek",
  "3 łyżki oliwy": "1.5 fl oz Oliwa",
  "2 czubate łyżki mąki": "1 fl oz Mąka",
  "1 łyżeczka soli": "0.17 fl oz Sól (pantry)",
  "1½ szklanki mleka": "12 fl oz Mleko",
  "1 duża cebula pokrojona w kostkę": "1 Cebula",
  "2 liście laurowe": "2 Liście laurowe",
  "2-3 marchewki": "3 Marchewka",
  "sól i pieprz do smaku": "1 Sól i pieprz (pantry)",
  "Na sos:": "",
});
all("pl: times", minutes, {
  "Piecz 40-45 minut.": "40-45 minut=40",
  "Gotuj od 10 do 15 minut.": "10 do 15 minut=10",
  "Odstaw na pół godziny.": "pół godziny=30",
  "Duś półtorej godziny.": "półtorej godziny=90",
  "1 godzinę i 15 minut": "1 godzinę i 15 minut=75",
});
all("pl: sections", section, {
  Ziemniaki: "Produce",
  ziemniaków: "Produce",
  "Świeże pomidory": "Produce",
  "Mleko 2%": "Dairy & Eggs",
  "Ser żółty": "Dairy & Eggs",
  "Pierś z kurczaka": "Meat & Seafood",
  "Papier toaletowy": "Household",
  "Sok pomarańczowy": "Drinks",
  "Chleb razowy": "Bakery",
  "Makaron pełnoziarnisty": "Pantry",
  "Tuńczyk w puszce": "Pantry",
  "Lody waniliowe": "Frozen",
  "Mrożone maliny": "Frozen",
  "Pasta do zębów": "Personal Care",
  Pieluchy: "Baby",
  "Karma dla kota": "Pets",
  Zzz: "",
});
/** One, a few and many in Polish. */
all("pl: the unit after a number", s => amount(Number(s), "can"), { 1: "1 puszka", 3: "3 puszki", 5: "5 puszek" });

await use("tr");
all("tr: what is typed into the add box, amounts in words too", typed, {
  "2 kg patates": "2 kg Patates",
  "yarım kilo domates": "500 g Domates",
  "bir buçuk kilo soğan": "1500 g Soğan",
  "1 buçuk kilo soğan": "1500 g Soğan",
  "iki paket süt": "2 paket Süt",
  "10 yumurta": "×10 Yumurta",
  "3 adet limon": "3 adet Limon",
  "İki demet maydanoz": "2 demet Maydanoz",
  ıspanak: "Ispanak",
  incir: "İncir",
});
all("tr: ingredients", line, {
  "900 g tavuk but": "31.75 oz Tavuk but",
  "4 diş sarımsak, ezilmiş": "4 clove Sarımsak",
  "3 yemek kaşığı zeytinyağı": "1.5 fl oz Zeytinyağı",
  "1 çay kaşığı tuz": "0.17 fl oz Tuz (pantry)",
  "1 silme tatlı kaşığı kimyon": "0.17 fl oz Kimyon",
  "2 su bardağı un": "16 fl oz Un",
  "1 buçuk su bardağı un": "12 fl oz Un",
  "yarım çay bardağı süt": "1.69 fl oz Süt",
  "1 adet orta boy soğan": "1 pieces Soğan",
  "2 rendelenmiş havuç": "2 Havuç",
  "2-3 domates": "3 Domates",
  "Yeteri kadar tuz": "1 Tuz (pantry)",
  "Sosu için:": "",
  "Üzeri için": "",
});
all("tr: times", minutes, {
  "40-45 dakika pişirin.": "40-45 dakika=40",
  "20 ila 25 dakika": "20 ila 25 dakika=20",
  "Yarım saat dinlendirin.": "Yarım saat=30",
  "1 buçuk saat pişirin.": "1 buçuk saat=90",
  "1 saat 15 dakika": "1 saat 15 dakika=75",
  "Fırında 30 dakikada pişer.": "30 dakikada=30",
});
all("tr: sections", section, {
  Domates: "Produce",
  DOMATES: "Produce",
  ISPANAK: "Produce",
  "Yarım yağlı süt": "Dairy & Eggs",
  Yumurta: "Dairy & Eggs",
  "Tavuk göğsü": "Meat & Seafood",
  "Tuvalet kağıdı": "Household",
  "Portakal suyu": "Drinks",
  "Tavuk suyu": "Pantry",
  "Tam buğday ekmeği": "Bakery",
  "Domates salçası": "Pantry",
  "Vanilyalı dondurma": "Frozen",
  "Diş macunu": "Personal Care",
  "Bebek bezi": "Baby",
  "Kedi maması": "Pets",
  Zzz: "",
});

await use("id");
all("id: what is typed into the add box, an ons too", typed, {
  "2 kg kentang": "2 kg Kentang",
  "setengah kilo tomat": "500 g Tomat",
  "3 ons cabai merah": "300 g Cabai merah",
  "3 kaleng sarden": "3 kaleng Sarden",
  "dua botol kecap manis": "2 botol Kecap manis",
  "1 lusin telur": "1 lusin Telur",
  "12 butir telur": "12 pcs Telur",
  beras: "Beras",
});
all("id: ingredients", line, {
  "900 gram paha ayam": "31.75 oz Paha ayam",
  "4 siung bawang putih, cincang halus": "4 clove Bawang putih",
  "4 siung bawang putih cincang": "4 clove Bawang putih",
  "3 sdm minyak goreng": "1.5 fl oz Minyak goreng",
  "1 sendok teh garam": "0.17 fl oz Garam (pantry)",
  "2 lembar daun salam": "2 slices Daun salam",
  "1 buah wortel ukuran besar, potong dadu": "1 pieces Wortel",
  "2-3 buah tomat": "3 pieces Tomat",
  "garam secukupnya": "1 Garam (pantry)",
  "Bumbu halus:": "",
});
all("id: times", minutes, {
  "Panggang 40-45 menit.": "40-45 menit=40",
  "Masak 10 sampai 15 menit.": "10 sampai 15 menit=10",
  "Diamkan setengah jam.": "setengah jam=30",
  "Rebus satu setengah jam": "satu setengah jam=90",
  "1 jam 15 menit": "1 jam 15 menit=75",
});
all("id: sections", section, {
  Kentang: "Produce",
  "Bawang merah": "Produce",
  "Bawang goreng": "Pantry",
  Telur: "Dairy & Eggs",
  "Susu kental manis": "Pantry",
  "Dada ayam fillet": "Meat & Seafood",
  "Tisu toilet": "Household",
  "Jus jeruk": "Drinks",
  "Roti tawar": "Bakery",
  "Mie instan": "Pantry",
  "Es krim vanila": "Frozen",
  "Pasta gigi": "Personal Care",
  "Popok bayi": "Baby",
  "Makanan kucing": "Pets",
  Zzz: "",
});

await use("hi");
all("hi: what is typed into the add box, amounts in words too", typed, {
  "2 किलो आलू": "2 kg आलू",
  "आधा किलो टमाटर": "500 g टमाटर",
  "पाव किलो अदरक": "250 g अदरक",
  "डेढ़ लीटर दूध": "1500 ml दूध",
  "दो पैकेट दूध": "2 पैकेट दूध",
  "एक दर्जन केले": "1 दर्जन केले",
  "तीन नींबू": "×3 नींबू",
  "पाव भाजी": "पाव भाजी",
  दूध: "दूध",
});
all("hi: ingredients", line, {
  "900 ग्राम चिकन": "31.75 oz चिकन",
  "4 कलियां लहसुन, बारीक कटी हुई": "4 clove लहसुन",
  "3 बड़े चम्मच तेल": "1.5 fl oz तेल",
  "आधा छोटा चम्मच हल्दी": "0.08 fl oz हल्दी",
  "डेढ़ कप चावल": "12 fl oz चावल",
  "2 बारीक कटे हुए प्याज": "2 प्याज",
  "प्याज - 2 मध्यम": "2 प्याज",
  "टमाटर 3": "3 टमाटर",
  "नमक स्वादानुसार": "1 नमक (pantry)",
  "एक चुटकी हींग": "1 pinch हींग",
  "तड़के के लिए:": "",
});
all("hi: times", minutes, {
  "40 से 45 मिनट तक पकाएं।": "40 से 45 मिनट=40",
  "आधा घंटा भिगोएं": "आधा घंटा=30",
  "डेढ़ घंटे रखें": "डेढ़ घंटे=90",
  "एक घंटे के लिए": "एक घंटे=60",
});
all("hi: sections", section, {
  आलू: "Produce",
  "हरी मिर्च": "Produce",
  "लाल मिर्च पाउडर": "Pantry",
  "ब्राउन ब्रेड": "Bakery",
  "चिकन मसाला": "Pantry",
  अंडे: "Dairy & Eggs",
  "नारियल का दूध": "Pantry",
  सब्जियां: "Produce",
  "वनीला आइसक्रीम": "Frozen",
  "टॉयलेट पेपर": "Household",
  टूथपेस्ट: "Personal Care",
  झझझ: "",
});

await use("ml");
all("ml: what is typed into the add box, amounts in words too", typed, {
  "2 കിലോ സവാള": "2 kg സവാള",
  "അര കിലോ തക്കാളി": "500 g തക്കാളി",
  "കാൽ കിലോ ഇഞ്ചി": "250 g ഇഞ്ചി",
  "അരക്കിലോ ചെമ്മീൻ": "500 g ചെമ്മീൻ",
  "ഒന്നര ലിറ്റർ പാൽ": "1500 ml പാൽ",
  "രണ്ട് പാക്കറ്റ് പാൽ": "2 പാക്കറ്റ് പാൽ",
  "വെളിച്ചെണ്ണ 1 കുപ്പി": "1 കുപ്പി വെളിച്ചെണ്ണ",
  "മൂന്ന് തേങ്ങ": "×3 തേങ്ങ",
  "ഒരു ചക്ക": "ചക്ക",
  "ആട്ടിൻ കാൽ": "ആട്ടിൻ കാൽ",
  കറിവേപ്പില: "കറിവേപ്പില",
});
all("ml: ingredients", line, {
  "900 ഗ്രാം ചിക്കൻ": "31.75 oz ചിക്കൻ",
  "4 അല്ലി വെളുത്തുള്ളി, ചതച്ചത്": "4 clove വെളുത്തുള്ളി",
  "3 ടേബിൾസ്പൂൺ വെളിച്ചെണ്ണ": "1.5 fl oz വെളിച്ചെണ്ണ",
  "മുളകുപൊടി - 2 ടീസ്പൂൺ": "0.33 fl oz മുളകുപൊടി",
  "മുളകുപൊടി - 2 ടീസ്പൂണ്\u200d": "0.33 fl oz മുളകുപൊടി",
  "അര ടീസ്പൂൺ മഞ്ഞൾപ്പൊടി": "0.08 fl oz മഞ്ഞൾപ്പൊടി",
  "മഞ്ഞൾപ്പൊടി - കാൽ ടീസ്പൂൺ": "0.04 fl oz മഞ്ഞൾപ്പൊടി",
  "ഒന്നര കപ്പ് അരി": "12 fl oz അരി",
  "സവാള - 2 എണ്ണം": "2 pieces സവാള",
  "സവാള രണ്ട്": "2 സവാള",
  "സവാള 2 എണ്ണം, ചെറുതായി അരിഞ്ഞത്": "2 pieces സവാള",
  "ചെറുതായി അരിഞ്ഞ സവാള 1 കപ്പ്": "8 fl oz സവാള",
  "1 കപ്പ് ചെറിയ ഉള്ളി": "8 fl oz ചെറിയ ഉള്ളി",
  "ഉപ്പ് ആവശ്യത്തിന്": "1 ഉപ്പ് (pantry)",
  "ഒരു നുള്ള് ഉപ്പ്": "1 pinch ഉപ്പ് (pantry)",
  താളിക്കാൻ: "",
});
all("ml: a recipe made for more", s => scaleLine(s, 2), {
  "അര കപ്പ് പാൽ": "1 കപ്പ് പാൽ",
  "സവാള രണ്ട്": "സവാള 4",
  "2 മുട്ട": "4 മുട്ട",
  "ഉപ്പ് ആവശ്യത്തിന്": "ഉപ്പ് ആവശ്യത്തിന്",
});
all("ml: times", minutes, {
  "40 മുതൽ 45 മിനിറ്റ് വരെ വേവിക്കുക.": "40 മുതൽ 45 മിനിറ്റ്=40",
  "അര മണിക്കൂർ കുതിർക്കുക": "അര മണിക്കൂർ=30",
  "ഒരു മണിക്കൂർ വയ്ക്കുക": "ഒരു മണിക്കൂർ=60",
  "ഒന്നര മണിക്കൂർ": "ഒന്നര മണിക്കൂർ=90",
  "1 മണിക്കൂർ 15 മിനിറ്റ്": "1 മണിക്കൂർ 15 മിനിറ്റ്=75",
  "20 മിനിട്ട് ചെറുതീയിൽ": "20 മിനിട്ട്=20",
});
all("ml: sections", section, {
  വാഴപ്പഴങ്ങൾ: "Produce",
  "ചെറിയ ഉള്ളി": "Produce",
  പച്ചമുളക്: "Produce",
  മുളകുപൊടി: "Pantry",
  "ബ്രൗൺ ബ്രെഡ്": "Bakery",
  നെയ്മീൻ: "Meat & Seafood",
  "ചിക്കൻ മസാല": "Pantry",
  മുട്ടകൾ: "Dairy & Eggs",
  തേങ്ങാപ്പാൽ: "Pantry",
  പാല്: "",
  "വാനില ഐസ്ക്രീം": "Frozen",
  കാപ്പിപ്പൊടി: "Drinks",
  സോപ്പുപൊടി: "Household",
  "ടോയ്ലറ്റ് പേപ്പർ": "Household",
  "ടൂത്ത് പേസ്റ്റ്": "Personal Care",
  "കുഞ്ഞിനുള്ള സോപ്പ്": "Baby",
  Zzz: "",
});
speak(null);
all("en: the amount after the name, and more after a comma", line, {
  "Chicken breast 2 lb, diced": "32 oz Chicken breast",
  "Butter, softened": "1 Butter",
});
all("en: read as before, without another language's words", line, {
  "3 tbsp olive oil": "1.5 fl oz Olive oil",
  "2 cloves garlic, minced": "2 clove Garlic",
});
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
