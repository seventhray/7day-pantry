// Reading a price from one product page, as a link preview would: once, when someone picks or pastes the product. Only
// stores whose pages answer a plain request carry pagePrice in shared/stores.ts (Sam's Club and Amazon; Walmart shows a
// bot check and BJ's refuses). Nothing is crawled or followed.

import { minorOf, parseMoney } from "../shared/money.ts";

/** The product's price (cents, -1 unknown), name and barcode number from a page's HTML. */
/** price is in currency's smallest unit; currency is what the page says, "" when it does not. */
export type ProductPage = { price: number; title: string; code: string; currency: string };

/** expected: the currency to read an amount by when the page names none. */
export function readProductPage(html: string, kind: string, expected = "USD"): ProductPage {
  const out: ProductPage = { price: -1, title: "", code: "", currency: "" };
  // Standard product data (schema.org JSON-LD), which Sam's Club and many stores print.
  for (const text of dataIn(html)) {
    let data: any; // a page's own JSON: any shape
    try {
      data = JSON.parse(text);
    } catch {
      continue;
    }
    for (const p of [
      data,
      ...(Array.isArray(data) ? data : []),
      ...(Array.isArray(data?.["@graph"]) ? data["@graph"] : []),
    ]) {
      if (!p || p["@type"] !== "Product") continue;
      out.title ||= unescape(String(p.name ?? ""))
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 160);
      const gtin = String(p.gtin12 ?? p.gtin13 ?? p.gtin14 ?? p.gtin ?? "").replace(/\D/g, "");
      if (/^\d{8,14}$/.test(gtin)) out.code ||= gtin;
      const got = offerPrice(p.offers, expected);
      if (got.price > 0 && out.price < 0) {
        out.price = got.price;
        out.currency = got.currency;
      }
    }
  }
  if (out.price < 0) {
    const said = (what: string, value: RegExp) => {
      for (const t of tagsIn(html, "<meta"))
        if (new RegExp(`(?:property|name)="(?:product|og):price:${what}"`, "i").test(t)) {
          const v = t.match(/content="([^"]{1,40})"/i)?.[1] ?? "";
          if (value.test(v)) return v;
        }
      return "";
    };
    const amount = said("amount", /^[\d.,]+$/);
    if (amount) {
      out.currency = currencyCode(said("currency", /^[A-Za-z]{3}$/));
      out.price = minorOf(amount, out.currency || expected);
    }
  }
  // Amazon: the price to pay, printed for screen readers in the core price box.
  if (out.price < 0 && kind === "amazon") {
    const from = ['id="corePrice_feature_div"', 'id="corePriceDisplay_desktop_feature_div"', 'id="apex_desktop"']
      .map(x => html.indexOf(x))
      .filter(i => i >= 0)
      .sort((a, b) => a - b);
    const box = from
      .map(i => html.slice(i, i + 6200).match(/class="a-offscreen">\s{0,40}\$([\d,]{1,12}\.\d{2})/))
      .find(Boolean);
    if (box) {
      out.price = parseMoney(box[1], "USD") ?? -1;
      out.currency = "USD";
    }
    const at = html.indexOf('id="productTitle"');
    out.title ||= unescape(at < 0 ? "" : (html.slice(at, at + 1000).match(/^[^>]{0,300}>([^<]{3,600})</)?.[1] ?? ""))
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 160);
  }
  if (!(out.price > 0)) out.price = -1;
  return out;
}

/**
 * What is between a page's data scripts, and its tags of one kind. Looked for from place to place, once through: a
 * pattern over the whole page can take minutes on one made for that, and everyone's connection goes through this
 * process.
 */
function dataIn(html: string): string[] {
  const out: string[] = [];
  for (let i = html.indexOf("<script"); i >= 0 && out.length < 50; i = html.indexOf("<script", i)) {
    const end = html.indexOf(">", i);
    if (end < 0) break;
    const close = html.indexOf("</script>", end);
    if (close < 0) break;
    if (html.slice(i, Math.min(end, i + 500)).includes("application/ld+json")) out.push(html.slice(end + 1, close));
    i = close;
  }
  return out;
}
function* tagsIn(html: string, tag: string) {
  for (let i = html.indexOf(tag), n = 0; i >= 0 && n < 2000; i = html.indexOf(tag, i + tag.length), n++) {
    const end = html.indexOf(">", i);
    if (end < 0) return;
    if (end - i < 1000) yield html.slice(i, end);
  }
}

/** HTML character codes in a name (&amp; &#39; &quot;) back to the characters. */
const NAMED: Record<string, string> = { amp: "&", quot: '"', apos: "'", lt: "<", gt: ">", nbsp: " " };
const unescape = (s: string) =>
  s.replace(/&(#\d+|#x[\da-f]+|amp|quot|apos|lt|gt|nbsp);/gi, (_, c: string) =>
    c[0] === "#"
      ? String.fromCodePoint(c[1] === "x" || c[1] === "X" ? parseInt(c.slice(2), 16) : Number(c.slice(1)))
      : (NAMED[c.toLowerCase()] ?? ""),
  );
const currencyCode = (c: unknown) => (/^[A-Za-z]{3}$/.test(String(c ?? "")) ? String(c).toUpperCase() : "");

/**
 * The price in a schema.org offers value: an Offer, a list of them, or an AggregateOffer. With price specifications
 * (Sam's Club prints one for everyone and one for members), the member price wins: households shop with their
 * membership.
 */
function offerPrice(offers: any, expected: string): { price: number; currency: string } {
  let best = { price: -1, currency: "" };
  for (const o of Array.isArray(offers) ? offers : [offers]) {
    if (!o || typeof o !== "object") continue;
    const specs: any[] = Array.isArray(o.priceSpecification)
      ? o.priceSpecification
      : o.priceSpecification
        ? [o.priceSpecification]
        : [];
    const currency = currencyCode(o.priceCurrency ?? specs.find(s => s?.priceCurrency)?.priceCurrency),
      cents = (v: unknown) => minorOf(v, currency || expected);
    const member = specs
      .filter(s => s?.validForMemberTier)
      .map(s => cents(s.price))
      .filter(c => c > 0);
    const any = specs.map(s => cents(s?.price)).filter(c => c > 0);
    const c = member.length
      ? Math.min(...member)
      : cents(o.price ?? o.lowPrice) > 0
        ? cents(o.price ?? o.lowPrice)
        : any.length
          ? Math.min(...any)
          : -1;
    if (c > 0 && (best.price < 0 || c < best.price)) best = { price: c, currency };
  }
  return best;
}
