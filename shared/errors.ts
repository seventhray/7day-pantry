/**
 * What an error report says: what broke in the app and where in its code, never what a household has in it. Error
 * messages can quote what the code was working on ("Unexpected token M in Milk, eggs…"), so everything that could be
 * someone's words is taken out, on the phone before it is sent and on the server again.
 */
export type ErrorReport = {
  /**
   * error: code failed. screen: a page could not be drawn. died: the app was gone while on the screen. server: the
   * gateway's own.
   */
  kind: "error" | "screen" | "died" | "server";
  message: string;
  /** Where in the app's code, one place a line: "name file:line:column". */
  stack: string;
  version: string;
  phone: string;
  /** What the app was doing: the tab, online or not, and the last few kinds of change, by name only. */
  doing: string;
};
const KINDS = ["error", "screen", "died", "server"];
const line = (v: unknown, max: number) =>
  String(v ?? "")
    .replace(/[^\P{C}\n]/gu, " ")
    .replace(/[ \t]+/g, " ")
    .trim()
    .slice(0, max);

/**
 * Names in the app's own code a message may quote: "reading 'length'". Anything else quoted may be someone's words, and
 * goes.
 */
const OURS =
  /^(?:undefined|null|length|map|filter|find|some|every|forEach|slice|split|join|replace|includes|toLowerCase|trim|get|set|has|add|size|key|uid|name|then|call|apply|querySelector|getBoundingClientRect|scrollTop|value|style|state|items|rows|default|removeChild|insertBefore|Node)$/;
/** A message without anyone's words: quoted text, links, addresses, long numbers and codes go. */
export function plainMessage(v: unknown): string {
  const said = line(v, 2000).split("\n")[0]!;
  // What a browser says of broken JSON quotes it, in ways that change: only the start is kept.
  if (/\bJSON\b/.test(said) && !/^(?:JSON|SyntaxError)[^"'“`]*$/.test(said))
    return `${said.match(/^[A-Za-z ]{0,40}/)![0].trim()} (broken JSON)`;
  return said
    .replace(/"(?:[^"\\]|\\.)*"?|“[^”]*”?|`[^`]*`?|(?<![\p{L}\p{N}])'[^']*'?/gu, q =>
      OURS.test(q.slice(1, -1)) ? q : "…",
    )
    .replace(/\b(?:https?|wss?|blob|data):\S+/gi, "(link)")
    .replace(/\S+@\S+\.\S+/g, "(address)")
    .replace(/\b[0-9a-f]{16,}\b/gi, "(code)")
    .replace(/\d{5,}/g, "(number)")
    .slice(0, 300);
}
/** The places in our own files, from any browser's stack: no site names, no query, nothing of the message. */
export function plainStack(v: unknown): string {
  const out: string[] = [];
  for (const l of line(v, 12000).split("\n")) {
    const at = l.match(/([\w.-]+\.(?:js|ts|tsx|mjs))(?:\?[^:\s)]*)?:(\d+)(?::(\d+))?/);
    if (!at) continue;
    const name = (l.match(/^\s*at (?:async )?([\w$.<>]+) \(/) ?? l.match(/^\s*([\w$.<>/]+)@/))?.[1] ?? "";
    out.push(`${name ? `${name.slice(0, 60)} ` : ""}${at[1]}:${at[2]}${at[3] ? `:${at[3]}` : ""}`);
    if (out.length >= 15) break;
  }
  return out.join("\n");
}
/** A report as it may be kept, or null when it is none. */
export function asReport(v: unknown): ErrorReport | null {
  const r = v as Partial<ErrorReport> | null;
  if (!r || typeof r !== "object" || !KINDS.includes(String(r.kind))) return null;
  const message = plainMessage(r.message);
  if (!message) return null;
  return {
    kind: r.kind!,
    message,
    stack: plainStack(r.stack),
    version: line(r.version, 20).replace(/[^\w.-]/g, ""),
    phone: line(r.phone, 30).replace(/[^\w .-]/g, ""),
    doing: line(r.doing, 300).replace(/[^\w ,.:>-]/g, ""),
  };
}
/** Two reports of one fault: the same message from the same place, whatever the version. */
export const sameFault = (r: Pick<ErrorReport, "kind" | "message" | "stack">) =>
  `${r.kind}|${r.message.replace(/\d+/g, "#")}|${(r.stack.split("\n")[0] ?? "").replace(/-[\w-]{6,}\.js/, ".js").replace(/:\d+(?::\d+)?$/, "")}`;
