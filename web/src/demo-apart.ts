// The demo household at /demo: made-up lists, recipes and meals, for anyone who wants to look, and for app store
// reviewers, who can't start a household. It is in this page alone. main.tsx loads this file before every other, as
// from here on the page's storage and its way to the server are not the real ones: a household on the same device must
// not notice a demo opened beside it, and the server hears nothing of it.
export const DEMO = typeof location !== "undefined" && /^\/demo\/?$/.test(location.pathname);
export const NOT_HERE = "Not available in the demo.";

/** Storage that is gone with the page. */
function memory(): Storage {
  const m = new Map<string, string>();
  return {
    get length() {
      return m.size;
    },
    key: i => [...m.keys()][i] ?? null,
    getItem: k => m.get(String(k)) ?? null,
    setItem: (k, v) => {
      m.set(String(k), String(v));
    },
    removeItem: k => {
      m.delete(String(k));
    },
    clear: () => {
      m.clear();
    },
  };
}
if (DEMO) {
  const real = window.fetch.bind(window),
    put = (name: string, value: unknown) => Object.defineProperty(window, name, { value, configurable: true });
  const local = memory();
  put("localStorage", local);
  put("sessionStorage", memory());
  // Whoever needs these says so at once instead of using the real ones: the demo brings its own (demoDisk, demoHome),
  // and has no other tab.
  put("indexedDB", undefined);
  put("BroadcastChannel", undefined);
  put("WebSocket", undefined);
  // The app's own files, and nothing that is an answer of the server.
  put("fetch", (what: RequestInfo | URL, how?: RequestInit) => {
    const url = new URL(what instanceof Request ? what.url : String(what), location.href);
    return url.origin === location.origin &&
      !url.pathname.startsWith("/api/") &&
      !url.pathname.startsWith("/v1") &&
      (how?.method ?? "GET") === "GET"
      ? real(what, how)
      : Promise.resolve(
          new Response(JSON.stringify({ error: NOT_HERE }), {
            status: 403,
            headers: { "content-type": "application/json" },
          }),
        );
  });
  // A browser that keeps its own storage in place after all gets no demo.
  if (window.localStorage !== local || window.indexedDB) {
    location.replace("/");
    throw new Error("no demo in this browser");
  }
}
