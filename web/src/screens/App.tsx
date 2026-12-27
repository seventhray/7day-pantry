// What the app shows first: the lists, the first screen, or what is in the way.
import { DEMO } from "../demo-apart.ts";
import * as S from "../store.ts";
import { RecoveryCode } from "./Codes.tsx";
import { ListScreen } from "./ListScreen.tsx";
import { Plight, InvitedElsewhere } from "./Plight.tsx";
import { Welcome } from "./Welcome.tsx";
import { Wordmark } from "./Wordmark.tsx";
import { t } from "../words.ts";

export default function App() {
  const d = S.useList();
  if (d.going)
    return (
      <main className="welcome">
        <Wordmark />
        <p role="status">{t("Joining…")}</p>
      </main>
    );
  if (d.plight)
    return (
      <Plight
        what={d.plight}
        status={d.status}
        why={d.trouble}
        held={d.held}
        online={d.state === "online"}
        alone={d.alone}
      />
    );
  if (!d.joined)
    return <Welcome status={d.trouble || d.status} online={d.state === "online"} failed={d.state === "offline"} />;
  // Also for someone who signed in with a code: that one is used up, though the server may not have said so yet.
  if (d.welcome && d.sealed)
    return (
      <main className="welcome">
        <h1>{t("Recovery code")}</h1>
        <RecoveryCode onDone={S.passWelcome} onLater={S.passWelcome} />
      </main>
    );
  return (
    <>
      {DEMO && (
        <div className="demo-bar" role="note">
          <span>{t("This is a demo. Changes aren't saved.")}</span>
          <a href="/">{t("Exit")}</a>
        </div>
      )}
      <ListScreen />
      <InvitedElsewhere />
    </>
  );
}
