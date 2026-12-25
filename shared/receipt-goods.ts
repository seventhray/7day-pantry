/**
 * Lines of a receipt that are no groceries: clothes, tools, toys, furniture. They start as ignored, since nobody shops
 * for them again and again, and one tap puts them back. A receipt's own headings say which they are where it prints
 * them, and otherwise plain words. What isn't sure stays a product.
 */
import { DEFAULT_SECTIONS, guessSection } from "./sections.ts";

const list = (s: string) => new Set(s.trim().split(/\s+/));

/** Words of headings between the lines ("HEALTH-BEAUTY-COSMETICS"): of what is bought again, and of what isn't. */
const DAILY = list(
    `grocery groceries food produce dairy meat seafood bakery deli frozen drinks beverages snacks health beauty cosmetics
pharmacy cleaning supplies household essentials paper pet pets baby personal care`,
  ),
  LASTING = list(
    `home clothing apparel accessories shoes mens womens men women boys girls kids childrens infant toddler stationery
office seasonal garden center patio toys sporting goods sports entertainment electronics domestics hardware automotive
furniture jewelry luggage books music movies crafts kitchen housewares`,
  );
const wordsOf = (row: string) =>
  row
    .toLowerCase()
    .replace(/'/g, "")
    .split(/[^a-z]+/)
    .filter(Boolean);
/** What the heading of a department says of the lines below it; "" for any other row. */
export function headingOf(row: string): "daily" | "lasting" | "" {
  if (/\d|\p{Ll}/u.test(row)) return "";
  const words = wordsOf(row);
  if (!words.length || words.length > 5 || !words.every(w => DAILY.has(w) || LASTING.has(w) || w === "and")) return "";
  return words.some(w => LASTING.has(w)) && !words.some(w => DAILY.has(w)) ? "lasting" : "daily";
}

/** Things to wear, furnish, mend, write or play with. None is also a word for food, or for what a house uses up. */
const THINGS = new RegExp(
  `\\b(?:${`jeans? pants? tees? leggings? hoodies? sweaters? sweatshirts? sweatpants pullovers? cardigans? t-?shirts? shirts? blouses?
skirts? jackets? raincoats? socks? underwear panties boxers pajamas? nightgowns? bathrobes? sandals? sneakers shoes?
slippers? beanies? mittens swimsuits? bikinis? tights shorts purses? wallets? handbags? backpacks? luggage suitcases?
umbrellas? sunglasses necklaces? bracelets? earrings? jewelry duvets? comforters? quilts? pillows? pillowcases? blankets?
bedding mattress(?:es)? curtains? rugs? lamps? lanterns? vases? furniture sofas? bookcases? dressers? washcloths? toasters?
blenders? coffeemakers? cookware bakeware tumblers? drills? hammers? screwdrivers? wrench(?:es)? pliers ladders? flashlights?
chargers? headphones earbuds laptops? printers? keyboards? cameras? vacuums? dvds? xbox nintendo toys? puzzles? dolls? legos?
playsets? footballs? basketballs? bicycles? bikes? notebooks? pencils? crayons? staplers? envelopes? paperbacks? magazines?
strollers? cribs? lawnmowers? mulch sheet_sets? tank_tops? dress_shirts? sports_bras? bath_mats? bath_towels?
beach_towels? shower_curtains? fry(?:ing)?_pans? dutch_ovens? coffee_makers? air_fryers? dinner_plates? utility_tubs?
storage_bins? tape_measures? extension_cords? (?:solar|string|xmas|christmas)_lights? hair_dryers? curling_irons?
phone_cases? video_games? board_games? playing_cards? paper_clips? paper_pads? index_cards? copy_paper
(?:birthday|greeting)_cards? gift_(?:wrap|bags?) wrapping_paper garden_hoses? potting_soil motor_oil transm(?:ission)?_fluid
wiper_blades? car_seats?`
    .split(/\s+/)
    .map(w => w.replaceAll("_", "[ -]"))
    .join("|")})\\b`,
  "i",
);
/** Used up in a house, all the same (vacuum bags, a cat's toys), or eaten: toaster pastries, a skirt steak. */
const USED_UP =
    /\b(?:bags?|refills?|filters?|batter(?:y|ies)|cleaner|detergent|polish|wipes?|training|disposable|dogs?|cats?|kitty|puppy|chew|pastr\w+|cereals?|candy|candies|cak\w*|cook\w*|cooked|chocolate\w*|steaks?|gum\w*|flavor\w*|seasoning|sauce|snacks?|kit|arm ?(?:&|and|n)? ?hammer|cheese\w*|sugar|waffles?|bread)\b/i,
  EATEN = new Set(DEFAULT_SECTIONS.slice(0, DEFAULT_SECTIONS.indexOf("Household")));
const eaten = (name: string) => USED_UP.test(name) || EATEN.has(guessSection(name));

/** Whether a line is something bought once: by its words as printed and as read, and the heading it stands under. */
export function boughtOnce(text: string, name: string, heading: "daily" | "lasting" | "" = ""): boolean {
  if (heading === "daily") return false;
  if (THINGS.test(text) || THINGS.test(name)) return !eaten(text) && !eaten(name);
  return heading === "lasting" && !guessSection(name) && !guessSection(text);
}
