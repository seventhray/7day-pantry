import { BESIDE, NAME, SHAPES, VIOLET, WHITE } from "../logo.ts";
import { t } from "../words.ts";

/**
 * The app's name as its logo. The icons in public/ are the same drawing. It belongs on its own violet (.wordmark), in
 * every theme.
 */
export const Logo = () => (
  <svg viewBox="53 100 4950 924" role="img" aria-label={t("7day Pantry")}>
    {SHAPES.map(s => (
      <path
        key={s.d}
        fill={s.fill}
        stroke={s.line ? VIOLET : undefined}
        strokeWidth={s.line}
        strokeLinejoin="round"
        paintOrder="stroke"
        d={s.d}
      />
    ))}
    <path fill={WHITE} transform={`translate(${-BESIDE} 0)`} d={NAME} />
  </svg>
);
/** The start screens' heading. */
export const Wordmark = () => (
  <h1 className="wordmark">
    <Logo />
  </h1>
);
