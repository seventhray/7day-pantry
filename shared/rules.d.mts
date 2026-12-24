import type { Procedure, Reducer, TableDef } from "./local-db.ts";
export const tables: Record<string, TableDef>;
export const ping: Reducer;
export const recipeTexts: Procedure;
export const itemHistory: Procedure;
