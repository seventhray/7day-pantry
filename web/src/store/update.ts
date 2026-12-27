// What an update from the server means for this device: which household it is in, and what the screens show.
import { Keeper } from "../../../shared/keeper.ts";
import { hasPhoneKeys, rowsOf, type Rows } from "../sealed.ts";
import { DELETED, TAKEN_OUT, isUnopened } from "../../../shared/out.ts";
import { DEMO } from "../demo-apart.ts";
import { DB, LEAVING_KEY, app, bump, idOf, load, onServerChange, save } from "./base.ts";
import { containAnswered, finished, saveCopy, saveSoon, unsaved, writeNotes } from "./storage.ts";
import { fetchTexts } from "./recipe-texts.ts";
import {
  behindFor,
  behindHome,
  dropBehind,
  events,
  homeStore,
  sealedOn,
  sealedRow,
  severalCores,
  troubleNow,
  wire,
} from "./household.ts";
import { fromServer } from "./rows.ts";
import { direct } from "./calls.ts";
import { handInPlan } from "./calendar.ts";
import { dropStrays, outcome, send } from "./outbox.ts";
import { clearHousehold } from "./clear.ts";
import { goOn, putHouseholdBack } from "./leave.ts";
import { settleAccount } from "./people.ts";
import { registerKeys } from "./encrypt.ts";
import { t } from "../words.ts";

let adopting = false;
let puttingBack = false;

/**
 * The household moved over on another phone: this one's key is in a box for it. Without one, it can only join again.
 */
async function adopt() {
  if (adopting || !app.conn) return;
  adopting = true;
  try {
    // Only the household this phone had in words until now, and only with the keys it registered for that: the server's
    // word alone moves no phone into a household, least of all one whose household is encrypted already. First what is
    // here already: the answer to a call can be lost after the server took it, and the keys are on the phone before it
    // is made.
    const held = await Keeper.load(homeStore, events).catch(() => null),
      pub = sealedRow(app.conn)?.pub;
    if (held?.me.next?.hello && held.me.next.home === pub) {
      app.keeper?.end();
      app.keeper = held;
      goOn(held);
      return;
    } // another tab began it and was closed
    if (held && held.me.home === pub) {
      app.keeper?.end();
      app.keeper = held;
      app.plight = "";
      app.trouble = "";
      app.keeper.attach(wire());
      return;
    } // (another tab may have put it there, too)
    if (!app.conn) return;
    if (app.keeper?.me.sure) {
      app.trouble = t("Not syncing: the server has another household in the place of yours.");
      bump();
      return;
    }
    const keys = hasPhoneKeys(`list:${DB}`),
      here =
        !!app.cache.household && app.cache.household.id === String([...(app.conn.db as any).myHousehold.iter()][0]?.id),
      k = keys && here ? await Keeper.adopt(wire(), homeStore, events, keys) : null;
    if (k) {
      app.keeper = k;
      app.keeper.attach(wire());
      app.trouble = "";
      app.plight = "";
    } else {
      app.plight = "no key";
      bump();
    }
  } catch (e) {
    events.broke(e);
  } finally {
    adopting = false;
  }
}

let seeded = false;
export let status = ""; // the server's soft message to this phone (a wrong join code)

function applyServer() {
  if (!app.conn || !app.subscribed) return;
  const there = sealedRow(app.conn),
    house = [...(app.conn.db as any).myHousehold.iter()][0];
  if (!app.keeperRead && (there || !house)) return; // a household in words has no use for it, and does not wait
  if (there && !sealedOn(app.conn)) {
    if (app.settling) return;
    if (app.blocked) {
      app.trouble = app.blocked;
      bump();
      return;
    }
    app.plight = "";
    if (app.keeper?.me.next?.hello && app.keeper.me.next.home === there.pub) {
      goOn(app.keeper);
      return;
    }
    if (app.keeper?.me.next && app.keeper.me.next.home === there.pub) {
      app.plight = "gone";
      if (!puttingBack) {
        puttingBack = true;
        void putHouseholdBack().finally(() => {
          puttingBack = false;
        });
      }
      bump();
      return;
    } // it was on its way back when something came between
    void adopt();
    return;
  }
  if (!there && app.keeper) {
    // Started, joined or moved, and the server has not heard of it: it did not happen. Once it has, nothing goes to it
    // in words again.
    if (!app.keeper.me.sure) {
      if (!app.settling) {
        app.keeper.end();
        app.keeper = null;
        void homeStore.clear();
      }
    } else if (house) {
      app.trouble = t("Not syncing: the server says this household is not encrypted.");
      bump();
      return;
    } else if (!app.settling && app.keeper.home.phones().length) {
      // What is here stays until the person says otherwise: a server put back from an old copy, or one that lies, must
      // not empty a phone. The server's word that the phone is out counts for the household it names: an older copy of
      // the server may speak of one before. It did go over, and was taken out there before it knew: this household was
      // left.
      if (
        app.keeper.me.next?.hello &&
        [...(app.conn.db as any).myTakenOut.iter()][0]?.pub === app.keeper.me.next.home
      ) {
        app.serverRead = true;
        status = [...(app.conn.db as any).myStatus.iter()][0]?.status ?? "";
        void clearHousehold(false, false, false, true);
        return;
      }
      const out = [...(app.conn.db as any).myTakenOut.iter()][0]?.pub === app.keeper.me.home;
      status = [...(app.conn.db as any).myStatus.iter()][0]?.status ?? "";
      if (![TAKEN_OUT, DELETED].includes(status) && !isUnopened(status)) status = "";
      if (load(LEAVING_KEY, "") === app.keeper.me.home) {
        void clearHousehold();
        return;
      } // left, and only the answer was lost
      app.plight = out ? "removed" : "gone";
      app.serverRead = true;
      bump();
      return;
    }
  }
  app.plight = "";
  if (there && !app.leaving && load(LEAVING_KEY, "")) save(LEAVING_KEY, ""); // still in: it did not leave
  // the connection was there before what this phone holds had been read
  if (there && !app.keeper!.attached) app.keeper!.attach(wire());
  app.trouble = troubleNow();
  // On the server's list and not on the household's own: it was joining when the key changed. It has to start again.
  if (there && app.keeper!.standing === "out" && !app.settling) {
    app.plight = "no key";
    bump();
    return;
  }
  if (there && !app.keeper!.home.phones().length) {
    bump();
    return;
  } // its state is on the way
  if (!there && house) registerKeys();
  if (there && app.keeper!.standing === "current" && !app.settling && behindHome() && app.keeper!.me.home === behindFor)
    void dropBehind(); // let in: what was left behind for it is not needed any more
  if (there && app.keeper!.me.next?.open && !app.settling) {
    void app.keeper!.stayed();
    app.notice = t("You're still in your household. To join the other one, open the invite again.");
  } // a new connection, and the server has it here
  const had = !!app.cache.household;
  app.cache = fromServer(app.conn);
  app.serverRead = true;
  if (had && !app.cache.household) console.info("[list] household vanished");
  app.applied = new Set(
    [...(there ? rowsOf(app.keeper!, app.conn) : (app.conn.db as unknown as Rows)).myAppliedChanges!.iter()].map(
      (c: any) => c.changeId,
    ),
  );
  // A change the server applied, whose answer was lost, leaves the outbox here.
  const done = app.outbox.map(idOf).filter(id => app.applied.has(id));
  for (const id of done) {
    outcome.set(id, "ok");
    finished.add(id);
    unsaved.delete(id);
  }
  if (done.length) {
    app.outbox = app.outbox.filter(op => !app.applied.has(idOf(op)));
    writeNotes();
  }
  // The server sends a change's rows before its answer, so these rows contain every change answered so far.
  containAnswered(done);
  dropStrays();
  // A household made before stores and sections existed gets its defaults, once.
  if (!there && app.cache.household && app.cache.sections.length === 0 && !seeded) {
    seeded = true;
    void direct("seedDefaults", {});
  }
  settleAccount();
  const s = [...(app.conn.db as any).myStatus.iter()][0];
  status = s?.status ?? "";
  if (there && !DEMO) {
    void handInPlan(app.keeper!);
    severalCores();
  }
  // The first copy with a household in it is saved at once: closed before that, the app would open with no signal as if
  // there were none.
  if (!had && app.cache.household) saveCopy();
  else saveSoon();
  bump();
  void send();
  void fetchTexts();
}

onServerChange(applyServer);
