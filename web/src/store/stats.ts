// How well changes get through: counts for the server to add up, nothing about whose or what.
import { noStats, type SyncStats } from "../../../shared/sync-stats.ts";
import { load, save } from "./base.ts";

const STATS_KEY = "list.syncStats";
export let stats: SyncStats = { ...noStats(), ...load<Partial<SyncStats>>(STATS_KEY, {}) };
export const madeOnline = new Map<string, number>(); // changes made with a connection: when

export const keepStats = () => {
  save(STATS_KEY, stats);
};

/** The counts so far; new ones begin at nothing. */
export function startStatsOver(): SyncStats {
  const sent = stats;
  stats = noStats();
  return sent;
}
