import { Fragment, type ReactNode } from "react";
import { parts, put as own } from "../words.ts";

const shown = (x: ReactNode) => (typeof x === "string" || typeof x === "number" ? own(x) : x);
/** A text with parts of the page in it: rich("Tap {copy} below.", { copy: <b>{t("Copy")}</b> }). */
export const rich = (english: string, put: Record<string, ReactNode>) => (
  <>
    {parts(english).map((p, i) => (
      <Fragment key={i}>{i % 2 ? shown(put[p]) : p}</Fragment>
    ))}
  </>
);
