// Stores, sections, products and prices.
import { SenderError, t } from "spacetimedb/server";
import { CURRENCIES, MAX_PRICE } from "../../shared/money.ts";
import { STORE_KINDS, goodSearch, kindOfSite, siteOf } from "../../shared/stores.ts";
import { spacetimedb } from "./tables.ts";
import { checkUid, clampAt, keyOf, memberOf, seen, tidy } from "./common.ts";
import { seedHousehold } from "./people.ts";

/** Give a household made before stores and sections existed its defaults. Does nothing when it has them. */
export const seedDefaults = spacetimedb.reducer({}, ctx => {
  seedHousehold(ctx, memberOf(ctx).householdId);
});

export const offersAt = (ctx: any, householdId: bigint, storeUid: string, key: string) =>
  [...ctx.db.storePrice.householdId.filter(householdId)].filter((o: any) => o.storeUid === storeUid && o.key === key);

export function putStorePrice(ctx: any, householdId: bigint, storeUid: string, key: string, cents: number, at: bigint) {
  const uid = `${storeUid}|${key}`,
    old = ctx.db.storePrice.uid.find(uid);
  if (old && old.at > at) return;
  if (old) ctx.db.storePrice.uid.delete(uid);
  if (cents >= 0)
    ctx.db.storePrice.insert({
      uid,
      householdId,
      key,
      storeUid,
      price: cents,
      at,
      product: old?.product ?? "",
      url: old?.url ?? "",
      sizeQty: old?.sizeQty ?? 0,
      sizeUnit: old?.sizeUnit ?? "",
      code: old?.code ?? "",
      source: "paid",
    });
}

const OFFER_SOURCES = ["", "receipt", "paid", "typed", "page", "search"];

/**
 * Add or change an offer: a product (optional), its link, price (-1 unknown) and package size (0 unknown) at a store.
 */
const offerFields = {
  changeId: t.string(),
  clientAt: t.u64(),
  offerUid: t.string(),
  name: t.string(),
  storeUid: t.string(),
  product: t.string(),
  url: t.string(),
  cents: t.i32(),
  sizeQty: t.f64(),
  sizeUnit: t.string(),
};

/** The first version, kept for changes queued on phones before putOfferFrom existed. */
export const putOffer = spacetimedb.reducer(offerFields, (ctx, a) => putOfferCore(ctx, a, null));

/** Add or change an offer, saying where its price came from. */
export const putOfferFrom = spacetimedb.reducer({ ...offerFields, source: t.string() }, (ctx, a) =>
  putOfferCore(ctx, a, a.source),
);

function putOfferCore(
  ctx: any,
  { changeId, clientAt, offerUid, name, storeUid, product, url, cents, sizeQty, sizeUnit }: any,
  source: string | null,
) {
  const m = memberOf(ctx);
  if (seen(ctx, changeId)) return;
  if ((clientAt = clampAt(ctx, clientAt)) === 0n) return;
  if (source !== null && !OFFER_SOURCES.includes(source)) throw new SenderError("an unknown price source");
  const key = keyOf(name),
    p = tidy(product),
    u = String(url ?? "").trim(),
    su = tidy(sizeUnit);
  if (!key) throw new SenderError("an item needs a name");
  if (offerUid !== `${storeUid}|${key}`) checkUid(offerUid);
  if (!Number.isInteger(cents) || cents < -1 || cents > MAX_PRICE) throw new SenderError("that price is too high");
  if (p.length > 160) throw new SenderError("a product name is at most 160 characters");
  if (u && (!/^https:\/\/[^\s]+$/.test(u) || u.length > 600))
    throw new SenderError("a product link must be an https address");
  if (!(sizeQty >= 0 && sizeQty <= 100000) || su.length > 12)
    throw new SenderError("a size is a number and a short unit");
  const st = ctx.db.store.uid.find(storeUid);
  if (!st || st.householdId !== m.householdId) return;
  const old = ctx.db.storePrice.uid.find(offerUid);
  if (old && (old.householdId !== m.householdId || old.at > clientAt)) return;
  const row = {
    uid: offerUid,
    householdId: m.householdId,
    key,
    storeUid,
    price: cents,
    at: clientAt,
    product: p,
    url: u,
    sizeQty,
    sizeUnit: su,
    code: old?.code ?? "",
    source: source ?? old?.source ?? "",
  };
  if (old) ctx.db.storePrice.uid.update(row);
  else ctx.db.storePrice.insert(row);
  // Another size is another pack; which one, a newer phone says next (setOfferPack).
  if (old && (old.sizeQty !== sizeQty || old.sizeUnit !== su)) dropPack(ctx, offerUid);
}

export const dropPack = (ctx: any, offerUid: string) => {
  if (ctx.db.offerPack.offerUid.find(offerUid)) ctx.db.offerPack.offerUid.delete(offerUid);
};

/** How many an offer's package holds, and whether its measure is of each or of all; count 0: it is not a pack. */
export const setOfferPack = spacetimedb.reducer(
  { changeId: t.string(), clientAt: t.u64(), offerUid: t.string(), count: t.u32(), how: t.string(), sure: t.bool() },
  (ctx, { changeId, clientAt, offerUid, count, how, sure }) => {
    const m = memberOf(ctx);
    if (seen(ctx, changeId)) return;
    if ((clientAt = clampAt(ctx, clientAt)) === 0n) return;
    if (count > 100000 || !["each", "total"].includes(how))
      throw new SenderError("a pack is a number, of each or in all");
    const o = ctx.db.storePrice.uid.find(offerUid),
      old = ctx.db.offerPack.offerUid.find(offerUid);
    if (!o || o.householdId !== m.householdId || (old && old.at > clientAt)) return;
    if (count < 2) {
      dropPack(ctx, offerUid);
      return;
    }
    const row = { offerUid, householdId: m.householdId, count, how, sure, at: clientAt };
    if (old) ctx.db.offerPack.offerUid.update(row);
    else ctx.db.offerPack.insert(row);
  },
);

/**
 * An offer's barcode number (4 to 14 digits; '' clears it). Kept apart from putOffer so phones on older versions keep
 * working.
 */
export const setOfferCode = spacetimedb.reducer(
  { changeId: t.string(), clientAt: t.u64(), offerUid: t.string(), code: t.string() },
  (ctx, { changeId, clientAt, offerUid, code }) => {
    const m = memberOf(ctx);
    if (seen(ctx, changeId)) return;
    if ((clientAt = clampAt(ctx, clientAt)) === 0n) return;
    const c = String(code ?? "").trim();
    if (c && !/^\d{4,14}$/.test(c)) throw new SenderError("a barcode number is 4 to 14 digits");
    const o = ctx.db.storePrice.uid.find(offerUid);
    if (!o || o.householdId !== m.householdId) return;
    ctx.db.storePrice.uid.update({ ...o, code: c });
  },
);

export const removeOffer = spacetimedb.reducer(
  { changeId: t.string(), clientAt: t.u64(), offerUid: t.string() },
  (ctx, { changeId, offerUid }) => {
    const m = memberOf(ctx);
    if (seen(ctx, changeId)) return;
    const o = ctx.db.storePrice.uid.find(offerUid);
    if (o && o.householdId === m.householdId) {
      ctx.db.storePrice.uid.delete(offerUid);
      dropPack(ctx, offerUid);
    }
  },
);

/** What an item costs at one store, in cents; -1 removes it. */
export const setStorePrice = spacetimedb.reducer(
  { changeId: t.string(), clientAt: t.u64(), name: t.string(), storeUid: t.string(), cents: t.i32() },
  (ctx, { changeId, clientAt, name, storeUid, cents }) => {
    const m = memberOf(ctx);
    if (seen(ctx, changeId)) return;
    if ((clientAt = clampAt(ctx, clientAt)) === 0n) return;
    if (!Number.isInteger(cents) || cents < -1 || cents > MAX_PRICE) throw new SenderError("that price is too high");
    const key = keyOf(name);
    if (!key) throw new SenderError("an item needs a name");
    const st = ctx.db.store.uid.find(storeUid);
    if (!st || st.householdId !== m.householdId) return;
    putStorePrice(ctx, m.householdId, storeUid, key, cents, clientAt);
  },
);

export const addSection = spacetimedb.reducer(
  { changeId: t.string(), clientAt: t.u64(), sectionUid: t.string(), name: t.string() },
  (ctx, { changeId, sectionUid, name }) => {
    const m = memberOf(ctx);
    if (seen(ctx, changeId)) return;
    checkUid(sectionUid);
    const n = tidy(name);
    if (!n || n.length > 40) throw new SenderError("a section name is 1 to 40 characters");
    if (ctx.db.section.uid.find(sectionUid)) return;
    const all = [...ctx.db.section.householdId.filter(m.householdId)];
    if (all.length >= 40) throw new SenderError("a household keeps at most 40 sections");
    ctx.db.section.insert({ uid: sectionUid, householdId: m.householdId, name: n, position: all.length });
  },
);

/**
 * A section's picture, by the name the app has for it. The app may come to have more of them: a device that doesn't know
 * the name draws the usual one.
 */
export const setSectionIcon = spacetimedb.reducer(
  { changeId: t.string(), clientAt: t.u64(), sectionUid: t.string(), icon: t.string() },
  (ctx, { changeId, clientAt, sectionUid, icon }) => {
    const m = memberOf(ctx);
    if (seen(ctx, changeId)) return;
    if ((clientAt = clampAt(ctx, clientAt)) === 0n) return;
    if (!/^[a-z-]{1,20}$/.test(icon)) throw new SenderError("a bad section icon");
    const sec = ctx.db.section.uid.find(sectionUid),
      old = ctx.db.sectionIcon.sectionUid.find(sectionUid);
    if (!sec || sec.householdId !== m.householdId || (old && clientAt < old.at)) return;
    const row = { sectionUid, householdId: m.householdId, icon, at: clientAt };
    if (old) ctx.db.sectionIcon.sectionUid.update(row);
    else ctx.db.sectionIcon.insert(row);
  },
);

/**
 * The walking order of sections, as a JSON array of section uids: a store's own order, or the household's (storeUid
 * '').
 */
export const setSectionOrder = spacetimedb.reducer(
  { changeId: t.string(), clientAt: t.u64(), storeUid: t.string(), order: t.string() },
  (ctx, { changeId, clientAt, storeUid, order }) => {
    const m = memberOf(ctx);
    if (seen(ctx, changeId)) return;
    if ((clientAt = clampAt(ctx, clientAt)) === 0n) return;
    let uids: unknown;
    try {
      uids = JSON.parse(order);
    } catch {
      throw new SenderError("a bad section order");
    }
    if (!Array.isArray(uids) || uids.length > 40 || !uids.every(u => typeof u === "string"))
      throw new SenderError("a bad section order");
    const mine = new Set([...ctx.db.section.householdId.filter(m.householdId)].map((x: any) => x.uid));
    const clean = (uids as string[]).filter(u => mine.has(u));
    if (!storeUid) {
      clean.forEach((u, i) => {
        const x = ctx.db.section.uid.find(u);
        if (x) ctx.db.section.uid.update({ ...x, position: i });
      });
      return;
    }
    const st = ctx.db.store.uid.find(storeUid);
    if (!st || st.householdId !== m.householdId || clientAt < st.orderAt) return;
    ctx.db.store.uid.update({ ...st, sectionOrder: JSON.stringify(clean), orderAt: clientAt });
  },
);

/** The household's store order, as JSON store uids. The latest order wins over an older one sent later. */
export const setStoreOrder = spacetimedb.reducer(
  { changeId: t.string(), clientAt: t.u64(), order: t.string() },
  (ctx, { changeId, clientAt, order }) => {
    const m = memberOf(ctx);
    if (seen(ctx, changeId)) return;
    if ((clientAt = clampAt(ctx, clientAt)) === 0n) return;
    let uids: unknown;
    try {
      uids = JSON.parse(order);
    } catch {
      throw new SenderError("a bad store order");
    }
    if (!Array.isArray(uids) || uids.length > 60 || !uids.every(u => typeof u === "string"))
      throw new SenderError("a bad store order");
    const all = [...ctx.db.store.householdId.filter(m.householdId)];
    if (all.some((x: any) => x.positionAt > clientAt)) return;
    // Stores the order leaves out (one added meanwhile) keep their place after the ordered ones.
    const listed = (uids as string[]).filter(u => all.some((x: any) => x.uid === u));
    const rest = all
      .filter((x: any) => !listed.includes(x.uid))
      .sort((a: any, b: any) => a.position - b.position)
      .map((x: any) => x.uid);
    [...new Set([...listed, ...rest])].forEach((u, i) => {
      const x = ctx.db.store.uid.find(u);
      if (x) ctx.db.store.uid.update({ ...x, position: i, positionAt: clientAt });
    });
  },
);

export const addStore = spacetimedb.reducer(
  { changeId: t.string(), clientAt: t.u64(), storeUid: t.string(), name: t.string(), kind: t.string() },
  (ctx, { changeId, clientAt, storeUid, name, kind }) => {
    const m = memberOf(ctx);
    if (seen(ctx, changeId)) return;
    if ((clientAt = clampAt(ctx, clientAt)) === 0n) return;
    checkUid(storeUid);
    const n = tidy(name);
    if (!n || n.length > 40) throw new SenderError("a store name is 1 to 40 characters");
    if (ctx.db.store.uid.find(storeUid)) return;
    const all = [...ctx.db.store.householdId.filter(m.householdId)];
    if (all.length >= 20) throw new SenderError("a household keeps at most 20 stores");
    ctx.db.store.insert({
      uid: storeUid,
      householdId: m.householdId,
      name: n,
      kind: STORE_KINDS[kind] ? kind : "other",
      position: all.reduce((a: number, x: any) => Math.max(a, x.position + 1), 0),
      sectionOrder: "",
      nameAt: clientAt,
      orderAt: 0n,
      positionAt: 0n,
      uses: 0,
      usesCounted: true,
    });
  },
);

/**
 * The household's currency and measures. Prices already entered keep their numbers: they were in what the store takes.
 */
export const setRegion = spacetimedb.reducer(
  { currency: t.string(), measures: t.string() },
  (ctx, { currency, measures }) => {
    const m = memberOf(ctx);
    if (!CURRENCIES.includes(currency) || !["us", "metric"].includes(measures))
      throw new SenderError("that currency or system is not known");
    const row = { householdId: m.householdId, currency, measures };
    if (ctx.db.householdRegion.householdId.find(m.householdId)) ctx.db.householdRegion.householdId.update(row);
    else ctx.db.householdRegion.insert(row);
  },
);

/**
 * A store's website, search page and currency. A website of a built-in kind makes it that kind; '' takes the website
 * off. The search page must be on the website, with %s once where the words go; '' leaves it to a web search of the
 * site.
 */
export const setStoreSite = spacetimedb.reducer(
  {
    changeId: t.string(),
    clientAt: t.u64(),
    storeUid: t.string(),
    site: t.string(),
    search: t.string(),
    currency: t.string(),
  },
  (ctx, { changeId, clientAt, storeUid, site, search, currency }) => {
    const m = memberOf(ctx);
    if (seen(ctx, changeId)) return;
    if ((clientAt = clampAt(ctx, clientAt)) === 0n) return;
    const domain = siteOf(site),
      page = search.trim();
    if (site.trim() && !domain) throw new SenderError("that is not a website address");
    if (currency && !CURRENCIES.includes(currency)) throw new SenderError("that currency is not known");
    if (page && !goodSearch(page, domain))
      throw new SenderError("that search address is not one on the store's website");
    const st = ctx.db.store.uid.find(storeUid);
    if (!st || st.householdId !== m.householdId) return;
    const old = ctx.db.storeSite.storeUid.find(storeUid);
    if (old && clientAt < old.at) return;
    const kind = domain ? kindOfSite(domain) : "other";
    if (kind !== st.kind) ctx.db.store.uid.update({ ...st, kind });
    const row = {
      storeUid,
      householdId: m.householdId,
      site: kind === "other" ? domain : "",
      search: kind === "other" ? page : "",
      at: clientAt,
      currency,
    };
    if (old) ctx.db.storeSite.storeUid.update(row);
    else ctx.db.storeSite.insert(row);
  },
);

export const renameStore = spacetimedb.reducer(
  { changeId: t.string(), clientAt: t.u64(), storeUid: t.string(), name: t.string() },
  (ctx, { changeId, clientAt, storeUid, name }) => {
    const m = memberOf(ctx);
    if (seen(ctx, changeId)) return;
    if ((clientAt = clampAt(ctx, clientAt)) === 0n) return;
    const n = tidy(name);
    if (!n || n.length > 40) throw new SenderError("a store name is 1 to 40 characters");
    const st = ctx.db.store.uid.find(storeUid);
    if (!st || st.householdId !== m.householdId || clientAt < st.nameAt) return;
    ctx.db.store.uid.update({ ...st, name: n, nameAt: clientAt });
  },
);

/** Remove a store, with its products. Items checked off there keep their record. */
export const removeStore = spacetimedb.reducer(
  { changeId: t.string(), clientAt: t.u64(), storeUid: t.string() },
  (ctx, { changeId, storeUid }) => {
    const m = memberOf(ctx);
    if (seen(ctx, changeId)) return;
    const st = ctx.db.store.uid.find(storeUid);
    if (!st || st.householdId !== m.householdId) return;
    ctx.db.storeSite.storeUid.delete(storeUid);
    ctx.db.store.uid.delete(storeUid);
    for (const o of [...ctx.db.itemOption.householdId.filter(m.householdId)])
      if (o.storeUid === storeUid) ctx.db.itemOption.uid.delete(o.uid);
    for (const p of [...ctx.db.storePrice.householdId.filter(m.householdId)])
      if (p.storeUid === storeUid) ctx.db.storePrice.uid.delete(p.uid);
    for (const l of [...ctx.db.list.householdId.filter(m.householdId)])
      if (l.storeUid === storeUid) ctx.db.list.uid.update({ ...l, storeUid: "" });
  },
);

/** Link an item (by name) to a product at a store, replacing the one it had there. */
export const linkOption = spacetimedb.reducer(
  {
    changeId: t.string(),
    clientAt: t.u64(),
    optionUid: t.string(),
    name: t.string(),
    storeUid: t.string(),
    product: t.string(),
    url: t.string(),
  },
  (ctx, { changeId, clientAt, optionUid, name, storeUid, product, url }) => {
    const m = memberOf(ctx);
    if (seen(ctx, changeId)) return;
    if ((clientAt = clampAt(ctx, clientAt)) === 0n) return;
    checkUid(optionUid);
    const p = tidy(product),
      u = String(url ?? "").trim(),
      key = keyOf(name);
    if (!key) throw new SenderError("an item needs a name");
    // An empty product means the item is bought at this store, with no particular product.
    if (p.length > 160) throw new SenderError("a product name is at most 160 characters");
    if (!p && u) throw new SenderError("a product link needs a product name");
    if (u && (!/^https:\/\/[^\s]+$/.test(u) || u.length > 600))
      throw new SenderError("a product link must be an https address");
    const st = ctx.db.store.uid.find(storeUid);
    if (!st || st.householdId !== m.householdId) return;
    for (const o of [...ctx.db.itemOption.householdId.filter(m.householdId)]) {
      if (o.key !== key || o.storeUid !== storeUid) continue;
      if (o.at > clientAt) return; // a newer link is already there
      ctx.db.itemOption.uid.delete(o.uid);
    }
    ctx.db.itemOption.insert({
      uid: optionUid,
      householdId: m.householdId,
      key,
      storeUid,
      product: p,
      url: u,
      at: clientAt,
    });
  },
);

export const unlinkOption = spacetimedb.reducer(
  { changeId: t.string(), clientAt: t.u64(), optionUid: t.string() },
  (ctx, { changeId, optionUid }) => {
    const m = memberOf(ctx);
    if (seen(ctx, changeId)) return;
    const o = ctx.db.itemOption.uid.find(optionUid);
    if (o && o.householdId === m.householdId) ctx.db.itemOption.uid.delete(optionUid);
  },
);
