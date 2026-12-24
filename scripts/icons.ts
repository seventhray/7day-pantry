// Every icon and the logo's own files, from the drawing in web/src/logo.ts.
//   npx tsx scripts/icons.ts
// web/public: icon.svg (rounded square, for browser tabs, the fruit all pink), icon-192.png and icon-512.png (rounded
// square), icon-180.png (full square, iOS rounds it), icon-maskable-512.png (Android crops it, to a circle or another
// shape). docs/play/icon-512.png is the full square for Google Play, which rounds it. docs/logo has the sources.
// android/: the launcher icon as a drawing, and icon-192.png for Android 7. In every icon the fruit's center is the
// icon's center.
import { fileURLToPath } from "node:url";
import { copyFileSync, writeFileSync } from "node:fs";
import puppeteer from "puppeteer-core";
import { BESIDE, CENTER, NAME, PLAIN, REACH, SHAPES, VIOLET, WHITE } from "../web/src/logo.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url)),
  SIZE = 1280;
const draw = (shapes: typeof SHAPES) =>
    shapes
      .map(
        s =>
          `<path fill="${s.fill}"${s.line ? ` stroke="${VIOLET}" stroke-width="${s.line}" stroke-linejoin="round" paint-order="stroke"` : ""} d="${s.d}"/>`,
      )
      .join(""),
  mark = draw(SHAPES);
/** `reach`: how far from the middle the drawing comes. `round`: the corners' radius. */
const icon = (reach: number, round: number, inner = mark) => {
  const k = reach / REACH,
    at = (c: number) => (SIZE / 2 - c * k).toFixed(1);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${SIZE} ${SIZE}"><title>7day Pantry</title><rect width="${SIZE}" height="${SIZE}" rx="${round}" fill="${VIOLET}"/><g transform="translate(${at(CENTER[0])} ${at(CENTER[1])}) scale(${k.toFixed(4)})">${inner}</g></svg>\n`;
};
// A launcher shows at least the middle circle of a cropped icon: 2/5 of the picture across from its center for a web
// app, 36 of 108 for an Android app. The drawing takes 96.5% of it.
const SEEN = (SIZE * 2) / 5,
  FULL = 0.965;
const square = icon(540, 0),
  rounded = icon(540, 280),
  maskable = icon(SEEN * FULL, 0);
writeFileSync(`${ROOT}web/public/icon.svg`, icon(600, 280, draw(PLAIN)));
writeFileSync(`${ROOT}docs/logo/icon-square.svg`, square);
writeFileSync(`${ROOT}docs/logo/icon-maskable.svg`, maskable);
writeFileSync(
  `${ROOT}docs/logo/wordmark.svg`,
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-157 -110 5370 1344"><title>7day Pantry</title><rect x="-157" y="-110" width="5370" height="1344" fill="${VIOLET}"/>${mark}<path fill="${WHITE}" transform="translate(${-BESIDE} 0)" d="${NAME}"/></svg>\n`,
);
{
  const k = (36 * FULL) / REACH,
    path = (d: string, more: string) => `<path android:pathData="${d}" ${more}/>`;
  writeFileSync(
    `${ROOT}android/app/src/main/res/drawable/ic_front.xml`,
    `<!-- Made by scripts/icons.ts. -->\n<vector xmlns:android="http://schemas.android.com/apk/res/android" android:width="108dp" android:height="108dp" android:viewportWidth="108" android:viewportHeight="108"><group android:scaleX="${k.toFixed(6)}" android:scaleY="${k.toFixed(6)}" android:translateX="${(54 - CENTER[0] * k).toFixed(3)}" android:translateY="${(54 - CENTER[1] * k).toFixed(3)}">${SHAPES.map(s => `${s.line ? path(s.d, `android:strokeColor="${VIOLET}" android:strokeWidth="${s.line}" android:strokeLineJoin="round"`) : ""}${path(s.d, `android:fillColor="${s.fill}"`)}`).join("")}</group></vector>\n`,
  );
}

const b = await puppeteer.launch({
  executablePath: process.env.CHROMIUM ?? "/usr/bin/chromium-browser",
  headless: true,
  args: ["--no-sandbox"],
});
try {
  const p = await b.newPage();
  for (const [svg, px, file, clear] of [
    [square, 180, "web/public/icon-180", false],
    [rounded, 192, "web/public/icon-192", true],
    [rounded, 512, "web/public/icon-512", true],
    [maskable, 512, "web/public/icon-maskable-512", false],
    [square, 512, "docs/play/icon-512", false],
  ] as const) {
    await p.setViewport({ width: px, height: px });
    await p.setContent(
      `<style>html, body { margin: 0; background: transparent } svg { display: block; width: ${px}px; height: ${px}px }</style>${svg}`,
    );
    await p.screenshot({ path: `${ROOT}${file}.png`, omitBackground: clear });
    console.log(`${file}.png`, px);
  }
  copyFileSync(`${ROOT}web/public/icon-192.png`, `${ROOT}android/app/src/main/res/mipmap-xxxhdpi/ic_launcher.png`);
} finally {
  await b.close();
}
