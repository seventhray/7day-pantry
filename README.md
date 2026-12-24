# 7day Pantry

A shared grocery list, recipe box and meal planner for a household. It is live on every device, works offline, and is end-to-end
encrypted: the server stores a household's data and can't read it. It is a web app on SpacetimeDB. DESIGN.md says how it is made, and
docs/ENCRYPTION.md what the encryption promises.

## Run your own server

    git clone https://github.com/seventhray/7day-pantry
    cd 7day-pantry

With Docker or Podman:

    docker compose up -d

Without, on Linux or a Mac with Node.js 22.18 or newer:

    npm run setup                   # the packages, SpacetimeDB and the build; again after an update
    npm start

Then open http://localhost:4290 and start a household.

Other devices need https: browsers don't let the app work on a plain http address. Put a proxy or a tunnel in front that adds https and
passes everything to 127.0.0.1:4290, WebSockets included. With Caddy this is all of it:

    pantry.example.com {
        reverse_proxy 127.0.0.1:4290
    }

Then copy `.env.example` to `.env` and set `LIST_SITE` and `LIST_IP_HEADER`. Anyone who can open the address can start a household of
their own on the server. They don't see yours.

Everything the server keeps is in one folder, `.data/server`, or in the container's `data` volume. For a backup, stop the server, copy the
folder and start it again. Keep the keys and the database together: without the keys, every device is signed out. With the container:

    docker compose stop
    docker compose run --rm -T pantry tar -c -C /data . > backup.tar
    docker compose start

To put a backup back into an empty volume, before the first `docker compose up`:

    docker compose run --rm -T pantry tar -x -C /data < backup.tar

To update, pull the new version, then:

    docker compose up -d --build    # or: npm run setup && npm start

Product search, reading pictures, and reading receipts on the server need services of their own. `.env.example` lists them. The app hides
what the server doesn't have.

## Development

    npm run setup
    npm run dev                     # the app on http://localhost:4280, with a database and a gateway of its own

After a change in `server/`, run `npm run publish:dev`, and `npm run generate` if tables or reducers changed. The generated files in
`web/src/module_bindings` are kept in Git.

    npm run typecheck
    scripts/test-lanes.sh           # every test, side by side; needs npm run dev, and Chromium (CHROMIUM=<path> if it is elsewhere)

Code is formatted with `npm run format`. Where things are:

    web/src/screens     the app's screens and sheets, a file each; what they share is in web/src
    web/src/store.ts    what the screens show, and every change they make
    shared              the rules both sides use: home.ts is the household as a device keeps it
    server/src          the database's module
    gateway             the web server in front of the database: files, limits, product search, reading pictures and receipts
    scripts             setting up, starting, testing, and looking after a server
    ocr, android        the receipt reader for a server, and the Android app
    deploy              the setup of 7daypantry.com
    DESIGN.md, docs     why it works the way it does

Some of the suites by themselves:

    npm run test:unit               # the add box's parser
    npm run test:server             # several phones against the development database
    npm run test:ui                 # two phones in Chromium; screenshots in tests/screens
    npm run test:home               # the rules on a phone against the real server, over random changes; a fixed log's outcome
    npm run test:keeper             # encrypted households between phones: snapshots, new keys, recovery, a server that lost data or lies
    npm run test:late               # the same with the server's news 2.5 seconds late, as on a weak signal
    npm run test:sealed             # the same on the screen, and moving a readable household over
    npm run test:leak               # everything phones send and the server stores, searched for words that must not be there
    npm run test:own                # a server started with npm start and nothing set
    npm run test:left               # signing out where storage fails or the app is closed halfway
    npm run test:full               # a household with no room left
    npm run test:box                # what an import leaves out, bad links, Export
    npm run test:rollback           # scripts/rollback.sh and the nightly alert, with stand-ins in a temporary folder
    npm run test:fresh              # a new database in the place of the old one: phones go on, and the old words are gone

The app starts encrypted households (docs/ENCRYPTION.md). A readable one, as they were before, for testing: `http://localhost:4280/?readable`,
or a build with `VITE_READABLE=1`.

## Taking part

Bugs and ideas are welcome as issues. For a larger change, open an issue first, so that the work isn't done for nothing. A change comes
with a test, and `npm run format:check`, `npm run typecheck` and the suites it touches pass. DESIGN.md has what a change to the rules has
to keep to.

What you send in is under this project's license. You also agree that the project may offer the app, with your change in it, in app stores
under their terms, which can conflict with that license.

Report security problems in private: SECURITY.md.

## License

The code is under the GNU Affero General Public License, version 3 (LICENSE). Whoever runs a changed version for others has to offer them
its source: put its address in `repository` in `package.json`, and About and /licenses link to it.

The name and the logo are not under that license: docs/NAME-AND-LOGO.md.

SpacetimeDB, which `npm run setup` downloads, is under a license of its own. It allows one server in production for an app, and no
offering of the database itself as a service.
