# A server of your own

One program serves the app and keeps the data: a gateway, and a SpacetimeDB database behind it. It needs about 500 MB of memory and 1 GB
of disk.

## Start it

With Docker (Compose 2.24 or newer) or Podman (with `podman compose` or podman-compose):

    git clone https://github.com/seventhray/7day-pantry
    cd 7day-pantry
    docker compose up -d

Without containers, on Linux or a Mac with Node.js 22.18 or newer:

    npm run setup                   # the packages, SpacetimeDB and the build
    npm start                       # runs until you stop it

Setup downloads packages, SpacetimeDB and the models that read receipts, so it needs the internet. Then open http://localhost:4290 and start a household.

## Let other devices in

Browsers let the app work on http://localhost and on https addresses, and nowhere else. Put a proxy or a tunnel in front that adds https
and passes everything to 127.0.0.1:4290, WebSockets included. With Caddy this is all of it:

    pantry.example.com {
        reverse_proxy 127.0.0.1:4290
    }

Then set two things, below: `LIST_SITE`, the address, and `LIST_IP_HEADER`, without which the limits on misuse don't work.

A household belongs to the address it was started at. Pick one before others join.

Anyone who can open the address can start a household of their own on the server. They can't see yours. To keep strangers out, let the
proxy ask for a password, or put the server in a private network such as a VPN.

A household that nobody opens is deleted, on your server too: after 12 months, or after 30 days if it has one member, 5 or fewer changes
and 8 KB or less of data. It goes 7 days after that, unless a member opens the app in those days. The privacy page says it in full.

## Settings

Copy `.env.example` to `.env` and change what you need. The file says what each one is. All of them are optional.

A change counts from the next start: `docker compose up -d`, or stop `npm start` and run it again.

**A privacy page of your own.** In the container the file has to be let in. Put it beside `compose.yaml`, set
`LIST_PRIVACY=/privacy.html` in `.env`, and make a file `compose.override.yaml`:

    services:
      pantry:
        volumes: ["./privacy.html:/privacy.html:ro,Z"]

**Extras.** The app hides what the server doesn't have. Most devices read receipts themselves, and need nothing here for it.

- `search`: finds products at a store, with a SearXNG. It asks search engines on the internet.
- `receipts`: reads receipts on the server, for older devices. The first start takes some minutes, and it needs up to 2 GB of memory.

With containers, put `COMPOSE_PROFILES=search,receipts` in `.env`, or one of the two, and run `docker compose up -d`. Without containers, run
the services yourself and set `LIST_SEARXNG` and `LIST_OCR`.

To turn one off, take it out of that line. Then run `docker compose --profile "*" down` and `docker compose up -d`. The data stays.

Product names for receipts are better with a list of products. Run `node scripts/product-numbers.ts` in a copy of this repository, with
Node 24 and `unzip`. It downloads about 2 GB from the USDA and Open Food Facts and puts about 110 MB in `.tools/products`. For containers, let
that folder in as for the privacy page and name it in `LIST_PRODUCTS`. Without the list the app uses the smaller list of words that comes with
it.

With `LIST_UPCITEMDB=1` the server also looks up product numbers that aren't in that list, at upcitemdb.com. It asks about two numbers every
15 minutes, which stays below the 100 free requests a day, and keeps the answers in `numbers.json` beside `names.json`. It sends the product
number and nothing about a household. Read their terms first: https://www.upcitemdb.com/terms. Say on your privacy page that you use it.

**How many use it.** Set `LIST_USAGE_FROM` to a day ahead, such as `2027-01-31`. From that day on, http://127.0.0.1:4295 has a page with how
many households, members and devices there are and how many were active. Its Server view shows the requests the server
handled, processing times, the load on the computer, storage and estimated costs. For the costs, set the watts your computer uses in `.env`.
The page has no names or ID numbers. The app tells everyone who
was there before. The page has no password, so keep it off the internet.

Importing a picture of a list or a recipe needs a language model that sees pictures, which takes a graphics card. Run one with an
OpenAI-style API, such as llama.cpp or Ollama, and set `LIST_LLM` and `LIST_LLM_MODEL`. The model then also checks the names people correct
on receipts, before other households get them.

## Backups

Everything is in one folder: `.data/server`, or the container's `data` volume. It holds the database and the keys that sign people's
sign-ins. The two belong together: without the keys, every device is signed out.

What households wrote is encrypted in it. The keys are not, so keep a backup where only you can read it, and outside this folder.

    umask 077
    docker compose stop
    docker compose run --rm -T pantry tar -c -C /data . > ~/pantry-backup.tar
    docker compose start

Without containers: stop `npm start`, then `tar -c -C .data/server . > ~/pantry-backup.tar`, and start it again.

A backup nobody has tried is a guess. Put one back now and then, on another computer.

### Put one back

Into an empty volume, before the first `docker compose up` on that computer:

    docker compose run --rm -T pantry tar -x -C /data < ~/pantry-backup.tar
    docker compose up -d

Without containers: `mkdir -p .data/server`, then `tar -x -C .data/server < ~/pantry-backup.tar`, and `npm start`.

People's devices send what the backup lacks as they connect. Whoever joined a household after it was made has to be invited again.

## Updates

`CHANGELOG.md` says what is new in each version, and what to do before the update. Make a backup first. Then:

    git pull
    docker compose up -d --build    # or: npm run setup && npm start

The data stays. A device that is still on the version before may ask to be restarted.

**Containers set up before December 25, 2026, in a folder that isn't called `7day-pantry`.** The data volume had the folder's name in its
own, such as `pantry_data`. It is now called `7day-pantry_data`, so after the update the server would start with nothing in it. Before you
update, put the folder's name in `.env`, in lowercase, and it goes on with the volume it had:

    COMPOSE_PROJECT_NAME=pantry

`docker volume ls` shows the names. If you have updated already, the old volume is still there: add that line, then run
`docker compose up -d`.

There is no way back to an older version with the newer version's data. For that, put back the backup from before the update.

## When it doesn't start

`docker compose logs`, or what `npm start` prints, says why.

- **"The database is missing"**: the folder has keys or a note of an earlier start, and no database. Something moved it, or the disk with
  it isn't there. The server doesn't start with an empty one in its place, as every device would think its household is gone. Put the
  database back. To start over with nothing, empty the folder it names.
- **"The server's keys are missing"**: put them back from the same backup as the database.
- **"The database refused this version of the app"**: often an older version on a newer version's data.
- **"Something is running on port 3031 already"**: another copy is running, or one that was killed left its database behind. Stop that
  first (`LIST_DB_PORT` changes the port).
- **It starts empty, and it shouldn't:** a wholly empty folder or volume looks just like a first start. Check that the right disk or
  volume is there. `docker volume ls` shows `7day-pantry_data`.
- **Other devices stay on "Connecting"**: the proxy doesn't pass WebSockets on.
