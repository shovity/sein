# Command Palette Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ctrl+P opens a Spotlight-style palette that finds bookmarks and notes across all workspaces (not the trash) and runs the click menu's commands from the keyboard.

**Architecture:** A new module `src/palette.js` (markup `#palette` in `app/index.html`, CSS in `app/css/index.css`) searches in memory: `noter.notes` for notes, `chrome.bookmarks.getTree` + `chrome.topSites.get` (read on each open) for bookmarks, and a static command list. Notes gain an `editedAt` field, set only when the user changes a note's content, which orders "Recent notes".

**Tech Stack:** Plain JS (webpack), Vitest + jsdom characterization tests through `test/helpers/bootApp.js`.

**Spec:** `docs/superpowers/specs/2026-12-21-command-palette-design.md`

## Global Constraints

- No new dependencies. The matcher is hand-written.
- UI copy in English: `No results`, `Most visited`, `Recent notes`, `Bookmarks`, `Notes`, `Commands`, `+N more`.
- Prettier: no semicolons, single quotes, trailing commas, 2-space indent, 120-char lines. `yarn lint` clean.
- Tests act only through the DOM, `chrome.*` fakes, localStorage and storage; never import `src/` modules.
- An unexpected `console.error` fails a test.
- After changing `src/`, run `yarn build` (production) and commit `app/js/*.bundle.js` with the source. Commit straight to master.
- Elements are reached as `window.<id>`; UI clicks use `click-emit` where it fits.
- Nothing the palette does writes storage except what the actions it runs already write (`switchWorkspace`, `add`, `sort`).
- Trash notes (`workspace === -1`) never appear in results.

## Review Focus

1. Note html with markup: text inside tags/attributes (`<img data-img="abc123">`) must not match; only visible text. → test in Task 3.
2. Bookmark/note titles containing HTML (`<img src=x onerror=…>`) must render as text, never as markup. → test in Task 3.
3. Empty notes (`msg` `''`, `<br>`, only images) are left out of results and of Recent notes. → test in Task 2.
4. Ctrl+Shift+P, Alt+P and plain `p` do not open the palette; Ctrl+P while typing in a note does, and Esc returns the caret to that note. → test in Task 2.
5. A note removed (another tab) while the palette is open: Enter on its stale row closes the palette and does nothing else, no error. → test in Task 4.

---

### Task 1: `editedAt` on content edits

**Files:**
- Modify: `src/noter.js` (`touch` near line 106; `noter.add` ~691; `handleOnChange` ~818; paste-into-note path ~882)
- Modify: `CLAUDE.md` (Noter section)
- Test: `test/noter.edited.test.js` (new)

**Interfaces:**
- Produces: every note object may carry `editedAt: number` (ms). Set to the bumped `updatedAt` value when `msg` changes by the user. Later tasks read `note.editedAt ?? note.updatedAt`.

- [ ] **Step 1: Write the failing tests** in `test/noter.edited.test.js` (boot with `chromeLocal: { [`note_${n.id}`]: n }` and an index-free boot, as in `test/noter.notes.test.js`):
  - `typing sets editedAt to the new updatedAt`: `app.typeInNote(id, 'hello')`; stored note has `editedAt === updatedAt` and `updatedAt > NOW - DAY`.
  - `a new note has editedAt`: `app.menu('#menu_note_add')`; the new stored note has `editedAt === updatedAt`.
  - `pasting an image sets editedAt`: paste through `app.pasteInNote` as an existing images test does; `editedAt` equals `updatedAt`.
  - `move, resize, sort and mark keep editedAt`: seed a note with `editedAt: NOW - 3 * DAY`; drag it (`app.mouse` down/move/up on `[note-move-id]`), click `note_mark:<id>,primary`, press `#menu_sort`; after each, stored `updatedAt` changed and `editedAt` is still `NOW - 3 * DAY`.
  - `removing to trash keeps editedAt`: same seed, click `note_remove:<id>`; stored `workspace === -1`, `editedAt` unchanged.
- [ ] **Step 2:** Run `yarn test test/noter.edited.test.js` — the first three FAIL (`editedAt` undefined), the last two pass.
- [ ] **Step 3:** Add `const edit = (note) => { touch(note); note.editedAt = note.updatedAt }` next to `touch`, and call `edit` instead of `touch` in `noter.add`, `handleOnChange` and the paste path at ~882. Everything else keeps `touch`. Image migration and pull do not touch `editedAt`.
- [ ] **Step 4:** Add to CLAUDE.md, Noter bullet 1: "A change to `msg` by the user also sets `note.editedAt` to the new `updatedAt` (`edit`); moves, resizes, sort, mark and trash do not. It orders the palette's Recent notes; a note without it falls back to `updatedAt`."
- [ ] **Step 5:** `yarn test` — all pass. `yarn lint` clean.
- [ ] **Step 6:** `yarn build`, then commit:

```bash
git add src/noter.js test/noter.edited.test.js CLAUDE.md app/js
git commit -m "feat(noter): editedAt marks content edits"
```

---

### Task 2: Palette shell, keyboard, empty state

**Files:**
- Create: `src/palette.js`
- Modify: `src/index.js` (add `import './palette'` after `./menu`), `src/noter.js` (add `noter.loadAll`), `app/index.html`, `app/css/index.css`
- Modify: `test/helpers/fakeChrome.js` (`tabs.update`, `tabs.create`, recorded in `fake.tabs.opened`), `CLAUDE.md` (Architecture bullet + harness note)
- Test: `test/palette.test.js` (new)

**Interfaces:**
- Consumes: `noter.notes`, `noter.loaded`, `noter.workspace`, `menu.close()` and `menu.isOpen` (`src/menu.js`), `note.editedAt ?? note.updatedAt`.
- Produces:
  - Markup: `#palette` (class `open` when open) › `#palette_box` › `#palette_input` (text input), `#palette_list`, `.palette-foot`. Rows: `.palette-group` (heading text), `.palette-item` with `data-kind` = `bookmark` | `note` | `command` | `more`, `data-id` (url, note id, command id, or group kind for `more`), `.selected` on the current row. Empty: `.palette-empty` with text `No results`.
  - `noter.loadAll(): Promise<void>` — `loadWorkspace` for every workspace the index lists except `-1`, all in parallel; never rejects (errors go to `logger.error`).
  - `palette.open()`, `palette.close({ restoreFocus = true } = {})`, `palette.isOpen`, `palette.render()` (recomputes rows from the input's value; later tasks extend it).
  - Fake: `chrome.tabs.update(props)` / `chrome.tabs.create(props)` push `{ op: 'update' | 'create', ...props }` to `chrome.tabs.opened`.

Test helpers inside `test/palette.test.js`:

```js
const key = (k, opts = {}) =>
  window.dispatchEvent(new window.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...opts }))
const ctrlP = (target = window, opts = {}) => {
  const e = new window.KeyboardEvent('keydown', { key: 'p', ctrlKey: true, bubbles: true, cancelable: true, ...opts })
  target.dispatchEvent(e)
  return e.defaultPrevented
}
const rows = () => [...document.querySelectorAll('#palette_list .palette-item')]
const texts = () => rows().map((el) => el.querySelector('.palette-title').textContent)
const groups = () => [...document.querySelectorAll('#palette_list .palette-group')].map((el) => el.textContent)
```

- [ ] **Step 1: Write the failing tests** in `test/palette.test.js`:
  - `Ctrl+P opens and is cancelled; Ctrl+P again and Escape close`: `ctrlP()` returns `true`, `#palette` has `open`, `document.activeElement === #palette_input`; `ctrlP()` again closes; open, `key('Escape')`, closed. `metaKey: true` instead of `ctrlKey` also opens.
  - `other keys do not open`: `ctrlP(window, { shiftKey: true })`, `{ altKey: true }`, and `key('p')` leave it closed; the first two are not `defaultPrevented`.
  - `opens from inside a note and gives the caret back on Escape`: focus `[note-editor-id]` of a seeded note, `ctrlP(editor)` returns `true` and opens; `key('Escape')`; `document.activeElement` is that editor.
  - `a click outside closes; a click inside does not`: `app.click('#palette_input')` keeps it open; `app.click('#wall_video')` closes.
  - `opening closes the click menu`: `app.openMenu()`, then `ctrlP()`; `#menu_click` lacks `open`.
  - `empty input shows 10 Most visited, 5 Recent notes, 3 Commands`: `topSites` fixture of 12 sites, 7 non-empty notes over workspaces 0 and 1 with distinct `editedAt`, one trash note with the newest `editedAt`, one note with `msg: '<br>'`. `groups()` is `['Most visited', 'Recent notes', 'Commands']`; 10 bookmark rows in topSites order; 5 note rows, newest `editedAt` first, no trash and no empty note; commands `New note`, `Sort notes`, `Settings`.
  - `recent notes fall back to updatedAt`: a note without `editedAt` but newest `updatedAt` is first.
  - `opening reads a workspace not loaded yet`: `number_of_workspace: 3`, boot on workspace 0 with an index (`i:<id>` localStorage seeds, as in `test/noter.index.test.js`) listing a note in workspace 2, and make the background load not have reached it (stub as that test file does, or open before the boot's `flush`). After `ctrlP()` and `app.flush()`, that note is in Recent notes and `chrome.storage.local.reads` shows its key read.
  - `arrows move the selection and wrap`: first row `.selected` on open; `key('ArrowDown')` → second; `key('ArrowUp')` twice → last row.
  - `each open starts empty`: type `x` into `#palette_input` (set `value`, dispatch `input`), close, reopen; input value `''`, empty-state groups shown.
- [ ] **Step 2:** `yarn test test/palette.test.js` — FAIL (`#palette` missing).
- [ ] **Step 3:** Add the markup to `app/index.html` after `#menu_click`, and its CSS: backdrop `#palette` fixed full-window, `rgba(0,0,0,.35)`, hidden unless `.open` (same `opacity/visibility` fade as `#menu_click`, 0.12s, `z-index: 16`); `#palette_box` 620px wide, centered, `top: 70px`, `border-radius: 14px`, `background: rgba(30,34,40,.82)`, `backdrop-filter: blur(24px)`, `border: 1px solid rgba(255,255,255,.08)`; input 20px font; group headings 11px uppercase `#8e98a3`; `.selected` row `background: rgba(122,167,255,.18); box-shadow: inset 3px 0 #7aa7ff`; `mark` bold + underline, no background; list `max-height: 50vh; overflow-y: auto`; footer hint text `↑↓ select · Enter open · Ctrl+Enter new tab · > commands · Esc`. Favicons as `bookmark.js` builds them (`chrome.runtime.getURL('/_favicon/')?pageUrl=<url>`).
- [ ] **Step 4:** Implement `src/palette.js`: `keydown` on `window` in the capture phase; Ctrl/Cmd+P with no Shift/Alt → `preventDefault` and toggle. On open: remember `document.activeElement`, `menu.close()` if open, clear the input, read `topSites` and the bookmark tree (callbacks), call `noter.loadAll()`, render now and again when each read resolves. Escape, outside click (`mousedown`/`click` on document outside `#palette_box`) close with focus restored. ArrowUp/Down move `.selected` with wrap and `scrollIntoView({ block: 'nearest' })` (guard: jsdom lacks it). `input` events re-render. Note title = first non-empty line of the note's visible text (see Task 3's text extraction; for now `textContent` of a template parse), empty → note skipped. Implement `noter.loadAll` in `src/noter.js`. Add `tabs.update/create` to the fake.
- [ ] **Step 5:** `yarn test` — all pass. `yarn lint` clean.
- [ ] **Step 6:** CLAUDE.md: add an Architecture bullet "**Command palette** (`src/palette.js`, markup `#palette`): Ctrl/Cmd+P …" (one paragraph: what it searches, empty state, actions, limits) and in Commands section: "`chrome.tabs.opened` records `tabs.update`/`tabs.create`". `yarn build`, commit:

```bash
git add src app test CLAUDE.md
git commit -m "feat(palette): Ctrl+P palette shell with empty state"
```

---

### Task 3: Matching, ranking and dynamic limits

**Files:**
- Modify: `src/palette.js` (or `src/core/match.js` for the pure matcher, imported by palette)
- Test: `test/palette.test.js`

**Interfaces:**
- Consumes: Task 2's rows and `palette.render()`.
- Produces: `match(query: string, text: string): { score: number, ranges: [start, end][] } | null` (ranges index the original `text`), used for highlighting with `<mark>`.

Matcher rules (the tests pin them; the weights are the builder's):
- Normalize per original character: `ch.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd').replace(/Đ/g, 'd').toLowerCase()`, keeping a map from normalized index to original index, so ranges land on the original text.
- Query whitespace-trimmed. Contiguous substring beats subsequence; a match at the start of the text beats a match at a word start, which beats mid-word. Subsequence (chars in order) matches with a lower score, more contiguous runs score higher. No match → `null`.
- Fields: bookmark title (×1), URL (×0.5); note title (×1), rest of note text (×0.7); command label (×1). An item's score is its best field; ranges shown only for the title.
- Note text = visible text only: parse `msg` in a `<template>`, take `textContent` with `<br>`/block ends as newlines. Never match tag or attribute text.
- Bookmarks: flatten the whole tree (skip folders and `javascript:` urls), then topSites; dedupe by url keeping the tree entry. Subtitle = hostname.

Dynamic limits (`TOTAL = 12`, `MIN = 2`):

```
all = matched items sorted by score desc (ties: notes by editedAt ?? updatedAt desc)
counts = per-group counts of all.slice(0, TOTAL)
for each group g with results: want = min(MIN, available[g]); while counts[g] < want:
  take one from the group with the largest count that is > MIN (stop if none); counts[g]++
show per group (order Bookmarks, Notes, Commands) its top counts[g] items, then `+N more <kind>` if available[g] > counts[g]
```

Expanded groups (after `+N more`) show all of theirs; typing resets. `>` mode: only commands matching the rest, no limit.

- [ ] **Step 1: Write the failing tests:**
  - `matches without accents both ways`: note `Hóa đơn điện nước`; typing `hoa don` lists it with `<mark>` covering `Hóa đơn` (check `mark` texts `['Hóa', 'đơn']` or one range `Hóa đơn`); typing `HÓA` also matches; a note `Đà Lạt` matches `da lat`.
  - `subsequence matches rank below substrings`: bookmarks `Playwright docs` and `PWD manual`; query `pwd` → both listed, `PWD manual` first.
  - `start of title beats a word start beats mid-word`: notes `plan Q1`, `my plan`, `explanation`; query `plan` → that order.
  - `searches visible text only` (Review Focus 1): note `<img data-img="abc123">hello`; query `abc123` → `No results`; `hello` → found.
  - `titles render as text` (Review Focus 2): bookmark title `<img src=x onerror=alert(1)>` and note msg `&lt;b&gt;bold&lt;/b&gt;`; query `img` / `bold` → `#palette_list img[onerror]` is null and the title text equals the raw string.
  - `trash and empty notes never match`: trash note `secret plan`, query `secret` → `No results`.
  - `groups with nothing are hidden; No results when nothing matches`.
  - `12 rows in total with at least 2 per group`: 20 bookmarks and 20 notes all matching `x`, bookmarks scoring higher; 12 rows excluding `more`; notes count is 2; `+8 more bookmarks` ... check `data-kind="more"` rows' text are `+N more bookmarks` and `+18 more notes` with N = 20 − shown.
  - `a group with few results gives its share to others`: 1 bookmark, 20 notes → 1 bookmark row, 11 note rows.
  - `+N more expands the group and resets on typing`: Enter on the `more` row (select with arrows) → that group shows all, the selection is on the first newly shown row; typing another char → limits apply again.
  - `> lists only commands, all of them`: `>` → every command (`New note`, `Sort notes`, `Settings`, `Workspace 0`, `Workspace 1`, `Trash`, `Next wallpaper`, `Previous wallpaper`, `Backup`) with 2 workspaces; `>work` → only `Workspace 0`, `Workspace 1`.
  - `results follow memory`: open, type `foo`; `chrome.storage.local.simulateExternalChange` adds a note `foo bar` (newer `updatedAt`) in workspace 0, `app.advance(1000)`, type another char and delete it → the new note is listed.
  - `note rows show their workspace`: a match in workspace 1 has subtitle `WS 1`.
- [ ] **Step 2:** `yarn test test/palette.test.js` — new tests FAIL.
- [ ] **Step 3:** Implement the matcher, extraction, ranking and limits as above; escape every title/subtitle (a small `escapeHtml`) before inserting `<mark>`.
- [ ] **Step 4:** `yarn test` — all pass; `yarn lint` clean.
- [ ] **Step 5:** `yarn build`, commit:

```bash
git add src app/js test
git commit -m "feat(palette): accent-insensitive fuzzy search with dynamic limits"
```

---

### Task 4: Actions

**Files:**
- Modify: `src/palette.js`, `src/noter.js` (add `noter.reveal`), `app/css/index.css` (flash animation)
- Test: `test/palette.test.js`

**Interfaces:**
- Consumes: `noter.switchWorkspace(n)`, `noter.createObject()`, `noter.add(note)`, `noter.save()`, `noter.sort()`, `event.emit('menu_wallpaper', '1' | '-1')` (the menu's handler steps and rereads slots), `event.emit('setting_open')`, `event.emit('setting_backup')`, `storage.config.number_of_workspace` (default 2).
- Produces: `noter.reveal(id: string): Promise<boolean>` — if the note is in memory and not trash: switch to its workspace when different (await), add class `note-flash` to `#noteid_<id>` (removed on `animationend` or after 1200ms), focus its editor with the caret at the end; resolves `false` (doing nothing) when the note is gone.

- [ ] **Step 1: Write the failing tests:**
  - `Enter on a bookmark opens it in this tab; Ctrl+Enter and Ctrl+click in a new tab`: `chrome.tabs.opened` gets `{ op: 'update', url }`; with `ctrlKey` `{ op: 'create', url, active: false }`; middle click (`auxclick`, `button: 1`) the same as Ctrl+click; the palette closes each time.
  - `Enter on a note in another workspace switches and reveals it`: boot on 0, note in 1; type its text, Enter → `app.ls('workspace') === 1`, `app.renderedNoteIds()` contains it, `app.noteEl(id)` has class `note-flash`, `document.activeElement` is its editor; after `app.advance(1300)` the class is gone. `chrome.storage.local.writes` gains no `set` of that note's key. Ctrl+Enter on a note does the same as Enter.
  - `Enter on a note in this workspace does not switch`: `ls('workspace')` unchanged, flash present.
  - `a note removed while open does nothing` (Review Focus 5): open, type, then `simulateExternalChange({ [`note_${id}`]: { oldValue: n } })` with the id in `noter.saved` (booted from storage, so it is) and `app.advance(1000)`; Enter → palette closed, `ls('workspace')` unchanged, no error.
  - `commands run`: `New note` → one more stored note, centered (`x === (1600 - 300) / 2` rounded down), its editor focused; `Sort notes` → stored notes' `updatedAt` bumped; `Workspace 1` → `ls('workspace') === 1`; `Trash` → `-1`; `Settings` → `#setting_box` lacks `hidden`; `Next wallpaper` → `#wall` background changes as in `test/menu.test.js`'s next test; `Backup` → same observable as the existing backup test (download link created).
  - `clicking a row runs it like Enter`.
- [ ] **Step 2:** `yarn test test/palette.test.js` — new tests FAIL.
- [ ] **Step 3:** Implement: bookmark → `chrome.tabs.update({ url })` or `chrome.tabs.create({ url, active: false })` with Ctrl/Cmd (Enter or click) or middle click; note → `palette.close({ restoreFocus: false })` then `noter.reveal(id)`; command → close without focus restore, then run. `noter.reveal` in `src/noter.js`; CSS `@keyframes note-flash` (two quick `box-shadow: 0 0 0 4px #7aa7ff` pulses, ~1s) applied by `.note.note-flash`. Errors from actions go to `logger.error('palette: <id> failed', error)`.
- [ ] **Step 4:** `yarn test` — all pass; `yarn lint` clean.
- [ ] **Step 5:** `yarn build`, commit:

```bash
git add src app test
git commit -m "feat(palette): open bookmarks, reveal notes, run commands"
```

---

### Task 5: Check in Chrome

- [ ] **Step 1:** `yarn build`; in `chrome://extensions` reload the unpacked `app/`; open a new tab.
- [ ] **Step 2:** Check by hand: Ctrl+P inside a note opens the palette and no print dialog; `hoa don` finds a note with “Hóa đơn”; Enter on a note in another workspace switches and flashes it; Ctrl+Enter on a bookmark opens a background tab; the 12-row list fits without awkward scrolling on the real screen (adjust `TOTAL` if not, then rerun `yarn test`).
- [ ] **Step 3:** If anything changed, `yarn test`, `yarn build`, commit `fix(palette): …`.
