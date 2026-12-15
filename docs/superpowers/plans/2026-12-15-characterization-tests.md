# Characterization Tests Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Một bộ test Vitest + jsdom chốt hành vi hiện tại của SEIN, qua DOM / `chrome.storage` / `fetch`, để làm lưới an
toàn trước khi refactor.

**Architecture:** Mỗi test nạp markup thật của `app/index.html` vào jsdom, cài fake `chrome` và fake `fetch`, rồi
`import('src/index.js')` để boot app thật. Test chỉ thao tác và kiểm tra qua DOM, fake chrome, localStorage và các request
đã ghi lại; không import module nội bộ trong `src/`.

**Tech Stack:** Vitest, jsdom, Node ESM. Không đổi webpack.

**Spec:** `docs/superpowers/specs/2026-12-15-characterization-tests-design.md`

## Global Constraints

- Không sửa file nào trong `src/` hay `app/`. Nếu một test chỉ viết được bằng cách sửa source, dừng lại và báo.
- Test không import gì từ `src/` ngoài `src/index.js` (qua `bootApp`). Không gọi `noter.*`.
- Hành vi trông như bug vẫn được chốt nguyên trạng, kèm comment `// CURRENT BEHAVIOR: <giải thích>`.
- Mốc 30 ngày của thùng rác chốt chính xác; debounce push, throttle cross-tab, cooldown pull, chu kỳ `clearTrash` chỉ
  chốt dạng — tua thời gian dư hẳn (5 s cho debounce, 1 ngày cho `clearTrash`).
- `sort` chỉ kiểm tra tính chất (không chồng nhau, trong khung, bump `updatedAt`), không chốt toạ độ.
- Không commit dữ liệu thật của người dùng; fixture tự tạo.
- Prettier: không chấm phẩy, nháy đơn, trailing comma, 2 space, 120 ký tự. `yarn lint` phải sạch.
- `vitest`, `jsdom` thêm vào `dependencies` (giống tool hiện có).
- Commit thẳng lên `master`.

## Review Focus

- Server trả 500 khi push → `push_date` vẫn tiến lên, note đó không được đẩy lại (CURRENT BEHAVIOR) — Task 4.
- Dữ liệu cùng shape với máy thật (`id` dạng string, `number_of_workspace: 3`, note ở workspace 2) boot và xoay vòng
  workspace đúng — Task 3.
- Nội dung note có HTML (`<b>`, `<img>`) được lưu nguyên vẹn vào `chrome.storage.local` — Task 2.
- Sort khi workspace hiện tại không có note → không đổi gì, không ghi storage — Task 5.
- Pull trả về note thuộc workspace khác → được lưu nhưng không render ở workspace hiện tại — Task 4.

---

## File Structure

- `vitest.config.js` — jsdom, `include: ['test/**/*.test.js']`, `environmentOptions.jsdom.pretendToBeVisual: true`.
- `test/helpers/fakeChrome.js` — fake `chrome` API.
- `test/helpers/fakeFetch.js` — fake `fetch` ghi lại request.
- `test/helpers/bootApp.js` — dựng DOM, cài fake, boot app, trả helper thao tác.
- `test/helpers/fixtures.js` — `NOW`, `SYNC_URL`, `makeNote()`, mẫu backup.
- `test/app.boot.test.js`, `test/noter.notes.test.js`, `test/noter.workspace.test.js`, `test/noter.sync.test.js`,
  `test/noter.sort.test.js`, `test/modules.test.js`.
- Sửa: `package.json` (deps + scripts), `CLAUDE.md` (mục Commands và câu "There are no tests").

---

### Task 1: Harness và smoke test

**Files:**
- Create: `vitest.config.js`, `test/helpers/fakeChrome.js`, `test/helpers/fakeFetch.js`, `test/helpers/bootApp.js`,
  `test/helpers/fixtures.js`, `test/app.boot.test.js`
- Modify: `package.json`, `CLAUDE.md`

**Interfaces:**
- Produces (`fixtures.js`):
  - `NOW = Date.UTC(2026, 11, 15, 12, 0, 0)`; `DAY = 864e5`
  - `SYNC_URL = 'https://sync.test/api#s3cret'`
  - `makeNote(overrides) -> { id: string, msg: 'note', x: 100, y: 100, w: 300, h: 100, workspace: 0, status: 'default', updatedAt: NOW - DAY, ...overrides }`
    (id mặc định tăng dần `'1000'`, `'1001'`… để xác định. Id phải là chuỗi số, vì app dùng `+id` khi kéo thả.)
- Produces (`fakeChrome.js`): `createFakeChrome({ local = {}, topSites = [], bookmarkTree = [{ children: [{ title: 'Bookmarks bar', parentId: '0', children: [] }] }] })` trả về:
  - `storage.local.get(keys?, cb?)`: `keys` là undefined/null (tất cả), string, hoặc mảng; trả Promise và gọi `cb` nếu có.
  - `storage.local.set(obj, cb?)`: lưu bản **structuredClone**, rồi bắn listener `onChanged` (bất đồng bộ, microtask)
    với `({ [key]: { oldValue, newValue } }, 'local')`.
  - `storage.onChanged.addListener(fn)`
  - `storage.local.data` — object dữ liệu hiện tại (để test đọc).
  - `simulateExternalChange(changes, namespace = 'local')` — gọi listener như một tab khác ghi (không đổi `data`).
  - `topSites.get(cb)`, `bookmarks.getTree(cb)`, `bookmarks.onCreated|onRemoved|onChanged|onMoved.addListener(fn)`,
    `bookmarks.fire(name)` (gọi các listener của sự kiện đó).
  - `runtime.getURL(p) -> 'chrome-extension://test' + p`
- Produces (`fakeFetch.js`): `createFakeFetch({ GET = { data: [] }, POST = { ok: true }, status = 200 })` trả về hàm
  `fetch(url, init)` có `.requests: Array<{ url, method, headers, body }>` (`body` đã `JSON.parse` nếu có),
  `.respond(method, json, status = 200)` để đổi response.
- Produces (`bootApp.js`): `bootApp(opts) -> Promise<App>`
  - `opts`: `{ localStorage?: Record<string, any>` (helper tự `JSON.stringify` từng value)`, chromeLocal?, topSites?, bookmarkTree?, fetch?: {GET, POST, status}, viewport = { w: 1600, h: 900 } }`
  - `App`: `{ chrome, fetch, click(target), typeInNote(id, html, key = 'a'), mouse(type, target, { clientX, clientY, buttons }), noteEl(id), renderedNoteIds(), storedNotes(), ls(key), advance(ms), flush() }`
    - `target` là selector string hoặc Element; `click` dispatch `MouseEvent('click', { bubbles: true })` rồi `flush()`.
    - `typeInNote`: đặt `innerHTML` của `[note-editor-id="<id>"]`, đặt caret (Range collapsed) ở cuối editor, dispatch
      `KeyboardEvent('keyup', { key, bubbles: true })`, rồi `flush()`.
    - `mouse(type, target)`: `mousedown` dispatch lên `target`; `mousemove`/`mouseup` dispatch lên `window` khi `target` null.
    - `ls(key)`: `JSON.parse(localStorage[key])` (undefined nếu không có).
    - `storedNotes()`: `chrome.storage.local.data.notes ?? []`.
    - `renderedNoteIds()`: id (bỏ tiền tố `noteid_`) của các `.note` trong `#note_box`, theo thứ tự DOM.
    - `advance(ms)`: `await vi.advanceTimersByTimeAsync(ms)`; `flush()`: `advance(0)` vài vòng cho tới khi hết
      microtask (đủ để chuỗi `fetch → clearTrash → push → pull` khi boot chạy xong).

- [ ] **Step 1: Cài công cụ**

Run: `yarn add vitest jsdom` rồi thêm scripts `"test": "vitest run"`, `"test:watch": "vitest"` vào `package.json`.

- [ ] **Step 2: Viết `vitest.config.js` và các helper theo Interfaces ở trên**

`bootApp` theo thứ tự: `vi.useFakeTimers({ now: NOW, toFake: [...default, 'requestAnimationFrame', 'cancelAnimationFrame'] })`
→ `vi.resetModules()` → `localStorage.clear()` và seed → đặt `document.body.innerHTML` = phần body của `app/index.html`
(bỏ `<script>`) → `Object.defineProperty(document.documentElement, 'clientWidth'/'clientHeight')` theo `viewport` →
`globalThis.chrome = createFakeChrome(...)`, `globalThis.fetch = createFakeFetch(...)`, `window.alert = vi.fn()` →
`await import('../../src/index.js')` → `await flush()`.
Mỗi file test gọi `vi.useRealTimers()` trong `afterEach`.

Nếu jsdom không hỗ trợ truy cập phần tử theo id qua `window.<id>` (app dựa vào điều này), `bootApp` định nghĩa getter
`window[id]` cho mọi phần tử có `id` trong `document` (getter tra động bằng `getElementById`, vì note được thêm sau).

- [ ] **Step 3: Viết smoke test `test/app.boot.test.js`**

```js
it('boots with empty storage and merges default config', async () => {
  const app = await bootApp()
  expect(app.ls('config')).toEqual({ log_level: 'error', number_of_workspace: 2 })
  expect(document.querySelector('#btn_switch_workspace').innerHTML).toBe('0')
  expect(app.renderedNoteIds()).toEqual([])
})

it('keeps existing config values when merging defaults', async () => {
  const app = await bootApp({ localStorage: { config: { number_of_workspace: 3, sync_url: '' } } })
  expect(app.ls('config')).toEqual({ log_level: 'error', number_of_workspace: 3, sync_url: '' })
})

it('renders notes of workspace 0 from chrome.storage.local', async () => {
  const notes = [makeNote({ id: 'a' }), makeNote({ id: 'b', workspace: 1 })]
  const app = await bootApp({ chromeLocal: { notes, version: NOW - DAY } })
  expect(app.renderedNoteIds()).toEqual(['a'])
})
```

- [ ] **Step 4: Chạy test**

Run: `yarn test`
Expected: 3 passed.

- [ ] **Step 5: Kiểm tra test bắt được lỗi**

Tạm sửa default `number_of_workspace: 2` → `5` trong `src/index.js`, chạy `yarn test`, thấy test đầu FAIL; hoàn tác
(`git checkout src/index.js`).

- [ ] **Step 6: Cập nhật `CLAUDE.md`**

Thay "There are no tests. To try changes, …" bằng: `yarn test` chạy Vitest + jsdom trong `test/`; test boot app thật
qua `test/helpers/bootApp.js` với fake `chrome`/`fetch` và chốt hành vi hiện tại (characterization) — test chỉ đi qua
DOM/storage/request, không import module nội bộ. Giữ câu về việc load `app/` unpacked để thử tay. Thêm `yarn test` vào
khối Commands.

- [ ] **Step 7: Lint và commit**

Run: `yarn lint` (sạch), rồi
```bash
git add package.json yarn.lock vitest.config.js test CLAUDE.md
git commit -m "add vitest + jsdom test harness"
```

---

### Task 2: Vòng đời note

**Files:**
- Create: `test/noter.notes.test.js`

**Interfaces:**
- Consumes: `bootApp`, `makeNote`, `NOW`, `DAY` (Task 1).

- [ ] **Step 1: Viết các test**

Mỗi test boot với `chromeLocal: { notes: [...], version: NOW - DAY }` và `localStorage: { last_clear_trash: NOW }` (để
`clearTrash` không chạy).

- `renders note status and #mono class`: note `{ id: '1000', status: 'danger', msg: '#mono code' }` →
  `noteEl('1000').getAttribute('note-status') === 'danger'`, `noteEl('1000').classList.contains('note-ffm')`.
- `add note button creates a default note`: `click('#btn_add_note')` → `storedNotes()` có thêm 1 note với
  `{ msg: '', w: 300, h: 100, workspace: 0, status: 'default' }`, `id === String(Date.now())` lúc click,
  `updatedAt` là số; `chrome.storage.local.data.version` > version cũ; note mới có trong `renderedNoteIds()`.
  Stub `Math.random` trả `0.5` → `x === Math.floor(0.5 * (1600 - 500))`, `y === Math.floor(0.5 * (900 - 250))`.
- `typing saves msg and bumps updatedAt`: `advance(1000)` rồi `typeInNote('1000', 'hello <b>world</b>')` →
  note `1000` trong storage có `msg === 'hello <b>world</b>'`, `updatedAt === Date.now()`.
- `typing without change does not save`: ghi lại `version`, `typeInNote('1000', <msg hiện tại>)` → `version` không đổi.
- `html content round-trips`: `typeInNote('1000', '<img src="x.png"><br><b>b</b>')` → `msg` trong storage giữ nguyên chuỗi
  đó (so với `noteEl('1000').querySelector('.note-editor').innerHTML`).
- `text expansion date==`: `typeInNote('1000', 'date=', '=')` rồi `typeInNote('1000', 'date==', '=')` → `msg ===
  new Date(NOW).toLocaleDateString()` (bảng mã tính lúc import, thời gian giả = `NOW`).
- `text expansion name_X==`: tương tự với `name_Bob=` / `name_Bob==` → `msg === 'Hi sir, Bob &lt;3'`.
- `mark toggles status`: `click('[click-emit="note_mark:1000,primary"]')` → storage `status === 'primary'`,
  DOM `note-status === 'primary'`; click lần hai → `'default'`.
- `remove empty note deletes it`: note `{ id: '1001', msg: '<br> ' }`, `click('[click-emit="note_remove:1001"]')` → không còn
  trong storage, không còn trong DOM.
- `remove non-empty note moves it to trash`: note `1000` → storage `workspace === -1`, `removeAt === Date.now()`,
  `updatedAt === Date.now()`; không còn trong DOM.
- `drag moves note and clamps to viewport`: `mouse('mousedown', '#noteid_1000 .note-controls', { clientX: 110, clientY: 110 })`,
  `mouse('mousemove', null, { clientX: 500, clientY: 300 })`, `mouse('mouseup', null, { clientX: 500, clientY: 300 })` →
  storage `x === 490`, `y === 290`, `updatedAt` mới. Lần kéo thứ hai tới `{ clientX: 5000, clientY: -50 }` →
  `x === 1600`, `y === 0`.

- [ ] **Step 2: Chạy**

Run: `yarn test test/noter.notes.test.js`
Expected: tất cả PASS. Test nào fail vì hành vi thật khác mô tả ở đây: đọc code, sửa kỳ vọng theo hành vi thật, thêm
`// CURRENT BEHAVIOR:` nếu hành vi đó trông như bug.

- [ ] **Step 3: Kiểm tra test bắt được lỗi**

Tạm đổi `noter.notes[index].workspace = -1` thành `= 0` trong `src/noter.js` → test trash FAIL; hoàn tác.

- [ ] **Step 4: Lint và commit**

```bash
git add test/noter.notes.test.js test/helpers
git commit -m "test: note lifecycle characterization"
```

---

### Task 3: Workspace và thùng rác

**Files:**
- Create: `test/noter.workspace.test.js`

**Interfaces:**
- Consumes: Task 1.

- [ ] **Step 1: Viết các test**

- `switch cycles 0 -> 1 -> trash -> 0 with 2 workspaces`: sau mỗi `click('#btn_switch_workspace')`, kiểm tra
  `ls('workspace')` lần lượt `1`, `-1`, `0` và `#btn_switch_workspace.innerHTML` lần lượt `'1'`, `'🗑️'`, `'0'`;
  `renderedNoteIds()` chỉ chứa note của workspace đó.
- `real-shaped data with 3 workspaces`: `localStorage: { config: { log_level: 'error', number_of_workspace: 3 }, workspace: 0 }`,
  notes ở workspace `0`, `2`, `-1` (id dạng string như `'1712345678901'`) → chu kỳ `1, 2, -1, 0`; ở workspace 2 thấy
  đúng note workspace 2.
- `boot from trash workspace goes back to 0`: `localStorage: { workspace: -1 }` → `ls('workspace') === 0`, nút hiển thị
  `'0'`, render note workspace 0.
- `remove inside trash deletes permanently`: boot ở workspace 0, chuyển tới thùng rác bằng nút, xoá một note trong
  thùng rác → mất khỏi storage.
- `clearTrash on boot drops trash older than 30 days`: không seed `last_clear_trash`; notes trong thùng rác có
  `removeAt` là `NOW - 31 * DAY` (mất) và `NOW - 29 * DAY` (còn); note thường không đụng tới; `ls('last_clear_trash') === NOW`.
- `clearTrash does not run again soon`: `last_clear_trash: NOW - 3600e3` và note thùng rác `removeAt: NOW - 31 * DAY`
  → note vẫn còn. Với `last_clear_trash: NOW - DAY` → note bị xoá.

- [ ] **Step 2: Chạy** — `yarn test test/noter.workspace.test.js`, tất cả PASS (xử lý lệch như Task 2 Step 2).

- [ ] **Step 3: Kiểm tra bắt lỗi** — tạm đổi `864e5 * 30` thành `864e5 * 32` → test 30 ngày FAIL; hoàn tác.

- [ ] **Step 4: Lint và commit** — `git commit -m "test: workspace and trash characterization"`.

---

### Task 4: Sync với server và giữa các tab

**Files:**
- Create: `test/noter.sync.test.js`

**Interfaces:**
- Consumes: Task 1 (`app.fetch.requests`, `app.fetch.respond`, `app.chrome.simulateExternalChange`, `SYNC_URL`).

- [ ] **Step 1: Viết các test**

Trừ khi ghi khác, seed `config: { log_level: 'error', number_of_workspace: 2, sync_url: SYNC_URL }`,
`last_clear_trash: NOW`.

Push:
- `no sync_url means no requests`: không có `sync_url`; boot, gõ vào note, `advance(5000)` → `fetch.requests.length === 0`.
- `boot pushes notes changed since push_date`: `push_date: NOW - 3600e3`; notes `old` (`updatedAt: NOW - 7200e3`),
  `new` (`updatedAt: NOW - 600e3`), `blank` (`updatedAt: NOW - 600e3`, `msg: ''`) → request đầu là
  `{ method: 'POST', url: 'https://sync.test/api' }`, headers có `'X-Secret': 's3cret'` và
  `'Content-Type': 'application/json'`, `body.notes.map(n => n.id)` là `['new']`; `ls('push_date') === NOW`.
- `nothing to push still advances push_date`: mọi note cũ hơn `push_date` → không có POST; `ls('push_date') === NOW`.
- `edits are batched into one POST`: sau boot, xoá `requests`; gõ 3 lần cách nhau `advance(100)` → chưa có POST;
  `advance(5000)` → đúng 1 POST chứa note vừa sửa với `msg` cuối cùng.
- `server error on push still advances push_date`: `fetch.respond('POST', { error: 'x' }, 500)`; gõ, `advance(5000)` →
  `ls('push_date')` bằng thời điểm push. `// CURRENT BEHAVIOR: push ignores the HTTP status, so a failed push is never retried.`

Pull:
- `boot pulls with date and exclude`: `pull_date: NOW - 3600e3`, `push_date: NOW`; notes `L1` (`updatedAt: NOW - 1800e3`),
  `L2` (`updatedAt: NOW - 7200e3`) → GET url đúng bằng
  `` `https://sync.test/api?date=${NOW - 3600e3}&exclude=L1:${NOW - 1800e3}` ``, header `X-Secret: 's3cret'`.
- `pull merges by newest updatedAt`: GET trả `{ data: [{ raw: L2 với msg 'server', updatedAt: NOW - 300e3 }, { raw: L3 mới }, { raw: L1 với msg 'stale', updatedAt: NOW - DAY }] }`
  → storage: `L2.msg === 'server'`, có `L3`, `L1` giữ msg local; DOM của `L2` hiển thị `'server'`;
  `ls('pull_date') === NOW`.
- `pulled note of another workspace is stored but not rendered`: GET trả note workspace 1 → có trong `storedNotes()`,
  không có trong `renderedNoteIds()`.
- `pull within cooldown sends no GET`: `pull_date: NOW - 1000` → không có request GET.
- `first pull with no pull_date`: không seed `pull_date` → GET url `https://sync.test/api?date=0&exclude=`.
  `// CURRENT BEHAVIOR: exclude is empty because updatedAt >= NaN is false.`

Cross-tab:
- `newer version from another tab replaces notes`: `simulateExternalChange({ notes: { newValue: [makeNote({ id: 'x' })] }, version: { newValue: <version hiện tại> + 1 } })`,
  `advance(500)` (qua throttle) → `renderedNoteIds()` là `['x']`.
- `older or equal version is ignored`: version bằng hiện tại → DOM không đổi.
- `non-local namespace is ignored`: namespace `'sync'` → DOM không đổi.

- [ ] **Step 2: Chạy** — `yarn test test/noter.sync.test.js`, tất cả PASS (xử lý lệch như Task 2 Step 2).

- [ ] **Step 3: Kiểm tra bắt lỗi** — tạm đổi điều kiện merge `<` thành `>` trong `noter.pull` → test merge FAIL; hoàn tác.

- [ ] **Step 4: Lint và commit** — `git commit -m "test: sync characterization"`.

---

### Task 5: Sort

**Files:**
- Create: `test/noter.sort.test.js`

**Interfaces:**
- Consumes: Task 1.

- [ ] **Step 1: Viết helper cục bộ và các test**

Helper trong file test: `overlaps(a, b, spacing = 10)` cùng công thức với spec (hai hình chữ nhật cách nhau dưới
`spacing` là chồng). Fixture: 6 note workspace 0 với kích thước khác nhau (`300×100`, `300×200`, `250×150`, `400×120`,
`200×300`, `300×100`), toạ độ lộn xộn, `updatedAt: NOW - DAY`; 1 note workspace 1 ở `{ x: 7, y: 7 }`.

- `sort packs current workspace without overlap`: `mouse('mousedown', '#btn_sort_note', { clientX: 0, clientY: 0 })`,
  `mouse('mouseup', null, {...})` → với mọi cặp note workspace 0 trong `storedNotes()`, `!overlaps(a, b)`; mỗi note
  `x >= 0`, `y >= 0`, `x + w <= 1550`, `y + h <= 900`; mỗi `updatedAt === Date.now()`; DOM `transform` khớp `x/y` lưu.
- `sort does not touch other workspaces`: note workspace 1 vẫn `{ x: 7, y: 7, updatedAt: NOW - DAY }`.
- `drag on sort button packs into the dragged area`: mousedown tại `(0, 0)`, `mousemove` với `{ clientX: 900, clientY: 500, buttons: 1 }`,
  `advance(200)`, mouseup → mọi note workspace 0 nằm trong `x + w <= 900`, `y + h <= 600`, không chồng nhau.
- `sort on empty workspace changes nothing`: fixture riêng chỉ có note workspace 0, `localStorage.workspace: 1` →
  mousedown nút sort → `chrome.storage.local.data.version` không đổi.

- [ ] **Step 2: Chạy** — `yarn test test/noter.sort.test.js`, tất cả PASS. Nếu test vùng kéo fail vì fixture không vừa
  `900×600`, giảm kích thước fixture chứ không nới kỳ vọng.

- [ ] **Step 3: Kiểm tra bắt lỗi** — tạm xoá dòng `note.updatedAt = Date.now()` đầu tiên trong `noter.sort` → test FAIL;
  hoàn tác.

- [ ] **Step 4: Lint và commit** — `git commit -m "test: sort characterization"`.

---

### Task 6: Các module còn lại

**Files:**
- Create: `test/modules.test.js`; thêm `BACKUP_FIXTURE` vào `test/helpers/fixtures.js`

**Interfaces:**
- Consumes: Task 1.
- Produces: `BACKUP_FIXTURE` — object `{ local: { notes: [2 note], version, wallpapers: [3 mục], wallpaper_videos_0: 'video/w0.mp4', wallpaper_videos_1: 'video/w1.mp4', wallpaper_videos_2: 'video/w2.mp4' }, storage: { config: '{"log_level":"error","number_of_workspace":3}', workspace: '0', pull_date: '<số>', push_date: '<số>', last_clear_trash: '<số>', wallpapers: '[...]', 'bookmark:parent:tools-5': '"close"' } }`
  (giá trị trong `storage` là chuỗi đã JSON-encode, như backup thật).

- [ ] **Step 1: Viết các test**

Wallpaper:
- `first boot seeds wallpapers`: boot rỗng → `chrome.storage.local.data.wallpapers.length === 12` (3 mặc định + 9
  `{ url: 'img/placeholder.png', editbale: true }`), có `wallpaper_videos_0..2 = 'video/w0.mp4'…`;
  `ls('wallpapers')` chỉ gồm wallpaper active (`img/w0.jpg`); `#wall.style.backgroundImage` chứa `img/w0.jpg`; sau
  `flush()` `#wall_video` có `<source src` chứa `video/w0.mp4`.

Bookmark (fixture `topSites: [{ url: 'https://a.test/', title: 'A' }]`, tree có `Bookmarks bar` (`parentId: '0'`) chứa
link `B` và thư mục `tools` (`parentId: '5'`) chứa link `C`):
- `renders most visited and bookmark tree`: `#bookmark_bar` có nhãn `Most visited`, `Bookmarks bar`, `tools`; link
  `https://a.test/` có `img` src `chrome-extension://test/_favicon/?pageUrl=https://a.test/`.
- `header click toggles and persists`: click `[data-parent-id="tools-5"]` → class cha là `parent close`,
  `ls('bookmark:parent:tools-5') === 'close'`; click lại → `open`.
- `stored state is applied`: seed `'bookmark:parent:tools-5': 'close'` → render ra `parent close`.
- `bookmark change re-renders`: đổi fixture tree, `chrome.bookmarks.fire('onCreated')`, `flush()` → thấy link mới.

Setting:
- `open and close`: `click('#btn_settings')` → `#setting_box` không có class `hidden`,
  `#setting_config_input.value === JSON.stringify(<config>, null, 2)`; `click('.setting-close')` → có `hidden`.
- `save valid config`: đặt textarea `'{"log_level":"debug","number_of_workspace":4}'`, click
  `[click-emit="setting_config_save"]` → `ls('config')` bằng object đó, `alert` gọi với `'Save config success'`.
- `save invalid config`: textarea `'{bad'` → `ls('config')` không đổi, `alert` gọi với `'Parse and save config error'`.
- `toggle wallpaper`: mở setting, `flush()`, click ô wallpaper index 1 → `chrome.storage.local.data.wallpapers[1].active === true`,
  `ls('wallpapers')` có 2 mục; ô có class `active`.
- `backup downloads local and storage`: spy `URL.createObjectURL` (ghi lại Blob) và `HTMLAnchorElement.prototype.click`;
  click `[click-emit="setting_backup"]`, `flush()` → JSON của Blob có `local` deep-equal `chrome.storage.local.data`
  và `storage.config === localStorage.config`; tên file `download` bắt đầu bằng `sein-backup-`.
- `restore writes localStorage and chrome.storage`: spy `HTMLInputElement.prototype.click` để gắn
  `files = [new File([JSON.stringify(BACKUP_FIXTURE)], 'b.json')]` và dispatch `change`; click
  `[click-emit="setting_restore"]`, flush tới khi `alert` được gọi với `'Restore completed'` → mọi key trong
  `BACKUP_FIXTURE.storage` có `localStorage[key] === value`; `chrome.storage.local.data.notes` deep-equal
  `BACKUP_FIXTURE.local.notes`. Bỏ qua lỗi "not implemented" của `location.reload` trong jsdom (stub nếu cần).

Emitter và modal:
- `click-emit is found up to 5 ancestors`: chèn chuỗi 5 `span` lồng nhau vào `#btn_add_note`, click span trong cùng →
  thêm 1 note. Chuỗi 6 cấp → không thêm note.
- `image in note opens modal`: note `msg: '<img src="x.png">'`, click ảnh → `#modal` có class `modal-show`,
  `#modal_content img` có `src` chứa `x.png`; click `#modal` → mất `modal-show`.

- [ ] **Step 2: Chạy** — `yarn test test/modules.test.js`, tất cả PASS (xử lý lệch như Task 2 Step 2).

- [ ] **Step 3: Kiểm tra bắt lỗi** — tạm đổi `up > 5` thành `up > 6` trong `src/core/emitter.js` → test 6 cấp FAIL; hoàn tác.

- [ ] **Step 4: Chạy toàn bộ, lint, commit**

Run: `yarn test` (tất cả PASS, chạy 3 lần liên tiếp đều xanh để chắc không chập chờn) và `yarn lint` (sạch), rồi
`git commit -m "test: wallpaper, bookmark, setting, emitter, modal characterization"`.

- [ ] **Step 5: Báo cáo**

Liệt kê mọi chỗ `// CURRENT BEHAVIOR:` (`grep -rn "CURRENT BEHAVIOR" test`) và mọi hành vi không test được trong jsdom,
để chủ dự án quyết định khi refactor.
