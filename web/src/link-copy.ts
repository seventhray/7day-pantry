// Holding a link copies it, in the Android app. Its window (a WebView) has no menu for links, as a browser's has.
import { offerUndo } from "./store.ts";
import { t } from "./words.ts";

/** The app's own window, a WebView. Other apps that open links in one put their name at the end (Reddit, Facebook). */
export const inAndroidApp = /; wv\).* Safari\/[\d.]+$/.test(navigator.userAgent);

export function copyLinks() {
  if (!inAndroidApp) return;
  document.addEventListener("contextmenu", e => {
    const link = (e.target as Element | null)?.closest?.<HTMLAnchorElement>("a[href]");
    if (!link || !/^https?:/.test(link.href) || link.origin === location.origin) return;
    e.preventDefault();
    void navigator.clipboard?.writeText(link.href).then(
      () => {
        // From Android 13 on the system shows what was copied
        if (Number(/Android (\d+)/.exec(navigator.userAgent)?.[1] ?? 0) < 13) offerUndo(t("Link copied"), null);
      },
      () => offerUndo(t("Couldn't copy the link. Try again."), null),
    );
  });
}
