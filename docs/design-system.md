# HostForge design system

This file is the rulebook for every screen in `web/`. Read it before you create or change UI.
If a screen needs something that is not here, add it here first, then use it.

The screens themselves are listed in [ui-revamp-plan.md](ui-revamp-plan.md).

Status: the tokens, themes and shared parts are in `web/`. Every screen uses them.

To see every part, run the UI and open `/dev/parts`.

## 1. The look in five rules

1. **Neutral first.** Screens are white, grey and black. One accent colour adds life.
2. **Trays hold cards.** A tinted tray has a title row. A raised card inside it holds the content.
3. **Code-style type for facts.** Titles of trays, numbers, addresses, times and commits use Geist Mono. Sentences use Geist.
4. **Small blocks show progress and amounts.** Deploy steps, server use and history charts are rows of small blocks.
5. **Problems come first.** The thing that is broken, and the button that fixes it, sit above everything else.

Clean does not mean flat. If a screen looks lifeless, check that it uses trays, raised cards and blocks before you add colour.

## 2. Colour

Screens use token names only. A screen never contains a hex value, an `oklch()` value or a Tailwind palette class such as `text-amber-600`.

### Base tokens

| Token | Use | Light | Dark |
|---|---|---|---|
| `background` | Page | `#ffffff` | `#131313` |
| `sidebar` | Side menu | `#f5f4f1` | `#0e0e0e` |
| `tray` | Tray around a card | `#f1f0ec` | `#1c1c1b` |
| `card` | Raised card, field, menu | `#ffffff` | `#262625` |
| `muted` | Empty blocks | `#e6e4df` | `#3a3937` |
| `foreground` | Main text, filled blocks | `#17181a` | `#f3f2ef` |
| `muted-foreground` | Soft text | `#64625d` | `#aba8a1` |
| `border` | Lines | `#e2e0da` | `#363533` |
| `button` | Fill of a second-choice button | `#ffffff` | `#2f2f2d` |
| `button-border` | Its line. In light mode it has a contrast of 3 to 1 with the page, because the button is white on white. In dark mode it is lighter than `border`, so the button shows on a card | `#8a877f` | `#55534f` |
| `primary` | Strong neutral fill, such as a slider | `#222325` | `#f0eeea` |
| `primary-foreground` | Text on it | `#ffffff` | `#17181a` |
| `overlay` | Shade behind a dialog | `foreground` at 45% | black at 60% |

### Status tokens

Status colours never change with the theme. Always show an icon and a word with them. A status dot has only the word.

Each has a second token, such as `good-soft`, for the fill of a pill behind its text.

| Token | Means | Light: text / fill | Dark: text / fill |
|---|---|---|---|
| `good` | Running, live, healthy | `#0f6b44` / `#b5ecca` | `#56d398` / `#12452e` |
| `warning` | Works, but needs attention | `#7d5000` / `#ffdf8a` | `#f0b54a` / `#47340c` |
| `bad` | Failed, down, deletes data | `#b3261e` / `#ffd0ca` | `#ff8f85` / `#55211d` |

"Stopped" and "never deployed" are `foreground` on `muted`. "In progress" is `accent-foreground` on `accent`.

### Accents

The operator picks an accent in the theme switcher. The set is fixed. Each accent has three tokens:

- `accent`: a filled area behind text.
- `accent-foreground`: text on that area.
- `accent-mark`: small shapes on a card, such as blocks, an icon or a tab line. Never text.

| Accent | Light: accent / text / mark | Dark: accent / text / mark |
|---|---|---|
| Lime (default) | `#cdf24a` / `#171c05` / `#6d8c00` | `#cdf24a` / `#171c05` / `#cdf24a` |
| Sky | `#4cc7f7` / `#04161f` / `#0a7db0` | `#4cc7f7` / `#04161f` / `#4cc7f7` |
| Cobalt | `#2b5ce6` / `#ffffff` / `#2b5ce6` | `#2f62ec` / `#ffffff` / `#86adff` |
| Violet | `#7443e8` / `#ffffff` / `#7443e8` | `#7b4cf0` / `#ffffff` / `#b79dff` |
| Pink | `#f884dd` / `#280622` / `#bf2fa3` | `#f884dd` / `#280622` / `#f884dd` |
| Graphite (no colour) | `#222325` / `#ffffff` / `#73757a` | `#f0eeea` / `#17181a` / `#a3a5aa` |

The accent appears in these places only:

- the logo
- the main button
- the tray around work that is running now
- the current step, and the highlighted point in a chart
- count badges in the menu
- the line under the open tab
- the folders on the Projects page
- a switch that is on, with `accent-mark`. Graphite uses `accent` here, because its mark looks like a switch that is off

It is not used for other buttons, links, body text or a finished state.

**The logo** is an H made of seven blocks on an accent tile, in `BrandMark`. The blocks sit on whole pixels, so draw it for a new size instead of scaling it. Below 24 px the blocks run together: use the joined H of `icons/favicon.svg`. That icon and the website are always lime.

**Adding an accent.** It must pass all four checks in both modes, or it does not go in:

1. `accent-foreground` on `accent` has a contrast of 4.5:1 or more, also with the mouse over the main button, where the accent is at 90%.
2. `accent-mark` on `card` has a contrast of 3:1 or more.
3. `accent-mark` is at least 12 away from `good`, `warning` and `bad` (OKLab distance × 100).
4. Someone looked at it on the parts page, in light and dark.

Orange, amber, red and green are out, because they look like a status. Orange in dark mode is only 6 away from `bad`.

### Theme switcher

It keeps today's form: a small menu with Light, Dark and System, then the accents.
The choice stays in the browser. Old saved choices move over like this:

| Saved today | Becomes |
|---|---|
| `ocean`, `indigo` | Cobalt |
| `cyan` | Sky |
| `violet` | Violet |
| `rose` | Pink |
| `forest`, `amber`, `neutral` | Lime |

`neutral` becomes Lime because the app saves it on the first visit, so it does not show a real choice.

## 3. Type

Geist and Geist Mono, served by HostForge itself. No request goes to a font service.

There are five sizes. Nothing is smaller than 13 px.

| Size | Weight | Font | Use |
|---|---|---|---|
| 28 px | 600 | Geist | Page title, one per page |
| 20 px | 600 | Geist Mono | Big number |
| 16 px | 600 | Geist | Title inside a card or dialog |
| 14 px | 400, 600 | Geist, or Geist Mono for tray titles | Normal text, buttons, fields |
| 13 px | 400, 600 | Both | Table headers, addresses, times, hints, logs |

Use sentence case everywhere. No text in capitals.

## 4. Space and shape

- **Spacing steps:** 4, 8, 12, 16, 24 and 32 px.
- **Page width:** a page that adds something, such as "Add a service" and its forms, is one column of 896 px in the middle. Every other page uses the full width.
- **Corners:** tray 16, card 12, button and field 10, block 1.
- **Tray:** 4 px of tray shows around the card. The title row is 44 px high.
- **Gap between trays:** 16 px.
- **Shadow:** one soft shadow, on raised things only: cards, buttons, menus and dialogs. Never on a tray.
- **Touch size:** every control is at least 44 px high, on desktop too.
- **One height in a row:** a group of choices in a frame, such as the environment switch, is 44 px high with its frame, the same as a button and the search bar. The choices inside are lower, but a tap anywhere in the frame counts. Never put 44 px controls inside a padded frame.

## 5. Parts

Build screens from these parts. If a part does not fit, change the part, not the screen.
They are in `web/src/components`.

| Part | Rules |
|---|---|
| **Page header** | Title, then the environment switch if the page has one, then actions on the right. One main button at most. |
| **Top bar** | Server time on the left, the search in the middle, the theme switcher and "New project" on the right. The path of a page inside a project is one row below it. "New project" is a second-choice button, so the accent marks only the main action of the page. |
| **Menu** | The logo with the server IP on top. Then groups with a 13 px label, and items with an icon and one or two words. The open item is a raised card. It folds down to icons. It fits 900 px of height without scrolling. |
| **Tray** | Title on the left, one fact or action on the right, one card inside. Trays never sit inside trays. |
| **Running tray** | A tray filled with `accent`. Only for work that is running now. It goes away when the work ends. |
| **Button** | Three levels, then danger and busy. **Main** (`default`): filled with the accent, one on a page. **Second** (`outline`): a line and a fill. **Third** (`quiet`): a light grey fill, for Cancel, filters and tools above a list. `ghost` has no shape and is only for icons, menu items and buttons in a table row, where a fill on every row is too much. The label says what happens: "Deploy", not "Submit". The button that saves a form is a main button, and the page does not count it. A button that is off is grey with readable text, never a faded copy of itself. |
| **Status** | Pill with icon and word, filled with a solid colour and without a border. Never a see-through tint: it takes the colour of what is behind it and fades on a light screen. Words are in sentence case: "Down", not "DOWN". One pill shows one fact. |
| **Status dot** | A full dot in the status colour, with a word beside it. For a card where a pill is too much: the Status card on Overview and the front of a project folder. |
| **Alert** | Border in the status colour, an icon, what happened, what it means, and one button that helps. |
| **Table** | Header in 13 px mono. The first column names the row and links to it. In a project, the logo of the stack or the database engine stands before the name, on a light tile in dark mode, because some logos are black. It scrolls sideways inside its card. On a phone it becomes a list. A fact that the page of the row also shows can stay out of that list. |
| **Facts** | Labels with their values, side by side as far as they fit. For the header of a page and for details. |
| **When** | "3m ago", with the exact time on hover. |
| **Web address** | One line in mono that opens a new tab. Copy sits next to it where the browser allows it: over HTTPS or on `localhost`. |
| **Steps** | A row of blocks for each step, with its name and time below. A step that never ran, because the work ended before it, looks like a waiting one and is read out as "not started". |
| **Blocks** | Meter or history chart. One series only. Highlight at most one point. Every column has its grey blocks from the start, and the data fills them in. A time without data stays empty and says "no data" when you point at it. Always print the number too. A meter can print an amount, such as 142 MB, in place of the percent. A value above zero fills at least one block. Meters can be buttons that pick what the chart below them shows. |
| **HistoryChart** | A tray with one number over time: the number now, the highest and a history of blocks. For the metrics of an app and for Observability. |
| **Log** | Mono 13 px, search, wrap (on by default), copy, download, jump to newest. A live app log adds pause and clear. Error lines use `bad`. |
| **Field** | Label above, hint or error below. An empty field means "use the default". Show the default as the placeholder and never fill it in. |
| **Option cards** | One choice out of two to six, when each needs a logo or a second line, such as the database engine. The chosen card has a `foreground` line. A card that cannot be chosen says why. For a longer list, use a picker. |
| **Picker** | One choice from a list. More than eight choices get a search box. A choice that makes something new, such as "New project", comes last, with a plus and a line above it, so nobody reads it as an existing name. |
| **Step slider** | An amount from fixed steps, such as CPU and memory. It has a mark for each step, and the value stands next to the label. It stops at what the server has left. The thumb glides to the next step, grows while it is held, and gives a short tick on a phone that can vibrate. |
| **Environment switch** | Production and Staging side by side. The choice is part of the page address. As high as a button, with its frame. |
| **View switch** | Grid or list, as two icon buttons in one frame. As high as a button, with its frame. |
| **Project folder** | A folder in the theme colour with a card as its front. The front moves down a little when you point at it. The colour never shows around the lower corners of the front. Grey for an archived project. |
| **Tabs** | One row at most on a page. |
| **Empty state** | One sentence on what goes here, and the button that adds the first one. |
| **Loading** | Grey shapes in the final layout, so nothing jumps. |
| **Load error** | What could not load, a Retry button, and the request ID to copy when there is one. |
| **Message page** | A whole page with one message, for when the menu cannot be shown: the server does not answer, or the page stopped working. It says if apps are affected, and has the button that helps. |
| **Action menu** | Three dots for the actions of one item in a grid or list. Each action has an icon and says what it does. Delete is last, below a line, in the bad colour. An action that needs an answer opens a dialog, and the dots get the focus back. Not for a page with room for buttons. |
| **Confirm dialog** | Names the thing and what is lost. Deleting data asks for the name to be typed. On a phone it asks twice instead. |
| **Command search** | `Ctrl K` on desktop, a search button on a phone. It reaches every project, service and setting. |

### Icons

Icons are Iconsax, from the `iconsax-reactjs` package. Import them from `web/src/components/icons.tsx`, the only file that touches the package.

| Place | Style |
|---|---|
| Main menu | Duotone |
| Main menu, open page | Solid |
| Everywhere else | Outline |

- One meaning, one icon. A deploy is always `DeployIcon`. A project is always `FolderIcon`.
- No two menu items share an icon.
- Status shows with colour and a word, not with a solid icon.
- If Iconsax has no fitting shape, draw it in `icons.tsx` with the same 1.5 line. The GitHub logo is the one exception.
- Do not mix icon sets. Do not use emoji. Do not add loose Iconsax files to the repository: its terms do not allow that.

## 6. Showing state

- **Never squeeze two facts into one badge.** A service shows what it is doing now, and how the last deploy ended. A domain shows whether it is routed, and whether it has a certificate.
- **Say what still works.** After a failed deploy, say that the previous version is still running, if it is.
- **Every failure names the next step**, in the same place.
- **"Cancelling" is a real state.** Show it until the server confirms.
- **Never invent data.** If the server cannot supply a value, leave it out or say so. No sample numbers in real screens.
- **Four kinds of "nothing here"** need different words: none yet, none match the filter, not supported on this server, and could not load.

## 7. Words

- Short, plain sentences. The words a developer would use out loud.
- Buttons start with a verb. Menu items are nouns.
- Relative time in lists ("3m ago"). Exact time on hover and on detail pages.
- Error text is "what happened, then what to do". Do not show an error code alone.
- Secrets are never shown again after they are saved. Offer "Replace". The one exception is the password in a database URL. It is hidden until you choose Show or Copy.

Use these names, and no others:

| Name | Meaning | Example |
|---|---|---|
| **Project** | The box that holds everything for one product | Shop |
| **Environment** | One copy of the project | Production, Staging |
| **Service** | Anything that runs in a project: an app or a database | web, orders-db |
| **App** | A service built from a repository | web |
| **Database** | A service that keeps data | orders-db |

The API and the code call a project an `application`. That word stays out of the screens.

## 8. Phone

Every screen must work at 390 px with no sideways page scroll. Sideways scroll inside a table, log or tab row is fine.

- **Made for the phone:** Overview, watching a deploy, a service, logs, activity, the projects list.
- **Works on the phone:** everything else.
- The bottom bar has four items: Overview, Projects, Activity and More. More opens the full menu.

## 9. Access

- Text contrast is 4.5:1 or more. Shapes and icons that carry meaning are 3:1 or more.
- Everything works with the keyboard. Focus is a 2 px `foreground` ring with a 2 px gap.
- Colour is never the only sign.
- With reduced motion on, nothing moves by itself.
- Live logs and deploy steps are announced without taking focus.

## 10. Do not

- Use a colour, text size or corner that is not listed here.
- Build a one-off card, badge, header or empty state inside a screen file.
- Add a gradient, a coloured side stripe on a card, or a decorative chart.
- Put two main buttons on one screen.
- Add a page whose only job is to link to other pages.

## 11. How the rules are kept

These are in `web/`:

- **One file for all tokens:** `web/src/index.css`.
- **A parts page** at `/dev/parts`, in development only, that shows every part in every state.
- **A lint rule** in `web/eslint.config.js` that fails on palette classes, raw colours, and text sizes outside the five. It has no exceptions.
- **A test**, `web/src/tokens.test.ts`, that runs the first three accent checks on every accent. It also checks that pills are readable and stand out from a card, a tray and the menu. The fourth check is yours.

A screen is ready when the checklist at the end of [ui-revamp-plan.md](ui-revamp-plan.md#ready-checklist) passes.
