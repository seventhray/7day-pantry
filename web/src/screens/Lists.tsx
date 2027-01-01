// The household's lists: a new one, their names and order.
import { useState } from "react";
import { domainOf } from "../../../shared/stores.ts";
import { type List, walkingOrder } from "../overlay.ts";
import * as S from "../store.ts";
import { RenameField, Reorder, Typed } from "./fields.tsx";
import { type Ask, Sheet, ConfirmSheet } from "./Sheet.tsx";
import { AddStoreForm, StoreSheet } from "./Stores.tsx";
import type { SheetName } from "./BottomBar.tsx";
import { CheckIcon, PlusIcon, TrashIcon } from "./icons.tsx";
import { many, t } from "../words.ts";
import { sectionName } from "../section-names.ts";
import { IconSheet, SectionIconButton } from "./SectionIcon.tsx";

/** The other members, to check who a list is shared with. value: their accounts, or null for everyone. */
function ShareWith({ value, onChange }: { value: string[] | null; onChange: (v: string[] | null) => void }) {
  const others = S.othersIn(S.useList()),
    all = others.map(p => p.accountId),
    on = value ?? all;
  const pick = (next: string[]) => onChange(all.every(a => next.includes(a)) ? null : next);
  return (
    <fieldset className="share-with">
      <legend>{t("Share with")}</legend>
      {others.length > 1 && (
        <label className="tick">
          <input type="checkbox" checked={!value} onChange={() => onChange(value ? null : [])} />
          <span>{t("Everyone")}</span>
        </label>
      )}
      {others.map(p => (
        <label key={p.accountId} className="tick">
          <input
            type="checkbox"
            checked={on.includes(p.accountId)}
            onChange={() => pick(on.includes(p.accountId) ? on.filter(a => a !== p.accountId) : [...on, p.accountId])}
          />
          <Typed>{p.name}</Typed>
        </label>
      ))}
    </fieldset>
  );
}

/** Who a list is shared with, in words. */
function sharedWith(d: ReturnType<typeof S.useList>, l: List) {
  if (!l.accounts) return t("Everyone");
  const names = S.othersIn(d)
    .filter(p => l.accounts!.includes(p.accountId))
    .map(p => p.name);
  return names.length ? names.join(", ") : t("Only you");
}

/** Changed at once, as each box is checked. */
function ShareSheet({ list: l, onClose }: { list: List; onClose: () => void }) {
  const d = S.useList();
  return (
    <Sheet title={l.name} onClose={onClose}>
      {S.isLastOpen(d.lists, l) ? (
        <p className="muted">{t("One list must be shared with everyone.")}</p>
      ) : (
        <ShareWith value={l.accounts ?? null} onChange={v => S.shareList(l.uid, v)} />
      )}
    </Sheet>
  );
}

/**
 * Each list's name, the store it is for and who it is shared with, to change, and a button to delete it. The last one
 * everyone has stays.
 */
function ListRows() {
  const d = S.useList(),
    stores = [...d.stores].sort((a, b) => a.position - b.position),
    [ask, setAsk] = useState<Ask>(null),
    [sharing, setSharing] = useState(""),
    shared = d.lists.find(l => l.uid === sharing);
  const remove = (uid: string, list: string) =>
    setAsk({
      text: t("Delete {list}? Items on this list will not be deleted from history.", { list }),
      yes: t("Delete"),
      onYes: () => S.deleteList(uid),
    });
  return (
    <>
      <ul className="plainlist">
        {d.lists.map(l => (
          <li key={l.uid} className="listrow">
            <RenameField
              value={l.name}
              label={t("Name of the list {list}", { list: l.name })}
              onSave={v => S.renameList(l.uid, v)}
            />
            {!S.isLastOpen(d.lists, l) && (
              <button
                className="plain"
                aria-label={t("Delete {name}", { name: l.name })}
                onClick={() => remove(l.uid, l.name)}
              >
                <TrashIcon size={18} />
              </button>
            )}
            <select
              aria-label={t("Store for {list}", { list: l.name })}
              value={l.storeUid}
              onChange={e => S.setListStore(l.uid, e.target.value)}
            >
              <option value="">{t("list/Any store")}</option>
              {stores.map(st => (
                <option key={st.uid} value={st.uid}>
                  {st.name}
                </option>
              ))}
            </select>
            {S.othersIn(d).length > 0 && (
              <button className="plain small share-line" onClick={() => setSharing(l.uid)}>
                {t("Shared with: {names}", { names: sharedWith(d, l) })}
              </button>
            )}
          </li>
        ))}
      </ul>
      {shared && <ShareSheet list={shared} onClose={() => setSharing("")} />}
      {ask && <ConfirmSheet {...ask} onClose={() => setAsk(null)} />}
    </>
  );
}

/** The lists, to pick the one on screen: what its name at the top opens. */
export function PickListSheet({
  at,
  onSheet,
  onClose,
}: {
  at?: string;
  onSheet: (s: SheetName) => void;
  onClose: () => void;
}) {
  const d = S.useList();
  const left = (uid: string) => d.items.filter(x => x.listUid === uid && !x.checked).length;
  return (
    <Sheet title={t("Lists")} onClose={onClose}>
      <ul className="list-picks">
        {d.lists.map(l => (
          <li key={l.uid}>
            <button
              className="list-pick"
              aria-current={l.uid === at ? "true" : undefined}
              onClick={() => {
                S.setCurrentList(l.uid);
                onClose();
              }}
            >
              <CheckIcon size={18} />
              <Typed>{l.name}</Typed>
              {l.accounts && <span className="muted share-note">{sharedWith(d, l)}</span>}
              <span className="muted">{left(l.uid) ? many(left(l.uid), "{n} item", "{n} items") : t("Empty")}</span>
            </button>
          </li>
        ))}
      </ul>
      <div className="list-do">
        <button className="plain with-icon" onClick={() => onSheet("newlist")}>
          <PlusIcon size={16} /> {t("New list")}
        </button>
        <button className="plain" onClick={() => onSheet("editlists")}>
          {t("Edit lists")}
        </button>
      </div>
    </Sheet>
  );
}

export function EditListsSheet({ onSheet, onClose }: { onSheet: (s: SheetName) => void; onClose: () => void }) {
  return (
    <Sheet title={t("Edit lists")} onClose={onClose} onBack={() => onSheet("picklist")}>
      <ListRows />
    </Sheet>
  );
}

/** The lists, and a new one. At the top of Settings. */
export function ListsSettings({ onClose }: { onClose: () => void }) {
  const [adding, setAdding] = useState(false);
  return (
    <>
      <h3>{t("Lists")}</h3>
      <ListRows />
      <button className="plain with-icon" onClick={() => setAdding(true)}>
        <PlusIcon size={16} /> {t("New list")}
      </button>
      {adding && <NewListSheet onClose={() => setAdding(false)} onAdded={onClose} />}
    </>
  );
}

export function ListsSheet({ onClose }: { onClose: () => void }) {
  const d = S.useList();
  const [orderFor, setOrderFor] = useState("");
  const stores = [...d.stores].sort((a, b) => a.position - b.position);
  const ordered = walkingOrder(
    d.sections,
    d.stores.find(s => s.uid === orderFor),
  );
  const [ask, setAsk] = useState<Ask>(null);
  const [newSection, setNewSection] = useState("");
  const [editing, setEditing] = useState(""); // the store whose sheet is open
  const [iconFor, setIconFor] = useState(""); // the section whose icons are open
  const picking = d.sections.find(s => s.uid === iconFor);
  return (
    <Sheet title={t("Stores")} onClose={onClose}>
      <p className="muted small-note">{t("Drag or tap a handle to change the store order.")}</p>
      <Reorder rows={stores} onOrder={S.setStoreOrder}>
        {st => (
          <>
            <span className="store-line">
              <b>
                <Typed>{st.name}</Typed>
              </b>
              {domainOf(st) && <span className="muted">{domainOf(st)}</span>}
            </span>
            <button
              className="plain small"
              aria-label={t("Edit {store}", { store: st.name })}
              onClick={() => setEditing(st.uid)}
            >
              {t("Edit")}
            </button>
          </>
        )}
      </Reorder>
      <AddStoreForm />
      <h3>{t("Aisle order")}</h3>
      <p className="muted small-note">{t("Tap an icon to change it.")}</p>
      <select
        className="whole"
        aria-label={t("Aisle order for")}
        value={orderFor}
        onChange={e => setOrderFor(e.target.value)}
      >
        <option value="">{t("Usual order")}</option>
        {stores.map(st => (
          <option key={st.uid} value={st.uid}>
            {st.name}
          </option>
        ))}
      </select>
      <Reorder rows={ordered} onOrder={uids => S.setSectionOrder(orderFor, uids)}>
        {sec => (
          <>
            <SectionIconButton of={sec} onClick={() => setIconFor(sec.uid)} />
            <span className="grow">{sectionName(sec.name)}</span>
          </>
        )}
      </Reorder>
      {ask && <ConfirmSheet {...ask} onClose={() => setAsk(null)} />}
      <form
        className="inline"
        onSubmit={e => {
          e.preventDefault();
          if (newSection.trim()) {
            S.addSection(newSection.trim());
            setNewSection("");
          }
        }}
      >
        <input
          value={newSection}
          onChange={e => setNewSection(e.target.value)}
          placeholder={t("New section")}
          maxLength={40}
        />
        <button className="primary small" disabled={!newSection.trim()}>
          {t("Add")}
        </button>
      </form>
      {picking && <IconSheet of={picking} onClose={() => setIconFor("")} />}
      {editing && d.stores.some(s => s.uid === editing) && (
        <StoreSheet store={d.stores.find(s => s.uid === editing)!} onClose={() => setEditing("")} />
      )}
    </Sheet>
  );
}

export function NewListSheet({ onClose, onAdded }: { onClose: () => void; onAdded?: () => void }) {
  const [name, setName] = useState(""),
    [accounts, setAccounts] = useState<string[] | null>(null),
    others = S.othersIn(S.useList());
  return (
    <Sheet title={t("New list")} onClose={onClose}>
      <form
        className="new-list"
        onSubmit={e => {
          e.preventDefault();
          if (name.trim()) {
            S.setCurrentList(S.addList(name.trim(), accounts));
            onClose();
            onAdded?.();
          }
        }}
      >
        <input
          value={name}
          onChange={e => setName(e.target.value)}
          placeholder={t("Shopping")}
          maxLength={40}
          autoFocus
          aria-label={t("List name")}
        />
        {others.length > 0 && <ShareWith value={accounts} onChange={setAccounts} />}
        <button className="primary" disabled={!name.trim()}>
          {t("Add")}
        </button>
      </form>
    </Sheet>
  );
}
