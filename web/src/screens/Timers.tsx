// The cooking timers over the bottom bar, on every tab, and the times in a recipe that start them (timers.ts).
import { useEffect, useState } from "react";
import { aboutTime, timesIn } from "../../../shared/times.ts";
import { useWakeLock } from "../hooks.ts";
import * as S from "../store.ts";
import { loadTheme } from "../theme.ts";
import * as T from "../timers.ts";
import { CloseIcon, PauseIcon, PlayIcon, TimerIcon } from "./icons.tsx";
import { Written } from "./fields.tsx";
import { figures } from "../locale.ts";
import { t } from "../words.ts";

/** The screen stays on for a timer that ends within this time: longer ones are not waited for beside the phone. */
const WAIT_MS = 4 * 3600_000;

/** 1:05:00, 12:34 or 0:07. */
function clock(ms: number) {
  const s = Math.max(0, ms) / 1000,
    two = (n: number) => String(Math.floor(n)).padStart(2, "0");
  return figures(
    s >= 3600
      ? `${Math.floor(s / 3600)}:${two((s % 3600) / 60)}:${two(s % 60)}`
      : `${Math.floor(s / 60)}:${two(s % 60)}`,
  );
}

export function Timers({ onOpen }: { onOpen: (recipeUid: string) => void }) {
  const all = T.useTimers(),
    [, tick] = useState(0),
    now = Date.now(),
    going = all.some(x => x.ends);
  useEffect(() => {
    if (!going) return;
    const i = setInterval(() => tick(n => n + 1), 250);
    return () => clearInterval(i);
  }, [going]);
  // Said with the first timers, until the app is opened anew.
  const [told] = useState(() => S.hintSeen("timers"));
  useEffect(() => {
    if (all.length) S.noteHint("timers");
  }, [all.length]);
  useWakeLock(loadTheme().screen === "yes" && all.some(x => x.ends > now && x.ends - now < WAIT_MS));
  return (
    // Always there, so that the bars around it hear when it gets taller (useBars in hooks.ts).
    <div className={all.some(x => T.isOver(x, now)) ? "timers over" : "timers"}>
      {!told && all.length > 0 && (
        <p className="timer-note">{t("Timers ring only while the app is open on the screen.")}</p>
      )}
      {all.map(x => {
        const over = T.isOver(x, now);
        return (
          <div
            key={x.id}
            id={`timer ${x.id}`}
            className={over ? "timer over" : "timer"}
            role="group"
            aria-label={t("Timer: {label}", { label: x.label })}
          >
            <button
              className="timer-open"
              aria-label={t("Open recipe: {label}", { label: x.label })}
              onClick={() => {
                onOpen(x.recipe);
                setTimeout(() => document.getElementById(`time ${x.id}`)?.scrollIntoView({ block: "center" }), 100);
              }}
            />
            <span className="timer-what">
              <Written>{x.label}</Written>
            </span>
            <b role="timer">
              {over ? `+${clock(now - x.ends)}` : clock(Math.ceil((x.ends ? x.ends - now : x.left) / 1000) * 1000)}
            </b>
            {over ? (
              <>
                <span className="visually-hidden" role="alert">
                  {t("Time is up: {label}", { label: x.label })}
                </span>
                <button className="timer-do" onClick={() => T.oneMoreMinute(x)}>
                  {t("+1 min")}
                </button>
                <button className="timer-do" onClick={() => T.stopTimer(x)}>
                  {t("Stop")}
                </button>
              </>
            ) : (
              <>
                <button
                  className="timer-do"
                  onClick={() => (x.ends ? T.pauseTimer(x) : T.resumeTimer(x))}
                  aria-label={x.ends ? t("Pause timer") : t("Resume timer")}
                >
                  {x.ends ? <PauseIcon size={20} /> : <PlayIcon size={20} />}
                </button>
                <button className="timer-do" onClick={() => T.stopTimer(x)} aria-label={t("Cancel timer")}>
                  <CloseIcon size={20} />
                </button>
              </>
            )}
          </div>
        );
      })}
    </div>
  );
}

/** A step or a note of a recipe, its times ready to tap. place: which one it is, in that recipe. */
export function WithTimes({ text, recipe, place }: { text: string; recipe: string; place: string }) {
  const all = T.useTimers(),
    parts: React.ReactNode[] = [];
  let from = 0;
  timesIn(text).forEach((x, i) => {
    const id = `${recipe} ${place}.${i}`,
      mine = all.find(x => x.id === id);
    parts.push(
      text.slice(from, x.at),
      <button
        key={i}
        id={`time ${id}`}
        className={mine ? "time on" : "time"}
        onClick={() => {
          if (!mine || T.isOver(mine)) T.startTimer({ id, recipe, label: aboutTime(text, x), ms: x.ms });
          else if (!mine.ends) T.resumeTimer(mine);
          else if (!matchMedia("(prefers-reduced-motion: reduce)").matches)
            document
              .getElementById(`timer ${id}`)
              ?.animate([{ transform: "none" }, { transform: "scale(1.04)" }, { transform: "none" }], 250);
        }}
      >
        <TimerIcon size={14} />
        {text.slice(x.at, x.end)}
        <span className="visually-hidden">, {t("start timer")}</span>
      </button>,
    );
    from = x.end;
  });
  return (
    <>
      {parts}
      {text.slice(from)}
    </>
  );
}
