# Text in the app

How the app's buttons, messages, Help and policies are written.

## Voice

- Plain American English, in words people say aloud.
- Say who does what: "The server read this receipt." Speak to the reader as "you".
- Short, but whole: a sentence keeps its verb and its small words. "There's no invite code right now" is better than "Not invited yet".
- State the fact. Leave out reassurance, praise and advertising.
- Dates, times and numbers come from `web/src/locale.ts`, which writes them as the reader's country does.
- One thought in a sentence. No long dashes, and no arrows: "Open More, then Household, and tap Add a device."

## Parts of the screen

| Part                  | How                                             | Example                                                  |
| --------------------- | ----------------------------------------------- | -------------------------------------------------------- |
| Title                 | Capital on the first word only                  | Shopping list                                            |
| Button                | The shortest word that is clear, usually a verb | Add                                                      |
| Question before a loss | What is lost, for whom, and until when          | Delete the household for all members? All data will be deleted in 7 days. |
| Error                 | The problem, and what to do next                | Couldn't copy the link. Try again.                       |
| Empty screen          | What is missing, and how to start               | No categories yet. Add them when you edit a recipe.      |
| Setting               | What it does, in a sentence or two              | Takes effect in Shop, in Recipes and while a timer runs. |
| Something you can skip | Say so                                          | Optional                                                 |

A small thing that can be undone isn't asked about first. It happens, and the message has Undo.

## Other languages

Each language has a file in gettext's format, `web/src/languages/es.po`, which translation programs and sites such as Poedit and Weblate can
open. A new text is written in English in the code. `node scripts/words.ts --write` puts it into every file, and it is translated in the same
change.

- Spanish says "tú" and uses words understood across Latin America. French says "vous". German says "du".
- Buttons and messages name the same thing the same way everywhere: a household is always "hogar", "foyer" or "Haushalt".
- A whole sentence is one text. Sentences put together from pieces come out wrong in another word order.
- A number goes through `many`, and a name, date or price through `{…}`.
- Several things in a row go through `commas`, sentences in a row through `together`, and "a, b and c" through `listOf`. Languages differ in what
  stands between them.
- An English word with two meanings says which in front: "section/Household".
- Dates, prices and measures inside a text come from the app, never from the translation.
- A number that stands by itself goes through `figures` (`web/src/locale.ts`), which writes it in the digits of the language.
- A price or an amount beside other words goes through `apart`, and what somebody typed stands in `Typed` or `Written`. Without that, "$3.49/lb"
  falls apart in Arabic.
- Room for a text is made by the layout. A text may be 40 percent longer than its English.

`npm run test:made-up` shows what was forgotten. It walks through the app in a language made up from the English, with accents, brackets around
each text, six plural forms and the page mirrored. To look at it yourself, open `http://localhost:4280/demo?lang=ar-XB` in development.

### Adding a language

1. `node scripts/words.ts --new pt-BR` writes `web/src/languages/pt-BR.po` with every text and the language's plural forms. Without a region the
   file is for every country with that language, and with one it is for that country first.
2. Translate it. A plural text has a line for each form, and a comment above the text says what can't be seen in the English. A text marked
   `fuzzy` or left empty shows in English.
3. Add a line for it to `web/src/languages.ts`. Settings, the files kept for a start without a signal and the tests go by that list.
4. For amounts, foods and times typed in the language, add its words in a file such as `web/src/languages/es.ts`. This part can come later. Until
   then the app reads English ones.
5. Add it to the list in `tests/languages.test.ts`.
6. For the Android app's widgets, translate `android/app/src/main/res/values/strings.xml` into a folder such as `values-pt-rBR`. `language` in it
   is the language's own code. The widgets come with the next version of the Android app.

A language written from right to left needs nothing more: the page is mirrored by itself. Where the English says left or right, the translation
says the opposite.

Digits, calendar, plural forms, line height, fonts and sorting follow from the language's code. The words of step 4 are described in
`shared/speech.ts`. These say how a language differs from English:

| Field                             | For a language where                                          | Example                          |
| --------------------------------- | ------------------------------------------------------------- | -------------------------------- |
| `forms`                           | a number has other than two forms                             | 1 бутылка, 2 бутылки, 5 бутылок  |
| `head`                            | the word that says what a thing is comes first                | zumo de naranja                  |
| `joined`                          | words are joined into one                                     | Apfelsaft                        |
| `before`, `after`                 | short words or endings are attached to a word                 | الحليب                           |
| `recipe.unitFirst`, `times.unitFirst` | the unit comes before the number                          | 大さじ2, vikombe 2               |
| `recipe.amountLast`               | an amount without a unit comes after the name                 | 玉ねぎ 2                         |
| `page`, `columns`                 | (every language) the headings of a pasted recipe or a table   | Zutaten, Menge                   |

The order of number and unit on the screen is a text of its own, `amount/{n} {unit}`. Japanese has "{n}{unit}" there.

## Privacy, deletion and rules

These say exactly what happens: which data, who gets it, how many days or devices, and what stays. "We delete a household after 12 months" is
right, and "unused households are deleted" isn't. Don't promise what the app can't guarantee, such as that a photo holds nothing personal. A
change here changes `web/public/privacy.html` and `deploy/privacy.html` too.

## Words

| Use                    | Not                                 |
| ---------------------- | ----------------------------------- |
| app                    | application                         |
| device                 | phone                               |
| household              | lists, about access, recovery and backups |
| member                 | person, user                        |
| pick                   | select, except for the Select mode  |
| check, checked         | tick, ticked                        |
| remove                 | take off, take out                  |
| sign in, sign out      | log in, log out                     |
| couldn't               | unable to, had a problem            |
| suggest                | guess                               |
| on this device         | here                                |
