// What a cup and one of a food weigh, in grams, for the cost of an ingredient that is measured one way and sold another:
// two onions by the pound, a cup of flour from a five-pound bag. The weights are those of the USDA's FoodData Central
// (SR Legacy, in the public domain), under the number of each food there. A cup known by its spoons is 16 tablespoons
// or 48 teaspoons, a head of garlic ten cloves, and one of a juice what a fruit gives. Peel and bone are left out, so what is bought weighs a little more.

import { atOdds, folded, wordsIn } from "./letters.ts";
import { forSpeech, headOf, speech, type Speech } from "./speech.ts";

export type Food = {
  /** What it is called. The last word says what it is. */ names: string[];
  /** Its number in FoodData Central. */ id: number;
  /** Grams in a cup; 0: not known. */ cup: number;
  /** Grams in one, of medium size; 0: not counted. */ one: number;
  /** Grams in a slice, stalk, head, bunch, clove, stick or packet, where that is not one. */ part?: Record<
    string,
    number
  >;
  /** Sold one by one: a price with no size is for one. */ loose?: boolean;
  /** Poured: the "oz" on its package are fluid ounces. */ liquid?: boolean;
  /** Other foods of the same kind may stand for it: "roma tomatoes" for a household's Tomatoes. */ kin?: string;
  /** The cup is dry, and about three times as much once cooked. */ grows?: boolean;
};
type More = Omit<Food, "names" | "id" | "cup" | "one">;
const f = (names: string, id: number, cup: number, one = 0, more: More = {}): Food => ({
  names: names.split("|"),
  id,
  cup,
  one,
  ...more,
});
const LOOSE: More = { loose: true },
  GROWS: More = { grows: true },
  LIQUID: More = { liquid: true };

export const FOODS: Food[] = [
  // Vegetables
  f("onion|yellow onion|red onion|white onion|sweet onion", 170000, 160, 110, { loose: true, part: { slice: 14 } }),
  f("green onion|scallion|spring onion", 170005, 100, 15),
  f("shallot", 170499, 160),
  f("leek", 169246, 89, 89, LOOSE),
  f("garlic", 169230, 136, 3, { part: { clove: 3, head: 30 } }),
  f("ginger|ginger root", 169231, 96),
  f("tomato", 170457, 180, 123, { part: { slice: 20 }, kin: "tomato" }),
  f("roma tomato|plum tomato|italian tomato", 170457, 180, 62, { kin: "tomato" }),
  f("cherry tomato|grape tomato", 170457, 149, 17, { kin: "tomato" }),
  f("sun dried tomato", 168567, 54, 2),
  f("tomatillo", 168566, 132, 34),
  f("potato|yukon gold potato|gold potato|red potato", 170026, 150, 213, { kin: "potato" }),
  f("russet potato|baking potato", 170027, 150, 213, { kin: "potato" }),
  f("sweet potato|yam", 168482, 133, 130, LOOSE),
  f("carrot", 170393, 128, 61, { kin: "carrot" }),
  f("baby carrot", 168568, 0, 10, { kin: "carrot" }),
  f("celery", 169988, 101, 40, { part: { stalk: 40 } }),
  f("cucumber", 168409, 104, 301, LOOSE),
  f("bell pepper|green pepper|green bell pepper", 170427, 149, 119, { ...LOOSE, kin: "sweet pepper" }),
  f("red pepper|red bell pepper|yellow pepper|orange pepper", 170108, 149, 119, { ...LOOSE, kin: "sweet pepper" }),
  f("jalapeno|jalapeno pepper", 168576, 90, 14, { kin: "chili" }),
  f("chili pepper|chile pepper|green chili|green chile|red chili|red chile|chili|chile|thai chili", 170497, 150, 45, {
    kin: "chili",
  }),
  f("serrano|serrano pepper", 169395, 105, 6.1, { kin: "chili" }),
  f("spinach|baby spinach", 168462, 30, 0, { part: { bunch: 340 } }),
  f("kale", 168421, 21),
  f("arugula", 169387, 20),
  f("lettuce|iceberg lettuce", 169248, 72, 539, { loose: true, part: { head: 539 }, kin: "lettuce" }),
  f("romaine|romaine lettuce", 169247, 47, 626, { loose: true, part: { head: 626 }, kin: "lettuce" }),
  f("leaf lettuce|butter lettuce", 169249, 36, 360, { loose: true, part: { head: 360 }, kin: "lettuce" }),
  f("cabbage|green cabbage", 169975, 89, 908, { loose: true, part: { head: 908 }, kin: "cabbage" }),
  f("red cabbage|purple cabbage", 169977, 89, 839, { loose: true, part: { head: 839 }, kin: "cabbage" }),
  f("napa cabbage|chinese cabbage", 169979, 76, 0, { kin: "cabbage" }),
  f("bok choy|pak choi", 170390, 70, 840, { part: { head: 840 } }),
  f("broccoli", 170379, 91, 608, { part: { bunch: 608, head: 608, stalk: 151 } }),
  f("cauliflower", 169986, 107, 588, { loose: true, part: { head: 588 } }),
  f("zucchini|summer squash|yellow squash|courgette", 169291, 124, 196),
  f("butternut squash", 169295, 140, 0, LOOSE),
  f("acorn squash", 168472, 140, 431, LOOSE),
  f("spaghetti squash", 169298, 101, 0, LOOSE),
  f("eggplant|aubergine", 169228, 82, 548, LOOSE),
  f("mushroom|white mushroom|button mushroom|cremini mushroom|baby bella mushroom", 169251, 70, 18, {
    kin: "mushroom",
  }),
  f("portobello mushroom|portabella mushroom", 169255, 86, 84, { kin: "mushroom" }),
  f("asparagus", 168389, 134, 16, { part: { spear: 16 } }),
  f("green bean|string bean", 169961, 100, 5.5),
  f("pea|green pea", 170419, 145, 0, { kin: "pea" }),
  f("frozen pea", 170016, 134, 0, { kin: "pea" }),
  f("corn|sweet corn|corn cob|corn on cob", 169998, 145, 102, { kin: "corn" }),
  f("corn kernel|frozen corn", 168398, 136, 0, { kin: "corn" }),
  f("beet", 169145, 136, 82),
  f("radish", 169276, 116, 4.5),
  f("turnip", 170465, 130, 122),
  f("parsnip", 170417, 133),
  f("brussels sprout|brussel sprout", 170383, 88, 19),
  f("okra", 169260, 100),
  f("fennel|fennel bulb", 169385, 87, 234, LOOSE),
  f("artichoke", 169205, 0, 128, LOOSE),
  f("radicchio", 168564, 40),
  // Fruit
  f("banana", 173944, 150, 118, LOOSE),
  f("apple|granny smith apple|green apple", 171688, 125, 182, LOOSE),
  f("orange|navel orange", 169097, 180, 131, { ...LOOSE, kin: "orange" }),
  f("lemon", 167746, 212, 84, { ...LOOSE, kin: "lemon" }),
  f("lemon juice", 167747, 244, 48, { ...LIQUID, kin: "lemon" }),
  f("lime", 168155, 0, 67, { ...LOOSE, kin: "lime" }),
  f("lime juice", 168156, 242, 44, { ...LIQUID, kin: "lime" }),
  f("orange juice", 169098, 248, 86, { ...LIQUID, kin: "orange" }),
  f("grapefruit", 173033, 230, 256, LOOSE),
  f("avocado", 171705, 150, 201, LOOSE),
  f("mango", 169910, 165, 336, LOOSE),
  f("pineapple", 169124, 165, 905, LOOSE),
  f("watermelon", 167765, 152, 4518, LOOSE),
  f("pear", 169118, 161, 178, LOOSE),
  f("peach", 169928, 154, 150, LOOSE),
  f("nectarine", 169914, 143, 142, LOOSE),
  f("plum", 169949, 165, 66, LOOSE),
  f("apricot", 171697, 165, 35),
  f("kiwi|kiwifruit", 168153, 180, 69, LOOSE),
  f("strawberry", 167762, 166, 12),
  f("blueberry", 171711, 148),
  f("raspberry", 167755, 123),
  f("grape|red grape|green grape", 174683, 151),
  f("cherry", 171719, 154, 8.2),
  f("cranberry", 171722, 100, 0, { kin: "cranberry" }),
  f("dried cranberry|craisin", 171723, 160, 0, { kin: "cranberry" }),
  f("raisin", 168165, 145),
  f("date|medjool date", 168191, 0, 24),
  // Herbs
  f("cilantro|coriander leaf|fresh coriander", 169997, 16),
  f("parsley|flat leaf parsley|italian parsley", 170416, 60, 0, { kin: "parsley" }),
  f("basil|fresh basil", 172232, 24, 0.5, { kin: "basil" }),
  f("mint|fresh mint", 173475, 91.2),
  f("dill|fresh dill", 172233, 8.9, 0, { kin: "dill" }),
  f("chive", 169994, 48),
  f("fresh thyme", 173470, 38.4, 0, { kin: "thyme" }),
  f("fresh rosemary", 173473, 27.2, 0, { kin: "rosemary" }),
  // Meat, fish and eggs
  f("chicken breast", 171077, 0, 272, { kin: "chicken" }),
  f("chicken thigh", 172385, 0, 193, { kin: "chicken" }),
  f("chicken drumstick|chicken leg", 172373, 0, 133, { kin: "chicken" }),
  f("chicken wing", 172390, 0, 107, { kin: "chicken" }),
  f("chicken|whole chicken", 171054, 140, 0, { kin: "chicken" }),
  f("bacon", 168277, 0, 28, { part: { slice: 28, strip: 28 } }),
  f("ham", 167872, 140),
  f("pork chop", 167829, 0, 178),
  f("pork tenderloin", 168312, 0, 505),
  f("hot dog|frankfurter", 173862, 0, 49),
  f("pepperoni", 174575, 0, 2, { part: { slice: 2 } }),
  f("salmon|salmon fillet", 175167, 0, 198),
  f("cod|cod fillet", 171955, 0, 231),
  f("tilapia|tilapia fillet", 175176, 0, 116),
  f("shrimp|prawn", 174210, 0, 7),
  f("anchovy|anchovy fillet", 174183, 0, 4),
  f("egg", 171287, 243, 50),
  // Milk and cheese
  f("butter|unsalted butter|salted butter", 173410, 227, 0, { part: { stick: 113 } }),
  f("margarine", 171018, 225.6, 0, { part: { stick: 113 } }),
  f("milk", 171265, 244, 0, LIQUID),
  f("heavy cream|whipping cream|heavy whipping cream|cream|double cream", 170859, 238, 0, { ...LIQUID, kin: "cream" }),
  f("half half", 171255, 242, 0, { ...LIQUID, kin: "cream" }),
  f("sour cream", 171257, 230),
  f("buttermilk", 170874, 245, 0, LIQUID),
  f("evaporated milk", 171276, 252),
  f("condensed milk", 171275, 306),
  f("cream cheese", 173418, 232),
  f("cheddar|cheddar cheese|cheese|shredded cheese|sharp cheddar", 173414, 113, 28, {
    part: { slice: 28 },
    kin: "cheese",
  }),
  f("mozzarella|mozzarella cheese", 170845, 112, 28.3, { part: { slice: 28.3 }, kin: "cheese" }),
  f("parmesan|parmesan cheese|parmigiano reggiano", 171247, 100, 0, { kin: "cheese" }),
  f("monterey jack|monterey jack cheese|jack cheese|mexican blend cheese", 170844, 113, 28, {
    part: { slice: 28 },
    kin: "cheese",
  }),
  f("swiss cheese|gruyere|gruyere cheese", 171251, 108, 28, { part: { slice: 28 }, kin: "cheese" }),
  f("provolone|provolone cheese", 170850, 132, 28, { part: { slice: 28 }, kin: "cheese" }),
  f("feta|feta cheese", 173420, 150),
  f("blue cheese", 172175, 135),
  f("cotija|cotija cheese|queso fresco", 172201, 132),
  f("ricotta|ricotta cheese", 170851, 246),
  f("cottage cheese", 172179, 225),
  f("ice cream", 167573, 214),
  // Baking
  f("flour|all purpose flour|plain flour|self rising flour", 168894, 125, 0, { kin: "flour" }),
  f("bread flour", 168896, 137, 0, { kin: "flour" }),
  f("cake flour", 169723, 137, 0, { kin: "flour" }),
  f("wheat flour", 168893, 120, 0, { kin: "flour" }),
  f("rice flour", 169714, 158),
  f("cornstarch|corn starch|cornflour", 169698, 128),
  f("cornmeal|corn meal", 168867, 157),
  f("sugar|granulated sugar|white sugar|cane sugar", 169655, 200),
  f("brown sugar", 168833, 220),
  f("powdered sugar|confectioner sugar|icing sugar", 169656, 120),
  f("honey", 169640, 339),
  f("maple syrup", 169661, 315, 0, LIQUID),
  f("corn syrup", 168837, 341),
  f("molasses", 168820, 337),
  f("agave|agave nectar|agave syrup", 170277, 220),
  f("baking soda", 175040, 220.8),
  f("baking powder", 172803, 220.8),
  f("yeast|active dry yeast|instant yeast", 175043, 192, 7.2, { part: { pack: 7.2 } }),
  f("cocoa|cocoa powder", 169593, 86),
  f("chocolate chip", 167976, 168),
  f("vanilla|vanilla extract", 173471, 208, 0, LIQUID),
  f("gelatin", 169599, 112, 7, { part: { pack: 7 } }),
  f("marshmallow", 167995, 50, 7.2),
  // Grains, pasta and bread
  f("rice|white rice|long grain rice|jasmine rice|basmati rice|basmati", 168877, 185, 0, { ...GROWS, kin: "rice" }),
  f("brown rice", 169703, 185, 0, { ...GROWS, kin: "rice" }),
  f("quinoa", 168874, 170, 0, GROWS),
  f("couscous", 169699, 173, 0, GROWS),
  f("bulgur", 170688, 140, 0, GROWS),
  f("barley|pearl barley", 170284, 200, 0, GROWS),
  f("oat|rolled oat|quick oat|oatmeal", 173904, 81),
  f("pasta|macaroni|elbow macaroni|penne|ziti|rigatoni", 169736, 95, 0, { ...GROWS, kin: "pasta" }),
  f("egg noodle", 169731, 38, 0, { ...GROWS, kin: "pasta" }),
  f("bread|white bread|sandwich bread|sourdough bread", 174924, 45, 29, { part: { slice: 29 }, kin: "bread" }),
  f("whole wheat bread|wheat bread", 172688, 0, 32, { part: { slice: 32 }, kin: "bread" }),
  f("corn tortilla", 173241, 0, 26, { kin: "tortilla" }),
  f("tortilla|flour tortilla", 175037, 0, 48, { kin: "tortilla" }),
  f("hamburger bun|hot dog bun|burger bun|bun", 172797, 0, 43),
  f("graham cracker", 174957, 84, 15),
  // Beans
  f("black bean", 175238, 240, 0, { kin: "black bean" }),
  f("kidney bean|red bean|pinto bean|cannellini bean|white bean|navy bean|great northern bean", 173741, 256),
  f("chickpea|garbanzo bean|garbanzo", 175206, 240),
  f("dried black bean|dry black bean", 173734, 194, 0, { ...GROWS, kin: "black bean" }),
  f("lentil", 172420, 192, 0, GROWS),
  // From a can, jar or bottle
  f("tomato paste", 170459, 262),
  f("tomato sauce|marinara|marinara sauce|pasta sauce|spaghetti sauce", 170054, 245),
  f("tomato puree", 170460, 250),
  f("canned tomato|diced tomato|crushed tomato|stewed tomato", 170051, 240, 0, { kin: "tomato" }),
  f("pumpkin puree|canned pumpkin|pumpkin", 168450, 245),
  f("chicken broth|chicken stock|broth|stock|bone broth", 174536, 249, 0, { ...LIQUID, kin: "broth" }),
  f("vegetable broth|vegetable stock", 171583, 221, 0, { ...LIQUID, kin: "broth" }),
  f("beef broth|beef stock", 171538, 240, 0, { ...LIQUID, kin: "broth" }),
  f("coconut milk|coconut cream", 170173, 226, 0, LIQUID),
  f("salsa", 174524, 259),
  f("barbecue sauce|bbq sauce", 171827, 280),
  f("soy sauce|tamari", 174277, 255, 0, LIQUID),
  f("worcestershire sauce|worcestershire", 171610, 275, 0, LIQUID),
  f("fish sauce", 174531, 288, 0, LIQUID),
  f("hoisin sauce|hoisin", 172886, 256),
  f("oyster sauce", 174529, 288),
  f("sriracha|hot sauce|chili sauce", 171186, 312),
  f("ketchup|catsup", 168556, 240),
  f("mustard|dijon mustard|yellow mustard", 172234, 249),
  f("mayonnaise|mayo", 171009, 220),
  f("vinegar|cider vinegar|apple cider vinegar|white vinegar|rice vinegar|wine vinegar", 173469, 239, 0, {
    ...LIQUID,
    kin: "vinegar",
  }),
  f("balsamic vinegar", 172241, 255, 0, { ...LIQUID, kin: "vinegar" }),
  f("jam|preserves|jelly|marmalade", 169641, 320),
  f("applesauce|apple sauce", 171695, 244),
  f("peanut butter|almond butter", 172470, 258),
  f("tahini", 168604, 240),
  f("olive|black olive|kalamata olive", 169094, 134.4, 4.4),
  f("caper", 172238, 137.6),
  f("dill pickle|pickle", 168558, 143, 135),
  f("sauerkraut", 169279, 142),
  f("tofu|firm tofu|extra firm tofu", 172475, 252, 324, { part: { block: 324 } }),
  // Oils
  f("olive oil", 171413, 216, 0, { ...LIQUID, kin: "oil" }),
  f("oil|vegetable oil|canola oil|avocado oil|sunflower oil|peanut oil", 172336, 218, 0, { ...LIQUID, kin: "oil" }),
  f("coconut oil", 171412, 218, 0, LIQUID),
  f("sesame oil", 171016, 218, 0, LIQUID),
  f("shortening", 173584, 205),
  f("lard", 171401, 205),
  // Nuts and seeds
  f("almond", 170567, 143, 1.2, { kin: "almond" }),
  f("sliced almond", 170567, 92, 0, { kin: "almond" }),
  f("walnut", 170187, 117),
  f("pecan", 170182, 109),
  f("peanut", 173806, 146, 1),
  f("pine nut", 170591, 135),
  f("pistachio", 170184, 123, 0.7),
  f("shredded coconut|coconut flake|coconut", 168586, 93),
  f("sesame seed", 170150, 144),
  f("sunflower seed", 170562, 140),
  f("pumpkin seed|pepita", 170556, 129),
  f("flax seed|flaxseed", 169414, 168),
  // Spices
  f("salt|kosher salt|sea salt|table salt", 173468, 292),
  f("pepper|black pepper", 170931, 110.4),
  f("cinnamon", 171320, 124.8),
  f("cumin|cumin seed", 170923, 100.8),
  f("paprika|smoked paprika", 171329, 110.4),
  f("chili powder|chile powder|chilli powder", 171319, 129.6),
  f("garlic powder|granulated garlic", 171325, 148.8),
  f("onion powder", 171327, 115.2),
  f("oregano|dried oregano", 171328, 48),
  f("turmeric|turmeric powder", 172231, 144),
  f("ground ginger|ginger powder|powdered ginger", 170926, 86.4),
  f("coriander|coriander seed|coriander powder", 170922, 86.4),
  f("nutmeg", 171326, 105.6),
  f("ground clove", 171321, 100.8),
  f("thyme|dried thyme", 170938, 48, 0, { kin: "thyme" }),
  f("rosemary|dried rosemary", 171333, 57.6, 0, { kin: "rosemary" }),
  f("dried basil", 171317, 33.6, 0, { kin: "basil" }),
  f("curry powder", 170924, 96),
  f("cayenne|cayenne pepper|red pepper flake|pepper flake|chili flake", 170932, 86.4),
  f("cardamom", 170919, 96),
  f("mustard seed|mustard powder|dry mustard", 170929, 96),
  f("fennel seed", 171323, 96),
  f("dried parsley", 170930, 24, 0, { kin: "parsley" }),
  f("bay leaf", 170917, 28.8),
  f("allspice", 171315, 91.2),
  f("poppy seed", 171330, 134.4),
  f("dried dill|dill weed", 171322, 48, 0, { kin: "dill" }),
  f("sage|ground sage", 170935, 33.6),
];

// ---- which food it is

/** One of it, near enough to compare by: "tomatoes" is "tomato". */
export const singular = (w: string): string => (speech ? ownSingular(speech, w) : englishSingular(w));
function ownSingular(s: Speech, w: string) {
  for (const [from, to] of s.ends) {
    const one = w.replace(new RegExp(`${from}$`, "u"), to);
    if (one !== w && one.length > 1) return one;
  }
  return w;
}
const englishSingular = (w: string) =>
  w.length > 3 && /ies$/.test(w)
    ? w.slice(0, -3) + "y"
    : w.length > 3 && /(oes|ches|shes|sses|xes)$/.test(w)
      ? w.slice(0, -2)
      : w.length > 2 && /s$/.test(w) && !/ss$/.test(w)
        ? w.slice(0, -1)
        : w;
const SMALL = new Set(["of", "and", "the", "a", "an"]);
const wordsOf = (s: string) =>
  wordsIn(folded(s))
    .filter(w => !SMALL.has(w))
    .map(w => singular(w).replace(/^(lea|hal|loa)ve$/, "$1f"));
const BY_LAST = new Map<string, { words: string[]; food: Food }[]>();
for (const food of FOODS)
  for (const name of food.names) {
    const words = wordsOf(name),
      last = words[words.length - 1]!;
    BY_LAST.set(last, [...(BY_LAST.get(last) ?? []), { words, food }]);
  }
/** Said after a food's name without making it another food: "garlic cloves", "broccoli florets", "onion, chopped". */
const AFTER =
  /^(?:clove|leaf|stalk|floret|half|piece|strip|cube|slice|wedge|sprig|head|bulb|root|ear|chunk|bunch|cut|into|inch|small|medium|large|fresh|thick|thin|each|about|\d+|(?!seed$|red$)\p{L}+ed|\p{L}+ly)$/u;
/** The food a name says: the one whose words are all in it and whose last word is its last, the longest such. */
export function foodOf(name: string): Food | undefined {
  const words = wordsOf(name);
  for (; words.length; words.pop()) {
    const last = words[words.length - 1]!;
    let best: { words: string[]; food: Food } | undefined;
    for (const f of BY_LAST.get(last) ?? [])
      if (f.words.length > (best?.words.length ?? 0) && f.words.every(w => words.includes(w))) best = f;
    if (best) return best.food;
    if (!AFTER.test(last)) return undefined;
  }
  return undefined;
}
/** The words that say what a thing is, by the end they stand at. */
export const headsOf = (words: string[], head: ReturnType<typeof headOf>): string[] =>
  (head === "first" ? [words[0]] : head === "either" ? [words[0], words.at(-1)] : [words.at(-1)]).filter(
    (w): w is string => !!w,
  );
const parts = (name: string) => [name, ...(/\bor\b|\//i.test(name) ? name.split(/\s+or\s+|\//i) : [])];
/** Another thing made of what comes before it: "tomato soup" is no tomato. */
const MADE = new Set(
  "soup sauce chip powder bouillon sausage seasoning salad cracker crumb cookie cake mix dressing spread pie syrup extract jam jelly paste puree".split(
    " ",
  ),
);
/** The foods whose names are several words in the language in use: "pomme de terre" is no apple. */
const LONG = forSpeech(s =>
  Object.values(s?.sections ?? {})
    .flatMap(list => list.split(","))
    .map(n => ` ${wordsOf(n).join(" ")} `)
    .filter(n => n.trim().includes(" "))
    .sort((a, b) => b.length - a.length),
);
const longIn = (name: string) => {
  const words = ` ${wordsOf(name).join(" ")} `;
  return LONG().find(n => words.includes(n)) ?? "";
};
/** Whether one of the names is such a food and the other isn't. */
export const longApart = (a: string, b: string) => longIn(a) !== longIn(b);
/**
 * Whether an ingredient can be that item, going by the foods their names say: roma tomatoes can be Tomatoes, flour
 * tortillas can't be Flour. With "or" between two foods, either will do.
 */
export function sameKind(ingredient: string, item: string): boolean {
  if (atOdds(ingredient, item)) return false;
  const is = foodOf(item),
    those = parts(ingredient).map(foodOf),
    words = wordsOf(ingredient),
    last = words.at(-1) ?? "",
    head = headOf(ingredient);
  // By the word that says what it is: "salsa de tomate" is no tomato, and a black bean is a bean. Foods with English
  // names are known, also on a device in a language the app doesn't have.
  if (longApart(ingredient, item)) return false;
  if (head && (speech || !(is && those[0]))) return headsOf(words, head).some(w => wordsOf(item).includes(w));
  if (is && those[0]) return those.some(f => !!f && (f === is || (!!f.kin && f.kin === is.kin)));
  return !MADE.has(last) || wordsOf(item).includes(last);
}
