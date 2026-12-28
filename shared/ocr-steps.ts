/**
 * The steps around the two text models (PaddleOCR's PP-OCRv6, small), so a phone can read a receipt itself: what the
 * server's OCR service gets from RapidOCR and OpenCV (ocr/server.py), in plain code. The first model gives a map of
 * where text is; boxesOf turns it into slanted boxes. The second reads one box, cut out and laid flat by cutOut;
 * wordsOf turns its answer into letters.
 */
import type { Ocr, RawReceipt } from "./receipt-ocr.ts";
import type { Script } from "./reader-files.ts";

/** What the phone's reader (web/src/ocr.worker.ts) is asked, and what it answers. */
export type Ask = {
  photo: Blob;
  /** Where each file is. */ models: {
    find: string;
    read: string;
    chars: string;
    /** A reader for another script the person reads. */ also?: { script: Script; read: string; chars: string };
  };
  /** Longest side the first model gets. */ side: number;
  /** Reading it again, larger: how far it was turned the first time. */ turn?: number;
};
export type Told =
  | { step: "models" | "reading"; part: number }
  | { ocr: Ocr; /** Quarter turns. */ turn: number; loadMs: number; findMs: number; readMs: number; threads: number }
  | { error: string };
/** A receipt a phone read, and how long it took. */
export type Read = { raw: RawReceipt; currency: string; ms: number };
/**
 * Why a phone did not read it: its reader is still coming, it took too long, it broke, it found nothing, or it was not
 * tried after going wrong more than once.
 */
/** Why a device did not read a photo itself. absent, full: its reader could not be downloaded, or there is no room for it. */
export type Why = "fetching" | "absent" | "full" | "slow" | "failed" | "nothing" | "paused";
export type Point = [number, number];
/** top left, top right, bottom right, bottom left */
export type Quad = [Point, Point, Point, Point];
const THRESH = 0.3,
  SURE = 0.5,
  GROW = 1.6;

/** The smallest slanted rectangle around points, by trying the direction of every side of their hull. */
export function smallestRect(points: Point[]): { quad: Quad; w: number; h: number } | null {
  const p = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (!p.length) return null;
  const turn = (o: Point, a: Point, b: Point) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const half = (ps: Point[]) => {
    const out: Point[] = [];
    for (const q of ps) {
      while (out.length >= 2 && turn(out[out.length - 2]!, out[out.length - 1]!, q) <= 0) out.pop();
      out.push(q);
    }
    out.pop();
    return out;
  };
  const hull = p.length < 3 ? p : [...half(p), ...half(p.reverse())];
  let best: { area: number; c: number; s: number; x0: number; x1: number; y0: number; y1: number } | null = null;
  for (let i = 0; i < Math.max(1, hull.length); i++) {
    const a = hull[i]!,
      b = hull[(i + 1) % hull.length]!,
      len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1,
      c = len === 1 && a === b ? 1 : (b[0] - a[0]) / len,
      s = a === b ? 0 : (b[1] - a[1]) / len;
    let x0 = Infinity,
      x1 = -Infinity,
      y0 = Infinity,
      y1 = -Infinity;
    for (const [x, y] of hull) {
      const u = x * c + y * s,
        v = y * c - x * s;
      if (u < x0) x0 = u;
      if (u > x1) x1 = u;
      if (v < y0) y0 = v;
      if (v > y1) y1 = v;
    }
    const area = (x1 - x0) * (y1 - y0);
    if (!best || area < best.area) best = { area, c, s, x0, x1, y0, y1 };
  }
  const { c, s, x0, x1, y0, y1 } = best!,
    at = (u: number, v: number): Point => [u * c - v * s, u * s + v * c];
  const quad = ordered([at(x0, y0), at(x1, y0), at(x1, y1), at(x0, y1)]);
  return {
    quad,
    w: Math.hypot(quad[1][0] - quad[0][0], quad[1][1] - quad[0][1]),
    h: Math.hypot(quad[3][0] - quad[0][0], quad[3][1] - quad[0][1]),
  };
}
function ordered(p: Point[]): Quad {
  const x = [...p].sort((a, b) => a[0] - b[0]),
    l = x.slice(0, 2).sort((a, b) => a[1] - b[1]),
    r = x.slice(2).sort((a, b) => a[1] - b[1]);
  return [l[0]!, r[0]!, r[1]!, l[1]!];
}
/** A slanted box made larger by d on every side. */
function grown(q: Quad, d: number): Quad {
  const w = Math.hypot(q[1][0] - q[0][0], q[1][1] - q[0][1]) || 1,
    h = Math.hypot(q[3][0] - q[0][0], q[3][1] - q[0][1]) || 1;
  const a: Point = [((q[1][0] - q[0][0]) / w) * d, ((q[1][1] - q[0][1]) / w) * d],
    b: Point = [((q[3][0] - q[0][0]) / h) * d, ((q[3][1] - q[0][1]) / h) * d];
  return [
    [q[0][0] - a[0] - b[0], q[0][1] - a[1] - b[1]],
    [q[1][0] + a[0] - b[0], q[1][1] + a[1] - b[1]],
    [q[2][0] + a[0] + b[0], q[2][1] + a[1] + b[1]],
    [q[3][0] - a[0] + b[0], q[3][1] - a[1] + b[1]],
  ];
}

/** The boxes of text in the first model's map (w by h, 0 to 1), in the picture's own pixels, from the top down. */
export function boxesOf(map: ArrayLike<number>, w: number, h: number, W: number, H: number): Quad[] {
  // On where the map is sure enough, and one pixel right and down of it (OpenCV's 2 by 2 dilation), so broken letters
  // join.
  const on = new Uint8Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      if (map[y * w + x]! > THRESH) {
        on[y * w + x] = 1;
        if (x + 1 < w) on[y * w + x + 1] = 1;
        if (y + 1 < h) {
          on[(y + 1) * w + x] = 1;
          if (x + 1 < w) on[(y + 1) * w + x + 1] = 1;
        }
      }
  const out: Quad[] = [],
    stack: number[] = [];
  for (let start = 0; start < on.length; start++) {
    if (on[start] !== 1) continue;
    // One patch. Its outline is enough: the ends of each of its rows.
    const ends = new Map<number, [number, number]>();
    stack.push(start);
    on[start] = 2;
    while (stack.length) {
      const i = stack.pop()!,
        x = i % w,
        y = (i - x) / w,
        e = ends.get(y);
      if (!e) ends.set(y, [x, x]);
      else {
        if (x < e[0]) e[0] = x;
        if (x > e[1]) e[1] = x;
      }
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx,
            ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          const j = ny * w + nx;
          if (on[j] === 1) {
            on[j] = 2;
            stack.push(j);
          }
        }
    }
    const r = smallestRect(
      [...ends].flatMap(([y, [a, b]]): Point[] =>
        a === b
          ? [[a, y]]
          : [
              [a, y],
              [b, y],
            ],
      ),
    );
    if (!r || Math.min(r.w, r.h) < 3 || meanIn(map, w, h, r.quad) < SURE) continue;
    const big = grown(r.quad, (r.w * r.h * GROW) / (2 * (r.w + r.h)));
    if (Math.min(r.w, r.h) + (r.w * r.h * GROW) / (r.w + r.h) < 5) continue;
    const q = big.map(([x, y]): Point => [
      Math.min(W - 1, Math.max(0, Math.round((x / w) * W))),
      Math.min(H - 1, Math.max(0, Math.round((y / h) * H))),
    ]) as Quad;
    if (Math.hypot(q[1][0] - q[0][0], q[1][1] - q[0][1]) > 3 && Math.hypot(q[3][0] - q[0][0], q[3][1] - q[0][1]) > 3)
      out.push(q);
  }
  return out.sort((a, b) => a[0][1] - b[0][1]);
}
function meanIn(map: ArrayLike<number>, w: number, h: number, q: Quad): number {
  const xs = q.map(p => p[0]),
    ys = q.map(p => p[1]);
  let sum = 0,
    n = 0;
  for (let y = Math.max(0, Math.floor(Math.min(...ys))); y <= Math.min(h - 1, Math.ceil(Math.max(...ys))); y++)
    for (let x = Math.max(0, Math.floor(Math.min(...xs))); x <= Math.min(w - 1, Math.ceil(Math.max(...xs))); x++) {
      let inside = true;
      for (let i = 0; i < 4 && inside; i++) {
        const a = q[i]!,
          b = q[(i + 1) % 4]!;
        if ((b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]) < -0.5 * Math.hypot(b[0] - a[0], b[1] - a[1]))
          inside = false;
      }
      if (inside) {
        sum += map[y * w + x]!;
        n++;
      }
    }
  return n ? sum / n : 0;
}

export type Picture = { data: Uint8ClampedArray | Uint8Array; width: number; height: number }; // RGBA
export const LINE_H = 48;
/** How wide a box is once it is laid flat, 48 high; one standing on end is laid down. */
export function flatWidth(q: Quad): { width: number; onEnd: boolean } {
  const w = Math.max(1, Math.hypot(q[1][0] - q[0][0], q[1][1] - q[0][1])),
    h = Math.max(1, Math.hypot(q[3][0] - q[0][0], q[3][1] - q[0][1])),
    onEnd = h / w >= 1.5;
  return { width: Math.max(1, Math.ceil(LINE_H * (onEnd ? h / w : w / h))), onEnd };
}
/** Which way a box's line runs, and how high it is. Nothing for a box on its end, or one too short to tell. */
export function slantOf(q: Quad): { tilt?: number; high?: number } {
  const dx = q[1][0] - q[0][0],
    high = Math.hypot(q[3][0] - q[0][0], q[3][1] - q[0][1]);
  if (dx < high * 1.2) return {};
  return { tilt: Math.round(((q[1][1] - q[0][1]) / dx) * 10000) / 10000, high: Math.round(high * 10) / 10 };
}
// A line's box under 24 high, as the first model saw it, is small print: some of its lines are missed and letters are
// mistaken for others. At 40 they are not. More than two and a half times larger adds nothing.
const SMALL = 24,
  GOOD = 40,
  MOST = 2.5,
  LONGEST = 2400;
/** The longest side to read a photo with small print again at, or 0 when it isn't small. */
export function largerSide(ocr: Ocr, side: number): number {
  const high = ocr.lines.flatMap(l => (l.high ? [l.high] : [])).sort((a, b) => a - b),
    long = Math.max(ocr.width, ocr.height),
    seen = (high[high.length >> 1] ?? 0) * Math.min(1, side / long);
  if (!seen || seen >= SMALL) return 0;
  return Math.round(Math.min(LONGEST, Math.min(long, side) * Math.min(MOST, GOOD / seen)));
}
/** One box laid flat into its place in a batch (blue, green, red; -1 to 1; the rest of its row stays 0). */
export function cutOut(
  pic: Picture,
  q: Quad,
  onEnd: boolean,
  into: Float32Array,
  offset: number,
  width: number,
  full: number,
) {
  const [tl, tr, , bl] = onEnd ? [q[1], q[2], q[3], q[0]] : q,
    plane = LINE_H * full,
    { data, width: W, height: H } = pic;
  const ux = (tr[0] - tl[0]) / width,
    uy = (tr[1] - tl[1]) / width,
    vx = (bl[0] - tl[0]) / LINE_H,
    vy = (bl[1] - tl[1]) / LINE_H;
  for (let y = 0; y < LINE_H; y++)
    for (let x = 0; x < width; x++) {
      const sx = Math.min(W - 1, Math.max(0, tl[0] + ux * (x + 0.5) + vx * (y + 0.5) - 0.5)),
        sy = Math.min(H - 1, Math.max(0, tl[1] + uy * (x + 0.5) + vy * (y + 0.5) - 0.5));
      const x0 = Math.floor(sx),
        y0 = Math.floor(sy),
        x1 = Math.min(W - 1, x0 + 1),
        y1 = Math.min(H - 1, y0 + 1),
        fx = sx - x0,
        fy = sy - y0;
      const a = (y0 * W + x0) * 4,
        b = (y0 * W + x1) * 4,
        c = (y1 * W + x0) * 4,
        d = (y1 * W + x1) * 4,
        at = offset + y * full + x;
      for (let k = 0; k < 3; k++)
        into[at + (2 - k) * plane] =
          ((data[a + k]! * (1 - fx) + data[b + k]! * fx) * (1 - fy) +
            (data[c + k]! * (1 - fx) + data[d + k]! * fx) * fy) /
            127.5 -
          1;
    }
}

/** The second model's answer for one line: at each step the likeliest letter, repeats and blanks left out. */
export function wordsOf(
  p: ArrayLike<number>,
  from: number,
  steps: number,
  letters: number,
  chars: string[],
): { text: string; conf: number } {
  let text = "",
    sum = 0,
    n = 0,
    last = 0;
  for (let t = 0; t < steps; t++) {
    let best = 0,
      top = -Infinity;
    const row = from + t * letters;
    for (let c = 0; c < letters; c++) {
      const v = p[row + c]!;
      if (v > top) {
        top = v;
        best = c;
      }
    }
    if (best && best !== last) {
      text += best === letters - 1 ? " " : (chars[best - 1] ?? "");
      sum += top;
      n++;
    }
    last = best;
  }
  return { text, conf: n ? sum / n : 0 };
}

/**
 * Arabic as the reader gives it, from the left as it stands in the picture, in the order it is read. Numbers and Latin
 * words run from the left in both.
 */
export const fromTheRight = (text: string) =>
  (text.match(/[\p{Nd}\p{sc=Latin} :*./%+-]+|[^]/gu) ?? []).reverse().join("");

const OF: Record<Script, RegExp> = {
  Arab: /\p{sc=Arab}/gu,
  Cyrl: /\p{sc=Cyrl}/gu,
  Deva: /\p{sc=Deva}/gu,
  Grek: /\p{sc=Grek}/gu,
  Kore: /\p{sc=Hang}/gu,
  Mlym: /\p{sc=Mlym}/gu,
  Taml: /\p{sc=Taml}/gu,
  Telu: /\p{sc=Telu}/gu,
  Thai: /\p{sc=Thai}/gu,
};
/**
 * Whether a receipt is in this script, by some of its lines as the script's reader has them: a fifth of the letters. On
 * one in English it finds hardly any, and how sure the readers are says nothing.
 */
export function inScript(script: Script, lines: string[]): boolean {
  const all = lines.join(""),
    letters = all.match(/\p{L}/gu)?.length ?? 0;
  return (all.match(OF[script])?.length ?? 0) * 5 > letters && letters > 0;
}
