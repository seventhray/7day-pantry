// The cooking timers over the bottom bar, on every tab, and the times in a recipe that start them (timers.ts).
import { useEffect, useState } from "react";
import { aboutTime, timesIn } from "../../../shared/times.ts";
import { useWakeLock } from "../hooks.ts";
import * as S from "../store.ts";
import { loadTheme } from "../theme.ts";
import * as T from "../timers.ts";
import { CloseIcon, PauseIcon, PlayIcon, TimerIcon } from "./icons.tsx";

/** The screen stays on for a timer that ends within this time: longer ones are not waited for beside the phone. */
const WAIT_MS = 4 * 3600_000;

/** 1:05:00, 12:34 or 0:07. */
function clock(ms: number) {
  const s = Math.max(0, ms) / 1000,
    two = (n: number) => String(Math.floor(n)).padStart(2, "0");
  return s >= 3600
    ? `${Math.floor(s / 3600)}:${two((s % 3600) / 60)}:${two(s % 60)}`
    : `${Math.floor(s / 60)}:${two(s % 60)}`;
}

export function Timers({ onOpen }: { onOpen: (recipeUid: string) => void }) {
  const all = T.useTimers(),
    [, tick] = useState(0),
    now = Date.now(),
    going = all.some(t => t.ends);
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
  useWakeLock(loadTheme().screen === "yes" && all.some(t => t.ends > now && t.ends - now < WAIT_MS));
  return (
    // Always there, so that the bars around it hear when it gets taller (useBars in hooks.ts).
    <div className={all.some(t => T.isOver(t, now)) ? "timers over" : "timers"}>
      {!told && all.length > 0 && <p className="timer-note">Timers ring only while the app is open on the screen.</p>}
      {all.map(t => {
        const over = T.isOver(t, now);
        return (
          <div
            key={t.id}
            id={`timer ${t.id}`}
            className={over ? "timer over" : "timer"}
            role="group"
            aria-label={`Timer: ${t.label}`}
          >
            <button
              className="timer-open"
              aria-label={`Open recipe: ${t.label}`}
              onClick={() => {
                onOpen(t.recipe);
                setTimeout(() => document.getElementById(`time ${t.id}`)?.scrollIntoView({ block: "center" }), 100);
              }}
            />
            <span className="timer-what">{t.label}</span>
            <b role="timer">
              {over ? `+${clock(now - t.ends)}` : clock(Math.ceil((t.ends ? t.ends - now : t.left) / 1000) * 1000)}
            </b>
            {over ? (
              <>
                <span className="visually-hidden" role="alert">
                  Time is up: {t.label}
                </span>
                <button className="timer-do" onClick={() => T.oneMoreMinute(t)}>
                  +1 min
                </button>
                <button className="timer-do" onClick={() => T.stopTimer(t)}>
                  Stop
                </button>
              </>
            ) : (
              <>
                <button
                  className="timer-do"
                  onClick={() => (t.ends ? T.pauseTimer(t) : T.resumeTimer(t))}
                  aria-label={t.ends ? "Pause timer" : "Resume timer"}
                >
                  {t.ends ? <PauseIcon size={20} /> : <PlayIcon size={20} />}
                </button>
                <button className="timer-do" onClick={() => T.stopTimer(t)} aria-label="Cancel timer">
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
  timesIn(text).forEach((t, i) => {
    const id = `${recipe} ${place}.${i}`,
      mine = all.find(x => x.id === id);
    parts.push(
      text.slice(from, t.at),
      <button
        key={i}
        id={`time ${id}`}
        className={mine ? "time on" : "time"}
        onClick={() => {
          if (!mine || T.isOver(mine)) T.startTimer({ id, recipe, label: aboutTime(text, t), ms: t.ms });
          else if (!mine.ends) T.resumeTimer(mine);
          else if (!matchMedia("(prefers-reduced-motion: reduce)").matches)
            document
              .getElementById(`timer ${id}`)
              ?.animate([{ transform: "none" }, { transform: "scale(1.04)" }, { transform: "none" }], 250);
        }}
      >
        <TimerIcon size={14} />
        {text.slice(t.at, t.end)}
        <span className="visually-hidden">, start timer</span>
      </button>,
    );
    from = t.end;
  });
  return (
    <>
      {parts}
      {text.slice(from)}
    </>
  );
}
