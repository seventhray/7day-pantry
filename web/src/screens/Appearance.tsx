// Theme, accent color and how close the rows are.
import { useState } from "react";
import { asRgb, readColor } from "../colors.ts";
import { isApple } from "../device.ts";
import { type Theme, loadTheme, saveTheme, shadesOf, ACCENTS } from "../theme.ts";
import { ColorPicker } from "./ColorPicker.tsx";
import { Sheet } from "./Sheet.tsx";
import { t, w } from "../words.ts";

/** What this phone keeps of its looks and habits (theme.ts), and how to change it. */
export function useTheme(): [Theme, (change: Partial<Theme>) => void] {
  const [now, setNow] = useState<Theme>(loadTheme);
  return [
    now,
    change => {
      const next = { ...now, ...change };
      setNow(next);
      saveTheme(next);
    },
  ];
}

export const BRIGHT: Record<Theme["mode"], string> = {
  system: w("System"),
  light: w("Light"),
  dark: w("Dark"),
  black: w("Black"),
};

function ThemeSettings() {
  const [now, set] = useTheme();
  const mine = now.accent.startsWith("#"),
    shown = shadesOf(now).accent,
    [own, setOwn] = useState(mine); // a color of the person's own
  // Its hex code and its RGB numbers, each as typed; a color set in one, or in the picker, shows in both.
  const both = (c: string) => ({ hex: c, rgb: asRgb(c) }),
    [typed, setTyped] = useState(mine ? both(now.accent) : { hex: "", rgb: "" }),
    wrong =
      typed.hex.trim() && !readColor(typed.hex)
        ? t("Not a hex code yet.")
        : typed.rgb.trim() && !readColor(typed.rgb)
          ? t("Not RGB numbers yet.")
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
      <h3>{t("Brightness")}</h3>
      <div className="chipwrap" role="group" aria-label={t("Brightness")}>
        {(Object.keys(BRIGHT) as Theme["mode"][]).map(m => (
          <button
            key={m}
            className={now.mode === m ? "chip small on" : "chip small"}
            aria-pressed={now.mode === m}
            onClick={() => set({ mode: m })}
          >
            {t(BRIGHT[m])}
          </button>
        ))}
      </div>
      <h3>{t("Color theme")}</h3>
      <div className="chipwrap" role="group" aria-label={t("Color theme")}>
        {(
          [
            ["vibrant", t("Vibrant")],
            ["muted", t("Default")],
            ["faded", t("Muted")],
            ["material", isApple ? t("Tinted") : t("Material")],
          ] as const
        ).map(([v, label]) => (
          <button
            key={v}
            className={now.theme === v ? "chip small on" : "chip small"}
            aria-pressed={now.theme === v}
            onClick={() => set({ theme: v })}
          >
            {label}
          </button>
        ))}
      </div>
      <h3>{t("Accent color")}</h3>
      <div className="swatches" role="group" aria-label={t("Accent color")}>
        {Object.entries(ACCENTS).map(([k, a]) => (
          <button
            key={k}
            className={now.accent === k ? "swatch on" : "swatch"}
            aria-label={t(a.label)}
            aria-pressed={now.accent === k}
            style={{ background: shadesOf({ ...now, accent: k }).accent }}
            onClick={() => {
              set({ accent: k });
              setOwn(false);
            }}
          />
        ))}
        <button
          className={mine ? "swatch own on" : "swatch own"}
          aria-label={t("Custom")}
          aria-pressed={mine}
          style={mine ? { background: shown } : undefined}
          onClick={() => {
            setOwn(true);
            if (now.own) setColor(now.own);
          }}
        />
      </div>
      {own && (
        <>
          <ColorPicker value={mine ? now.accent : shown} onChange={setColor} />
          <div className="own-color">
            <label>
              {t("Hex")}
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
              {t("RGB")}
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
            mine &&
            shown !== now.accent && (
              <p className="muted small-note">{t("Shown as {shown} so text stays readable.", { shown })}</p>
            )
          )}
        </>
      )}
      <h3>{t("User interface")}</h3>
      <div className="chipwrap" role="group" aria-label={t("User interface")}>
        <button
          className={now.rows === "compact" ? "chip small on" : "chip small"}
          aria-pressed={now.rows === "compact"}
          onClick={() => set({ rows: "compact" })}
        >
          {t("Compact")}
        </button>
        <button
          className={now.rows === "spacious" ? "chip small on" : "chip small"}
          aria-pressed={now.rows === "spacious"}
          onClick={() => set({ rows: "spacious" })}
        >
          {t("Spacious")}
        </button>
      </div>
    </>
  );
}

export function PhoneSheet({ onClose }: { onClose: () => void }) {
  return (
    <Sheet title={t("Appearance")} onClose={onClose}>
      <ThemeSettings />
    </Sheet>
  );
}
