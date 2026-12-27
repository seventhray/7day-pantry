// Days of the meal plan.
import { useState, useEffect } from "react";
import { weekday } from "./locale.ts";
import { t } from "./words.ts";

/** A local calendar day as YYYY-MM-DD. */
export const dayKey = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export const addDays = (d: Date, n: number) => {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
};

/** Today's date. It moves on at midnight, and when the app comes back after one. */
export function useToday() {
  const [day, setDay] = useState(() => dayKey(new Date()));
  useEffect(() => {
    const look = () => setDay(dayKey(new Date())),
      t = setInterval(look, 30_000);
    document.addEventListener("visibilitychange", look);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", look);
    };
  }, []);
  return day;
}

/** "Today", "Tomorrow", else "Wednesday". */
export function dayName(key: string) {
  const today = dayKey(new Date()),
    tomorrow = dayKey(addDays(new Date(), 1));
  if (key === today) return t("Today");
  if (key === tomorrow) return t("Tomorrow");
  const [y, m, d] = key.split("-").map(Number);
  return weekday(new Date(y, m - 1, d));
}
