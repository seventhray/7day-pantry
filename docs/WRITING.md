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

A new text is written in English and translated in the same change: `node scripts/words.ts` says what is missing.

- Spanish says "tú" and uses words understood across Latin America. French says "vous". German says "du".
- Buttons and messages name the same thing the same way everywhere: a household is always "hogar", "foyer" or "Haushalt".
- A whole sentence is one text. Sentences put together from pieces come out wrong in another word order.
- A number goes through `many`, and a name, date or price through `{…}`.
- An English word with two meanings says which in front: "section/Household".
- Dates, prices and measures inside a text come from the app, never from the translation.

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
