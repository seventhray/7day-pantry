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
import { oneOf } from "./product-words.ts";

/** Grocery words, the common ones first in each line. */
const WORDS = `
milk whole skim reduced fat free low nonfat lactose half cream heavy whipping whipped sour creamer coffee butter margarine
cheese cheddar mozzarella parmesan provolone swiss american colby jack monterey pepper feta ricotta cottage gouda brie
romano asiago shredded sliced grated string cubes crumbles yogurt greek vanilla strawberry blueberry raspberry blackberry
cherry peach mango banana pineapple coconut lemon lime orange apple grape egg eggs large medium jumbo brown white dozen
chicken breast thigh thighs drumsticks wings tenders tenderloin tenderloins cutlets whole rotisserie boneless skinless
turkey ground lean beef steak ribeye sirloin chuck roast stew meat brisket ribs pork chops loin shoulder bacon ham
sausage smoked links patties hot dogs bratwurst salami pepperoni pastrami bologna deli lamb veal fish salmon basa fillet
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
peeled washed bunched wholemeal shell pastured grass fed cage cable remote universal charger`
  .trim()
  .split(/\s+/);

/** Those that follow no rule, or fit more than one word. */
const SHORT: Record<string, string> = {
  AVO: "avocado",
  AVOS: "avocados",
  BATTER: "batter",
  BATTERED: "battered",
  BBQ: "bbq",
  BF: "beef",
  BLU: "blueberry",
  BLUBERRY: "blueberries",
  BLUE: "blueberry",
  BLUES: "blueberries",
  BNL: "boneless",
  BNLS: "boneless",
  BNSPROUTS: "beansprouts",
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
  CHNK: "chunk",
  CHOC: "chocolate",
  CHP: "chips",
  CHPS: "chips",
  CHS: "cheese",
  CHZ: "cheese",
  CINN: "cinnamon",
  CKN: "chicken",
  CLEMENT: "clementines",
  CLX: "clorox",
  CNJ: "cajun",
  CNR: "corner",
  CRKRS: "crackers",
  CRM: "cream",
  CRSP: "crisp",
  DF: "dairy free",
  DRSG: "dressing",
  DRSNG: "dressing",
  DZ: "dozen",
  ENER: "energy",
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
  IMPT: "imported",
  JCE: "juice",
  JR: "junior",
  JT: "joint",
  JUC: "juice",
  KLX: "kleenex",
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
  PKT: "packet",
  PNT: "peanut",
  POPP: "poppadoms",
  POT: "potato",
  POTAT: "potato",
  PPR: "pepper",
  PRK: "pork",
  PROT: "protein",
  PTN: "portion",
  PWDR: "powder",
  QTRS: "quarters",
  RASPS: "raspberries",
  RF: "reduced fat",
  RNCH: "ranch",
  RND: "round",
  ROTIS: "rotisserie",
  RST: "roast",
  SAUS: "sausage",
  SDLS: "seedless",
  SF: "sugar free",
  SHRD: "shredded",
  SHRED: "shredded",
  SKLS: "skinless",
  SKMD: "skimmed",
  SKNLS: "skinless",
  SLCD: "sliced",
  SLD: "salad",
  SLT: "salt",
  SMKD: "smoked",
  SML: "small",
  SND: "sandwich",
  SPAG: "spaghetti",
  SPCY: "spicy",
  SPK: "sparkling",
  SPKLG: "sparkling",
  STM: "steamed",
  STR: "strawberry",
  STRAW: "strawberry",
  STRAWBS: "strawberries",
  STRW: "strawberry",
  STRWB: "strawberry",
  STRWBRY: "strawberry",
  STWBY: "strawberry",
  SWT: "sweet",
  TABS: "tablets",
  TKY: "turkey",
  TNDR: "tender",
  TNDRS: "tenders",
  TOM: "tomato",
  TORT: "tortilla",
  TRKY: "turkey",
  TURK: "turkey",
  TWL: "towels",
  TWN: "twin",
  UNSL: "unsalted",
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
  WTR: "water",
  WW: "whole wheat",
  YEL: "yellow",
  YGRT: "yogurt",
  YGT: "yogurt",
  YLW: "yellow",
  YOG: "yogurt",
  YOGRT: "yogurt",
  YORKS: "Yorkshire puddings",
  ZUCCH: "zucchini",
  ZUCHINNI: "zucchini",
};

/** Words that mean something else beside each other. Before anything else, the first that fits. */
const PHRASES: [from: RegExp, to: string][] = [
  [/\bCR(?:EA)?M CHE?E?SE?\b/, "cream cheese"],
  [/\bCR(?:EA)?M (?:OF )?CH?I?C?KE?N\b/, "cream of chicken soup"],
  [/\bCR(?:EA)?M (?:OF )?MUSH(?:R\w*)?\b/, "cream of mushroom soup"],
  [/\bCRM OF\b/, "cream of"],
  [/\bICE ?CR(?:EA)?M\b/, "ice cream"],
  [/\bCHI?C?KE?N STR\b/, "chicken strips"],
  [/\bCINN?(?:AMON)? STK\b/, "cinnamon sticks"],
  [/\bCHP(?=(?: SALAD| SLD)? KIT\b)/, "chopped"],
  [/\bFR (?=(?:(?:BRN|BROWN|LG|LRG) )?EGGS?\b)/, "free range "],
  [/\bHD (?=(?:AL\w* )?FOIL\b)/, "heavy duty "],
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
  [/\bPO?RK CHO?PS?\b/, "pork chops"],
  [/\bLEAN (?:BF|BEEF)\b/, "lean ground beef"],
  [/\bSWEET PO\b/, "sweet potato"],
  [/\b(NEW|BABY|SALAD|SWEET|BAKING|ROASTING) POTS\b/, "$1 potatoes"],
  [/\bPOT PIES?\b/, "pot pie"],
  [/\bPEPPERS BELL (GREEN|RED|YELLOW|ORANGE)\b/, "$1 bell peppers"],
  [/\bCUE\b(?= PO?R?TI?O?N)/, "cucumber"],
  [/\bB\/S\b/, "boneless skinless"],
  [/\bHALF ?(?:&|N|AND)? ?HAL?F?\b(?! \p{L}{3})/u, "half and half"],
  [/\bFT(?=(?: \p{L}+)* BANANA)|(?<=\bBANANAS?(?: \p{L}+)*) FT\b/u, " fairtrade"],
  [/\b(E?XTRA|X) SHA?RP\b/, "extra sharp"],
  [/\bSHRP(?= (?:WHT |WHITE |YEL |YELLOW )?CHE?D)/, "sharp"],
  [/\bNTR BTR\b/, "nutter butter"],
  [/\bMIR(?:ACLE)? W(?:H)?I?P\b/, "miracle whip"],
  [/\bNO PULP\b/, "juice no pulp"],
  [/\bPASTA SC\b/, "pasta sauce"],
  [/\bTORT(?:ILLA)? CH(?:I)?PS?\b/, "tortilla chips"],
];

/** Stores' own brands, by the letters their receipts have. They say nothing about the product. */
const OWN =
  /^(?:365 ?WFM|WFM|365|GV|GR(?:EA)?T VALUE|MM|MEMBERS MARK|KS|KIRKLAND(?: SIGNATURE)?|WF|WELLSLEY(?: FARMS)?|BERKLEY JENSEN|BJ|MP|MARKET PANT(?:RY)?|GG|UP ?& ?UP|UPUP|EQ|EQUATE|SIG(?:NATURE)?(?: SEL(?:ECT)?)?|S SEL|LUC(?:ERNE)?|SHV|EST?NT?L|PUBLIX|PBL?X|MEIJER|MJR?|HYV|HY-?VEE|O ORG(?:ANICS)?|SC|SE GROCERS|(?:JS )?TTD|JS|KRO|KROGER|STO|PSST|TJ|TRADER JOES?|SR[BP]B)\s+(?=\S)/;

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
/** The kinds of what is bought by the piece, the pound or the bottle. Not what makes another product: MILK CHOCOLATE. */
const KINDS_OF = new Map(
  `cheese: cheddar mozzarella parmesan provolone swiss american colby jack monterey gouda brie romano asiago feta goat
  italian mexican sharp mild extra white yellow smoked shredded sliced grated
bread: brown white wheat whole potato rye sourdough grain multigrain italian french cinnamon raisin garlic oat wholemeal
sugar: brown white dark light powdered granulated cane
oil: olive avocado canola vegetable coconut sesame extra virgin
pasta: penne rigatoni farfalle spaghetti linguine fettuccine whole wheat
rice: white brown jasmine basmati long grain
milk: whole skim nonfat lactose free organic
eggs: large medium jumbo brown white cage free range organic
beans: black pinto kidney green garbanzo refried
juice: orange apple grape cranberry pineapple tomato
lettuce: romaine iceberg green red leaf
peppers: red green yellow bell`
    .split(/\n(?=\w)/)
    .map(l => [l.split(": ")[0]!, new Set(l.split(": ")[1]!.split(/\s+/))] as const),
);
const many = (w: string) =>
  !MANY.has(w) ? w : w.endsWith("y") ? `${w.slice(0, -1)}ies` : /(?:ch|to|go)$/.test(w) ? `${w}es` : `${w}s`;

/**
 * Words of a house, a wardrobe and a drugstore: said as they are. The product library has only food, and to it PANTS were
 * peanuts and a HAIR DRYER one of Dreyer's.
 */
const HOUSE = new Set(
  `adapter air appliance art baby backpack bag ball balloon band bar basket bath bathtub battery bed bedding belt bench bib
bike bin blanket bleach blender blouse blush board body book boot bottle bow bowl box bra bracelet broom brush bucket bulb
bundle bunny cable calculator camera candle candy card carpet cart case cat chair charcoal charger charm chew christmas clean
cleaner clip clock cloth clothes clothing coat coffee collar comb compact container cord cotton coupon cover crayon crib cup
curtain cushion decor desk detergent dish dispenser dog doll door drawer dress dresser drill drive dryer dust duvet easter
electric engine envelope eraser eye face fan faucet figure file filter fire fitted floor floss flower fluid foil folder food
fork frame fresh game garden gift glass glasses gloves glue gown grill hair halloween hammer hand handle hanger hat headband
heater heavy helmet hoodie hook hose house household ink iron jacket jar jean jeans jersey jewelry kettle key kit kitchen
kitty knife ladder lamp lantern lawn leash legging leggings lid light lighter linen lip liner lipstick litter loafer lock
lotion magazine magnet makeup mask mat matches mattress measure metal mirror mitten mix monitor mop mouse mug nail napkin
necklace needle net nightgown notebook oil outdoor outlet oven oxford pad pail paint pajama pan pans panties pants paper
party patio peeler pen pencil perfume pet phone photo pillow pillowcase pin pipe pitcher plant plastic plate play pliers plug
polish polo pool poster pot powder printer pull pullover pump pumps purse puzzle rack rag rake razor remote ribbon ring robe
rope rubber rug ruler sandal sandals scale scarf scissors screen screw seat set shade shampoo shave shaver sheet shelf shirt
shoe shoes short shorts shovel shower sink skirt sleeper sleeve slipper slippers soap sock socks sofa solar speaker spoon
spray stand staple stapler sticker stool strap string stroller suit sun sunglasses sweater sweatshirt swim switch table tablet
tank tape tea tee thermometer tie tile tire tissue toast toaster toilet tool toothbrush toothpaste top towel toy trap trash
tray tree trick trimmer truck tub tube tumbler umbrella underwear utility vacuum vase vest vitamin wagon wall wallet wash
washer watch wax wet wig window wipe wipes wire women wood wool wrap wreath wrench yarn yoga zipper`.split(/\s+/),
);
const known = new Set(WORDS),
  /** Sizes, counts and a cut's grade. */
  SIZE =
    /^(?:[\d.,/]+(?:X[\d.]+)?|[\d./]*\d ?(?:OZ|FLOZ|Z|LBS?|CT|PK|PC|GAL|QT|PT|L|ML|G|KG|K|IN|FT|EA)|[SX]\d+|OZ|LBS?|CT|PK|PCS?|GAL|QT|EA|EACH|BAG|BOX|LG|MED|SM)\.?$/;

/** What a word is among the words beside it, "" when that isn't sure; and what it may be then. */
type Beside = (short: string) => { word: string; maybe?: string };
/** A word written out: one that is known, one that follows no rule, or the only one it can be short for. */
const kept = new Map<string, string | null>();
function wordOf(t: string, learned?: (short: string) => string, beside?: Beside): string | null {
  const low = t.toLowerCase();
  if (Object.hasOwn(SHORT, t)) {
    // GRN is green, but grain beside ANCIENT, and BLUE is blue before CORN.
    const usual = SHORT[t]!,
      here = t.length > 2 && usual && !usual.includes(" ") ? beside?.(t).word : "";
    return here && oneOf(here) !== oneOf(usual) ? here : usual;
  }
  if (HOUSE.has(low) || low === "on" || low === "dry") return low;
  if (known.has(low) || (low.endsWith("s") && known.has(low.slice(0, -1)))) return low;
  if (/\d/.test(t)) return null;
  const said = learned?.(t);
  // Two letters by themselves are no word, whatever the library has: mostly a store's or a brand's.
  if (t.length < 3) return said && said !== low ? said : null;
  if (said) return said;
  if (!kept.has(t)) {
    const all = [...known].filter(w => shortFor(low, w)),
      // "apple" and "apples" are one word here, and "buttr" is butter before it is butternut.
      first = all.reduce((a, b) => (b.length < a.length ? b : a), all[0] ?? "");
    kept.set(t, first && all.every(w => w.startsWith(first)) ? first : null);
  }
  const only = kept.get(t)!,
    maybe = beside?.(t).maybe;
  return only && maybe && !alike(maybe, only) ? null : only;
}
/** One word, or two of one kind: squeeze and squeezable. */
const alike = (a: string, b: string) => oneOf(a) === oneOf(b) || (a.length > 4 && b.startsWith(a.slice(0, 5)));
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

/**
 * The line's name in words, or "" when too little of it could be read. learned: from the shared list. part: also when
 * most of it stays as printed, if one of its words could be written out.
 */
export function readableName(text: string, learned?: (short: string) => string, beside?: Beside, part = false): string {
  let t = text
    .replace(/^[^\p{L}\p{N}]+/u, "") // Sainsbury's and Tesco mark what is taxed with a star
    .replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2")
    .toUpperCase()
    .replace(/(\p{L}{3,})(\d+(?:CT|LB|OZ|Z|PK|PC|G|KG|ML|CL|L)?)\b/gu, "$1 $2")
    .replace(/,(?=\p{L})/gu, " ")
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
  // POTATO&CHS, GOOD.CULTURE.COTTA, 4CHS
  t = t
    .replace(/(\p{L}{3})&(?=\p{L}{3})/gu, "$1 & ")
    .replace(/(\p{L}{2})\.(?=\p{L}{2})/gu, "$1 ")
    .replace(/(?<![\p{L}\d.])(\d{1,2})(?=\p{L}{3})(?!\d+(?:PK|CT|PC|ROLL|PACK|COUNT)S?\b)/gu, "$1 ");
  const out: string[] = [];
  let odd = 0,
    made = false, // a word that is not on the paper as it is here
    unread = false; // the last one
  for (const w of t.split(/[ /]+/)) {
    if (!w || SIZE.test(w)) continue;
    unread = false;
    if (/\p{Ll}/u.test(w)) out.push(w);
    else {
      const says = wordOf(w, learned, beside) ?? split(w.replace(/^D&W/, ""))?.join(" ");
      unread = says === undefined || says === null;
      if (unread) odd++;
      else if (says && says !== w.toLowerCase()) made = true;
      if (says !== "") out.push(says ?? w.toLowerCase());
    }
  }
  // The first letters of a word that the paper had no room for: POTATO MEDLEY PETITE O
  if (unread && out.length > 2 && text.length > 17 && /^(?!xl)[a-z]{1,2}$/.test(out.at(-1)!)) {
    out.pop();
    odd--;
  }
  const words = out.join(" ").split(" ").filter(Boolean);
  if (!words.length || (odd * 2 > words.length && !(part && made))) return "";
  // TOMATOES GRAPE, PEACHES YELLOW LRG, CHEESE ITALIAN: the product first, then its kind.
  const kinds = [...MANY].some(m => many(m) === words[0]) ? KINDS : KINDS_OF.get(words[0]!);
  if (kinds && words.length > 1 && words.slice(1).every(w => kinds.has(w))) words.push(words.shift()!);
  words.push(many(words.pop()!));
  const name = words.filter((w, i) => w !== words[i - 1]).join(" ");
  return name[0]!.toUpperCase() + name.slice(1);
}

const COMMON = new Set([
  ...known,
  ...HOUSE,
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

// On the lists above because of a product (Granny Smith, Jimmy Dean), and people's names beside anything else
const PEOPLE =
  /\b(?:ANGEL|BEN|BURT|CAMPBELLS?|CANDY|CHERIE?|CLEMENT|COLE(?! ?SLAW)|DAWN|DEAN|DON|JACK(?! (?:CHEESE|CHS|CHZ))|JAMES|JEAN|JIMMY|JO|JOE|LAND|LEE|MARIE|OSCAR|PETER|REED|ROSA|SARA|SCOTT|(?<!GRANNY )SMITH|TOM)\b/;
// A number, a word or more, and a short form of a street or of a grocery word: 123 PARK CT, and 24 BIG ROLLS CT
export const STREET =
  /\b\d{1,6}[A-Z]? (?:[NSEW] )?(?:(?!(?:CT|PK|PACK|LBS?|OZ|COUNT)\b)[A-Z]{3,} ){1,3}(?:CT|CRT|PL|CIR|TER|TERR|(?<!MILKY )WAY|TRL|SQ|LOOP|PLZ|PLAZA|TPKE|PIKE|XING|LN|ALY|ALLEY)\b/;
/**
 * Whether the printed words of a line are a product's alone, so that nobody can be told by what stands beside it: each is
 * a grocery word, a usual short form of one, short for a word of the line's name, a size, or letters without a vowel. A
 * misread receipt can have a customer's name or street on the same line.
 */
export function plainPrinted(text: string, name: string): boolean {
  const up = text.toUpperCase(),
    said = name
      .toUpperCase()
      .split(/[^\p{L}]+/u)
      .filter(w => w.length > 2 && plainWords(w))
      .flatMap(w => [w, w.replace(/(?<=..)E?S$/, ""), w.replace(/(?<=..)S$/, "")]);
  return (
    !PEOPLE.test(up) &&
    !STREET.test(up) &&
    up
      .split(/[^\p{L}\p{N}%]+/u)
      .every(
        w =>
          w.length < 3 ||
          /^\d+[A-Z]{0,4}%?$/.test(w) ||
          /^[^AEIOUY]+$/.test(w) ||
          SIZE.test(w) ||
          Object.hasOwn(SHORT, w) ||
          plainWords(w) ||
          said.some(s => abbreviates(w, s)),
      )
  );
}
