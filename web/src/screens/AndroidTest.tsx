// The way into the Android app's closed test, for someone who has no household here: on the first page and in the demo.
import { BETA_GROUP, BETA_JOIN } from "../beta.ts";
import { t } from "../words.ts";
import { rich } from "./rich.tsx";

/** Both steps at once: nobody knows here whether someone who opened the group's page has joined it. */
export function AndroidTest({ onLater }: { onLater?: () => void }) {
  return (
    <div className="hint android-test" role="note">
      <span>
        <b>{t("Help test the Android app.")}</b> {t("Use the same Google account for both steps.")}
      </span>
      <div className="inline wrap">
        <a className="plain small" href={BETA_GROUP} target="_blank" rel="noreferrer">
          {t("1. Join group")}
        </a>
        <a className="plain small" href={BETA_JOIN} target="_blank" rel="noreferrer">
          {t("2. Get app")}
        </a>
        {onLater && (
          <button className="plain small" onClick={onLater}>
            {t("Not now")}
          </button>
        )}
      </div>
    </div>
  );
}
