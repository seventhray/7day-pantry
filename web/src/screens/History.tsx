// What was bought before, and one item's own history.
import { useState, useMemo, useEffect } from "react";
import { boughtAt, boughtLine } from "../bought.ts";
import { daysAgo, day } from "../format.ts";
import { called } from "../overlay.ts";
import { keyOf } from "../parse.ts";
import * as S from "../store.ts";
import { ItemPlaces } from "./EditItem.tsx";
import { Sheet } from "./Sheet.tsx";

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
    ? "Today"
    : days === 1
      ? "Yesterday"
      : days < 7
        ? a.toLocaleDateString(undefined, { weekday: "long" })
        : a.toLocaleDateString(undefined, {
            month: "long",
            ...(a.getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }),
          });
};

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
          ? a.name.localeCompare(b.name)
          : order === "often"
            ? b.count - a.count || b.lastAt - a.lastAt
            : b.at - a.at,
      );
  }, [d.known, d.items, d.lastBought, order, list.uid]);
  const typed = keyOf(q),
    hits = typed
      ? past.filter(k => k.key.includes(typed) || (d.also ?? []).some(a => a.target === k.key && a.key.includes(typed)))
      : past;
  // By date, items stand under their day, and a row says only what the day does not.
  const groups: { label: string; rows: typeof past }[] = [];
  for (const k of hits.slice(0, max)) {
    const label = order === "recent" ? pastDay(k.at) : "",
      g = groups[groups.length - 1];
    if (g?.label === label) g.rows.push(k);
    else groups.push({ label, rows: [k] });
  }
  const about = (k: (typeof past)[number]) => {
    const b = k.bought,
      said = order === "recent" && daysAgo(k.at) < 7; // the heading is the very day
    return [
      !b
        ? said
          ? "Not bought yet"
          : `Added ${day(k.lastAt)}`
        : said && daysAgo(b.at) === daysAgo(k.at)
          ? boughtAt(d, b)
          : `Bought ${boughtLine(d, b)}`,
      k.count > 1 ? `added ${k.count} times` : "",
    ]
      .filter(Boolean)
      .join(" · ");
  };
  const add = (name: string) => {
    S.addItem(list.uid, name, 1, "", "");
    setAdded(a => [...a, name]);
  };
  return (
    <>
      <Sheet title="History" onClose={onClose}>
        <p className="visually-hidden" role="status">
          {added.length > 0 && `Added ${added[added.length - 1]}`}
        </p>
        {d.known.length === 0 ? (
          <p className="muted">Items added to a list will appear here.</p>
        ) : (
          <>
            <input
              value={q}
              onChange={e => {
                setQ(e.target.value);
                setMax(PAST_PAGE);
              }}
              placeholder="Search history"
              aria-label="Search history"
              autoComplete="off"
            />
            <div className="chipwrap" role="group" aria-label="Order">
              {(
                [
                  ["recent", "Recent"],
                  ["often", "Most added"],
                  ["name", "A to Z"],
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
                          <button className="past-name" title="Edit" onClick={() => setOpen(k.name)}>
                            <b>{k.name}</b>
                            {about(k) && <span className="muted">{about(k)}</span>}
                          </button>
                          <button
                            className="plain small"
                            aria-label={`Add ${k.name} to ${list.name}`}
                            onClick={() => add(k.name)}
                          >
                            Add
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
                {typed ? `Nothing in the history matches "${q.trim()}".` : "Everything you've entered is on the list."}
              </p>
            )}
            {hits.length > max && (
              <button className="plain small" onClick={() => setMax(max + PAST_PAGE)}>
                Show more ({hits.length - max})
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
      title="Item"
      onClose={() => {
        save();
        onClose();
      }}
    >
      <label>
        Name
        <input value={text} onChange={e => setText(e.target.value)} maxLength={80} />
      </label>
      {joins && (
        <p className="muted small-note" role="status">
          You already have {to.name}. The two become one, with the products and purchases of both.
        </p>
      )}
      {text.trim() === name && (
        <button className="primary" onClick={onAdd} aria-label={`Add to ${list.name}`}>
          Add
        </button>
      )}
      <ItemPlaces
        name={name}
        itemKey={key}
        query={text.trim() || name}
        sectionUid={known?.sectionUid ?? ""}
        onSection={uid => S.setKnownSection(name, uid)}
      />
      <h3>Purchases</h3>
      {past === "asking" ? (
        <p className="muted" role="status">
          Loading…
        </p>
      ) : past === null ? (
        <p className="muted">Connect to the internet to see these.</p>
      ) : past.length === 0 ? (
        <p className="muted">None recorded yet.</p>
      ) : (
        <ul className="plainlist purchases">
          {past.map((b, i) => (
            <li key={i} className="muted">
              {boughtLine(d, b)}
              {b.by && `, added by ${b.by}`}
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
        aria-label="Forget this item"
      >
        Forget
      </button>
    </Sheet>
  );
}
