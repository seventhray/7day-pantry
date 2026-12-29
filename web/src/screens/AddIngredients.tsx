// A recipe's ingredients, onto a list.
import { useState, useMemo, useId } from "react";
import { itemFor, type ListItem, type Pack, plan, scaleLine } from "../../../shared/purchase.ts";
import { figures } from "../locale.ts";
import { called, namesOf } from "../overlay.ts";
import { amount, keyOf } from "../parse.ts";
import * as S from "../store.ts";
import { many, t } from "../words.ts";
import { listName, TickAll, Typed, Written } from "./fields.tsx";
import { MinusIcon, PlusIcon } from "./icons.tsx";

/**
 * Adding ingredients to a list: each line is the household's own item when one fits by name (shared/
 * purchase.ts), and what goes on the list is what to buy, the list's own amount included: "3 eggs" makes Eggs 1 dozen,
 * "2 onions" adds 2 to the Onions already there. Nothing is ticked until someone does, and what the list has already
 * says so, with how much. Shown before anything is added.
 *
 * It goes to the list picked for a recipe before. Until there is one it is asked for: the list on screen may be the
 * hardware store's.
 *
 * ask: a recipe was just planned, and the one question is which of its items to add: a list to tick, Add and
 * Skip. No preview, and nothing about what is at home.
 */
export type IngredientRow = {
  /** Stays with the line when the recipe is changed meanwhile. */ id: string;
  line: string;
  factor: number;
  recipe: string;
  recipeUid: string;
};

export function AddIngredients({
  groups,
  ask,
  onDone,
}: {
  groups: { title?: string; times?: number; onTimes?: (n: number) => void; rows: IngredientRow[] }[];
  ask?: boolean;
  onDone?: () => void;
}) {
  const d = S.useList();
  const [picked, setTarget] = useState(() => S.recipeList(d.lists)),
    // One deleted meanwhile is none: another in its place would get what was meant for it.
    target = !picked ? S.recipeList(d.lists) : d.lists.some(l => l.uid === picked) ? picked : "";
  const all = groups.flatMap(g => g.rows);
  const known = useMemo(() => namesOf(d), [d.known, d.items, d.also]);
  const main = (n: string) => called(d.also, d.known, n).name;
  const info = (r: IngredientRow) => itemFor(r.line, known, main);
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const id = useId();
  const [added, setAdded] = useState("");
  const toggle = (id: string) => {
    const t = new Set(ticked);
    t.has(id) ? t.delete(id) : t.add(id);
    setTicked(t);
    setAdded("");
  };
  const onTarget: ListItem[] = d.items
    .filter(x => x.listUid === target && !x.checked)
    .map(x => ({ key: x.key, name: x.name, qty: x.qty, unit: x.unit, uid: x.uid }));
  const there = new Map(onTarget.map(x => [x.key, x]));
  const packOf = (key: string): Pack | undefined => {
    const o = d.storePrices.filter(p => p.key === key && p.sizeQty > 0).sort((a, b) => b.at - a.at)[0];
    return o ? { qty: o.sizeQty, unit: o.sizeUnit } : undefined;
  };
  const planned = plan(
    all.filter(r => ticked.has(r.id)),
    known,
    onTarget,
    packOf,
    main,
  );
  const changes = planned.filter(p => !p.unchanged).length;
  const shown = (qty: number, unit: string) => amount(qty, unit) || figures(1);
  const add = () => {
    let n = 0;
    const links: Parameters<typeof S.linkRecipes>[0] = [];
    for (const p of planned) {
      const itemUid = p.existing?.uid ?? S.addItem(target, p.name, p.qty, "", p.unit);
      links.push({ itemUid, recipes: p.from }); // what the list has enough of is for the recipe too
      if (p.unchanged) continue;
      if (p.existing) {
        S.editItem(p.existing.uid, p.existing.name, p.qty, "", 2);
        if (p.unit !== p.existing.unit) S.setUnit(p.existing.uid, p.unit);
      }
      n++;
    }
    S.linkRecipes(links);
    S.keepRecipeList(target);
    setAdded(
      n
        ? many(n, "Updated {list}: {n} item.", "Updated {list}: {n} items.", { list: listName(d, target) })
        : t("{list} already has all the ingredients.", { list: listName(d, target) }),
    );
    setTicked(new Set());
    onDone?.();
  };
  return (
    <div className="add-ingredients">
      <TickAll
        count={all.filter(r => info(r)).length}
        picked={all.filter(r => ticked.has(r.id)).length}
        onAll={on => {
          setTicked(new Set(on ? all.filter(r => info(r)).map(r => r.id) : []));
          setAdded("");
        }}
      />
      {groups.map((g, gi) => (
        <section key={gi}>
          {g.title && (
            <div className="ing-head-row">
              <h3>{g.title}</h3>
              {g.onTimes && (
                <div className="stepper scale" role="group" aria-label={t("Times to cook {title}", { title: g.title })}>
                  <span>{t("Cook")}</span>
                  <button onClick={() => g.onTimes!((g.times ?? 1) - 1)} aria-label={t("Fewer times")}>
                    <MinusIcon size={16} />
                  </button>
                  <b>×{figures(g.times ?? 1)}</b>
                  <button onClick={() => g.onTimes!((g.times ?? 1) + 1)} aria-label={t("More times")}>
                    <PlusIcon size={16} />
                  </button>
                </div>
              )}
            </div>
          )}
          <ul className="plainlist ingredients">
            {g.rows.map((r, i) => {
              const it = info(r),
                has = it && there.get(keyOf(it.name)),
                // By its name on the list where the line has another, and how much of it the list has
                as =
                  it && [it.matched && !it.same && it.name, has && amount(has.qty, has.unit)].filter(Boolean).join(" ");
              return it ? (
                <li key={r.id}>
                  <label className="tick">
                    <input
                      type="checkbox"
                      checked={ticked.has(r.id)}
                      onChange={() => toggle(r.id)}
                      aria-label={scaleLine(r.line, r.factor)}
                      aria-describedby={has ? `${id}${gi}-${i}` : undefined}
                    />
                    <span>
                      <Written>{scaleLine(r.line, r.factor)}</Written>
                      {has ? (
                        <span className="item-tag there" id={`${id}${gi}-${i}`}>
                          {as ? t("On list: {as}", { as }) : t("On list")}
                        </span>
                      ) : (
                        as && (
                          <span className="item-tag">
                            <Typed>{as}</Typed>
                          </span>
                        )
                      )}
                    </span>
                  </label>
                </li>
              ) : (
                <li key={r.id} className="ing-head">
                  <Written>{r.line}</Written>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
      {!ask && target && planned.length > 0 && (
        <div className="goes-on">
          <h3>{t("Goes on {list}", { list: listName(d, target) })}</h3>
          <ul className="plainlist">
            {planned.map(p => (
              <li key={p.key}>
                <b>
                  <Typed>{p.name}</Typed>
                </b>{" "}
                {shown(p.qty, p.unit)}
                <span className="muted">
                  {p.existing
                    ? p.unchanged
                      ? ` · ${t("the list has enough")}`
                      : ` · ${t("now {amount}", { amount: shown(p.existing.qty, p.existing.unit) })}`
                    : ` · ${t("new")}`}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {(d.lists.length > 1 || !target) && (
        <div className="chipwrap" role="group" aria-label={t("Add to which list")}>
          {d.lists.map(l => (
            <button
              key={l.uid}
              className={l.uid === target ? "chip small on" : "chip small"}
              aria-pressed={l.uid === target}
              onClick={() => {
                setTarget(l.uid);
                setAdded("");
              }}
            >
              <Typed>{l.name}</Typed>
            </button>
          ))}
        </div>
      )}
      {added && (
        <p className="muted" role="status">
          {added}
        </p>
      )}
      <div className="foot">
        <button className="primary" disabled={!target || !changes} onClick={add}>
          {!target
            ? t("Choose a list")
            : changes
              ? t("Add {n} to {list}", { n: changes, list: listName(d, target) })
              : t("Add to {list}", { list: listName(d, target) })}
        </button>
        {ask && (
          <button className="plain" onClick={() => onDone?.()}>
            {t("Skip")}
          </button>
        )}
      </div>
    </div>
  );
}

/** A recipe's lines, for so much of it. A line is known by its words, and by which it is of those with the same words. */
export const rowsOf = (r: S.Recipe, factor: number): IngredientRow[] => {
  const seen = new Map<string, number>();
  return (r.ingredients ? r.ingredients.split("\n") : []).map(line => {
    const nth = seen.get(line) ?? 0;
    seen.set(line, nth + 1);
    return { id: `${r.uid}:${nth}:${line}`, line, factor, recipe: r.name, recipeUid: r.uid };
  });
};
