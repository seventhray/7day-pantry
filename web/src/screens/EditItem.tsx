// One item's details: amount, note, section, where to buy it, its other names.
import { useMemo, useState } from "react";
import { Typed } from "./fields.tsx";
import { shortDate } from "../locale.ts";
import { itemTwins } from "../../../shared/item-match.ts";
import { priceFits } from "../../../shared/totals.ts";
import { plain, readPrice, money, sizeText, loose } from "../format.ts";
import { called, walkingOrder, estimate } from "../overlay.ts";
import { keyOf, normalUnit, MAX_AMOUNT, commonUnits } from "../parse.ts";
import * as S from "../store.ts";
import type { Store, Item } from "../store.ts";
import { CloseIcon, PlusIcon, MinusIcon, BookIcon } from "./icons.tsx";
import { StoreOption } from "./Offers.tsx";
import { type RecipeRename, recipeRenames, RenameInRecipes } from "./RenameInRecipes.tsx";
import { type Ask, ConfirmSheet, Sheet } from "./Sheet.tsx";
import { sortedStores } from "./Stores.tsx";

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
      text: `Merge ${from} into ${name}? Its products, prices and purchases move to ${name}. This can't be undone.`,
      yes: "Merge",
      onYes: () => {
        S.setAlso(name, from, true);
        close();
      },
    });
  const add = () => {
    const also = text.replace(/\s+/g, " ").trim(),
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
        text: `${taken.name} is an alternate name for ${called(d.also, d.known, also).name}. Use it for ${name} instead?`,
        yes: "Move",
        onYes: go,
      });
    else if (own) askMerge(own.name);
    else go();
  };
  return (
    <>
      <h3>Also called</h3>
      <div className="chipwrap also">
        {mine.map(a => (
          <span key={a.key} className="chip small also-name">
            <Typed>{a.name}</Typed>
            <button aria-label={`Remove ${a.name}`} onClick={() => S.setAlso(name, a.name, false)}>
              <CloseIcon size={14} />
            </button>
          </span>
        ))}
        {adding !== "name" && (
          <button className="chip small add" onClick={() => swap("name")} aria-label="Add alternate name">
            <PlusIcon size={14} /> Name
          </button>
        )}
        {others.length > 0 && (
          <button
            className={adding === "merge" ? "chip small on" : "chip small"}
            aria-expanded={adding === "merge"}
            aria-label="Merge with another item"
            onClick={() => (adding === "merge" ? close() : swap("merge"))}
          >
            Merge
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
            placeholder="Search items"
            aria-label="Item to merge"
          />
          <div className="chipwrap names" role="group" aria-label={`Merge into ${name}`}>
            {fit.map(x => (
              <button key={x.name} className="chip small" onClick={() => askMerge(x.name)}>
                <Typed>{x.name}</Typed>
              </button>
            ))}
          </div>
          {typed && !fit.length && (
            <p className="muted small-note" role="status">
              No items found.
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
            placeholder="Alternate name"
            aria-label="Alternate name"
          />
          <button className="primary small" disabled={!text.trim()}>
            Add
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
          <h3>Section</h3>
          <div className="chipwrap">
            {sections.map(sec => (
              <button
                key={sec.uid}
                className={sec.uid === sectionUid ? "chip small on" : "chip small"}
                aria-pressed={sec.uid === sectionUid}
                onClick={() => onSection(sec.uid)}
              >
                {sec.name}
              </button>
            ))}
          </div>
        </>
      )}
      {stores.length > 0 && (
        <>
          <h3>Buy at</h3>
          <p className="muted small-note">Pick the stores that sell this item.</p>
          <ul className="plainlist">
            {sells.filter(used).map(st => (
              <StoreOption key={st.uid} store={st} name={name} query={query} itemKey={itemKey} />
            ))}
          </ul>
          {rest.length > 0 && (
            <>
              <p className="muted small-note">
                {sells.length === rest.length
                  ? "Tap a store to pick it, search it or add a price there."
                  : "Other stores:"}
              </p>
              <div className="chipwrap other-stores">
                {rest.map(st => (
                  <button
                    key={st.uid}
                    className="chip small outline"
                    aria-label={`Show ${st.name}`}
                    onClick={() => setOpen([...open, st.uid])}
                  >
                    <PlusIcon size={14} /> <Typed>{st.name}</Typed>
                  </button>
                ))}
              </div>
            </>
          )}
          <h3>Not sold at</h3>
          <p className="muted small-note">The item is hidden when you pick one of these stores.</p>
          <div className="chipwrap not-sold" role="group" aria-label="Not sold at">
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
  const [unit, setUnit] = useState(item.unit);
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
    <Sheet title="Item" onClose={() => save()}>
      <label>
        Name
        <input value={name} onChange={e => setName(e.target.value)} maxLength={80} />
      </label>
      <div className="stepper">
        <span>Quantity</span>
        <button onClick={() => setQty(Math.max(1, qty - 1))} aria-label="Fewer">
          <MinusIcon size={18} />
        </button>
        <b>{qty}</b>
        <button onClick={() => setQty(Math.min(MAX_AMOUNT, qty + 1))} aria-label="More">
          <PlusIcon size={18} />
        </button>
      </div>
      <label>
        Unit
        <input
          value={unit}
          onChange={e => setUnit(e.target.value)}
          list="units"
          placeholder="Optional"
          maxLength={24}
          aria-label="Unit"
        />
      </label>
      <datalist id="units">
        {commonUnits(S.region().measures).map(u => (
          <option key={u} value={u} />
        ))}
      </datalist>
      <label>
        Note
        <input value={note} onChange={e => setNote(e.target.value)} placeholder="Optional" maxLength={200} />
      </label>
      {!!live.recipes?.length && (
        <div className="for-recipes" role="group" aria-label="Recipes">
          <span className="label">{live.recipes.length === 1 ? "Recipe" : "Recipes"}</span>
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
              ? `Price ${size && size.unit !== "" ? `for ${sizeText(size)}` : "each"}${live.checked && boughtAt ? ` at ${boughtAt.name}` : ""}`
              : live.checked && boughtAt
                ? `Paid at ${boughtAt.name}`
                : live.checked
                  ? "Price paid"
                  : "Price"}
            <input
              value={price}
              onChange={e => setPrice(e.target.value)}
              inputMode="decimal"
              placeholder={`Optional: ${money(0, priceStore)}`}
              aria-label="Price"
            />
          </label>
          {many && (
            <p className="muted small-note" role="status">
              {live.checked ? "Paid" : "About"} {money(line!, priceStore)} in all
              {paid && paid.total >= 0 && one === live.price && paid.discount > 0
                ? `, ${money(paid.discount, priceStore)} off`
                : ""}
              .
            </p>
          )}
          {live.checked &&
            last &&
            S.currencyAt(last.storeUid) === S.currencyAt(priceStore) &&
            price.trim() !== plain(last.price, priceStore) && (
              <button className="plain small suggest" onClick={() => setPrice(plain(last.price, priceStore))}>
                Use {money(last.price, last.storeUid)}, paid {lastStore ? `at ${lastStore.name} ` : ""}on{" "}
                {shortDate(last.at)}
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
      <p className="muted">Added by {item.addedBy || "someone"}</p>
      <button
        className="danger"
        onClick={() => {
          S.removeItem(live);
          onClose();
        }}
        aria-label="Delete item"
      >
        Delete
      </button>
    </Sheet>
  );
}
