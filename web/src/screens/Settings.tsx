// Settings: lists, tabs, region, error reports.
import { useState } from "react";
import { CURRENCIES } from "../../../shared/money.ts";
import { SPOT_NAMES, setSpot, useSpot, type Spot } from "../add-spot.ts";
import { mayReport, setMayReport } from "../crash.ts";
import { has } from "../extras.ts";
import { currencyName } from "../format.ts";
import * as S from "../store.ts";
import { useTheme } from "./Appearance.tsx";
import { ListsSettings } from "./Lists.tsx";
import { Sheet } from "./Sheet.tsx";

/** The household's currency and measures. */
function RegionSettings() {
  const d = S.useList(),
    r = S.region(),
    [error, setError] = useState("");
  const set = (change: Partial<S.Region>) => void S.setRegion({ ...r, ...change }).then(setError);
  void d;
  return (
    <>
      <h3>Currency</h3>
      <select
        className="whole"
        value={r.currency}
        aria-label="Currency"
        onChange={e => set({ currency: e.target.value })}
      >
        {CURRENCIES.map(c => (
          <option key={c} value={c}>
            {currencyName(c)}
          </option>
        ))}
      </select>
      <h3>Units of measure</h3>
      <div className="chipwrap" role="group" aria-label="Units of measure">
        <button
          className={r.measures === "us" ? "chip small on" : "chip small"}
          aria-pressed={r.measures === "us"}
          onClick={() => set({ measures: "us" })}
        >
          US (lb, oz)
        </button>
        <button
          className={r.measures === "metric" ? "chip small on" : "chip small"}
          aria-pressed={r.measures === "metric"}
          onClick={() => set({ measures: "metric" })}
        >
          Metric (kg, L)
        </button>
      </div>
      <p className="muted small-note">
        Takes effect for entire household. Override store currencies in Store settings.
      </p>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </>
  );
}

/** More, Settings: how the app works, on this phone and for the household. How it looks is in Appearance. */
export function SettingsSheet({ onClose }: { onClose: () => void }) {
  const d = S.useList();
  const [t, set] = useTheme(),
    [reports, setReports] = useState(mayReport() === "yes"),
    one = S.oneTab(),
    spot = useSpot();
  return (
    <Sheet title="Settings" onClose={onClose}>
      <ListsSettings onClose={onClose} />
      <h3>Combine Plan and Shop tabs?</h3>
      <div className="chipwrap" role="group" aria-label="Combine Plan and Shop tabs?">
        <button className={one ? "chip small on" : "chip small"} aria-pressed={one} onClick={() => S.setOneTab(true)}>
          On
        </button>
        <button className={one ? "chip small" : "chip small on"} aria-pressed={!one} onClick={() => S.setOneTab(false)}>
          Off
        </button>
      </div>
      {"wakeLock" in navigator && (
        <>
          <h3>Keep the screen on</h3>
          <div className="chipwrap" role="group" aria-label="Keep the screen on">
            <button
              className={t.screen === "yes" ? "chip small on" : "chip small"}
              aria-pressed={t.screen === "yes"}
              onClick={() => set({ screen: "yes" })}
            >
              Yes
            </button>
            <button
              className={t.screen === "no" ? "chip small on" : "chip small"}
              aria-pressed={t.screen === "no"}
              onClick={() => set({ screen: "no" })}
            >
              No
            </button>
          </div>
          <p className="muted small-note">Takes effect in Shop, in Recipes and while a timer runs.</p>
        </>
      )}
      <h3>+ button position</h3>
      <select
        className="whole"
        value={spot}
        aria-label="+ button position"
        onChange={e => setSpot(e.target.value as Spot)}
      >
        {Object.entries(SPOT_NAMES).map(([s, name]) => (
          <option key={s} value={s}>
            {name}
          </option>
        ))}
      </select>
      <RegionSettings />
      <h3>Send error reports</h3>
      <div className="chipwrap" role="group" aria-label="Send error reports">
        {(
          [
            [true, "On"],
            [false, "Off"],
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
      <p className="muted small-note">No personal information is shared with error reports.</p>
      {S.readsReceipts() && (
        <>
          <h3>Share corrected receipt names</h3>
          <div className="chipwrap" role="group" aria-label="Share corrected receipt names">
            {(
              [
                [true, "On"],
                [false, "Off"],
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
            Corrections to receipt suggestions may be used to improve accuracy for all users.
          </p>
        </>
      )}
      {S.readsReceipts() && (
        <>
          <h3>Share receipt prices</h3>
          <div className="chipwrap" role="group" aria-label="Share receipt prices">
            {(
              [
                [true, "On"],
                [false, "Off"],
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
            Product names and prices from receipts may be used to improve accuracy for all users, and may be published.
            No personal information is shared.
          </p>
        </>
      )}
      {S.readsReceipts() && (has("names") || has("numbers")) && (
        <>
          <h3>Suggest product names from receipts</h3>
          <div className="chipwrap" role="group" aria-label="Suggest product names from receipts">
            {(
              [
                [true, "On"],
                [false, "Off"],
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
            On: The application will use a remote language model to guess product names that this device can't read.
            <br />
            Off: Those names will remain exactly as printed on the receipt.
          </p>
        </>
      )}
    </Sheet>
  );
}
