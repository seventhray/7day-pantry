// What shows when a screen can't be drawn, instead of a blank page.
import { Component, useState, type ReactNode } from "react";
import { mayReport, report, setMayReport } from "../crash.ts";
import { t } from "../words.ts";

export class Safe extends Component<{ children: ReactNode }, { broke: boolean }> {
  override state = { broke: false };
  static getDerivedStateFromError() {
    return { broke: true };
  }
  override componentDidCatch(e: unknown) {
    report("screen", e);
  }
  override render() {
    return this.state.broke ? <Broke /> : this.props.children;
  }
}
function Broke() {
  const [may, setMay] = useState(mayReport);
  const answer = (on: boolean) => {
    setMayReport(on);
    setMay(on ? "yes" : "no");
  };
  // Opened on the list again, in case it is the tab that breaks.
  const again = () => {
    try {
      localStorage.setItem("list.tab", JSON.stringify("list"));
    } catch {
      /* as it was */
    }
    location.reload();
  };
  return (
    <main className="list broke">
      <div role="alert">
        <h1 className="page-title">{t("Something went wrong")}</h1>
        <p>{t("Changes made on this device are saved.")}</p>
      </div>
      <button className="primary" onClick={again}>
        {t("Reload")}
      </button>
      {may === "" && (
        <>
          <p className="muted">{t("Send error reports? They exclude your account and household IDs.")}</p>
          <div className="inline">
            <button className="plain" onClick={() => answer(true)}>
              {t("Allow")}
            </button>
            <button className="plain" onClick={() => answer(false)}>
              {t("No")}
            </button>
          </div>
        </>
      )}
      {may === "yes" && (
        <p className="muted" role="status">
          {t("A report is sent automatically.")}
        </p>
      )}
    </main>
  );
}
