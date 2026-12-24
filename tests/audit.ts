// One screen against WCAG 2.2 AA, as far as a program can judge it: axe in light and dark, then the text set wider
// (1.4.12), then each control by Tab: it shows that it has the focus (2.4.7), and nothing covers it (2.4.11).
import fs from "node:fs";
import { createRequire } from "node:module";
import type { Page } from "puppeteer-core";

const AXE = fs.readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
type Check = (name: string, ok: boolean, extra?: string) => void;

export async function audit(p: Page, where: string, check: Check) {
  await p.evaluate("globalThis.__name = f => f"); // what the test runner puts in functions, and the page doesn't have
  for (const mode of ["light", "dark"]) {
    await p.emulateMediaFeatures([{ name: "prefers-color-scheme", value: mode }]);
    await sleep(250);
    await p.evaluate(AXE);
    const found = await p.evaluate(async () =>
      (
        await (window as any).axe.run(document, {
          runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"],
          rules: { "label-content-name-mismatch": { enabled: true } }, // 2.5.3, off by itself
        })
      ).violations.map(
        (v: any) =>
          `      ${v.impact} ${v.id}: ${v.help}\n${v.nodes
            .slice(0, 4)
            .map(
              (n: any) =>
                `        ${n.target.join(" ")}  ${(n.any[0]?.message ?? n.failureSummary ?? "").slice(0, 170)}`,
            )
            .join("\n")}${v.nodes.length > 4 ? `\n        and ${v.nodes.length - 4} more` : ""}`,
      ),
    );
    check(`${where}, ${mode}`, found.length === 0, found.join("\n"));
  }
  const cut = await p.evaluate(() => {
    const hidden = () =>
      [...document.querySelectorAll<HTMLElement>("body *")].filter(
        e =>
          e.offsetParent &&
          !e.closest(".visually-hidden, svg") &&
          /hidden|clip/.test(getComputedStyle(e).overflowX + getComputedStyle(e).overflowY) &&
          (e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1) &&
          [...e.childNodes].some(n => n.nodeType === 3 && n.textContent!.trim()),
      );
    const before = new Set(hidden()),
      wide = new CSSStyleSheet(); // a style element would be refused by the built app's own rules
    wide.replaceSync(
      "* { line-height: 1.5 !important; letter-spacing: 0.12em !important; word-spacing: 0.16em !important; } p { margin-bottom: 2em !important; }",
    );
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, wide];
    const out = hidden()
      .filter(e => !before.has(e))
      .map(e => `      cut off: ${e.className} "${e.textContent!.trim().slice(0, 40)}"`);
    if (document.documentElement.scrollWidth > innerWidth + 1) out.push("      the page is wider than the screen");
    document.adoptedStyleSheets = document.adoptedStyleSheets.filter(s => s !== wide);
    return out;
  });
  check(`${where}, with the text set wider`, cut.length === 0, cut.join("\n"));

  // What had the focus gets it back at the end.
  const had = await p.evaluateHandle(() => document.activeElement);
  await p.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  const bad: string[] = [],
    seen = new Set<string>();
  for (let i = 0; i < 80; i++) {
    await p.keyboard.press("Tab");
    const at = await p.evaluate(() => {
      const e = document.activeElement as HTMLElement | null;
      if (!e || e === document.body) return null;
      const r = e.getBoundingClientRect(),
        s = getComputedStyle(e),
        points = [0.5, 0.1, 0.9].flatMap(x => [0.5, 0.1, 0.9].map(y => [r.x + r.width * x, r.y + r.height * y])),
        there = points.map(([x, y]) => document.elementFromPoint(x!, y!));
      return {
        name: `${(e.getAttribute("aria-label") ?? e.textContent ?? "").trim().slice(0, 40)} (${e.tagName.toLowerCase()} at ${Math.round(r.y)})`,
        seen: there.some(h => h && (e.contains(h) || (h.contains(e) && !!h.closest("label")))),
        ring: (s.outlineStyle !== "none" && parseFloat(s.outlineWidth) >= 1) || s.boxShadow !== "none",
      };
    });
    if (!at || seen.has(at.name)) break;
    seen.add(at.name);
    if (!at.seen) bad.push(`      covered: ${at.name}`);
    if (!at.ring) bad.push(`      doesn't show the focus: ${at.name}`);
  }
  check(`${where}, by Tab: what has the focus shows it, and is in view`, bad.length === 0, bad.join("\n"));
  await p.evaluate(e => {
    (document.activeElement as HTMLElement | null)?.blur();
    if (e && e !== document.body) (e as HTMLElement).focus();
  }, had);
}
