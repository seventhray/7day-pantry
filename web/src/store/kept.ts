// Every name under which the app keeps something in the device's storage, and until when. A name that isn't here fails
// tests/structure.test.ts, so nothing of a household can be forgotten when it is cleared (clear.ts).
//
// home: goes with the household. sent: that too, and stays while this device waits to be let back in, as unsent changes do.
// yes: a permission of the person who was here: a "yes" goes with the household, so the next person decides again, and a
// "no" stays. device: this device's own, and nothing of a household's. own: cleared by the file that has it.
type Until = "home" | "sent" | "yes" | "device" | "own";
export const KEPT: Record<string, Until> = {
  // The household's
  "list.cache:": "home",
  "list.people:": "home",
  "list.keys:": "home",
  "list.current:": "home",
  "list.store:": "home",
  "list.recipeList": "home",
  "list.leaving": "home",
  "list.before": "home",
  "list.recipedraft": "home",
  "list.apart": "home",
  "list.timers": "home",
  "list.cooking": "home",
  "list.cooks": "home",
  "list.trip": "home",
  "list.shopAt": "home",
  "list.confirmedAt": "home",
  "list.passkey": "home",
  "list.reports.sent": "home",
  "list.reports.waiting": "sent",
  "list.names.waiting": "sent",
  "list.prices.waiting": "sent",
  // What the person allowed
  "list.share": "yes",
  "list.names": "yes",
  "list.prices": "yes",
  "list.reports": "yes",
  // The device's
  "list.token:": "device",
  "list.mayName": "device",
  "list.names.secret": "device",
  "list.names.fetched": "device",
  "list.prices.secret": "device",
  "list.prices.fetched": "device",
  "list.addButton": "device",
  "list.alive": "device",
  "list.bars": "device",
  "list.theme": "device",
  "list.groupBy": "device",
  "list.hint.": "device",
  "list.hint.tour": "home", // whoever joins the next one sees it too
  "list.language": "device",
  "list.wording": "device",
  "list.wording.secret": "device",
  "list.wording.waiting": "device",
  "list.priceMode": "device",
  "list.reader": "device",
  "list.receiptScript": "device",
  "list.recipeSort": "device",
  "list.storeSort": "device",
  "list.syncStats": "device",
  "list.tab": "device",
  "list.tabs": "device",
  "list.tabsNews": "device",
  // Theirs to clear
  "list.outbox:": "own", // storage.ts: changes that wait to be sent
  "list.home:": "own", // sealed.ts: the household's keys
  "list.left:": "own", // disk.ts, sealed.ts: what is still to be cleared
  "list.behindfor": "own", // household.ts: the copy kept while going over to another household
  "list.invite": "own", // join.ts: the invite being followed
  "list.dead": "own", // join.ts: invites that were used up
};

/** Everything of the household in this storage goes, and the permissions of who was here. waiting: this device may be let back in. */
export function clearKept(waiting: boolean) {
  try {
    for (const k of Object.keys(localStorage)) {
      const name = Object.keys(KEPT)
          .filter(n => (/[:.]$/.test(n) ? k.startsWith(n) : k === n))
          .at(-1),
        until = name && KEPT[name];
      if (
        until === "home" ||
        (!waiting && (until === "sent" || (until === "yes" && localStorage.getItem(k) === '"yes"')))
      )
        localStorage.removeItem(k);
    }
  } catch {
    /* no storage */
  }
}
