// Putting a recipe on a day.
import { dayKey, addDays, dayName } from "../days.ts";
import * as S from "../store.ts";

/** The next seven days, as chips, for planning a recipe from its page. */
export function PlanPicker({ recipe, onDone }: { recipe: S.Recipe; onDone: (said: string) => void }) {
  const days = Array.from({ length: 7 }, (_, i) => dayKey(addDays(new Date(), i)));
  return (
    <div className="chipwrap plan-days" role="group" aria-label="Plan for which day">
      {days.map(k => (
        <button
          key={k}
          className="chip"
          onClick={() => {
            S.putMeal({ day: k, recipeUid: recipe.uid, text: recipe.name });
            onDone(`Planned for ${dayName(k).replace(/^(Today|Tomorrow)$/, s => s.toLowerCase())}.`);
          }}
        >
          {dayName(k)}
        </button>
      ))}
    </div>
  );
}
