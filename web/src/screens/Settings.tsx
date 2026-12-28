// Settings: lists, tabs, region, error reports.
import { useState } from "react";
import { SPOT_NAMES, setSpot, useSpot, type Spot } from "../add-spot.ts";
import { mayReport, setMayReport } from "../crash.ts";
import { has } from "../extras.ts";
import { currencies } from "../format.ts";
import * as S from "../store.ts";
import { useTheme } from "./Appearance.tsx";
import { ListsSettings } from "./Lists.tsx";
import { Sheet } from "./Sheet.tsx";
import { LANGUAGES, type Language } from "../languages.ts";
import { t, language, pickedLanguage, pickLanguage, saidLately } from "../words.ts";
import { WordingSheet } from "./Wording.tsx";
import { Careful } from "./fields.tsx";
import { pickReceiptScript, receiptScript, receiptScripts } from "../receipt-script.ts";
import { megabytes, type Script } from "../../../shared/reader-files.ts";

/** The household's currency and measures. */
function RegionSettings() {
  const d = S.useList(),
    r = S.region(),
    [error, setError] = useState("");
  const set = (change: Partial<S.Region>) => void S.setRegion({ ...r, ...change }).then(setError);
  void d;
  return (
    <>
      <h3>{t("Currency")}</h3>
      <select
        className="whole"
        value={r.currency}
        aria-label={t("Currency")}
        onChange={e => set({ currency: e.target.value })}
      >
        {currencies().map(c => (
          <option key={c.code} value={c.code}>
            {c.name}
          </option>
        ))}
      </select>
      <h3>{t("Units of measure")}</h3>
      <div className="chipwrap" role="group" aria-label={t("Units of measure")}>
        <button
          className={r.measures === "us" ? "chip small on" : "chip small"}
          aria-pressed={r.measures === "us"}
          onClick={() => set({ measures: "us" })}
        >
          {t("US (lb, oz)")}
        </button>
        <button
          className={r.measures === "metric" ? "chip small on" : "chip small"}
          aria-pressed={r.measures === "metric"}
          onClick={() => set({ measures: "metric" })}
        >
          {t("Metric (kg, L)")}
        </button>
      </div>
      <p className="muted small-note">
        {t("Takes effect for entire household. Override store currencies in Store settings.")}
      </p>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </>
  );
}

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
        {LANGUAGES.map(({ code, name }) => (
          <option key={code} value={code} lang={code}>
            {name}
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

/** More, Settings: how the app works, on this phone and for the household. How it looks is in Appearance. */
export function SettingsSheet({ onClose }: { onClose: () => void }) {
  // Before this sheet says anything itself
  const [before] = useState(saidLately),
    [improving, setImproving] = useState(false);
  const d = S.useList();
  const [now, set] = useTheme(),
    [reports, setReports] = useState(mayReport() === "yes"),
    one = S.oneTab(),
    spot = useSpot();
  if (improving) return <WordingSheet last={before} onBack={() => setImproving(false)} onClose={onClose} />;
  return (
    <Sheet title={t("Settings")} onClose={onClose}>
      <ListsSettings onClose={onClose} />
      <h3>{t("Combine Plan and Shop tabs?")}</h3>
      <div className="chipwrap" role="group" aria-label={t("Combine Plan and Shop tabs?")}>
        <button className={one ? "chip small on" : "chip small"} aria-pressed={one} onClick={() => S.setOneTab(true)}>
          {t("On")}
        </button>
        <button className={one ? "chip small" : "chip small on"} aria-pressed={!one} onClick={() => S.setOneTab(false)}>
          {t("Off")}
        </button>
      </div>
      {"wakeLock" in navigator && (
        <>
          <h3>{t("Keep the screen on")}</h3>
          <div className="chipwrap" role="group" aria-label={t("Keep the screen on")}>
            <button
              className={now.screen === "yes" ? "chip small on" : "chip small"}
              aria-pressed={now.screen === "yes"}
              onClick={() => set({ screen: "yes" })}
            >
              {t("Yes")}
            </button>
            <button
              className={now.screen === "no" ? "chip small on" : "chip small"}
              aria-pressed={now.screen === "no"}
              onClick={() => set({ screen: "no" })}
            >
              {t("No")}
            </button>
          </div>
          <p className="muted small-note">{t("Takes effect in Shop, in Recipes and while a timer runs.")}</p>
        </>
      )}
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
      <LanguageSettings onImprove={() => setImproving(true)} />
      <RegionSettings />
      <h3>{t("Send error reports")}</h3>
      <div className="chipwrap" role="group" aria-label={t("Send error reports")}>
        {(
          [
            [true, t("On")],
            [false, t("Off")],
          ] as const
        ).map(([v, label]) => (
          <button
            key={label}
            className={reports === v ? "chip small on" : "chip small"}
            aria-pressed={reports === v}
            onClick={() => {
              setMayReport(v);
              setReports(v);
            }}
          >
            {label}
          </button>
        ))}
      </div>
      <p className="muted small-note">
        <Careful>{t("Error reports exclude your account and household IDs.")}</Careful>
      </p>
      {S.readsReceipts() && <ReceiptLanguage />}
      {S.readsReceipts() && (
        <>
          <h3>{t("Share corrected receipt names")}</h3>
          <div className="chipwrap" role="group" aria-label={t("Share corrected receipt names")}>
            {(
              [
                [true, t("On")],
                [false, t("Off")],
              ] as const
            ).map(([v, label]) => (
              <button
                key={label}
                className={(S.sharesNames() !== "no") === v ? "chip small on" : "chip small"}
                aria-pressed={(S.sharesNames() !== "no") === v}
                onClick={() => S.setSharesNames(v)}
              >
                {label}
              </button>
            ))}
          </div>
          <p className="muted small-note">
            <Careful>{t("Shares the printed text and the corrected name. Anyone can download the list.")}</Careful>
          </p>
        </>
      )}
      {S.readsReceipts() && (
        <>
          <h3>{t("Share receipt prices")}</h3>
          <div className="chipwrap" role="group" aria-label={t("Share receipt prices")}>
            {(
              [
                [true, t("On")],
                [false, t("Off")],
              ] as const
            ).map(([v, label]) => (
              <button
                key={label}
                className={S.sharesPrices() === v ? "chip small on" : "chip small"}
                aria-pressed={S.sharesPrices() === v}
                onClick={() => S.setSharesPrices(v)}
              >
                {label}
              </button>
            ))}
          </div>
          <p className="muted small-note">
            <Careful>
              {t(
                "Shares product names and prices. Anyone can download the list. Your name, account and household aren't sent.",
              )}
            </Careful>
          </p>
        </>
      )}
      {S.readsReceipts() && (has("names") || has("numbers")) && (
        <>
          <h3>{t("Suggest product names from receipts")}</h3>
          <div className="chipwrap" role="group" aria-label={t("Suggest product names from receipts")}>
            {(
              [
                [true, t("On")],
                [false, t("Off")],
              ] as const
            ).map(([v, label]) => (
              <button
                key={label}
                className={S.asksNames() === v ? "chip small on" : "chip small"}
                aria-pressed={S.asksNames() === v}
                onClick={() => S.setAsksNames(v)}
              >
                {label}
              </button>
            ))}
          </div>
          <p className="muted small-note">
            <Careful>{t("Send unidentified receipt lines to the server for product name suggestions.")}</Careful>
          </p>
        </>
      )}
    </Sheet>
  );
}
