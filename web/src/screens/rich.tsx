import { Fragment, type ReactNode } from "react";
import { apart, parts } from "../words.ts";

/** A text with parts of the page in it: rich("Tap {copy} below.", { copy: <b>{t("Copy")}</b> }). */
export const rich = (english: string, put: Record<string, ReactNode>) => (
  <>
    {parts(english).map((p, i) => (
      <Fragment key={i}>{i % 2 ? (typeof put[p] === "string" ? apart(put[p]) : put[p]) : p}</Fragment>
    ))}
  </>
);
