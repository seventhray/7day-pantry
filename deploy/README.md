# How 7daypantry.com is run

Kept here as an example. `npm start` and the container need none of it.

SpacetimeDB on 127.0.0.1:3030, the gateway on 127.0.0.1:4290, the receipt reader in a container (`ocr/`), and a Cloudflare tunnel in
front. Each is a systemd unit in this folder, linked from `~/.config/systemd/user`. The settings are in `live.env`, for the gateway and
for the scripts.

The gateway is what the internet talks to, so its unit shuts it in: it reads this project and the few files it needs, writes only error
reports, and sees nothing else of the computer's files and programs. `npm run test:confined` tries it under the same rules.

    scripts/deploy.sh               # pull, build everything, then the database, the app and the gateway at once
    scripts/rollback.sh             # back to the app and gateway before the last deploy; the data stays
    scripts/backup.sh               # a copy of the database and its keys; the timer makes one every night
    scripts/restore-test.sh         # starts a server from the newest copy; every week
    scripts/clean-history.sh        # the database anew, without the history of what was deleted; every month
    scripts/feedback.sh             # what people have sent
    scripts/errors.ts               # the error reports

More than one server for the same app needs a license from Clockwork Labs, as SpacetimeDB's own license allows one in production.
