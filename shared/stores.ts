// The kinds of store the list knows, shared by the module (product lookups) and the app (search links).
// A product page is told from a search or category page by its address.
// pagePrice: the store's product pages answer a plain request with their price in them, so the server
// reads the price once when someone picks or pastes a product there. Walmart shows a bot check and BJ's refuses.
export type StoreKind = { label: string; domain: string; search: string; product: RegExp | null; pagePrice?: boolean };
export const STORE_KINDS: Record<string, StoreKind> = {
  walmart: {
    label: "Walmart",
    domain: "walmart.com",
    search: "https://www.walmart.com/search?q=",
    product: /walmart\.com\/ip\//,
  },
  samsclub: {
    label: "Sam's Club",
    domain: "samsclub.com",
    search: "https://www.samsclub.com/s/",
    product: /samsclub\.com\/ip\//,
    pagePrice: true,
  },
  bjs: { label: "BJ's", domain: "bjs.com", search: "https://www.bjs.com/search/", product: /bjs\.com\/product\// },
  aldi: {
    label: "Aldi",
    domain: "aldi.us",
    search: "https://www.aldi.us/store/aldi/s?k=",
    product: /aldi\.us\/(store\/aldi\/products\/|store\/items\/item_|product\/)/,
  },
  amazon: {
    label: "Amazon",
    domain: "amazon.com",
    search: "https://www.amazon.com/s?k=",
    product: /amazon\.com\/(?:[^/]+\/)?(?:dp|gp\/product)\//,
    pagePrice: true,
  },
  other: { label: "Other store", domain: "", search: "", product: null },
};
export const kindOf = (k: string) => STORE_KINDS[k] ?? STORE_KINDS.other;

/**
 * Any store: a store is a name and, if it has one, a website. site is the website's domain; search is the address of
 * its own search page, with %s where the words go, when someone has given it. Stores of a kind above have both built
 * in.
 */
export type StoreSite = { kind: string; site?: string; search?: string };
/**
 * The domain in what someone typed or pasted ("https://www.wegmans.com/shop" is wegmans.com), or "" when there is none.
 */
export function siteOf(text: string): string {
  const t = String(text ?? "")
    .trim()
    .toLowerCase()
    .replace(/^[a-z]+:\/\//, "")
    .replace(/^www\./, "")
    .split(/[/?#\s:]/)[0];
  return t.length <= 80 && /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,24}$/.test(t) ? t : "";
}
export const inSite = (host: string, site: string) => !!site && (host === site || host.endsWith("." + site));
/** The short links a store's own Share button gives, by the website they open. */
const SHORT: Record<string, string> = { "a.co": "amazon.com", "amzn.to": "amazon.com", "amzn.com": "amazon.com" };
/** The website a link leads to: "amazon.com" for "https://a.co/d/3xYz9" too, "" for no link. */
export const siteOfLink = (url: string) => {
  const site = siteOf(url);
  return SHORT[site] ?? site;
};
/** The kind above that a website is, or "other". */
export const kindOfSite = (site: string) =>
  Object.keys(STORE_KINDS).find(k => inSite(site, STORE_KINDS[k].domain)) ?? "other";
export const domainOf = (s: StoreSite) => kindOf(s.kind).domain || s.site || "";
/** A search page's address usable for any words: https, on the store's own website, with one %s. */
export function goodSearch(search: string, site: string): boolean {
  if (search.length > 300 || search.split("%s").length !== 2) return false;
  // By pattern, not new URL: the database's module has no URL. The host ends at the first / ? or #, and holds no @,
  // port or %s.
  const host = search.match(/^https:\/\/([a-z0-9.-]+)[/?#]/i)?.[1].toLowerCase() ?? "";
  return inSite(host, site) && !/[\s\\<>"]/.test(search);
}
/**
 * The address of a search for word, made into one for any words: "…/search?q=milk" is "…/search?q=%s". "" when word is
 * not in it.
 */
export function learnSearch(address: string, word = "milk"): string {
  const t = address.trim(),
    at = t.toLowerCase().lastIndexOf(word),
    from = t.indexOf("/", 8);
  return at > from && from > 0 ? t.slice(0, at) + "%s" + t.slice(at + word.length) : "";
}
/**
 * A search for words at a store's website: its own search page, else a web search of that site alone. "" without a
 * website.
 */
export function searchLink(s: StoreSite, words: string): string {
  const k = kindOf(s.kind),
    q = encodeURIComponent(words);
  if (k.search) return k.search + q;
  const own = s.search || KNOWN_STORES.find(x => x[1] === s.site)?.[2] || "";
  if (s.site && own && goodSearch(own, s.site)) return own.replace("%s", q);
  return s.site ? `https://duckduckgo.com/?q=${encodeURIComponent(`site:${s.site} ${words}`)}` : "";
}
/**
 * Whether the server may try a product page's price: any store's but those known to turn tools away. Read once, on a
 * paste or pick.
 */
export function readsPrice(url: string): boolean {
  try {
    const u = new URL(url),
      site = siteOfLink(url),
      short = !inSite(u.hostname, site),
      k = STORE_KINDS[kindOfSite(site)];
    return u.protocol === "https:" && (!k.domain || (!!k.pagePrice && (short || !!k.product?.test(url))));
  } catch {
    return false;
  }
}
/**
 * The product's number at its store, from its link: "730623278" for ".../ip/730623278", "" when there is none. It finds
 * the product's name where neither the link nor its page tells it.
 */
export function numberInLink(url: string): string {
  try {
    const path = new URL(url).pathname;
    return (
      path.match(/\/(?:dp|gp\/product)\/([A-Z0-9]{10})(?![A-Z0-9])/i)?.[1] ??
      path.match(/(?<![A-Za-z0-9])\d{6,14}(?![A-Za-z0-9])/g)?.slice(-1)[0] ??
      ""
    );
  } catch {
    return "";
  }
}
/**
 * Whether a page found at a website is likely a product's, by its address: 2 surely, 1 maybe, 0 no (a search, a
 * category, help).
 */
export function productPage(url: string): 0 | 1 | 2 {
  let p = "";
  try {
    p = new URL(url).pathname.toLowerCase();
  } catch {
    return 0;
  }
  if (
    p.length < 4 ||
    /\/(search|s|c|cat|category|categories|collections?|aisles?|departments?|browse|shop-all|recipes?|blog|articles?|news|stores?-?(locator|directory|finder)?|locations?|help|faq|about|careers|jobs|contact|weekly-?ad|coupons?|deals|brands?|account|login|cart|privacy|terms)(\/[^/]*)?\/?$/.test(
      p,
    )
  )
    return 0;
  if (
    /\/(p|ip|dp|pd|product|products|product-detail|item|items|prod|sku)\//.test(p) ||
    /\d{5,}/.test(p) ||
    /\.p(\.|\/|$)/.test(p)
  )
    return 2;
  return /[a-z]+-[a-z]+/.test(p) ? 1 : 0;
}

/**
 * Stores suggested as a name is typed: name, website, and its search page when that answered a plain request (the
 * others refused or were not found, and use the web search until someone gives theirs).
 */
export const KNOWN_STORES: [name: string, site: string, search?: string][] = [
  ["Aldi", "aldi.us"],
  ["Walmart", "walmart.com"],
  ["Sam's Club", "samsclub.com"],
  ["BJ's", "bjs.com"],
  ["Amazon", "amazon.com"],
  ["Target", "target.com", "https://www.target.com/s?searchTerm=%s"],
  ["Costco", "costco.com", "https://www.costco.com/s?keyword=%s"],
  ["Kroger", "kroger.com"],
  ["Publix", "publix.com", "https://www.publix.com/search?searchTerm=%s"],
  ["Safeway", "safeway.com", "https://www.safeway.com/shop/search-results.html?q=%s"],
  ["Albertsons", "albertsons.com", "https://www.albertsons.com/shop/search-results.html?q=%s"],
  ["H-E-B", "heb.com", "https://www.heb.com/search?q=%s"],
  ["Whole Foods", "wholefoodsmarket.com", "https://www.wholefoodsmarket.com/grocery/search?k=%s"],
  ["Trader Joe's", "traderjoes.com"],
  ["Wegmans", "wegmans.com", "https://www.wegmans.com/shop/search?query=%s"],
  ["Meijer", "meijer.com"],
  ["Food Lion", "foodlion.com"],
  ["Giant Food", "giantfood.com"],
  ["Giant Eagle", "gianteagle.com"],
  ["Stop & Shop", "stopandshop.com"],
  ["ShopRite", "shoprite.com"],
  ["Hannaford", "hannaford.com"],
  ["Harris Teeter", "harristeeter.com"],
  ["Lidl", "lidl.com"],
  ["Sprouts", "sprouts.com"],
  ["WinCo Foods", "wincofoods.com"],
  ["Hy-Vee", "hy-vee.com"],
  ["Fred Meyer", "fredmeyer.com"],
  ["Ralphs", "ralphs.com"],
  ["King Soopers", "kingsoopers.com"],
  ["Smith's", "smithsfoodanddrug.com"],
  ["Fry's Food", "frysfood.com"],
  ["Vons", "vons.com", "https://www.vons.com/shop/search-results.html?q=%s"],
  ["Jewel-Osco", "jewelosco.com", "https://www.jewelosco.com/shop/search-results.html?q=%s"],
  ["Acme Markets", "acmemarkets.com", "https://www.acmemarkets.com/shop/search-results.html?q=%s"],
  ["Shaw's", "shaws.com", "https://www.shaws.com/shop/search-results.html?q=%s"],
  ["Winn-Dixie", "winndixie.com"],
  ["Piggly Wiggly", "pigglywiggly.com"],
  ["Ingles", "ingles-markets.com"],
  ["Weis Markets", "weismarkets.com"],
  ["Market Basket", "shopmarketbasket.com"],
  ["Big Y", "bigy.com"],
  ["Price Chopper", "pricechopper.com"],
  ["Schnucks", "schnucks.com"],
  ["Save A Lot", "savealot.com"],
  ["Smart & Final", "smartandfinal.com"],
  ["Stater Bros.", "staterbros.com"],
  ["Raley's", "raleys.com"],
  ["H Mart", "hmart.com"],
  ["99 Ranch", "99ranch.com"],
  ["Walgreens", "walgreens.com", "https://www.walgreens.com/search/results.jsp?Ntt=%s"],
  ["CVS", "cvs.com"],
  ["Dollar General", "dollargeneral.com"],
  ["Dollar Tree", "dollartree.com", "https://www.dollartree.com/searchresults?Ntt=%s"],
  ["Family Dollar", "familydollar.com"],
  ["Instacart", "instacart.com", "https://www.instacart.com/store/s?k=%s"],
  ["Thrive Market", "thrivemarket.com"],
  ["Home Depot", "homedepot.com"],
  ["Lowe's", "lowes.com"],
  ["IKEA", "ikea.com", "https://www.ikea.com/us/en/search/?q=%s"],
  ["Chewy", "chewy.com"],
  ["Petco", "petco.com"],
  ["PetSmart", "petsmart.com", "https://www.petsmart.com/search/?q=%s"],
  ["Azure Standard", "azurestandard.com", "https://www.azurestandard.com/shop/search/%s"],
  ["Tesco", "tesco.com"],
  ["Sainsbury's", "sainsburys.co.uk"],
  ["Asda", "asda.com"],
  ["Marks & Spencer", "marksandspencer.com"],
  ["Loblaws", "loblaws.ca"],
  ["Real Canadian Superstore", "realcanadiansuperstore.ca"],
  ["Sobeys", "sobeys.com"],
];
/** Only letters and numbers, with no accents, no "the" and no "and": "M&S" and "M and S" are one. */
export const plainStore = (s: string): string =>
  s
    .normalize("NFD")
    .toLowerCase()
    .replace(/^\s*the\s+|\band\b/g, "")
    .replace(/[^\p{L}\p{N}]/gu, "");

/**
 * A pasted product link, as a link and a product name. The paste may carry text around the link (share sheets add the
 * title): that text is the name. Otherwise the name comes from the words in the link's path
 * ("/ip/Great-Value-Whole-Milk/104" is "Great Value Whole Milk"). Returns null when there is no https link in it.
 */
export function readPastedLink(text: string): { url: string; product: string } | null {
  const m = String(text ?? "").match(/https:\/\/[^\s<>"]+/);
  if (!m) return null;
  let url = m[0].replace(/[).,;]+$/, "");
  // Longer than one is kept: what follows the address is mostly where the visitor came from.
  if (url.length > 600) url = url.replace(/[?#].*$/, "");
  if (url.length > 600) return null;
  const around = String(text)
    .replace(m[0], " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[-|:]\s*$/, "")
    .trim();
  if (around.length >= 3) return { url, product: around.slice(0, 160) };
  let words = "";
  try {
    for (const seg of new URL(url).pathname.split("/")) {
      const w = decodeURIComponent(seg)
        .replace(/^\d+[-_]/, "")
        .replace(/\.\w+$/, "");
      if (/[a-z].*[-_].*[a-z]/i.test(w) && w.length > words.length) words = w;
    }
  } catch {
    return null;
  }
  const product = words.replace(/[-_]+/g, " ").replace(/\s+/g, " ").trim();
  return { url, product: product ? (product[0].toUpperCase() + product.slice(1)).slice(0, 160) : "" };
}
