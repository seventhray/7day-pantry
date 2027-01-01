import type { Procedure, Reducer, TableDef } from "./local-db.ts";
export const tables: Record<string, TableDef>;
export const ping: Reducer;
/** Someone is out: lists shared with nobody else go with them. */
export const leaveLists: (ctx: unknown, householdId: bigint, account: string) => void;
export const recipeTexts: Procedure;
export const itemHistory: Procedure;
