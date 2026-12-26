# How 7daypantry.com is run

Kept here as an example. `npm start` and the container need none of it.

SpacetimeDB on 127.0.0.1:3030, the gateway on 127.0.0.1:4290, the receipt reader in a container (`ocr/`), and a Cloudflare tunnel in
front. Each is a systemd unit in this folder, linked from `~/.config/systemd/user`. The settings are in `live.env`, for the gateway and
for the scripts. The tunnel's are in `shopping.yml`, which is not in the public copy. `~/.cloudflared/7day-pantry.json` is a link to the
tunnel's key, and `scripts/deploy.sh` makes it.

The units of the gateway, the database and the tunnel shut them in. Each sees the few files it works with and nothing else of the
computer's files and programs. The gateway writes only error reports, the database only its data, and the tunnel nothing. `npm run
test:confined` tries all three under the same rules.

    scripts/deploy.sh               # pull, build everything, then the database, the app and the gateway at once
    scripts/rollback.sh             # back to the app and gateway before the last deploy; the data stays
    scripts/backup.sh               # a copy of the database and its keys; the timer makes one every night
    scripts/restore-test.sh         # starts a server from the newest copy; every week
    scripts/clean-history.sh        # the database anew, without the history of what was deleted; every month
    scripts/feedback.sh             # what people have sent
    scripts/errors.ts               # the error reports
    scripts/usage.ts                # today's totals; shopping-usage.service has them as a page

More than one server for the same app needs a license from Clockwork Labs, as SpacetimeDB's own license allows one in production.
