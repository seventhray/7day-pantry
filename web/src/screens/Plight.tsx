// When this device can't go on by itself: signed out, removed, a household deleted or left behind, an invite for
// someone who has one.
import { useState, useEffect } from "react";
import { isUnopened } from "../../../shared/out.ts";
import * as S from "../store.ts";
import { ConfirmSheet, type Ask } from "./Sheet.tsx";
import { Wordmark } from "./Wordmark.tsx";

/**
 * An invite opened on a device that is in a household already (nothing happened, and a person who had started one by
 * mistake could not get to the other for seven days). It asks, and says what becomes of the household here.
 */
export function InvitedElsewhere() {
  const d = S.useList(),
    code = S.joinFromLink(),
    [from, setFrom] = useState<Awaited<ReturnType<typeof S.inviteFrom>>>(null),
    error = d.overError;
  useEffect(() => {
    let on = true;
    setFrom(null);
    if (code && d.sealed && d.synced && d.state === "online")
      void S.inviteFrom(code).then(x => {
        if (!on) return;
        if (x) setFrom(x);
        else if (!error) S.dropInvite();
      });
    return () => {
      on = false;
    };
  }, [code, d.sealed, d.synced, d.state]);
  if (error && !from) return <ConfirmSheet text={error} yes="OK" onYes={S.dropInvite} onClose={S.dropInvite} />;
  if (!from || !d.sealed) return null;
  const people = d.people ?? [],
    alone = people.length < 2,
    stuck = !alone && d.iOwn && people.filter(p => p.owner).length === 1,
    over = () => {
      S.dropInvite();
      setFrom(null);
    };
  if (from.use === "device" || from.here)
    return (
      <ConfirmSheet
        text={
          from.here
            ? "You're already in this household."
            : "This device is already signed in. Sign out first to use this code."
        }
        yes="OK"
        onYes={over}
        onClose={over}
      />
    );
  if (stuck)
    return (
      <ConfirmSheet
        text={`${from.from} invited you to join their household, ${from.home}. You're the only admin of the one you're in now. Make someone else an admin first, then open the invite again.`}
        yes="OK"
        onYes={over}
        onClose={over}
      />
    );
  // What else ends with this household, or on this device, where it applies.
  const lost = [
    alone
      ? "You're its only member, so it will be permanently deleted."
      : "It will be deleted from this device. Other members keep it.",
    d.others?.length ? "Your other devices will be signed out." : "",
    d.account?.recoveryAt ? "Your recovery code will stop working." : "",
    d.scans.length
      ? `${d.scans.length} ${d.scans.length === 1 ? "receipt" : "receipts"} not finished yet will be lost.`
      : "",
    alone && d.recipes?.length ? "To keep your recipes, cancel and export them first." : "",
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <ConfirmSheet
      text={
        error ||
        `${from.from} invited you to join their household, ${from.home}. You can only be in one, so you'll leave the one you're in now. ${lost}`
      }
      yes="Leave and join"
      onYes={() => void S.leaveForInvite(alone, error === S.NO_COPY)}
      onClose={() => {
        if (!S.isGoing()) over();
      }}
    />
  );
}

// ---- joining

/** The household can't be shown on this phone: why, and every way on. Nothing is deleted without a yes. */
export function Plight({
  what,
  status,
  why,
  held,
  online,
  alone,
}: {
  what: S.Plight;
  status: string;
  why: string;
  /** Changes that wait on this phone. */ held: number;
  online: boolean;
  /** The household's only phone. */ alone: boolean;
}) {
  const d = S.useList(),
    [ask, setAsk] = useState<Ask>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [rec, setRec] = useState<string | null>(null),
    invited = !!S.joinFromLink(),
    byDevice = S.cameByDevice();
  const run = async (f: () => Promise<unknown>) => {
    setBusy(true);
    const e = await f();
    setBusy(false);
    setError(typeof e === "string" ? e : "");
  };
  return (
    <main className="welcome">
      <Wordmark />
      {what === "removed" && (
        <>
          <p role="alert">
            {status || "You were taken out of the household."} When you continue, its data will be deleted from this
            device.
          </p>
          <button className="primary" disabled={busy} onClick={() => void run(S.forgetHousehold)}>
            Continue
          </button>
          {invited && <p className="muted small-note">Your new invite will be filled in for you.</p>}
        </>
      )}
      {what === "gone" && (
        <>
          <p role="alert">
            {isUnopened(status)
              ? `${status} Your lists, recipes and meals are still on this device.`
              : "Your household is no longer on the server. Everything in it is still on this device."}
          </p>
          <p className="muted">
            One person restores it, then invites the others again. Check first that nobody else has restored it.
          </p>
          {invited && (
            <button
              className="primary"
              disabled={busy || !online}
              onClick={() =>
                setAsk({
                  text: "Join with the invite you opened? The old household will be deleted from this device. Make sure the one you join has its data.",
                  yes: "Join",
                  onYes: () => void run(S.forgetHousehold),
                })
              }
            >
              Join with the invite
            </button>
          )}
          <button
            className={invited ? "plain" : "primary"}
            disabled={busy || !online}
            onClick={() => void run(S.putHouseholdBack)}
          >
            {busy ? "Restoring…" : "Restore household"}
          </button>
          <button
            className="plain"
            disabled={busy}
            onClick={() =>
              setAsk({
                text: "Start over? The household will be deleted from this device. It may have the only copy.",
                yes: "Delete",
                onYes: () => void run(S.forgetHousehold),
              })
            }
          >
            Start over
          </button>
        </>
      )}
      {what === "no key" &&
        (rec !== null ? (
          <>
            <label>
              Recovery code
              <input
                value={rec}
                onChange={e => setRec(e.target.value.toUpperCase())}
                autoCapitalize="characters"
                autoComplete="off"
                autoFocus
                maxLength={34}
                placeholder="ABCD-EFGH-JKLM-NPQR-STUV-WXYZ"
              />
            </label>
            <button
              className="primary"
              disabled={!online || busy || !S.wholeRecovery(rec)}
              onClick={() => void run(() => S.recover(rec))}
            >
              Sign in
            </button>
            <button className="plain" onClick={() => setRec(null)}>
              Back
            </button>
          </>
        ) : (
          <>
            <p role="alert">{why || "This device doesn't have the household's key, so it can't open the household."}</p>
            <LeftBehind online={online} />
            {held > 0 && (
              <p className="muted">
                {held} {held === 1 ? "change" : "changes"} on this device {held === 1 ? "hasn't" : "haven't"} synced
                yet. {held === 1 ? "It" : "They"} will sync when you're back in the household.
              </p>
            )}
            <p className="muted">
              {d.cameByInvite ? (
                "To try again, remove this device, then open a new invite."
              ) : (
                <>
                  Enter your recovery code to restore them. If you don't have one, remove this device and sign in again
                  {alone ? " with an invite" : " with a code from another of your devices, or an invite"}.
                </>
              )}
            </p>
            {invited && !alone ? (
              <button className="primary" disabled={!online || busy} onClick={() => void run(S.leaveHousehold)}>
                Join with the invite
              </button>
            ) : (
              byDevice &&
              !alone && (
                <button className="primary" disabled={!online || busy} onClick={() => void run(S.leaveHousehold)}>
                  Enter a new code
                </button>
              )
            )}
            {!d.cameByInvite && (
              <button className={(invited || byDevice) && !alone ? "plain" : "primary"} onClick={() => setRec("")}>
                Recovery code
              </button>
            )}
            <button
              className="plain"
              disabled={!online || busy}
              onClick={() =>
                setAsk({
                  text: alone
                    ? "Remove this device? It's the only one in the household, so the household will be permanently deleted. If you have a recovery code, use it instead."
                    : "Remove this device from the household? Your other devices stay signed in. You can sign in again with a code from one of them, or an invite.",
                  yes: "Remove",
                  onYes: () => void run(S.leaveHousehold),
                })
              }
            >
              Remove this device
            </button>
          </>
        ))}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {!online && (
        <p className="muted" role="status">
          Connecting…
        </p>
      )}
      {ask && <ConfirmSheet {...ask} onClose={() => setAsk(null)} />}
    </main>
  );
}

/**
 * The household this person left for another one that has not let them in: it can be had back, also from the household
 * they are in by now.
 */
export function LeftBehind({
  online,
  inside,
}: {
  online: boolean;
  /** Shown on the list of another household, which is left for it. */ inside?: boolean;
}) {
  const d = S.useList(),
    [error, setError] = useState(""),
    [ask, setAsk] = useState<Ask>(null),
    back = () => void S.restorePrevious().then(setError);
  if (!S.leftBehind()) return null;
  return (
    <div className="hint behind" role="note">
      <span>
        Your previous household is still on this device.
        {error && (
          <b className="error" role="alert">
            {" "}
            {error}
          </b>
        )}
      </span>
      <button
        className="plain small"
        disabled={!online || d.restoring}
        onClick={() =>
          inside
            ? setAsk({
                text: `Restore your previous household? You'll leave the one you're in now.${(d.people?.length ?? 0) < 2 ? " You're its only member, so it will be permanently deleted." : ""}`,
                yes: "Restore",
                onYes: back,
              })
            : back()
        }
      >
        {d.restoring ? "Restoring…" : "Restore"}
      </button>
      <button
        className="plain small"
        disabled={d.restoring}
        onClick={() =>
          setAsk({
            text: "Delete your previous household from this device? This device has the only copy.",
            yes: "Delete",
            onYes: () => void S.discardPrevious(),
          })
        }
      >
        Delete
      </button>
      {ask && <ConfirmSheet {...ask} onClose={() => setAsk(null)} />}
    </div>
  );
}
