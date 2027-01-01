// What a device sees of its household in words, and of no other. What it gets on every connection stays bounded however
// long a household uses the app: nothing here grows with time, and recipe text is asked for, not sent.
import { SenderError, t } from "spacetimedb/server";
import {
  alsoCalled,
  appliedChange,
  calendarLink,
  codeMade,
  device,
  deviceStatus,
  household,
  householdRegion,
  householdState,
  item,
  itemOption,
  itemPaid,
  itemRecipe,
  knownItem,
  list,
  listShare,
  meal,
  member,
  offerPack,
  purchase,
  receiptDone,
  receiptName,
  recipe,
  section,
  sectionIcon,
  spacetimedb,
  store,
  storePrice,
  storeSite,
} from "./tables.ts";
import { keyOf } from "./common.ts";
import { hiddenFrom } from "./shares.ts";

// Product lookups go through the gateway (gateway/products.ts): SpacetimeDB refuses module requests to
// private addresses such as the server's SearXNG.
export const CHANGES_SENT = 200;

const KNOWN_SENT = 1500;

/** The newest rows, at most max of them. of: what tells rows of one time apart, so everyone gets the same ones. */
export const newest = <T>(rows: T[], when: (r: T) => bigint, max: number, of: (r: T) => string = () => "") =>
  rows.length <= max
    ? rows
    : rows.sort((a, b) => (when(a) > when(b) ? -1 : when(a) < when(b) ? 1 : of(a) < of(b) ? -1 : 1)).slice(0, max);

/** The rows of a table this member is shown, by what each has to do with: a list, an item's key or a purchase. */
const shownOf = <T>(
  ctx: any,
  m: any,
  rows: Iterable<T>,
  of: (r: T) => { list?: string; key?: string; purchase?: bigint },
): T[] => {
  const { lists, keys, purchases } = hiddenFrom(ctx, m.householdId);
  if (!lists.size && !keys.size && !purchases.size) return [...rows];
  return [...rows].filter(r => {
    const x = of(r);
    return !(
      (x.list && lists.has(x.list)) ||
      (x.key && keys.has(x.key)) ||
      (x.purchase !== undefined && purchases.has(String(x.purchase)))
    );
  });
};
const listOf = (ctx: any, itemUid: string) => ({ list: ctx.db.item.uid.find(itemUid)?.listUid });

export const mine = (ctx: any) => ctx.db.member.identity.find(ctx.sender);

export const myHousehold = spacetimedb.view({ name: "my_household", public: true }, t.array(household.rowType), ctx => {
  const m = mine(ctx);
  const h = m && ctx.db.household.id.find(m.householdId);
  return h ? [h] : [];
});

export const myMembers = spacetimedb.view({ name: "my_members", public: true }, t.array(member.rowType), ctx => {
  const m = mine(ctx);
  return m ? [...ctx.db.member.householdId.filter(m.householdId)] : [];
});

/** The people in the household: an account each, with its role and how many phones it has. */
export const myPeople = spacetimedb.view(
  { name: "my_people", public: true },
  t.array(
    t.object("PersonRow", {
      accountId: t.u64(),
      name: t.string(),
      role: t.string(),
      joinedAt: t.u64(),
      phones: t.u32(),
    }),
  ),
  ctx => {
    const m = mine(ctx);
    return m
      ? [...ctx.db.membership.householdId.filter(m.householdId)].map((x: any) => ({
          accountId: x.accountId,
          name: ctx.db.account.id.find(x.accountId)?.name ?? "",
          role: x.role,
          joinedAt: x.joinedAt,
          phones: [...ctx.db.device.accountId.filter(x.accountId)].length,
        }))
      : [];
  },
);

/** This phone's account: its phones, and when its recovery code was made (0: none). */
export const myAccount = spacetimedb.view(
  { name: "my_account", public: true },
  t.array(t.object("AccountRow", { accountId: t.u64(), recoveryAt: t.u64() })),
  ctx => {
    const d = ctx.db.device.identity.find(ctx.sender);
    return d
      ? [{ accountId: d.accountId, recoveryAt: [...ctx.db.recoveryCode.accountId.filter(d.accountId)][0]?.at ?? 0n }]
      : [];
  },
);

export const myDevices = spacetimedb.view({ name: "my_devices", public: true }, t.array(device.rowType), ctx => {
  const d = ctx.db.device.identity.find(ctx.sender);
  return d ? [...ctx.db.device.accountId.filter(d.accountId)] : [];
});

export const myHouseholdState = spacetimedb.view(
  { name: "my_household_state", public: true },
  t.array(householdState.rowType),
  ctx => {
    const m = mine(ctx),
      st = m && ctx.db.householdState.householdId.find(m.householdId);
    return st ? [st] : [];
  },
);

export const myCodeMade = spacetimedb.view({ name: "my_code_made", public: true }, t.array(codeMade.rowType), ctx => {
  const m = mine(ctx),
    c = m && ctx.db.codeMade.householdId.find(m.householdId);
  return c ? [c] : [];
});

export const myStatus = spacetimedb.view({ name: "my_status", public: true }, t.array(deviceStatus.rowType), ctx => {
  const s = ctx.db.deviceStatus.identity.find(ctx.sender);
  return s ? [s] : [];
});

export const myLists = spacetimedb.view({ name: "my_lists", public: true }, t.array(list.rowType), ctx => {
  const m = mine(ctx),
    old = m && ctx.db.oldApp.householdId.find(m.householdId);
  // An app from before encryption would show an encrypted household as "Nothing to buy". What is typed there waits, and
  // goes on that list.
  if (old)
    return [
      {
        uid: old.listUid,
        householdId: m.householdId,
        name: "Close the app and open it again",
        position: 0,
        nameAt: 0n,
        storeUid: "",
        storeAt: 0n,
      },
    ];
  return m ? shownOf(ctx, m, ctx.db.list.householdId.filter(m.householdId), l => ({ list: l.uid })) : [];
});

/** Who the lists this member sees are shared with. A list that is everyone's has none. */
export const myListShares = spacetimedb.view(
  { name: "my_list_shares", public: true },
  t.array(listShare.rowType),
  ctx => {
    const m = mine(ctx);
    return m ? shownOf(ctx, m, ctx.db.listShare.householdId.filter(m.householdId), s => ({ list: s.listUid })) : [];
  },
);

export const myItems = spacetimedb.view({ name: "my_items", public: true }, t.array(item.rowType), ctx => {
  const m = mine(ctx);
  return m ? shownOf(ctx, m, ctx.db.item.householdId.filter(m.householdId), x => ({ list: x.listUid })) : [];
});

export const myKnownItems = spacetimedb.view(
  { name: "my_known_items", public: true },
  t.array(knownItem.rowType),
  ctx => {
    const m = mine(ctx);
    return m
      ? newest(
          shownOf(ctx, m, ctx.db.knownItem.householdId.filter(m.householdId), k => ({ key: keyOf(k.name) })),
          k => k.lastAt,
          KNOWN_SENT,
          k => k.hk,
        )
      : [];
  },
);

export const myPaid = spacetimedb.view({ name: "my_paid", public: true }, t.array(itemPaid.rowType), ctx => {
  const m = mine(ctx);
  return m ? shownOf(ctx, m, ctx.db.itemPaid.householdId.filter(m.householdId), x => listOf(ctx, x.itemUid)) : [];
});

export const myItemRecipes = spacetimedb.view(
  { name: "my_item_recipes", public: true },
  t.array(itemRecipe.rowType),
  ctx => {
    const m = mine(ctx);
    return m ? shownOf(ctx, m, ctx.db.itemRecipe.householdId.filter(m.householdId), x => listOf(ctx, x.itemUid)) : [];
  },
);

export const myOfferPacks = spacetimedb.view(
  { name: "my_offer_packs", public: true },
  t.array(offerPack.rowType),
  ctx => {
    const m = mine(ctx);
    return m ? [...ctx.db.offerPack.householdId.filter(m.householdId)] : [];
  },
);

export const myAlsoCalled = spacetimedb.view(
  { name: "my_also_called", public: true },
  t.array(alsoCalled.rowType),
  ctx => {
    const m = mine(ctx);
    return m ? shownOf(ctx, m, ctx.db.alsoCalled.householdId.filter(m.householdId), x => ({ key: x.target })) : [];
  },
);

// The changes this phone sent that the server has applied, so the outbox can drop them. The newest are enough: changes
// go one at a time, and an older one sent again is recognized by its ID.
export const myAppliedChanges = spacetimedb.view(
  { name: "my_applied_changes", public: true },
  t.array(appliedChange.rowType),
  ctx => newest([...ctx.db.appliedChange.sender.filter(ctx.sender)], c => c.at, CHANGES_SENT),
);

export const myStores = spacetimedb.view({ name: "my_stores", public: true }, t.array(store.rowType), ctx => {
  const m = mine(ctx);
  return m ? [...ctx.db.store.householdId.filter(m.householdId)] : [];
});

/** The recipe box without its text: enough to list, plan and know which text a phone has out of date (at). */
const recipeIndexRow = t.object("RecipeIndexRow", {
  uid: t.string(),
  name: t.string(),
  source: t.string(),
  servings: t.string(),
  tags: t.string(),
  at: t.u64(),
  addedBy: t.string(),
  addedAt: t.u64(),
});

export const myRecipeIndex = spacetimedb.view(
  { name: "my_recipe_index", public: true },
  t.array(recipeIndexRow),
  ctx => {
    const m = mine(ctx);
    return m
      ? [...ctx.db.recipe.householdId.filter(m.householdId)].map((r: any) => ({
          uid: r.uid,
          name: r.name,
          source: r.source,
          servings: r.servings,
          tags: r.tags,
          at: r.at,
          addedBy: r.addedBy,
          addedAt: r.addedAt,
        }))
      : [];
  },
);

const RECIPE_TEXTS = 100;
const RECIPE_TEXT_CHARS = 400_000;

/**
 * The text of up to 100 of the household's recipes. An answer stops after about 400,000 characters, always with at
 * least one recipe; the phone asks again for the rest. A recipe that is gone, or another household's, is left out.
 */
export const recipeTexts = spacetimedb.procedure(
  { uids: t.array(t.string()) },
  t.array(
    t.object("RecipeText", {
      uid: t.string(),
      at: t.u64(),
      ingredients: t.string(),
      steps: t.string(),
      notes: t.string(),
    }),
  ),
  (ctx, { uids }) => {
    if (uids.length > RECIPE_TEXTS) throw new SenderError(`at most ${RECIPE_TEXTS} recipes at once`);
    return ctx.withTx(tx => {
      const m = tx.db.member.identity.find(ctx.sender);
      const out: { uid: string; at: bigint; ingredients: string; steps: string; notes: string }[] = [];
      let chars = 0;
      for (const uid of m ? uids : []) {
        const r = tx.db.recipe.uid.find(uid);
        if (!r || r.householdId !== m!.householdId) continue;
        out.push({ uid, at: r.at, ingredients: r.ingredients, steps: r.steps, notes: r.notes });
        if ((chars += r.ingredients.length + r.steps.length + r.notes.length) >= RECIPE_TEXT_CHARS) break;
      }
      return out;
    });
  },
);

// Whole recipes, for phones still running a version from before 2026-12-22. Remove once none do.
export const myRecipes = spacetimedb.view({ name: "my_recipes", public: true }, t.array(recipe.rowType), ctx => {
  const m = mine(ctx);
  return m ? [...ctx.db.recipe.householdId.filter(m.householdId)] : [];
});

export const myMeals = spacetimedb.view({ name: "my_meals", public: true }, t.array(meal.rowType), ctx => {
  const m = mine(ctx);
  return m ? [...ctx.db.meal.householdId.filter(m.householdId)] : [];
});

export const myRegion = spacetimedb.view({ name: "my_region", public: true }, t.array(householdRegion.rowType), ctx => {
  const m = mine(ctx),
    r = m && ctx.db.householdRegion.householdId.find(m.householdId);
  return r ? [r] : [];
});

export const myCalendarLink = spacetimedb.view(
  { name: "my_calendar_link", public: true },
  t.array(calendarLink.rowType),
  ctx => {
    const m = mine(ctx),
      c = m && ctx.db.calendarLink.householdId.find(m.householdId);
    return c ? [c] : [];
  },
);

export const myStoreSites = spacetimedb.view(
  { name: "my_store_sites", public: true },
  t.array(storeSite.rowType),
  ctx => {
    const m = mine(ctx);
    return m ? [...ctx.db.storeSite.householdId.filter(m.householdId)] : [];
  },
);

export const mySections = spacetimedb.view({ name: "my_sections", public: true }, t.array(section.rowType), ctx => {
  const m = mine(ctx);
  return m ? [...ctx.db.section.householdId.filter(m.householdId)] : [];
});

export const mySectionIcons = spacetimedb.view(
  { name: "my_section_icons", public: true },
  t.array(sectionIcon.rowType),
  ctx => {
    const m = mine(ctx);
    return m ? [...ctx.db.sectionIcon.householdId.filter(m.householdId)] : [];
  },
);

export const myOptions = spacetimedb.view({ name: "my_options", public: true }, t.array(itemOption.rowType), ctx => {
  const m = mine(ctx);
  return m ? shownOf(ctx, m, ctx.db.itemOption.householdId.filter(m.householdId), x => ({ key: x.key })) : [];
});

export const myStorePrices = spacetimedb.view(
  { name: "my_store_prices", public: true },
  t.array(storePrice.rowType),
  ctx => {
    const m = mine(ctx);
    return m ? shownOf(ctx, m, ctx.db.storePrice.householdId.filter(m.householdId), x => ({ key: x.key })) : [];
  },
);

/** The purchases this member is shown. */
const boughtBy = (ctx: any, m: any): any[] =>
  shownOf(ctx, m, ctx.db.purchase.householdId.filter(m.householdId), (p: any) => ({ purchase: p.id }));

/** When each item was last bought, where, and for how much (-1: not known). For History. */
export const myLastBought = spacetimedb.view(
  { name: "my_last_bought", public: true },
  t.array(t.object("LastBoughtRow", { key: t.string(), at: t.u64(), storeUid: t.string(), price: t.i32() })),
  ctx => {
    const m = mine(ctx),
      last = new Map<string, any>();
    for (const p of m ? boughtBy(ctx, m) : []) {
      const o = last.get(p.key);
      if (!o || p.at > o.at) last.set(p.key, p);
    }
    return newest(
      [...last.values()],
      p => p.at,
      KNOWN_SENT,
      p => p.key,
    ).map(p => ({ key: p.key, at: p.at, storeUid: p.storeUid, price: p.price }));
  },
);

/** One item's purchases, the newest 50. Asked for when someone opens the item in History. */
export const itemHistory = spacetimedb.procedure(
  { key: t.string() },
  t.array(t.object("BoughtRow", { at: t.u64(), storeUid: t.string(), price: t.i32(), by: t.string() })),
  (ctx, { key }) =>
    ctx.withTx(tx => {
      const { onPhone, viewer } = ctx as any,
        asks = { onPhone, viewer, sender: ctx.sender };
      const m = tx.db.member.identity.find(ctx.sender),
        k = keyOf(key);
      return newest(m ? boughtBy({ ...asks, db: tx.db }, m).filter(p => p.key === k) : [], p => p.at, 50)
        .sort((a, b) => (a.at > b.at ? -1 : 1))
        .map(p => ({ at: p.at, storeUid: p.storeUid, price: p.price, by: p.by }));
    }),
);

// The last price paid for each item at each store. Older purchases stay on the server for later features.
export const myPrices = spacetimedb.view({ name: "my_prices", public: true }, t.array(purchase.rowType), ctx => {
  const m = mine(ctx);
  const last = new Map<string, any>();
  for (const p of m ? boughtBy(ctx, m) : []) {
    if (p.price < 0 || !p.storeUid) continue;
    const k = `${p.storeUid}|${p.key}`,
      o = last.get(k);
    if (!o || p.at > o.at) last.set(k, p);
  }
  return [...last.values()];
});

/** Printed words and the items they were, so a phone can name a receipt's lines itself. */
export const myReceiptNames = spacetimedb.view(
  { name: "my_receipt_names", public: true },
  t.array(receiptName.rowType),
  ctx => {
    const m = mine(ctx);
    return m
      ? shownOf(ctx, m, ctx.db.receiptName.householdId.filter(m.householdId), x => ({ key: keyOf(x.name) }))
      : [];
  },
);

export const myReceipts = spacetimedb.view({ name: "my_receipts", public: true }, t.array(receiptDone.rowType), ctx => {
  const m = mine(ctx);
  return m ? [...ctx.db.receiptDone.householdId.filter(m.householdId)] : [];
});
