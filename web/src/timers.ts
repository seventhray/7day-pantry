// Cooking timers: started from a time in a recipe's directions, shown over every tab (screens/Timers.tsx). They are
// this device's own and go nowhere else. What is kept is when a timer ends, so it is right after the app was closed. It
// can ring only while the app is open: a phone stops an app that isn't on the screen.
import { useSyncExternalStore } from "react";
import { bump, load, save } from "./store/base.ts";

export type Timer = {
  /** The recipe, and the time's place in it: a tap on the same time finds its timer. */ id: string;
  recipe: string;
  label: string;
  ms: number;
  /** When it ends; 0 while it is paused. */ ends: number;
  /** What was left when it was paused. */ left: number;
};

export const TIMERS_KEY = "list.timers";
const RING_MS = 2 * 60_000, // then it is quiet, and still says that it is over
  GONE_MS = 12 * 3600_000; // over for that long, it is forgotten

let all: Timer[] | undefined, // read when first asked for
  next: ReturnType<typeof setTimeout> | undefined;
const watching = new Set<() => void>();

const kept = () => load<Timer[]>(TIMERS_KEY, []).filter(t => !t.ends || Date.now() - t.ends < GONE_MS);
export const timers = () => (all ??= kept());
export const isOver = (t: Timer, now = Date.now()) => t.ends > 0 && t.ends <= now;

function tell(now: Timer[]) {
  all = now;
  look();
  for (const f of watching) f();
}
function change(now: Timer[]) {
  save(TIMERS_KEY, now);
  tell(now);
  bump(); // for the widget on the home screen (store/widgets.ts)
}
/** Rings or stops ringing, and looks again when the next timer ends or has rung for long enough. */
function look() {
  clearTimeout(next);
  const now = Date.now(),
    ends = timers().flatMap(t => (t.ends ? [t.ends] : [])),
    then = Math.min(...ends.flatMap(e => [e, e + RING_MS]).filter(at => at > now));
  if (then < Infinity) next = setTimeout(again, then - now + 5);
  ring(ends.some(e => e <= now && now < e + RING_MS));
}
const again = () => tell([...timers()]);

const put = (t: Timer) => change(timers().map(x => (x.id === t.id ? t : x)));
export function startTimer(t: Pick<Timer, "id" | "recipe" | "label" | "ms">) {
  mayRing();
  change([...timers().filter(x => x.id !== t.id), { ...t, ends: Date.now() + t.ms, left: 0 }]);
}
export function pauseTimer(t: Timer) {
  put({ ...t, ends: 0, left: Math.max(1000, t.ends - Date.now()) });
}
export function resumeTimer(t: Timer) {
  mayRing();
  put({ ...t, ends: Date.now() + t.left, left: 0 });
}
/** A minute more, for one that is over. */
export function oneMoreMinute(t: Timer) {
  mayRing();
  put({ ...t, ends: Date.now() + 60_000, left: 0 });
}
export const stopTimer = (t: Timer) => change(timers().filter(x => x.id !== t.id));
/** The household is leaving this device (store/clear.ts), and their words with it. */
export function dropTimers() {
  tell([]);
}

function watch(f: () => void) {
  if (!watching.size) {
    addEventListener("storage", elsewhere);
    document.addEventListener("visibilitychange", back);
    document.addEventListener("click", tapped, true);
    look();
  }
  watching.add(f);
  return () => {
    watching.delete(f);
    if (watching.size) return;
    removeEventListener("storage", elsewhere);
    document.removeEventListener("visibilitychange", back);
    document.removeEventListener("click", tapped, true);
  };
}
/** Another tab of the app changed them. */
const elsewhere = (e: StorageEvent) => {
  if (e.key === TIMERS_KEY || e.key === null) tell(kept());
};
/** Back on the screen: the clock went on, and this didn't. */
const back = () => {
  if (document.visibilityState === "visible" && timers().length) again();
};
/** After a new start of the app its first tap lets the timers from before ring. */
const tapped = () => {
  if (timers().length) mayRing();
};
export const useTimers = () => useSyncExternalStore(watch, timers);

// The sound. A browser lets a page make one only after a tap, so the tap that starts a timer prepares it.
let audio: AudioContext | undefined, ringing: ReturnType<typeof setInterval> | undefined;

function mayRing() {
  try {
    if (!audio) {
      audio = new AudioContext();
      // Asleep until it is needed, or music would stop for a timer that is only running.
      void audio.resume().then(() => (ringing ? undefined : audio!.suspend()), quiet);
    } else if (ringing && audio.state !== "running") void audio.resume().catch(quiet);
  } catch {
    /* no sound here: the timer still shows */
  }
}
const quiet = () => {};
/** On an iPhone: heard with the ring switch off too, as its own timers are. */
const heard = (how: "playback" | "auto") => {
  const session = (navigator as { audioSession?: { type: string } }).audioSession;
  if (session) session.type = how;
};
function ring(on: boolean) {
  if (on === !!ringing) return;
  clearInterval(ringing);
  ringing = undefined;
  try {
    if (on) {
      heard("playback");
      void audio?.resume().catch(quiet);
      ringing = setInterval(chime, 1600);
      chime();
    } else {
      navigator.vibrate?.(0);
      void audio?.suspend().then(() => heard("auto"), quiet);
    }
  } catch {
    /* it shows, without a sound */
  }
}
/** Three short high notes. */
function chime() {
  navigator.vibrate?.([200, 120, 200]);
  if (!audio) return;
  for (let i = 0; i < 3; i++) {
    const at = audio.currentTime + 0.05 + i * 0.2,
      note = audio.createOscillator(),
      loud = audio.createGain();
    note.type = "triangle";
    note.frequency.value = i === 2 ? 1568 : 1175;
    loud.gain.setValueAtTime(0, at);
    loud.gain.linearRampToValueAtTime(0.8, at + 0.01);
    loud.gain.exponentialRampToValueAtTime(0.001, at + (i === 2 ? 0.6 : 0.18));
    note.connect(loud).connect(audio.destination);
    note.start(at);
    note.stop(at + 0.7);
  }
}
