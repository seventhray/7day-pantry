// The top of Plan and Shop: the list's name, which opens the lists, and the stores. The name scrolls away with the
// page; the stores stay, with the dot that says whether all is saved.
import { useEffect, useMemo, useState } from "react";
import { leftAt, type Item, type Lookup } from "../overlay.ts";
import * as S from "../store.ts";
import { many, t } from "../words.ts";
import type { SheetName } from "./BottomBar.tsx";
import { Typed } from "./fields.tsx";
import { DownIcon, PlusIcon, SyncMark, ViewIcon } from "./icons.tsx";
import { Tab, Tabs } from "./Tabs.tsx";

type Named = { uid: string; name: string };

export function ListTitle({ page, name, onSheet }: { page: string; name: string; onSheet: (s: SheetName) => void }) {
  return (
    <div className="page-top list-top">
      <h1 className="page-title">
        <button className="list-name" aria-haspopup="dialog" onClick={() => onSheet("picklist")}>
          <span>
            <span className="visually-hidden">{page}: </span>
            <Typed>{name}</Typed>
          </span>
          <DownIcon size={18} />
        </button>
      </h1>
      <button
        className="icon small-icon"
        aria-label={t("View options")}
        title={t("View options")}
        onClick={() => onSheet("view")}
      >
        <ViewIcon size={20} />
      </button>
    </div>
  );
}

export function StoreTabs({
  listUid,
  stores,
  at,
  items,
  ix,
  onSheet,
}: {
  listUid: string;
  stores: Named[];
  /** The one picked, '' for all. */ at: string;
  /** All of the list's. */ items: Item[];
  ix: Lookup;
  onSheet: (s: SheetName) => void;
}) {
  const left = useMemo(
      () =>
        leftAt(
          items,
          ix,
          stores.map(s => s.uid),
        ),
      [items, ix, stores],
    ),
    said = (n: number) => (n ? many(n, "{n} item", "{n} items") : undefined),
    all = items.filter(x => !x.checked).length;
  return (
    <Tabs label={t("Store")} on={at}>
      {stores.length > 0 && (
        <Tab on={!at} name={t("All stores")} count={all} countSaid={said(all)} onPick={() => S.pickStore(listUid, "")}>
          {t("stores/All")}
        </Tab>
      )}
      {stores.map(st => (
        <Tab
          key={st.uid}
          on={st.uid === at}
          name={st.name}
          count={left.get(st.uid)}
          countSaid={said(left.get(st.uid) ?? 0)}
          onPick={() => S.pickStore(listUid, st.uid)}
        >
          <Typed>{st.name}</Typed>
        </Tab>
      ))}
      <button
        className="tab more"
        aria-label={t("Add a store")}
        title={t("Add a store")}
        onClick={() => onSheet("store")}
      >
        <PlusIcon size={16} />
        {!stores.length && <span>{t("Store")}</span>}
      </button>
    </Tabs>
  );
}

/** Whether everything is saved: a dot, and the words once it is tapped. */
export function SyncDot({ cls, text }: { cls: "ok" | "busy" | "off"; text: string }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    // Until the next tap, not for a set time: some people need longer to read it.
    const away = (e: MouseEvent) => {
      if (!(e.target as Element | null)?.closest?.(".conn")) setOpen(false);
    };
    document.addEventListener("click", away);
    return () => document.removeEventListener("click", away);
  }, [open]);
  return (
    <>
      <button
        className={`conn ${cls}`}
        aria-label={text}
        title={text}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <SyncMark is={cls} />
      </button>
      {open && (
        <p className="conn-pop" role="status">
          {text}
        </p>
      )}
    </>
  );
}
