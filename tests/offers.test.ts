// The products of an item at a store: two that are one are merged, by hand, by a receipt and by a link.
//   npm run test:offers      (needs npm run dev)
import { fileURLToPath } from "node:url";
import { begin, check, done, phone, sleep, tap, text, until } from "./household.ts";

const p = await phone("Ann");
const waitFor = async (f: () => Promise<boolean>, ms = 6000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(80)) if (await f().catch(() => false)) return true;
  return false;
};
await begin(p, "Ann");
await p.evaluate(`import("/src/store.ts").then(S => S.addStore("Walmart"))`);
await waitFor(async () => (await text(p)).includes("Walmart"));

// One product that stands twice at a store: as a receipt prints it, and as the store's page names it
const soaps = () =>
  p.evaluate(
    `import("/src/store/shown.ts").then(m => m.shown().storePrices.filter(o => /Bjliq|Berkley/.test(o.product)).map(o => [o.product.slice(0, 7), o.url.slice(-6), o.price, o.sizeQty, o.code, o.source].join(" ")).sort().join("; "))`,
  ) as Promise<string>;
await p.evaluate(`import("/src/store.ts").then(async S => {
  const { shown } = await import("/src/store/shown.ts"),
    storeUid = shown().stores.find(s => s.name === "Walmart").uid,
    soap = { name: "Dish soap", storeUid, cents: -1, sizeQty: 0, sizeUnit: "", source: "" };
  S.addItem(shown().lists[0].uid, "Dish soap", 1, "", "");
  S.linkOption("Dish soap", storeUid, "", "");
  S.setOfferCode(S.putOffer({ ...soap, product: "Bjliqdish100", url: "", cents: 799, source: "receipt" }), "88867017717");
  S.putOffer({ ...soap, product: "Berkley Jensen Ultra Dishwashing Liquid Dish Soap, 100 oz.", url: "https://www.walmart.com/ip/soap", sizeQty: 100, sizeUnit: "oz" });
})`);
const twoSoaps = "Berkley p/soap -1 100  ; Bjliqdi  799 0 88867017717 receipt",
  oneSoap = "Berkley p/soap 799 100 88867017717 receipt";
await until(p, s => s.includes("Dish soap"));
await p.click(':is(button[aria-label="Edit Dish soap"], button[title="Edit Dish soap"])');
await until(p, s => s.includes("Buy at"));
await p.click("button[aria-label='Merge products at Walmart']");
check(
  "two products at a store that are one can be merged: the link and size of one, the price and number of the other",
  await waitFor(async () => (await soaps()) === oneSoap),
  await soaps(),
);
check(
  "…and Undo, over the open item, makes them two again",
  (await p.evaluate(() => {
    const b = [...document.querySelectorAll<HTMLElement>(".undo button")].find(b => b.textContent === "Undo")!,
      r = b.getBoundingClientRect();
    const seen = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === b;
    b.click();
    return seen;
  })) && (await waitFor(async () => (await soaps()) === twoSoaps)),
  await soaps(),
);
// By keyboard: Undo can be reached, and nothing that has the focus lies under the message
await p.click("button[aria-label='Merge products at Walmart']");
await waitFor(async () => (await soaps()) === oneSoap);
let reached = false;
const covered: string[] = [];
for (let i = 0; i < 90; i++) {
  await p.keyboard.press("Tab");
  const at = await p.evaluate(() => {
    const e = document.activeElement as HTMLElement,
      r = e.getBoundingClientRect(),
      bar = document.querySelector(".undo")!.getBoundingClientRect();
    return { undo: !!e.closest(".undo"), under: r.top >= bar.top, name: e.getAttribute("aria-label") || e.innerText };
  });
  if (at.undo) {
    reached = true;
    break;
  }
  if (at.under) covered.push(at.name);
}
check(
  "Tab gets to Undo, and what it goes through isn't covered by it",
  reached && !covered.length,
  covered.join(" | "),
);
await p.keyboard.press("Enter");
check("…and Enter undoes", await waitFor(async () => (await soaps()) === twoSoaps), await soaps());
await p.evaluate(`import("/src/store.ts").then(async S => {
  const { shown } = await import("/src/store/shown.ts"),
    storeUid = shown().stores.find(s => s.name === "Walmart").uid;
  S.putOffer({ name: "Dish soap", storeUid, product: "Dawn, 90 oz", url: "", cents: 899, sizeQty: 90, sizeUnit: "oz", source: "" });
})`);
await waitFor(async () => !!(await p.$("input[aria-label*='Price at Walmart']")) && (await text(p)).includes("Dawn"));
await p.click("button[aria-label='Merge products at Walmart']");
await until(p, s => s.includes("Pick two that are the same product."));
await p.click("button[aria-label='Merge Bjliqdish100']");
await p.click("button[aria-label^='Merge Berkley']");
check(
  "of three, the two that are picked are merged",
  (await waitFor(async () => (await soaps()) === oneSoap)) && (await text(p)).includes("Dawn, 90 oz"),
  await soaps(),
);

// A link to what a receipt's short words named before
await p.evaluate(`import("/src/store.ts").then(async S => {
  const { shown } = await import("/src/store/shown.ts");
  for (const o of shown().storePrices) S.removeOffer(o, "Dish soap", "Walmart");
  S.setOfferCode(S.putOffer({ name: "Dish soap", storeUid: shown().stores[0].uid, product: "Bjliqdish100", url: "", cents: 799, sizeQty: 0, sizeUnit: "", source: "receipt" }), "88867017717");
})`);
await waitFor(async () => (await soaps()) === "Bjliqdi  799 0 88867017717 receipt");
await tap(p, "Paste link");
await p.type(
  "input[aria-label='Product link at Walmart']",
  "https://www.example.com/berkley-jensen-ultra-dishwashing-liquid-dish-soap-100-oz/soap",
);
await p.keyboard.press("Enter");
check(
  "a pasted link goes to the product of a receipt whose short words it is, with the price paid",
  await waitFor(async () => /^Berkley \S* 799 100 88867017717 receipt$/i.test(await soaps())),
  await soaps(),
);

// Another size is another product: what was paid for one is not the price of the other
let page: { title: string; price: number; code: string } | null = null;
await p.setRequestInterception(true);
p.on("request", r => {
  if (page && r.url().includes("/api/page"))
    void r.respond({ contentType: "application/json", body: JSON.stringify({ ...page, currency: "USD" }) });
  else void r.continue();
});
const paste = async (link: string, code = "", size = 32) => {
  await p.evaluate(
    `(${async (code: string, size: number) => {
      const S = await import("/src/store.ts" as string),
        { shown } = await import("/src/store/shown.ts" as string);
      for (const o of shown().storePrices) S.removeOffer(o, "Dish soap", "Walmart");
      const storeUid = shown().stores[0].uid;
      const uid = S.putOffer({
        name: "Dish soap",
        storeUid,
        product: "Bjliqdish",
        url: "",
        cents: 499,
        sizeQty: size,
        sizeUnit: size ? "oz" : "",
        source: "receipt",
      });
      if (code) S.setOfferCode(uid, code);
    }})(${JSON.stringify(code)}, ${size})`,
  );
  await waitFor(async () => /^Bjliqdi\s+499 \d+ \d* ?receipt$/.test(await soaps()));
  await tap(p, "Paste link");
  await p.type("input[aria-label='Product link at Walmart']", link);
  await p.keyboard.press("Enter");
};
const SOAP = "https://www.example.com/berkley-jensen-ultra-dishwashing-liquid-dish-soap";
await paste(`${SOAP}-100-oz/soap`);
check(
  "a link to 100 oz isn't the 32 oz of the receipt: it is a product of its own, with no price yet",
  await waitFor(async () => /^Berkley \S* -1 100\s+; Bjliqdi\s+499 32\s+receipt$/i.test(await soaps())),
  await soaps(),
);
page = { title: "Berkley Jensen Ultra Dishwashing Liquid Dish Soap, 100 oz.", price: 899, code: "" };
await paste(`${SOAP}/soap`);
check(
  "…nor when only the store's page tells the size: the receipt's is as it was, and the link has the page's price",
  await waitFor(async () => /^Berkley \S* 899 100\s+page; Bjliqdi\s+499 32\s+receipt$/i.test(await soaps())),
  await soaps(),
);
page = { title: "Berkley Jensen Ultra Dishwashing Liquid Dish Soap", price: 899, code: "011111111117" };
await paste(`${SOAP}/soap`, "088867017714", 0);
check(
  "…nor when the page has another barcode",
  await waitFor(async () =>
    /^Berkley \S* 899 0 011111111117 page; Bjliqdi\s+499 0 088867017714 receipt$/i.test(await soaps()),
  ),
  await soaps(),
);
page = { title: "Berkley Jensen Ultra Dishwashing Liquid Dish Soap, 32 oz.", price: 599, code: "" };
await paste(`${SOAP}/soap`);
check(
  "the same size is one product, and what was paid stands",
  await waitFor(async () => /^Berkley \S* 499 32\s+receipt$/i.test(await soaps())),
  await soaps(),
);
page = { title: "", price: 899, code: "" };
await paste(`${SOAP}-100-oz/soap`);
await waitFor(async () => /899 100/.test(await soaps()));
const both = await soaps();
await p.click("button[aria-label='Merge products at Walmart']");
await until(p, s => s.includes("Which size is right?"));
await p.screenshot({ path: fileURLToPath(new URL("./screens/73-which-size.png", import.meta.url)) as `${string}.png` });
check("two sizes aren't merged before one is picked", (await soaps()) === both, await soaps());
await tap(p, "32 oz, $4.99");
check(
  "the size that is picked keeps its price",
  await waitFor(async () => /^Berkley \S* 499 32\s+receipt$/i.test(await soaps())),
  await soaps(),
);
await tap(p, "Undo");
check("…and Undo makes them two again", await waitFor(async () => (await soaps()) === both), await soaps());
await p.click("button[aria-label='Merge products at Walmart']");
await tap(p, "100 oz, $8.99");
check(
  "…or the other, with the other price",
  await waitFor(async () => /^Berkley \S* 899 100\s+page$/i.test(await soaps())),
  await soaps(),
);
await done();
