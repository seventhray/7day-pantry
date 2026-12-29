// The household's lists: a new one, their names and order.
import { useState } from "react";
import { domainOf } from "../../../shared/stores.ts";
import { walkingOrder } from "../overlay.ts";
import * as S from "../store.ts";
import { RenameField, Reorder, Typed } from "./fields.tsx";
import { type Ask, Sheet, ConfirmSheet } from "./Sheet.tsx";
import { AddStoreForm, StoreSheet } from "./Stores.tsx";
import type { SheetName } from "./BottomBar.tsx";
import { CheckIcon, PlusIcon, TrashIcon } from "./icons.tsx";
import { many, t } from "../words.ts";
import { sectionName } from "../section-names.ts";
import { IconSheet, SectionIconButton } from "./SectionIcon.tsx";

/** Each list's name and the store it is for, to change, and a button to delete it. The last one stays. */
function ListRows() {
  const d = S.useList(),
    stores = [...d.stores].sort((a, b) => a.position - b.position),
    [ask, setAsk] = useState<Ask>(null);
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
            {d.lists.length > 1 && (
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
          </li>
        ))}
      </ul>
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
  const [name, setName] = useState("");
  return (
    <>
      <h3>{t("Lists")}</h3>
      <ListRows />
      <form
        className="inline"
        onSubmit={e => {
          e.preventDefault();
          if (name.trim()) {
            S.setCurrentList(S.addList(name.trim()));
            onClose();
          }
        }}
      >
        <input value={name} onChange={e => setName(e.target.value)} placeholder={t("New list")} maxLength={40} />
        <button className="primary small" disabled={!name.trim()}>
          {t("Add")}
        </button>
      </form>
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

export function NewListSheet({ onClose }: { onClose: () => void }) {
  const [name, setName] = useState("");
  return (
    <Sheet title={t("New list")} onClose={onClose}>
      <form
        className="inline"
        onSubmit={e => {
          e.preventDefault();
          if (name.trim()) {
            S.setCurrentList(S.addList(name.trim()));
            onClose();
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
        <button className="primary small" disabled={!name.trim()}>
          {t("Add")}
        </button>
      </form>
      <p className="muted">{t("Lists are shared with everyone in the household. Rename them in Settings.")}</p>
    </Sheet>
  );
}
