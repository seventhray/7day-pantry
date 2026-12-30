// The recovery code, and the code that adds a device.
import QRCode from "qrcode";
import { clock } from "../locale.ts";
import { useState, useEffect } from "react";
import { type Made, codeByPasskey, makePasskey, usePasskeys } from "../passkeys.ts";
import { keepPassword, keepsPasswords } from "../passwords.ts";
import * as S from "../store.ts";
import { t, together } from "../words.ts";
import { rich } from "./rich.tsx";
import { Careful, CodeField } from "./fields.tsx";

type Way = {
  onDone: () => void;
  /** Where nothing else closes it. */ onLater?: () => void;
};
/** A way back in for this person: a passkey where the device can keep one, or else a code to write down. */
export function Recovery({ onDone, onLater }: Way) {
  const can = usePasskeys().make,
    d = S.useList(),
    [byCode, setByCode] = useState(false),
    [made, setMade] = useState<Made | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  if (!can || byCode || !d.sealed)
    return (
      <>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <RecoveryCode onDone={onDone} onLater={onLater} />
      </>
    );
  const go = async () => {
    const whose = S.passkeyFor();
    if (!whose) return;
    setBusy(true);
    setError("");
    let m = made;
    if (!m) {
      const r = await makePasskey(d.me?.name ?? "", whose.home, whose.account);
      if (r === "cannot") {
        setError(t("Passkeys on this device can't be used for recovery. Use a recovery code."));
        setByCode(true);
        return;
      }
      setMade((m = r));
    }
    // It counts once it has been used as it would be to sign in.
    const code = m ? await codeByPasskey(m) : "",
      e = code ? await S.saveRecovery(code, true) : "";
    setBusy(false);
    if (e) setError(e);
    else if (code) onDone();
  };
  return (
    <div className="recovery by-passkey">
      <p>
        <Careful>
          {together(
            t("Use a passkey to sign in if you lose access to this device."),
            (d.people?.length ?? 0) < 2
              ? t("Without it or another signed-in device, households can't be recovered.")
              : t("Without it, someone else in the household has to invite you again."),
          )}
        </Careful>
      </p>
      <p className="muted small-note">
        {t("It's saved in your password manager. If you delete it there, it can't be restored.")}
      </p>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <div className="inline wrap">
        <button className="primary" disabled={busy || d.state !== "online"} onClick={() => void go()}>
          {made ? t("Confirm passkey") : t("Create passkey")}
        </button>
        <button className="plain" disabled={busy} onClick={() => setByCode(true)}>
          {t("Use a code")}
        </button>
        {onLater && (
          <button className="plain" onClick={onLater}>
            {t("Later")}
          </button>
        )}
      </div>
    </div>
  );
}
/** What the above is headed with. */
export const useRecoveryTitle = () => (usePasskeys().make ? t("Recovery") : t("Recovery code"));

/**
 * A new recovery code: shown, copied, and known to be saved once its last four characters are typed. Only then does it
 * work, so nobody counts on one they never wrote down (without a phone or a code the lists are gone for good).
 */
function RecoveryCode({ onDone, onLater }: Way) {
  const [code] = useState(S.newRecovery),
    [last, setLast] = useState(""),
    [copied, setCopied] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const me = S.useList().me?.name ?? "";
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
        <Careful>
          {together(
            t("Use this code to sign in if you lose access to this device."),
            S.useList().sealed && (S.useList().people?.length ?? 0) < 2
              ? t("Without it or another signed-in device, households can't be recovered.")
              : t("Without it, someone else in the household has to invite you again."),
          )}
        </Careful>
      </p>
      <p className="join-code" dir="ltr">
        {shown}
      </p>
      <div className="inline wrap">
        <button
          className="primary outline small"
          onClick={() => {
            void navigator.clipboard?.writeText(shown).then(
              () => setCopied(true),
              () => {},
            );
          }}
        >
          {copied ? t("Copied") : t("Copy")}
        </button>
        {keepsPasswords() && (
          <button className="primary small" onClick={() => void keepPassword(me, shown).catch(() => {})}>
            {t("Save to password manager")}
          </button>
        )}
        {share && (
          <button
            className="plain small"
            onClick={() => {
              void navigator.share({ text: t("7day Pantry recovery code: {code}", { code: shown }) }).catch(() => {});
            }}
          >
            {t("Share")}
          </button>
        )}
      </div>
      <p className="muted small-note">{t("Save it somewhere it can't be lost or stolen.")}</p>
      <label>
        {t("Enter the last four characters to confirm")}
        <CodeField value={last} onChange={setLast} maxLength={5} placeholder={t("Confirm recovery code saved")} />
      </label>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <div className="inline wrap">
        <button className="primary" disabled={!right || busy} onClick={() => void save()}>
          {t("Done")}
        </button>
        {onLater && (
          <button className="plain" onClick={onLater}>
            {t("Later")}
          </button>
        )}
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
            ? t("Your other device is now signed in.")
            : made
              ? t("This code has expired.")
              : t("Sign in on another device or in a browser.")}
        </p>
        <button className="primary small" disabled={busy} onClick={() => void run(S.deviceCode)}>
          {t("Add a device")}
        </button>
      </>
    );
  return (
    <>
      <p className="muted">
        {rich("On the other device, go to {host} and enter this code, or scan the QR code.", {
          host: <b>{location.host}</b>,
        })}
      </p>
      {qr && <img className="qr" src={qr} alt={t("QR code for your other device")} />}
      <p className="code" dir="ltr">
        {t("Code")} <b>{S.showCode(made.code)}</b>
      </p>
      <p className="muted small-note">
        {t("Expires at {time}. Can be used once. Anyone with this code can sign in as you.", {
          time: clock(made.until),
        })}
      </p>
      <button
        className="plain small"
        disabled={busy}
        onClick={() => void run(S.endDeviceCode)}
        aria-label={t("Turn off this device code")}
      >
        {t("Turn off")}
      </button>
    </>
  );
}
