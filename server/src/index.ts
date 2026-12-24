// The SpacetimeDB module: a household's rules, and the log of locked changes.
//
// Every table is private. Phones read through the views at the end, which return only their own household's rows, and
// change things only through reducers.
//
// The outbox contract (DESIGN.md): every change carries a change ID and the phone's time of the change (ms since the
// epoch). A change ID already applied does nothing. A change to an item or list that no longer exists does nothing.
// Each field keeps the time it last changed, and an older change to it is ignored. Only real errors throw: not being in
// a household, or bad input. Items and lists are named by IDs made on the phone (uid), so a phone can add an item
// offline and then edit it.

import { schema, table, t, SenderError, ScheduleAt } from "spacetimedb/server";
import { LINK_RE } from "../../shared/calendar.ts";
import { CURRENCIES, MAX_PRICE, storeCurrency } from "../../shared/money.ts";
import { MAX_QTY, addLine, lastMeasured, lineTotal, priceFits, sizeOf } from "../../shared/totals.ts";
import { STORE_KINDS, domainOf, goodSearch, kindOfSite, siteOf } from "../../shared/stores.ts";
import { DEFAULT_SECTIONS, guessSection } from "../../shared/sections.ts";
import { RECENT_MS } from "../../shared/recent.ts";
import { COUNTS, STEPS } from "../../shared/sync-stats.ts";
import { HOME_MAX, MUST_MAX, NO_ROOM, SMALL_BOX, SMALL_MAX, SNAPSHOT_MAX } from "../../shared/room.ts";
import { FIRST_CHAIN, chainOf, kept, outOf, planHash } from "../../shared/chain.ts";
import { DELETED, TAKEN_OUT } from "../../shared/out.ts";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";

const household = table(
  { name: "household" },
  {
    id: t.u64().primaryKey().autoInc(),
    name: t.string(),
    code: t.string().unique(),
    createdAt: t.timestamp(),
  },
);

const member = table(
  { name: "member" },
  {
    identity: t.identity().primaryKey(),
    householdId: t.u64().index("btree"),
    name: t.string(),
    joinedAt: t.timestamp(),
  },
);

// A device's last soft message and its join failures. A wrong code is not an error, so the failure count survives.
const deviceStatus = table(
  { name: "device_status" },
  {
    identity: t.identity().primaryKey(),
    status: t.string(),
    failures: t.u32(),
    lockedUntil: t.u64(),
  },
);

const list = table(
  { name: "list" },
  {
    uid: t.string().primaryKey(),
    householdId: t.u64().index("btree"),
    name: t.string(),
    position: t.u32(),
    nameAt: t.u64(),
    storeUid: t.string().default(""), // the store this list is usually shopped at: the store filter starts there
    storeAt: t.u64().default(0n),
  },
);

const item = table(
  { name: "item" },
  {
    uid: t.string().primaryKey(),
    householdId: t.u64().index("btree"),
    listUid: t.string().index("btree"),
    key: t.string(), // the name, lower case with single spaces: what "the same item" means
    name: t.string(),
    qty: t.u32(),
    note: t.string(),
    checked: t.bool(),
    addedBy: t.string(),
    addedAt: t.u64(),
    nameAt: t.u64(),
    qtyAt: t.u64(),
    noteAt: t.u64(),
    checkAt: t.u64(),
    sectionUid: t.string().default(""),
    sectionAt: t.u64().default(0n),
    boughtAt: t.string().default(""), // the store it was checked off at, or '' when no store was picked
    price: t.i32().default(-1), // what was paid, in cents; -1 when nobody said
    priceAt: t.u64().default(0n),
    unit: t.string().default(""), // an optional unit or form: lb, oz, gal, can, bag, box...
    unitAt: t.u64().default(0n),
    // The last time someone asked for it, and who: a new row, more of an open one, or a bought one put back. A trip
    // shows these as new, merged or not (a re-add merged into an old row never showed).
    askedAt: t.u64().default(0n),
    askedBy: t.string().default(""),
  },
);

// An item added twice is merged into the first one. Changes sent for the second uid go to the first.
const itemAlias = table(
  { name: "item_alias" },
  {
    uid: t.string().primaryKey(),
    target: t.string(),
  },
);

// Every name the household has used, for suggestions as you type.
const knownItem = table(
  { name: "known_item" },
  {
    hk: t.string().primaryKey(), // `${householdId}:${key}`
    householdId: t.u64().index("btree"),
    name: t.string(),
    count: t.u32(),
    lastAt: t.u64(),
    sectionUid: t.string().default(""), // the section it was last put in: what the household taught
  },
);

// A store the household shops at. Its kind gives search links and product lookups (shared/stores.ts).
const store = table(
  { name: "store" },
  {
    uid: t.string().primaryKey(),
    householdId: t.u64().index("btree"),
    name: t.string(),
    kind: t.string(),
    position: t.u32(),
    sectionOrder: t.string(), // section uids in this store's walking order, as JSON; '' follows the household's order
    nameAt: t.u64(),
    orderAt: t.u64(),
    positionAt: t.u64().default(0n), // when the household last reordered its stores
    uses: t.u32().default(0), // purchases recorded at this store, for "most used first"
    usesCounted: t.bool().default(false), // uses was counted from the purchase records (stores older than the counter)
  },
);

// The website of a store that is not one of the built-in kinds (any store, with its own website). Beside
// store, not in it: a new column there would break phones still on an older version.
const storeSite = table(
  { name: "store_site" },
  {
    storeUid: t.string().primaryKey(),
    householdId: t.u64().index("btree"),
    site: t.string(), // the domain: wegmans.com
    search: t.string(), // its search page with %s for the words, or ''
    at: t.u64(),
    currency: t.string().default(""), // what its prices are in, when picked; '' goes by the website, then the household
  },
);
// The currency a household counts in and the measures it shops by. No row: US dollars and US measures.
const householdRegion = table(
  { name: "household_region" },
  {
    householdId: t.u64().primaryKey(),
    currency: t.string(),
    measures: t.string(), // us or metric
  },
);

// A store section (Produce, Dairy & Eggs, ...). position is the household's usual walking order.
const section = table(
  { name: "section" },
  {
    uid: t.string().primaryKey(),
    householdId: t.u64().index("btree"),
    name: t.string(),
    position: t.u32(),
  },
);

// A product an item can be bought as at one store: at most one per item name and store. Kept by name, so it is there
// the next time the item is added.
const itemOption = table(
  { name: "item_option" },
  {
    uid: t.string().primaryKey(),
    householdId: t.u64().index("btree"),
    key: t.string(),
    storeUid: t.string(),
    product: t.string(),
    url: t.string(),
    at: t.u64(),
  },
);

// What an item costs at a store: an offer, kept by name. A store can have several (sizes, brands), each with an
// optional product, link and package size. The store's plain price, with no product, has the uid "<storeUid>|<key>".
// Separate from item_option, so a price never assigns the item to that store.
const storePrice = table(
  { name: "store_price" },
  {
    uid: t.string().primaryKey(),
    householdId: t.u64().index("btree"),
    key: t.string(),
    storeUid: t.string(),
    price: t.i32(),
    at: t.u64(),
    product: t.string().default(""),
    url: t.string().default(""),
    sizeQty: t.f64().default(0),
    sizeUnit: t.string().default(""),
    code: t.string().default(""), // the product's barcode number (UPC or EAN) or produce code, as a receipt prints it
    // Where the price came from: receipt, paid (a price paid, typed at checkout), typed, page (the store's product
    // page), search (a search snippet), or '' before 2026-12-21. Kept to tell how far a price can be trusted.
    source: t.string().default(""),
  },
);

// A recipe in the household's recipe box: imported from Paprika, a recipe link, a file or a screenshot,
// or typed. Ingredients and steps are text, one per line. Its ingredients go onto a list from the recipe's sheet.
const recipe = table(
  { name: "recipe" },
  {
    uid: t.string().primaryKey(),
    householdId: t.u64().index("btree"),
    name: t.string(),
    source: t.string(), // the recipe's web address, or where it came from ("Paprika", "Screenshot")
    servings: t.string(),
    ingredients: t.string(),
    steps: t.string(),
    notes: t.string(),
    tags: t.string(), // comma separated (Paprika's categories)
    at: t.u64(), // the last change, for newest-wins
    addedBy: t.string(),
    addedAt: t.u64(),
  },
);

// A planned meal: a recipe from the box, or words ("Leftovers", "Pizza night"), on a day.
const meal = table(
  { name: "meal" },
  {
    uid: t.string().primaryKey(),
    householdId: t.u64().index("btree"),
    day: t.string(), // YYYY-MM-DD, the household's own calendar day
    recipeUid: t.string(), // '' for words alone
    text: t.string(), // the words, or the recipe's name when planned (kept if the recipe goes)
    at: t.u64(), // the last change, for newest-wins
    addedBy: t.string(),
    addedAt: t.u64(),
  },
);

// A bought item, written when recently bought is cleared or the item is added again: for prices and usual-item
// suggestions.
const purchase = table(
  { name: "purchase" },
  {
    id: t.u64().primaryKey().autoInc(),
    householdId: t.u64().index("btree"),
    key: t.string(),
    name: t.string(),
    storeUid: t.string(),
    price: t.i32(),
    at: t.u64(),
    by: t.string(),
  },
);

// What a checked-off item came to. item.price is what one costs, so the next trip can be compared; this is the line:
// what was paid for all of it, or, where nobody said, the size that price is for, to work it out (shared/totals.ts).
// Beside the item, not in it: phones on older versions read item rows whole.
const itemPaid = table(
  { name: "item_paid" },
  {
    itemUid: t.string().primaryKey(),
    householdId: t.u64().index("btree"),
    total: t.i32(), // after discounts; -1: worked out from the price
    discount: t.i32(), // taken off already
    qty: t.f64(), // how much was bought; 0: as the item says
    unit: t.string(),
    sizeQty: t.f64(), // the size item.price is for; 0: one of the item, or all of a weighed amount
    sizeUnit: t.string(),
    currency: t.string(),
    by: t.string(), // who checked it off
    at: t.u64(),
  },
);
/**
 * The recipes an item is on the list for, each with its ingredient as the recipe says it, apart from the item's own
 * note. The recipe's name is kept too: a deleted recipe leaves the item.
 */
const itemRecipe = table(
  { name: "item_recipe" },
  {
    hk: t.string().primaryKey(), // `${itemUid}|${recipeUid}`
    householdId: t.u64().index("btree"),
    itemUid: t.string().index("btree"),
    recipeUid: t.string(),
    name: t.string(),
    line: t.string(), // "2 limes, juiced"; several of one recipe's, parted by "; "
    at: t.u64(),
  },
);
// The same for a purchase, kept for good: what cannot be recorded later. By the purchase's id. Older purchases have
// none.
const purchaseDetail = table(
  { name: "purchase_detail" },
  {
    purchaseId: t.u64().primaryKey(),
    householdId: t.u64().index("btree"),
    total: t.i32(), // -1: not known
    discount: t.i32(),
    qty: t.f64(),
    unit: t.string(),
    sizeQty: t.f64(),
    sizeUnit: t.string(),
    currency: t.string(),
    by: t.string(),
  },
);

// Receipts someone confirmed, so the same one is not recorded twice unseen (it happened). print
// is made from its day, total and prices, on the phone (shared/receipt-names.ts). Nothing of what was on it.
const receiptDone = table(
  { name: "receipt_done" },
  {
    hk: t.string().primaryKey(), // `${householdId}:${print}`
    householdId: t.u64().index("btree"),
    print: t.string(),
    at: t.u64(),
    by: t.string(),
  },
);

// Each applied change, by the phone that sent it, so the phone can drop it from its outbox even when the answer was
// lost.
const appliedChange = table(
  { name: "applied_change" },
  {
    changeId: t.string().primaryKey(),
    sender: t.identity().index("btree"),
    at: t.u64(),
  },
);

// The receipt dictionary (DESIGN.md, Receipts): what this household's receipts print for its items ("GV WHL
// MLK GAL" is Whole milk), learned when a receipt is applied, so the next receipt needs no model for that line. Read
// only by the gateway, for the household whose phone sent the photo.
const receiptName = table(
  { name: "receipt_name" },
  {
    hk: t.string().primaryKey(), // `${householdId}:${text}`
    householdId: t.u64().index("btree"),
    text: t.string(), // the line's words as shared/receipt-ocr.ts textKey gives them
    name: t.string(), // the household's item
    at: t.u64(),
  },
);

// Other names for an item: "Oreos" is also Cookies. Typed, imported, scanned or in a recipe, either name is the
// one item. Only by choice: names are apart until someone joins them.
const alsoCalled = table(
  { name: "also_called" },
  {
    hk: t.string().primaryKey(), // `${householdId}:${key}`
    householdId: t.u64().index("btree"),
    key: t.string(), // the other name, as names are compared
    name: t.string(), // as written
    target: t.string(), // the item's own name, as names are compared
    at: t.u64(),
  },
);
const ALSO_EACH = 20,
  ALSO_MAX = 500;

// A package of several with a measure: how many, and whether the measure printed is of each or of all. The
// offer's own size stays the whole package's. Apart from store_price, whose rows older phones read.
const offerPack = table(
  { name: "offer_pack" },
  {
    offerUid: t.string().primaryKey(),
    householdId: t.u64().index("btree"),
    count: t.u32(),
    how: t.string(), // each, total
    sure: t.bool(), // the text or a person said so; else it is a guess
    at: t.u64(),
  },
);

// ---- accounts
// A person is an account: a name, the phones signed in to it, and a role in a household. There is no password and no
// email. member (above) stays the row that says which household a phone has open; it is what every view and reducer
// looks up.
const account = table(
  { name: "account" },
  {
    id: t.u64().primaryKey().autoInc(),
    name: t.string(),
    createdAt: t.u64(),
  },
);
const device = table(
  { name: "device" },
  {
    identity: t.identity().primaryKey(),
    accountId: t.u64().index("btree"),
    label: t.string(), // "iPhone", "Android phone", "Computer"
    addedAt: t.u64(),
  },
);
const membership = table(
  { name: "membership" },
  {
    id: t.u64().primaryKey().autoInc(),
    accountId: t.u64().index("btree"),
    householdId: t.u64().index("btree"),
    role: t.string(), // owner or member; the app calls an owner an admin
    joinedAt: t.u64(),
  },
);
// A recovery code signs a new phone in to its account, once. Only its SHA-256 is kept: the code has 100 random bits, so
// the hash can't be turned back by guessing.
const recoveryCode = table(
  { name: "recovery_code" },
  {
    hash: t.string().primaryKey(),
    accountId: t.u64().index("btree"),
    at: t.u64(),
  },
);
// Beside household, not in it: a new column there would break phones still on an older version.
const householdState = table(
  { name: "household_state" },
  {
    householdId: t.u64().primaryKey(),
    joinOff: t.bool(),
    deleteAt: t.u64(), // 0: not being deleted
    deleteBy: t.string(),
  },
);
// When the household's join code was made. It works for 24 hours; no row, or 0, is no working code.
const codeMade = table(
  { name: "code_made" },
  {
    householdId: t.u64().primaryKey(),
    at: t.u64(),
  },
);
// Delivery, measured (release roadmap 6): counts for each day over every phone, with nothing about who. Read by
// scripts/sync-report.sh as the database's owner; no view shows them.
const syncStat = table(
  { name: "sync_stat" },
  {
    key: t.string().primaryKey(), // `${day}|${metric}|${step}`
    day: t.string().index("btree"),
    metric: t.string(), // saves, catchups (by step of shared/sync-stats.ts), waited, refused, missing, reconnects
    step: t.u32(),
    n: t.u64(),
  },
);
const syncReported = table({ name: "sync_reported" }, { identity: t.identity().primaryKey(), at: t.u64() });
// What people write under More, Send feedback, for whoever runs the app. No view shows it; scripts/feedback.sh reads
// it.
const feedback = table(
  { name: "feedback" },
  {
    id: t.u64().primaryKey().autoInc(),
    householdId: t.u64().index("btree"),
    accountId: t.u64().index("btree"),
    name: t.string(),
    text: t.string(),
    version: t.string(),
    phone: t.string(),
    at: t.u64(),
    told: t.bool(), // the alert about it was sent
  },
);
// The secret in a household's calendar link. Whoever has the link can read the meal plan, and nothing else.
const calendarLink = table(
  { name: "calendar_link" },
  {
    householdId: t.u64().primaryKey(),
    token: t.string().unique(),
    at: t.u64(),
  },
);
const householdEnd = table(
  { name: "household_end" },
  {
    id: t.u64().primaryKey().autoInc(),
    at: t.scheduleAt(),
    householdId: t.u64(),
  },
);

// ---- encrypted households (docs/ENCRYPTION.md)
// The server numbers and passes on what it can't read. For these households every table above with words in it stays
// empty, and so do the names in household, member and account. Each table has one key, so the phones' stand-in for the
// database takes them too.
const sealedHome = table(
  { name: "sealed_home" },
  {
    householdId: t.u64().primaryKey(),
    pub: t.string().unique(), // the household's random public ID: what the phones' keys are bound to
    log: t.string(), // which log this is: a new one when a phone replaced one the server lost part of
    rules: t.u32(), // which rules the state was made with: an older app is not taken from
    epoch: t.u32(), // the key in use
    seq: t.u64(), // the last change's number, its stamp and the log's hash there
    time: t.u64(),
    chain: t.string(),
    snap: t.u64(), // the snapshot's number (0: none yet) and the part that lists the others
    manifest: t.string(),
    first: t.u64(), // the first change still here
    bytes: t.u64(), // of all its boxes
    // the key its snapshot is locked with: older than the one in use, a new snapshot is due
    snapEpoch: t.u32().default(0),
  },
);
const sealedChange = table(
  { name: "sealed_change" },
  {
    key: t.string().primaryKey(), // `${householdId}:${seq}`
    cid: t.string().unique(), // `${householdId}:${id}`: a change sent twice is taken once
    seq: t.u64(),
    id: t.string(),
    who: t.string(),
    epoch: t.u32(),
    time: t.u64(),
    chain: t.string(),
    box: t.byteArray(),
    out: t.string().default(""), // a new key: who went for it (outOf). Phones take a new key from no other change
  },
);
const sealedPart = table(
  { name: "sealed_part" },
  {
    key: t.string().primaryKey(), // `${householdId}:${id}`
    householdId: t.u64().index("btree"),
    id: t.string(),
    epoch: t.u32(),
    at: t.u64(),
    now: t.bool(), // of the snapshot, and of the one before it: phones may still be fetching that
    was: t.bool(),
    box: t.byteArray(),
  },
);
/** The household's keys, locked for one phone each. A phone takes them only if the log says so. */
const sealedKey = table(
  { name: "sealed_key" },
  {
    who: t.string().primaryKey(),
    householdId: t.u64().index("btree"),
    epoch: t.u32(),
    box: t.byteArray(),
  },
);
const sealedInvite = table(
  { name: "sealed_invite" },
  {
    hash: t.string().primaryKey(), // of what the code is looked up by
    householdId: t.u64().index("btree"),
    until: t.u64(),
    box: t.byteArray(),
  },
);
const sealedRecovery = table(
  { name: "sealed_recovery" },
  {
    accountId: t.u64().primaryKey(),
    householdId: t.u64().index("btree"),
    hash: t.string().unique(),
    epoch: t.u32(),
    at: t.u64(),
    box: t.byteArray(),
    anchor: t.byteArray().default(new Uint8Array(0)), // what the code itself holds on to: made with it, never changed
    half: t.string().default(""), // a hash of the code's public half: which code the row is for
  },
);
/**
 * A code by which a person's device lets in another of theirs: the keys, locked with the code, for ten minutes and for
 * one device.
 */
const sealedLink = table(
  { name: "sealed_link" },
  {
    accountId: t.u64().primaryKey(),
    householdId: t.u64().index("btree"),
    hash: t.string().unique(), // of what the code is looked up by
    until: t.u64(),
    box: t.byteArray(),
  },
);
/** The plan's days and names, in words, for as long as a household has its calendar link on. */
const sealedPlan = table(
  { name: "sealed_plan" },
  {
    householdId: t.u64().primaryKey(),
    meals: t.string(), // JSON: shared/calendar.ts, CalendarMeal[]
    at: t.u64(),
    hash: t.string().default(""), // of the address and the plan, so a phone sees whether it is the household's
  },
);
/** The last day a person's phone was here, as days since 1970: for a household whose admins are gone. */
const lastDay = table({ name: "last_day" }, { accountId: t.u64().primaryKey(), day: t.u32() });
const adminClaim = table(
  { name: "admin_claim" },
  { accountId: t.u64().primaryKey(), householdId: t.u64().index("btree"), at: t.u64() },
);
/**
 * Public keys of phones in households not moved over yet, and a move going on: until when it may take, and whose phone
 * does it.
 */
/** Admins there were when someone claimed to be one: until then only they can demote or remove each other. */
const adminBefore = table(
  { name: "admin_before" },
  { accountId: t.u64().primaryKey(), householdId: t.u64().index("btree"), until: t.u64() },
);
/** For phones still on a version from before encryption: the ID of a list to say it on (my_lists). */
const oldApp = table({ name: "old_app" }, { householdId: t.u64().primaryKey(), listUid: t.string() });
/** Which encrypted household a phone was taken out of: a phone that holds another one lets nothing go for it. */
const takenOut = table({ name: "taken_out" }, { identity: t.identity().primaryKey(), pub: t.string() });
const phoneKey = table(
  { name: "phone_key" },
  { identity: t.identity().primaryKey(), box: t.string(), sign: t.string() },
);
const moving = table(
  { name: "moving" },
  {
    householdId: t.u64().primaryKey(),
    until: t.u64(),
    by: t.identity(),
    /** Of the parts handed in. */ bytes: t.u64().default(0n),
  },
);

/**
 * What strangers may do. No row, as on the live server: no household in words is started any more, and so many new ones
 * a day over all. A test database has a row that allows more: only the database's owner can write one (package.json,
 * publish:dev).
 */
const serverRules = table(
  { name: "server_rules" },
  { id: t.u32().primaryKey(), readable: t.bool(), homesADay: t.u32() },
);
/** Households started on a day, as days since 1970. */
const homeDay = table({ name: "home_day" }, { day: t.u32().primaryKey(), homes: t.u32() });
/**
 * What an encrypted household handed in today: the database's log on disk keeps all that was ever written, whatever is
 * held now.
 */
const sealedUse = table({ name: "sealed_use" }, { householdId: t.u64().primaryKey(), day: t.u32(), bytes: t.u64() });
/**
 * Who made this database, and whether it still takes rows from an older one (docs/ENCRYPTION.md, "Moving a household
 * over", step 5).
 */
const owner = table({ name: "owner" }, { id: t.u32().primaryKey(), identity: t.identity(), open: t.bool() });

const spacetimedb = schema({
  household,
  member,
  deviceStatus,
  list,
  item,
  itemAlias,
  knownItem,
  appliedChange,
  store,
  storeSite,
  householdRegion,
  section,
  itemOption,
  purchase,
  itemPaid,
  itemRecipe,
  purchaseDetail,
  receiptDone,
  storePrice,
  recipe,
  meal,
  receiptName,
  alsoCalled,
  offerPack,
  account,
  device,
  membership,
  recoveryCode,
  householdState,
  codeMade,
  syncStat,
  syncReported,
  feedback,
  calendarLink,
  householdEnd,
  sealedHome,
  sealedChange,
  sealedPart,
  sealedKey,
  sealedInvite,
  sealedRecovery,
  sealedPlan,
  lastDay,
  adminClaim,
  phoneKey,
  moving,
  owner,
  adminBefore,
  oldApp,
  takenOut,
  sealedLink,
  serverRules,
  homeDay,
  sealedUse,
});
export default spacetimedb;

// ---- helpers

const MAX_NAME = 80,
  MAX_NOTE = 200,
  MAX_LISTS = 20,
  MAX_ITEMS = 500,
  KEEP_CHANGES_MS = 30 * 24 * 3600 * 1000;
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const nowMs = (ctx: any) => Number(ctx.timestamp.microsSinceUnixEpoch / 1000n);
const tidy = (s: string) =>
  String(s ?? "")
    .replace(/\s+/g, " ")
    .trim();
const keyOf = (s: string) => tidy(s).toLowerCase();

/** This phone's row, for what is the same in every household. */
function hereOf(ctx: any) {
  const m = ctx.db.member.identity.find(ctx.sender);
  if (!m) throw new SenderError("this device is not in a household yet");
  return m;
}
/**
 * This phone's row, for a change in words. An encrypted household takes none, and neither does one that is moving over.
 * The words of the error matter: apps from before keep a change and try again when it has "connect" in it, and drop it
 * otherwise.
 */
function memberOf(ctx: any) {
  const m = hereOf(ctx);
  if (ctx.db.sealedHome.householdId.find(m.householdId))
    throw new SenderError("connect again with the newest version: close the app and open it");
  if (isMoving(ctx, m.householdId))
    throw new SenderError("connect again in a moment: the household is being encrypted");
  return m;
}
const isMoving = (ctx: any, householdId: bigint) =>
  (ctx.db.moving.householdId.find(householdId)?.until ?? 0n) > BigInt(nowMs(ctx));

function checkUid(uid: string) {
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(uid)) throw new SenderError("a bad item or list ID");
}

function checkName(name: string) {
  const n = tidy(name);
  if (!n) throw new SenderError("an item needs a name");
  if (n.length > MAX_NAME) throw new SenderError(`a name is at most ${MAX_NAME} characters`);
  return n;
}

function checkQty(qty: number) {
  if (!Number.isInteger(qty) || qty < 1 || qty > MAX_QTY) throw new SenderError(`a quantity is 1 to ${MAX_QTY}`);
  return qty;
}

function checkNote(note: string) {
  const n = tidy(note);
  if (n.length > MAX_NOTE) throw new SenderError(`a note is at most ${MAX_NOTE} characters`);
  return n;
}

/** True when this change was applied before. Otherwise it is recorded as applied now. */
/**
 * A change's time, trusted only as far as the server's clock allows: a phone whose clock runs fast cannot win every
 * later conflict, so its time is held to at most a minute past the server's. A change older than the server keeps
 * change IDs for (it waited offline for weeks) is dropped: its ID may already have been forgotten, so applying it could
 * apply it twice. Returns 0n for a dropped change. On a phone of an encrypted household nothing is dropped: the log
 * itself knows what was applied (shared/home.ts), and a change that waited for months still counts by its own time.
 */
function clampAt(ctx: any, clientAt: bigint): bigint {
  const now = BigInt(nowMs(ctx));
  if (!ctx.onPhone && clientAt < now - BigInt(KEEP_CHANGES_MS - 2 * 24 * 3600 * 1000)) return 0n;
  return clientAt > now + 60_000n ? now + 60_000n : clientAt;
}

function seen(ctx: any, changeId: string) {
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(changeId)) throw new SenderError("a bad change ID");
  if (ctx.onPhone) return false; // the log's own list settled that
  if (ctx.db.appliedChange.changeId.find(changeId)) return true;
  ctx.db.appliedChange.insert({ changeId, sender: ctx.sender, at: BigInt(nowMs(ctx)) });
  return false;
}

/** The household's item for a uid, following a merge, or undefined when it is gone. */
function findItem(ctx: any, householdId: bigint, uid: string) {
  const alias = ctx.db.itemAlias.uid.find(uid);
  const row = ctx.db.item.uid.find(alias ? alias.target : uid);
  return row && row.householdId === householdId ? row : undefined;
}

/** The item a name stands for, and the name said when it is another one for it. */
function called(ctx: any, householdId: bigint, name: string): { name: string; key: string; said: string } {
  const key = keyOf(name),
    a = ctx.db.alsoCalled.hk.find(`${householdId}:${key}`);
  return a
    ? { name: ctx.db.knownItem.hk.find(`${householdId}:${a.target}`)?.name ?? a.target, key: a.target, said: name }
    : { name, key, said: "" };
}
/** The name said, in the note, so whoever shops knows which: "Oreos", then what the note said already. */
const noting = (said: string, note: string) =>
  !said || note.toLowerCase().includes(said.toLowerCase())
    ? note
    : (note ? `${note}, ${said}` : said).slice(0, MAX_NOTE);

function learn(ctx: any, householdId: bigint, name: string, at: number) {
  const hk = `${householdId}:${keyOf(name)}`;
  const k = ctx.db.knownItem.hk.find(hk);
  if (k) ctx.db.knownItem.hk.update({ ...k, name, count: k.count + 1, lastAt: BigInt(at) });
  else ctx.db.knownItem.insert({ hk, householdId, name, count: 1, lastAt: BigInt(at), sectionUid: "" });
}

/** The section a new item goes in: the one the household last put it in, else a guess from its name. */
function sectionFor(ctx: any, householdId: bigint, name: string) {
  const k = ctx.db.knownItem.hk.find(`${householdId}:${keyOf(name)}`);
  if (k?.sectionUid && ctx.db.section.uid.find(k.sectionUid)) return k.sectionUid;
  const guess = guessSection(name);
  if (!guess) return "";
  return [...ctx.db.section.householdId.filter(householdId)].find((x: any) => x.name === guess)?.uid ?? "";
}

/** What is kept beside a line goes with it: what it came to, and the recipes it was for. */
const dropBeside = (ctx: any, itemUid: string) => {
  if (ctx.db.itemPaid.itemUid.find(itemUid)) ctx.db.itemPaid.itemUid.delete(itemUid);
  for (const r of [...ctx.db.itemRecipe.itemUid.filter(itemUid)]) ctx.db.itemRecipe.hk.delete(r.hk);
};
const RECIPES_EACH = 20;
/** An item is for this recipe as well, or for another of its ingredients. */
function putRecipeLink(ctx: any, row: any, r: { recipeUid: string; name: string; line: string; at: bigint }) {
  const hk = `${row.uid}|${r.recipeUid}`,
    old = ctx.db.itemRecipe.hk.find(hk);
  if (old) ctx.db.itemRecipe.hk.update({ ...old, name: r.name, line: addLine(r.line, old.line) });
  else if ([...ctx.db.itemRecipe.itemUid.filter(row.uid)].length < RECIPES_EACH)
    ctx.db.itemRecipe.insert({
      hk,
      householdId: row.householdId,
      itemUid: row.uid,
      recipeUid: r.recipeUid,
      name: r.name,
      line: r.line,
      at: r.at,
    });
}
/** Change what is known of a line's cost, keeping the rest. */
function putPaid(ctx: any, row: any, change: Record<string, unknown>) {
  const old = ctx.db.itemPaid.itemUid.find(row.uid),
    next = {
      itemUid: row.uid,
      householdId: row.householdId,
      total: -1,
      discount: 0,
      qty: 0,
      unit: "",
      sizeQty: 0,
      sizeUnit: "",
      currency: "",
      by: "",
      at: 0n,
      ...old,
      ...change,
    };
  if (old) ctx.db.itemPaid.itemUid.update(next);
  else ctx.db.itemPaid.insert(next);
}
/** What prices at a store are in: its own currency, else its website's country's, else the household's. */
function currencyAt(ctx: any, householdId: bigint, storeUid: string): string {
  const st = storeUid ? ctx.db.store.uid.find(storeUid) : null,
    web = st ? ctx.db.storeSite.storeUid.find(storeUid) : null;
  return storeCurrency(
    web?.currency ?? "",
    st ? domainOf({ kind: st.kind, site: web?.site ?? "" }) : "",
    ctx.db.householdRegion.householdId.find(householdId)?.currency ?? "",
  );
}
/** A checked item becomes a purchase record before it leaves recently bought. */
function recordPurchase(ctx: any, row: any) {
  const p = ctx.db.purchase.insert({
    id: 0n,
    householdId: row.householdId,
    key: row.key,
    name: row.name,
    storeUid: row.boughtAt,
    price: row.price,
    at: row.checkAt,
    by: row.addedBy,
  });
  const d = ctx.db.itemPaid.itemUid.find(row.uid),
    qty = d?.qty > 0 ? d.qty : row.qty,
    unit = d?.qty > 0 ? d.unit : row.unit;
  const total =
    d && d.total >= 0
      ? d.total
      : row.price >= 0
        ? (lineTotal(row.price, { qty: row.qty, unit: row.unit }, d ? { qty: d.sizeQty, unit: d.sizeUnit } : null) ??
          -1)
        : -1;
  ctx.db.purchaseDetail.insert({
    purchaseId: p.id,
    householdId: row.householdId,
    total: Math.min(total, 2 ** 31 - 1),
    discount: d?.discount ?? 0,
    qty,
    unit,
    sizeQty: d?.sizeQty ?? 0,
    sizeUnit: d?.sizeUnit ?? "",
    currency: d?.currency || currencyAt(ctx, row.householdId, row.boughtAt),
    by: d?.by || row.addedBy,
  });
  dropBeside(ctx, row.uid);
  const st = row.boughtAt ? ctx.db.store.uid.find(row.boughtAt) : null;
  if (st && st.usesCounted) ctx.db.store.uid.update({ ...st, uses: st.uses + 1 });
  else if (st) countUses(ctx, st.householdId);
}

/** Count each store's purchases from the records, once per store; after that recordPurchase keeps the count. */
function countUses(ctx: any, householdId: bigint) {
  const stores = [...ctx.db.store.householdId.filter(householdId)];
  if (stores.every((x: any) => x.usesCounted)) return;
  const n = new Map<string, number>();
  for (const p of ctx.db.purchase.householdId.filter(householdId))
    if (p.storeUid) n.set(p.storeUid, (n.get(p.storeUid) ?? 0) + 1);
  for (const x of stores)
    if (!x.usesCounted) ctx.db.store.uid.update({ ...x, uses: n.get(x.uid) ?? 0, usesCounted: true });
}

/** Default sections for a household that has none, their uids made from its id. It adds its own stores. */
function seedHousehold(ctx: any, householdId: bigint) {
  if ([...ctx.db.section.householdId.filter(householdId)].length === 0)
    DEFAULT_SECTIONS.forEach((name, i) =>
      ctx.db.section.insert({ uid: `hh${householdId}_sec_${i}`, householdId, name, position: i }),
    );
}

// The join code is made on the phone from its secure random source. The module's own random numbers are seeded from the
// transaction's time, so a code made here could be guessed.
const CODE_RE = new RegExp(`^[${CODE_ALPHABET}]{12}$`);

function setStatus(ctx: any, status: string, failed = false) {
  const s = ctx.db.deviceStatus.identity.find(ctx.sender);
  const failures = failed ? (s?.failures ?? 0) + 1 : 0;
  const lockedUntil = failures >= 5 ? BigInt(nowMs(ctx) + 15 * 60 * 1000) : failed ? (s?.lockedUntil ?? 0n) : 0n;
  const row = { identity: ctx.sender, status, failures: failures >= 5 ? 0 : failures, lockedUntil };
  if (s) ctx.db.deviceStatus.identity.update(row);
  else ctx.db.deviceStatus.insert(row);
}

/** This phone joins a household, as its account; a phone without one gets one. */
function addMember(ctx: any, householdId: bigint, name: string | null, role = "member") {
  const n = tidy(name ?? ""),
    now = BigInt(nowMs(ctx)); // null: an encrypted household's names are not for the server
  if (name !== null && (!n || n.length > 40)) throw new SenderError("a first name is 1 to 40 characters");
  let dev = ctx.db.device.identity.find(ctx.sender);
  if (!dev) {
    const a = ctx.db.account.insert({ id: 0n, name: n, createdAt: now });
    dev = ctx.db.device.insert({ identity: ctx.sender, accountId: a.id, label: "", addedAt: now });
  }
  ctx.db.member.insert({ identity: ctx.sender, householdId, name: n, joinedAt: ctx.timestamp });
  ctx.db.membership.insert({ id: 0n, accountId: dev.accountId, householdId, role, joinedAt: now });
}

const membersOf = (ctx: any, householdId: bigint): any[] => [...ctx.db.membership.householdId.filter(householdId)];
/** Accounts for a household from before 2026-12-22: each phone its own, and whoever joined first the owner. */
function ensureAccounts(ctx: any, householdId: bigint) {
  const phones = [...ctx.db.member.householdId.filter(householdId)].sort((a: any, b: any) =>
    a.joinedAt.microsSinceUnixEpoch < b.joinedAt.microsSinceUnixEpoch ? -1 : 1,
  );
  for (const p of phones as any[]) {
    if (ctx.db.device.identity.find(p.identity)) continue;
    const at = p.joinedAt.microsSinceUnixEpoch / 1000n,
      a = ctx.db.account.insert({ id: 0n, name: p.name, createdAt: at });
    ctx.db.device.insert({ identity: p.identity, accountId: a.id, label: "", addedAt: at });
    ctx.db.membership.insert({ id: 0n, accountId: a.id, householdId, role: "member", joinedAt: at });
  }
  const all = membersOf(ctx, householdId);
  if (all.length && !all.some(x => x.role === "owner")) {
    const first = all.reduce((a, b) => (b.joinedAt < a.joinedAt ? b : a));
    ctx.db.membership.id.update({ ...first, role: "owner" });
  }
}
/** This phone's member row and its account's membership. */
function meOf(ctx: any) {
  const m = hereOf(ctx);
  ensureAccounts(ctx, m.householdId);
  const accountId = ctx.db.device.identity.find(ctx.sender).accountId as bigint;
  const ms = membersOf(ctx, m.householdId).find(x => x.accountId === accountId)!;
  return { householdId: m.householdId as bigint, accountId, name: m.name as string, ms };
}
function ownerOf(ctx: any) {
  const me = meOf(ctx);
  if (me.ms.role !== "owner") throw new SenderError("only an admin of the household can do that");
  return me;
}
const stateOf = (ctx: any, householdId: bigint) =>
  ctx.db.householdState.householdId.find(householdId) ?? { householdId, joinOff: false, deleteAt: 0n, deleteBy: "" };
function putState(ctx: any, row: any) {
  if (ctx.db.householdState.householdId.find(row.householdId)) ctx.db.householdState.householdId.update(row);
  else ctx.db.householdState.insert(row);
}
/**
 * Say to a phone why it is out: without a word from here it takes it that the server lost something, and keeps what it
 * has.
 */
function tellOut(ctx: any, identity: any, status: string, householdId: bigint) {
  ctx.db.takenOut.identity.delete(identity);
  ctx.db.takenOut.insert({ identity, pub: ctx.db.sealedHome.householdId.find(householdId)?.pub ?? "" });
  const s = ctx.db.deviceStatus.identity.find(identity),
    row = { identity, failures: 0, lockedUntil: 0n, ...s, status };
  if (s) ctx.db.deviceStatus.identity.update(row);
  else ctx.db.deviceStatus.insert(row);
}
/** Take a phone off its account and out of the household. */
function dropDevice(ctx: any, identity: any) {
  const m = ctx.db.member.identity.find(identity);
  if (m) tellOut(ctx, identity, TAKEN_OUT, m.householdId);
  ctx.db.member.identity.delete(identity);
  ctx.db.device.identity.delete(identity);
  ctx.db.sealedKey.who.delete(identity.toHexString());
  ctx.db.phoneKey.identity.delete(identity);
}
/**
 * Take a person out of a household. An account in no household goes entirely, with its phones, recovery code and
 * feedback.
 */
function dropPerson(ctx: any, householdId: bigint, accountId: bigint, why = TAKEN_OUT) {
  for (const x of [...ctx.db.membership.accountId.filter(accountId)])
    if (x.householdId === householdId) ctx.db.membership.id.delete(x.id);
  const phones = [...ctx.db.device.accountId.filter(accountId)];
  for (const d of phones)
    if (ctx.db.member.identity.find(d.identity)?.householdId === householdId) {
      ctx.db.member.identity.delete(d.identity);
      tellOut(ctx, d.identity, why, householdId);
    }
  if ([...ctx.db.membership.accountId.filter(accountId)].length) return;
  for (const d of phones) {
    ctx.db.device.identity.delete(d.identity);
    ctx.db.syncReported.identity.delete(d.identity);
  }
  for (const c of [...ctx.db.recoveryCode.accountId.filter(accountId)]) ctx.db.recoveryCode.hash.delete(c.hash);
  for (const f of [...ctx.db.feedback.accountId.filter(accountId)]) ctx.db.feedback.id.delete(f.id);
  for (const d of phones) {
    ctx.db.sealedKey.who.delete(d.identity.toHexString());
    ctx.db.phoneKey.identity.delete(d.identity);
  }
  ctx.db.sealedRecovery.accountId.delete(accountId);
  ctx.db.sealedLink.accountId.delete(accountId);
  ctx.db.lastDay.accountId.delete(accountId);
  ctx.db.adminClaim.accountId.delete(accountId);
  ctx.db.adminBefore.accountId.delete(accountId);
  ctx.db.account.id.delete(accountId);
}

// ---- households and members

const HOMES_A_DAY = 50;
/** Households in words are over: phones on a version from before encryption can start or join none. */
function inWords(ctx: any) {
  if (!ctx.onPhone && !ctx.db.serverRules.id.find(0)?.readable)
    throw new SenderError("this version of the app is no longer supported. Close and reopen the app to update");
}

/** Start a household from this phone, with a Groceries list. */
export const createHousehold = spacetimedb.reducer(
  { householdName: t.string(), memberName: t.string(), listUid: t.string(), code: t.string() },
  (ctx, { householdName, memberName, listUid, code }) => {
    inWords(ctx);
    if (ctx.db.member.identity.find(ctx.sender)) throw new SenderError("this device is already in a household");
    checkUid(listUid);
    const name = tidy(householdName) || "Home";
    if (name.length > 40) throw new SenderError("a household name is at most 40 characters");
    if (!CODE_RE.test(code)) throw new SenderError("a bad household code");
    if (ctx.db.household.code.find(code)) throw new SenderError("that household code is taken; try again");
    const h = ctx.db.household.insert({ id: 0n, name, code, createdAt: ctx.timestamp });
    addMember(ctx, h.id, memberName, "owner");
    ctx.db.codeMade.insert({ householdId: h.id, at: BigInt(nowMs(ctx)) });
    ctx.db.list.insert({
      uid: listUid,
      householdId: h.id,
      name: "Groceries",
      position: 0,
      nameAt: BigInt(nowMs(ctx)),
      storeUid: "",
      storeAt: 0n,
    });
    seedHousehold(ctx, h.id);
    setStatus(ctx, "");
  },
);

/** Join with a household's code. A wrong code is a soft message; five in a row lock joining for 15 minutes. */
export const join = spacetimedb.reducer({ code: t.string(), memberName: t.string() }, (ctx, { code, memberName }) => {
  joinWith(
    ctx,
    () =>
      ctx.db.household.code.find(
        String(code ?? "")
          .toUpperCase()
          .replace(/[^A-Z0-9]/g, ""),
      ),
    memberName,
  );
});
/** The same by the code's SHA-256 (see recoverBy). Only households in words have such codes, and they get fewer. */
export const joinBy = spacetimedb.reducer({ hash: t.string(), memberName: t.string() }, (ctx, { hash, memberName }) => {
  joinWith(
    ctx,
    () => [...ctx.db.household.iter()].find((h: any) => CODE_RE.test(h.code) && hashOfCode(h.code) === hash),
    memberName,
  );
});
function joinWith(ctx: any, find: () => any, memberName: string) {
  if (ctx.db.member.identity.find(ctx.sender)) throw new SenderError("this device is already in a household");
  const s = ctx.db.deviceStatus.identity.find(ctx.sender);
  if (s && s.lockedUntil > BigInt(nowMs(ctx))) {
    setStatus(ctx, "Too many wrong codes. Try again in 15 minutes.");
    return;
  }
  const h = find();
  if (!h) {
    setStatus(ctx, "This code is invalid or has already been used.", true);
    return;
  }
  const st = stateOf(ctx, h.id);
  if (isMoving(ctx, h.id)) {
    setStatus(ctx, "That household is being encrypted. Try again in a few minutes.");
    return;
  }
  if (st.joinOff || st.deleteAt > 0n) {
    setStatus(ctx, "That household isn't letting new people join. Ask one of its admins.");
    return;
  }
  if (nowMs(ctx) - Number(ctx.db.codeMade.householdId.find(h.id)?.at ?? 0n) > CODE_MS) {
    setStatus(ctx, "That code has expired. A code works for 24 hours: ask an admin of the household for a new one.");
    return;
  }
  ensureAccounts(ctx, h.id);
  addMember(ctx, h.id, memberName);
  setStatus(ctx, "");
}

export const renameMember = spacetimedb.reducer({ memberName: t.string() }, (ctx, { memberName }) => {
  const n = tidy(memberName);
  if (!n || n.length > 40) throw new SenderError("a first name is 1 to 40 characters");
  memberOf(ctx);
  const { accountId } = meOf(ctx);
  ctx.db.account.id.update({ ...ctx.db.account.id.find(accountId)!, name: n });
  for (const d of [...ctx.db.device.accountId.filter(accountId)]) {
    const x = ctx.db.member.identity.find(d.identity);
    if (x) ctx.db.member.identity.update({ ...x, name: n });
  }
});

/**
 * Take a phone out: one of your own, or, for an owner, anyone's. The last phone of a person takes the person out too.
 */
function removePhone(ctx: any, identityHex: string) {
  memberOf(ctx);
  const me = meOf(ctx);
  const x = [...ctx.db.member.householdId.filter(me.householdId)].find(
    (x: any) => x.identity.toHexString() === identityHex,
  ) as any;
  if (!x) return null;
  const theirs = ctx.db.device.identity.find(x.identity).accountId as bigint;
  if (theirs !== me.accountId) {
    ownerOf(ctx);
    mayDrop(
      ctx,
      me.accountId,
      membersOf(ctx, me.householdId).find(y => y.accountId === theirs),
    );
  }
  if ([...ctx.db.device.accountId.filter(theirs)].length > 1) dropDevice(ctx, x.identity);
  else {
    if (theirs === me.accountId)
      throw new SenderError("this is your only device in the household. Leave the household instead");
    dropPerson(ctx, me.householdId, theirs);
  }
  return me;
}
// Phones on a version from before 2026-12-22 call this one.
export const removeMember = spacetimedb.reducer({ identityHex: t.string() }, (ctx, { identityHex }) => {
  removePhone(ctx, identityHex);
});
/**
 * Remove a phone and change the household's code in one step, so the removed phone cannot join again with the code it
 * knew. The new code is made on the phone (the server's random numbers are predictable).
 */
export const removeMemberNewCode = spacetimedb.reducer(
  { identityHex: t.string(), newCode: t.string() },
  (ctx, { identityHex, newCode }) => {
    const me = removePhone(ctx, identityHex);
    if (me) changeCode(ctx, me.householdId, newCode, false);
  },
);

/** Take a person and all their phones out, with a new join code. Owners only. */
export const removePerson = spacetimedb.reducer(
  { accountId: t.u64(), newCode: t.string() },
  (ctx, { accountId, newCode }) => {
    memberOf(ctx);
    const me = ownerOf(ctx);
    if (accountId === me.accountId) throw new SenderError("leave the household instead");
    const x = membersOf(ctx, me.householdId).find(x => x.accountId === accountId);
    if (!x) return;
    mayDrop(ctx, me.accountId, x);
    dropPerson(ctx, me.householdId, accountId);
    changeCode(ctx, me.householdId, newCode, false);
  },
);

const CLAIM_MS = 30 * 24 * 3600 * 1000;
/** For a month, someone who claimed to be an admin can't demote or remove those who were one before (30 days). */
function mayDrop(ctx: any, by: bigint, x: any) {
  const until = (id: bigint) => ctx.db.adminBefore.accountId.find(id)?.until ?? 0n,
    now = BigInt(nowMs(ctx));
  if (x && x.accountId !== by && x.role === "owner" && until(x.accountId) > now && until(by) <= now)
    throw new SenderError("someone became an admin by themselves: for 30 days the admins before that stay");
}
/** Make someone an owner, or an owner a member. There is always an owner. */
export const setOwner = spacetimedb.reducer({ accountId: t.u64(), owner: t.bool() }, (ctx, { accountId, owner }) => {
  const me = ownerOf(ctx),
    all = membersOf(ctx, me.householdId),
    x = all.find(x => x.accountId === accountId);
  if (!x) return;
  if (!owner && accountId !== me.accountId) mayDrop(ctx, me.accountId, x);
  if (!owner && !all.some(y => y.role === "owner" && y.accountId !== accountId))
    throw new SenderError("a household needs an admin: promote someone else first");
  ctx.db.membership.id.update({ ...x, role: owner ? "owner" : "member" });
});

function mayLeave(ctx: any) {
  const me = meOf(ctx),
    others = membersOf(ctx, me.householdId).filter(x => x.accountId !== me.accountId);
  if (!others.length) throw new SenderError("nobody else is in it: delete the household instead");
  if (me.ms.role === "owner" && !others.some(x => x.role === "owner"))
    throw new SenderError("promote someone else to admin first");
  return me;
}
/** Leave the household, with all your phones. */
export const leaveHousehold = spacetimedb.reducer({}, ctx => {
  memberOf(ctx);
  const me = mayLeave(ctx);
  dropPerson(ctx, me.householdId, me.accountId);
  setStatus(ctx, "");
});

/** A join code that works for 24 hours: the ones before stop working, and joining is on. Owners only. */
export const newCode = spacetimedb.reducer({ newCode: t.string() }, (ctx, { newCode }) => {
  memberOf(ctx);
  const me = ownerOf(ctx),
    st = stateOf(ctx, me.householdId);
  changeCode(ctx, me.householdId, newCode, true);
  if (st.joinOff) putState(ctx, { ...st, joinOff: false });
});

/** Let new people join with the code, or not. Owners only. */
export const setJoining = spacetimedb.reducer({ on: t.bool() }, (ctx, { on }) => {
  const me = ownerOf(ctx);
  putState(ctx, { ...stateOf(ctx, me.householdId), joinOff: !on });
});

/**
 * Make the calendar link, or a new one (the old stops working), or with '' take it away. Owners only: it shows the plan
 * to anyone.
 */
export const setCalendarLink = spacetimedb.reducer({ token: t.string() }, (ctx, { token }) => {
  memberOf(ctx);
  const { householdId } = ownerOf(ctx),
    old = ctx.db.calendarLink.householdId.find(householdId);
  if (token && !LINK_RE.test(token)) throw new SenderError("a bad calendar link");
  if (old) ctx.db.calendarLink.householdId.delete(householdId);
  if (!token) return;
  if (ctx.db.calendarLink.token.find(token)) throw new SenderError("a bad calendar link");
  ctx.db.calendarLink.insert({ householdId, token, at: BigInt(nowMs(ctx)) });
});

/** What kind of phone this is, for its owner's list of phones. */
export const nameDevice = spacetimedb.reducer({ label: t.string() }, (ctx, { label }) => {
  memberOf(ctx);
  meOf(ctx);
  ctx.db.device.identity.update({ ...ctx.db.device.identity.find(ctx.sender)!, label: tidy(label).slice(0, 30) });
});

/** Accounts for a household made before they existed. Does nothing when it has them. */
export const seedAccounts = spacetimedb.reducer({}, ctx => {
  meOf(ctx);
});

/** Keep a new recovery code's hash for this person. The one before stops working. The code itself never comes here. */
export const setRecovery = spacetimedb.reducer({ hash: t.string() }, (ctx, { hash }) => {
  memberOf(ctx);
  const me = meOf(ctx);
  if (!/^[0-9a-f]{64}$/.test(hash) || ctx.db.recoveryCode.hash.find(hash)) throw new SenderError("a bad recovery code");
  for (const c of [...ctx.db.recoveryCode.accountId.filter(me.accountId)]) ctx.db.recoveryCode.hash.delete(c.hash);
  ctx.db.recoveryCode.insert({ hash, accountId: me.accountId, at: BigInt(nowMs(ctx)) });
});
/** No recovery code any more: the one written down stops working. */
export const deleteRecovery = spacetimedb.reducer({}, ctx => {
  const me = meOf(ctx);
  for (const c of [...ctx.db.recoveryCode.accountId.filter(me.accountId)]) ctx.db.recoveryCode.hash.delete(c.hash);
});

/** Sign this phone in to an account with its recovery code, which is used up. Wrong codes count and lock as in join. */
export const recover = spacetimedb.reducer({ code: t.string(), label: t.string() }, (ctx, { code, label }) => {
  recoverWith(ctx, hashOfCode(code), label);
});
const hashOfCode = (code: string) =>
  bytesToHex(
    sha256(
      utf8ToBytes(
        String(code ?? "")
          .toUpperCase()
          .replace(/[^A-Z0-9]/g, ""),
      ),
    ),
  );
function recoverWith(ctx: any, hash: string, label: string) {
  if (ctx.db.member.identity.find(ctx.sender)) throw new SenderError("this device is already in a household");
  const s = ctx.db.deviceStatus.identity.find(ctx.sender);
  if (s && s.lockedUntil > BigInt(nowMs(ctx))) {
    setStatus(ctx, "Too many wrong codes. Try again in 15 minutes.");
    return;
  }
  const c = ctx.db.recoveryCode.hash.find(String(hash));
  const a = c && ctx.db.account.id.find(c.accountId),
    ms = a && [...ctx.db.membership.accountId.filter(a.id)][0];
  if (!c || !a || !ms) {
    setStatus(ctx, "This recovery code is invalid or has already been used.", true);
    return;
  }
  if (isMoving(ctx, ms.householdId)) {
    setStatus(ctx, "That household is being encrypted. Try again in a few minutes.");
    return;
  }
  ctx.db.recoveryCode.hash.delete(c.hash);
  if (ctx.db.device.identity.find(ctx.sender)) ctx.db.device.identity.delete(ctx.sender);
  ctx.db.device.insert({
    identity: ctx.sender,
    accountId: a.id,
    label: tidy(label).slice(0, 30),
    addedAt: BigInt(nowMs(ctx)),
  });
  ctx.db.member.insert({ identity: ctx.sender, householdId: ms.householdId, name: a.name, joinedAt: ctx.timestamp });
  setStatus(ctx, "");
}

/**
 * The same by the code's SHA-256, which is all the server has of it: a phone never sends a code it was given, since one
 * typed short of a group, or into the wrong box, may be one that opens an encrypted household.
 */
export const recoverBy = spacetimedb.reducer({ hash: t.string(), label: t.string() }, (ctx, { hash, label }) => {
  recoverWith(ctx, hash, label);
});
/** A phone's counts since its last report. At most one every nine minutes counts, and no number over 5000. */
export const reportSync = spacetimedb.reducer(
  {
    saves: t.array(t.u32()),
    catchups: t.array(t.u32()),
    waited: t.u32(),
    refused: t.u32(),
    missing: t.u32(),
    reconnects: t.u32(),
  },
  (ctx, r) => {
    hereOf(ctx);
    const now = BigInt(nowMs(ctx)),
      last = ctx.db.syncReported.identity.find(ctx.sender);
    if (last && now - last.at < 540_000n) return;
    if (r.saves.length !== STEPS.length + 1 || r.catchups.length !== STEPS.length + 1)
      throw new SenderError("a bad report");
    if (last) ctx.db.syncReported.identity.update({ ...last, at: now });
    else ctx.db.syncReported.insert({ identity: ctx.sender, at: now });
    const day = new Date(Number(now)).toISOString().slice(0, 10);
    const add = (metric: string, step: number, n: number) => {
      if (!n) return;
      const key = `${day}|${metric}|${step}`,
        old = ctx.db.syncStat.key.find(key),
        more = BigInt(Math.min(n, 5000));
      if (old) ctx.db.syncStat.key.update({ ...old, n: old.n + more });
      else ctx.db.syncStat.insert({ key, day, metric, step, n: more });
    };
    r.saves.forEach((n, i) => add("saves", i, n));
    r.catchups.forEach((n, i) => add("catchups", i, n));
    for (const c of COUNTS) add(c, 0, r[c]);
  },
);

const FEEDBACK_A_DAY = 10;
export const sendFeedback = spacetimedb.reducer(
  { text: t.string(), version: t.string(), phone: t.string() },
  (ctx, { text, version, phone }) => {
    const me = meOf(ctx),
      body = text.replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, " ").trim(),
      now = BigInt(nowMs(ctx));
    if (!body) throw new SenderError("write something first");
    if (body.length > 2000) throw new SenderError("feedback is at most 2000 characters");
    if (
      [...ctx.db.feedback.accountId.filter(me.accountId)].filter(f => now - f.at < 86_400_000n).length >= FEEDBACK_A_DAY
    )
      throw new SenderError("that is a lot for one day; try again tomorrow");
    ctx.db.feedback.insert({
      id: 0n,
      householdId: me.householdId,
      accountId: me.accountId,
      name: me.name,
      text: body,
      version: tidy(version).slice(0, 20),
      phone: tidy(phone).slice(0, 30),
      at: now,
      told: false,
    });
  },
);

// ---- deleting a household

const DELETE_AFTER_MS = 7 * 24 * 3600 * 1000;
/** Delete the household in seven days. Until then everything works, everyone is told, and any owner can stop it. */
export const deleteHousehold = spacetimedb.reducer({}, ctx => {
  const me = ownerOf(ctx),
    st = stateOf(ctx, me.householdId);
  if (st.deleteAt > 0n) return;
  const at = BigInt(nowMs(ctx) + DELETE_AFTER_MS);
  // encrypted: the phones know the name
  putState(ctx, { ...st, deleteAt: at, deleteBy: me.name || `account ${me.accountId}` });
  ctx.db.householdEnd.insert({ id: 0n, at: ScheduleAt.time(at * 1000n), householdId: me.householdId });
});
export const keepHousehold = spacetimedb.reducer({}, ctx => {
  const me = ownerOf(ctx);
  putState(ctx, { ...stateOf(ctx, me.householdId), deleteAt: 0n, deleteBy: "" });
});
/** The seven days are over: everything the household has goes. Stopped, or started again since: nothing happens. */
export const endHousehold = spacetimedb.reducer(
  { onSchedule: householdEnd },
  { timer: householdEnd.rowType },
  (ctx, { timer }) => {
    const id = timer.householdId,
      st = ctx.db.householdState.householdId.find(id);
    if (!st || st.deleteAt === 0n || st.deleteAt > BigInt(nowMs(ctx))) return;
    endNow(ctx, id);
  },
);
function endNow(ctx: any, id: bigint) {
  const db: any = ctx.db;
  for (const x of membersOf(ctx, id)) dropPerson(ctx, id, x.accountId, DELETED);
  for (const x of [...ctx.db.member.householdId.filter(id)]) ctx.db.member.identity.delete(x.identity);
  for (const tb of ["list", "item", "store", "section", "itemOption", "storePrice", "recipe", "meal"])
    for (const x of [...db[tb].householdId.filter(id)]) db[tb].uid.delete(x.uid);
  for (const tb of ["knownItem", "receiptName", "alsoCalled", "receiptDone", "itemRecipe"])
    for (const x of [...db[tb].householdId.filter(id)]) db[tb].hk.delete(x.hk);
  for (const x of [...ctx.db.purchase.householdId.filter(id)]) ctx.db.purchase.id.delete(x.id);
  for (const x of [...ctx.db.purchaseDetail.householdId.filter(id)])
    ctx.db.purchaseDetail.purchaseId.delete(x.purchaseId);
  for (const x of [...ctx.db.itemPaid.householdId.filter(id)]) ctx.db.itemPaid.itemUid.delete(x.itemUid);
  for (const x of [...ctx.db.offerPack.householdId.filter(id)]) ctx.db.offerPack.offerUid.delete(x.offerUid);
  for (const x of [...ctx.db.storeSite.householdId.filter(id)]) ctx.db.storeSite.storeUid.delete(x.storeUid);
  for (const x of [...ctx.db.feedback.householdId.filter(id)]) ctx.db.feedback.id.delete(x.id);
  ctx.db.householdState.householdId.delete(id);
  ctx.db.codeMade.householdId.delete(id);
  ctx.db.calendarLink.householdId.delete(id);
  ctx.db.householdRegion.householdId.delete(id);
  dropSealed(ctx, id);
  ctx.db.moving.householdId.delete(id);
  ctx.db.household.id.delete(id);
}

const CODE_MS = 24 * 3600 * 1000;
/** A new code. works: for the next 24 hours, else not at all (after a removal, until an owner makes one). */
function changeCode(ctx: any, householdId: bigint, code: string, works: boolean) {
  if (!CODE_RE.test(code)) throw new SenderError("a bad household code");
  if (ctx.db.household.code.find(code)) throw new SenderError("that household code is taken; try again");
  const h = ctx.db.household.id.find(householdId);
  if (h) ctx.db.household.id.update({ ...h, code });
  const row = { householdId, at: works ? BigInt(nowMs(ctx)) : 0n };
  if (ctx.db.codeMade.householdId.find(householdId)) ctx.db.codeMade.householdId.update(row);
  else ctx.db.codeMade.insert(row);
}

/** Does nothing. A phone calls it now and then to prove its connection still carries answers both ways. */
export const ping = spacetimedb.reducer({}, (ctx: any) => {
  const m = hereOf(ctx);
  if (!ctx.onPhone) {
    beHere(ctx);
    if (ctx.db.sealedHome.householdId.find(m.householdId) || isMoving(ctx, m.householdId)) return;
  }
  countUses(ctx, m.householdId);
  expireBought(ctx, m.householdId);
});
/** Remember the day a person's phone was last here, and no more than the day. */
function beHere(ctx: any) {
  const d = ctx.db.device.identity.find(ctx.sender),
    day = Math.floor(nowMs(ctx) / 86_400_000),
    old = d && ctx.db.lastDay.accountId.find(d.accountId);
  if (!d || old?.day === day) return;
  if (old) ctx.db.lastDay.accountId.update({ ...old, day });
  else ctx.db.lastDay.insert({ accountId: d.accountId, day });
  // Someone who has not been here since this is kept counts from today: else their 30 days would never begin.
  const m = ctx.db.member.identity.find(ctx.sender);
  for (const x of m ? membersOf(ctx, m.householdId) : [])
    if (!ctx.db.lastDay.accountId.find(x.accountId)) ctx.db.lastDay.insert({ accountId: x.accountId, day });
}

/**
 * Items bought over a day ago become purchase records and leave the list. Phones hide them at the same moment by
 * themselves.
 */
function expireBought(ctx: any, householdId: bigint) {
  const cutoff = BigInt(nowMs(ctx) - RECENT_MS);
  for (const x of [...ctx.db.item.householdId.filter(householdId)])
    if (x.checked && x.checkAt < cutoff) {
      recordPurchase(ctx, x);
      ctx.db.item.uid.delete(x.uid);
    }
}

/** The section a remembered item goes in when it is next added, and where it is on the lists now. */
export const setKnownSection = spacetimedb.reducer(
  { changeId: t.string(), clientAt: t.u64(), name: t.string(), sectionUid: t.string() },
  (ctx, { changeId, clientAt, name, sectionUid }) => {
    const m = memberOf(ctx);
    if (seen(ctx, changeId)) return;
    if ((clientAt = clampAt(ctx, clientAt)) === 0n) return;
    const sec = ctx.db.section.uid.find(sectionUid),
      key = keyOf(name),
      k = ctx.db.knownItem.hk.find(`${m.householdId}:${key}`);
    if (sectionUid && (!sec || sec.householdId !== m.householdId)) return;
    if (k) ctx.db.knownItem.hk.update({ ...k, sectionUid });
    for (const x of [...ctx.db.item.householdId.filter(m.householdId)])
      if (x.key === key && clientAt >= x.sectionAt) ctx.db.item.uid.update({ ...x, sectionUid, sectionAt: clientAt });
  },
);

/**
 * Rename a remembered item everywhere, from History: its products, prices, purchases and the words receipts use for it
 * go along, and so do lines with that name on the lists. A name the household has already is joined with: its own
 * product at a store, and the newer price, stay.
 */
export const renameKnown = spacetimedb.reducer(
  { changeId: t.string(), clientAt: t.u64(), from: t.string(), to: t.string() },
  (ctx, { changeId, clientAt, from, to }) => {
    const m = memberOf(ctx),
      id = m.householdId;
    if (seen(ctx, changeId)) return;
    if ((clientAt = clampAt(ctx, clientAt)) === 0n) return;
    let name = checkName(to),
      b = keyOf(name);
    const a = keyOf(from),
      old = ctx.db.knownItem.hk.find(`${id}:${a}`),
      other = ctx.db.alsoCalled.hk.find(`${id}:${b}`);
    if (!old) return;
    // Renamed to one of its own other names: that is its name now. To another item's: it joins that item.
    if (other && other.target === a) ctx.db.alsoCalled.hk.delete(other.hk);
    else if (other) {
      const c = called(ctx, id, name);
      name = c.name;
      b = c.key;
    }
    if (a === b) ctx.db.knownItem.hk.update({ ...old, name });
    else moveName(ctx, id, a, b, name);
    for (const x of [...ctx.db.item.householdId.filter(id)])
      if (x.key === a && clientAt >= x.nameAt) ctx.db.item.uid.update({ ...x, name, key: b, nameAt: clientAt });
  },
);

/**
 * Everything kept by the name a goes to b. also: a stays as another name for b, so its price at a store stays too, as a
 * product called by it (Oreos and the store's own cookies are both Cookies, each with its price); renamed, only the
 * newer price does.
 */
function moveName(ctx: any, id: bigint, a: string, b: string, name: string, also?: { name: string; uid: string }) {
  const old = ctx.db.knownItem.hk.find(`${id}:${a}`),
    there = ctx.db.knownItem.hk.find(`${id}:${b}`);
  if (old) {
    ctx.db.knownItem.hk.delete(old.hk);
    if (there)
      ctx.db.knownItem.hk.update({
        ...there,
        name,
        count: there.count + old.count,
        lastAt: there.lastAt > old.lastAt ? there.lastAt : old.lastAt,
        sectionUid: there.sectionUid || old.sectionUid,
      });
    else ctx.db.knownItem.insert({ ...old, hk: `${id}:${b}`, name });
  }
  const linked = new Set(
    [...ctx.db.itemOption.householdId.filter(id)].filter((o: any) => o.key === b).map((o: any) => o.storeUid),
  );
  for (const o of [...ctx.db.itemOption.householdId.filter(id)])
    if (o.key === a) {
      if (linked.has(o.storeUid)) ctx.db.itemOption.uid.delete(o.uid);
      else ctx.db.itemOption.uid.update({ ...o, key: b });
    }
  let n = 0;
  for (const p of [...ctx.db.storePrice.householdId.filter(id)]) {
    if (p.key !== a) continue;
    // The plain price at a store is known by its uid, which has the name in it.
    const isPlain = p.uid === `${p.storeUid}|${a}`;
    if (also) {
      const row = { ...p, key: b, product: p.product || also.name };
      if (!isPlain) {
        ctx.db.storePrice.uid.update(row);
        continue;
      }
      const uid = `${also.uid.slice(0, 56)}-${n++}`;
      ctx.db.storePrice.uid.delete(p.uid);
      ctx.db.storePrice.insert({ ...row, uid });
      movePack(ctx, p.uid, uid);
      continue;
    }
    if (!isPlain) {
      ctx.db.storePrice.uid.update({ ...p, key: b });
      continue;
    }
    const uid = `${p.storeUid}|${b}`,
      same = ctx.db.storePrice.uid.find(uid);
    ctx.db.storePrice.uid.delete(p.uid);
    if (!same) ctx.db.storePrice.insert({ ...p, uid, key: b });
    else if (same.at < p.at) ctx.db.storePrice.uid.update({ ...p, uid, key: b });
    if (!same || same.at < p.at) movePack(ctx, p.uid, uid);
    else dropPack(ctx, p.uid);
  }
  for (const p of [...ctx.db.purchase.householdId.filter(id)])
    if (p.key === a) ctx.db.purchase.id.update({ ...p, key: b, name });
  for (const r of [...ctx.db.receiptName.householdId.filter(id)])
    if (keyOf(r.name) === a) ctx.db.receiptName.hk.update({ ...r, name });
  for (const x of [...ctx.db.alsoCalled.householdId.filter(id)])
    if (x.target === a) {
      if (x.key === b) ctx.db.alsoCalled.hk.delete(x.hk);
      else ctx.db.alsoCalled.hk.update({ ...x, target: b });
    }
}

const movePack = (ctx: any, from: string, to: string) => {
  dropPack(ctx, to);
  const x = ctx.db.offerPack.offerUid.find(from);
  if (x) {
    ctx.db.offerPack.offerUid.delete(from);
    ctx.db.offerPack.insert({ ...x, offerUid: to });
  }
};

/**
 * Another name for an item, or no longer one. A name that was an item of its own joins this one: its products, prices,
 * purchases and place on the lists come along, with the name in the note. Taken back, the name is apart again from then
 * on; what joined stays.
 */
export const setAlso = spacetimedb.reducer(
  { changeId: t.string(), clientAt: t.u64(), name: t.string(), also: t.string(), on: t.bool() },
  (ctx, { changeId, clientAt, name, also, on }) => {
    const m = memberOf(ctx),
      id = m.householdId;
    if (seen(ctx, changeId)) return;
    if ((clientAt = clampAt(ctx, clientAt)) === 0n) return;
    const said = checkName(also),
      a = keyOf(said),
      c = called(ctx, id, checkName(name)),
      b = c.key,
      hk = `${id}:${a}`,
      was = ctx.db.alsoCalled.hk.find(hk);
    if (!on) {
      if (was && was.target === b && was.at <= clientAt) ctx.db.alsoCalled.hk.delete(hk);
      return;
    }
    if (a === b) return;
    if (!was) {
      const all = [...ctx.db.alsoCalled.householdId.filter(id)];
      if (all.filter((x: any) => x.target === b).length >= ALSO_EACH)
        throw new SenderError(`an item has at most ${ALSO_EACH} other names`);
      if (all.length >= ALSO_MAX) throw new SenderError(`a household keeps at most ${ALSO_MAX} other names`);
    }
    const k = ctx.db.knownItem.hk.find(`${id}:${b}`);
    if (!k) learn(ctx, id, c.name, nowMs(ctx));
    const main = k?.name ?? c.name;
    if (!was) moveName(ctx, id, a, b, main, { name: said, uid: changeId });
    const row = { hk, householdId: id, key: a, name: said, target: b, at: clientAt };
    if (was) ctx.db.alsoCalled.hk.update(row);
    else ctx.db.alsoCalled.insert(row);
    for (const x of [...ctx.db.item.householdId.filter(id)]) {
      if (x.key !== a) continue;
      const same = [...ctx.db.item.listUid.filter(x.listUid)].find((y: any) => y.key === b && y.checked === x.checked);
      if (!same) {
        ctx.db.item.uid.update({ ...x, name: main, key: b, note: noting(said, x.note) });
        continue;
      }
      ctx.db.item.uid.update({
        ...same,
        qty: x.unit === same.unit ? Math.min(MAX_QTY, same.qty + x.qty) : same.qty,
        note: noting(said, noting(x.note, same.note)),
      });
      // Two bought lines made one: what was paid for both, if both are known.
      const pa = ctx.db.itemPaid.itemUid.find(x.uid),
        pb = ctx.db.itemPaid.itemUid.find(same.uid);
      if (pa || pb)
        putPaid(
          ctx,
          same,
          pa && pb && pa.total >= 0 && pb.total >= 0
            ? {
                total: pa.total + pb.total,
                discount: pa.discount + pb.discount,
                qty: pa.unit === pb.unit && pa.qty > 0 && pb.qty > 0 ? pa.qty + pb.qty : 0,
              }
            : { total: -1, qty: 0 },
        );
      for (const r of [...ctx.db.itemRecipe.itemUid.filter(x.uid)]) putRecipeLink(ctx, same, r);
      dropBeside(ctx, x.uid);
      ctx.db.item.uid.delete(x.uid);
      ctx.db.itemAlias.insert({ uid: x.uid, target: same.uid });
    }
  },
);

/**
 * Take a name out of the household's memory (a typing mistake): no longer suggested, nor in History. Purchases stay.
 */
export const forgetItem = spacetimedb.reducer(
  { changeId: t.string(), clientAt: t.u64(), name: t.string() },
  (ctx, { changeId, clientAt, name }) => {
    const m = memberOf(ctx);
    if (seen(ctx, changeId)) return;
    if ((clientAt = clampAt(ctx, clientAt)) === 0n) return;
    const hk = `${m.householdId}:${keyOf(name)}`,
      k = ctx.db.knownItem.hk.find(hk);
    if (!k || k.lastAt > clientAt) return; // entered again since: kept
    ctx.db.knownItem.hk.delete(hk);
    for (const x of [...ctx.db.alsoCalled.householdId.filter(m.householdId)])
      if (x.target === keyOf(name)) ctx.db.alsoCalled.hk.delete(x.hk);
  },
);

// ---- lists

export const addList = spacetimedb.reducer(
  { changeId: t.string(), clientAt: t.u64(), listUid: t.string(), name: t.string() },
  (ctx, { changeId, clientAt, listUid, name }) => {
    const m = memberOf(ctx);
    if (seen(ctx, changeId)) return;
    if ((clientAt = clampAt(ctx, clientAt)) === 0n) return;
    checkUid(listUid);
    const n = tidy(name);
    if (!n || n.length > 40) throw new SenderError("a list name is 1 to 40 characters");
    if (ctx.db.list.uid.find(listUid)) return;
    const lists = [...ctx.db.list.householdId.filter(m.householdId)];
    if (lists.length >= MAX_LISTS) throw new SenderError(`a household keeps at most ${MAX_LISTS} lists`);
    ctx.db.list.insert({
      uid: listUid,
      householdId: m.householdId,
      name: n,
      position: lists.length,
      nameAt: clientAt,
      storeUid: "",
      storeAt: 0n,
    });
  },
);

export const renameList = spacetimedb.reducer(
  { changeId: t.string(), clientAt: t.u64(), listUid: t.string(), name: t.string() },
  (ctx, { changeId, clientAt, listUid, name }) => {
    const m = memberOf(ctx);
    if (seen(ctx, changeId)) return;
    if ((clientAt = clampAt(ctx, clientAt)) === 0n) return;
    const n = tidy(name);
    if (!n || n.length > 40) throw new SenderError("a list name is 1 to 40 characters");
    const l = ctx.db.list.uid.find(listUid);
    if (!l || l.householdId !== m.householdId || clientAt < l.nameAt) return;
    ctx.db.list.uid.update({ ...l, name: n, nameAt: clientAt });
  },
);

// ---- items

/**
 * Add an item. The same name already on the list is merged: an unchecked one gets the quantity added, a checked one
 * comes back with this quantity. The new uid then names the merged item.
 */
/**
 * Add an item, or add to the same item already on the list. Amounts in the same unit add up ("2 lb" and "1 lb" make 3
 * lb). A new amount in another unit replaces the old one, being the newer intent; a bare re-add of an item with a unit
 * keeps it.
 */
function addItemCore(
  ctx: any,
  m: any,
  clientAt: bigint,
  listUid: string,
  itemUid: string,
  name: string,
  qty: number,
  note: string,
  unit: string,
) {
  checkUid(itemUid);
  const c = called(ctx, m.householdId, checkName(name)),
    n = c.name,
    key = c.key,
    q = checkQty(qty),
    nt = noting(c.said, checkNote(note)),
    u = tidy(unit);
  if (u.length > 24) throw new SenderError("a unit is at most 24 characters");
  const l = ctx.db.list.uid.find(listUid);
  if (!l || l.householdId !== m.householdId) return; // the list was removed while this phone was offline
  if (ctx.db.item.uid.find(itemUid) || ctx.db.itemAlias.uid.find(itemUid)) return;
  learn(ctx, m.householdId, n, nowMs(ctx));
  const same = [...ctx.db.item.listUid.filter(listUid)].find((x: any) => x.key === key);
  if (same) {
    ctx.db.itemAlias.insert({ uid: itemUid, target: same.uid });
    if (same.checked) recordPurchase(ctx, same);
    let row;
    const asked = { askedAt: clientAt, askedBy: m.name };
    if (same.checked)
      row = {
        ...same,
        ...asked,
        checked: false,
        checkAt: clientAt,
        qty: q,
        qtyAt: clientAt,
        unit: u,
        unitAt: clientAt,
        boughtAt: "",
        price: -1,
        priceAt: clientAt,
      };
    else if (u === same.unit) row = { ...same, ...asked, qty: Math.min(MAX_QTY, same.qty + q), qtyAt: clientAt };
    else if (u) row = { ...same, ...asked, qty: q, qtyAt: clientAt, unit: u, unitAt: clientAt };
    else row = { ...same };
    // A bought item asked for by another of its names is wanted as that; one still to buy, as both. Another note joins
    // the one there is ("2%", then "whole"); for one that was bought, the new one is what is meant now.
    const wanted = c.said
      ? same.checked
        ? nt
        : noting(c.said, row.note)
      : same.checked
        ? nt || row.note
        : noting(nt, row.note);
    if (wanted !== row.note) {
      row.note = wanted;
      row.noteAt = clientAt;
    }
    ctx.db.item.uid.update(row);
    return;
  }
  if ([...ctx.db.item.householdId.filter(m.householdId)].length >= MAX_ITEMS)
    throw new SenderError(`a household keeps at most ${MAX_ITEMS} items`);
  ctx.db.item.insert({
    uid: itemUid,
    householdId: m.householdId,
    listUid,
    key,
    name: n,
    qty: q,
    note: nt,
    checked: false,
    addedBy: m.name,
    addedAt: clientAt,
    nameAt: clientAt,
    qtyAt: clientAt,
    noteAt: clientAt,
    checkAt: clientAt,
    sectionUid: sectionFor(ctx, m.householdId, n),
    sectionAt: 0n,
    boughtAt: "",
    price: -1,
    priceAt: 0n,
    unit: u,
    unitAt: u ? clientAt : 0n,
    askedAt: clientAt,
    askedBy: m.name,
  });
}

/** The first version, kept for changes queued on phones before addItemWithUnit existed. */
export const addItem = spacetimedb.reducer(
  {
    changeId: t.string(),
    clientAt: t.u64(),
    listUid: t.string(),
    itemUid: t.string(),
    name: t.string(),
    qty: t.u32(),
    note: t.string(),
  },
  (ctx, { changeId, clientAt, listUid, itemUid, name, qty, note }) => {
    const m = memberOf(ctx);
    if (seen(ctx, changeId)) return;
    if ((clientAt = clampAt(ctx, clientAt)) === 0n) return;
    addItemCore(ctx, m, clientAt, listUid, itemUid, name, qty, note, "");
  },
);

/** Add an item with its unit in one change, so the amount and the unit never arrive apart. */
export const addItemWithUnit = spacetimedb.reducer(
  {
    changeId: t.string(),
    clientAt: t.u64(),
    listUid: t.string(),
    itemUid: t.string(),
    name: t.string(),
    qty: t.u32(),
    note: t.string(),
    unit: t.string(),
  },
  (ctx, { changeId, clientAt, listUid, itemUid, name, qty, note, unit }) => {
    const m = memberOf(ctx);
    if (seen(ctx, changeId)) return;
    if ((clientAt = clampAt(ctx, clientAt)) === 0n) return;
    addItemCore(ctx, m, clientAt, listUid, itemUid, name, qty, note, unit);
  },
);

/**
 * Items added from recipes: which recipe each is for, and the ingredient. An empty ingredient takes the link off. An
 * item that is gone is passed over.
 */
export const linkRecipes = spacetimedb.reducer(
  {
    changeId: t.string(),
    clientAt: t.u64(),
    links: t.array(
      t.object("RecipeLink", { itemUid: t.string(), recipeUid: t.string(), name: t.string(), line: t.string() }),
    ),
  },
  (ctx, { changeId, clientAt, links }) => {
    const m = memberOf(ctx);
    if (seen(ctx, changeId)) return;
    if ((clientAt = clampAt(ctx, clientAt)) === 0n) return;
    if (links.length > MAX_ITEMS) throw new SenderError(`up to ${MAX_ITEMS} ingredients at a time`);
    for (const l of links) {
      checkUid(l.recipeUid);
      const row = findItem(ctx, m.householdId, l.itemUid),
        name = tidy(l.name).slice(0, 200),
        line = tidy(l.line).slice(0, MAX_NOTE);
      if (!row || !name) continue;
      if (line) putRecipeLink(ctx, row, { recipeUid: l.recipeUid, name, line, at: clientAt });
      else if (ctx.db.itemRecipe.hk.find(`${row.uid}|${l.recipeUid}`))
        ctx.db.itemRecipe.hk.delete(`${row.uid}|${l.recipeUid}`);
    }
  },
);

export const checkItem = spacetimedb.reducer(
  { changeId: t.string(), clientAt: t.u64(), itemUid: t.string(), checked: t.bool() },
  (ctx, { changeId, clientAt, itemUid, checked }) => {
    const m = memberOf(ctx);
    if (seen(ctx, changeId)) return;
    if ((clientAt = clampAt(ctx, clientAt)) === 0n) return;
    const row = findItem(ctx, m.householdId, itemUid);
    if (!row || clientAt < row.checkAt) return;
    ctx.db.item.uid.update({ ...row, checked, checkAt: clientAt });
  },
);

/**
 * Change an item's name, quantity or note. Each field takes the change only if it is newer than that field's last
 * change.
 */
export const editItem = spacetimedb.reducer(
  { changeId: t.string(), clientAt: t.u64(), itemUid: t.string(), name: t.string(), qty: t.u32(), note: t.string() },
  (ctx, { changeId, clientAt, itemUid, name, qty, note }) => {
    const m = memberOf(ctx);
    if (seen(ctx, changeId)) return;
    if ((clientAt = clampAt(ctx, clientAt)) === 0n) return;
    const c = called(ctx, m.householdId, checkName(name)),
      n = c.name,
      q = checkQty(qty),
      nt = noting(c.said, checkNote(note));
    const row = findItem(ctx, m.householdId, itemUid);
    if (!row) return;
    const next = { ...row };
    if (clientAt >= row.nameAt && n !== row.name) {
      next.name = n;
      next.key = c.key;
      next.nameAt = clientAt;
    }
    if (clientAt >= row.qtyAt && q !== row.qty) {
      next.qty = q;
      next.qtyAt = clientAt;
    }
    if (clientAt >= row.noteAt && nt !== row.note) {
      next.note = nt;
      next.noteAt = clientAt;
    }
    ctx.db.item.uid.update(next);
    if (next.name !== row.name) learn(ctx, m.householdId, n, nowMs(ctx));
  },
);

/**
 * Change only the fields this phone changed: bit 1 name, 2 quantity, 4 note. Fields left out keep whatever other phones
 * set, so editing a note never puts back a quantity someone else just changed.
 */
export const editItemFields = spacetimedb.reducer(
  {
    changeId: t.string(),
    clientAt: t.u64(),
    itemUid: t.string(),
    name: t.string(),
    qty: t.u32(),
    note: t.string(),
    fields: t.u8(),
  },
  (ctx, { changeId, clientAt, itemUid, name, qty, note, fields }) => {
    const m = memberOf(ctx);
    if (seen(ctx, changeId)) return;
    if ((clientAt = clampAt(ctx, clientAt)) === 0n) return;
    const row = findItem(ctx, m.householdId, itemUid);
    if (!row) return;
    const next = { ...row };
    if (fields & 1) {
      const c = called(ctx, m.householdId, checkName(name));
      if (clientAt >= row.nameAt && c.name !== row.name) {
        next.name = c.name;
        next.key = c.key;
        next.nameAt = clientAt;
      }
      if (c.said && !(fields & 4)) next.note = noting(c.said, row.note);
    }
    if (fields & 2) {
      const q = checkQty(qty);
      if (clientAt >= row.qtyAt && q !== row.qty) {
        next.qty = q;
        next.qtyAt = clientAt;
      }
    }
    if (fields & 4) {
      const nt = checkNote(note);
      if (clientAt >= row.noteAt && nt !== row.note) {
        next.note = nt;
        next.noteAt = clientAt;
      }
    }
    ctx.db.item.uid.update(next);
    if (next.name !== row.name) learn(ctx, m.householdId, next.name, nowMs(ctx));
  },
);

/** Delete an item. A deletion beats any edit or check-off, so it applies whatever its time. */
export const deleteItem = spacetimedb.reducer(
  { changeId: t.string(), clientAt: t.u64(), itemUid: t.string() },
  (ctx, { changeId, itemUid }) => {
    const m = memberOf(ctx);
    if (seen(ctx, changeId)) return;
    const row = findItem(ctx, m.householdId, itemUid);
    if (row) {
      dropBeside(ctx, row.uid);
      ctx.db.item.uid.delete(row.uid);
    }
  },
);

/**
 * Empty a list's recently bought items, those checked at or before the phone's time. It also tidies up, since it runs
 * on every shopping trip: change IDs older than 30 days, and merge aliases whose item is gone.
 */
export const clearChecked = spacetimedb.reducer(
  { changeId: t.string(), clientAt: t.u64(), listUid: t.string() },
  (ctx, { changeId, clientAt, listUid }) => {
    const m = memberOf(ctx);
    if (seen(ctx, changeId)) return;
    if ((clientAt = clampAt(ctx, clientAt)) === 0n) return;
    const l = ctx.db.list.uid.find(listUid);
    if (!l || l.householdId !== m.householdId) return;
    for (const x of [...ctx.db.item.listUid.filter(listUid)])
      if (x.checked && x.checkAt <= clientAt) {
        recordPurchase(ctx, x);
        ctx.db.item.uid.delete(x.uid);
      }
    // Tidying stays inside this household (it scanned every household's changes): its members' old change IDs by the
    // sender index, then a bounded look at a few hundred others (people who left, phones that never joined). Aliases
    // too: they do not say whose they are, so a bounded look at them each time (all were read).
    const cutoff = BigInt(nowMs(ctx) - KEEP_CHANGES_MS);
    for (const who of [...ctx.db.member.householdId.filter(m.householdId)])
      for (const c of [...ctx.db.appliedChange.sender.filter(who.identity)])
        if (c.at < cutoff) ctx.db.appliedChange.changeId.delete(c.changeId);
    let looked = 0;
    const stale: string[] = [];
    for (const c of ctx.db.appliedChange.iter()) {
      if (++looked > 500) break;
      if (c.at < cutoff) stale.push(c.changeId);
    }
    for (const id of stale) ctx.db.appliedChange.changeId.delete(id);
    let seenAliases = 0;
    const loose: string[] = [];
    for (const a of ctx.db.itemAlias.iter()) {
      if (++seenAliases > 500) break;
      if (!ctx.db.item.uid.find(a.target)) loose.push(a.uid);
    }
    for (const u of loose) ctx.db.itemAlias.uid.delete(u);
  },
);

// ---- sections, stores and products (milestone 4)

/** Give a household made before stores and sections existed its defaults. Does nothing when it has them. */
export const seedDefaults = spacetimedb.reducer({}, ctx => {
  seedHousehold(ctx, memberOf(ctx).householdId);
});

/** Check an item off (or back on) at a store: '' when no store was picked. */
export const checkItemAt = spacetimedb.reducer(
  { changeId: t.string(), clientAt: t.u64(), itemUid: t.string(), checked: t.bool(), storeUid: t.string() },
  (ctx, { changeId, clientAt, itemUid, checked, storeUid }) => {
    const m = memberOf(ctx);
    if (seen(ctx, changeId)) return;
    if ((clientAt = clampAt(ctx, clientAt)) === 0n) return;
    const row = findItem(ctx, m.householdId, itemUid);
    if (!row || clientAt < row.checkAt) return;
    const st = ctx.db.store.uid.find(storeUid);
    const boughtAt = checked && st && st.householdId === m.householdId ? storeUid : "";
    // Bought at a store with a known price and none given yet: that price is what was paid, until someone changes it. A
    // price that is the last store's own does not go along to the list or to another store (milk checked off at
    // Walmart, put back and bought at Aldi was still Walmart's $3.00): that store's offer has it. One typed for the
    // item itself stays, as what it is expected to cost.
    const last =
      row.boughtAt && row.boughtAt !== boughtAt && row.price >= 0
        ? offersAt(ctx, m.householdId, row.boughtAt, row.key).filter((o: any) => o.price >= 0)
        : [];
    const price = last.length === 1 && last[0].price === row.price ? -1 : row.price,
      dropped = price !== row.price;
    // With several offers there, nobody knows which was bought: the price waits for someone to enter it.
    const offers =
      boughtAt && price < 0 ? offersAt(ctx, m.householdId, boughtAt, row.key).filter((o: any) => o.price >= 0) : [];
    // Nor what a package of no known weight costs this time, where a pound of it has a price: the line is reckoned by
    // that until then.
    const near = () => {
      const c = currencyAt(ctx, m.householdId, boughtAt);
      return [...ctx.db.storePrice.householdId.filter(m.householdId)].filter(
        (o: any) => o.key === row.key && currencyAt(ctx, m.householdId, o.storeUid) === c,
      );
    };
    const known =
      offers.length === 1 && !(offers[0].sizeQty === 0 && lastMeasured(offers[0], near(), row.unit)) ? offers[0] : null;
    ctx.db.item.uid.update({
      ...row,
      checked,
      checkAt: clientAt,
      boughtAt,
      ...(known ? { price: known.price, priceAt: clientAt } : dropped ? { price, priceAt: clientAt } : {}),
    });
    // The size that price is for, so three packages are three times it.
    const size = known ? sizeOf(known, row.unit) : null;
    const none = { total: -1, discount: 0, qty: 0, unit: "", ...(dropped ? { sizeQty: 0, sizeUnit: "" } : {}) };
    if (checked)
      putPaid(ctx, row, {
        by: m.name,
        at: clientAt,
        currency: currencyAt(ctx, m.householdId, boughtAt),
        ...(size ? { ...none, sizeQty: size.qty, sizeUnit: size.unit } : dropped ? none : {}),
      });
    // not bought after all: what one costs stays
    else if (ctx.db.itemPaid.itemUid.find(row.uid)) putPaid(ctx, row, none);
  },
);

/** Put an item in a section, and teach the household's memory of that name. */
export const setSection = spacetimedb.reducer(
  { changeId: t.string(), clientAt: t.u64(), itemUid: t.string(), sectionUid: t.string() },
  (ctx, { changeId, clientAt, itemUid, sectionUid }) => {
    const m = memberOf(ctx);
    if (seen(ctx, changeId)) return;
    if ((clientAt = clampAt(ctx, clientAt)) === 0n) return;
    const sec = ctx.db.section.uid.find(sectionUid);
    if (sectionUid && (!sec || sec.householdId !== m.householdId)) return;
    const row = findItem(ctx, m.householdId, itemUid);
    if (!row || clientAt < row.sectionAt) return;
    ctx.db.item.uid.update({ ...row, sectionUid, sectionAt: clientAt });
    const k = ctx.db.knownItem.hk.find(`${m.householdId}:${row.key}`);
    if (k) ctx.db.knownItem.hk.update({ ...k, sectionUid });
  },
);

/** An item's unit or form (lb, can, bag...), or '' for none. */
export const setUnit = spacetimedb.reducer(
  { changeId: t.string(), clientAt: t.u64(), itemUid: t.string(), unit: t.string() },
  (ctx, { changeId, clientAt, itemUid, unit }) => {
    const m = memberOf(ctx);
    if (seen(ctx, changeId)) return;
    if ((clientAt = clampAt(ctx, clientAt)) === 0n) return;
    const u = tidy(unit);
    if (u.length > 24) throw new SenderError("a unit is at most 24 characters");
    const row = findItem(ctx, m.householdId, itemUid);
    if (!row || clientAt < row.unitAt) return;
    ctx.db.item.uid.update({ ...row, unit: u, unitAt: clientAt });
  },
);

/** What was paid for a checked item, in cents; -1 clears it. */
export const setPrice = spacetimedb.reducer(
  { changeId: t.string(), clientAt: t.u64(), itemUid: t.string(), cents: t.i32() },
  (ctx, { changeId, clientAt, itemUid, cents }) => {
    const m = memberOf(ctx);
    if (seen(ctx, changeId)) return;
    if ((clientAt = clampAt(ctx, clientAt)) === 0n) return;
    if (!Number.isInteger(cents) || cents < -1 || cents > MAX_PRICE) throw new SenderError("that price is too high");
    const row = findItem(ctx, m.householdId, itemUid);
    if (!row || clientAt < row.priceAt) return;
    ctx.db.item.uid.update({ ...row, price: cents, priceAt: clientAt });
    const at = row.checked && row.boughtAt && cents >= 0 ? offersAt(ctx, m.householdId, row.boughtAt, row.key) : [],
      whole = at.length === 1 && !priceFits(at[0], cents);
    // A price by hand: the line is worked out from it. One that can't be a pound's is all of it.
    if (ctx.db.itemPaid.itemUid.find(row.uid))
      putPaid(ctx, row, { total: -1, discount: 0, qty: 0, unit: "", ...(whole ? { sizeQty: 0, sizeUnit: "" } : {}) });
    // A price paid at a store is that store's price from now on, when the store has one offer (or none) for the item.
    if (row.checked && row.boughtAt && cents >= 0 && !whole) {
      const offers = at;
      if (offers.length === 1) {
        if (offers[0].at <= clientAt)
          ctx.db.storePrice.uid.update({ ...offers[0], price: cents, at: clientAt, source: "paid" });
      } else if (offers.length === 0) putStorePrice(ctx, m.householdId, row.boughtAt, row.key, cents, clientAt);
    }
  },
);

/**
 * What was paid for a line, all of it, as a receipt says: after discounts, and how much was bought. Sent after
 * setPrice.
 */
export const setPaid = spacetimedb.reducer(
  {
    changeId: t.string(),
    clientAt: t.u64(),
    itemUid: t.string(),
    total: t.i32(),
    discount: t.i32(),
    qty: t.f64(),
    unit: t.string(),
    currency: t.string(),
  },
  (ctx, { changeId, clientAt, itemUid, total, discount, qty, unit, currency }) => {
    const m = memberOf(ctx);
    if (seen(ctx, changeId)) return;
    if ((clientAt = clampAt(ctx, clientAt)) === 0n) return;
    const u = tidy(unit);
    if (
      ![total, discount].every(n => Number.isInteger(n) && n >= 0 && n <= MAX_PRICE * 10) ||
      !(qty >= 0 && qty <= MAX_QTY) ||
      u.length > 24
    )
      throw new SenderError("that total is too high");
    if (currency && !CURRENCIES.includes(currency)) throw new SenderError("an unknown currency");
    const row = findItem(ctx, m.householdId, itemUid),
      old = row && ctx.db.itemPaid.itemUid.find(row.uid);
    if (!row || (old && old.at > clientAt)) return;
    putPaid(ctx, row, { total, discount, qty, unit: u, at: clientAt, ...(currency ? { currency } : {}) });
  },
);

const offersAt = (ctx: any, householdId: bigint, storeUid: string, key: string) =>
  [...ctx.db.storePrice.householdId.filter(householdId)].filter((o: any) => o.storeUid === storeUid && o.key === key);

function putStorePrice(ctx: any, householdId: bigint, storeUid: string, key: string, cents: number, at: bigint) {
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

/**
 * Add or change an offer: a product (optional), its link, price (-1 unknown) and package size (0 unknown) at a store.
 */
const OFFER_SOURCES = ["", "receipt", "paid", "typed", "page", "search"];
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
const dropPack = (ctx: any, offerUid: string) => {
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

const MAX_RECIPES = 5000;
/** Text kept as lines: control characters out, spaces inside each line tidied, blank runs cut, held to a length. */
function lines(s: string, maxLines: number, maxChars: number, what: string) {
  const out = String(s ?? "")
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map(l =>
      l
        .replace(/[\u0000-\u001f]/g, " ")
        .replace(/\s+/g, " ")
        .trim(),
    )
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (out.length > maxChars || out.split("\n").length > maxLines)
    throw new SenderError(`a recipe's ${what} is too long`);
  return out;
}

type RecipeArgs = {
  recipeUid: string;
  name: string;
  source: string;
  servings: string;
  ingredients: string;
  steps: string;
  notes: string;
  tags: string;
};
/** Count the household's recipes once per change, not once per recipe (an import of 5000 counted 12.5 million). */
function recipeCount(ctx: any, householdId: bigint) {
  let n = 0;
  for (const _ of ctx.db.recipe.householdId.filter(householdId)) n++;
  return n;
}
/** Add or change one recipe; count is the household's recipe count, kept up to date across a batch. */
function putRecipeCore(ctx: any, m: any, at: bigint, a: RecipeArgs, count: { n: number }) {
  checkUid(a.recipeUid);
  const name = tidy(a.name);
  if (!name) throw new SenderError("a recipe needs a name");
  if (name.length > 160) throw new SenderError("a recipe name is at most 160 characters");
  const source = tidy(a.source),
    servings = tidy(a.servings),
    tags = tidy(a.tags);
  if (source.length > 600 || servings.length > 60 || tags.length > 300)
    throw new SenderError("a recipe field is too long");
  const row = {
    uid: a.recipeUid,
    householdId: m.householdId,
    name,
    source,
    servings,
    tags,
    ingredients: lines(a.ingredients, 300, 20000, "ingredient list"),
    steps: lines(a.steps, 600, 60000, "directions"),
    notes: lines(a.notes, 300, 20000, "notes"),
  };
  const old = ctx.db.recipe.uid.find(a.recipeUid);
  if (old) {
    if (old.householdId !== m.householdId || old.at > at) return;
    ctx.db.recipe.uid.update({ ...old, ...row, at });
  } else {
    if (count.n >= MAX_RECIPES) throw new SenderError(`a recipe box holds at most ${MAX_RECIPES} recipes`);
    ctx.db.recipe.insert({ ...row, at, addedBy: m.name, addedAt: BigInt(nowMs(ctx)) });
    count.n++;
  }
}

const recipeFields = {
  recipeUid: t.string(),
  name: t.string(),
  source: t.string(),
  servings: t.string(),
  ingredients: t.string(),
  steps: t.string(),
  notes: t.string(),
  tags: t.string(),
};
/** Add or change a recipe in the household's recipe box. The newest change wins. */
export const putRecipe = spacetimedb.reducer({ changeId: t.string(), clientAt: t.u64(), ...recipeFields }, (ctx, a) => {
  const m = memberOf(ctx);
  if (seen(ctx, a.changeId)) return;
  const at = clampAt(ctx, a.clientAt);
  if (at === 0n) return;
  putRecipeCore(ctx, m, at, a, { n: ctx.db.recipe.uid.find(a.recipeUid) ? 0 : recipeCount(ctx, m.householdId) });
});

const RECIPE_BATCH = 25;
/**
 * Up to 25 recipes in one change, for imports: one round trip and one count. All or none: a bad one fails the batch.
 */
export const putRecipes = spacetimedb.reducer(
  { changeId: t.string(), clientAt: t.u64(), recipes: t.array(t.object("RecipeIn", recipeFields)) },
  (ctx, { changeId, clientAt, recipes }) => {
    const m = memberOf(ctx);
    if (seen(ctx, changeId)) return;
    const at = clampAt(ctx, clientAt);
    if (at === 0n) return;
    if (recipes.length > RECIPE_BATCH) throw new SenderError(`at most ${RECIPE_BATCH} recipes at once`);
    const count = { n: recipeCount(ctx, m.householdId) };
    for (const r of recipes) putRecipeCore(ctx, m, at, r, count);
  },
);

export const deleteRecipe = spacetimedb.reducer(
  { changeId: t.string(), clientAt: t.u64(), recipeUid: t.string() },
  (ctx, { changeId, recipeUid }) => {
    const m = memberOf(ctx);
    if (seen(ctx, changeId)) return;
    const r = ctx.db.recipe.uid.find(recipeUid);
    if (r && r.householdId === m.householdId) ctx.db.recipe.uid.delete(recipeUid);
  },
);

const MAX_MEALS = 1500;
/**
 * Plan a meal on a day, or change one. The newest change wins. A household keeps its last MAX_MEALS; older ones go
 * first.
 */
export const putMeal = spacetimedb.reducer(
  {
    changeId: t.string(),
    clientAt: t.u64(),
    mealUid: t.string(),
    day: t.string(),
    recipeUid: t.string(),
    text: t.string(),
  },
  (ctx, a) => {
    const m = memberOf(ctx);
    if (seen(ctx, a.changeId)) return;
    const at = clampAt(ctx, a.clientAt);
    if (at === 0n) return;
    checkUid(a.mealUid);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(a.day)) throw new SenderError("a meal needs a day");
    if (a.recipeUid) checkUid(a.recipeUid);
    const text = tidy(a.text);
    if (!text) throw new SenderError("a meal needs a name");
    if (text.length > 160) throw new SenderError("a meal name is at most 160 characters");
    const row = { uid: a.mealUid, householdId: m.householdId, day: a.day, recipeUid: a.recipeUid, text };
    const old = ctx.db.meal.uid.find(a.mealUid);
    if (old) {
      if (old.householdId !== m.householdId || old.at > at) return;
      ctx.db.meal.uid.update({ ...old, ...row, at });
      return;
    }
    const all = [...ctx.db.meal.householdId.filter(m.householdId)];
    if (all.length >= MAX_MEALS) {
      all.sort((x, y) => (x.day < y.day ? -1 : x.day > y.day ? 1 : 0));
      for (const x of all.slice(0, all.length - MAX_MEALS + 1)) ctx.db.meal.uid.delete(x.uid);
    }
    ctx.db.meal.insert({ ...row, at, addedBy: m.name, addedAt: BigInt(nowMs(ctx)) });
  },
);

export const deleteMeal = spacetimedb.reducer(
  { changeId: t.string(), clientAt: t.u64(), mealUid: t.string() },
  (ctx, { changeId, mealUid }) => {
    const m = memberOf(ctx);
    if (seen(ctx, changeId)) return;
    const r = ctx.db.meal.uid.find(mealUid);
    if (r && r.householdId === m.householdId) ctx.db.meal.uid.delete(mealUid);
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

/** The store a list is usually shopped at, or '' for none. */
export const setListStore = spacetimedb.reducer(
  { changeId: t.string(), clientAt: t.u64(), listUid: t.string(), storeUid: t.string() },
  (ctx, { changeId, clientAt, listUid, storeUid }) => {
    const m = memberOf(ctx);
    if (seen(ctx, changeId)) return;
    if ((clientAt = clampAt(ctx, clientAt)) === 0n) return;
    const l = ctx.db.list.uid.find(listUid);
    if (!l || l.householdId !== m.householdId || clientAt < l.storeAt) return;
    const st = ctx.db.store.uid.find(storeUid);
    if (storeUid && (!st || st.householdId !== m.householdId)) return;
    ctx.db.list.uid.update({ ...l, storeUid, storeAt: clientAt });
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

// Product lookups go through the gateway (gateway/products.ts): SpacetimeDB refuses module requests to
// private addresses such as the server's SearXNG.

// ---- views: only this phone's household
// What a phone gets on every connection stays bounded however long a household uses the app:
// nothing here grows with time, and recipe text is asked for, not sent.
const CHANGES_SENT = 200,
  KNOWN_SENT = 1500;
/** The newest rows, at most max of them. of: what tells rows of one time apart, so everyone gets the same ones. */
const newest = <T>(rows: T[], when: (r: T) => bigint, max: number, of: (r: T) => string = () => "") =>
  rows.length <= max
    ? rows
    : rows.sort((a, b) => (when(a) > when(b) ? -1 : when(a) < when(b) ? 1 : of(a) < of(b) ? -1 : 1)).slice(0, max);

const mine = (ctx: any) => ctx.db.member.identity.find(ctx.sender);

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
  return m ? [...ctx.db.list.householdId.filter(m.householdId)] : [];
});

export const myItems = spacetimedb.view({ name: "my_items", public: true }, t.array(item.rowType), ctx => {
  const m = mine(ctx);
  return m ? [...ctx.db.item.householdId.filter(m.householdId)] : [];
});

export const myKnownItems = spacetimedb.view(
  { name: "my_known_items", public: true },
  t.array(knownItem.rowType),
  ctx => {
    const m = mine(ctx);
    return m
      ? newest(
          [...ctx.db.knownItem.householdId.filter(m.householdId)],
          k => k.lastAt,
          KNOWN_SENT,
          k => k.hk,
        )
      : [];
  },
);

export const myPaid = spacetimedb.view({ name: "my_paid", public: true }, t.array(itemPaid.rowType), ctx => {
  const m = mine(ctx);
  return m ? [...ctx.db.itemPaid.householdId.filter(m.householdId)] : [];
});
export const myItemRecipes = spacetimedb.view(
  { name: "my_item_recipes", public: true },
  t.array(itemRecipe.rowType),
  ctx => {
    const m = mine(ctx);
    return m ? [...ctx.db.itemRecipe.householdId.filter(m.householdId)] : [];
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
    return m ? [...ctx.db.alsoCalled.householdId.filter(m.householdId)] : [];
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

const RECIPE_TEXTS = 100,
  RECIPE_TEXT_CHARS = 400_000;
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

export const myOptions = spacetimedb.view({ name: "my_options", public: true }, t.array(itemOption.rowType), ctx => {
  const m = mine(ctx);
  return m ? [...ctx.db.itemOption.householdId.filter(m.householdId)] : [];
});

export const myStorePrices = spacetimedb.view(
  { name: "my_store_prices", public: true },
  t.array(storePrice.rowType),
  ctx => {
    const m = mine(ctx);
    return m ? [...ctx.db.storePrice.householdId.filter(m.householdId)] : [];
  },
);

/** When each item was last bought, where, and for how much (-1: not known). For History. */
export const myLastBought = spacetimedb.view(
  { name: "my_last_bought", public: true },
  t.array(t.object("LastBoughtRow", { key: t.string(), at: t.u64(), storeUid: t.string(), price: t.i32() })),
  ctx => {
    const m = mine(ctx),
      last = new Map<string, any>();
    for (const p of m ? ctx.db.purchase.householdId.filter(m.householdId) : []) {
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
      const m = tx.db.member.identity.find(ctx.sender),
        k = keyOf(key);
      return newest(
        m ? [...tx.db.purchase.householdId.filter(m.householdId)].filter(p => p.key === k) : [],
        p => p.at,
        50,
      )
        .sort((a, b) => (a.at > b.at ? -1 : 1))
        .map(p => ({ at: p.at, storeUid: p.storeUid, price: p.price, by: p.by }));
    }),
);

// The last price paid for each item at each store. Older purchases stay on the server for later features.
export const myPrices = spacetimedb.view({ name: "my_prices", public: true }, t.array(purchase.rowType), ctx => {
  const m = mine(ctx);
  const last = new Map<string, any>();
  for (const p of m ? ctx.db.purchase.householdId.filter(m.householdId) : []) {
    if (p.price < 0 || !p.storeUid) continue;
    const k = `${p.storeUid}|${p.key}`,
      o = last.get(k);
    if (!o || p.at > o.at) last.set(k, p);
  }
  return [...last.values()];
});

const RECEIPTS_KEPT = 500;
/** A receipt was confirmed. Again: the first time stays. */
export const noteReceipt = spacetimedb.reducer(
  { changeId: t.string(), clientAt: t.u64(), print: t.string() },
  (ctx, { changeId, clientAt, print }) => {
    const m = memberOf(ctx);
    if (seen(ctx, changeId)) return;
    if ((clientAt = clampAt(ctx, clientAt)) === 0n || !/^[0-9a-f]{16}$/.test(print)) return;
    const hk = `${m.householdId}:${print}`;
    if (ctx.db.receiptDone.hk.find(hk)) return;
    ctx.db.receiptDone.insert({ hk, householdId: m.householdId, print, at: clientAt, by: m.name });
    const all = [...ctx.db.receiptDone.householdId.filter(m.householdId)];
    if (all.length > RECEIPTS_KEPT)
      for (const r of all.sort((a: any, b: any) => (a.at < b.at ? -1 : 1)).slice(0, all.length - RECEIPTS_KEPT))
        ctx.db.receiptDone.hk.delete(r.hk);
  },
);
/** Printed words and the items they were, so a phone can name a receipt's lines itself. */
export const myReceiptNames = spacetimedb.view(
  { name: "my_receipt_names", public: true },
  t.array(receiptName.rowType),
  ctx => {
    const m = mine(ctx);
    return m ? [...ctx.db.receiptName.householdId.filter(m.householdId)] : [];
  },
);
export const myReceipts = spacetimedb.view({ name: "my_receipts", public: true }, t.array(receiptDone.rowType), ctx => {
  const m = mine(ctx);
  return m ? [...ctx.db.receiptDone.householdId.filter(m.householdId)] : [];
});

const RECEIPT_NAMES_MAX = 3000; // per household: the oldest go first
/** A receipt applied on the phone: each line's words and the item it was. Up to 120 lines. */
export const learnReceipt = spacetimedb.reducer(
  {
    changeId: t.string(),
    clientAt: t.u64(),
    pairs: t.array(t.object("ReceiptPair", { text: t.string(), name: t.string() })),
  },
  (ctx, { changeId, clientAt, pairs }) => {
    const m = memberOf(ctx);
    if (seen(ctx, changeId)) return;
    if ((clientAt = clampAt(ctx, clientAt)) === 0n) return;
    if (pairs.length > 120) throw new SenderError("a receipt is up to 120 lines");
    for (const p of pairs) {
      const text = String(p.text),
        name = String(p.name).trim();
      if (!/^[\p{L}\p{N}][\p{L}\p{M}\p{N} ]{0,59}$/u.test(text) || !name || name.length > 80) continue;
      const hk = `${m.householdId}:${text}`,
        old = ctx.db.receiptName.hk.find(hk);
      if (old) {
        if (old.at <= clientAt) ctx.db.receiptName.hk.update({ ...old, name, at: clientAt });
      } else ctx.db.receiptName.insert({ hk, householdId: m.householdId, text, name, at: clientAt });
    }
    const rows = [...ctx.db.receiptName.householdId.filter(m.householdId)];
    if (rows.length > RECEIPT_NAMES_MAX) {
      rows.sort((a: any, b: any) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
      for (const r of rows.slice(0, rows.length - RECEIPT_NAMES_MAX)) ctx.db.receiptName.hk.delete(r.hk);
    }
  },
);

// ---- encrypted households: what their phones send (docs/ENCRYPTION.md)

const BOX_MAX = 4 * 1024 * 1024,
  KEY_MAX = 64 * 1024,
  DAY_MAX = 64 * 1024 * 1024,
  PARTS_MAX = 2000,
  LIST_MAX = 200,
  ID_RE = /^[A-Za-z0-9_-]{8,64}$/,
  HEX32 = /^[0-9a-f]{32}$/,
  HEX64 = /^[0-9a-f]{64}$/;
const OLD_APP = "this household needs the newest version of the app",
  OLD_KEY = "the household has a new key",
  BEHIND = "the household has moved on";

/** This phone's encrypted household, checked to be the one its keys are for. */
function sealedOf(ctx: any, home: string) {
  const m = hereOf(ctx),
    s = ctx.db.sealedHome.householdId.find(m.householdId);
  if (!s || s.pub !== home) throw new SenderError("this device is not in that household");
  return s;
}
const boxOf = (box: Uint8Array) => {
  if (box.length < 44 || box.length > BOX_MAX) throw new SenderError("that is too much for one change");
  return box;
};
/** A box with keys: for a phone, an invite, a recovery code. */
const keyBoxOf = (box: Uint8Array) => {
  if (box.length < 44 || box.length > KEY_MAX) throw new SenderError("a bad key");
  return box;
};
/**
 * Count what a household hands in. Over a day's worth, its phones keep what they have and try again: nothing is lost
 * (web/src/store.ts).
 */
/** Beyond the day's limit, for what must not wait: taking someone out, leaving, signing out. */
const DAY_MORE = 8 * 1024 * 1024;
function spend(ctx: any, householdId: bigint, bytes: number, must = false) {
  const day = Math.floor(nowMs(ctx) / 86_400_000),
    old = ctx.db.sealedUse.householdId.find(householdId),
    used = (old?.day === day ? old.bytes : 0n) + BigInt(bytes);
  if (used > BigInt(DAY_MAX + (must ? DAY_MORE : 0)))
    throw new SenderError("the household has reached today's limit. Its changes will sync tomorrow");
  if (old) ctx.db.sealedUse.householdId.update({ householdId, day, bytes: used });
  else ctx.db.sealedUse.insert({ householdId, day, bytes: used });
}
/**
 * Give a change the next number and stamp, and put it in the log. A change that is there already is taken as it was.
 */
function append(
  ctx: any,
  s: any,
  c: { id: string; rules: number; epoch: number; box: Uint8Array },
  out = "",
  must = false,
) {
  if (!ID_RE.test(c.id)) throw new SenderError("a bad change ID");
  const cid = `${s.householdId}:${c.id}`;
  if (ctx.db.sealedChange.cid.find(cid)) return null;
  if (c.rules !== s.rules) throw new SenderError(c.rules < s.rules ? OLD_APP : BEHIND);
  if (c.epoch !== s.epoch) throw new SenderError(OLD_KEY);
  // Full, it still takes small changes: deleting is one, and in a household that refused it nothing could make room.
  if (
    s.bytes + BigInt(boxOf(c.box).length) >
    BigInt(must ? MUST_MAX : c.box.length <= SMALL_BOX ? SMALL_MAX : HOME_MAX)
  )
    throw new SenderError(NO_ROOM);
  spend(ctx, s.householdId, c.box.length + 300, must);
  // Two changes may be stamped before they get their turn, in the other order: a stamp is never before the last one.
  const seq = s.seq + 1n,
    now = BigInt(nowMs(ctx)),
    time = now > s.time ? now : s.time,
    who = ctx.sender.toHexString();
  const chain = chainOf(s.chain, {
    seq: Number(seq),
    time: Number(time),
    who,
    epoch: s.epoch,
    id: c.id,
    out,
    box: c.box,
  });
  ctx.db.sealedChange.insert({
    key: `${s.householdId}:${seq}`,
    cid,
    seq,
    id: c.id,
    who,
    epoch: s.epoch,
    time,
    chain,
    box: c.box,
    out,
  });
  const next = { ...s, seq, time, chain, bytes: s.bytes + BigInt(c.box.length) };
  ctx.db.sealedHome.householdId.update(next);
  beHere(ctx);
  return next;
}

/**
 * Start an encrypted household from this phone. Its name, list and sections are its first change, which the phone sends
 * next.
 */
export const startSealed = spacetimedb.reducer(
  { home: t.string(), log: t.string(), rules: t.u32() },
  (ctx, { home, log, rules }) => {
    if (ctx.db.member.identity.find(ctx.sender)) throw new SenderError("this device is already in a household");
    if (!HEX32.test(home) || !HEX32.test(log) || ctx.db.sealedHome.pub.find(home))
      throw new SenderError("a bad household ID");
    const day = Math.floor(nowMs(ctx) / 86_400_000),
      today = ctx.db.homeDay.day.find(day),
      homes = (today?.homes ?? 0) + 1;
    if (homes > (ctx.db.serverRules.id.find(0)?.homesADay ?? HOMES_A_DAY))
      throw new SenderError("no new households can be created today. Try again tomorrow");
    if (today) ctx.db.homeDay.day.update({ day, homes });
    else ctx.db.homeDay.insert({ day, homes });
    const h = ctx.db.household.insert({ id: 0n, name: "", code: `sealed ${home}`, createdAt: ctx.timestamp });
    addMember(ctx, h.id, null, "owner");
    ctx.db.sealedHome.insert({
      householdId: h.id,
      pub: home,
      log,
      rules,
      epoch: 1,
      seq: 0n,
      time: BigInt(nowMs(ctx)),
      chain: FIRST_CHAIN,
      snap: 0n,
      manifest: "",
      first: 1n,
      bytes: 0n,
      snapEpoch: 0,
    });
    beHere(ctx);
    setStatus(ctx, "");
  },
);

/** A locked change, for the household's log. */
export const sealChange = spacetimedb.reducer(
  { home: t.string(), id: t.string(), rules: t.u32(), epoch: t.u32(), box: t.byteArray() },
  (ctx, c) => {
    append(ctx, sealedOf(ctx, c.home), c);
  },
);

/**
 * A piece of a snapshot, before the snapshot itself: kept for a day, so an upload that stopped goes on where it was.
 */
export const putPart = spacetimedb.reducer(
  { home: t.string(), id: t.string(), epoch: t.u32(), box: t.byteArray() },
  (ctx, { home, id, epoch, box }) => {
    const s = sealedOf(ctx, home),
      key = `${s.householdId}:${id}`;
    if (!ID_RE.test(id)) throw new SenderError("a bad part ID");
    if (ctx.db.sealedPart.key.find(key)) return;
    // Parts of uploads that never came to an end make room, before a household can fill up with them.
    let bytes = s.bytes;
    if (bytes + BigInt(boxOf(box).length) > BigInt(HOME_MAX) / 2n)
      for (const p of [...ctx.db.sealedPart.householdId.filter(s.householdId)])
        if (!p.now && !p.was && BigInt(nowMs(ctx)) - p.at > 86_400_000n) {
          ctx.db.sealedPart.key.delete(p.key);
          bytes -= BigInt(p.box.length);
        }
    // A snapshot is what makes room again, so it may go over what changes may.
    if (bytes + BigInt(box.length) > BigInt(SNAPSHOT_MAX)) throw new SenderError(NO_ROOM);
    spend(ctx, s.householdId, box.length);
    ctx.db.sealedPart.insert({
      key,
      householdId: s.householdId,
      id,
      epoch,
      at: BigInt(nowMs(ctx)),
      now: false,
      was: false,
      box,
    });
    ctx.db.sealedHome.householdId.update({ ...s, bytes: bytes + BigInt(box.length) });
  },
);

/**
 * The listed parts become the snapshot. What only the one before the last needed goes: its parts, and the changes up to
 * it.
 */
function takeSnapshot(ctx: any, s: any, manifest: string, parts: string[], change: Record<string, unknown>) {
  const list = new Set(parts),
    now = BigInt(nowMs(ctx)),
    rows = [...ctx.db.sealedPart.householdId.filter(s.householdId)] as any[],
    here = new Set(rows.map(p => p.id));
  if (!list.has(manifest) || list.size > PARTS_MAX || parts.some(p => !here.has(p)))
    throw new SenderError("a part of the snapshot is missing");
  let bytes = s.bytes;
  for (const p of rows) {
    const was = p.now,
      is = list.has(p.id);
    if (!was && !is && (p.was || now - p.at > 86_400_000n)) {
      ctx.db.sealedPart.key.delete(p.key);
      bytes -= BigInt(p.box.length);
    } else if (p.now !== is || p.was !== was) ctx.db.sealedPart.key.update({ ...p, now: is, was });
  }
  let first = s.first;
  for (; first <= s.snap; first++) {
    const c = ctx.db.sealedChange.key.find(`${s.householdId}:${first}`);
    if (c) {
      bytes -= BigInt(c.box.length);
      ctx.db.sealedChange.key.delete(c.key);
    }
  }
  ctx.db.sealedHome.householdId.update({
    ...s,
    manifest,
    first,
    bytes,
    snapEpoch: rows.find(p => p.id === manifest)!.epoch,
    ...change,
  });
}
/** A snapshot as of a number. Of two phones that make one, the second is told the household has moved on. */
export const commitSnapshot = spacetimedb.reducer(
  {
    home: t.string(),
    log: t.string(),
    base: t.u64(),
    seq: t.u64(),
    rules: t.u32(),
    manifest: t.string(),
    parts: t.array(t.string()),
  },
  (ctx, { home, log, base, seq, rules, manifest, parts }) => {
    const s = sealedOf(ctx, home);
    if (rules < s.rules) throw new SenderError(OLD_APP);
    // New rules start from here: no change made under the old ones may come after.
    if (
      s.log !== log ||
      s.snap !== base ||
      seq < base ||
      (seq === base && rules <= s.rules) ||
      seq > s.seq ||
      (rules > s.rules && seq !== s.seq)
    )
      throw new SenderError(BEHIND);
    // Locked with the key before, just as that one changed: nothing vouches for it, so no phone could take it.
    const list = ctx.db.sealedPart.key.find(`${s.householdId}:${manifest}`);
    if (list && list.epoch !== s.epoch) throw new SenderError(BEHIND);
    takeSnapshot(ctx, s, manifest, parts, { snap: seq, rules });
  },
);

const KeyBox = t.object("KeyBox", { who: t.string(), box: t.byteArray() }),
  RecoveryBox = t.object("RecoveryBox", { accountId: t.u64(), half: t.string(), box: t.byteArray() });
/**
 * The new key, locked for each phone and recovery code that stays. Whoever is not listed keeps what they had, which
 * opens nothing new.
 */
function handOut(
  ctx: any,
  s: any,
  epoch: number,
  keys: { who: string; box: Uint8Array }[],
  recoveries: { accountId: bigint; half: string; box: Uint8Array }[],
) {
  if (keys.length > LIST_MAX || recoveries.length > LIST_MAX) throw new SenderError("too many devices");
  spend(
    ctx,
    s.householdId,
    [...keys, ...recoveries].reduce((n, k) => n + k.box.length, 0),
    true,
  );
  for (const k of [...ctx.db.sealedKey.householdId.filter(s.householdId)]) ctx.db.sealedKey.who.delete(k.who);
  const members = new Set(
    [...ctx.db.member.householdId.filter(s.householdId)].map((m: any) => m.identity.toHexString()),
  );
  for (const k of keys)
    if (members.has(k.who))
      ctx.db.sealedKey.insert({ who: k.who, householdId: s.householdId, epoch, box: keyBoxOf(k.box) });
  for (const x of recoveries) {
    const old = ctx.db.sealedRecovery.accountId.find(x.accountId);
    if (old && old.householdId === s.householdId && old.half === x.half)
      ctx.db.sealedRecovery.accountId.update({ ...old, epoch, box: keyBoxOf(x.box) });
  }
  // A code whose person got no new box opens nothing any more; nor one that is not the household's own any more, in a
  // server put back from an older copy. Without the row the person is asked for a new one.
  for (const x of [...ctx.db.sealedRecovery.householdId.filter(s.householdId)])
    if (x.epoch !== epoch) ctx.db.sealedRecovery.accountId.delete(x.accountId);
  for (const i of [...ctx.db.sealedInvite.householdId.filter(s.householdId)]) ctx.db.sealedInvite.hash.delete(i.hash);
  for (const l of [...ctx.db.sealedLink.householdId.filter(s.householdId)])
    ctx.db.sealedLink.accountId.delete(l.accountId);
}
/**
 * A new key for the household, and who is out, in one step: the change that says so, the key's boxes and the removal.
 * Only as the next change after what the phone has seen, so nobody who joined meanwhile is left without it.
 */
export const rekey = spacetimedb.reducer(
  {
    home: t.string(),
    id: t.string(),
    rules: t.u32(),
    epoch: t.u32(),
    seq: t.u64(),
    box: t.byteArray(),
    keys: t.array(KeyBox),
    recoveries: t.array(RecoveryBox),
    accounts: t.array(t.u64()),
    phones: t.array(t.string()),
  },
  (ctx, { home, id, rules, epoch, seq, box, keys, recoveries, accounts, phones }) => {
    const s = sealedOf(ctx, home),
      me = meOf(ctx),
      all = membersOf(ctx, s.householdId);
    if (s.seq !== seq) throw new SenderError(BEHIND);
    for (const a of accounts) {
      if (a === me.accountId) throw new SenderError("leave the household instead");
      const x = all.find(x => x.accountId === a);
      if (x) {
        ownerOf(ctx);
        mayDrop(ctx, me.accountId, x);
      }
    }
    for (const who of phones) {
      const d = [...ctx.db.member.householdId.filter(s.householdId)].find(
          (m: any) => m.identity.toHexString() === who,
        ) as any,
        dev = d && ctx.db.device.identity.find(d.identity);
      if (dev && dev.accountId !== me.accountId) {
        ownerOf(ctx);
        mayDrop(
          ctx,
          me.accountId,
          all.find(x => x.accountId === dev.accountId),
        );
      }
      if (who === ctx.sender.toHexString()) throw new SenderError("leave the household instead");
    }
    const next = append(ctx, s, { id, rules, epoch, box }, outOf(accounts, phones), true);
    if (!next) return;
    for (const a of accounts) if (all.some(x => x.accountId === a)) dropPerson(ctx, s.householdId, a);
    for (const who of phones)
      for (const m of [...ctx.db.member.householdId.filter(s.householdId)] as any[])
        if (m.identity.toHexString() === who) dropDevice(ctx, m.identity);
    ctx.db.sealedHome.householdId.update({ ...next, epoch: epoch + 1 });
    handOut(ctx, next, epoch + 1, keys, recoveries);
  },
);

/**
 * Leave, with all your phones: the change that says so goes into the log, and the next phone makes a new key. An empty
 * box is from a phone that has no key, and takes out that phone alone: its person's others are good, and so is their
 * recovery code. Only where it is the last of the person, the person goes; and only where it is the last of all, the
 * household, which nobody can read any more.
 */
export const leaveSealed = spacetimedb.reducer(
  { home: t.string(), id: t.string(), rules: t.u32(), epoch: t.u32(), box: t.byteArray() },
  (ctx, c) => {
    const s = sealedOf(ctx, c.home),
      me = c.box.length ? mayLeave(ctx) : meOf(ctx);
    if (c.box.length) append(ctx, s, c, "", true);
    else if ([...ctx.db.device.accountId.filter(me.accountId)].length > 1) {
      dropDevice(ctx, ctx.sender);
      setStatus(ctx, "");
      return;
    } else if (membersOf(ctx, s.householdId).length === 1) {
      endNow(ctx, s.householdId);
      setStatus(ctx, "");
      return;
    }
    dropPerson(ctx, s.householdId, me.accountId);
    setStatus(ctx, "");
  },
);

function putInvite(ctx: any, home: string, lookup: string, box: Uint8Array, until: number) {
  const s = sealedOf(ctx, home),
    st = stateOf(ctx, s.householdId);
  ownerOf(ctx);
  if (!HEX64.test(lookup) || until <= nowMs(ctx)) throw new SenderError("a bad invite");
  for (const i of [...ctx.db.sealedInvite.householdId.filter(s.householdId)]) ctx.db.sealedInvite.hash.delete(i.hash);
  ctx.db.sealedInvite.insert({
    hash: kept(lookup),
    householdId: s.householdId,
    until: BigInt(Math.min(until, nowMs(ctx) + CODE_MS)),
    box: keyBoxOf(box),
  });
  spend(ctx, s.householdId, box.length);
  if (st.joinOff) putState(ctx, { ...st, joinOff: false });
}
/**
 * An invite's box, for as long as the household's own invite goes on, and a day at most. Owners only. The one before
 * stops working.
 */
export const offerInvite = spacetimedb.reducer(
  { home: t.string(), lookup: t.string(), box: t.byteArray(), until: t.u64() },
  (ctx, { home, lookup, box, until }) => putInvite(ctx, home, lookup, box, Number(until)),
);
/** The same for a day, as apps from before 2026-12-23 ask for it. */
export const setInvite = spacetimedb.reducer(
  { home: t.string(), lookup: t.string(), box: t.byteArray() },
  (ctx, { home, lookup, box }) => putInvite(ctx, home, lookup, box, nowMs(ctx) + CODE_MS),
);
/** What an invite's or a recovery code's lookup finds. Nothing, if there is none: the phone asks before it joins. */
export const findCode = spacetimedb.procedure(
  { lookup: t.string(), recovery: t.bool() },
  t.array(
    t.object("CodeRow", {
      home: t.string(),
      accountId: t.u64(),
      epoch: t.u32(),
      box: t.byteArray(),
      anchor: t.byteArray(),
    }),
  ),
  (ctx, { lookup, recovery }) =>
    ctx.withTx(tx => {
      const x: any = recovery
          ? tx.db.sealedRecovery.hash.find(kept(lookup))
          : tx.db.sealedInvite.hash.find(kept(lookup)),
        s = x && tx.db.sealedHome.householdId.find(x.householdId);
      if (!s || (!recovery && x.until < BigInt(nowMs(tx)))) return [];
      return [
        {
          home: s.pub,
          accountId: recovery ? x.accountId : 0n,
          epoch: recovery ? x.epoch : s.epoch,
          box: x.box,
          anchor: recovery ? x.anchor : new Uint8Array(0),
        },
      ];
    }),
);
/** Join with an invite. The phone has opened its box by then, and says who it is in its first change. */
export const joinSealed = spacetimedb.reducer({ lookup: t.string() }, (ctx, { lookup }) => {
  if (ctx.db.member.identity.find(ctx.sender)) throw new SenderError("this device is already in a household");
  comeIn(ctx, invited(ctx, lookup));
});
/** The household an invite is for, if it still lets someone in. */
function invited(ctx: any, lookup: string): bigint {
  const i = ctx.db.sealedInvite.hash.find(kept(lookup)),
    st = i && stateOf(ctx, i.householdId);
  if (!i || i.until < BigInt(nowMs(ctx))) throw new SenderError("this invite has expired. Ask an admin for a new one");
  if (st.deleteAt > 0n || membersOf(ctx, i.householdId).length >= LIST_MAX)
    throw new SenderError("that household is not letting new people join");
  return i.householdId;
}
function comeIn(ctx: any, householdId: bigint) {
  if (ctx.db.device.identity.find(ctx.sender)) ctx.db.device.identity.delete(ctx.sender);
  addMember(ctx, householdId, null);
  beHere(ctx);
  setStatus(ctx, "");
}
/**
 * From one household into another, all or nothing (left first and joined after, a person whose invite had ended in
 * between had neither). box: the change that says they left, for those who stay; empty for the only person of a
 * household, which ends with them.
 */
export const switchSealed = spacetimedb.reducer(
  { lookup: t.string(), home: t.string(), id: t.string(), rules: t.u32(), epoch: t.u32(), box: t.byteArray() },
  (ctx, { lookup, ...c }) => {
    const s = sealedOf(ctx, c.home),
      to = invited(ctx, lookup),
      me = c.box.length ? mayLeave(ctx) : meOf(ctx);
    if (to === s.householdId) throw new SenderError("you are already in this household");
    if (c.box.length) {
      append(ctx, s, c, "", true);
      dropPerson(ctx, s.householdId, me.accountId);
    } else if (membersOf(ctx, s.householdId).length > 1)
      throw new SenderError("someone else has joined your household. Open the invite again");
    else endNow(ctx, s.householdId);
    comeIn(ctx, to);
  },
);
/**
 * Sign this phone in as the person whose recovery code it has. The code stays: a phone cut off before its first change
 * got through comes back with it, and one that is in makes it work again (Keeper.renew).
 */
export const recoverSealed = spacetimedb.reducer({ lookup: t.string() }, (ctx, { lookup }) => {
  const x = ctx.db.sealedRecovery.hash.find(kept(lookup)),
    a = x && ctx.db.account.id.find(x.accountId);
  if (!x || !a) throw new SenderError("this recovery code is invalid");
  // A phone of that person that lost its keys, and not its sign-in, starts over.
  if (ctx.db.member.identity.find(ctx.sender)) {
    if (ctx.db.device.identity.find(ctx.sender)?.accountId !== a.id)
      throw new SenderError("this device is already in a household");
    dropDevice(ctx, ctx.sender);
  }
  if (ctx.db.device.identity.find(ctx.sender)) ctx.db.device.identity.delete(ctx.sender);
  ctx.db.device.insert({ identity: ctx.sender, accountId: a.id, label: "", addedAt: BigInt(nowMs(ctx)) });
  ctx.db.member.insert({ identity: ctx.sender, householdId: x.householdId, name: "", joinedAt: ctx.timestamp });
  beHere(ctx);
  setStatus(ctx, "");
});
/**
 * This person's recovery code: what finds it, and the keys locked to it (ring); '' for none. With the change that puts
 * its public half in the household's state (box), in one step. No change: apps from before 2026-12-24 end a code that
 * way once it was used. The same code again keeps the day it was made.
 */
export const setSealedRecovery = spacetimedb.reducer(
  {
    home: t.string(),
    id: t.string(),
    rules: t.u32(),
    epoch: t.u32(),
    box: t.byteArray(),
    lookup: t.string(),
    half: t.string(),
    ring: t.byteArray(),
    anchor: t.byteArray(),
  },
  (ctx, { home, id, rules, epoch, box, lookup, half, ring, anchor }) => {
    const s = sealedOf(ctx, home),
      me = meOf(ctx);
    if (box.length) append(ctx, s, { id, rules, epoch, box });
    else if (lookup) throw new SenderError("a bad recovery code");
    const old = ctx.db.sealedRecovery.accountId.find(me.accountId),
      hash = lookup && kept(lookup);
    if (old) ctx.db.sealedRecovery.accountId.delete(me.accountId);
    if (!lookup) return;
    if (!HEX64.test(lookup) || !HEX64.test(half)) throw new SenderError("a bad recovery code");
    if (epoch !== s.epoch) throw new SenderError(OLD_KEY);
    ctx.db.sealedRecovery.insert({
      accountId: me.accountId,
      householdId: s.householdId,
      hash,
      epoch,
      at: old?.hash === hash ? old!.at : BigInt(nowMs(ctx)),
      box: keyBoxOf(ring),
      anchor: keyBoxOf(anchor),
      half,
    });
    spend(ctx, s.householdId, ring.length + anchor.length);
  },
);

const LINK_MS = 10 * 60 * 1000,
  DEVICES_MAX = 20;
/**
 * A code for another device of this person's: the change that puts its public half in the household's state (box), and
 * the keys locked with it. '' takes it back.
 */
export const setLink = spacetimedb.reducer(
  {
    home: t.string(),
    id: t.string(),
    rules: t.u32(),
    epoch: t.u32(),
    box: t.byteArray(),
    lookup: t.string(),
    key: t.byteArray(),
  },
  (ctx, { home, id, rules, epoch, box, lookup, key }) => {
    const s = sealedOf(ctx, home),
      me = meOf(ctx);
    if (lookup && !HEX64.test(lookup)) throw new SenderError("a bad code");
    append(ctx, s, { id, rules, epoch, box });
    ctx.db.sealedLink.accountId.delete(me.accountId);
    if (lookup) {
      spend(ctx, s.householdId, key.length);
      ctx.db.sealedLink.insert({
        accountId: me.accountId,
        householdId: s.householdId,
        hash: kept(lookup),
        until: BigInt(nowMs(ctx) + LINK_MS),
        box: keyBoxOf(key),
      });
    }
  },
);
const linkOf = (ctx: any, lookup: string) => {
  const l = ctx.db.sealedLink.hash.find(kept(lookup));
  return l && l.until >= BigInt(nowMs(ctx)) && ctx.db.account.id.find(l.accountId) ? l : null;
};
export const findLink = spacetimedb.procedure(
  { lookup: t.string() },
  t.array(t.object("LinkRow", { home: t.string(), box: t.byteArray() })),
  (ctx, { lookup }) =>
    ctx.withTx(tx => {
      const l = linkOf(tx, lookup),
        s = l && tx.db.sealedHome.householdId.find(l.householdId);
      return s ? [{ home: s.pub, box: l.box }] : [];
    }),
);
/** Sign this device in as the person whose other device made the code. The code is for one device: it goes here. */
export const joinLink = spacetimedb.reducer({ lookup: t.string() }, (ctx, { lookup }) => {
  const l = linkOf(ctx, lookup);
  if (!l) throw new SenderError("this code has expired. Create a new one on your other device");
  if ([...ctx.db.device.accountId.filter(l.accountId)].length >= DEVICES_MAX)
    throw new SenderError(`you have ${DEVICES_MAX} devices already: remove one first`);
  // One that lost its keys, and not its sign-in, starts over.
  if (ctx.db.member.identity.find(ctx.sender)) {
    if (ctx.db.device.identity.find(ctx.sender)?.accountId !== l.accountId)
      throw new SenderError("this device is already in a household");
    dropDevice(ctx, ctx.sender);
  }
  if (ctx.db.device.identity.find(ctx.sender)) ctx.db.device.identity.delete(ctx.sender);
  ctx.db.device.insert({ identity: ctx.sender, accountId: l.accountId, label: "", addedAt: BigInt(nowMs(ctx)) });
  ctx.db.member.insert({ identity: ctx.sender, householdId: l.householdId, name: "", joinedAt: ctx.timestamp });
  ctx.db.sealedLink.accountId.delete(l.accountId);
  beHere(ctx);
  setStatus(ctx, "");
});
/**
 * This device alone goes, with the change that says so. Its person has others: by the household's own list, which only
 * the phones can read, and which knows nothing of a device that never got in. So it counts only as the next change
 * after what this one has seen (shared/keeper.ts, signOut).
 */
export const signOutSealed = spacetimedb.reducer(
  { home: t.string(), id: t.string(), rules: t.u32(), epoch: t.u32(), seq: t.u64(), box: t.byteArray() },
  (ctx, c) => {
    const s = sealedOf(ctx, c.home),
      me = meOf(ctx);
    if (s.seq !== c.seq) throw new SenderError(BEHIND);
    if ([...ctx.db.device.accountId.filter(me.accountId)].length < 2)
      throw new SenderError("this is your only device here");
    append(ctx, s, c, "", true);
    dropDevice(ctx, ctx.sender);
    setStatus(ctx, "");
  },
);

/**
 * The server went back to an older copy of its data, and this phone has more: its whole state, as a snapshot at a
 * number past both, starts a new log (docs, "When something does not match"). Only on top of what the phone has just
 * looked at.
 */
export const replaceLog = spacetimedb.reducer(
  {
    home: t.string(),
    log: t.string(),
    at: t.u64(),
    newLog: t.string(),
    seq: t.u64(),
    chain: t.string(),
    rules: t.u32(),
    epoch: t.u32(),
    manifest: t.string(),
    parts: t.array(t.string()),
    keys: t.array(KeyBox),
    recoveries: t.array(RecoveryBox),
  },
  (ctx, { home, log, at, newLog, seq, chain, rules, epoch, manifest, parts, keys, recoveries }) => {
    const s = sealedOf(ctx, home);
    if (s.log !== log || s.seq !== at) throw new SenderError(BEHIND);
    if (rules < s.rules) throw new SenderError(OLD_APP);
    if (!HEX32.test(newLog) || newLog === log || seq <= s.seq || epoch < s.epoch || !HEX64.test(chain))
      throw new SenderError("a bad snapshot");
    let bytes = s.bytes;
    for (let n = s.first; n <= s.seq; n++) {
      const c = ctx.db.sealedChange.key.find(`${s.householdId}:${n}`);
      if (c) {
        bytes -= BigInt(c.box.length);
        ctx.db.sealedChange.key.delete(c.key);
      }
    }
    takeSnapshot(ctx, { ...s, bytes, first: seq + 1n, snap: 0n }, manifest, parts, {
      log: newLog,
      seq,
      chain,
      snap: seq,
      rules,
      epoch,
    });
    handOut(ctx, s, epoch, keys, recoveries);
  },
);

/** The plan for the calendar link, in words, and its secret address. Both '' when it is off. */
export const putPlan = spacetimedb.reducer(
  { home: t.string(), token: t.string(), meals: t.string() },
  (ctx, { home, token, meals }) => {
    const { householdId } = sealedOf(ctx, home),
      now = BigInt(nowMs(ctx)),
      old = ctx.db.calendarLink.householdId.find(householdId);
    if (token ? !LINK_RE.test(token) || meals.length > 400_000 : !!meals) throw new SenderError("a bad calendar link");
    if (old && old.token !== token) ctx.db.calendarLink.householdId.delete(householdId);
    ctx.db.sealedPlan.householdId.delete(householdId);
    if (!token) return;
    if (old?.token !== token) {
      if (ctx.db.calendarLink.token.find(token)) throw new SenderError("a bad calendar link");
      ctx.db.calendarLink.insert({ householdId, token, at: now });
    }
    spend(ctx, householdId, meals.length);
    ctx.db.sealedPlan.insert({ householdId, meals, hash: planHash(token, meals), at: now });
  },
);

const GONE_DAYS = 30;
/** When no admin has been here for 30 days, anyone in the household can become one. */
export const claimAdmin = spacetimedb.reducer({}, ctx => {
  const me = meOf(ctx),
    today = Math.floor(nowMs(ctx) / 86_400_000);
  if (me.ms.role === "owner") return;
  for (const x of membersOf(ctx, me.householdId))
    if (x.role === "owner" && today - (ctx.db.lastDay.accountId.find(x.accountId)?.day ?? today) <= GONE_DAYS)
      throw new SenderError("an admin of the household was here in the last 30 days");
  ctx.db.membership.id.update({ ...me.ms, role: "owner" });
  for (const x of membersOf(ctx, me.householdId))
    if (x.role === "owner" && x.accountId !== me.accountId) {
      ctx.db.adminBefore.accountId.delete(x.accountId);
      ctx.db.adminBefore.insert({
        accountId: x.accountId,
        householdId: me.householdId,
        until: BigInt(nowMs(ctx) + CLAIM_MS),
      });
    }
  ctx.db.adminClaim.accountId.delete(me.accountId);
  ctx.db.adminClaim.insert({ accountId: me.accountId, householdId: me.householdId, at: BigInt(nowMs(ctx)) });
});

function dropSealed(ctx: any, householdId: bigint) {
  const s = ctx.db.sealedHome.householdId.find(householdId);
  if (s) for (let n = s.first; n <= s.seq; n++) ctx.db.sealedChange.key.delete(`${householdId}:${n}`);
  for (const p of [...ctx.db.sealedPart.householdId.filter(householdId)]) ctx.db.sealedPart.key.delete(p.key);
  for (const k of [...ctx.db.sealedKey.householdId.filter(householdId)]) ctx.db.sealedKey.who.delete(k.who);
  for (const i of [...ctx.db.sealedInvite.householdId.filter(householdId)]) ctx.db.sealedInvite.hash.delete(i.hash);
  for (const x of [...ctx.db.sealedRecovery.householdId.filter(householdId)])
    ctx.db.sealedRecovery.accountId.delete(x.accountId);
  for (const l of [...ctx.db.sealedLink.householdId.filter(householdId)])
    ctx.db.sealedLink.accountId.delete(l.accountId);
  ctx.db.sealedUse.householdId.delete(householdId);
  ctx.db.sealedPlan.householdId.delete(householdId);
  ctx.db.oldApp.householdId.delete(householdId);
  ctx.db.sealedHome.householdId.delete(householdId);
}

// ---- encrypted households: what their phones get

const homeOf = (ctx: any) => {
  const m = mine(ctx);
  return m ? ctx.db.sealedHome.householdId.find(m.householdId) : undefined;
};
export const mySealed = spacetimedb.view({ name: "my_sealed", public: true }, t.array(sealedHome.rowType), ctx => {
  const s = homeOf(ctx);
  return s ? [s] : [];
});
const TAIL = 12n;
/**
 * The newest changes, one by one by their numbers, so it costs the same however long the log is. The rest is asked for.
 */
export const mySealedTail = spacetimedb.view(
  { name: "my_sealed_tail", public: true },
  t.array(sealedChange.rowType),
  ctx => {
    const s = homeOf(ctx),
      out: any[] = [];
    for (let n = s ? (s.seq > TAIL ? s.seq - TAIL + 1n : 1n) : 1n; s && n <= s.seq; n++) {
      const c = ctx.db.sealedChange.key.find(`${s.householdId}:${n}`);
      if (c && c.box.length < 40_000) out.push(c);
    }
    return out;
  },
);
export const myTakenOut = spacetimedb.view({ name: "my_taken_out", public: true }, t.array(takenOut.rowType), ctx => {
  const o = ctx.db.takenOut.identity.find(ctx.sender);
  return o ? [o] : [];
});
export const mySealedKey = spacetimedb.view(
  { name: "my_sealed_key", public: true },
  t.array(sealedKey.rowType),
  ctx => {
    const k = ctx.db.sealedKey.who.find(ctx.sender.toHexString());
    return k ? [k] : [];
  },
);
/**
 * When the invite ends and when this person's recovery code was made (0 for none), and which plan the calendar link
 * has.
 */
export const mySealedCodes = spacetimedb.view(
  { name: "my_sealed_codes", public: true },
  t.array(t.object("SealedCodesRow", { inviteUntil: t.u64(), recoveryAt: t.u64(), plan: t.string() })),
  ctx => {
    const s = homeOf(ctx),
      d = s && ctx.db.device.identity.find(ctx.sender);
    return s
      ? [
          {
            inviteUntil: [...ctx.db.sealedInvite.householdId.filter(s.householdId)][0]?.until ?? 0n,
            recoveryAt: (d && ctx.db.sealedRecovery.accountId.find(d.accountId)?.at) ?? 0n,
            plan: ctx.db.sealedPlan.householdId.find(s.householdId)?.hash ?? "",
          },
        ]
      : [];
  },
);
/** Per person: the last day a phone of theirs was here, and when they claimed to be an admin (0: they did not). */
export const myLastDays = spacetimedb.view(
  { name: "my_last_days", public: true },
  t.array(t.object("LastDayRow", { accountId: t.u64(), day: t.u32(), claimedAt: t.u64() })),
  ctx => {
    const m = mine(ctx);
    return m
      ? [...ctx.db.membership.householdId.filter(m.householdId)].map((x: any) => ({
          accountId: x.accountId,
          day: ctx.db.lastDay.accountId.find(x.accountId)?.day ?? 0,
          claimedAt: ctx.db.adminClaim.accountId.find(x.accountId)?.at ?? 0n,
        }))
      : [];
  },
);
/** An answer stops after about this many bytes, always with at least one row; the phone asks again for the rest. */
const ANSWER_BYTES = 400_000;
export const sealedChanges = spacetimedb.procedure(
  { after: t.u64() },
  t.array(sealedChange.rowType),
  (ctx, { after }) =>
    ctx.withTx(tx => {
      const s = homeOf(tx),
        out: any[] = [];
      let bytes = 0;
      for (let n = after + 1n; s && n <= s.seq && bytes < ANSWER_BYTES; n++) {
        const c = tx.db.sealedChange.key.find(`${s.householdId}:${n}`);
        if (!c) break;
        out.push(c);
        bytes += c.box.length;
      }
      return out;
    }),
);
export const sealedParts = spacetimedb.procedure(
  { ids: t.array(t.string()) },
  t.array(t.object("PartRow", { id: t.string(), epoch: t.u32(), box: t.byteArray() })),
  (ctx, { ids }) =>
    ctx.withTx(tx => {
      const s = homeOf(tx),
        out: any[] = [];
      let bytes = 0;
      for (const id of s ? ids.slice(0, PARTS_MAX) : []) {
        const p = tx.db.sealedPart.key.find(`${s.householdId}:${id}`);
        if (!p) continue;
        out.push({ id, epoch: p.epoch, box: p.box });
        if ((bytes += p.box.length) >= ANSWER_BYTES) break;
      }
      return out;
    }),
);

// ---- moving a readable household over (docs, "Moving a household over")

const MOVE_MS = 10 * 60 * 1000;
/** This phone's public keys, for the day its household moves. */
export const registerKeys = spacetimedb.reducer({ box: t.string(), sign: t.string() }, (ctx, { box, sign }) => {
  hereOf(ctx);
  if (!HEX64.test(box) || !HEX64.test(sign)) throw new SenderError("a bad key");
  const old = ctx.db.phoneKey.identity.find(ctx.sender),
    row = { identity: ctx.sender, box, sign };
  if (!old) ctx.db.phoneKey.insert(row);
  else if (old.box !== box || old.sign !== sign) ctx.db.phoneKey.identity.update(row);
});
export const myPhoneKeys = spacetimedb.view(
  { name: "my_phone_keys", public: true },
  t.array(
    t.object("PhoneKeyRow", {
      who: t.string(),
      accountId: t.u64(),
      label: t.string(),
      box: t.string(),
      sign: t.string(),
    }),
  ),
  ctx => {
    const m = mine(ctx);
    if (!m || ctx.db.sealedHome.householdId.find(m.householdId)) return [];
    return [...ctx.db.member.householdId.filter(m.householdId)].map((x: any) => {
      const d = ctx.db.device.identity.find(x.identity),
        k = ctx.db.phoneKey.identity.find(x.identity);
      return {
        who: x.identity.toHexString(),
        accountId: d?.accountId ?? 0n,
        label: d?.label ?? "",
        box: k?.box ?? "",
        sign: k?.sign ?? "",
      };
    });
  },
);
/**
 * Hold the household still for ten minutes, for this admin's phone to move it. more: ten minutes more, if they are not
 * over yet. on false: let it go.
 */
export const beginMove = spacetimedb.reducer({ on: t.bool(), more: t.bool() }, (ctx, { on, more }) => {
  const me = ownerOf(ctx),
    old = ctx.db.moving.householdId.find(me.householdId),
    now = BigInt(nowMs(ctx));
  if (ctx.db.sealedHome.householdId.find(me.householdId)) throw new SenderError("this household is encrypted already");
  if (old && old.until > now && !old.by.isEqual(ctx.sender))
    throw new SenderError("another device is encrypting the household");
  // Once the time is over others have written again, and what this phone has read is old.
  if (more && (!old || old.until <= now)) throw new SenderError("the move took too long: start again");
  if (!more)
    for (const p of [...ctx.db.sealedPart.householdId.filter(me.householdId)]) ctx.db.sealedPart.key.delete(p.key);
  if (on && !more) {
    countUses(ctx, me.householdId);
    expireBought(ctx, me.householdId);
  }
  ctx.db.moving.householdId.delete(me.householdId);
  if (on)
    ctx.db.moving.insert({
      householdId: me.householdId,
      until: now + BigInt(MOVE_MS),
      by: ctx.sender,
      bytes: more ? old!.bytes : 0n,
    });
});
/** Every table with a household's words, by its name in the module: how its rows are found and named. */
const MOVES: Record<string, string> = {
  list: "uid",
  item: "uid",
  knownItem: "hk",
  store: "uid",
  storeSite: "storeUid",
  householdRegion: "householdId",
  section: "uid",
  itemOption: "uid",
  purchase: "id",
  itemPaid: "itemUid",
  itemRecipe: "hk",
  purchaseDetail: "purchaseId",
  receiptDone: "hk",
  storePrice: "uid",
  recipe: "uid",
  meal: "uid",
  receiptName: "hk",
  alsoCalled: "hk",
  offerPack: "offerUid",
};
const movingBy = (ctx: any) => {
  const m = hereOf(ctx),
    x = ctx.db.moving.householdId.find(m.householdId);
  if (!x || x.until < BigInt(nowMs(ctx)) || !x.by.isEqual(ctx.sender))
    throw new SenderError("the move took too long: start again");
  return m.householdId as bigint;
};
// the phone knows which columns are numbers
const asText = (r: any) => JSON.stringify(r, (_k, v) => (typeof v === "bigint" ? String(v) : v));
/** One table's rows as text, some at a time. from: how many the phone has. An empty answer is the end. */
export const moveRows = spacetimedb.procedure(
  { table: t.string(), from: t.u32() },
  t.array(t.string()),
  (ctx, { table, from }) =>
    ctx.withTx((tx: any) => {
      const id = movingBy(tx),
        out: string[] = [];
      if (table === "itemAlias" || table === "done") if (from) return out;
      if (table === "itemAlias") {
        for (const x of tx.db.item.householdId.filter(id))
          for (const a of tx.db.itemAlias.iter()) if (a.target === x.uid) out.push(asText(a));
        return out;
      }
      if (table === "done") {
        for (const m of tx.db.member.householdId.filter(id))
          for (const c of newest([...tx.db.appliedChange.sender.filter(m.identity)], (c: any) => c.at, CHANGES_SENT))
            out.push(asText({ id: (c as any).changeId, who: m.identity.toHexString() }));
        return out;
      }
      if (!Object.keys(MOVES).includes(table)) throw new SenderError("no such table");
      const pk = MOVES[table]!,
        rows =
          table === "householdRegion"
            ? [tx.db.householdRegion.householdId.find(id)].filter(Boolean)
            : [...tx.db[table].householdId.filter(id)];
      rows.sort((a: any, b: any) => (a[pk] < b[pk] ? -1 : a[pk] > b[pk] ? 1 : 0));
      let chars = 0;
      for (const r of rows.slice(from)) {
        const s = asText(r);
        out.push(s);
        if ((chars += s.length) >= ANSWER_BYTES) break;
      }
      return out;
    }),
);
/** A piece of the snapshot of a household that is moving. */
export const movePart = spacetimedb.reducer({ id: t.string(), box: t.byteArray() }, (ctx, { id, box }) => {
  const householdId = movingBy(ctx),
    key = `${householdId}:${id}`;
  if (!ID_RE.test(id)) throw new SenderError("a bad part ID");
  const mv = ctx.db.moving.householdId.find(householdId)!,
    bytes = mv.bytes + BigInt(boxOf(box).length);
  if (bytes > BigInt(HOME_MAX)) throw new SenderError("the household is too big");
  ctx.db.moving.householdId.update({ ...mv, bytes });
  if (!ctx.db.sealedPart.key.find(key))
    ctx.db.sealedPart.insert({
      key,
      householdId,
      id,
      epoch: 1,
      at: BigInt(nowMs(ctx)),
      now: false,
      was: false,
      box: boxOf(box),
    });
});
/** Everything is there: the household is encrypted from here on, and its rows in words are gone. */
export const finishMove = spacetimedb.reducer(
  {
    home: t.string(),
    log: t.string(),
    rules: t.u32(),
    chain: t.string(),
    manifest: t.string(),
    parts: t.array(t.string()),
    keys: t.array(KeyBox),
  },
  (ctx, { home, log, rules, chain, manifest, parts, keys }) => {
    const id = movingBy(ctx),
      db: any = ctx.db;
    ownerOf(ctx);
    if (!HEX32.test(home) || !HEX32.test(log) || !HEX64.test(chain) || ctx.db.sealedHome.pub.find(home))
      throw new SenderError("a bad household ID");
    // The household would have nobody who can write in it, and nobody who can let anyone in.
    if (!keys.some(k => k.who === ctx.sender.toHexString()))
      throw new SenderError("this device is not ready yet. Close and reopen the app, then try again");
    const listUid = [...ctx.db.list.householdId.filter(id)].sort((a, b) => a.position - b.position)[0]?.uid;
    if (listUid) {
      ctx.db.oldApp.householdId.delete(id);
      ctx.db.oldApp.insert({ householdId: id, listUid });
    }
    for (const f of [...ctx.db.feedback.householdId.filter(id)]) ctx.db.feedback.id.update({ ...f, name: "" });
    const bytes = [...ctx.db.sealedPart.householdId.filter(id)].reduce((a, p: any) => a + BigInt(p.box.length), 0n);
    const s = {
      householdId: id,
      pub: home,
      log,
      rules,
      epoch: 1,
      seq: 1n,
      time: BigInt(nowMs(ctx)),
      chain,
      snap: 0n,
      manifest: "",
      first: 2n,
      bytes,
      snapEpoch: 0,
    };
    ctx.db.sealedHome.insert(s);
    takeSnapshot(ctx, s, manifest, parts, { snap: 1n });
    handOut(ctx, s, 1, keys, []);
    const mineItems = new Set([...ctx.db.item.householdId.filter(id)].map((x: any) => x.uid));
    for (const a of [...ctx.db.itemAlias.iter()])
      if (mineItems.has((a as any).target)) ctx.db.itemAlias.uid.delete((a as any).uid);
    for (const [tb, pk] of Object.entries(MOVES)) {
      const rows =
        tb === "householdRegion"
          ? [db.householdRegion.householdId.find(id)].filter(Boolean)
          : [...db[tb].householdId.filter(id)];
      for (const r of rows) db[tb][pk].delete(r[pk]);
    }
    for (const m of [...ctx.db.member.householdId.filter(id)] as any[]) {
      for (const c of [...ctx.db.appliedChange.sender.filter(m.identity)] as any[])
        ctx.db.appliedChange.changeId.delete(c.changeId);
      ctx.db.member.identity.update({ ...m, name: "" });
      const d = ctx.db.device.identity.find(m.identity);
      if (d) ctx.db.device.identity.update({ ...d, label: "" });
    }
    for (const x of membersOf(ctx, id)) {
      const a = ctx.db.account.id.find(x.accountId);
      if (a) ctx.db.account.id.update({ ...a, name: "" });
      for (const c of [...ctx.db.recoveryCode.accountId.filter(x.accountId)] as any[])
        ctx.db.recoveryCode.hash.delete(c.hash);
    }
    ctx.db.household.id.update({ ...ctx.db.household.id.find(id)!, name: "", code: `sealed ${home}` });
    ctx.db.codeMade.householdId.delete(id);
    ctx.db.calendarLink.householdId.delete(id);
    ctx.db.moving.householdId.delete(id);
    const st = ctx.db.householdState.householdId.find(id);
    if (st?.deleteBy) ctx.db.householdState.householdId.update({ ...st, deleteBy: "" });
  },
);

// ---- a new database in the place of an old one, whose files still hold what was written before households were encrypted
// (scripts/fresh-db.sh). Only for the database's owner, and only until it is done.

export const init = spacetimedb.init(ctx => {
  ctx.db.owner.insert({ id: 0, identity: ctx.sender, open: true });
});
function opened(ctx: any) {
  const o = ctx.db.owner.id.find(0);
  if (!o?.open || !o.identity.isEqual(ctx.sender)) throw new SenderError("this database takes no rows");
  return o;
}
/** What is carried over: who is who, and what only the phones can read. No table with a household's words. */
const CARRIED = [
  "household",
  "member",
  "account",
  "device",
  "membership",
  "householdState",
  "deviceStatus",
  "sealedHome",
  "sealedChange",
  "sealedPart",
  "sealedKey",
  "sealedInvite",
  "sealedRecovery",
  "sealedPlan",
  "lastDay",
  "adminClaim",
  "adminBefore",
  "oldApp",
  "takenOut",
  "calendarLink",
  "syncStat",
  "syncReported",
  "feedback",
  "sealedLink",
  "sealedUse",
  "serverRules",
  "homeDay",
];
/** The numbers given out so far are not given out again. Before any row comes. */
export const loadStart = spacetimedb.reducer(
  { household: t.u64(), account: t.u64(), membership: t.u64(), feedback: t.u64() },
  (ctx, past) => {
    opened(ctx);
    const db: any = ctx.db,
      blank: Record<string, object> = {
        household: { name: "", code: "none", createdAt: ctx.timestamp },
        account: { name: "", createdAt: 0n },
        membership: { accountId: 0n, householdId: 0n, role: "", joinedAt: 0n },
        feedback: { householdId: 0n, accountId: 0n, name: "", text: "", version: "", phone: "", at: 0n, told: true },
      };
    for (const [tb, row] of Object.entries(blank))
      for (let id = 0n; id < (past as any)[tb];) {
        id = db[tb].insert({ id: 0n, ...row }).id;
        db[tb].id.delete(id);
      }
  },
);
/**
 * Rows as text: what JSON has no way to say is said as { n: number }, { i: identity }, { t: time in microseconds }, {
 * b: bytes in hex }.
 */
export const loadRows = spacetimedb.reducer(
  { table: t.string(), rows: t.array(t.string()) },
  (ctx, { table, rows }) => {
    const like = opened(ctx);
    if (!CARRIED.includes(table)) throw new SenderError("not a table to carry over");
    const value = (v: any): any => {
      if (!v || typeof v !== "object") return v;
      if ("n" in v) return BigInt(v.n);
      if ("i" in v) return new like.identity.constructor(v.i);
      if ("t" in v) return new (ctx.timestamp as any).constructor(BigInt(v.t));
      return Uint8Array.from(v.b.match(/../g) ?? [], (x: string) => parseInt(x, 16));
    };
    for (const r of rows)
      (ctx.db as any)[table].insert(Object.fromEntries(Object.entries(JSON.parse(r)).map(([k, v]) => [k, value(v)])));
  },
);
/** More of a box that is too long for one call: added to what its row has. */
export const loadBox = spacetimedb.reducer(
  { table: t.string(), key: t.string(), more: t.string() },
  (ctx, { table, key, more }) => {
    opened(ctx);
    const tb = table === "sealedPart" ? (ctx.db.sealedPart as any) : (ctx.db.sealedChange as any),
      r = tb.key.find(key);
    if (!r) throw new SenderError("no such row");
    const add = Uint8Array.from(more.match(/../g) ?? [], (x: string) => parseInt(x, 16)),
      box = new Uint8Array(r.box.length + add.length);
    box.set(r.box);
    box.set(add, r.box.length);
    tb.key.update({ ...r, box });
  },
);
/** All of it is here: the database is closed to this for good, and households being deleted are again. */
export const loadDone = spacetimedb.reducer({}, ctx => {
  ctx.db.owner.id.update({ ...opened(ctx), open: false });
  for (const st of [...ctx.db.householdState.iter()])
    if (st.deleteAt > 0n)
      ctx.db.householdEnd.insert({ id: 0n, at: ScheduleAt.time(st.deleteAt * 1000n), householdId: st.householdId });
});
