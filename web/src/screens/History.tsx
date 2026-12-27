// What was bought before, and one item's own history.
import { useState, useMemo, useEffect } from "react";
import { Typed } from "./fields.tsx";
import { weekday, month, monthYear, IN_ORDER } from "../locale.ts";
import { boughtLine } from "../bought.ts";
import { daysAgo, day, loose } from "../format.ts";
import { called } from "../overlay.ts";
import { keyOf } from "../parse.ts";
import * as S from "../store.ts";
import { ItemPlaces } from "./EditItem.tsx";
import { Sheet } from "./Sheet.tsx";
import { t, many } from "../words.ts";
import { rich } from "./rich.tsx";

/**
 * History: every name the household has entered that is not on this list now, with when and where it was last
 * bought. Add puts it back; tapping the name opens it, to change its products as for an item on the list.
 */
const PAST_PAGE = 60;

/** The heading an item stands under in History: its day for the last week, then its month. */
const pastDay = (at: number) => {
  const a = new Date(at),
    days = daysAgo(at);
  return days <= 0
    ? t("Today")
    : days === 1
      ? t("Yesterday")
      : days < 7
        ? weekday(a)
        : a.getFullYear() === new Date().getFullYear()
          ? month(a)
          : monthYear(a);
};

const addedLine = (k: { count: number; lastAt: number }) =>
  k.count > 1
    ? many(k.count, "Added {n} time, last {date}", "Added {n} times, last {date}", { date: day(k.lastAt) })
    : t("Added {date}", { date: day(k.lastAt) });

type PastOrder = "recent" | "often" | "name";

export function PastSheet({ list, onClose }: { list: S.List; onClose: () => void }) {
  const d = S.useList();
  const [q, setQ] = useState(""),
    [order, setOrder] = useState<PastOrder>("recent"),
    [max, setMax] = useState(PAST_PAGE);
  const [open, setOpen] = useState(""); // the name being changed
  const [added, setAdded] = useState<string[]>([]);
  const past = useMemo(() => {
    const onList = new Set(d.items.filter(x => x.listUid === list.uid && !x.checked).map(x => x.key));
    const last = new Map((d.lastBought ?? []).map(b => [b.key, b]));
    // Bought and not yet a purchase record: still under Recently bought.
    for (const x of d.items)
      if (x.checked && x.checkAt > (last.get(x.key)?.at ?? 0))
        last.set(x.key, { key: x.key, at: x.checkAt, storeUid: x.boughtAt, price: x.price });
    return d.known
      .map(k => {
        const key = keyOf(k.name),
          bought = last.get(key);
        return { ...k, key, bought, at: Math.max(k.lastAt, bought?.at ?? 0) };
      })
      .filter(k => !onList.has(k.key))
      .sort((a, b) =>
        order === "name"
          ? IN_ORDER.compare(a.name, b.name)
          : order === "often"
            ? b.count - a.count || b.lastAt - a.lastAt
            : b.at - a.at,
      );
  }, [d.known, d.items, d.lastBought, order, list.uid]);
  const typed = loose(q),
    hits = typed
      ? past.filter(
          k =>
            loose(k.key).includes(typed) ||
            (d.also ?? []).some(a => a.target === k.key && loose(a.key).includes(typed)),
        )
      : past;
  // By date, items stand under the day they were last added or bought.
  const groups: { label: string; rows: typeof past }[] = [];
  for (const k of hits.slice(0, max)) {
    const label = order === "recent" ? pastDay(k.at) : "",
      g = groups[groups.length - 1];
    if (g?.label === label) g.rows.push(k);
    else groups.push({ label, rows: [k] });
  }
  const about = (k: (typeof past)[number]) =>
    `${addedLine(k)} · ${k.bought ? t("Bought {what}", { what: boughtLine(d, k.bought) }) : t("Not bought yet")}`;
  const add = (name: string) => {
    S.addItem(list.uid, name, 1, "", "");
    setAdded(a => [...a, name]);
  };
  return (
    <>
      <Sheet title={t("History")} onClose={onClose}>
        <p className="visually-hidden" role="status">
          {added.length > 0 && t("Added {x}", { x: added[added.length - 1] })}
        </p>
        {d.known.length === 0 ? (
          <p className="muted">{t("Items added to a list will appear here.")}</p>
        ) : (
          <>
            <input
              value={q}
              onChange={e => {
                setQ(e.target.value);
                setMax(PAST_PAGE);
              }}
              placeholder={t("Search history")}
              aria-label={t("Search history")}
              autoComplete="off"
            />
            <div className="chipwrap" role="group" aria-label={t("Order")}>
              {(
                [
                  ["recent", t("Recent")],
                  ["often", t("Most added")],
                  ["name", t("A to Z")],
                ] as const
              ).map(([v, label]) => (
                <button
                  key={v}
                  className={order === v ? "chip small on" : "chip small"}
                  aria-pressed={order === v}
                  onClick={() => setOrder(v)}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="past-list">
              {groups.map(g => (
                <section key={g.label} aria-label={g.label || undefined}>
                  {g.label && <h3>{g.label}</h3>}
                  <ul className="plainlist past">
                    {g.rows.map(k => (
                      <li key={k.key}>
                        <div className="spread">
                          <button className="past-name" title={t("Edit")} onClick={() => setOpen(k.name)}>
                            <b>
                              <Typed>{k.name}</Typed>
                            </b>
                            <span className="muted">{about(k)}</span>
                          </button>
                          <button
                            className="plain small"
                            aria-label={t("Add {name} to {list}", { name: k.name, list: list.name })}
                            onClick={() => add(k.name)}
                          >
                            {t("Add")}
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
            </div>
            {hits.length === 0 && (
              <p className="muted">
                {typed
                  ? t('Nothing in the history matches "{q}".', { q: q.trim() })
                  : t("Everything you've entered is on the list.")}
              </p>
            )}
            {hits.length > max && (
              <button className="plain small" onClick={() => setMax(max + PAST_PAGE)}>
                {t("Show more ({n})", { n: hits.length - max })}
              </button>
            )}
          </>
        )}
      </Sheet>
      {open && (
        <HistoryItem
          name={open}
          list={list}
          onAdd={() => {
            add(open);
            setOpen("");
          }}
          onClose={() => setOpen("")}
        />
      )}
    </>
  );
}

/**
 * An item in History: its name, section, stores, products and prices, as in the sheet of an item on the list, and its
 * purchases.
 */
function HistoryItem({
  name,
  list,
  onAdd,
  onClose,
}: {
  name: string;
  list: S.List;
  onAdd: () => void;
  onClose: () => void;
}) {
  const d = S.useList(),
    key = keyOf(name);
  const [text, setText] = useState(name),
    [past, setPast] = useState<S.Bought[] | null | "asking">("asking");
  useEffect(() => {
    void S.itemHistory(key).then(setPast);
  }, [key]);
  const known = d.known.find(k => keyOf(k.name) === key);
  const to = called(d.also, d.known, text),
    joins = to.key !== key && d.known.some(k => keyOf(k.name) === to.key);
  const save = () => {
    const to = text.trim();
    if (to && to !== name) S.renameKnown(name, to);
    return to || name;
  };
  return (
    <Sheet
      title={t("Item")}
      onClose={() => {
        save();
        onClose();
      }}
    >
      <label>
        {t("Name")}
        <input value={text} onChange={e => setText(e.target.value)} maxLength={80} />
      </label>
      {joins && (
        <p className="muted small-note" role="status">
          {rich("You already have {name}. The two become one, with the products and purchases of both.", {
            name: <Typed>{to.name}</Typed>,
          })}
        </p>
      )}
      {text.trim() === name && (
        <button className="primary" onClick={onAdd} aria-label={t("Add to {list}", { list: list.name })}>
          {t("Add")}
        </button>
      )}
      <ItemPlaces
        name={name}
        itemKey={key}
        query={text.trim() || name}
        sectionUid={known?.sectionUid ?? ""}
        onSection={uid => S.setKnownSection(name, uid)}
      />
      <h3>{t("Purchases")}</h3>
      {known && <p className="muted">{addedLine(known)}</p>}
      {past === "asking" ? (
        <p className="muted" role="status">
          {t("Loading…")}
        </p>
      ) : past === null ? (
        <p className="muted">{t("Connect to the internet to see these.")}</p>
      ) : past.length === 0 ? (
        <p className="muted">{t("None recorded yet.")}</p>
      ) : (
        <ul className="plainlist purchases">
          {past.map((b, i) => (
            <li key={i} className="muted">
              {b.by ? t("{what}, added by {person}", { what: boughtLine(d, b), person: b.by }) : boughtLine(d, b)}
            </li>
          ))}
        </ul>
      )}
      <button
        className="danger"
        onClick={() => {
          S.forgetItem(name);
          onClose();
        }}
        aria-label={t("Forget this item")}
      >
        {t("Forget")}
      </button>
    </Sheet>
  );
}
