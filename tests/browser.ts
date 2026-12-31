// The browser of the suites. Its pages are of someone who has seen the tour, which would lie over everything they look
// for. Only tour.test.ts starts one without this.
import puppeteer from "puppeteer-core";

const seen = `try {
  if (!/^\\/demo\\/?$/.test(location.pathname)) {
    localStorage.setItem("list.hint.tour", "1");
    localStorage.setItem("list.tabsNews", "false");
    // Plan and Shop, which most suites go through; lists.test.ts has the one tab.
    if (!localStorage.getItem("list.tabs")) localStorage.setItem("list.tabs", '"two"');
  }
  else if (!/[?&]toured/.test(location.search))
    history.replaceState(history.state, "", location.pathname + location.search + (location.search ? "&" : "?") + "toured");
} catch {}`;

export default {
  async launch(options: Parameters<typeof puppeteer.launch>[0]) {
    const browser = await puppeteer.launch(options),
      contexts = Object.getPrototypeOf(browser.defaultBrowserContext());
    if (!contexts.toured) {
      const newPage = contexts.newPage;
      contexts.toured = true;
      contexts.newPage = async function (...how: unknown[]) {
        const p = await newPage.apply(this, how);
        await p.evaluateOnNewDocument(seen);
        return p;
      };
    }
    return browser;
  },
};
