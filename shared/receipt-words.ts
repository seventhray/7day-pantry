/**
 * A readable name for a receipt line nobody in the household has named yet: "GV PNT BUTTR 16OZ" is Peanut butter. It is
 * a suggestion to confirm. What the household taught comes first, then the shared list (shared-names.ts), then this.
 * English only.
 *
 * Most abbreviations leave letters out, so they need no list of their own: BTRNT can only be butternut among the words
 * below. SHORT has those that follow no rule, PHRASES those that depend on the word beside them. What fits nothing stays
 * as printed, since a wrong name is worse than an odd one.
 */
import { abbreviates } from "./item-words.ts";

/** Grocery words, the common ones first in each line. */
const WORDS = `
milk whole skim reduced fat free low nonfat lactose half cream heavy whipping whipped sour creamer coffee butter margarine
cheese cheddar mozzarella parmesan provolone swiss american colby jack monterey pepper feta ricotta cottage gouda brie
romano asiago shredded sliced grated string cubes crumbles yogurt greek vanilla strawberry blueberry raspberry blackberry
cherry peach mango banana pineapple coconut lemon lime orange apple grape egg eggs large medium jumbo brown white dozen
chicken breast thigh thighs drumsticks wings tenders tenderloin tenderloins cutlets whole rotisserie boneless skinless
turkey ground lean beef steak ribeye sirloin chuck roast stew meat brisket ribs pork chops loin shoulder bacon ham
sausage smoked links patties hot dogs bratwurst salami pepperoni pastrami bologna deli lamb veal fish salmon fillet
fillets tilapia cod tuna shrimp crab catfish lobster scallops cooked raw frozen fresh
lettuce romaine iceberg artisan spinach arugula kale cabbage broccoli cauliflower carrots carrot baby celery cucumber
cucumbers onion onions red yellow green sweet vidalia garlic ginger potato potatoes russet gold tomato tomatoes roma
plum peppers bell jalapeno habanero poblano mushrooms mushroom portobello zucchini squash butternut spaghetti acorn
asparagus beans bean peas snow snap corn cob avocado avocados radishes beets parsley cilantro basil dill mint rosemary
thyme sprouts brussels eggplant pumpkin leeks scallions shallots turnips parsnips okra hearts
bananas apples gala fuji honeycrisp granny smith oranges navel mandarins clementines tangerines lemons limes grapefruit
grapes seedless strawberries blueberries raspberries blackberries cherries peaches nectarines plums pears apricots
cantaloupe watermelon honeydew melon kiwi mangoes papaya pomegranate cranberries cranberry dates figs raisins prunes
bread wheat sourdough rye multigrain honey oat oats rolls buns hamburger bagels english muffins muffin croissants
tortilla tortillas flour pita naan wraps donuts cake cupcakes pie cookies cookie brownie brownies crackers crisps
pretzels popcorn chips tortilla potato salsa guacamole hummus dip nuts almonds almond cashews cashew peanuts peanut
walnuts pecans pistachios macadamia hazelnut trail mix granola bars bar protein energy fruit snacks snack jerky
cereal crunch oatmeal instant pancake waffle waffles syrup maple jam jelly preserves spread chocolate cocoa candy gum mints
marshmallows pudding gelatin ice sherbet sorbet popsicles
pasta penne rigatoni macaroni noodles ramen lasagna fettuccine linguine rice jasmine basmati quinoa couscous lentils
chickpeas garbanzo pinto black kidney refried soup broth stock chowder chili sauce marinara alfredo vodka pesto paste
diced crushed canned ketchup mustard mayonnaise mayo relish pickles olives olive oil vegetable canola sesame vinegar
balsamic dressing ranch caesar italian barbecue teriyaki soy worcestershire marinade gravy seasoning salt sea pepper
sugar powdered granulated cinnamon cumin paprika oregano chives spice extract baking soda powder yeast cornstarch
cornmeal breadcrumbs croutons stuffing salad coleslaw slaw cole kit chopped blend mixed variety cajun
pizza burrito burritos quesadilla nuggets fries hash browns tots dumplings pierogi enchiladas taquitos ravioli
water sparkling seltzer juice lemonade tea iced kombucha soda cola ginger ale tonic sports drink smoothie beer wine
decaf roast roasted dark light medium pods
paper towels towel toilet tissue tissues facial napkins plates cups bowls foil aluminum plastic wrap bags bag trash
kitchen household storage freezer sandwich gallon quart parchment wax detergent laundry dish dishwasher soap softener bleach
cleaner disinfecting wipes sponges sponge gloves nitrile batteries bulbs candle candles matches charcoal briquettes
lighter shampoo conditioner body wash lotion deodorant toothpaste toothbrush floss mouthwash razors razor shaving
cotton swabs balls bandages sunscreen vitamins ibuprofen acetaminophen allergy diapers formula infant toddler puppy cat
dog food litter treats kibble
organic natural original classic unsweetened sweetened unsalted salted lightly low sodium gluten dairy sugar zero diet
crunchy creamy crispy chewy soft thick thin extra virgin seasoned grilled fried baked steamed spicy mild buffalo
barbecue garden harvest style homestyle traditional premium pillows chunks chunk packets pieces slices wedges strips
peeled washed shell pastured grass fed cage cable remote universal charger`
  .trim()
  .split(/\s+/);

/** Those that follow no rule, or fit more than one word. */
const SHORT: Record<string, string> = {
  AVO: "avocado",
  BBQ: "bbq",
  BF: "beef",
  BLU: "blueberry",
  BLUE: "blueberry",
  BLUBERRY: "blueberries",
  BNLS: "boneless",
  BRD: "bread",
  BRST: "breast",
  BST: "breast",
  BTL: "",
  BTR: "butter",
  CHC: "chocolate",
  CHDR: "cheddar",
  CHED: "cheddar",
  CHIX: "chicken",
  CHK: "chicken",
  CHKN: "chicken",
  CHOC: "chocolate",
  CHP: "chips",
  CHPS: "chips",
  CHNK: "chunk",
  CHS: "cheese",
  CINN: "cinnamon",
  CKN: "chicken",
  CNJ: "cajun",
  CRKRS: "crackers",
  CRM: "cream",
  CRSP: "crisp",
  DF: "dairy free",
  DRSNG: "dressing",
  DRSG: "dressing",
  EVOO: "olive oil",
  FF: "fat free",
  FR: "french",
  FRSH: "fresh",
  FRZ: "frozen",
  FRZN: "frozen",
  GF: "gluten free",
  GRD: "ground",
  GRK: "greek",
  GRN: "green",
  GRND: "ground",
  HLF: "half",
  HNY: "honey",
  HZLNUT: "hazelnut",
  JCE: "juice",
  JUC: "juice",
  LF: "low fat",
  LN: "lean",
  LRG: "large",
  LS: "low sodium",
  LT: "light",
  MAC: "macaroni",
  MARG: "margarine",
  MK: "milk",
  MLK: "milk",
  MOZZ: "mozzarella",
  MSHRM: "mushrooms",
  MSHRMS: "mushrooms",
  NDL: "noodles",
  NF: "nonfat",
  NITRIL: "nitrile gloves",
  OG: "organic",
  OJ: "orange juice",
  ORG: "organic",
  ORIG: "original",
  PARM: "parmesan",
  PB: "peanut butter",
  PCKT: "packets",
  PEP: "pepper",
  PEPPERON: "pepperoni",
  PNT: "peanut",
  POT: "potato",
  POTAT: "potato",
  PPR: "pepper",
  PRK: "pork",
  PROT: "protein",
  PWDR: "powder",
  RF: "reduced fat",
  RNCH: "ranch",
  ROTIS: "rotisserie",
  RST: "roast",
  SAUS: "sausage",
  SDLS: "seedless",
  SF: "sugar free",
  SHRD: "shredded",
  SHRED: "shredded",
  SKLS: "skinless",
  SKNLS: "skinless",
  SLCD: "sliced",
  SLD: "salad",
  SLT: "salt",
  SND: "sandwich",
  SPAG: "spaghetti",
  SPCY: "spicy",
  STM: "steamed",
  STR: "strawberry",
  STRW: "strawberry",
  STRAW: "strawberry",
  STRWBRY: "strawberry",
  STRWB: "strawberry",
  STWBY: "strawberry",
  SWT: "sweet",
  TKY: "turkey",
  TOM: "tomato",
  TORT: "tortilla",
  TRKY: "turkey",
  TURK: "turkey",
  TWL: "towels",
  UNSLT: "unsalted",
  UNSWT: "unsweetened",
  UNV: "universal",
  VAN: "vanilla",
  VDK: "vodka",
  VEG: "vegetables",
  WG: "whole grain",
  WHL: "whole",
  WHP: "whipped",
  WHT: "white",
  WW: "whole wheat",
  WTR: "water",
  YEL: "yellow",
  YLW: "yellow",
  YOG: "yogurt",
  YOGRT: "yogurt",
  YGRT: "yogurt",
  ZUCHINNI: "zucchini",
  ZUCCH: "zucchini",
};

/** Words that mean something else beside each other. Before anything else, the first that fits. */
const PHRASES: [from: RegExp, to: string][] = [
  [/\bCR(?:EA)?M CHE?E?SE?\b/, "cream cheese"],
  [/\bCRM OF\b/, "cream of"],
  [/\bCOF+(?:EE)? CRM\w*\b/, "coffee creamer"],
  [/\bH ?(?:AND|&|N) ?H\b/, "half and half"],
  [/\bB(?:EE)?F CH(?:U?C)?K\b/, "beef chuck"],
  [/\bCH(?:U?C)?K R(?:OA)?ST\b/, "chuck roast"],
  [/\bMAC (?:N|&|AND) CH(?:EE)?S?E?\b/, "macaroni and cheese"],
  [/\bP(?:EA)?NU?T BU?T+E?R\b/, "peanut butter"],
  [/\bMIN(?:UTE)? MAID\b/, "Minute Maid"],
  [/\bHD\b(?=.*\b(?:BF|BEEF|BUNS?)\b)/, "hot dogs"],
  [/\bT(?:OI)?L(?:E?T)? (?:PAPER|PPR|TI?S+U?E?)\b/, "toilet paper"],
  [/\bP(?:A?PE?R)? TO?WE?LS?\b/, "paper towels"],
  [/\bDBL R(?:O)?L+S?\b/, ""],
  [/\bGREEN ONION\b/, "green onions"],
  [/\bLEAN (?:BF|BEEF)\b/, "lean ground beef"],
  [/\bSWEET PO\b/, "sweet potato"],
  [/\bNO PULP\b/, "juice no pulp"],
  [/\bPASTA SC\b/, "pasta sauce"],
  [/\bTORT(?:ILLA)? CH(?:I)?PS?\b/, "tortilla chips"],
];

/** Stores' own brands, by the letters their receipts have. They say nothing about the product. */
const OWN =
  /^(?:365 ?WFM|WFM|365|GV|GREAT VALUE|MM|MEMBERS MARK|KS|KIRKLAND(?: SIGNATURE)?|WF|WELLSLEY(?: FARMS)?|BERKLEY JENSEN|BJ|MP|MARKET PANT(?:RY)?|GG|UP ?& ?UP|UPUP|EQ|EQUATE|SIG(?:NATURE)?(?: SELECT)?|O ORG(?:ANICS)?|SC|SE GROCERS|KRO|KROGER|STO|PSST|TJ|TRADER JOES?)\s+(?=\S)/;

/** What a brand is when the line says no more than that: brands with one main product. */
const BRANDS: Record<string, string> = Object.fromEntries(
  `Paper towels: BOUNTY, BRAWNY, VIVA
Toilet paper: CHARMIN, COTTONELLE, ANGEL SOFT, SCOTT
Tissues: PUFFS, PUFF, KLEENEX
Laundry detergent: TIDE, GAIN, PERSIL, ALL FREE CLEAR
Fabric softener: DOWNY, SNUGGLE
Bleach: CLOROX
Dish soap: DAWN, PALMOLIVE, AJAX
Dishwasher detergent: CASCADE, FINISH
Disinfecting wipes: LYSOL WIPES, CLOROX WIPES
Trash bags: GLAD, HEFTY
Storage bags: ZIPLOC
Toothpaste: CREST, COLGATE, AQUAFRESH, AQUAF, SENSODYNE
Mouthwash: LISTERINE
Toothbrush: SONICARE, ORAL B
Deodorant: OLD SPICE, SECRET, DEGREE
Diapers: PAMPERS, HUGGIES, LUVS
Coffee: FOLGERS, MAXWELL HOUSE, STARBUCKS, DUNKIN, PEETS, LAVAZZA, KEURIG
Coffee creamer: COFFEE MATE, INTL DELIGHT
Greek yogurt: CHOBANI, FAGE, OIKOS
Yogurt: YOPLAIT, DANNON, SIGGIS, NOOSA, ACTIVIA
Ice cream: BREYERS, BEN JERRYS, HAAGEN DAZS, TILLAMOOK ICE, TURKEY HILL
Whipped cream: REDDI WIP, COOL WHIP
Butter: LAND O LAKES, KERRYGOLD
Cream cheese: PHILADELPHIA, PHILLY
Orange juice: TROPICANA, SIMPLY ORANGE, FLORIDAS NATURAL
Vegetable juice: V8
Sports drink: GATORADE, POWERADE
Sparkling water: LACROIX, BUBLY, PERRIER, TOPO CHICO
Water: DASANI, AQUAFINA, POLAND SPRING, DEER PARK
Coke: COKE, COCA COLA
Oreos: OREO, OREO COOKIE, OREO COOKIES
Potato chips: LAYS, PRINGLES, RUFFLES, CAPE COD
Tortilla chips: TOSTITOS, SANTITAS
Doritos: DORITOS
Crackers: RITZ, TRISCUIT, WHEAT THINS
Fruit snacks: MOTTS FRTSN, WELCHS FRUIT SNACKS
Granola bars: NATURE VALLEY, NATVAL, KIND BAR, QUAKER CHEWY
Cereal: CHEERIOS, SPECIAL K, FROSTED FLAKES, RAISIN BRAN
Peanut butter: JIF, SKIPPY, PETER PAN
Ketchup: HEINZ KETCHUP
Mayonnaise: HELLMANNS, DUKES, BEST FOODS
Bbq sauce: KC MASTERPIECE, KC MASTERPC, SWEET BABY RAYS, STUBBS
Pasta sauce: PREGO, RAGU, RAOS, CLASSICO
Pasta: BARILLA, RONZONI, CREAMETTE
Macaroni and cheese: VELVEETA SHELLS, KRAFT DINNER
Soup: PROGRESSO, CAMPBELLS
Frozen pizza: DIGIORNO, TOMBSTONE, RED BARON, TOTINOS
Lean Cuisine: LEAN CUISIN, LEAN CUISINE
Frozen vegetables: BIRDS EYE
Baby food: GERBER, BEECH NUT
Cat litter: TIDY CATS, FRESH STEP
Cat food: FRISKIES, FANCY FEAST, MEOW MIX
Dog food: PEDIGREE, PURINA ONE, BLUE BUFFALO
Batteries: DURACELL, ENERGIZER`
    .split("\n")
    .flatMap(line => {
      const [what, brands] = line.split(": ");
      return brands!.split(", ").map(b => [b, what!]);
    }),
);

/** One of these at the end is bought by the bunch, the bag or the box. */
const MANY = new Set(
  `banana avocado apple orange lemon lime peach pear plum mango strawberry blueberry raspberry blackberry cherry grape
tomato potato onion carrot mushroom egg bagel bun cracker cookie chip`.split(/\s+/),
);
const KINDS = new Set(
  `red yellow green white gold sweet grape cherry roma plum baby large medium jumbo organic seedless navel russet fresh
mini whole sliced`.split(/\s+/),
);
const many = (w: string) =>
  !MANY.has(w) ? w : w.endsWith("y") ? `${w.slice(0, -1)}ies` : /(?:ch|to|go)$/.test(w) ? `${w}es` : `${w}s`;

const known = new Set(WORDS),
  /** Sizes, counts and a cut's grade. */
  SIZE =
    /^(?:[\d.,/]+(?:X[\d.]+)?|[\d./]*\d ?(?:OZ|FLOZ|Z|LBS?|CT|PK|PC|GAL|QT|PT|L|ML|G|KG|K|IN|FT|EA)|S\d|OZ|LBS?|CT|PK|PCS?|GAL|QT|EA|EACH|BAG|BOX|LG|MED|SM)$/;

/** A word written out: one that is known, one that follows no rule, or the only one it can be short for. */
const kept = new Map<string, string | null>();
function wordOf(t: string, learned?: (short: string) => string): string | null {
  const low = t.toLowerCase();
  if (Object.hasOwn(SHORT, t)) return SHORT[t]!;
  if (known.has(low) || (low.endsWith("s") && known.has(low.slice(0, -1)))) return low;
  if (t.length < 3 || /\d/.test(t)) return null;
  const said = learned?.(t);
  if (said) return said;
  if (!kept.has(t)) {
    const all = [...known].filter(w => shortFor(low, w)),
      // "apple" and "apples" are one word here, and "buttr" is butter before it is butternut.
      first = all.reduce((a, b) => (b.length < a.length ? b : a), all[0] ?? "");
    kept.set(t, first && all.every(w => w.startsWith(first)) ? first : null);
  }
  return kept.get(t)!;
}
/** The letters of t are in the word, in that order. */
const inOrder = (t: string, word: string) => {
  let i = 0;
  for (const c of word) if (c === t[i]) i++;
  return i === t.length;
};
const consonants = (w: string) => w.replace(/[aeiou]/g, "").replace(/(.)\1/g, "$1");
/** Stricter than for the household's own items: the words are many, and MAID would be marinade. */
function shortFor(t: string, word: string): boolean {
  // Long, with every consonant and only some vowels gone: CNTLOUPE, STRWBERRY.
  if (t.length > 5 && t[0] === word[0] && consonants(t) === consonants(word) && inOrder(t, word)) return true;
  if (t.length < word.length * 0.5 || !abbreviates(t.toUpperCase(), word.toUpperCase())) return false;
  // The start of the word, but not all of it save one letter: MIN is not mint.
  if (word.startsWith(t)) return word.length - t.length > 1;
  // A vowel in it means that no consonant was left out before the end.
  return !/[aeiou]/.test(t.slice(1)) || (t.length > 3 && consonants(word).startsWith(consonants(t)));
}
/** Words run together to fit the line: REDPOTATO, CNJTKYBST. Only where every part is a word. */
function split(t: string): string[] | null {
  if (t.length < 7 || !/^[A-Z]+$/.test(t)) return null;
  const at: (string[] | null)[] = [[]];
  for (let end = 1; end <= t.length; end++) {
    at[end] = null;
    for (let from = Math.max(0, end - 12); from <= end - 3; from++) {
      const part = t.slice(from, end),
        w =
          at[from] &&
          (known.has(part.toLowerCase()) ? part.toLowerCase() : Object.hasOwn(SHORT, part) ? SHORT[part] : "");
      if (w && (!at[end] || at[from]!.length + 1 < at[end]!.length)) at[end] = [...at[from]!, w];
    }
  }
  return at[t.length] ?? null;
}

/** The line's name in words, or "" when too little of it could be read. learned: from the shared list. */
export function readableName(text: string, learned?: (short: string) => string): string {
  let t = text
    .replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2")
    .toUpperCase()
    .replace(/(\p{L}{3,})(\d+(?:CT|LB|OZ|Z|PK|PC)?)\b/gu, "$1 $2")
    .replace(/[^\p{L}\p{N}%&/. -]/gu, "")
    .replace(/\s+/g, " ")
    .trim();
  const own = t.replace(OWN, "");
  const brand = (s: string) =>
    BRANDS[
      s
        .split(" ")
        .filter(w => !SIZE.test(w) && !/^(?:DBL|RLS?|ROLLS?|MEGA)$/.test(w))
        .join(" ")
    ];
  const sold = brand(t) ?? brand(own);
  if (sold) return sold;
  t = own;
  for (const [from, to] of PHRASES) t = t.replace(from, to);
  const out: string[] = [];
  let odd = 0;
  for (const w of t.split(/[ /]+/)) {
    if (!w || SIZE.test(w)) continue;
    if (/\p{Ll}/u.test(w)) out.push(w);
    else {
      const says = wordOf(w, learned) ?? split(w.replace(/^D&W/, ""))?.join(" ");
      if (says === undefined || says === null) odd++;
      if (says !== "") out.push(says ?? w.toLowerCase());
    }
  }
  const words = out.join(" ").split(" ").filter(Boolean);
  if (!words.length || odd * 2 > words.length) return "";
  // TOMATOES GRAPE, PEACHES YELLOW LRG: the product first, then its kind.
  if (words.length > 1 && [...MANY].some(m => many(m) === words[0]) && words.slice(1).every(w => KINDS.has(w)))
    words.push(words.shift()!);
  words.push(many(words.pop()!));
  const name = words.filter((w, i) => w !== words[i - 1]).join(" ");
  return name[0]!.toUpperCase() + name.slice(1);
}

const COMMON = new Set([
  ...known,
  ...[...Object.values(SHORT), ...Object.keys(BRANDS), ...Object.values(BRANDS)].flatMap(w =>
    w.toLowerCase().split(" "),
  ),
  ..."and of with no the in for or".split(" "),
]);
/** Whether a name is made of grocery words alone, so that nobody can be told by it. */
export const plainWords = (name: string) =>
  name
    .toLowerCase()
    .split(/[^\p{L}\p{N}%]+/u)
    .filter(Boolean)
    .every(w => COMMON.has(w) || COMMON.has(w.replace(/(?:es|s)$/, "")) || /^\d{1,3}%?$/.test(w));
