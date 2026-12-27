// Before there is a household on this device: start one, join one, sign in, or install the app first.
import { useState, useEffect } from "react";
import { isIos, installed } from "../device.ts";
import { offersBeta } from "../beta.ts";
import * as S from "../store.ts";
import { AndroidTest } from "./AndroidTest.tsx";
import { Features } from "./Features.tsx";
import { LeftBehind } from "./Plight.tsx";
import { Wordmark } from "./Wordmark.tsx";
import { t, demoLink } from "../words.ts";
import { rich } from "./rich.tsx";

export function Welcome({
  status,
  online,
  failed,
}: {
  status: string;
  online: boolean;
  /** An attempt to connect has failed. */ failed: boolean;
}) {
  const linkCode = S.joinFromLink();
  const [skipInstall, setSkipInstall] = useState(false);
  const [name, setName] = useState(S.nameBefore);
  const [code, setCode] = useState(linkCode);
  useEffect(() => {
    if (linkCode) setCode(c => c || linkCode);
  }, [linkCode]); // an invite noted as ended may turn out to work again (store.ts, takeInvite)
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  // On iPhone an installed app keeps its own storage, so the join has to happen inside it (DESIGN.md, Joining).
  const run = async (f: () => Promise<string>) => {
    setBusy(true);
    setError(await f());
    if (!S.joinFromLink() && code === linkCode) setCode("");
    setBusy(false);
  }; // (an invite that has ended leaves the box)
  const ready = name.trim().length > 0 && online && !busy;
  const [recovering, setRecovering] = useState(false),
    [rec, setRec] = useState("");
  const [from, setFrom] = useState<{ from: string; home: string; use: "invite" | "device" } | null>(null),
    [lost] = useState(S.codeLost);
  const visitor = !linkCode && !lost; // nobody invited them: they may only want to look
  useEffect(() => {
    let on = true;
    setFrom(null);
    if (online && S.wholeCode(code))
      void S.inviteFrom(code).then(x => {
        if (on) {
          setFrom(x);
          if (x) setError("");
        }
      });
    return () => {
      on = false;
    };
  }, [code, online]);
  const own = from?.use === "device"; // from another device of the same person's
  // Someone nobody invited starts a household, and the code comes after that: people took it for something they needed.
  // It stays where it is while a code is typed, so that the box doesn't move.
  const start = (
    <button
      className={visitor ? "primary" : "plain"}
      disabled={!ready || !!code}
      onClick={() => run(() => S.createHousehold(name))}
      aria-label={t("Start a new household")}
    >
      {t("New household")}
    </button>
  );
  if (isIos && !installed() && !skipInstall)
    return <InstallFirst code={linkCode} onSkip={() => setSkipInstall(true)} />; // after every hook above
  if (recovering)
    return (
      <main className="welcome">
        <Wordmark />
        <p className="muted">{t("Enter your recovery code to sign in on this device.")}</p>
        <label>
          {t("Recovery code")}
          <input
            value={rec}
            onChange={e => setRec(e.target.value.toUpperCase())}
            autoCapitalize="characters"
            autoComplete="off"
            autoFocus
            maxLength={34}
            placeholder={t("ABCD-EFGH-JKLM-NPQR-STUV-WXYZ")}
          />
        </label>
        <button
          className="primary"
          disabled={!online || busy || !S.wholeRecovery(rec)}
          onClick={() => run(() => S.recover(rec))}
        >
          {t("Sign in")}
        </button>
        <button className="plain" onClick={() => setRecovering(false)}>
          {t("Back")}
        </button>
        {(error || status) && (
          <p className="error" role="alert">
            {error || status}
          </p>
        )}
        {!online && (
          <p className="muted" role="status">
            {failed ? t("No connection.") : t("Connecting…")}
          </p>
        )}
      </main>
    );
  return (
    <main className="welcome">
      <Wordmark />
      <LeftBehind online={online} />
      <p className="muted">
        {own ? (
          <>
            {rich(
              "Sign in as {from}, in {home}. Only do this on a device you trust. Your household stays on it until you sign out.",
              { from: <b>{from!.from}</b>, home: <b>{from!.home}</b> },
            )}
          </>
        ) : from ? (
          <>{rich("{from} invited you to join {home}.", { from: from.from, home: <b>{from.home}</b> })}</>
        ) : lost && !code ? (
          t("This link is incomplete. Ask for a new one, or enter the code.")
        ) : (
          t("Grocery List and Meal Planner")
        )}
      </p>
      {!own && (
        <label>
          {t("Your first name")}
          <input
            value={name}
            onChange={e => setName(e.target.value)}
            autoComplete="given-name"
            autoFocus
            maxLength={40}
          />
        </label>
      )}
      {visitor && !own && start}
      <label>
        {visitor ? t("Have a code?") : t("Code")}
        <input
          value={code}
          onChange={e => setCode(S.codeFrom(e.target.value))}
          autoCapitalize="characters"
          autoComplete="off"
          placeholder={t("From an invite or your other device")}
        />
      </label>
      {/* A copied link or code pastes straight in: the clipboard is shared with Safari, storage is not. */}
      {!code && "clipboard" in navigator && "readText" in navigator.clipboard && (
        <button
          className="plain small"
          onClick={async () => {
            try {
              setCode(S.codeFrom(await navigator.clipboard.readText()));
            } catch {
              /* refused */
            }
          }}
          aria-label={t("Paste the code or link")}
        >
          {t("Paste")}
        </button>
      )}
      {own ? (
        <button className="primary" disabled={!online || busy} onClick={() => run(() => S.signInWith(code))}>
          {t("Sign in")}
        </button>
      ) : (
        (code || !visitor) && (
          <button
            className="primary"
            disabled={!ready || !S.wholeCode(code)}
            onClick={() => run(() => S.joinHousehold(code, name))}
          >
            {t("Join")}
          </button>
        )
      )}
      {!visitor && !code && start}
      {!own && (
        <button className="plain small" onClick={() => setRecovering(true)} aria-label={t("I have a recovery code")}>
          {t("Recovery code")}
        </button>
      )}
      {!code && (
        <p className="muted small-note">
          {t("Already have an account? On your other device, open More, then Household, and tap Add a device.")}
        </p>
      )}
      {visitor && (
        <a className="primary outline" href={demoLink()}>
          {t("Try the demo")}
        </a>
      )}
      {visitor && offersBeta && <AndroidTest />}
      {visitor && <Features />}
      <p className="muted small-note about-links">
        <a href="/privacy">{t("Privacy policy")}</a>
      </p>
      {(error || status) && (
        <p className="error" role="alert">
          {error || status}
        </p>
      )}
      {!online && (
        <p className="muted" role="status">
          {failed ? t("No connection.") : t("Connecting…")}
        </p>
      )}
    </main>
  );
}

function InstallFirst({ code, onSkip }: { code: string; onSkip: () => void }) {
  const [copied, setCopied] = useState(false);
  return (
    <main className="welcome">
      <h1>{t("First, add 7day Pantry to your Home Screen")}</h1>
      <p className="muted">{t("Add 7day Pantry to your Home Screen before creating or joining a household.")}</p>
      <ol className="steps">
        {code && <li>{rich("Tap {copy} below. The app may ask for the code.", { copy: <b>{t("Copy")}</b> })}</li>}
        <li>{rich("Tap the {share} button at the bottom of Safari.", { share: <b>{t("Share")}</b> })}</li>
        <li>
          {rich("Scroll down and tap {home}, then {add}.", {
            home: <b>{t("Add to Home Screen")}</b>,
            add: <b>{t("Add")}</b>,
          })}
        </li>
        <li>
          {rich("Open {app} from your home screen.", { app: <b>7day Pantry</b> })}
          {code && <> {rich("If the code isn't filled in, tap {paste}.", { paste: <b>{t("Paste")}</b> })}</>}
        </li>
      </ol>
      {code && (
        <p className="join-code" dir="ltr">
          {S.showCode(code)}
        </p>
      )}
      {code && (
        <button
          className="primary"
          onClick={() => {
            void navigator.clipboard?.writeText(code).then(
              () => setCopied(true),
              () => {},
            );
          }}
        >
          {copied ? t("Copied") : t("Copy")}
        </button>
      )}
      <button className="plain" onClick={onSkip}>
        {t("Continue in Safari")}
      </button>
      {!code && (
        <a className="primary outline" href={demoLink()}>
          {t("Try the demo")}
        </a>
      )}
      {!code && <Features />}
      <p className="muted small-note">
        <a href="/privacy">{t("Privacy policy")}</a>
      </p>
    </main>
  );
}
