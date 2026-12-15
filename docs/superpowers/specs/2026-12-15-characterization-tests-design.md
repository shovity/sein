# Characterization tests cho SEIN — thiết kế

## Mục đích và lý do

Chủ dự án sắp refactor toàn bộ app, nặng nhất là `src/noter.js`. Hiện repo không có test nào. Bộ test này là lưới an
toàn: nó chốt **hành vi hiện tại** để sau refactor chạy lại và biết ngay cái gì đã đổi.

Vì phần ruột sắp bị viết lại, test chỉ được bám vào những ranh giới sẽ còn tồn tại sau refactor:

1. **Dữ liệu đã lưu** — shape của `notes`/`version`/`wallpapers`/`wallpaper_videos_N` trong `chrome.storage.local`, và
   các key localStorage (`config`, `workspace`, `pull_date`, `push_date`, `wallpapers`, `last_clear_trash`,
   `bookmark:parent:*`). Dữ liệu của người dùng hiện tại phải còn đọc được.
2. **Giao thức sync với server** — `POST <url>` body `{ notes }`, `GET <url>?date=<pull_date>&exclude=id:updatedAt,...`,
   header `X-Secret`, response `{ data: [{ raw: note }] }`. Server không đổi theo refactor.
3. **Định dạng backup** — file JSON `{ local, storage }`; backup cũ phải restore được.
4. **Hành vi người dùng thấy được qua DOM** — các id trong `app/index.html` và cơ chế `click-emit`.

## Mục tiêu

- `yarn test` chạy toàn bộ trong vài giây, không cần Chrome, không cần mạng.
- Test khởi động **app thật**: nạp markup của `app/index.html`, cài fake `chrome`, rồi import `src/index.js`.
- Phủ kỹ noter; phủ mức cơ bản các module còn lại (wallpaper, bookmark, setting, modal, emitter).
- Test không import trực tiếp `src/noter.js` hay gọi `noter.*`; chỉ thao tác qua DOM / fake chrome / fetch và kiểm tra
  qua DOM / fake chrome / fetch.

## Không làm (non-goals)

- Không chốt hành vi cho note kiểu cũ (thiếu `updatedAt`/`removeAt`) và backup kiểu cũ (trường `notes` ở cấp ngoài
  cùng). Chủ dự án chỉ dùng một máy; backup thật cho thấy mọi note đều có `updatedAt` và note trong thùng rác đều có
  `removeAt`. Refactor được phép bỏ nhánh restore `notes` cũ.

- Không sửa code trong `src/` (kể cả bug thấy được). Refactor là việc riêng, sau.
- Không test kéo thả / resize bằng toạ độ pixel thật (jsdom không có layout). Chỉ kiểm tra phần logic quan sát được
  (ví dụ: mousedown → mousemove → mouseup trên `note-move-id` thì `x/y` trong storage đổi và `updatedAt` tăng).
- Không Playwright, không test bundle `app/js/index.bundle.js` (test chạy trên `src/`).
- Không chốt chi tiết render của CSS/animation, wave click, HTML từng chữ.

## Anti-goals (coi là thất bại dù test vẫn xanh)

- Test vỡ khi đổi tên hàm/biến nội bộ hoặc tách file trong `src/` mà hành vi không đổi.
- Test chốt toạ độ cụ thể của `sort` — refactor phải được phép đổi thuật toán.
- Test chập chờn do phụ thuộc thời gian thật hay `Math.random`.

## Các hướng đã cân nhắc

- **A. Vitest + jsdom, test mức toàn app (đã chọn).** Nhanh, sống sót qua refactor nội bộ. Đổi lại: không có layout
  thật; đổi id HTML thì phải sửa test (id vốn là API của app).
- **B. Playwright nạp extension trong Chrome thật.** Sát thực tế nhất, test được kéo thả, nhưng nặng, chậm, dễ chập
  chờn. Có thể bổ sung sau cho phần kéo thả.
- **C. Unit test từng hàm `noter.*`.** Nhanh viết nhưng vỡ ngay khi API nội bộ đổi — ngược với mục đích.

Chủ dự án chọn A.

## Thiết kế

### Công cụ

- `vitest` + `jsdom`, thêm vào `package.json` (cùng mục `dependencies` như các tool hiện có — cho nhất quán, *quyết
  định của Claude*). Script `"test": "vitest run"`, `"test:watch": "vitest"`.
- `vitest.config.js`: `environment: 'jsdom'`, `include: ['test/**/*.test.js']`.
- Test import `describe/it/expect/vi` từ `'vitest'` (không dùng globals) để ESLint không cần cấu hình thêm.
- Cập nhật `CLAUDE.md`: bỏ câu "There are no tests", thêm `yarn test` và mô tả ngắn harness.

### Harness (`test/helpers/`)

- **`fakeChrome.js`** — `chrome.storage.local` in-memory hỗ trợ cả kiểu Promise lẫn callback cho `get(keys?)` (string,
  mảng, không tham số = tất cả) và `set(obj)`; `set` bắn `chrome.storage.onChanged` listener với
  `{ key: { oldValue, newValue } }, 'local'` giống Chrome. Có hàm `simulateExternalChange(changes)` để mô phỏng tab khác
  ghi. `chrome.topSites.get(cb)`, `chrome.bookmarks.getTree(cb)` trả fixture cấu hình được; `chrome.bookmarks.on*`
  có `addListener` và cho phép bắn tay. `chrome.runtime.getURL(p)` trả `chrome-extension://test${p}`.
- **`fakeFetch.js`** — thay `global.fetch`, ghi lại từng request (url, method, headers, body đã parse), trả response
  cấu hình được theo method.
- **`bootApp.js`** — cho mỗi test:
  1. `vi.resetModules()`, xoá `localStorage`, reset fake chrome/fetch.
  2. Đọc `app/index.html`, đặt nội dung `<body>` (bỏ thẻ `<script>`) vào `document.body`.
  3. Cho phép seed trước: `localStorage` (vd. `config` có `sync_url`) và `chrome.storage.local` (vd. `notes`).
  4. Ép `documentElement.clientWidth/clientHeight` (vd. 1600×900) để `holder.w_w/w_h` xác định.
  5. `await import('../../src/index.js')`, rồi flush timer/microtask để `noter.fetch → clearTrash → push → pull` chạy
     xong.
  6. Trả về các helper: `click(selectorOrEl)` (dispatch click thật để đi qua delegated emitter), `typeInNote(id, html,
     key)` (đặt `innerHTML` rồi dispatch `keyup`), `storedNotes()`, `flush()`.
- **Thời gian**: `vi.useFakeTimers()` với `Date.now` giả, để kiểm soát debounce push (1000 ms), throttle sync, cooldown
  pull (10 s), `event.next` (`setTimeout 0`), ngưỡng thùng rác 30 ngày và chu kỳ `clearTrash` (8e7 ms).
- **Random**: stub `Math.random` khi cần kết quả xác định (vị trí note mới, chọn wallpaper).
- Mỗi file test boot app mới trong `beforeEach` — module có side effect lúc import (`modal.js`, `setting.js`,
  `waver.js`, `bookmark.js` đọc `window.<id>` ngay khi import).

### Các nhóm test (`test/*.test.js`)

**`noter.notes.test.js` — vòng đời note**
- Boot với `notes` có sẵn → chỉ note của workspace hiện tại được render vào `#note_box` (id `noteid_<id>`), đúng
  `note-status`, có class `note-ffm` khi nội dung có `#mono`.
- Click `#btn_add_note` → thêm 1 note: có `id`, `updatedAt`, `workspace` = workspace hiện tại, `w=300,h=100`,
  `status='default'`, `msg=''`; `chrome.storage.local` có `notes` và `version` mới.
- Gõ vào editor → `msg` = innerHTML, `updatedAt` tăng; gõ mà nội dung không đổi → không ghi.
- Text expansion: gõ `date==` (hai lần phím `=`) → được thay bằng ngày; `name_Bob==` → `Hi sir, Bob <3`.
- Đánh dấu màu (`note_mark`): bấm cùng màu lần hai thì về `default`.
- Xoá note rỗng → mất hẳn; xoá note có nội dung → `workspace=-1`, có `removeAt`, `updatedAt` mới; xoá khi đang ở thùng
  rác → mất hẳn.
- Kéo note (mousedown trên `.note-controls`, mousemove, mouseup) → `x/y` lưu lại, bị kẹp trong `[0, w_w]×[0, w_h]`,
  `updatedAt` tăng.

**`noter.workspace.test.js`**
- `#btn_switch_workspace` xoay vòng `0 → 1 → … → number_of_workspace-1 → -1 (🗑️) → 0`; `storage.workspace` cập nhật;
  render đúng note.
- Boot khi `workspace` đang là `-1` → về `0`.
- `clearTrash` khi boot: note trong thùng rác quá 30 ngày bị xoá, chưa quá thì giữ; không chạy lại nếu
  `last_clear_trash` còn trong 8e7 ms.

**`noter.sync.test.js` — giao thức server**
- Không có `sync_url` → không có request nào.
- Push: sau thay đổi + 1000 ms debounce → đúng một `POST <url>` với header `X-Secret` = phần sau `#`, body chỉ gồm note có
  `updatedAt > push_date` và `msg` khác rỗng; `push_date` cập nhật. Không có note nào cần đẩy → không POST nhưng vẫn
  cập nhật `push_date`. Nhiều thay đổi liên tiếp gộp thành một POST.
- Pull: `GET <url>?date=<pull_date|0>&exclude=<id:updatedAt,...>` (exclude là note có `updatedAt >= pull_date`); merge
  giữ bản `updatedAt` lớn hơn, thêm note mới từ server, render lại và lưu; `pull_date` cập nhật. Cooldown 10 s: pull
  trong cooldown không gửi request.

**`noter.crosstab.test.js`**
- `onChanged` với `version` mới hơn → thay notes và render lại; `version` cũ hơn hoặc bằng → bỏ qua; namespace khác
  `local` → bỏ qua.

**`noter.sort.test.js` — chỉ kiểm tra tính chất**
- `mousedown` trên `#btn_sort_note` (nút này không dùng `click-emit`). Fixture để dư chỗ trên màn hình, vì khi chật
  thuật toán rơi về vị trí ngẫu nhiên và có thể chồng nhau.
- Sau đó → mọi note của workspace hiện tại: không chồng nhau (theo khoảng cách `spacing` 10), nằm trong
  vùng màn hình khi xếp vừa; `updatedAt` tăng; note ở workspace khác không bị động tới; kết quả được lưu.

**`app.test.js` — các module còn lại, mức cơ bản**
- `storage.config` được merge default `{ log_level: 'error', number_of_workspace: 2 }` mà không ghi đè giá trị có sẵn.
- Wallpaper lần đầu: `chrome.storage.local` có `wallpapers` (3 mặc định + 9 placeholder) và `wallpaper_videos_0..2`;
  `#wall` có background là wallpaper active; localStorage `wallpapers` chỉ chứa wallpaper active.
- Bookmark: render nhóm "Most visited" từ `topSites` và cây bookmark; click header nhóm → toggle `open/close`, lưu
  `bookmark:parent:<id>`; sự kiện `chrome.bookmarks.onCreated` → render lại.
- Setting: mở/đóng `#setting_box`; ô config hiển thị JSON của `config`; lưu config hợp lệ → `storage.config` đổi; JSON
  lỗi → báo lỗi, không đổi. Bật/tắt wallpaper → cập nhật `active` trong `chrome.storage.local` và cache localStorage.
- Backup: file tải xuống chứa `{ local, storage }`. Restore một file backup mẫu (fixture) → `localStorage` và
  `chrome.storage.local` được ghi đúng. Fixture là dữ liệu **tự tạo**, cùng shape với backup thật của chủ dự án
  (12/2026): `local` có `notes`, `version`, `wallpapers`, `wallpaper_videos_0..2`; `storage` là các chuỗi đã
  JSON-encode (`config`, `workspace`, `pull_date`, `push_date`, `last_clear_trash`, `wallpapers`,
  `bookmark:parent:*`). Không commit dữ liệu thật (có secret sync và nội dung note).
- Emitter: click vào phần tử con lồng sâu trong một nút có `click-emit` vẫn kích hoạt hành động; quá 5 cấp cha thì
  không. Không test payload dạng `?a=1&b=2` vì app không dùng chỗ nào và chỉ quan sát được qua module nội bộ
  (*quyết định của Claude*).
- Modal: click ảnh trong note → modal mở; click nền modal → đóng.

### Mốc thời gian (*quyết định của Claude*)

- **Chốt chính xác** những mốc người dùng hoặc server thấy được: thùng rác giữ 30 ngày (note 29 ngày còn, 31 ngày mất).
- **Chỉ chốt dạng** cho các thông số nội bộ: debounce push, throttle cross-tab, cooldown pull, chu kỳ `clearTrash`. Ví
  dụ "nhiều lần sửa liên tiếp → một POST sau một lúc", "pull ngay sau pull → không request", "clearTrash vừa chạy thì
  không chạy lại ngay". Test tua thời gian dư hẳn (vd. 5 s cho debounce, 1 ngày cho `clearTrash`), để refactor chỉnh
  thông số mà không vỡ test.

### Hành vi lạ

Test chốt hành vi **hiện tại**, kể cả chỗ trông như bug. Mỗi chỗ như vậy có comment `// CURRENT BEHAVIOR:` giải thích,
để khi refactor chủ dự án chủ động quyết định giữ hay sửa (và sửa test tương ứng). Danh sách các chỗ này được liệt kê
lại trong báo cáo cuối.

## Để lại cho người thực hiện

- Cách tổ chức helper cụ thể, tên file test chi tiết, fixture dữ liệu.
- Cách flush promise/timer phù hợp với chuỗi async khi boot.
- Nếu jsdom thiếu API nào (`getSelection`/`Range` cho text expansion, `URL.createObjectURL`, `FileReader` với file
  giả) thì stub tối thiểu trong harness; nếu một hành vi thực sự không test được trong jsdom thì ghi rõ trong báo cáo
  thay vì bỏ qua lặng lẽ.
