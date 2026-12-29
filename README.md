# 7day Pantry

A grocery list, recipe box and meal planner for a household. Everyone sees the same lists, they work with no signal, and they are
end-to-end encrypted: the server keeps a household's data and can't read it.

Use it at [7daypantry.com](https://7daypantry.com), look around in the [demo](https://7daypantry.com/demo), or run a server of your own.

<p>
  <img src="docs/play/screen-2-plan.png" width="240" alt="A grocery list, sorted by section, with prices">
  <img src="docs/play/screen-1-shop.png" width="240" alt="Shopping: what is still to get, and what the cart comes to">
  <img src="docs/play/screen-4-recipe.png" width="240" alt="A recipe, with its ingredients and steps">
</p>

- **Lists** by section and by store, with prices, sizes and what the trip will cost.
- **Recipes** from a link, a file of another recipe app, a picture or by hand, and a plan for the week. What a recipe needs goes onto the
  list as things to buy.
- **Receipts** read from a photo, on the device where it can.
- **Offline.** Changes made with no signal are sent when it is back.
- **English, Spanish, French, German, Italian, Brazilian Portuguese, Dutch, Polish, Turkish, Indonesian, Vietnamese, Japanese, Korean, Arabic, Hindi and Malayalam.** All but English
  are translated automatically. Corrections are welcome
  ([web/src/languages](web/src/languages)), and [docs/WRITING.md](docs/WRITING.md) says how to add a language.
- **No accounts to sign up for.** A first name, and a link or a code to invite others.

It is a web app, installed from the browser. The [encryption](docs/ENCRYPTION.md) page says what is promised and what is not, and
[DESIGN.md](DESIGN.md) how it works.

## Run your own server

With Docker (Compose 2.24 or newer) or Podman:

    git clone https://github.com/seventhray/7day-pantry
    cd 7day-pantry
    docker compose up -d

Or on Linux or a Mac, with Node.js 22.18 or newer:

    npm run setup
    npm start

Then open http://localhost:4290 and start a household. Other devices need https, and you will want backups:
[docs/SELF-HOSTING.md](docs/SELF-HOSTING.md) has both, with updates, settings and what to do when it doesn't start.

The app on Google Play opens 7daypantry.com and no other server. A server of your own is used in the browser, and can be installed from
there.

## Taking part

[CONTRIBUTING.md](CONTRIBUTING.md) has how to run it for development, where things are, and what a change needs. Report security problems
in private: [SECURITY.md](SECURITY.md).

## License

The code is under the [GNU Affero General Public License, version 3](LICENSE). Whoever runs a changed version for others has to offer
them its source: put its address in `repository` in `package.json`, and About and /licenses link to it.

The name and the logo are not under that license: [docs/NAME-AND-LOGO.md](docs/NAME-AND-LOGO.md).

The database, SpacetimeDB, is not part of this project. `npm run setup` downloads it. It is under the Business Source License, which allows
one server in production for an app, and no offering of the database itself as a service.
