// The tables. Every one is private: devices read through the views (views.ts, sealed-views.ts), which give them their own
// household's rows alone.
import { schema, t, table } from "spacetimedb/server";

export const household = table(
  { name: "household" },
  {
    id: t.u64().primaryKey().autoInc(),
    name: t.string(),
    code: t.string().unique(),
    createdAt: t.timestamp(),
  },
);

export const member = table(
  { name: "member" },
  {
    identity: t.identity().primaryKey(),
    householdId: t.u64().index("btree"),
    name: t.string(),
    joinedAt: t.timestamp(),
  },
);

// A device's last soft message and its join failures. A wrong code is not an error, so the failure count survives.
export const deviceStatus = table(
  { name: "device_status" },
  {
    identity: t.identity().primaryKey(),
    status: t.string(),
    failures: t.u32(),
    lockedUntil: t.u64(),
  },
);

export const list = table(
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

export const item = table(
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
export const knownItem = table(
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
export const store = table(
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
export const storeSite = table(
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
export const householdRegion = table(
  { name: "household_region" },
  {
    householdId: t.u64().primaryKey(),
    currency: t.string(),
    measures: t.string(), // us or metric
  },
);

// A store section (Produce, Dairy & Eggs, ...). position is the household's usual walking order.
export const section = table(
  { name: "section" },
  {
    uid: t.string().primaryKey(),
    householdId: t.u64().index("btree"),
    name: t.string(),
    position: t.u32(),
  },
);

// The picture a household picked for a section, by its name in the app (web/src/screens/SectionIcon.tsx). None: the one
// that fits the section's name. Beside section, as store_site is beside store.
export const sectionIcon = table(
  { name: "section_icon" },
  {
    sectionUid: t.string().primaryKey(),
    householdId: t.u64().index("btree"),
    icon: t.string(),
    at: t.u64(),
  },
);

// A product an item can be bought as at one store: at most one per item name and store. Kept by name, so it is there
// the next time the item is added.
export const itemOption = table(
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
export const storePrice = table(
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
export const recipe = table(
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
export const meal = table(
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
export const purchase = table(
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
export const itemPaid = table(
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
export const itemRecipe = table(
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
export const receiptDone = table(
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
export const appliedChange = table(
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
export const receiptName = table(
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
export const alsoCalled = table(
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

// A package of several with a measure: how many, and whether the measure printed is of each or of all. The
// offer's own size stays the whole package's. Apart from store_price, whose rows older phones read.
export const offerPack = table(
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

/** Who a list is shared with, an account a row. A list with none is everyone's. */
export const listShare = table(
  { name: "list_share" },
  {
    hk: t.string().primaryKey(), // `${listUid}|${account}`
    householdId: t.u64().index("btree"),
    listUid: t.string().index("btree"),
    account: t.string(),
  },
);

/** What the household remembers only from lists that are not everyone's, and the accounts it is for (shares.ts). */
export const keptFor = table(
  { name: "kept_for" },
  {
    hk: t.string().primaryKey(), // `${householdId}:k:${key}` for an item, `${householdId}:p:${purchase}`
    householdId: t.u64().index("btree"),
    accounts: t.string(), // with commas between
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

export const device = table(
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
export const householdState = table(
  { name: "household_state" },
  {
    householdId: t.u64().primaryKey(),
    joinOff: t.bool(),
    deleteAt: t.u64(), // 0: not being deleted
    deleteBy: t.string(), // "": nobody asked for it, nobody opens it
  },
);

// When the household's join code was made. It works for 24 hours; no row, or 0, is no working code.
export const codeMade = table(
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
export const calendarLink = table(
  { name: "calendar_link" },
  {
    householdId: t.u64().primaryKey(),
    token: t.string().unique(),
    at: t.u64(),
  },
);

export const householdEnd = table(
  { name: "household_end" },
  {
    id: t.u64().primaryKey().autoInc(),
    at: t.scheduleAt(),
    householdId: t.u64(),
  },
);

/** One row: the daily look for households that nobody opens. */
export const unopenedCheck = table(
  { name: "unopened_check" },
  { id: t.u64().primaryKey().autoInc(), at: t.scheduleAt() },
);
/** One row: the day this server began to look. Nothing from before it counts, so that the app can tell people first. */
export const unopenedSince = table({ name: "unopened_since" }, { id: t.u32().primaryKey(), day: t.u32() });

// ---- encrypted households (docs/ENCRYPTION.md)
// The server numbers and passes on what it can't read. For these households every table above with words in it stays
// empty, and so do the names in household, member and account. Each table has one key, so the phones' stand-in for the
// database takes them too.

export const sealedHome = table(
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

export const sealedChange = table(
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
export const sealedKey = table(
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
export const takenOut = table({ name: "taken_out" }, { identity: t.identity().primaryKey(), pub: t.string() });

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

export const spacetimedb = schema({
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
  sectionIcon,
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
  listShare,
  keptFor,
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
  unopenedCheck,
  unopenedSince,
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
