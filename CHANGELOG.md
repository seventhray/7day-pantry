# Changes

The newest version is at the top. About, in the app's More menu, shows which one you have.

The first number goes up when people who run a server have to do something by hand. The second goes up for something new, and the third for
fixes only. The Android app has a number of its own, as it shows whatever version the server has.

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
