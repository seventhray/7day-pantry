// Language and Accessibility: the app's language, the one receipts are read in, text size and where the + button is.
import { useState } from "react";
import { megabytes, type Script } from "../../../shared/reader-files.ts";
import { showsFlags } from "../device.ts";
import { SPOT_NAMES, setSpot, useSpot, type Spot } from "../add-spot.ts";
import { money } from "../format.ts";
import { LANGUAGES, type Language } from "../languages.ts";
import { amount } from "../parse.ts";
import { pickReceiptScript, receiptScript, receiptScripts } from "../receipt-script.ts";
import * as S from "../store.ts";
import { textPxAt, TEXT_MAX, TEXT_MIN, fitOf, unitPx, TEXT_STEP, RUNNING_TEXT } from "../theme.ts";
import { t, language, pickedLanguage, pickLanguage, saidLately } from "../words.ts";
import { useTheme } from "./Appearance.tsx";
import { Sheet } from "./Sheet.tsx";
import { WordingSheet } from "./Wording.tsx";

function LanguageSettings({ onImprove }: { onImprove: () => void }) {
  return (
    <>
      <h3>{t("Language")}</h3>
      <select
        className="whole"
        value={pickedLanguage()}
        aria-label={t("Language")}
        onChange={e => pickLanguage(e.target.value as Language | "")}
      >
        <option value="">{t("System")}</option>
        {LANGUAGES.map(({ code, flags, name }) => (
          <option key={code} value={code} lang={code} aria-label={name}>
            {/* The name first: typing its letters finds it in the menu. */}
            {showsFlags ? `${name} ${flags}` : name}
          </option>
        ))}
      </select>
      {language !== "en" && (
        <>
          <p className="muted small-note">{t("Translations are automatic and may contain mistakes.")}</p>
          <button className="chip small" onClick={onImprove}>
            {t("Improve a translation")}
          </button>
        </>
      )}
    </>
  );
}

/** Which letters receipts are read in, besides Latin ones. */
function ReceiptLanguage() {
  const [script, set] = useState(receiptScript);
  return (
    <>
      <h3>{t("Additional receipt language")}</h3>
      <select
        className="whole"
        value={script ?? ""}
        aria-label={t("Additional receipt language")}
        onChange={e => {
          pickReceiptScript(e.target.value as Script | "");
          set(receiptScript());
        }}
      >
        <option value="">{t("language/None")}</option>
        {receiptScripts().map(s => (
          <option key={s.script} value={s.script}>
            {s.name}
          </option>
        ))}
      </select>
      {script && S.phoneReads() && (
        <p className="muted small-note">
          {t("This device also reads receipts in this language. The download is {size} MB.", {
            size: megabytes(script) - megabytes(null),
          })}
        </p>
      )}
    </>
  );
}

/**
 * Text size in steps of 5%. Only the sample changes here, in a window of a fixed height, so nothing on the page
 * moves while a size is picked. The app takes it when it is started again (RUNNING_TEXT in theme.ts).
 */
function TextSize({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  const px = textPxAt(value),
    step = (by: number) => onChange(Math.min(TEXT_MAX, Math.max(TEXT_MIN, value + by)));
  return (
    <div className="text-size">
      <div className="spread">
        <h3>{t("Text size: {value}%", { value })}</h3>
        <button className="chip small" disabled={value === 100} onClick={() => onChange(100)}>
          {t("Reset")}
        </button>
      </div>
      <div className="text-sample" aria-hidden>
        <div data-as={fitOf(px)} style={{ fontSize: `${px}px`, ["--u" as string]: `${unitPx(px)}px` }}>
          {(
            [
              [t("Whole milk"), 2, t("for pancakes"), 348],
              [t("Bananas"), 1, "", 79],
              [t("Sourdough bread"), 1, t("sliced"), 425],
              [t("Carrots"), 1, "", -1],
              [t("Eggs"), 1, "", 299],
              [t("Olive oil"), 1, "", -1],
            ] as const
          ).map(([name, qty, note, price]) => (
            <div className="row" key={name}>
              <div className="row-inner">
                <span className="check">
                  <span className="box" />
                  <span className="name">
                    <span>
                      <span className="what">{name}</span>
                      {amount(qty, "") && (
                        <>
                          {" "}
                          <span className="qty">{amount(qty, "")}</span>
                        </>
                      )}
                    </span>
                    {note && <span className="note">{note}</span>}
                    {price >= 0 && (
                      <span className="note price">
                        <b>{money(price)}</b>
                      </span>
                    )}
                  </span>
                </span>
              </div>
            </div>
          ))}
        </div>
      </div>
      <div className="text-slide" role="group" aria-label={t("Text size")}>
        <button aria-label={t("Smaller text")} disabled={value <= TEXT_MIN} onClick={() => step(-TEXT_STEP)}>
          A
        </button>
        <input
          type="range"
          min={TEXT_MIN}
          max={TEXT_MAX}
          step={TEXT_STEP}
          value={value}
          aria-label={t("Text size")}
          aria-valuetext={t("{value} percent", { value })}
          onChange={e => onChange(Number(e.target.value))}
        />
        <button aria-label={t("Larger text")} disabled={value >= TEXT_MAX} onClick={() => step(TEXT_STEP)}>
          A
        </button>
      </div>
      {/* The button's room is always there: nothing moves when it appears. */}
      <div className="spread text-note">
        <p className="muted">{t("100% is system default.")}</p>
        <button
          className="primary small"
          style={value === RUNNING_TEXT ? { visibility: "hidden" } : undefined}
          onClick={() => location.reload()}
        >
          {t("Restart to apply")}
        </button>
      </div>
    </div>
  );
}

function ButtonSpot() {
  const spot = useSpot();
  return (
    <>
      <h3>{t("+ button position")}</h3>
      <select
        className="whole"
        value={spot}
        aria-label={t("+ button position")}
        onChange={e => setSpot(e.target.value as Spot)}
      >
        {Object.entries(SPOT_NAMES).map(([s, name]) => (
          <option key={s} value={s}>
            {t(name)}
          </option>
        ))}
      </select>
    </>
  );
}

/** More, Language and Accessibility: for this device only. */
export function AccessSheet({ onClose }: { onClose: () => void }) {
  // Before this sheet says anything itself
  const [before] = useState(saidLately),
    [improving, setImproving] = useState(false),
    [now, set] = useTheme();
  if (improving) return <WordingSheet last={before} onBack={() => setImproving(false)} onClose={onClose} />;
  return (
    <Sheet title={t("Language and Accessibility")} onClose={onClose}>
      <LanguageSettings onImprove={() => setImproving(true)} />
      {S.readsReceipts() && <ReceiptLanguage />}
      <TextSize value={now.text} onChange={text => set({ text })} />
      <ButtonSpot />
    </Sheet>
  );
}
