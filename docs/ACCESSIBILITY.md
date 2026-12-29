# Accessibility: WCAG 2.2 AA

The goal is the [Web Content Accessibility Guidelines 2.2](https://www.w3.org/TR/WCAG22/), level AA. This is our own check, last gone
through on 2026-12-24. Nobody from outside has looked at it. It is not yet a claim that the app meets the guidelines: what is left is
at the end.

`npm run test:a11y`, `test:a11y-more` and `test:textsize` hold what a program can judge. On every screen they come to, they look at it
with axe in light and dark, set the text wider, and go through it by Tab.

| Requirement | How the app meets it, and how we know |
| --- | --- |
| 1.1.1 Text for pictures | Icons beside words are hidden from screen readers. Icons alone have a name. axe |
| 1.2.1 to 1.2.5 Audio and video | There is none. |
| 1.3.1 Structure | Headings, lists, labels and groups are marked as such. axe |
| 1.3.2 Order | The order in the page is the order on the screen. By Tab |
| 1.3.3 Instructions | None depends on shape or place alone. Read through |
| 1.3.4 Orientation | It turns with the device. Read in the code |
| 1.3.5 Purpose of a field | A person's own first name and email are marked, so the device can fill them in. Read in the code |
| 1.4.1 Color | Every state has a shape, a mark or a word beside its color: the dot for the connection is full, half or a ring of dots, and what is chosen is filled in or has a check mark or a thicker edge. Links in text are underlined. test:a11y-more, tests/stores.test.ts, tests/recipes.test.ts, tests/ui.test.ts |
| 1.4.2 Sound | There is none. |
| 1.4.3 Contrast of text | 4.5:1 in every color theme. axe, tests/colors.test.ts |
| 1.4.4 Larger text | Up to 200%, in the app or by the device. test:textsize |
| 1.4.5 Pictures of text | Only the logo and the name. |
| 1.4.10 Narrow screens | Down to 320 px without scrolling sideways. test:textsize |
| 1.4.11 Contrast of controls | The edges of fields and checkboxes have 3:1. Measured in light and dark |
| 1.4.12 Spacing of text | Nothing is cut off when the text is set wider. On every screen checked |
| 1.4.13 Things that show on hover | Only the browser's own hints. |
| 2.1.1 Keyboard | Everything works by keyboard. A swipe, a long press and a drag each have a button beside them. By Tab, and read in the code |
| 2.1.2 No trap | Escape closes every sheet, and the focus goes back to where it was. test:a11y |
| 2.1.4 Shortcuts of one letter | There are none. |
| 2.2.1 Time | Undo stays until the next tap after its six seconds, and the connection's status until the next tap. "Added Butter" goes by itself, and the item is on the list. A code for another device lasts ten minutes, for safety, and a tap makes a new one. test:a11y-more |
| 2.2.2 Things that move | Only signs of work going on. Less motion is respected. |
| 2.3.1 Flashing | There is none. |
| 2.4.1 Skipping parts | Landmarks and headings. axe |
| 2.4.2 Titles | The app, the privacy policy and the licenses each have one. |
| 2.4.3 Order of the focus | A sheet takes the focus, keeps it and gives it back. test:a11y |
| 2.4.4 Links | Each says where it goes. Read through |
| 2.4.5 More than one way | The app is one page. The privacy policy is linked from the first screen and from About. |
| 2.4.6 Headings and labels | They say what is under them. Read through |
| 2.4.7 The focus shows | A ring around it. On every screen checked |
| 2.4.11 The focus is not covered | The page scrolls it clear of the bars. On every screen checked |
| 2.5.1 Gestures | Each swipe has a button that does the same. Read in the code |
| 2.5.2 Letting go | Things happen when the finger is lifted. A long press selects, which Cancel takes back. Read in the code |
| 2.5.3 Names of controls | What is read aloud has the words that are on the screen. axe |
| 2.5.4 Shaking and tilting | Not used. |
| 2.5.7 Dragging | Stores move by Move up and Move down, colors by a tap or by typing, the + by a menu in Settings. test:a11y, tests/ui.test.ts |
| 2.5.8 Size of controls | 24 px or more. axe |
| 3.1.1 Language | English, Spanish, French or German, marked as the one in use. axe, `languages` |
| 3.1.2 Parts in other languages | English shown below a translated text is marked as English. What people type can't be marked. |
| 3.2.1, 3.2.2 No surprises | Neither the focus nor typing opens or sends anything. Read in the code |
| 3.2.3, 3.2.4, 3.2.6 The same everywhere | The tabs and Help keep their places, and the same thing has the same name. |
| 3.3.1 Errors | In words, and read aloud. test:a11y-more |
| 3.3.2 Labels | Every field has one. axe |
| 3.3.3 What to do about an error | The message says it. Read through |
| 3.3.4 Preventing mistakes | What is removed can be undone. What can't be undone asks first. |
| 3.3.7 Typing again | Nothing is asked for twice. |
| 3.3.8 Signing in | By a code that can be pasted. No password and no puzzle. |
| 4.1.2 Names and states of controls | axe |
| 4.1.3 Messages | Read aloud without taking the focus. test:a11y-more |

## Left to do

- The main tasks with a screen reader, by a person: TalkBack on Android and VoiceOver on an iPhone.
- A look from outside.
