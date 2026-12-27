// Items and recipes saved twice: More, Import and Sort. Nothing is joined by itself; each pair is kept or merged here.
import { useEffect, useMemo, useState } from "react";
import { Dots, Typed } from "./fields.tsx";
import { figures, shortDateYear } from "../locale.ts";
import * as S from "../store.ts";
import { Sheet } from "./Sheet.tsx";
import { MergeParts } from "./ImportRecipes.tsx";
import { keyOf } from "../parse.ts";
import { itemTwins } from "../../../shared/item-match.ts";
import { recipeMatcher, type Found } from "../../../shared/recipe-match.ts";
import { merge, type Takes } from "../merge.ts";
import { t, many } from "../words.ts";

type Recipe = NonNullable<ReturnType<typeof S.useList>["recipes"]>[number];
type Kind = "items" | "recipes";
type Pair = { a: Recipe; b: Recipe; found: Found<Recipe> };
const day = (ms: number) => shortDateYear(ms);
const ingredients = (n: number) => many(n, "{n} ingredient", "{n} ingredients");

export function DuplicatesSheet({ onBack, onClose }: { onBack?: () => void; onClose: () => void }) {
  const d = S.useList(),
    [kind, setKind] = useState<Kind>("items"),
    [open, setOpen] = useState(""),
    [said, setSaid] = useState<null | { text: string; undo?: () => void }>(null);
  const apart = S.keptApart(),
    kept = [...apart].filter(p => p.startsWith(`${kind} `)).length;
  const items = useMemo(() => itemTwins(d.known), [d.known])
    .map(t => ({ ...t, id: S.pairOf("items", keyOf(t.a.name), keyOf(t.b.name)) }))
    .filter(t => !apart.has(t.id));
  const loading = d.state !== "offline" && (d.recipes ?? []).some(r => r.partial);
  const [found, setFound] = useState<Pair[] | null>(null);
  // Compared a little at a time, so a big recipe box never holds the phone up.
  useEffect(() => {
    if (loading) return;
    let on = true;
    void (async () => {
      const box = [...(d.recipes ?? [])].filter(r => !r.partial).sort((a, b) => a.addedAt - b.addedAt),
        m = recipeMatcher(box),
        seen = new Set<string>(),
        out: Pair[] = [];
      let t = performance.now();
      for (const r of box) {
        for (const f of m.like(r, { n: 8 })) {
          const id = S.pairOf("recipes", r.uid, f.it.uid);
          if (f.it.uid === r.uid || seen.has(id)) continue;
          seen.add(id);
          out.push({ a: r, b: f.it, found: f });
        }
        if (performance.now() - t > 40) {
          await new Promise(go => setTimeout(go));
          if (!on) return;
          t = performance.now();
        }
      }
      setFound(out.sort((x, y) => y.found.score - x.found.score));
    })();
    return () => {
      on = false;
    };
  }, [d.recipes, loading]);
  const here = new Set((d.recipes ?? []).map(r => r.uid)),
    recipes = found
      ?.map(p => ({ ...p, id: S.pairOf("recipes", p.a.uid, p.b.uid) }))
      .filter(p => !apart.has(p.id) && here.has(p.a.uid) && here.has(p.b.uid));

  const tell = (text: string, undo?: () => void) => {
    setSaid({ text, undo });
    setOpen("");
    document.querySelector(".sheet")?.scrollTo({ top: 0 });
  };
  const keep = (id: string, a: string, b: string) => {
    S.keepApart(id, true);
    setSaid({
      text: a === b ? t("Kept both: {a}.", { a }) : t("Kept {a} and {b}.", { a, b }),
      undo: () => S.keepApart(id, false),
    });
    setOpen("");
  };
  const onList = new Map(
    d.items.filter(x => !x.checked).map(x => [x.key, d.lists.find(l => l.uid === x.listUid)?.name ?? ""]),
  );
  const none = kind === "items" ? !items.length : recipes && !recipes.length;
  return (
    <Sheet title={t("Duplicates")} onBack={onBack} onClose={onClose}>
      <div className="chipwrap" role="group" aria-label={t("Look for")}>
        {(
          [
            ["items", t("Items"), items.length],
            ["recipes", t("Recipes"), recipes?.length],
          ] as const
        ).map(([k, label, n]) => (
          <button
            key={k}
            className={kind === k ? "chip small on" : "chip small"}
            aria-pressed={kind === k}
            onClick={() => {
              setKind(k);
              setOpen("");
              setSaid(null);
            }}
          >
            {label}
            {n !== undefined && ` (${figures(n)})`}
          </button>
        ))}
      </div>
      {said && (
        <div className="spread" role="status">
          <span className="ok-note">{said.text}</span>
          {said.undo && (
            <button
              className="plain small"
              onClick={() => {
                said.undo!();
                setSaid(null);
              }}
            >
              {t("Undo")}
            </button>
          )}
        </div>
      )}
      {kind === "recipes" && !recipes && (
        <p className="muted" role="status">
          {loading ? t("Loading the recipes…") : t("Comparing…")}
        </p>
      )}
      {none && <p className="muted">{t("No duplicates found.")}</p>}
      <ul className="plainlist ingredients">
        {kind === "items" &&
          items.map(({ a, b, id }) => (
            <ItemPair
              key={id}
              a={a}
              b={b}
              on={onList}
              open={open === id}
              onOpen={() => setOpen(open === id ? "" : id)}
              onKeep={() => keep(id, a.name, b.name)}
              onMerge={(to, from) => {
                S.setAlso(to, from, true);
                tell(t("Merged {from} into {to}.", { from, to }));
              }}
            />
          ))}
        {kind === "recipes" &&
          recipes?.map(({ a, b, found: f, id }) => (
            <RecipePair
              key={id}
              a={a}
              b={b}
              found={f}
              open={open.startsWith(id) ? open.slice(id.length + 1) : ""}
              onOpen={v => setOpen(v ? `${id} ${v}` : "")}
              onKeep={() => keep(id, a.name, b.name)}
              onDone={tell}
            />
          ))}
      </ul>
      {kept > 0 && (
        <button
          className="plain small"
          onClick={() => {
            S.forgetApart(kind);
            setSaid(null);
          }}
          aria-label={t("Show {kept} kept", { kept })}
        >
          {t("Show {kept} kept", { kept })}
        </button>
      )}
    </Sheet>
  );
}

type Item = S.Known;
function ItemPair({
  a,
  b,
  on,
  open,
  onOpen,
  onKeep,
  onMerge,
}: {
  a: Item;
  b: Item;
  on: Map<string, string>;
  open: boolean;
  onOpen: () => void;
  onKeep: () => void;
  onMerge: (to: string, from: string) => void;
}) {
  const [to, setTo] = useState(b.count > a.count ? b.name : a.name),
    from = to === a.name ? b.name : a.name; // the one used more, at first
  const line = (x: Item) => (
    <div>
      <b>
        <Typed>{x.name}</Typed>
      </b>
      <span className="muted">
        {" "}
        ·{" "}
        <Dots
          of={[
            many(x.count, "added {n} time", "added {n} times"),
            on.has(keyOf(x.name)) && t("on {list}", { list: on.get(keyOf(x.name)) || t("the list") }),
          ]}
        />
      </span>
    </div>
  );
  return (
    <li className="dupe" aria-label={t("{name} and {name2}", { name: a.name, name2: b.name })}>
      <div>
        {line(a)}
        {line(b)}
      </div>
      <div
        className="dupe-do two"
        role="group"
        aria-label={t("What to do with {name} and {name2}", { name: a.name, name2: b.name })}
      >
        <button className="chip small" onClick={onKeep}>
          {t("Keep both")}
        </button>
        <button className={open ? "chip small on" : "chip small"} aria-expanded={open} onClick={onOpen}>
          {t("Merge")}
        </button>
      </div>
      {open && (
        <>
          <div className="chipwrap names" role="group" aria-label={t("Name to keep")}>
            <b className="keep-name">{t("Keep")}</b>
            {[a.name, b.name].map(n => (
              <button
                key={n}
                className={to === n ? "chip small on" : "chip small"}
                aria-pressed={to === n}
                onClick={() => setTo(n)}
              >
                {n}
              </button>
            ))}
          </div>
          <p className="muted small-note">
            {t(
              "{from} becomes an alternate name for {to}. Its products, prices and purchases move there. This can't be undone.",
              { from, to },
            )}
          </p>
          <button className="primary" onClick={() => onMerge(to, from)} aria-label={t("Merge into {to}", { to })}>
            {t("Merge")}
          </button>
        </>
      )}
    </li>
  );
}

function RecipePair({
  a,
  b,
  found,
  open,
  onOpen,
  onKeep,
  onDone,
}: {
  a: Recipe;
  b: Recipe;
  found: Found<Recipe>;
  open: string;
  onOpen: (v: string) => void;
  onKeep: () => void;
  onDone: (text: string, undo: () => void) => void;
}) {
  const [takes, setTakes] = useState<Takes>({}),
    [names, setNames] = useState<[string, string]>([a.name, b.name]);
  const line = (r: Recipe) => (
    <div>
      <b>
        <Typed>{r.name}</Typed>
      </b>
      <span className="muted">
        {" "}
        · {ingredients(r.ingredients ? r.ingredients.split("\n").length : 0)} ·{" "}
        {t("added {date}", { date: day(r.addedAt) })}
      </span>
    </div>
  );
  const why = [
    found.name && t("Same name"),
    found.page && t("Same page"),
    found.of > 0 &&
      many(found.of, "{shared} of {n} ingredient the same", "{shared} of {n} ingredients the same", {
        shared: found.shared,
      }),
  ]
    .filter(Boolean)
    .join(" · ");
  const doMerge = () => {
    const whole = merge(a, b, takes);
    onDone(t("Merged into {whole}.", { whole: whole.name }), S.joinRecipes(a, b, whole));
  };
  const doRename = () => {
    const was = [a, b],
      now = names.map((n, i) => n.trim() || was[i]!.name);
    was.forEach((r, i) => {
      if (now[i] !== r.name) S.putRecipe({ ...r, name: now[i]! });
    });
    onDone(t("Renamed."), () => {
      was.forEach((r, i) => {
        if (now[i] !== r.name) S.putRecipe(r);
      });
    });
  };
  const act = (v: string, label: string) => (
    <button
      className={open === v ? "chip small on" : "chip small"}
      aria-expanded={open === v}
      onClick={() => onOpen(open === v ? "" : v)}
    >
      {label}
    </button>
  );
  return (
    <li className="dupe" aria-label={t("{name} and {name2}", { name: a.name, name2: b.name })}>
      <div>
        {line(a)}
        {line(b)}
        <small className="muted">{why}</small>
      </div>
      <div
        className="dupe-do three"
        role="group"
        aria-label={t("What to do with {name} and {name2}", { name: a.name, name2: b.name })}
      >
        <button className="chip small" onClick={onKeep}>
          {t("Keep both")}
        </button>
        {act("merge", t("Merge"))}
        {act("rename", t("Rename"))}
      </div>
      {open === "merge" && (
        <>
          <MergeParts
            box={a}
            file={b}
            takes={takes}
            titles={[t("First"), t("Second")]}
            onTake={(p, v) => setTakes({ ...takes, [p]: v })}
          />
          <button
            className="primary"
            onClick={doMerge}
            aria-label={t("Merge {name} and {name2}", { name: a.name, name2: b.name })}
          >
            {t("Merge")}
          </button>
        </>
      )}
      {open === "rename" && (
        <>
          {([0, 1] as const).map(i => (
            <input
              key={i}
              value={names[i]}
              maxLength={160}
              aria-label={i ? t("Second name") : t("First name")}
              onChange={e => setNames(i ? [names[0], e.target.value] : [e.target.value, names[1]])}
            />
          ))}
          <button
            className="primary"
            disabled={names[0].trim() === a.name && names[1].trim() === b.name}
            onClick={doRename}
          >
            {t("Rename")}
          </button>
        </>
      )}
    </li>
  );
}
