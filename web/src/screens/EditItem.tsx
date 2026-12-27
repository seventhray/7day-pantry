// One item's details: amount, note, section, where to buy it, its other names.
import { useMemo, useState } from "react";
import { Typed } from "./fields.tsx";
import { figures, shortDate } from "../locale.ts";
import { itemTwins } from "../../../shared/item-match.ts";
import { priceFits } from "../../../shared/totals.ts";
import { plain, readPrice, money, sizeText } from "../format.ts";
import { asSpelled, called, walkingOrder, estimate } from "../overlay.ts";
import { keyOf, normalUnit, MAX_AMOUNT, commonUnits, unitName, loose } from "../parse.ts";
import * as S from "../store.ts";
import type { Store, Item } from "../store.ts";
import { CloseIcon, PlusIcon, MinusIcon, BookIcon } from "./icons.tsx";
import { StoreOption } from "./Offers.tsx";
import { type RecipeRename, recipeRenames, RenameInRecipes } from "./RenameInRecipes.tsx";
import { type Ask, ConfirmSheet, Sheet } from "./Sheet.tsx";
import { sortedStores } from "./Stores.tsx";
import { t, w } from "../words.ts";
import { rich } from "./rich.tsx";
import { sectionName } from "../section-names.ts";

/**
 * Where an item goes and comes from: its section, and the stores it is bought at with their products and prices. Kept
 * by name, so it is the same for an item on the list and one in History.
 */
/**
 * Other names an item goes by: typed, imported, on a receipt or in a recipe, each is this item, with the name
 * in its note. Another item can be merged into this one. Nothing is merged unless someone does it.
 */
function AlsoCalled({ name, itemKey }: { name: string; itemKey: string }) {
  const d = S.useList(),
    mine = (d.also ?? []).filter(a => a.target === itemKey);
  const [adding, setAdding] = useState<"" | "name" | "merge">(""),
    [text, setText] = useState(""),
    [ask, setAsk] = useState<Ask>(null);
  const swap = (to: typeof adding) => {
      setText("");
      setAdding(to);
    },
    close = () => swap("");
  // To merge: what the typed letters fit, and before that what is much like this item.
  const twins = useMemo(() => (adding === "merge" ? itemTwins(d.known) : []), [adding, d.known]);
  const typed = loose(text),
    others = d.known.filter(x => keyOf(x.name) !== itemKey),
    fit =
      adding !== "merge"
        ? []
        : typed
          ? others
              .filter(x => loose(x.name).includes(typed))
              .sort(
                (a, b) =>
                  Number(loose(b.name).startsWith(typed)) - Number(loose(a.name).startsWith(typed)) ||
                  b.count - a.count,
              )
              .slice(0, 8)
          : twins.flatMap(t => (keyOf(t.a.name) === itemKey ? [t.b] : keyOf(t.b.name) === itemKey ? [t.a] : []));
  const askMerge = (from: string) =>
    setAsk({
      text: t("Merge {from} into {name}? Its products, prices and purchases move to {name}. This can't be undone.", {
        from,
        name,
      }),
      yes: t("Merge"),
      onYes: () => {
        S.setAlso(name, from, true);
        close();
      },
    });
  const add = () => {
    const also = asSpelled(d, text.replace(/\s+/g, " ").trim()),
      k = keyOf(also);
    if (!k || k === itemKey) return close();
    const go = () => {
      S.setAlso(name, also, true);
      close();
    };
    const taken = (d.also ?? []).find(a => a.key === k && a.target !== itemKey),
      own = d.known.find(x => keyOf(x.name) === k);
    if (taken)
      setAsk({
        text: t("{taken} is an alternate name for {name}. Use it for {name2} instead?", {
          taken: taken.name,
          name: called(d.also, d.known, also).name,
          name2: name,
        }),
        yes: t("Move"),
        onYes: go,
      });
    else if (own) askMerge(own.name);
    else go();
  };
  return (
    <>
      <h3>{t("Also called")}</h3>
      <div className="chipwrap also">
        {mine.map(a => (
          <span key={a.key} className="chip small also-name">
            <Typed>{a.name}</Typed>
            <button aria-label={t("Remove {name}", { name: a.name })} onClick={() => S.setAlso(name, a.name, false)}>
              <CloseIcon size={14} />
            </button>
          </span>
        ))}
        {adding !== "name" && (
          <button className="chip small add" onClick={() => swap("name")} aria-label={t("Add alternate name")}>
            <PlusIcon size={14} /> {t("Name")}
          </button>
        )}
        {others.length > 0 && (
          <button
            className={adding === "merge" ? "chip small on" : "chip small"}
            aria-expanded={adding === "merge"}
            aria-label={t("Merge with another item")}
            onClick={() => (adding === "merge" ? close() : swap("merge"))}
          >
            {t("Merge")}
          </button>
        )}
      </div>
      {adding === "merge" && (
        <>
          <input
            autoFocus
            value={text}
            onChange={e => setText(e.target.value)}
            maxLength={80}
            placeholder={t("Search items")}
            aria-label={t("Item to merge")}
          />
          <div className="chipwrap names" role="group" aria-label={t("Merge into {name}", { name })}>
            {fit.map(x => (
              <button key={x.name} className="chip small" onClick={() => askMerge(x.name)}>
                <Typed>{x.name}</Typed>
              </button>
            ))}
          </div>
          {typed && !fit.length && (
            <p className="muted small-note" role="status">
              {t("No items found.")}
            </p>
          )}
        </>
      )}
      {adding === "name" && (
        <form
          className="inline"
          onSubmit={e => {
            e.preventDefault();
            add();
          }}
        >
          <input
            autoFocus
            value={text}
            onChange={e => setText(e.target.value)}
            maxLength={80}
            placeholder={t("Alternate name")}
            aria-label={t("Alternate name")}
          />
          <button className="primary small" disabled={!text.trim()}>
            {t("Add")}
          </button>
        </form>
      )}
      {ask && <ConfirmSheet {...ask} onClose={() => setAsk(null)} />}
    </>
  );
}

export function ItemPlaces({
  name,
  itemKey,
  query,
  sectionUid,
  onSection,
}: {
  name: string;
  itemKey: string;
  query: string;
  sectionUid: string;
  onSection: (uid: string) => void;
}) {
  const d = S.useList();
  const sections = walkingOrder(d.sections, undefined),
    stores = sortedStores(d);
  const [open, setOpen] = useState<string[]>([]); // stores opened in this sheet, kept open even when unpicked again
  // Stores the item is bought at, or has prices at, open with their prices and products. The others wait as chips.
  const not = (st: Store) => d.notAt?.find(o => o.key === itemKey && o.storeUid === st.uid),
    sells = stores.filter(st => !not(st));
  const used = (st: Store) =>
    d.options.some(o => o.key === itemKey && o.storeUid === st.uid) ||
    d.storePrices.some(p => p.key === itemKey && p.storeUid === st.uid) ||
    open.includes(st.uid);
  const rest = sells.filter(st => !used(st));
  return (
    <>
      <AlsoCalled name={name} itemKey={itemKey} />
      {sections.length > 0 && (
        <>
          <h3>{t("Section")}</h3>
          <div className="chipwrap">
            {sections.map(sec => (
              <button
                key={sec.uid}
                className={sec.uid === sectionUid ? "chip small on" : "chip small"}
                aria-pressed={sec.uid === sectionUid}
                onClick={() => onSection(sec.uid)}
              >
                {sectionName(sec.name)}
              </button>
            ))}
          </div>
        </>
      )}
      {stores.length > 0 && (
        <>
          <h3>{t("Buy at")}</h3>
          <p className="muted small-note">{t("Pick the stores that sell this item.")}</p>
          <ul className="plainlist">
            {sells.filter(used).map(st => (
              <StoreOption key={st.uid} store={st} name={name} query={query} itemKey={itemKey} />
            ))}
          </ul>
          {rest.length > 0 && (
            <>
              <p className="muted small-note">
                {sells.length === rest.length
                  ? t("Tap a store to pick it, search it or add a price there.")
                  : t("Other stores:")}
              </p>
              <div className="chipwrap other-stores">
                {rest.map(st => (
                  <button
                    key={st.uid}
                    className="chip small outline"
                    aria-label={t("Show {store}", { store: st.name })}
                    onClick={() => setOpen([...open, st.uid])}
                  >
                    <PlusIcon size={14} /> <Typed>{st.name}</Typed>
                  </button>
                ))}
              </div>
            </>
          )}
          <h3>{t("Not sold at")}</h3>
          <p className="muted small-note">{t("The item is hidden when you pick one of these stores.")}</p>
          <div className="chipwrap not-sold" role="group" aria-label={t("Not sold at")}>
            {stores.map(st => {
              const mark = not(st);
              return (
                <button
                  key={st.uid}
                  className={mark ? "chip small on" : "chip small"}
                  aria-pressed={!!mark}
                  onClick={() => (mark ? S.unlinkOption(mark.uid) : S.markNotSold(name, st.uid))}
                >
                  <Typed>{st.name}</Typed>
                </button>
              );
            })}
          </div>
        </>
      )}
    </>
  );
}

export function EditSheet({ item, store, onClose }: { item: Item; store?: Store; onClose: () => void }) {
  const d = S.useList();
  const [name, setName] = useState(item.name);
  const [qty, setQty] = useState(item.qty);
  const [note, setNote] = useState(item.note);
  const [unit, setUnit] = useState(unitName(item.unit));
  // whose currency the price is in: until it is bought, the household's
  const priceStore = item.checked ? item.boughtAt : "";
  const [price, setPrice] = useState(item.price >= 0 ? plain(item.price, priceStore) : "");
  const live = d.items.find(x => x.uid === item.uid) ?? item;
  const boughtAt = d.stores.find(s => s.uid === live.boughtAt);
  const [renamed, setRenamed] = useState<{ changes: RecipeRename[]; then: () => void } | null>(null);
  const save = (then = onClose) => {
    const changes = name.trim() && name.trim() !== item.name ? recipeRenames(d, live, name.trim()) : [];
    // Only the fields changed in this sheet are sent, so a change another phone made meanwhile is never put back.
    const fields =
      (name.trim() && name.trim() !== item.name ? 1 : 0) |
      (qty !== item.qty ? 2 : 0) |
      (note.trim() !== item.note ? 4 : 0);
    if (fields) S.editItem(item.uid, name.trim() || item.name, qty, note.trim(), fields);
    if (normalUnit(unit) !== live.unit) S.setUnit(item.uid, normalUnit(unit).slice(0, 24));
    const minor = price.trim() === "" ? -1 : readPrice(price, priceStore);
    if (minor !== null && minor !== live.price) S.setPrice(item.uid, minor);
    if (changes.length) setRenamed({ changes, then });
    else then();
  };
  // The store the price is for: where it was bought, else the store picked on the list.
  const priceAt = live.checked ? boughtAt : store;
  const history = d.prices.filter(p => p.key === live.key).sort((a, b) => b.at - a.at);
  const last = (priceAt && history.find(p => p.storeUid === priceAt.uid)) || history[0];
  const lastStore = last && d.stores.find(s => s.uid === last.storeUid);
  const stores = sortedStores(d);
  // The price is what one costs; the line is that many times it, or what a receipt says was paid (shared/totals.ts).
  const paid = d.paid?.find(p => p.itemUid === live.uid),
    one = price.trim() === "" ? -1 : (readPrice(price, priceStore) ?? -1);
  const there = live.checked ? d.storePrices.filter(p => p.key === live.key && p.storeUid === live.boughtAt) : [],
    whole = one !== live.price && there.length === 1 && !priceFits(there[0], one);
  const size = paid && paid.sizeQty > 0 && !whole ? { qty: paid.sizeQty, unit: paid.sizeUnit } : null;
  const line =
      one < 0
        ? null
        : estimate(
            { ...live, qty, unit: normalUnit(unit), price: one },
            undefined,
            paid && one === live.price
              ? paid
              : paid && { ...paid, total: -1, ...(whole ? { sizeQty: 0, sizeUnit: "" } : {}) },
          ),
    many = line !== null && line !== one;
  if (renamed) return <RenameInRecipes itemUid={item.uid} changes={renamed.changes} onClose={renamed.then} />;
  return (
    <Sheet title={t("Item")} onClose={() => save()}>
      <label>
        {t("Name")}
        <input value={name} onChange={e => setName(e.target.value)} maxLength={80} />
      </label>
      <div className="stepper">
        <span>{t("Quantity")}</span>
        <button onClick={() => setQty(Math.max(1, qty - 1))} aria-label={t("Fewer")}>
          <MinusIcon size={18} />
        </button>
        <b>{figures(qty)}</b>
        <button onClick={() => setQty(Math.min(MAX_AMOUNT, qty + 1))} aria-label={t("More")}>
          <PlusIcon size={18} />
        </button>
      </div>
      <label>
        {t("Unit")}
        <input
          value={unit}
          onChange={e => setUnit(e.target.value)}
          list="units"
          placeholder={t("Optional")}
          maxLength={24}
          aria-label={t("Unit")}
        />
      </label>
      <datalist id="units">
        {commonUnits(S.region().measures).map(u => (
          <option key={u} value={unitName(u)} />
        ))}
      </datalist>
      <label>
        {t("Note")}
        <input value={note} onChange={e => setNote(e.target.value)} placeholder={t("Optional")} maxLength={200} />
      </label>
      {!!live.recipes?.length && (
        <div className="for-recipes" role="group" aria-label={t("Recipes")}>
          <span className="label">{live.recipes.length === 1 ? t("Recipe") : t("Recipes")}</span>
          {live.recipes.map(r => (
            <div key={r.uid}>
              {d.recipes?.some(x => x.uid === r.uid) ? (
                <button
                  className="plain with-icon"
                  onClick={() =>
                    save(() => {
                      onClose();
                      S.showRecipe(r.uid);
                      scrollTo(0, 0);
                    })
                  }
                >
                  <BookIcon size={16} /> {r.name}
                </button>
              ) : (
                <b>{r.name}</b>
              )}
              <span className="muted">{r.line}</span>
            </div>
          ))}
        </div>
      )}
      {(live.checked || stores.length === 0 || live.price >= 0) && (
        <>
          <label>
            {many
              ? live.checked && boughtAt
                ? size && size.unit !== ""
                  ? t("Price for {size} at {store}", { size: sizeText(size), store: boughtAt.name })
                  : t("Price each at {store}", { store: boughtAt.name })
                : size && size.unit !== ""
                  ? t("Price for {size}", { size: sizeText(size) })
                  : t("Price each")
              : live.checked && boughtAt
                ? t("Paid at {store}", { store: boughtAt.name })
                : live.checked
                  ? t("Price paid")
                  : t("Price")}
            <input
              value={price}
              onChange={e => setPrice(e.target.value)}
              inputMode="decimal"
              placeholder={t("Optional: {price}", { price: money(0, priceStore) })}
              aria-label={t("Price")}
            />
          </label>
          {many && (
            <p className="muted small-note" role="status">
              {paid && paid.total >= 0 && one === live.price && paid.discount > 0
                ? t(
                    live.checked
                      ? w("Paid {price} in all, {discount} off.")
                      : w("About {price} in all, {discount} off."),
                    { price: money(line!, priceStore), discount: money(paid.discount, priceStore) },
                  )
                : t(live.checked ? w("Paid {price} in all.") : w("About {price} in all."), {
                    price: money(line!, priceStore),
                  })}
            </p>
          )}
          {live.checked &&
            last &&
            S.currencyAt(last.storeUid) === S.currencyAt(priceStore) &&
            price.trim() !== plain(last.price, priceStore) && (
              <button className="plain small suggest" onClick={() => setPrice(plain(last.price, priceStore))}>
                {lastStore
                  ? t("Use {price}, paid at {store} on {date}", {
                      price: money(last.price, last.storeUid),
                      store: lastStore.name,
                      date: shortDate(last.at),
                    })
                  : t("Use {price}, paid on {date}", {
                      price: money(last.price, last.storeUid),
                      date: shortDate(last.at),
                    })}
              </button>
            )}
        </>
      )}
      <ItemPlaces
        name={live.name}
        itemKey={live.key}
        query={`${name.trim() || live.name} ${note.trim()}`.trim()}
        sectionUid={live.sectionUid}
        onSection={uid => S.setSection(item.uid, uid)}
      />
      <p className="muted">{rich("Added by {addedBy}", { addedBy: item.addedBy || "someone" })}</p>
      <button
        className="danger"
        onClick={() => {
          S.removeItem(live);
          onClose();
        }}
        aria-label={t("Delete item")}
      >
        {t("Delete")}
      </button>
    </Sheet>
  );
}
