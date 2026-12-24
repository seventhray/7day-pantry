// Theme, accent color and text size.
import { useState } from "react";
import { asRgb, readColor } from "../colors.ts";
import { isApple } from "../device.ts";
import { money } from "../format.ts";
import { amount } from "../parse.ts";
import {
  textPxAt,
  TEXT_MAX,
  TEXT_MIN,
  fitOf,
  unitPx,
  TEXT_STEP,
  RUNNING_TEXT,
  type Theme,
  loadTheme,
  saveTheme,
  shadesOf,
  ACCENTS,
} from "../theme.ts";
import { ColorPicker } from "./ColorPicker.tsx";
import { Sheet } from "./Sheet.tsx";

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
        <h3>Text size: {value}%</h3>
        <button className="chip small" disabled={value === 100} onClick={() => onChange(100)}>
          Reset
        </button>
      </div>
      <div className="text-sample" aria-hidden>
        <div data-as={fitOf(px)} style={{ fontSize: `${px}px`, ["--u" as string]: `${unitPx(px)}px` }}>
          {(
            [
              ["Whole milk", 2, "for pancakes", 348],
              ["Bananas", 1, "", 79],
              ["Sourdough bread", 1, "sliced", 425],
              ["Carrots", 1, "", -1],
              ["Eggs", 1, "", 299],
              ["Olive oil", 1, "", -1],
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
      <div className="text-slide" role="group" aria-label="Text size">
        <button aria-label="Smaller text" disabled={value <= TEXT_MIN} onClick={() => step(-TEXT_STEP)}>
          A
        </button>
        <input
          type="range"
          min={TEXT_MIN}
          max={TEXT_MAX}
          step={TEXT_STEP}
          value={value}
          aria-label="Text size"
          aria-valuetext={`${value} percent`}
          onChange={e => onChange(Number(e.target.value))}
        />
        <button aria-label="Larger text" disabled={value >= TEXT_MAX} onClick={() => step(TEXT_STEP)}>
          A
        </button>
      </div>
      {/* The button's room is always there: nothing moves when it appears. */}
      <div className="spread text-note">
        <p className="muted">100% is system default.</p>
        <button
          className="primary small"
          style={value === RUNNING_TEXT ? { visibility: "hidden" } : undefined}
          onClick={() => location.reload()}
        >
          Restart to apply
        </button>
      </div>
    </div>
  );
}

/** How the app looks on this phone. Each person picks their own. */
/** What this phone keeps of its looks and habits (theme.ts), and how to change it. */
export function useTheme(): [Theme, (change: Partial<Theme>) => void] {
  const [t, setT] = useState<Theme>(loadTheme);
  return [
    t,
    change => {
      const next = { ...t, ...change };
      setT(next);
      saveTheme(next);
    },
  ];
}

export const BRIGHT: Record<Theme["mode"], string> = { system: "System", light: "Light", dark: "Dark", black: "Black" };

function ThemeSettings() {
  const [t, set] = useTheme();
  const mine = t.accent.startsWith("#"),
    shown = shadesOf(t).accent,
    [own, setOwn] = useState(mine); // a color of the person's own
  // Its hex code and its RGB numbers, each as typed; a color set in one, or in the picker, shows in both.
  const both = (c: string) => ({ hex: c, rgb: asRgb(c) }),
    [typed, setTyped] = useState(mine ? both(t.accent) : { hex: "", rgb: "" }),
    wrong =
      typed.hex.trim() && !readColor(typed.hex)
        ? "Not a hex code yet."
        : typed.rgb.trim() && !readColor(typed.rgb)
          ? "Not RGB numbers yet."
          : "";
  const setColor = (c: string, as?: Partial<typeof typed>) => {
    setTyped({ ...both(c), ...as });
    set({ accent: c, own: c });
  };
  const type = (as: Partial<typeof typed>) => {
    const c = readColor(as.hex ?? as.rgb ?? "");
    if (c) setColor(c, as);
    else setTyped({ ...typed, ...as });
  };
  return (
    <>
      <h3>Brightness</h3>
      <div className="chipwrap" role="group" aria-label="Brightness">
        {(Object.keys(BRIGHT) as Theme["mode"][]).map(m => (
          <button
            key={m}
            className={t.mode === m ? "chip small on" : "chip small"}
            aria-pressed={t.mode === m}
            onClick={() => set({ mode: m })}
          >
            {BRIGHT[m]}
          </button>
        ))}
      </div>
      <h3>Color theme</h3>
      <div className="chipwrap" role="group" aria-label="Color theme">
        {(
          [
            ["vibrant", "Vibrant"],
            ["muted", "Default"],
            ["faded", "Muted"],
            ["material", isApple ? "Tinted" : "Material"],
          ] as const
        ).map(([v, label]) => (
          <button
            key={v}
            className={t.theme === v ? "chip small on" : "chip small"}
            aria-pressed={t.theme === v}
            onClick={() => set({ theme: v })}
          >
            {label}
          </button>
        ))}
      </div>
      <h3>Accent color</h3>
      <div className="swatches" role="group" aria-label="Accent color">
        {Object.entries(ACCENTS).map(([k, a]) => (
          <button
            key={k}
            className={t.accent === k ? "swatch on" : "swatch"}
            aria-label={a.label}
            aria-pressed={t.accent === k}
            style={{ background: shadesOf({ ...t, accent: k }).accent }}
            onClick={() => {
              set({ accent: k });
              setOwn(false);
            }}
          />
        ))}
        <button
          className={mine ? "swatch own on" : "swatch own"}
          aria-label="Custom"
          aria-pressed={mine}
          style={mine ? { background: shown } : undefined}
          onClick={() => {
            setOwn(true);
            if (t.own) setColor(t.own);
          }}
        />
      </div>
      {own && (
        <>
          <ColorPicker value={mine ? t.accent : shown} onChange={setColor} />
          <div className="own-color">
            <label>
              Hex
              <input
                value={typed.hex}
                placeholder="#5c4299"
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                maxLength={40}
                onChange={e => type({ hex: e.target.value })}
              />
            </label>
            <label>
              RGB
              <input
                value={typed.rgb}
                placeholder="92, 66, 153"
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                maxLength={40}
                onChange={e => type({ rgb: e.target.value })}
              />
            </label>
          </div>
          {wrong ? (
            <p className="muted small-note" role="status">
              {wrong}
            </p>
          ) : (
            mine && shown !== t.accent && <p className="muted small-note">Shown as {shown} so text stays readable.</p>
          )}
        </>
      )}
      <TextSize value={t.text} onChange={text => set({ text })} />
      <h3>User interface</h3>
      <div className="chipwrap" role="group" aria-label="User interface">
        <button
          className={t.rows === "compact" ? "chip small on" : "chip small"}
          aria-pressed={t.rows === "compact"}
          onClick={() => set({ rows: "compact" })}
        >
          Compact
        </button>
        <button
          className={t.rows === "spacious" ? "chip small on" : "chip small"}
          aria-pressed={t.rows === "spacious"}
          onClick={() => set({ rows: "spacious" })}
        >
          Spacious
        </button>
      </div>
    </>
  );
}

export function PhoneSheet({ onClose }: { onClose: () => void }) {
  return (
    <Sheet title="Appearance" onClose={onClose}>
      <ThemeSettings />
    </Sheet>
  );
}
