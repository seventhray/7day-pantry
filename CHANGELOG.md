# Changes

The newest version is at the top. About, in the app's More menu, shows which one you have.

The first number goes up when people who run a server have to do something by hand. The second goes up for something new, and the third for
fixes only. The Android app has a number of its own, as it shows whatever version the server has.

## 1.2.0, December 25, 2026

New:

- A receipt line your household has not named yet gets a readable name to check: "GV PNT BUTTR 16OZ" comes out as Peanut butter. English
  only.
- When someone corrects a name on a receipt, the printed text, product number, store and new name go to a list that all households on the
  server use. The list doesn't say who added them. The app says so before the first one is sent, and Settings turns it off.
- Corrections also teach what a store's shortened words stand for, for lines nobody has corrected.
- On a server with a language model (`LIST_LLM`), the model checks corrected names once an hour, before they go to other households.
- `node scripts/names.ts` shows the list, and takes names out.

Changed:

- A receipt line goes to the server's language model only when neither the shared list nor the device can name it. It goes without your
  account, household or item names, and only while "Suggest product names from receipts" is on in Settings. That setting stays as it is on
  your device. On devices new to the app it starts on.

Fixed:

- Closing the Android app, or opening the app in a second tab, was sometimes reported as an error. Only a page that crashed is reported now.
- Short words on a receipt that make it another product are no longer passed over: "GF BREAD" was matched to Bread, and "SF SYRUP" to Syrup.
- A store's own product numbers count at that store only. Barcodes are recognized at every store, also as Walmart prints them.
- Prices on a receipt landed on the wrong product more often than they should, above all with tilted or curled paper and small print.
- Weights printed above a product, totals printed as "T O T A L", and lines such as "Saved $0.60 off $4.09" are read correctly.
- BJ's product numbers are recognized as barcodes.
- A test of the error reports failed in the public copy.

## 1.1.0, December 24, 2026

The first version with a number.

New:

- A household that nobody opens is deleted, 7 days after 12 months are over. It is 30 days instead of 12 months for a household with one
  member, 5 or fewer changes and 8 KB or less of data. The app says so in Household, and once on the list. Restore household brings it back
  from a device that still has the data.
- The + button can be moved in Settings.
- Product search and the receipt reader for older devices can run in containers beside the app: `COMPOSE_PROFILES` in `.env`.
- Every server lets devices read receipts themselves.
- About shows the version.

Fixed:

- The receipt reader's download is tried again for over a minute when it breaks off. The app says when it couldn't be downloaded, and when
  the device has no room for it.
- A server offers the receipt reader only if it has the files of the right version.
- The database and the other services stop cleanly.

If you run a server:

- Did you set up the container before December 25, 2026, in a folder that isn't called `7day-pantry`? Then set `COMPOSE_PROJECT_NAME` before
  you update, or the server starts with an empty volume. [Updates](docs/SELF-HOSTING.md#updates) says how.
