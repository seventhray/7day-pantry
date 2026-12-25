// The household: its people, devices, invites and codes.
import QRCode from "qrcode";
import { useState, useEffect, useRef } from "react";
import { inWords } from "../../../shared/unopened.ts";
import { shortDay } from "../format.ts";
import * as S from "../store.ts";
import { RecoveryCode, AddDevice } from "./Codes.tsx";
import { RenameField } from "./fields.tsx";
import { type Ask, Sheet, ConfirmSheet } from "./Sheet.tsx";

export function HouseholdSheet({ onClose, start }: { onClose: () => void; start?: "recovery" }) {
  const d = S.useList();
  const link = S.joinLink(d.household?.code ?? "");
  const [ask, setAsk] = useState<Ask>(null);
  const [qr, setQr] = useState("");
  const [error, setError] = useState("");
  const [open, setOpen] = useState(""); // the person whose choices show
  // a new recovery code is on the screen
  const [making, setMaking] = useState(start === "recovery" && !d.account?.recoveryAt);
  const [moved, setMoved] = useState(-1); // encrypting: how far it is, 0 to 1
  useEffect(() => {
    QRCode.toDataURL(link, { margin: 1, width: 240 })
      .then(setQr)
      .catch(() => setQr(""));
  }, [link]);
  const act = async (p: Promise<string>) => setError(await p);
  const people = [...(d.people ?? [])].sort((a, b) => a.joinedAt - b.joinedAt),
    mine = d.account?.accountId;
  const owners = people.filter(p => p.owner).length,
    joining = !d.home?.joinOff && !d.home?.deleteAt && (d.home?.codeUntil ?? 0) > Date.now();
  const clock = (at: number) =>
    `${new Date(at).toLocaleDateString(undefined, { weekday: "long" })} at ${new Date(at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}`;
  const today = Math.floor(Date.now() / 86_400_000),
    quiet = people.filter(p => p.owner).every(p => p.day && today - p.day > 30),
    unready = d.unready.filter(p => !p.ready);
  const encrypt = async () => {
    setMoved(0);
    const e = await S.encryptHousehold(setMoved);
    setMoved(-1);
    setError(e);
  };
  const others = (d.account?.phones ?? []).filter(p => p.identityHex !== d.thisPhone);
  const recoveryRef = useRef<HTMLHeadingElement>(null);
  /** Why this person can't leave, or "". */
  const cantLeave =
    people.length < 2
      ? "You are the only member. Delete the household instead."
      : d.iOwn && owners === 1
        ? "You are the only household admin. Either promote another member to admin to leave, or delete the household for all members."
        : "";
  useEffect(() => {
    if (start === "recovery") recoveryRef.current?.scrollIntoView();
  }, []);
  return (
    <Sheet title="Household" onClose={onClose}>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <label>
        Your name
        <RenameField own value={d.me?.name ?? ""} onSave={v => void act(S.renameMe(v))} />
      </label>
      <h3>People</h3>
      <ul className="plainlist people">
        {people.map(p => (
          <li key={p.accountId}>
            <div className="spread">
              <span>
                {p.name || "New person"}
                {p.owner && <span className="item-tag">Admin</span>}
              </span>
              {p.accountId === mine ? (
                <span className="muted">you</span>
              ) : (
                d.iOwn && (
                  <button
                    className="plain small"
                    aria-label={`Manage ${p.name || "New person"}`}
                    aria-expanded={open === p.accountId}
                    onClick={() => setOpen(open === p.accountId ? "" : p.accountId)}
                  >
                    Manage
                  </button>
                )
              )}
            </div>
            {open === p.accountId && (
              <div className="inline wrap">
                <button className="plain small" onClick={() => void act(S.setOwner(p.accountId, !p.owner))}>
                  {p.owner ? "Demote to Member" : "Promote to Admin"}
                </button>
                <button
                  className="plain small danger-text"
                  onClick={() =>
                    setAsk({
                      text: `Remove ${p.name || "this person"} from the household? ${p.phones > 1 ? `Their ${p.phones} devices stop` : "Their device stops"} syncing, and the app there is asked to delete its copy. The invite code will stop working.${d.calendar ? " If they have the calendar link, replace it under Meals, Calendar." : ""}`,
                      yes: "Remove",
                      onYes: () => {
                        setOpen("");
                        void act(S.removePerson(p.accountId));
                      },
                    })
                  }
                >
                  Remove
                </button>
              </div>
            )}
          </li>
        ))}
      </ul>
      {!d.iOwn && quiet && (
        <div className="inline wrap">
          <p className="muted small-note">No admin has been here for 30 days.</p>
          <button
            className="plain small"
            onClick={() =>
              setAsk({
                text: "Become an admin of the household? Everyone will be notified. The current admins stay admins.",
                yes: "Become admin",
                onYes: () => void act(S.claimAdmin()),
              })
            }
          >
            Become admin
          </button>
        </div>
      )}
      {people.length > 1 && (
        <p className="muted small-note">Admins can invite and remove people, and delete the household.</p>
      )}
      <h3>Invite new member</h3>
      {joining ? (
        <>
          <p className="muted">Scan with a camera to join. On iPhone, add the app to the home screen first.</p>
          {qr && <img className="qr" src={qr} alt="Join QR code" />}
          <p className="code">
            Code <b>{S.showCode(d.household?.code ?? "")}</b>
          </p>
          <p className="muted small-note">Expires {clock(d.home!.codeUntil)}.</p>
          {"share" in navigator && (
            <button
              className="plain"
              onClick={() =>
                navigator
                  .share({ title: "7day Pantry", text: "Join our household on 7day Pantry", url: link })
                  .catch(() => {})
              }
              aria-label="Send the link"
            >
              Send
            </button>
          )}
        </>
      ) : (
        <p className="muted">
          {d.home?.deleteAt
            ? "Nobody can join while the household is being deleted."
            : d.iOwn
              ? "An invite code works for 24 hours."
              : "Nobody can join right now. An admin can create an invite code."}
        </p>
      )}
      {d.iOwn && !d.home?.deleteAt && (
        <div className="inline wrap">
          {!joining ? (
            <button className="primary small" onClick={() => void act(S.changeCode())}>
              Create invite code
            </button>
          ) : (
            <button
              className="plain small"
              onClick={() =>
                setAsk({
                  text: "Create a new invite code? Previous links and codes will stop working. Devices already in the household aren't affected.",
                  yes: "New code",
                  onYes: () => void act(S.changeCode()),
                })
              }
              aria-label="New code to invite with"
            >
              New code
            </button>
          )}
          {joining && (
            <button
              className="plain small"
              onClick={() => void act(S.setJoining(false))}
              aria-label="Turn off this code"
            >
              Turn off
            </button>
          )}
        </div>
      )}
      <h3 ref={recoveryRef}>Recovery code</h3>
      {making ? (
        <RecoveryCode onDone={() => setMaking(false)} onLater={() => setMaking(false)} />
      ) : (
        <>
          {d.account?.recoveryAt ? (
            <>
              <div className="recovery-row">
                <b>{d.me?.name}</b>
                {/* Only its fingerprint is kept, so there is nothing to show but that there is one. */}
                <span>
                  <span className="mono" aria-label="Hidden code">
                    {Array(d.sealed ? 6 : 5)
                      .fill("••••")
                      .join("-")}
                  </span>
                  <span className="muted">Created {shortDay(d.account.recoveryAt)}</span>
                </span>
                <button
                  className="plain small danger-text"
                  aria-label="Delete the recovery code"
                  onClick={() =>
                    setAsk({
                      text: "Delete your recovery code? The code you saved will stop working.",
                      yes: "Delete",
                      onYes: () => void act(S.deleteRecovery()),
                    })
                  }
                >
                  Delete
                </button>
              </div>
              <p className="muted small-note">
                Recovery codes can only be read when created. If you have lost your recovery code, delete it and create
                another.
              </p>
            </>
          ) : (
            <>
              <p className="muted">
                {d.sealed
                  ? "Used to sign in if this device is lost. Household can't be recovered if all devices and recovery codes are lost."
                  : "Use it to sign in on a new device if you lose this one. Without it, someone else in the household has to invite you again."}
              </p>
              <button className="primary small" onClick={() => setMaking(true)}>
                Create recovery code
              </button>
            </>
          )}
        </>
      )}
      {(d.sealed || others.length > 0) && <h3>Other devices</h3>}
      {d.sealed && <AddDevice onError={setError} />}
      {others.length > 0 && (
        <>
          <ul className="plainlist">
            {others.map(p => (
              <li key={p.identityHex} className="spread">
                <span>
                  {p.label || "Device"}{" "}
                  <span className="muted">
                    {d.others && !d.others.includes(p.identityHex)
                      ? "Not signed in yet"
                      : `Added ${shortDay(p.addedAt)}`}
                  </span>
                </span>
                <button
                  className="plain small danger-text"
                  onClick={() =>
                    setAsk({
                      text: `Remove this ${p.label || "device"}? It will stop syncing and be asked to delete its data. Data on a stolen device may still be readable. The invite code will stop working.${d.sealed && d.account?.recoveryAt ? " If you don't recognize it, delete your recovery code too." : ""}`,
                      yes: "Remove",
                      onYes: () => void act(S.removePhone(p.identityHex)),
                    })
                  }
                >
                  Remove
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      <h3>Encryption</h3>
      {d.sealed ? (
        <>
          <p className="muted">
            Household data is encrypted. Some data generated during use is visible to the application, see the{" "}
            <a href="/privacy#features">Privacy Policy</a> for details.
          </p>
        </>
      ) : moved >= 0 ? (
        <>
          <p role="status">Encrypting… {Math.round(moved * 100)}%</p>
          <progress value={moved} max={1} aria-label="Encrypting" />
          <p className="muted small-note">Keep the app open.</p>
        </>
      ) : (
        <>
          <p className="muted">
            Not encrypted yet: the server can read this household.{d.iOwn ? "" : " An admin can change that."}
          </p>
          {d.iOwn && unready.length > 0 && (
            <p className="muted small-note">
              Not ready:{" "}
              {unready
                .map(
                  p => `${people.find(x => x.accountId === p.accountId)?.name ?? "someone"}'s ${p.label || "device"}`,
                )
                .join(", ")}
              . Open the app on it first, or it will have to join again.
            </p>
          )}
          {d.iOwn && (
            <button
              className="primary small"
              onClick={() =>
                setAsk({
                  text: `Encrypt the household? ${d.unready.filter(p => p.ready).length === 1 ? "This device gets" : `These ${d.unready.filter(p => p.ready).length} devices get`} the key: ${d.unready
                    .filter(p => p.ready)
                    .map(
                      p =>
                        `${people.find(x => x.accountId === p.accountId)?.name ?? "someone"}'s ${p.label || "device"}`,
                    )
                    .join(
                      ", ",
                    )}. After this, the household can't be recovered if all devices and recovery codes are lost. Existing recovery codes will stop working.${d.calendar ? " The calendar link stays on, so the server can still read the meal plan." : ""}`,
                  yes: "Encrypt",
                  onYes: () => void encrypt(),
                })
              }
            >
              Encrypt household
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
                text: `Sign out on this device? The household will be deleted from it.${d.waiting ? ` ${d.waiting} ${d.waiting === 1 ? "change" : "changes"} not synced yet will be lost.` : ""}${d.scans.length ? ` ${d.scans.length} ${d.scans.length === 1 ? "receipt" : "receipts"} not finished yet will be lost.` : ""} Your other devices stay signed in. The invite code will stop working.${people.length < 2 && !d.account?.recoveryAt ? " You don't have a recovery code. If your other device can't open the household, it can't be recovered." : ""}`,
                yes: "Sign out",
                onYes: () => void act(S.signOutHere()),
              })
            }
          >
            Sign out
          </button>
        )}
        <button
          className="danger"
          disabled={!!cantLeave}
          aria-describedby={cantLeave ? "cant-leave" : undefined}
          onClick={() =>
            setAsk({
              text: "Leave the household? Your account and recovery code will be deleted, and your devices will be asked to delete their data. Other members keep the household's data.",
              yes: "Leave",
              onYes: () => void act(S.leaveHousehold()),
            })
          }
        >
          Leave household
        </button>
        {cantLeave && (
          <p id="cant-leave" className="muted small-note">
            {cantLeave}
          </p>
        )}
        {d.home?.deleteAt && d.iOwn ? (
          <button className="plain" onClick={() => void act(S.keepHousehold())}>
            Keep household
          </button>
        ) : (
          <button
            className="danger"
            disabled={!d.iOwn || !!d.home?.deleteAt}
            aria-describedby={d.iOwn ? undefined : "cant-delete"}
            onClick={() =>
              setAsk({
                text: "Delete the household for all members? All data will be deleted in 7 days. Any admin can cancel before then. Encrypted backups are kept for up to 8 months.",
                yes: "Delete in 7 days",
                onYes: () => void act(S.deleteHousehold()),
              })
            }
          >
            Delete household
          </button>
        )}
        {!d.iOwn && (
          <p id="cant-delete" className="muted small-note">
            Only an admin can delete the household.
          </p>
        )}
        {!!d.home?.goesAfter && !d.home.deleteAt && (
          <p className="muted small-note">
            If no one in this household opens the app for {inWords(d.home.goesAfter)}, the household will be deleted.
          </p>
        )}
      </div>
      {ask && <ConfirmSheet {...ask} onClose={() => setAsk(null)} />}
    </Sheet>
  );
}
