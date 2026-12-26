// The Android app's closed test, offered in the browser on Android.
import { has } from "./extras.ts";
import { inAndroidApp } from "./link-copy.ts";
import * as S from "./store.ts";

/**
 * The group whose members may join the Play app's closed test. Its About page: the group's first page tells an outsider
 * that they have no permission.
 */
export const BETA_GROUP = "https://groups.google.com/g/7day-pantry-closed-testing/about";

/**
 * Where a member of the group becomes a tester and gets the app. Google shows it to members only, so the group comes
 * first.
 */
export const BETA_JOIN = "https://play.google.com/apps/testing/com.sevendaypantry.app";

// Android says which app opened a page. The Play app kept its storage in the browser's up to its version 1.0.1, so
// once that has run, the browser on that device doesn't offer it either. Since then it has a window of its own.
if (document.referrer.startsWith("android-app://com.sevendaypantry.app")) S.noteHint("play");

export const offersBeta = has("android") && /Android/.test(navigator.userAgent) && !inAndroidApp && !S.hintSeen("play");
