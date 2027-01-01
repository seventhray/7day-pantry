# How 7day Pantry works

A household shares lists, recipes and a meal plan. Every device has all of it, works with no signal, and shows a change from another
device as soon as it arrives. The server passes changes on and can't read them.

What the app is measured by is friction: few taps, no account form, no sync button, nothing to set up before the first item is on the
list.

[docs/ENCRYPTION.md](docs/ENCRYPTION.md) has the encryption, what it promises and what it does not. This document has the rest.

## The parts

```mermaid
flowchart TD
    A[Browser or Android app] --> B[Screens: web]
    B --> C[The household on this device: shared/home.ts]
    C --> D[Locked changes: shared/keeper.ts]
    D --> E[Gateway: gateway]
    E --> F[SpacetimeDB: server]
    E -. optional .-> G[Receipt reader: ocr]
    E -. optional .-> H[Product search: SearXNG]
    E -. optional .-> I[Language model]
```

- **The app** (`web`): React and Vite, installed from the browser or run in the Android app's WebView (`android`).
- **The rules** (`server/src`): what adding, merging, checking off, pricing and renaming do. They are the reducers of a
  SpacetimeDB module. For an encrypted household they run on every device, over a small database in memory (`shared/local-db.ts`), so
  there is one set of rules.
- **The database**: SpacetimeDB. It keeps each household's log of locked changes, who may read which household, and roles.
- **The gateway** (`gateway`): the only thing people's devices talk to. It serves the app and passes two of the database's addresses
  through. SpacetimeDB by itself lets anyone who reaches it create databases. The gateway also does what a browser may not: product
  searches, fetching a recipe's page, and reading pictures with a language model.
- **The receipt reader for a server** (`ocr`), for devices that can't read a receipt themselves.

The app, the rules and the gateway each import from `shared` and never from each other. `shared` imports from none of them, except for
`shared/rules.mjs`, by which devices get the rules. No files import each other in a circle. `tests/structure.test.ts` holds this.

## A change, from tap to everyone

1. The app gives the change an ID and puts it in the outbox, on the device's disk. The screen shows it at once.
2. While there is a connection the outbox sends its changes in order. The household's keeper (`shared/keeper.ts`) signs and locks them.
3. The server gives each change the household's next number and the time, and passes it on.
4. Every device applies the same changes in the same order with the same rules, and comes to the same state.
5. The outbox lets a change go once this device has applied it from the log.

### The outbox contract

What every reducer keeps to, so that sending again is always safe:

- A change carries its ID and the device's time. An ID that was applied already does nothing.
- A change to something that is gone does nothing. It never throws, as that would hold up what waits behind it.
- The newest edit wins, field by field. A device that was offline for an hour can't put old values over newer ones.
- Only real errors throw: someone who is not in the household, or a text over its limit. The outbox drops the change and says so.

### When you change a rule

- A reducer that takes a change ID may use its arguments, the state and `ctx`. A clock, a random number or the device's language would
  make devices come out differently.
- When a reducer, or a word list it uses, comes out differently than before, `RULES` in `shared/home.ts` goes up. `npm run test:home`
  fails until it does. Devices on older versions then ask to be restarted.
- Tables only ever get more columns and more tables, so that the version before still works with the database.
- Nobody can repair a household on the server. What needs mending is mended on the devices.

## On the device

- **The app opens with no signal.** The service worker (`web/src/sw.ts`) keeps the app. The last state and the outbox are in IndexedDB
  (`web/src/disk.ts`). A device without IndexedDB keeps them in local storage.
- **Several tabs** each write their own rows, and tell each other. Two of them sending one change does no harm.
- **Offline is said when it is known.** A lost connection first shows on the dot alone. The word comes once an attempt to connect has
  failed. A change with no answer for 8 seconds counts as a lost connection.
- **The list is current** is what the app has to be right about. Done shopping asks the server, waits for every change to be saved, and
  shows what is still open and what others have just added.
- **Home screen widgets** (Android only: `web/src/store/widgets.ts`, `android/`). Only the page can read the household's data, so the page
  makes what they show, and the Android app keeps it and draws it. A tap on a widget shows at once, is kept by the app, and is made by the
  page as a tap in the app would be. While the app is closed, it opens the page without a window (`/?widgets`) for a few seconds: after a
  tap, and about once an hour. Taps made offline wait. Signing out empties the widgets, and removing the last one ends the hourly look.
- **Rows stay under the finger.** An item that was checked off stays in place for 3 seconds. A change from another device keeps the row
  at the top of the screen where it is.

## Joining

An encrypted household is joined with an invite: 20 characters, in a link or a QR code after `#`, which browsers don't send to a
server. docs/ENCRYPTION.md has what follows from it.

On an iPhone an installed web app has storage of its own, apart from Safari's. So the join has to finish in the installed app: the page
says to install first, and the manifest it uses then has no start address, so that the page's own address, code and all, is what gets
installed.

A household from before encryption has a join code of 12 characters. No new ones can be made, except on a server that
allows it (`server_rules`), as the tests' does.

## People and roles

A person is an account: a first name, the devices signed in to it, and a membership in a household. There is no password and no email
address. A recovery code signs a new device in as the same person. A code from one of their devices adds another.

Admins invite, remove people, promote and demote, and delete the household. There is always one. Deleting takes 7 days, and any admin
can stop it. If no admin has been there for 30 days, any member can become one.

(In the code an admin is an `owner`, as in the first version.)

## Items, stores and prices

- **An item is known by its name.** History has every name the household has used, with its section, stores, products and prices. Another
  name can lead to the same item (`also_called`).
- **Moving an item** to another list (`moveItem`) keeps the item itself, with its price, receipt and recipes. It becomes part of the same item
  there only where nothing is lost: both still to buy, amounts that add up, no price of its own (`joins` in shared/totals.ts). If the other list
  is gone, it stays.
- **What a line on the list costs** is worked out in one place (`shared/totals.ts`): the package's size against the amount wanted, else
  the price times the quantity. A price with no size, of something that is weighed, is a package's. Weight and volume are never worked
  out from one another.
- **Prices are whole numbers of a currency's smallest unit** (`shared/money.ts`), and are never converted. Offers in different
  currencies are not compared.
- **A package's size** is read from its name (`shared/sizes.ts`). Where the text leaves it open whether a measure is for each piece or
  for all of them, the app shows its guess with a ~ and lets a person say.
- **Any store** is a name and, if it has one, a website. A search for a product is limited to that website, and one page is read for its
  price when a person picks it. Nothing is crawled, and a site that refuses is left alone.
- **Sections** come from a word list (`shared/sections.ts`) until the household moves an item, which always wins.
  Each has an icon (`web/src/screens/SectionIcon.tsx`), and one the household named gets the icon of the section it reads like.
  A member can pick another for the whole household. It stands in a table of its own (`section_icon`), so that older data needs no change.
- **Deleting a list** deletes its items from the list. History keeps their names, prices and purchases. The last list everyone has stays. What a member adds to it offline goes with it.
- **A list can be for some of the members.** `list_share` has an account a row; a list with none is everyone's, and one such list always stays. The views leave such a list out for the others, with its items, what was paid and its recipe links (`server/src/shares.ts`). What the household remembers from it alone (names, products, prices, purchases) is marked in `kept_for` with the accounts it is for. The same item on everyone's list makes the name everyone's. The server filters a household in words. In an encrypted one each device filters its own copy, with the same views. This keeps the screens apart and is no lock: every device of an encrypted household holds all its lists. When the last person of such a list leaves, the list and what was remembered from it alone are deleted.
- **The top of the list** (`web/src/screens/ListTop.tsx`): the list's name is the title and opens the lists. The stores below are words,
  with the number of items each would show. A store none of the items has a product or a price at has no number: what can be bought
  anywhere is no reason to go there. That row stays on the screen, with the dot, and the title scrolls away.

## Recipes and meals

- **Imports** are read on the device (`shared/import-read.ts`, `shared/recipe-files.ts`): text, tables, and the files of about twenty
  recipe apps, known by their shape and not by their name. A recipe link is fetched by the server. A picture is read by its language
  model, after a yes. Nothing is saved before the person has seen it.
- **A product's link pasted where items are added** (`shared/link-name.ts`, `web/src/save-product.ts`) is an item with that product at the
  link's store, as with Paste link in an item. The store is the household's own by website or chain, or is added. The name comes from the
  link, from its page, or from a search for the product's number at that store, and can be changed first. The household's items that fit are offered beside it.
- **From an ingredient to something to buy** (`shared/ingredients.ts`, `shared/purchase.ts`): the household's own item when one fits by
  name, and the amount rounded to what is sold. "3 large eggs" is a dozen eggs, and two recipes with 3 eggs each are still one dozen.
  Nothing is ticked at first, and what the list has already says so, with how much.
- **An item renamed on the list** (`shared/recipe-rename.ts`): when it is there for a recipe, the app asks whether the recipe's line gets
  the name too, and shows the line before and after. Only the name in the line changes. The amount, the cut and the remarks are the
  recipe's, and a new amount on the list never goes to the recipe.
- **What a recipe costs** (`shared/recipe-cost.ts`): the amount each line uses, at the household's lowest price for that much. An amount
  in one measure and a price in another meet by what the food weighs (`shared/foods.ts`, from the USDA's tables). With no size, a price
  is for one of what is sold one by one, else for a package, counted once. What can't be told has no price, and the sum says "at least".
- **Cooking** (`web/src/cooking.ts`, `web/src/timers.ts`): a tap crosses off an ingredient or a step, for 12 hours. A time in the
  directions or notes (`shared/times.ts`) starts a timer, of "8 to 10 minutes" the 8. Timers float over every tab. Both belong to the
  device and are not sent. A timer keeps the moment it ends, so it is right after the app was closed, but it rings only while the app is
  on the screen: a phone stops the others. That is why the screen stays on while one runs, unless Settings says no.
- **A meal** is a day, and a recipe or words. Eating out and leftovers are words too, one tap each. A planned meal moves to another day, or
  eating out takes its place and the meal moves or comes off the plan. Each can be undone. The calendar link hands out days and names, and only while it is on.

## Receipts

The device finds the text in the photo with two small models (PP-OCRv6, `web/src/ocr.worker.ts`). The one that reads the letters was trained
further on made-up receipt lines, faint and badly printed ones among them. It knows Latin letters, Chinese and Japanese. A device in a
language with other letters also gets the reader for those (PP-OCRv5, `shared/reader-files.ts`). There is one for Arabic, Cyrillic,
Devanagari, Greek, Korean, Tamil, Telugu and Thai. The one for Malayalam was trained for this app, from the first one. Another can be picked
in Language and Accessibility, because an iPhone tells the app only its first language. The device tries a few lines of each receipt first, and reads the
whole of it if a fifth of the letters are its own. The server's reader works the same way (`ocr/server.py`). `shared/receipt-ocr.ts` puts
the words back into rows: it lays the paper flat along the slant of each word, then matches the column of prices to the rows of words, in
order. The receipt's own sums confirm the result. Chains print a sale, a deal ("1 @ 2 FOR 6.00") or a coupon in ways of their own. Where the
same words mean "taken off" at one store and "off already" at another, both are tried and the sums decide. A discount on the whole receipt
is kept apart from its lines.

Small print is read twice when the sums don't agree, the second time larger. The reading that holds together better is the one that counts.

`shared/receipt-names.ts` names each line by the first of these that knows it:

1. **What the household has taught,** by product number, then by the words printed.
2. **The household's products by price** (`shared/receipt-prices.ts`): one that costs exactly this at this store, and whose name the printed
   letters fit. Neither the price nor the letters are enough alone.
3. **The shared list of names,** below, by product number, then by the words printed.
4. **The words themselves,** where they are common grocery words: the household's item they are short for, or the words written out
   (`shared/receipt-words.ts`, English only).
5. **Public product data,** by product number (`shared/product-numbers.ts`). A server can look up the numbers that aren't in it at
   UPCitemdb, a few an hour (`gateway/numbers.ts`). It takes them from the lines that devices send for the lists below or for the model, and
   sends nothing but the number.
6. **The shared list of prices,** below, in the same way as the household's own.
7. **The words written out.** The whole line is held against the words of 1.2 million real products (`shared/product-match.ts`), and a
   short form becomes the word that the likeliest products have there: `SPRG TR MPL SY` is Spring Tree maple syrup. A word that isn't sure
   stays as printed. One with a letter misread or badly printed becomes the common word it nearly is (`CHEESO` is cheese). The list has only
   English words, brands and words that many products have (`scripts/real-words.ts`), so no line is read as somebody's typing mistake. The list of products, about 5 MB, comes to the device once and is read there in a worker, so nothing about the receipt
   is sent for this. Until it is there, or on a server without it, a smaller list of words that is part of the app does
   (`shared/product-words.ts`).
8. **The server's language model,** where the server has one and the setting is on. It is on from the start; a device from before 1.2.0 keeps it as it was, off unless turned on. It gets the printed text, the product number and
   the store if it is a known chain, with no account, device or household (`gateway/names-model.ts`). The server keeps its answer, so a line
   is asked about once for everyone.

If none does, the line keeps the printed words. The photo goes to a server only when the device can't read it, and after a yes.

A person checks every line before anything is saved. Confirming makes all the changes at once.

**The shared list of names** (`shared/shared-names.ts`, `gateway/names.ts`) grows from corrections. When someone changes a line's name, the
device sends the printed text, the product number, the store if it is a known chain, and the new name. It sends no account, device or
household. A mark made from a secret on the device lets one device count once a line; the marks of two lines have nothing in common. A line can
have several names, each with a count, and the highest count is the likeliest. Two spellings of one name are counted together. A name in
common grocery words is given to other households right away. Any other name waits until three devices have sent it, so a private name for
something doesn't get around. The printed words of a line go along only when each is a grocery word, a usual short form, a size or short for
a word of the name (`plainPrinted`), or when three devices have sent the line: a misread receipt can have a customer's name beside a product.
Without them the line goes out by its product number. A line with an address, a phone number or an email address never leaves the device, and
the server refuses it too. The list and the server's file are in the order of the words, so they don't show which lines came together. Anyone
can download the list without signing in. Each device downloads the whole list, so the server doesn't learn what is looked up. From the pairs on it, the
device also learns what shortened words stand for, at each chain, and uses them on lines that nobody has corrected. `node scripts/names.ts`
shows the list and takes names out.

**The language model reviews every correction**, where the server has one. Once an hour it gets the lines with a new name, up to 50 of them,
each with all of its names and with what the model itself read it as. A name that fits the printed text is given out from the first device on,
and takes the place of the model's own reading. A name that doesn't fit waits for three devices. A name that looks private or rude is deleted.
What the model reads by itself is given only to a device that asks about that line, and isn't on the list.

**Things bought once,** such as a bowl or a gift card, start as ignored (`shared/receipt-goods.ts`). A line that someone ignores by hand stays
ignored on later receipts.

**The shared list of prices** (`shared/shared-prices.ts`, `gateway/prices.ts`) comes from people who share their receipts' names and prices.
The app asks once, before the first receipt, and one setting covers both lists (`web/src/store/sharing.ts`). Signing out forgets a yes, so
the app asks again and the setting is never off without a word. When a receipt is confirmed, each product line goes by itself, at a random time within two days: the printed text, the product
number, the name, the price, the currency, the chain and the month. A shop that is no known chain sends nothing. The server keeps no address and
writes the lines in the order of their words, so the file doesn't show which came together. Someone who watches the connection could still see
that one address sent several, above all when the app was closed for days. A line's mark here differs from its mark on the list of names. The
rule for names holds here too: common grocery words, or three devices. A price is deleted within 12 months. `node scripts/prices.ts` shows the
list, and `node scripts/names.ts --remove` takes a name out of both.

## Limits on strangers

Anyone who can open a server's address can start a household there. These limits keep one person from filling the disk or stopping
others:

- **Households:** 50 new ones a day (`server_rules` can say otherwise).
- **What a household hands in:** 64 MB a day, and 32 MB for its whole state (`shared/room.ts`). A full household can still delete, leave
  and take someone out.
- **Connections:** 60 a minute, 40 new sign-ins an hour and 80 open at once from one address, 3000 open in all.
- **Lookups:** 30 a minute for a household, and 120 a minute and 5000 a day in all.
- **Pictures and files:** 15 pictures and 90 other imports an hour for a household.
- **The database's own tables,** which name every device that is connected, can't be asked for: the gateway reads what a device sends and
  closes the connection.
- **Fetching pages:** public addresses only, checked when connecting and after each redirect.

The gateway knows visitors apart only when `LIST_IP_HEADER` is set (`.env.example`).

## What the server learns about people

`web/public/privacy.html` says it for the people who use a server, and `deploy/privacy.html` for 7daypantry.com. They have to stay true. A change to what leaves a device, what is stored
or how long it is kept changes both pages. Error reports (`shared/errors.ts`) are asked for once, leave out names and texts, and don't
say whose device it was.

`scripts/usage.ts` counts the households, members and devices, for whoever runs the server. It is off unless `LIST_USAGE_FROM` has a first
day. It reads dates and numbers the server needs anyway, and saves one set of totals a day with no names or ID numbers. The gateway counts
what it reads, how long that takes and the data that goes in and out (`gateway/work.ts`), and `backup.sh` notes how large the database and
the copies are. Costs are worked out from the watts in the settings. Nothing on a device measures how the app is used. The page has a port
of its own, which the app's address doesn't lead to. Everyone who was here before that day is told in the app.

SpacetimeDB keeps every change in its files for good, deleted rows included. `scripts/clean-history.sh` makes the database anew from the
rows it has, checks it, and deletes the old files. 7daypantry.com does that every month.

## Looking after a server

docs/SELF-HOSTING.md is for a server of your own, and needs nothing of this. The scripts are how 7daypantry.com is run (`deploy`), with its settings in
`deploy/live.env`.

- **`scripts/deploy.sh`** builds everything first. The database, the app and the gateway then change within a second or two. Files of the
  version before stay for one more, as an open app may still load one.
- **`scripts/rollback.sh`** goes back to the version before in seconds. The data stays. It refuses when that version could not read a
  household.
- **`scripts/backup.sh`** copies the database and the keys that sign people's sign-ins. Without the keys a restored server knows nobody.
  The database stops for the second the copy takes. The usage page's totals are in the copy too.
- **`scripts/restore-test.sh`** starts a server from the newest copy every week. It signs in as the owner, starts an encrypted household and
  reads a change of it back from a second device.

### Restoring

Stop the gateway and the database, move the database's folder aside, unpack the copy with `tar -C / --zstd -xf <copy>`, and start both
again. The devices send what the copy lacks: each keeps its last 500 changes for that.

## How the app looks and speaks

- **"Device", not "phone",** in what people read. Comments may say phone.
- **Buttons** have the simplest word that informs: Add, not Add one more. Nouns for fields, verbs for buttons, sentence case.
- **Messages** say what is wrong and the next step, without explaining.
- **What the app keeps on a device** has a name in `web/src/store/kept.ts`, with until when. What belongs to the household goes when it is
  cleared, and so does each "yes" to sharing. A name that isn't on the list fails a test.
- **What can be undone** shows Undo for six seconds, and then until the next tap on anything else. What can't asks first.
- **Touch areas** are 44 px, even where the button looks smaller.
- **Sizes** are counted in `--u` (`web/src/style/theme.css`), which grows half as fast as the text. The text goes from 70% to 200%, and
  `npm run test:textsize` looks for anything cut off.
- **Colors** come from three choices: brightness, color theme and accent (`web/src/colors.ts`). Text keeps 4.5:1 in all of them.
- **Never by color alone.** Every state can be told apart without color, by a shape, a mark or a word: a check mark on what is chosen, a
  ring of dots for offline, "New" on a new item. A new state gets its shape, mark or word along with its color.
- **Accessibility:** WCAG 2.2 AA, requirement by requirement in [docs/ACCESSIBILITY.md](docs/ACCESSIBILITY.md). Everything works by keyboard, and rows can be moved without dragging.

### In other countries

How the app writes days, numbers and prices depends on the device, in one file (`web/src/locale.ts`):

- **Days and months** are in the language of the app's texts, in the order and with the clock of the region in the device's language: 26 Dec and
  14:05 for English in Germany.
- **Numbers and prices** are written as that region does ("3,49 €"), in the digits of the app's language (`web/src/writing.ts`). English has 0 to 9
  everywhere. Digits typed in any script are read (`shared/digits.ts`).
- **The calendar** is the one of the app's language too: a month in Persian begins around the 21st.
- **Currency and units** of a new household follow the device's clock, and its language only when the browser doesn't tell which country a clock
  belongs to.
- **Dates on receipts** are read by the receipt's currency, since 3/4 is March 4 in the US and April 3 in most other places.
- **What people type** stands in `Typed` (`web/src/screens/fields.tsx`): it keeps its own direction, and a browser that translates the page
  leaves it alone. `web/src/translated.ts` lets React and such a browser work on the same page. A recipe's text stands in `Written`, which such a
  browser does translate.
- **Styles** say start and end, not left and right, so they also fit a language written from the right.
- **Names are compared** without accents in Latin, Greek, Arabic and Hebrew letters. In other scripts, such as Hindi and Thai, the marks are
  vowels and stay (`shared/letters.ts`). Chinese, Japanese, Thai, Khmer, Lao and Burmese have no spaces, and the browser's own word lists
  (`Intl.Segmenter`) say where a word ends. The four letters Turkish has for i count as one.
- **Codes** are read whatever keyboard they are typed on: a Cyrillic С counts as a C.

### In other languages

The app is in English, Spanish, French, German, Italian, Brazilian Portuguese, Hindi and Malayalam. It takes the first of these in the device's list,
unless another is picked in Settings. A language may have a file for one country, such as `pt-BR`: a device gets its own country's file if there is
one, else another in the same language and script (`web/src/which-language.ts`). [docs/WRITING.md](docs/WRITING.md) says how to add one.

- **Texts** are written in English in the code: `t("Delete {name}?", { name })`, and `many(n, "{n} item", "{n} items")` for a number
  (`web/src/words.ts`). The English is the key in a language's file (`web/src/languages/es.po`), which is loaded only when it is in use. The
  service worker keeps it for a start without a signal. The files are in gettext's format, and `scripts/po.ts` reads and writes them. They become
  part of the app when it is built.
- **Plural forms** follow the rule at the top of each file: two in Spanish, three in Polish, six in Arabic. `tests/words.test.ts` compares the
  rules with the browser's own.
- **From right to left** the whole page is mirrored: `dir="rtl"`, with `along` (`web/src/words.ts`) and `--along` as -1 for swipes, motions and
  arrows. Prices and amounts are kept in one piece (`apart`).
- **A made-up language** finds what no translator would see. `scripts/made-up.ts` makes it from the English, with longer texts, accents, six
  plural forms and a mirrored page. `npm run test:made-up` presses each button of the demo in it, and fails on a text that isn't in the files or has
  no room. Its numbers have Arabic digits, so a 0 to 9 the app wrote itself fails too. It is not in the app people get.
- **Translations are automatic.** `node scripts/words.ts` lists what a language lacks, and `tests/words.test.ts` fails until each has every text.
  `node scripts/translate.ts` fills in what is missing with a language model and never writes over what is there.
  A text about deletion, recovery, encryption or sharing also shows its English (`Careful` in `web/src/screens/fields.tsx`). The privacy policy is
  in English only.
- **People can suggest a better wording** in Language and Accessibility (`web/src/screens/Wording.tsx`). The texts the app said last come first in the
  list. A suggestion shows on that device at once and goes to the server (`gateway/wording.ts`) with the language, the English text and a mark that
  lets one device count once for a text. It sends no account, device or household. A suggestion has to keep the parts in braces
  (`shared/wording.ts`). The server keeps it until it has been reviewed, 12 months at most. `node scripts/wording.ts` shows what came in and
  puts what was accepted into the language's file.
- **What people type** is read by the language in use (`shared/speech.ts`): units, the words of an ingredient line, times in directions, the
  headings of a pasted recipe, and which section a food belongs to. The words of each language have a file of their own
  (`web/src/languages/es.ts`). English is always read too, and amounts in words where people write them so: "അര കിലോ" is half a kilo. `tests/any-language.test.ts` tries it with Japanese, Russian, Arabic, Hindi,
  Swahili, Turkish and Chinese, whose amounts, units and endings are built in other ways.
- **The household's rules stay the same in every language.** They run on every member's device and must come to the same answer, so they know English
  words only. A device with another language sends the section it found along with the new item. Sections are stored under their English names, and
  shown in the reader's language until someone renames them.
- **On receipts** the words for a total, a tax and a payment are known in more than 30 languages (`shared/receipt-ocr.ts`). The short forms of products
  are known in English only, and the store list has no words for a language's own store types.

## Not there yet

- Translations into languages other than those five, and the short forms of products on receipts in any language but English.
- Receipts in letters that no small reader exists for: Hebrew, Bengali, Gujarati, Gurmukhi, Kannada, Sinhala, Georgian, Armenian,
  Ethiopic, Khmer, Lao and Burmese. The prices on them are read. Persian digits are read poorly.
- Dates on receipts with the month in words of another language, or by another calendar than the Gregorian and the Thai one.
- A security review by people who do that for a living.
- An app that doesn't come from the server each time it is updated, which end-to-end encryption in a web page can't get around.
- One person in several households at a time.
