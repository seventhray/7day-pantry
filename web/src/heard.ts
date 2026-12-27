// What the server and the household's own rules say, for the screen. They answer in English, in a few plain words
// ("this invite has ended"): here it becomes a sentence in the language in use. Those a person can come across are listed.
import { t, w } from "./words.ts";

/** With a number in it as {n}. One that isn't listed is shown as it came. */
export const HEARD = [
  // the server's rules (server/src), and the household's on the device (shared/keeper.ts)
  w("This device is already in a household."),
  w("You are already in this household."),
  w("You have {n} devices already: remove one first."),
  w("This is your only device here."),
  w("This is your only device in the household. Leave the household instead."),
  w("This device is no longer in the household."),
  w("This version of the app is no longer supported. Close and reopen the app to update."),
  w("This recovery code was used."),
  w("This recovery code is invalid."),
  w("This invite has expired. Ask an admin for a new one."),
  w("This invite has ended."),
  w("This invite has expired."),
  w("This code has expired. Ask for a new one, or create one on your other device."),
  w("This code has expired. Create a new one on your other device."),
  w("This code has ended."),
  w("This device is not ready yet. Close and reopen the app, then try again."),
  w("That household is not letting new people join."),
  w("Someone else has joined your household. Open the invite again."),
  w("Someone became an admin by themselves: for {n} days the admins before that stay."),
  w("An admin of the household was here in the last {n} days."),
  w("Promote someone else to admin first."),
  w("A household needs an admin: promote someone else first."),
  w("Only an admin of the household can do that."),
  w("Another device is encrypting the household."),
  w("This household is encrypted already."),
  w("No new households can be created today. Try again tomorrow."),
  w("The household has reached today's limit. Its changes will sync tomorrow."),
  w("That is a lot for one day; try again tomorrow."),
  w("The household has no room left."),
  w("The household is too big."),
  w("That is too much for one change."),
  w("Feedback is at most {n} characters."),
  w("Write something first."),
  w("That is not a website address."),
  w("That search address is not one on the store's website."),
  w("A household keeps at most {n} items."),
  w("A household keeps at most {n} lists."),
  w("A household keeps at most {n} stores."),
  w("A household keeps at most {n} sections."),
  w("A household keeps at most {n} other names."),
  w("An item has at most {n} other names."),
  w("A recipe box holds at most {n} recipes."),
  w("A name is at most {n} characters."),
  w("That price is too high."),
  w("That total is too high."),
  w("The change did not come back."),
  w("It did not get through."),
  w("Changes are missing on the server."),
  // why a household stopped syncing (shared/keeper.ts)
  w("Not syncing: the server has something that is not from this household."),
  w("Not syncing: the server has an older copy of this household than the invite."),
  w("Not syncing: the server has an older copy of this household."),
  w("Not syncing: the server has another copy of this household."),
  w("Not syncing: the server's times don't add up."),
  // what became of the household (shared/out.ts)
  w("You were removed from the household."),
  w("The household was deleted."),
  w("The server deleted your household because no one opened the app for {n} days."),
  w("The server deleted your household because no one opened the app for {n} months."),
  // the gateway: imports, receipts, searches
  w("Not available on this server."),
  w("Not available in the demo."),
  w("No list or recipe found."),
  w("That isn't a link."),
  w("Recipe links must start with https://."),
  w("That link points inside a private network."),
  w("That site doesn't let tools open its pages. Copy the recipe's text and paste it, or import a screenshot."),
  w("That page has no recipe the list can read. Copy the recipe's text and paste it instead."),
  w("That page could not be read. Copy the recipe's text and paste it instead."),
  w("Couldn't read that text."),
  w("Couldn't read that file."),
  w("Couldn't read it."),
  w("This receipt took too long to read. A long receipt reads faster in two photos, top half and bottom half."),
  w("The receipt could not be read. Try a sharper, flatter photo in good light."),
  w("Took too long. Try again."),
  w("Couldn't read it. Try a sharper picture."),
  w("Took too long. Try a smaller file."),
  w("Couldn't send the receipt."),
  w("Couldn't read the receipt."),
  w("The photo is no longer available. Scan the receipt again."),
  w("Busy. Try again in a few minutes."),
  w("Several are being read already. Try again soon."),
  w("Too many this hour. Try again later."),
  w("Too many searches. Try again in a minute."),
  w("Search failed."),
] as const;

const sentence = (m: string) => `${m[0]!.toUpperCase()}${m.slice(1)}${/[.!?…]$/.test(m) ? "" : "."}`;
/** A message as it came, as a sentence in the language in use. */
export function heard(message: unknown): string {
  const m = String((message as Error)?.message ?? message);
  if (!m.trim()) return "";
  const s = sentence(m),
    n = s.match(/\d+/)?.[0];
  return n && t(s.replace(n, "{n}")) !== s.replace(n, "{n}") ? t(s.replace(n, "{n}"), { n }) : t(s);
}
