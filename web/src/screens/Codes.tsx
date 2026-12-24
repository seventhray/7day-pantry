// The recovery code, and the code that adds a device.
import QRCode from "qrcode";
import { useState, useEffect } from "react";
import * as S from "../store.ts";

/**
 * A new recovery code: shown, copied, and known to be saved once its last four characters are typed. Only then does it
 * work, so nobody counts on one they never wrote down (without a phone or a code the lists are gone for good).
 */
export function RecoveryCode({ onDone, onLater }: { onDone: () => void; onLater: () => void }) {
  const [code] = useState(S.newRecovery),
    [last, setLast] = useState(""),
    [copied, setCopied] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const shown = S.showCode(code),
    right = S.cleanCode(last) === code.slice(-4),
    share = "share" in navigator;
  const save = async () => {
    setBusy(true);
    const e = await S.saveRecovery(code);
    setBusy(false);
    if (e) setError(e);
    else onDone();
  };
  return (
    <div className="recovery">
      <p>
        Use this code to sign in if you lose access to this device.{" "}
        {S.useList().sealed && (S.useList().people?.length ?? 0) < 2
          ? "Without it or another signed-in device, households can't be recovered."
          : "Without it, someone else in the household has to invite you again."}
      </p>
      <p className="join-code">{shown}</p>
      <div className="inline wrap">
        <button
          className="primary small"
          onClick={() => {
            void navigator.clipboard?.writeText(shown).then(
              () => setCopied(true),
              () => {},
            );
          }}
        >
          {copied ? "Copied" : "Copy"}
        </button>
        {share && (
          <button
            className="plain small"
            onClick={() => {
              void navigator.share({ text: `7day Pantry recovery code: ${shown}` }).catch(() => {});
            }}
          >
            Share
          </button>
        )}
      </div>
      <p className="muted small-note">Save it somewhere it can't be lost or stolen.</p>
      <label>
        Confirm the last four characters
        <input
          value={last}
          onChange={e => setLast(e.target.value.toUpperCase())}
          autoCapitalize="characters"
          autoComplete="off"
          maxLength={5}
          placeholder="Once you've saved it"
        />
      </label>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <div className="inline wrap">
        <button className="primary" disabled={!right || busy} onClick={() => void save()}>
          Done
        </button>
        <button className="plain" onClick={onLater}>
          Later
        </button>
      </div>
    </div>
  );
}

/**
 * A code for another device of this person's (a browser, without using up the recovery code): ten minutes, for one
 * device.
 */
export function AddDevice({ onError }: { onError: (e: string) => void }) {
  S.useList();
  const [busy, setBusy] = useState(false),
    [qr, setQr] = useState(""),
    [, tick] = useState(0),
    made = S.deviceCodeNow();
  const link = made?.state === "open" ? S.joinLink(made.code) : "",
    until = made?.until ?? 0;
  useEffect(() => {
    setQr("");
    if (link)
      QRCode.toDataURL(link, { margin: 1, width: 240 })
        .then(setQr)
        .catch(() => {});
  }, [link]);
  useEffect(() => {
    if (until < Date.now()) return;
    const t = setTimeout(() => tick(n => n + 1), until - Date.now() + 500);
    return () => clearTimeout(t);
  }, [until]);
  const run = async (f: () => Promise<string>) => {
    setBusy(true);
    onError(await f());
    setBusy(false);
  };
  // Said once: the next time the sheet opens it starts afresh.
  useEffect(() => () => S.passDeviceCode(), []);
  if (made?.state !== "open")
    return (
      <>
        <p className="muted" role={made ? "status" : undefined}>
          {made?.state === "used"
            ? "Your other device is now signed in."
            : made
              ? "This code has expired."
              : "Sign in on another device or in a browser."}
        </p>
        <button className="primary small" disabled={busy} onClick={() => void run(S.deviceCode)}>
          Add a device
        </button>
      </>
    );
  return (
    <>
      <p className="muted">
        On the other device, go to <b>{location.host}</b> and enter this code, or scan the QR code.
      </p>
      {qr && <img className="qr" src={qr} alt="QR code for your other device" />}
      <p className="code">
        Code <b>{S.showCode(made.code)}</b>
      </p>
      <p className="muted small-note">
        Expires at {new Date(made.until).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}. Can be
        used once. Anyone with this code can sign in as you.
      </p>
      <button
        className="plain small"
        disabled={busy}
        onClick={() => void run(S.endDeviceCode)}
        aria-label="Turn off this device code"
      >
        Turn off
      </button>
    </>
  );
}
