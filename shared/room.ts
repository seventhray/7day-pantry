/**
 * How much of a household the server keeps, and what may go over it. The server and the devices go by the same numbers.
 */
const MB = 1024 * 1024;
// 164 recipes with everything else take 0.4 MB, 5,000 recipes about 3: twice that for the snapshot before, and room for
// the log.
export const HOME_MAX = 32 * MB;
/**
 * Small changes still go in a full household: deleting something is one too, and so is what lets a person in or out.
 */
export const SMALL_BOX = 16 * 1024,
  SMALL_MAX = HOME_MAX + 4 * MB;
/** Taking someone out, leaving and signing out. */
export const MUST_MAX = HOME_MAX + 8 * MB;
/** A snapshot is what makes room again, so it may go over all of these. */
export const SNAPSHOT_MAX = HOME_MAX + 16 * MB;
/** From here on a snapshot is made sooner. */
export const FILLING = HOME_MAX / 2;
export const NO_ROOM = "the household has no room left";
