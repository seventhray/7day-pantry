// Runs before the page's own code, on our own site alone: what a browser has and Android's WebView lacks. `pantryApp` is LauncherActivity.java.
(() => {
  const app = window.pantryApp;
  if (!app || window !== window.top) return;
  try { localStorage.setItem("list.hint.play", "1"); } catch { /* none */ }      // the page asks no one in the app to get the app
  Object.defineProperty(navigator, "standalone", { value: true });
  let last = 0; const waiting = new Map();
  app.onmessage = e => { const a = JSON.parse(e.data), w = waiting.get(a.id); waiting.delete(a.id); if (w) a.error ? w[1](new DOMException(a.error, a.error)) : w[0](a.value); };
  const ask = (act, more) => new Promise((ok, no) => { waiting.set(++last, [ok, no]); app.postMessage(JSON.stringify({ id: last, act, ...more })); });

  // The widgets on the home screen: the page says what they show and hears what was tapped (web/src/store/widgets.ts, Sync.java).
  window.pantryWidgets = { tell: said => ask("widgets", said) };

  // Text and links go to the share sheet. Files are saved, as below.
  navigator.canShare = d => !!d && !d.files && !!(d.text || d.url || d.title);
  navigator.share = d => navigator.canShare(d) ? ask("share", { title: d.title ?? "", text: [d.text, d.url].filter(Boolean).join("\n") }) : Promise.reject(new TypeError("nothing to share"));
  if (navigator.clipboard) { navigator.clipboard.readText = () => ask("paste"); navigator.clipboard.writeText = text => ask("copy", { text: String(text) }); }

  // A download is a click on a link to a blob, which the WebView can't follow.
  const blobs = new Map(), make = URL.createObjectURL, drop = URL.revokeObjectURL;
  URL.createObjectURL = b => { const u = make.call(URL, b); if (b instanceof Blob) blobs.set(u, b); return u; };
  URL.revokeObjectURL = u => { blobs.delete(u); drop.call(URL, u); };
  addEventListener("click", e => {
    const a = e.target instanceof Element && e.target.closest("a[download]"), b = a && blobs.get(a.href);
    if (!b) return;
    e.preventDefault();
    const r = new FileReader();
    r.onload = () => { ask("save", { name: a.download, type: b.type, data: String(r.result).split(",")[1] ?? "" }).catch(() => { /* the app has said so */ }); };
    r.readAsDataURL(b);
  }, true);

  // The bars take the page's own color, whichever theme it has.
  addEventListener("DOMContentLoaded", () => {
    const meta = document.querySelector('meta[name="theme-color"]'); if (!meta) return;
    const tell = () => app.postMessage(JSON.stringify({ act: "bar", color: meta.content }));
    new MutationObserver(tell).observe(meta, { attributes: true, attributeFilter: ["content"] }); tell();
  });
})();
