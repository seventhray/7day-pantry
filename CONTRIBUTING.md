# Taking part

Bugs and ideas are welcome as issues. For a larger change, open an issue first, so that the work isn't done for nothing.

## Run it

    npm run setup
    npm run dev                     # the app on http://localhost:4280, with a database and a gateway of its own

After a change in `server/`, run `npm run publish:dev`, and `npm run generate` if tables or reducers changed. The generated files in
`web/src/module_bindings` are kept in Git.

## Where things are

    web/src/screens     the app's screens and sheets, a file each; what they share is in web/src
    web/src/store.ts    what the screens show, and every change they make; its parts are in web/src/store, each with a line on what it does
    web/src/style.css   how it looks: the parts in web/src/style, in the order that counts
    shared              the rules both sides use: home.ts is the household as a device keeps it
    server/src          the database's module: its tables, the rules by what they are about, and what devices see
    gateway             the web server in front of the database: files, limits, product search, reading pictures and receipts
    scripts             setting up, starting, testing, and looking after a server
    ocr, android        the receipt reader for a server, and the Android app
    deploy              the setup of 7daypantry.com
    DESIGN.md, docs     why it works the way it does

## What a change needs

- A test.
- `npm run format`, and `npm run typecheck` passes.
- Text in the app is written as docs/WRITING.md says. It also says how to correct a translation or add a language.
- The suites it touches pass. All of them run on GitHub with each pull request.
- For the household's rules: what DESIGN.md says under "When you change a rule". A rule that comes out differently on two devices takes
  households apart.
- Text people read follows "How the app looks and speaks" in DESIGN.md.

What you send in is under this project's license. You also agree that the project may offer the app, with your change in it, in app
stores under their terms, which can conflict with that license.

## Tests

    scripts/test-lanes.sh           # every test, side by side, in about 6 minutes
    scripts/test-lanes.sh ui "leak crash"        # some of them: each argument runs beside the others

They need `npm run dev`, and Chromium (`CHROMIUM=<path>` if it is elsewhere). Don't change files in `web/` while they run.

    npm run test:unit               # the add box's parser, sizes, prices, receipts, imports
    npm run test:server             # several phones against the development database
    npm run test:ui                 # two phones in Chromium; screenshots in tests/screens
    npm run test:home               # the rules on a phone against the real server, over random changes; a fixed log's outcome
    npm run test:keeper             # encrypted households between phones: snapshots, new keys, recovery, a server that lost data or lies
    npm run test:sealed             # the same on the screen, and moving a readable household over
    npm run test:leak               # everything phones send and the server stores, searched for words that must not be there
    npm run test:own                # a server started with npm start: with nothing set, stopped, restored, with parts missing
    npm run test:container          # the container, and its backup; needs Docker or Podman; npm run dev isn't needed

The other suites are in `package.json`. The top of each file in `tests` says what it is for.

The app starts encrypted households. A readable one, as they were before, for testing: `http://localhost:4280/?readable`, or a build with
`VITE_READABLE=1`.

## The Android app

It is one window that opens 7daypantry.com (`android`). To try a change in it, with Java 17 and Google's command line tools
(`ANDROID_HOME`):

    android/gradle.sh assembleDebug

That one is a separate app on the device and opens `PANTRY_SITE`, or else http://localhost:4281. `scripts/android.sh` makes the one for
Google Play, and needs its key.
