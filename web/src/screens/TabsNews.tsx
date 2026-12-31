// Said once to devices from before Lists was the usual: that it has changed, and a way to try it.
import * as S from "../store.ts";
import { t, together } from "../words.ts";
import { Sheet } from "./Sheet.tsx";

export function TabsNews({ onClose }: { onClose: () => void }) {
  const one = S.oneTab(),
    done = () => {
      S.toldTabs();
      onClose();
    };
  return (
    <Sheet title={t("Combined list view")} onClose={done} close={one ? t("Done") : t("Not now")}>
      <p>{t("The combined list view has been reorganized and is now the default for new users.")}</p>
      <p>
        {together(
          !one && t("It puts Plan and Shop on one tab."),
          t("Tap an item's circle to check it off, or its name to edit it."),
          !one && t("You can turn it on or off in Settings."),
        )}
      </p>
      {!one && (
        <button
          className="primary"
          onClick={() => {
            S.setOneTab(true);
            S.setTab("list");
            done();
          }}
        >
          {t("Try it")}
        </button>
      )}
    </Sheet>
  );
}
