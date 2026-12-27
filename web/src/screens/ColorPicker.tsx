// A color picked by eye (Android's own picker offers a few swatches): a square of every shade of one hue, white to full
// from left to right and dark to bright from bottom to top, over a slider of all hues. Finger, mouse or arrow keys.
import { useEffect, useRef, useState } from "react";
import { hexOfHsv, hsvOf } from "../colors.ts";
import { percent } from "../locale.ts";
import { t } from "../words.ts";

const held = (n: number) => Math.min(1, Math.max(0, n));
export function ColorPicker({ value, onChange }: { value: string; onChange: (hex: string) => void }) {
  // Kept as hue, strength and brightness: a grey or a black has no hue of its own, and the slider must not jump while
  // passing one.
  const [at, setAt] = useState(() => hsvOf(value)),
    square = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (value !== hexOfHsv(at)) {
      const now = hsvOf(value);
      setAt(now.s && now.v ? now : { ...now, h: at.h });
    }
  }, [value]);
  const go = (next: Partial<typeof at>) => {
    const to = { ...at, ...next };
    setAt(to);
    onChange(hexOfHsv(to));
  };
  const point = (e: React.PointerEvent) => {
    const r = square.current!.getBoundingClientRect();
    go({ s: held((e.clientX - r.left) / r.width), v: held(1 - (e.clientY - r.top) / r.height) });
  };
  const key = (e: React.KeyboardEvent) => {
    const step = e.shiftKey ? 0.1 : 0.02,
      by = (
        { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowDown: [0, -step], ArrowUp: [0, step] } as Record<
          string,
          [number, number]
        >
      )[e.key];
    if (by) {
      e.preventDefault();
      go({ s: held(at.s + by[0]), v: held(at.v + by[1]) });
    }
  };
  const hue = hexOfHsv({ h: at.h, s: 1, v: 1 }),
    says = (n: number) => percent(n);
  return (
    <div className="picker" dir="ltr">
      <div
        ref={square}
        className="picker-square"
        tabIndex={0}
        role="slider"
        aria-label={t("Shade")}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(at.s * 100)}
        aria-valuetext={t("Strength {strength}, brightness {brightness}", {
          strength: says(at.s),
          brightness: says(at.v),
        })}
        style={{ backgroundColor: hue }}
        onKeyDown={key}
        onPointerDown={e => {
          e.currentTarget.setPointerCapture(e.pointerId);
          point(e);
        }}
        onPointerMove={e => {
          if (e.currentTarget.hasPointerCapture(e.pointerId)) point(e);
        }}
      >
        <span className="picker-dot" style={{ left: says(at.s), top: says(1 - at.v), backgroundColor: hexOfHsv(at) }} />
      </div>
      <input
        type="range"
        className="picker-hue"
        min={0}
        max={359}
        step={1}
        value={Math.round(at.h) % 360}
        aria-label={t("Hue")}
        style={{ color: hue }}
        onChange={e => go({ h: Number(e.target.value) })}
      />
    </div>
  );
}
