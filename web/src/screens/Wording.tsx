// Language and Accessibility, Improve a translation: better wordings for the app's translation. Machines made it, and the people who use it hear what is off.
import { useState } from "react";
import { folded } from "../../../shared/letters.ts";
import { fits, partsOf } from "../../../shared/wording.ts";
import * as S from "../store.ts";
import { commas, language, numbersOf, t, textsHere, type Text } from "../words.ts";
import { Sheet } from "./Sheet.tsx";

const SHOWN = 40;
/** A text in English as the app would say it: "section/Household" is Household. */
const english = (key: string) => key.replace(/^\w+\/(?=\S)/, "");
const all = (says: Text["says"]) => [says].flat();

/** last: the texts on the screens before this one, the newest first: likely the wrong one is among them. */
export function WordingSheet({ last, onBack, onClose }: { last: string[]; onBack: () => void; onClose: () => void }) {
  const [q, setQ] = useState(""),
    [open, setOpen] = useState<Text | null>(null),
    [sent, setSent] = useState(false),
    words = folded(q).split(/\s+/).filter(Boolean),
    found = textsHere(last).filter(x => {
      const text = folded([english(x.key), ...all(x.says)].join(" "));
      return words.every(w => text.includes(w));
    });
  if (open)
    return (
      <OneText
        text={open}
        onBack={() => setOpen(null)}
        onClose={onClose}
        onSent={() => {
          setOpen(null);
          setSent(true);
        }}
      />
    );
  return (
    <Sheet title={t("Improve a translation")} onBack={onBack} onClose={onClose}>
      {sent && <p role="status">{t("This device shows your wording now. Everyone else gets it after a review.")}</p>}
      <input
        className="whole"
        value={q}
        onChange={e => {
          setQ(e.target.value);
          setSent(false);
        }}
        placeholder={t("Search texts")}
        aria-label={t("Search texts")}
        enterKeyHint="search"
        autoCapitalize="none"
      />
      <ul className="plainlist menu">
        {found.slice(0, SHOWN).map(x => (
          <li key={x.key}>
            <button className="menu-item" onClick={() => setOpen(x)}>
              <span>
                <b>{all(x.says).at(-1)}</b>
                <span className="muted" lang="en" dir="ltr">
                  {english(x.key)}
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul>
      {!found.length && <p className="muted">{t("No text has these words.")}</p>}
    </Sheet>
  );
}

function OneText({
  text,
  onBack,
  onClose,
  onSent,
}: {
  text: Text;
  onBack: () => void;
  onClose: () => void;
  onSent: () => void;
}) {
  const forms = all(text.says),
    [says, setSays] = useState(forms),
    [error, setError] = useState(""),
    parts = partsOf(text.key).split(" ").filter(Boolean),
    plural = Array.isArray(text.says),
    numbers = plural ? numbersOf(forms.length) : [],
    same = says.every((s, i) => s.trim() === forms[i]);
  const send = () => {
    const now = plural ? says.map(s => s.trim()) : says[0]!.trim();
    if (!fits(text.key, now))
      return setError(
        parts.length
          ? t("Keep {parts} in the text.", { parts: commas(...new Set(parts)) })
          : t("This is too long. Use fewer words."),
      );
    S.suggestWording(text.key, now);
    onSent();
  };
  return (
    <Sheet title={t("Improve a translation")} onBack={onBack} onClose={onClose}>
      <p lang="en" dir="ltr">
        {english(text.key)}
      </p>
      {says.map((s, i) => {
        const label = plural ? t("For {n}", { n: numbers[i]! }) : t("Your wording");
        return (
          <label key={i}>
            {label}
            <textarea
              rows={Math.min(6, 1 + Math.ceil(s.length / 36))}
              value={s}
              lang={language}
              onChange={e => {
                setSays(says.map((x, j) => (j === i ? e.target.value : x)));
                setError("");
              }}
            />
          </label>
        );
      })}
      {parts.length > 0 && (
        <p className="muted small-note">
          {t("The app puts a name or a number in place of {parts}.", { parts: commas(...new Set(parts)) })}
        </p>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <button className="primary" disabled={same || says.some(s => !s.trim())} onClick={send}>
        {t("Send")}
      </button>
      {text.changed && (
        <button
          className="plain"
          onClick={() => {
            S.dropWording(text.key);
            onBack();
          }}
        >
          {t("Use the original translation")}
        </button>
      )}
      <p className="muted small-note">{t("Your name, account and household aren't sent.")}</p>
    </Sheet>
  );
}
