// Reading a product page's price (gateway/pages.ts). Run: npx tsx tests/pages.test.ts
import { readProductPage } from "../gateway/pages.ts";
let failed = 0;
const check = (what: string, ok: boolean, info = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${what}${info ? `  (${info})` : ""}`);
  if (!ok) failed++;
};
const ld = (x: object) => `<script type="application/ld+json">${JSON.stringify(x)}</script>`;

const sams = readProductPage(
  ld({
    "@type": "Product",
    name: "Coffee, 40 oz.",
    gtin13: "193968510589",
    offers: [{ priceSpecification: [{ price: 20 }, { price: 18.18, validForMemberTier: { "@id": "x" } }] }],
  }),
  "samsclub",
);
check("a member price wins over the price for everyone", sams.price === 1818, JSON.stringify(sams));
check("…with the name and barcode number", sams.title === "Coffee, 40 oz." && sams.code === "193968510589");
check(
  "a plain offer price",
  readProductPage(ld({ "@type": "Product", offers: { price: "3.48" } }), "other").price === 348,
);
check(
  "an offer in a @graph",
  readProductPage(
    ld({ "@graph": [{ "@type": "WebPage" }, { "@type": "Product", offers: { lowPrice: 2.5 } }] }),
    "other",
  ).price === 250,
);
check(
  "a meta price tag",
  readProductPage(`<meta property="product:price:amount" content="1,299.00">`, "other").price === 129900,
);
const amazon = readProductPage(
  `<span id="productTitle"> Folgers Coffee, 40.3 oz </span><div id="corePrice_feature_div"><span class="a-offscreen">$14.47</span></div>`,
  "amazon",
);
check(
  "Amazon's core price box and title",
  amazon.price === 1447 && amazon.title === "Folgers Coffee, 40.3 oz",
  JSON.stringify(amazon),
);
check(
  "character codes in a name are decoded",
  readProductPage(`<span id="productTitle">Nate&#39;s Raw &amp; Pure</span>`, "amazon").title === "Nate's Raw & Pure",
);
check("a bot-check page has no price", readProductPage("<html>px-captcha</html>", "walmart").price === -1);
check(
  "broken data is skipped",
  readProductPage(`<script type="application/ld+json">{oops</script>`, "other").price === -1,
);
console.log(`${9 - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
