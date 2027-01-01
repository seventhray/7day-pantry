// The household: its people, devices, invites and codes.
import QRCode from "qrcode";
import { weekday, clock, dayAndDate } from "../locale.ts";
import { useState, useEffect } from "react";

import * as S from "../store.ts";
import { Recovery, useRecoveryTitle, AddDevice } from "./Codes.tsx";
import { RenameField, Typed, Careful } from "./fields.tsx";
import { type Ask, Sheet, ConfirmSheet } from "./Sheet.tsx";
import { usePasskeys } from "../passkeys.ts";
import { commas, t, many, together } from "../words.ts";
import { rich } from "./rich.tsx";
import { inWords } from "../format.ts";

export function HouseholdSheet({ onClose }: { onClose: () => void }) {
  const d = S.useList();
  const link = S.joinLink(d.household?.code ?? "");
  const [ask, setAsk] = useState<Ask>(null);
  const [qr, setQr] = useState("");
  const [error, setError] = useState("");
  const [open, setOpen] = useState(""); // the person whose choices show
  // a new recovery code is on the screen
  const [making, setMaking] = useState(false);
  const [moved, setMoved] = useState(-1); // encrypting: how far it is, 0 to 1
  useEffect(() => {
    QRCode.toDataURL(link, { margin: 1, width: 240 })
      .then(setQr)
      .catch(() => setQr(""));
  }, [link]);
  const can = usePasskeys(),
    recovery = useRecoveryTitle(),
    byPasskey = S.byPasskey();
  const act = async (p: Promise<string>) => setError(await p);
  const people = [...(d.people ?? [])].sort((a, b) => a.joinedAt - b.joinedAt),
    mine = d.account?.accountId;
  const owners = people.filter(p => p.owner).length,
    joining = !d.home?.joinOff && !d.home?.deleteAt && (d.home?.codeUntil ?? 0) > Date.now();
  const when = (at: number) => t("{day} at {time}", { day: weekday(at), time: clock(at) });
  const today = Math.floor(Date.now() / 86_400_000),
    quiet = people.filter(p => p.owner).every(p => p.day && today - p.day > 30),
    unready = d.unready.filter(p => !p.ready),
    ready = d.unready.filter(p => p.ready),
    whose = (list: typeof unready) =>
      commas(
        ...list.map(p =>
          t("{person}'s {device}", {
            person: people.find(x => x.accountId === p.accountId)?.name ?? t("someone"),
            device: p.label ? t(p.label) : t("device"),
          }),
        ),
      );
  const encrypt = async () => {
    setMoved(0);
    const e = await S.encryptHousehold(setMoved);
    setMoved(-1);
    setError(e);
  };
  const others = (d.account?.phones ?? []).filter(p => p.identityHex !== d.thisPhone);
  /** Why this person can't leave, or "". */
  const cantLeave =
    people.length < 2
      ? t("You're the only member. To leave, delete the household.")
      : d.iOwn && owners === 1
        ? t(
            "You are the only household admin. Either promote another member to admin to leave, or delete the household for all members.",
          )
        : "";
  return (
    <Sheet title={t("Household")} onClose={onClose}>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <label>
        {t("Your name")}
        <RenameField own value={d.me?.name ?? ""} onSave={v => void act(S.renameMe(v))} />
      </label>
      <h3>{t("Members")}</h3>
      <ul className="plainlist people">
        {people.map(p => (
          <li key={p.accountId}>
            <div className="spread">
              <span>
                {p.name || t("New person")}
                {p.owner && <span className="item-tag">{t("Admin")}</span>}
              </span>
              {p.accountId === mine ? (
                <span className="muted">{t("you")}</span>
              ) : (
                d.iOwn && (
                  <button
                    className="plain small"
                    aria-label={t("Manage {name}", { name: p.name || t("New person") })}
                    aria-expanded={open === p.accountId}
                    onClick={() => setOpen(open === p.accountId ? "" : p.accountId)}
                  >
                    {t("Manage")}
                  </button>
                )
              )}
            </div>
            {open === p.accountId && (
              <div className="inline wrap">
                <button className="plain small" onClick={() => void act(S.setOwner(p.accountId, !p.owner))}>
                  {p.owner ? t("Demote to Member") : t("Promote to Admin")}
                </button>
                <button
                  className="plain small danger-text"
                  onClick={() =>
                    setAsk({
                      text: together(
                        p.name
                          ? t("Remove {name} from the household?", { name: p.name })
                          : t("Remove this person from the household?"),
                        many(
                          Math.max(1, p.phones),
                          "Their device stops syncing, and the app there is asked to delete its copy.",
                          "Their {n} devices stop syncing, and the app there is asked to delete its copy.",
                        ),
                        t("The invite code will stop working."),
                        t("Lists only they can see will be deleted."),
                        d.calendar && t("If they have the calendar link, replace it under Meals, Calendar."),
                      ),
                      yes: t("Remove"),
                      onYes: () => {
                        setOpen("");
                        void act(S.removePerson(p.accountId));
                      },
                    })
                  }
                >
                  {t("Remove")}
                </button>
              </div>
            )}
          </li>
        ))}
      </ul>
      {!d.iOwn && quiet && (
        <div className="inline wrap">
          <p className="muted small-note">{t("No admin has opened the app for 30 days.")}</p>
          <button
            className="plain small"
            onClick={() =>
              setAsk({
                text: t("Become an admin of the household? Everyone will be notified. The current admins stay admins."),
                yes: t("Become admin"),
                onYes: () => void act(S.claimAdmin()),
              })
            }
          >
            {t("Become admin")}
          </button>
        </div>
      )}
      {people.length > 1 && (
        <p className="muted small-note">{t("Admins can invite and remove people, and delete the household.")}</p>
      )}
      <h4>{t("Invite household member")}</h4>
      {joining ? (
        <>
          <p className="muted">{t("Scan with a camera to join. On iPhone, add the app to the home screen first.")}</p>
          {qr && <img className="qr" src={qr} alt={t("Join QR code")} />}
          <p className="code" dir="ltr">
            {t("Code")} <b>{S.showCode(d.household?.code ?? "")}</b>
          </p>
          <p className="muted small-note">{t("Expires {when}.", { when: when(d.home!.codeUntil) })}</p>
          {"share" in navigator && (
            <button
              className="plain"
              onClick={() =>
                navigator
                  .share({ title: "7day Pantry", text: t("Join our household on 7day Pantry"), url: link })
                  .catch(() => {})
              }
              aria-label={t("Send the link")}
            >
              {t("Send")}
            </button>
          )}
        </>
      ) : (
        <p className="muted">
          {d.home?.deleteAt
            ? t("Nobody can join while the household is being deleted.")
            : d.iOwn
              ? t("Invite codes expire after 24 hours.")
              : t("There's no invite code right now. An admin can create one.")}
        </p>
      )}
      {d.iOwn && !d.home?.deleteAt && (
        <div className="inline wrap">
          {!joining ? (
            <button className="primary small" onClick={() => void act(S.changeCode())}>
              {t("Create invite code")}
            </button>
          ) : (
            <button
              className="plain small"
              onClick={() =>
                setAsk({
                  text: t(
                    "Create a new invite code? Previous links and codes will stop working. Devices already in the household aren't affected.",
                  ),
                  yes: t("Replace code"),
                  onYes: () => void act(S.changeCode()),
                })
              }
              aria-label={t("Replace the invite code")}
            >
              {t("Replace code")}
            </button>
          )}
          {joining && (
            <button
              className="plain small"
              onClick={() => void act(S.setJoining(false))}
              aria-label={t("Turn off this code")}
            >
              {t("Turn off")}
            </button>
          )}
        </div>
      )}
      <h3>{recovery}</h3>
      {making ? (
        <Recovery onDone={() => setMaking(false)} onLater={() => setMaking(false)} />
      ) : (
        <>
          {d.account?.recoveryAt ? (
            <>
              <div className="recovery-row">
                <b>
                  <Typed>{d.me?.name}</Typed>
                </b>
                {/* Only its fingerprint is kept, so there is nothing to show but that there is one. */}
                <span>
                  {byPasskey ? (
                    t("Passkey")
                  ) : (
                    <span className="mono" aria-label={t("Hidden code")}>
                      {Array(d.sealed ? 6 : 5)
                        .fill("••••")
                        .join("-")}
                    </span>
                  )}
                  <span className="muted">{t("Created {date}", { date: dayAndDate(d.account.recoveryAt) })}</span>
                </span>
                <button
                  className="plain small danger-text"
                  aria-label={byPasskey ? t("Delete the passkey") : t("Delete the recovery code")}
                  onClick={() =>
                    setAsk({
                      text: byPasskey
                        ? t("Delete your passkey? You can't use it to sign in any more.")
                        : t("Delete your recovery code? The code or passkey you saved will stop working."),
                      yes: t("Delete"),
                      onYes: () => void act(S.deleteRecovery()),
                    })
                  }
                >
                  {t("Delete")}
                </button>
              </div>
              {!byPasskey && (
                <p className="muted small-note">
                  {t("Recovery codes are shown only once. If you lose yours, delete it and create another.")}
                </p>
              )}
            </>
          ) : (
            <>
              <p className="muted">
                {d.sealed
                  ? can.make
                    ? together(
                        t("Use a passkey to sign in if you lose access to this device."),
                        people.length < 2
                          ? t("Without it or another signed-in device, households can't be recovered.")
                          : t("Without it, someone else in the household has to invite you again."),
                      )
                    : t(
                        "Use this code to sign in if you lose access to this device. Without it or another signed-in device, households can't be recovered.",
                      )
                  : t(
                      "Use it to sign in on a new device if you lose this one. Without it, someone else in the household has to invite you again.",
                    )}
              </p>
              <button className="primary small" onClick={() => setMaking(true)}>
                {can.make ? t("Create") : t("Create recovery code")}
              </button>
            </>
          )}
        </>
      )}
      {(d.sealed || others.length > 0) && <h3>{t("Devices")}</h3>}
      {d.sealed && <AddDevice onError={setError} />}
      {others.length > 0 && (
        <>
          <ul className="plainlist">
            {others.map(p => (
              <li key={p.identityHex} className="spread">
                <span>
                  {p.label ? t(p.label) : t("Device")}{" "}
                  <span className="muted">
                    {d.others && !d.others.includes(p.identityHex)
                      ? t("Not signed in yet")
                      : t("Added {date}", { date: dayAndDate(p.addedAt) })}
                  </span>
                </span>
                <button
                  className="plain small danger-text"
                  onClick={() =>
                    setAsk({
                      text: together(
                        t("Remove this {device}?", { device: p.label ? t(p.label) : t("device") }),
                        t(
                          "It will stop syncing and be asked to delete its data. Data on a stolen device may still be readable.",
                        ),
                        t("The invite code will stop working."),
                        d.sealed &&
                          !!d.account?.recoveryAt &&
                          t("If you don't recognize it, delete your recovery code too."),
                      ),
                      yes: t("Remove"),
                      onYes: () => void act(S.removePhone(p.identityHex)),
                    })
                  }
                >
                  {t("Remove")}
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      <h3>{t("Encryption")}</h3>
      {d.sealed ? (
        <>
          <p className="muted">
            {rich(
              "Household data is encrypted. Some features send data the server can read. See the {link} for details.",
              { link: <a href="/privacy#features">{t("Privacy Policy")}</a> },
            )}
          </p>
        </>
      ) : moved >= 0 ? (
        <>
          <p role="status">{t("Encrypting… {n}%", { n: Math.round(moved * 100) })}</p>
          <progress value={moved} max={1} aria-label={t("Encrypting")} />
          <p className="muted small-note">{t("Keep the app open.")}</p>
        </>
      ) : (
        <>
          <p className="muted">
            <Careful>
              {together(
                t("Not encrypted yet: the server can read this household."),
                !d.iOwn && t("An admin can change that."),
              )}
            </Careful>
          </p>
          {d.iOwn && unready.length > 0 && (
            <p className="muted small-note">
              {t("Not ready: {devices}. Open the app on it first, or it will have to join again.", {
                devices: whose(unready),
              })}
            </p>
          )}
          {d.iOwn && (
            <button
              className="primary small"
              onClick={() =>
                setAsk({
                  text: together(
                    t("Encrypt the household?"),
                    many(
                      ready.length,
                      "This device gets the key: {devices}.",
                      "These {n} devices get the key: {devices}.",
                      { devices: whose(ready) },
                    ),
                    t(
                      "After this, the household can't be recovered if all devices and recovery codes are lost. Existing recovery codes will stop working.",
                    ),
                    d.calendar && t("The calendar link stays on, so the server can still read the meal plan."),
                  ),
                  yes: t("Encrypt"),
                  onYes: () => void encrypt(),
                })
              }
            >
              {t("Encrypt household")}
            </button>
          )}
        </>
      )}
      <div className="ways-out">
        {d.sealed && !!d.others?.length && (
          <button
            className="danger"
            onClick={() =>
              setAsk({
                text: together(
                  t("Sign out on this device? The household will be deleted from it."),
                  d.waiting > 0 &&
                    many(
                      d.waiting,
                      "{n} change not synced yet will be lost.",
                      "{n} changes not synced yet will be lost.",
                    ),
                  d.scans.length > 0 &&
                    many(
                      d.scans.length,
                      "{n} receipt not finished yet will be lost.",
                      "{n} receipts not finished yet will be lost.",
                    ),
                  t("Your other devices stay signed in. The invite code will stop working."),
                  people.length < 2 &&
                    !d.account?.recoveryAt &&
                    t(
                      "You don't have a recovery code. If your other device can't open the household, it can't be recovered.",
                    ),
                ),
                yes: t("Sign out"),
                onYes: () => void act(S.signOutHere()),
              })
            }
          >
            {t("Sign out")}
          </button>
        )}
        <button
          className="danger"
          disabled={!!cantLeave}
          aria-describedby={cantLeave ? "cant-leave" : undefined}
          onClick={() =>
            setAsk({
              text: together(
                t(
                  "Leave the household? Your account and recovery code will be deleted, and your devices will be asked to delete their data. Other members keep the household's data.",
                ),
                d.lists.some(l => l.accounts?.length === 1) && t("Lists only you can see will be deleted."),
              ),
              yes: t("Leave"),
              onYes: () => void act(S.leaveHousehold()),
            })
          }
        >
          {t("Leave household")}
        </button>
        {cantLeave && (
          <p id="cant-leave" className="muted small-note">
            {cantLeave}
          </p>
        )}
        {d.home?.deleteAt && d.iOwn ? (
          <button className="plain" onClick={() => void act(S.keepHousehold())}>
            {t("Keep household")}
          </button>
        ) : (
          <button
            className="danger"
            disabled={!d.iOwn || !!d.home?.deleteAt}
            aria-describedby={d.iOwn ? undefined : "cant-delete"}
            onClick={() =>
              setAsk({
                text: t(
                  "Delete the household for all members? All data will be deleted in 7 days. Any admin can cancel before then. Encrypted backups are kept for up to 8 months.",
                ),
                yes: t("Delete in 7 days"),
                onYes: () => void act(S.deleteHousehold()),
              })
            }
          >
            {t("Delete household")}
          </button>
        )}
        {!d.iOwn && (
          <p id="cant-delete" className="muted small-note">
            {t("Only an admin can delete the household.")}
          </p>
        )}
        {!!d.home?.goesAfter && !d.home.deleteAt && (
          <p className="muted small-note">
            {t("If no one in this household opens the app for {time}, the household will be deleted.", {
              time: inWords(d.home.goesAfter),
            })}
          </p>
        )}
      </div>
      {ask && <ConfirmSheet {...ask} onClose={() => setAsk(null)} />}
    </Sheet>
  );
}
