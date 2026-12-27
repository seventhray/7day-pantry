// Importing recipes and lists: from text, a link, a file or a picture, then what to keep.
import { useState, useRef, useEffect, useMemo } from "react";
import { figures, number } from "../locale.ts";
import { MAX_RECIPES, MAX_ITEMS } from "../../../shared/import-limits.ts";
import { linkOf } from "../../../shared/links.ts";
import { has } from "../extras.ts";
import { asSpelled, called } from "../overlay.ts";
import { parseEntry } from "../parse.ts";
import * as S from "../store.ts";
import { isEnter, listName, TickAll } from "./fields.tsx";
import { ImportIcon, CameraIcon } from "./icons.tsx";
import { ImportRecipes } from "./ImportRecipes.tsx";
import { Sheet } from "./Sheet.tsx";
import { commas, t, many, w } from "../words.ts";
import { rich } from "./rich.tsx";
import { heard } from "../heard.ts";

const onList = (d: ReturnType<typeof S.useList>, listUid: string) =>
  new Set(d.items.filter(x => x.listUid === listUid && !x.checked).map(x => x.key));

/**
 * Import: paste text, a recipe link, a file or a screenshot; then choose what to keep. What was asked for sets the
 * page; whatever is found is shown.
 */
type ImportKind = "recipes" | "list";

const importTitle = (kind: ImportKind) => (kind === "recipes" ? t("Import recipes") : t("Import shopping lists"));

const READING: Record<string, string> = {
  text: w("Reading the text…"),
  file: w("Reading the file…"),
  page: w("Reading the page…"),
};

export function ImportSheet({
  kind,
  listUid,
  onBack,
  onClose,
  onRecipes,
}: {
  kind: ImportKind;
  listUid: string;
  onBack?: () => void;
  onClose: () => void;
  onRecipes: () => void;
}) {
  const [text, setText] = useState("");
  const [link, setLink] = useState("");
  const [busy, setBusy] = useState<string>(""); // what is being read
  const [wait, setWait] = useState<S.Wait>({ seconds: 0, ahead: 0 });
  const [error, setError] = useState("");
  const [result, setResult] = useState<S.Imported | null>(null);
  const [picture, setPicture] = useState<File | null>(null); // waiting for a yes
  const stop = useRef<AbortController | null>(null);
  useEffect(() => () => stop.current?.abort(), []); // closed while reading: cancelled on the server too
  const read = async (kind: "text" | "link" | "file", body: string | Blob, name: string, what: string) => {
    stop.current = new AbortController();
    setBusy(what);
    setError("");
    setWait({ seconds: 0, ahead: 0 });
    const r = await S.readImport(kind, body, name, setWait, stop.current.signal);
    setBusy("");
    if (r.cancelled) return;
    if (r.error) return setError(r.error);
    setResult(r.result!);
  };
  const pick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f) return;
    // A picture is the one thing here that only the server can read.
    if (!S.isPicture(f)) void read("file", f, f.name, "file");
    else if (has("pictures")) setPicture(f);
    else setError(t("This server can't read pictures. Paste the text instead."));
  };
  if (result)
    return (
      <ImportReview
        kind={kind}
        result={result}
        listUid={listUid}
        onBack={() => setResult(null)}
        onClose={onClose}
        onRecipes={onRecipes}
      />
    );
  const recipes = kind === "recipes";
  return (
    <Sheet title={importTitle(kind)} onBack={busy ? undefined : onBack} onClose={onClose}>
      {busy ? (
        <div className="reading" role="status">
          <p>
            {wait.ahead > 0
              ? t("Waiting: {ahead} to read before yours.", { ahead: wait.ahead })
              : busy === "picture"
                ? t("Reading the picture. This takes about a minute.")
                : t(READING[busy] ?? "")}
          </p>
          {busy === "picture" && (
            <>
              <div className="progress">
                <span style={{ width: `${Math.min(95, wait.seconds / 0.8)}%` }} />
              </div>
              <p className="muted">{figures(wait.seconds)} s</p>
            </>
          )}
          <button
            className="plain"
            onClick={() => {
              stop.current?.abort();
              setBusy("");
            }}
          >
            {t("Cancel")}
          </button>
        </div>
      ) : (
        <>
          <p className="muted">{t("Nothing is added until you choose what to keep.")}</p>
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          {recipes && (
            <>
              <h3>{t("Recipe link")}</h3>
              <div className="inline">
                <input
                  value={link}
                  onChange={e => setLink(e.target.value)}
                  inputMode="url"
                  placeholder={t("https://…")}
                  aria-label={t("Recipe link")}
                />
                <button
                  className="primary small"
                  disabled={!linkOf(link)}
                  onClick={() => read("link", link.trim(), "", "page")}
                  aria-label={t("Read the link")}
                >
                  {t("Read")}
                </button>
              </div>
            </>
          )}
          <h3>{t("Paste text")}</h3>
          <textarea
            value={text}
            onChange={e => setText(e.target.value)}
            rows={5}
            aria-label={t("Text to import")}
            placeholder={recipes ? t("Recipe") : t("One item per line")}
          />
          <button
            className="primary small"
            disabled={!text.trim()}
            onClick={() => read("text", text, "", "text")}
            aria-label={t("Read the text")}
          >
            {t("Read")}
          </button>
          <h3>{has("pictures") ? t("File or screenshot") : t("File")}</h3>
          {recipes && <p className="muted small-note">{t("Most recipe file formats are accepted.")}</p>}
          {picture && (
            <div className="hint" role="alert">
              <span>
                {t(
                  "This device can't read pictures. Send it to the server? The picture will be sent unencrypted and not saved.",
                )}
              </span>
              <button
                className="plain small"
                onClick={() => {
                  setPicture(null);
                  void read("file", picture, "", "picture");
                }}
              >
                {t("Send")}
              </button>
              <button className="plain small" onClick={() => setPicture(null)}>
                {t("Cancel")}
              </button>
            </div>
          )}
          <div className="inline wrap">
            <label className="file-button primary small with-icon">
              <ImportIcon size={16} /> {t("Choose file")}
              <input type="file" onChange={pick} aria-label={t("Choose a file to import")} />
            </label>
            {has("pictures") && (
              <label className="file-button primary small with-icon">
                <CameraIcon size={16} /> {t("Choose photo")}
                <input
                  type="file"
                  accept="image/*"
                  onChange={pick}
                  aria-label={t("Choose a screenshot or photo to import")}
                />
              </label>
            )}
          </div>
          <details className="help-more">
            {recipes ? (
              <>
                <summary>{t("Where to find your recipes")}</summary>
                <p>
                  <b>{t("Recipe apps:")}</b>{" "}
                  {t("look for Export or Backup in the app, often in its settings, and choose the file it saves.")}
                </p>
                <p>
                  <b>{t("Recipe sites:")}</b>{" "}
                  {has("pictures")
                    ? t("copy the page's link. If a site blocks it, paste the recipe's text or use a screenshot.")
                    : t("copy the page's link. If a site blocks it, paste the recipe's text.")}
                </p>
              </>
            ) : (
              <>
                <summary>{t("Where to find your lists")}</summary>
                <p>
                  <b>{t("Other apps:")}</b>{" "}
                  {has("pictures")
                    ? t("share or copy the list as text and paste it here, or take a screenshot.")
                    : t("share or copy the list as text and paste it here.")}
                </p>
                <p>
                  <b>{t("Files:")}</b> {t("CSV lists and text files.")}
                </p>
              </>
            )}
          </details>
        </>
      )}
    </Sheet>
  );
}

/** What an import found: items to add to a list and recipes to save, each ticked or not. */
function ImportReview({
  kind,
  result,
  listUid,
  onBack,
  onClose,
  onRecipes,
}: {
  kind: ImportKind;
  result: S.Imported;
  listUid: string;
  onBack: () => void;
  onClose: () => void;
  onRecipes: () => void;
}) {
  const d = S.useList();
  const [target, setTarget] = useState(listUid);
  const have = onList(d, target);
  const items = useMemo(
    () =>
      result.items
        .map((x, i) => {
          const entry = parseEntry(x.text);
          return { i, ...x, entry: { ...entry, name: asSpelled(d, entry.name) } };
        })
        .filter(x => x.entry.name),
    [result.items, d.known, d.items, d.also],
  );
  const [pickedItems, setPickedItems] = useState(
    () => new Set(items.filter(x => !x.done && !have.has(called(d.also, d.known, x.entry.name).key)).map(x => x.i)),
  );
  const [message, setMessage] = useState("");
  const flip = (set: Set<number>, put: (s: Set<number>) => void, i: number) => {
    const t = new Set(set);
    t.has(i) ? t.delete(i) : t.add(i);
    put(t);
  };
  const addItems = () => {
    let n = 0;
    for (const x of items)
      if (pickedItems.has(x.i)) {
        S.addItem(target, x.entry.name, x.entry.qty, x.entry.note, x.entry.unit);
        n++;
      }
    setMessage(many(n, "Added {n} item to {list}.", "Added {n} items to {list}.", { list: listName(d, target) }));
    setPickedItems(new Set());
  };
  // A recipe read as a list (no headings, or a screenshot taken for a list): keep its lines as a recipe instead.
  // Someone who came to import a recipe is asked for its name at once, above the lines.
  const wanted = kind === "recipes" && !result.recipes.length,
    [asRecipe, setAsRecipe] = useState<string | null>(wanted ? "" : null);
  const keepAsRecipe = () => {
    S.putRecipe({
      name: (asRecipe ?? "").trim() || t("Imported recipe"),
      source: t("Import"),
      servings: "",
      ingredients: items.map(x => x.text).join("\n"),
      steps: "",
      notes: "",
      tags: "",
    });
    setAsRecipe(null);
    setPickedItems(new Set());
    setMessage(t("Saved to the recipe box. Its ingredients are not on any list."));
  };
  const nothing = !items.length && !result.recipes.length;
  const nameIt = (
    <div className="inline as-recipe">
      <input
        autoFocus={!wanted}
        value={asRecipe ?? ""}
        onChange={e => setAsRecipe(e.target.value)}
        placeholder={t("Recipe name")}
        aria-label={t("Recipe name")}
        maxLength={160}
        onKeyDown={e => {
          if (isEnter(e)) keepAsRecipe();
        }}
      />
      <button className="primary small" onClick={keepAsRecipe} aria-label={t("Save recipe")}>
        {t("Save")}
      </button>
    </div>
  );
  return (
    <Sheet title={importTitle(kind)} onBack={onBack} onClose={onClose}>
      {result.note && <p className={nothing ? "error" : "muted"}>{heard(result.note)}</p>}
      {nothing && !result.note && <p className="muted">{t("No items or recipes found.")}</p>}
      {!!result.skipped && (
        <p className="muted">
          {many(result.skipped, "Skipped {n} unreadable recipe.", "Skipped {n} unreadable recipes.")}
        </p>
      )}
      {!!result.left && (
        <p className="muted">
          {result.recipes.length
            ? many(
                result.left,
                "Left out {left} recipe. The maximum is {most}.",
                "Left out {left} recipes. The maximum is {most}.",
                { left: number(result.left), most: number(MAX_RECIPES) },
              )
            : many(
                result.left,
                "Left out {left} item. The maximum is {most}.",
                "Left out {left} items. The maximum is {most}.",
                { left: number(result.left), most: number(MAX_ITEMS) },
              )}
        </p>
      )}
      {!!result.cut?.length && (
        <p className="muted">
          {result.cut.length > 4
            ? t("Too long, cut short: {names} and {n} more.", {
                names: commas(...result.cut.slice(0, 3)),
                n: result.cut.length - 3,
              })
            : t("Too long, cut short: {names}.", { names: commas(...result.cut) })}
        </p>
      )}
      {message && (
        <p className="ok-note" role="status">
          {message}
        </p>
      )}
      {wanted && items.length > 0 && asRecipe !== null && (
        <>
          <p className="muted">{t("This looks like a list. To save it as a recipe, name it.")}</p>
          {nameIt}
        </>
      )}
      {items.length > 0 && (
        <section className="part">
          <h3>{t("Items ({n})", { n: items.length })}</h3>
          <p className="muted small-note">{t("Crossed-off items and those already on the list start unchecked.")}</p>
          <TickAll
            count={items.length}
            picked={pickedItems.size}
            onAll={on => setPickedItems(new Set(on ? items.map(x => x.i) : []))}
          />
          <ul className="plainlist ingredients">
            {items.map(x => (
              <li key={x.i}>
                <label className="tick">
                  <input
                    type="checkbox"
                    checked={pickedItems.has(x.i)}
                    onChange={() => flip(pickedItems, setPickedItems, x.i)}
                    aria-label={x.text}
                  />
                  <span className={x.done ? "muted" : ""}>
                    {x.text}
                    {have.has(called(d.also, d.known, x.entry.name).key) && (
                      <span className="muted"> · {t("on the list")}</span>
                    )}
                  </span>
                </label>
              </li>
            ))}
          </ul>
          {d.lists.length > 1 && (
            <div className="chipwrap" role="group" aria-label={t("Add to which list")}>
              {d.lists.map(l => (
                <button
                  key={l.uid}
                  className={l.uid === target ? "chip small on" : "chip small"}
                  aria-pressed={l.uid === target}
                  onClick={() => setTarget(l.uid)}
                >
                  {l.name}
                </button>
              ))}
            </div>
          )}
          <div className="foot">
            <button
              className="primary"
              disabled={!pickedItems.size}
              onClick={addItems}
              aria-label={t("Add {size} to {list}", { size: pickedItems.size, list: listName(d, target) })}
            >
              {t("Add {size}", { size: pickedItems.size })}
            </button>
          </div>
          {!result.recipes.length &&
            (asRecipe === null ? (
              <button className="plain" onClick={() => setAsRecipe("")}>
                {t("Save as recipe")}
              </button>
            ) : (
              !wanted && nameIt
            ))}
          {message.startsWith("Saved to the recipe box") && (
            <button className="plain" onClick={onRecipes} aria-label={t("Open recipes")}>
              {t("Open")}
            </button>
          )}
        </section>
      )}
      {result.recipes.length > 0 && <ImportRecipes recipes={result.recipes} onRecipes={onRecipes} />}
    </Sheet>
  );
}
