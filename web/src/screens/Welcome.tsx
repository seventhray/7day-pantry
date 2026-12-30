// Before there is a household on this device: start one, join one, sign in, or install the app first.
import { useState, useEffect, useRef } from "react";
import { isIos, installed } from "../device.ts";
import { offersBeta } from "../beta.ts";
import { codeByPasskey, usePasskeys } from "../passkeys.ts";
import { keepsPasswords, keptPassword } from "../passwords.ts";
import * as S from "../store.ts";
import { AndroidTest } from "./AndroidTest.tsx";
import { Features } from "./Features.tsx";
import { CodeField } from "./fields.tsx";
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
  // Nobody invited them, and they may only want to look: the page is about the app, and codes have a page of their own.
  const [entering, setEntering] = useState(false),
    invited = !!linkCode || lost,
    visitor = !invited && !entering;
  const [asked, setAsked] = useState(""), // the code that the server has answered for
    nameBox = useRef<HTMLInputElement>(null);
  useEffect(() => {
    let on = true;
    setFrom(null);
    setAsked("");
    if (online && S.wholeCode(code))
      void S.inviteFrom(code).then(x => {
        if (on) {
          setFrom(x);
          setAsked(code);
          if (x) setError("");
        }
      });
    return () => {
      on = false;
    };
  }, [code, online]);
  const own = from?.use === "device"; // from another device of the same person's
  // It can be tapped without a name too, and then says what is missing: a faded button reads as one that isn't for you.
  const start = (
    <button
      className={`${visitor ? "primary" : "plain"}${failed ? "" : " soon"}`}
      disabled={!online || busy || (invited && !!code)}
      onClick={() => {
        if (name.trim()) return void run(() => S.createHousehold(name));
        setError(t("Enter your first name."));
        nameBox.current?.focus();
      }}
      aria-label={t("Start a new household")}
    >
      {t("New household")}
    </button>
  );
  const byPasskey = usePasskeys().use && (
    <button
      className="plain"
      disabled={!online || busy}
      onClick={() =>
        run(async () => {
          const code = await codeByPasskey();
          const e = code ? await S.recover(code, true) : "";
          return e === t("This recovery code is invalid.") ? t("This passkey no longer works.") : e;
        })
      }
    >
      {t("Use a passkey")}
    </button>
  );
  const nameField = (
    <label>
      {t("Your first name")}
      <input
        ref={nameBox}
        value={name}
        onChange={e => {
          setName(e.target.value);
          setError("");
        }}
        autoComplete="given-name"
        autoFocus={invited}
        maxLength={40}
      />
    </label>
  );
  const problem = (error || status) && (
      <p className="error" role="alert">
        {error || status}
      </p>
    ),
    connection = !online && (
      <p className="muted" role="status">
        {failed ? t("No connection.") : t("Connecting…")}
      </p>
    ),
    privacy = (
      <p className="muted small-note about-links">
        <a href="/privacy">{t("Privacy policy")}</a>
      </p>
    );
  if (isIos && !installed() && !skipInstall)
    return <InstallFirst code={linkCode} onSkip={() => setSkipInstall(true)} />; // after every hook above
  if (recovering)
    return (
      <main className="welcome">
        <Wordmark />
        <p className="lead">{t("Recovery code")}</p>
        <p className="muted">{t("Enter your recovery code to sign in on this device.")}</p>
        <label>
          {t("Recovery code")}
          <CodeField
            value={rec}
            onChange={setRec}
            autoFocus
            maxLength={34}
            placeholder={t("ABCD-EFGH-JKLM-NPQR-STUV-WXYZ")}
          />
        </label>
        {!rec && keepsPasswords() && (
          <button className="plain small" onClick={() => void keptPassword().then(c => c && setRec(c))}>
            {t("Use password manager")}
          </button>
        )}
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
        {problem}
        {connection}
      </main>
    );
  if (visitor)
    return (
      <main className="welcome">
        <Top />
        <LeftBehind online={online} />
        <Lead />
        {nameField}
        {start}
        {problem || connection || <p className="muted small-note">{t("No email or password needed.")}</p>}
        <div className="ways">
          <button
            className="plain"
            onClick={() => {
              setError("");
              setEntering(true);
            }}
          >
            {t("Have a code?")}
          </button>
          {byPasskey}
        </div>
        {offersBeta && <AndroidTest />}
        <Features />
        {privacy}
      </main>
    );
  return (
    <main className="welcome">
      <Wordmark />
      <LeftBehind online={online} />
      {entering && !own && !from && <p className="lead">{t("Have a code?")}</p>}
      <p className={from && !own ? "lead" : "muted"}>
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
        ) : entering ? (
          t("Already have an account? On your other device, open More, then Household, and tap Add a device.")
        ) : (
          t("Grocery List and Meal Planner")
        )}
      </p>
      {invited && !own && nameField}
      <label>
        {t("Code")}
        <CodeField
          value={code}
          onChange={v => setCode(S.codeFrom(v))}
          autoFocus={entering}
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
      {/* Only an invite needs a name, which the server tells by the whole code. */}
      {entering && !own && asked === code && S.wholeCode(code) && nameField}
      {own ? (
        <button className="primary" disabled={!online || busy} onClick={() => run(() => S.signInWith(code))}>
          {t("Sign in")}
        </button>
      ) : (
        (code || invited) && (
          <button
            className="primary"
            disabled={!ready || !S.wholeCode(code)}
            onClick={() => run(() => S.joinHousehold(code, name))}
          >
            {t("Join")}
          </button>
        )
      )}
      {problem}
      {connection}
      {invited && !code && start}
      {!own && (
        <button className="plain small" onClick={() => setRecovering(true)} aria-label={t("I have a recovery code")}>
          {t("Recovery code")}
        </button>
      )}
      {entering ? (
        <button
          className="plain"
          onClick={() => {
            setError("");
            setCode("");
            setEntering(false);
          }}
        >
          {t("Back")}
        </button>
      ) : (
        !code && (
          <p className="muted small-note">
            {t("Already have an account? On your other device, open More, then Household, and tap Add a device.")}
          </p>
        )
      )}
      {invited && privacy}
    </main>
  );
}

/** What the app is for, in one sentence: the store's short description. */
const Lead = () => <p className="lead">{t("Plan meals, make a grocery list, compare prices and stay on budget.")}</p>;

/** The logo, and the demo in the corner across from it. */
const Top = () => (
  <div className="top">
    <Wordmark />
    <a className="primary outline small" href={demoLink()}>
      {t("Try the demo")}
    </a>
  </div>
);

function InstallFirst({ code, onSkip }: { code: string; onSkip: () => void }) {
  const [copied, setCopied] = useState(false);
  return (
    <main className="welcome">
      {code ? <Wordmark /> : <Top />}
      {!code && <Lead />}
      <h2>{t("First, add 7day Pantry to your Home Screen")}</h2>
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
      {!code && <Features />}
      <p className="muted small-note">
        <a href="/privacy">{t("Privacy policy")}</a>
      </p>
    </main>
  );
}
