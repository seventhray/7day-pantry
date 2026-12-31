import { DEMO } from "./demo-apart.ts"; // first: it changes what the others find (the demo household)
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { installed, isIos } from "./device.ts";
import App from "./screens/App.tsx";
import { forWidgets, openDemo, restore, settleTabs, start, startWidgets, takeInvite } from "./store.ts";
// The reader app's faces, served with the app: Inter for the interface, EB Garamond for titles and item names.
import "@fontsource-variable/inter";
import "./garamond.css";
import "./style.css";
import { applyTheme } from "./theme.ts";
import { report, watchErrors } from "./crash.ts";
import { copyLinks } from "./link-copy.ts";
import { mindTranslation } from "./translated.ts";
import { Safe } from "./screens/Crash.tsx";
import { t, wordsReady } from "./words.ts";

const quiet = forWidgets();
watchErrors(!quiet);

applyTheme();
copyLinks();
mindTranslation();

await wordsReady();
const root = createRoot(document.getElementById("root")!);
if (DEMO) {
  root.render(
    <main className="welcome">
      <p role="status">{t("Opening the demo…")}</p>
    </main>,
  );
  await openDemo().catch(e => report("error", e));
} else {
  // the saved copy and waiting changes, so the first screen already has the list
  await restore().catch(e => report("error", e));
  takeInvite(isIos && !installed());
  settleTabs();
  start(quiet);
  await startWidgets();
}
if (!quiet)
  root.render(
    <StrictMode>
      <Safe>
        <App />
      </Safe>
    </StrictMode>,
  );

// The app's files are kept on the phone (sw.ts, built to /sw.js). Not in development, where Vite serves changing files.
if (import.meta.env.PROD && "serviceWorker" in navigator)
  navigator.serviceWorker.register("/sw.js").catch(e => console.warn("no service worker", e));
