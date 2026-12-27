// The household's lists: a new one, their names and order.
import { useState } from "react";
import { domainOf } from "../../../shared/stores.ts";
import { walkingOrder } from "../overlay.ts";
import * as S from "../store.ts";
import { RenameField, Reorder, Typed } from "./fields.tsx";
import { type Ask, Sheet, ConfirmSheet } from "./Sheet.tsx";
import { AddStoreForm, StoreSheet } from "./Stores.tsx";
import { t } from "../words.ts";
import { sectionName } from "../section-names.ts";

/** The lists: their names, the store each is for, and a new one. At the top of Settings. */
export function ListsSettings({ onClose }: { onClose: () => void }) {
  const d = S.useList(),
    [name, setName] = useState(""),
    stores = [...d.stores].sort((a, b) => a.position - b.position);
  return (
    <>
      <h3>{t("Lists")}</h3>
      <ul className="plainlist">
        {d.lists.map(l => (
          <li key={l.uid} className="listrow">
            <RenameField
              value={l.name}
              label={t("Name of the list {list}", { list: l.name })}
              onSave={v => S.renameList(l.uid, v)}
            />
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
        {sec => <span className="grow">{sectionName(sec.name)}</span>}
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
