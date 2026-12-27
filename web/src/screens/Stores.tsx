// Adding a store, and its details.
import { useState } from "react";
import { regionHere } from "../locale.ts";
import { storeCurrency } from "../../../shared/money.ts";
import { siteOf, domainOf, learnSearch, goodSearch, searchLink } from "../../../shared/stores.ts";
import { suggestStores } from "../../../shared/known-stores.ts";
import { currencies, currencyName } from "../format.ts";
import { keyOf } from "../parse.ts";
import * as S from "../store.ts";
import type { Store } from "../store.ts";
import { PlusIcon, OpenIcon } from "./icons.tsx";
import { type Ask, Sheet, ConfirmSheet } from "./Sheet.tsx";
import { commas, t } from "../words.ts";
import { rich } from "./rich.tsx";

/** Name a store and, if it has one, pick its website (for search links and Find product). */
export function AddStoreForm({ onAdded }: { onAdded?: (uid: string) => void }) {
  const d = S.useList();
  const [name, setName] = useState(""),
    [web, setWeb] = useState("");
  const site = siteOf(web),
    bad = !!web.trim() && !site;
  const have = new Set(d.stores.map(s => keyOf(s.name)));
  const add = (n: string, w: string) => {
    const uid = S.addStore(n.trim(), w);
    setName("");
    setWeb("");
    onAdded?.(uid);
  };
  const hits = suggestStores(name, S.currencyAt(), regionHere()).filter(([n]) => !have.has(keyOf(n)));
  return (
    <form
      className="add-store"
      onSubmit={e => {
        e.preventDefault();
        if (name.trim() && !bad) add(name, web);
      }}
    >
      <label>
        {t("Store")}
        <input
          value={name}
          onChange={e => setName(e.target.value)}
          placeholder={t("Any store")}
          maxLength={40}
          autoComplete="off"
          aria-label={t("Store name")}
        />
      </label>
      {hits.length > 0 && (
        <div className="chipwrap" role="group" aria-label={t("Suggestions")}>
          {hits.map(([n, w]) => (
            <button type="button" key={w} className="chip small outline" onClick={() => add(n, w)}>
              <PlusIcon size={14} /> {n}
            </button>
          ))}
        </div>
      )}
      {name.trim() && (
        <>
          <label>
            {t("Website")}
            <input
              value={web}
              onChange={e => setWeb(e.target.value)}
              placeholder={t("Optional")}
              inputMode="url"
              autoCapitalize="none"
              autoComplete="off"
              aria-label={t("Store website")}
            />
          </label>
          {bad && (
            <p className="error" role="alert">
              {t("That isn't a website address.")}
            </p>
          )}
          <button className="primary small" disabled={bad}>
            {t("Add")}
          </button>
        </>
      )}
    </form>
  );
}

/** A store's name, website, search page and currency. */
export function StoreSheet({ store, onClose }: { store: Store; onClose: () => void }) {
  const [name, setName] = useState(store.name),
    [web, setWeb] = useState(domainOf(store)),
    [page, setPage] = useState(store.search ?? "");
  const [currency, setCurrency] = useState(store.currency ?? "");
  const [ask, setAsk] = useState<Ask>(null);
  const site = siteOf(web),
    bad = !!web.trim() && !site,
    builtIn = store.kind !== "other" && site === domainOf(store);
  const learned = page.includes("%s")
      ? page.trim()
      : page.trim()
        ? learnSearch(page, t("milk").toLowerCase()) || learnSearch(page)
        : "",
    good = !page.trim() || goodSearch(learned, site);
  const save = () => {
    if (name.trim() && name.trim() !== store.name) S.renameStore(store.uid, name.trim());
    if (
      !bad &&
      good &&
      (site !== domainOf(store) ||
        currency !== (store.currency ?? "") ||
        (!builtIn && learned !== (store.search ?? "")))
    )
      S.setStoreSite(store.uid, site, site && !builtIn ? learned : "", currency);
    onClose();
  };
  return (
    <Sheet title={t("Store")} onClose={save}>
      <label>
        {t("Name")}
        <input value={name} onChange={e => setName(e.target.value)} maxLength={40} />
      </label>
      <label>
        {t("Website")}
        <input
          value={web}
          onChange={e => setWeb(e.target.value)}
          placeholder={t("Optional")}
          inputMode="url"
          autoCapitalize="none"
          autoComplete="off"
        />
      </label>
      {bad && (
        <p className="error" role="alert">
          {t("That isn't a website address.")}
        </p>
      )}
      {site && !builtIn && (
        <>
          <label>
            {t("Search page")}
            <input
              value={page}
              onChange={e => setPage(e.target.value)}
              placeholder={t("Optional")}
              inputMode="url"
              autoCapitalize="none"
              autoComplete="off"
            />
          </label>
          <p className="muted small-note">
            {rich("Search for {word} on {site}, then paste that page's address here.", {
              word: <b>{t("milk")}</b>,
              site,
            })}
          </p>
          {!good && (
            <p className="error" role="alert">
              {learned
                ? t("That page isn't on {site}.", { site })
                : t("That address doesn't have the word {word} in it.", { word: t("milk") })}
            </p>
          )}
        </>
      )}
      {site && good && (
        <a
          className="plain small with-icon"
          href={searchLink({ kind: builtIn ? store.kind : "other", site, search: learned }, t("milk"))}
          target="_blank"
          rel="noreferrer"
          aria-label={t("Try a search for {word}", { word: t("milk") })}
        >
          {t("Try")} <OpenIcon size={14} />
        </a>
      )}
      <label>
        {t("Currency")}
        <select value={currency} onChange={e => setCurrency(e.target.value)}>
          <option value="">
            {t("{currency} (automatic)", { currency: currencyName(storeCurrency("", site, S.currencyAt())) })}
          </option>
          {currencies().map(c => (
            <option key={c.code} value={c.code}>
              {c.name}
            </option>
          ))}
        </select>
      </label>
      <button
        className="danger"
        onClick={() =>
          setAsk({
            text: t("Remove {store}? Its product links and prices go with it, for everyone in the household.", {
              store: store.name,
            }),
            yes: t("Remove"),
            onYes: () => {
              S.removeStore(store.uid);
              onClose();
            },
          })
        }
      >
        {t("Remove")}
      </button>
      {ask && <ConfirmSheet {...ask} onClose={() => setAsk(null)} />}
    </Sheet>
  );
}

export function AddStoreSheet({ onClose }: { onClose: () => void }) {
  const d = S.useList();
  const [added, setAdded] = useState<string[]>([]); // several can be added in a row
  const names = added.map(u => d.stores.find(s => s.uid === u)?.name).filter(Boolean);
  return (
    <Sheet title={t("Add a store")} onClose={onClose}>
      <AddStoreForm onAdded={uid => setAdded(a => [...a, uid])} />
      <p className="muted" role="status">
        {names.length > 0 && t("Added {names}.", { names: commas(...names) })}
      </p>
      <p className="muted small-note">
        {t("Stores with website links can be searched for matching products and prices.")}
      </p>
    </Sheet>
  );
}

/**
 * The stores in this phone's order: the household's, or most used first (purchases plus what is bought now, ties by
 * ours).
 */
export function sortedStores(d: ReturnType<typeof S.useList>): Store[] {
  const ours = [...d.stores].sort((a, b) => a.position - b.position);
  if (S.storeSort() !== "used") return ours;
  const used = (st: Store) => st.uses + d.items.filter(x => x.checked && x.boughtAt === st.uid).length;
  return ours
    .map((st, i) => ({ st, i, n: used(st) }))
    .sort((a, b) => b.n - a.n || a.i - b.i)
    .map(x => x.st);
}
