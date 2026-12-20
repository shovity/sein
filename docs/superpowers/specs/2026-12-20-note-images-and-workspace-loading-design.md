# Ảnh trong note thành Blob, boot chỉ nạp workspace hiện tại

Ngày: 2026-12-20. Trạng thái: chờ duyệt. Tiếp nối `2026-12-20-storage-optimization-design.md`.

## Mục đích

Tốc độ mở tab là ưu tiên số một. Người dùng sẽ dán **rất nhiều ảnh** vào notes.

Số đo thật sau đợt tối ưu trước:

- Storage có tổng 2,6MB, trong đó 99% là một note trong thùng rác chứa 2 ảnh base64.
- Lần đọc `chrome.storage.local.get(null)` lúc boot mất 21–54ms.
- First paint ở khoảng 124ms, notes render xong ở khoảng 55–98ms. Vì vậy **không cần snapshot**.

Hai nguyên nhân gốc:

1. Ảnh nằm inline (`data:` URL) trong `msg`. Mỗi lần boot phải đọc và parse chúng, và mỗi phím gõ trong note có ảnh lại ghi cả ảnh.
2. Boot đọc **mọi** note, kể cả workspace khác và thùng rác.

## Mục tiêu

- Lúc boot chỉ đọc các note của workspace hiện tại cộng metadata wallpaper. Không đọc thùng rác, không đọc workspace khác.
- Ảnh trong note lưu dạng Blob trong IndexedDB, `msg` chỉ giữ tham chiếu. Cỡ một note không còn phụ thuộc số ảnh trong nó.
- Notes và ảnh của chúng hiện ra cùng lúc. Không có placeholder, không có ảnh hiện dần.
- Chuyển sang workspace khác vẫn tức thì. Chuyển sang thùng rác được phép đọc khi chuyển.
- Server sync giữ nguyên (người dùng chọn A): payload `push` vẫn chứa ảnh dạng `data:` URL trong `msg`.

## Ngoài phạm vi

- Đổi server sync, hay đồng bộ ảnh riêng (phương án B, không chọn).
- Nén hoặc thu nhỏ ảnh dán vào.
- Ảnh trong wallpaper (đã xong ở đợt trước).

## Không được xảy ra

- Note hiện ra trước, ảnh hiện sau (thấy rõ một khoảng trống chờ ảnh).
- Mất ảnh: dọn rác xoá nhầm một ảnh vẫn đang được note dùng, kể cả note ở tab khác vừa dán xong.
- Mất note, hoặc note không hiện vì chỉ mục sai lệch.
- Làm hỏng sync với máy khác đang chạy bản cũ.

## Ràng buộc

Giữ nguyên các ràng buộc của đợt trước:

- Prettier.
- Tests chỉ đi qua DOM và storage.
- Không dùng `fetch` cho `data:` URL.
- Build bundle trước khi commit.
- Commit thẳng lên master.
- Một `console.error` không mong đợi làm test fail.

Bổ sung:

- Harness cần thêm `chrome.storage.local.getKeys()` (Chrome 130+), và fake IndexedDB phải hỗ trợ nâng version DB.
- jsdom không có `crypto.subtle.digest` ở mọi phiên bản. Nếu thiếu thì harness phải cung cấp.

## Các hướng đã cân nhắc

- **Sync — A (người dùng chọn):** giữ nguyên server. Lúc `push`, nhét ảnh trở lại thành `data:` URL. Lúc `pull`, tách ảnh ra. Mỗi lần sync vẫn nặng như hiện nay.
- **Sync — B:** đồng bộ ảnh riêng theo id. Không chọn vì phải sửa server.
- **Chỉ mục — trong `chrome.storage`:** boot phải đọc hai lượt nối tiếp nhau (chỉ mục rồi mới đến notes), nên chậm hơn.
- **Chỉ mục — mỗi note một key trong localStorage (chọn):** đọc đồng bộ, gần như không tốn gì. Mỗi note một key nên hai tab ghi không đè nhau.
- **Chỉ mục — một key JSON chung trong localStorage:** hai tab cùng ghi sẽ làm mất cập nhật của nhau. Loại.

## Thiết kế

### 1. Chỉ mục notes (localStorage, đồng bộ)

- Key `i:<id>`, value JSON `{ w, u, img?, r? }`:
  - `w`: workspace
  - `u`: `updatedAt`
  - `img`: danh sách hash ảnh trong `msg`
  - `r`: `removeAt`, chỉ có với note trong thùng rác
- Mỗi lần ghi note (`flush`) thì ghi `i:<id>` tương ứng, và khi note bị xoá thì xoá `i:<id>`.
  - localStorage dùng chung giữa các tab, nên tab nhận `onChanged` không cần tự cập nhật chỉ mục. Tab ghi đã cập nhật rồi.
- Tìm theo workspace bằng cách duyệt `Object.keys(localStorage)` với tiền tố `i:`.
- **Chỉ mục không có** (lần boot đầu sau khi cập nhật, hoặc sau restore):
  - đọc toàn bộ bằng `get(null)` một lần
  - migrate ảnh (mục 3)
  - dựng chỉ mục
- **Tự sửa:**
  - Boot đọc theo danh sách key mà có key không tồn tại: xoá entry chỉ mục đó.
  - Ngầm sau boot: `getKeys()` so với chỉ mục. Key `note_*` nào chưa có trong chỉ mục thì đọc riêng note đó và thêm vào.

### 2. Boot chỉ nạp workspace hiện tại

- `preload` (chạy từ head script) làm những việc sau:
  1. Đọc đồng bộ chỉ mục và chọn các id có `w` bằng workspace hiện tại.
  2. Gọi `chrome.storage.local.get(['wallpapers', ...note_<id>])`. Lệnh này thay cho `get(null)`.
  3. **Song song** với bước 2, đọc các ảnh trong danh sách `img` của những note đó từ IndexedDB (store `images`).
- Render khi **cả hai** đã có (quyết định của tôi).
  - Hai lần đọc chạy song song, mà IndexedDB thường nhanh hơn, nên notes không bị chậm thêm. Đổi lại, ảnh hiện cùng lúc với chữ.
  - Đặt thêm mốc `sein:note-images` để đo.
- `noter.notes` giờ chỉ chứa **những note đã nạp**.
  - `save`, `flush`, `sort`, `remove`, `mark` vẫn chạy trên các note đã nạp.
  - `noter.saved` chỉ chứa id của các note đã nạp.
- **Workspace khác:** nạp ngầm sau khi notes của workspace hiện tại đã render, qua `requestIdleCallback` nếu có, nếu không thì `setTimeout`. Ảnh của chúng cũng được nạp ngầm. Thùng rác **không** được nạp ngầm.
- **Chuyển workspace:**
  - Workspace đã nạp: render ngay.
  - Chưa nạp (thùng rác, hoặc khi việc nạp ngầm chưa xong): `get` theo chỉ mục cùng ảnh, rồi render.
- **Wallpaper:** dùng `local.wallpapers` từ cùng lần đọc ở bước 2. Việc kiểm tra key cũ `wallpaper_videos_*` chuyển sang `getKeys()` chạy ngầm, chỉ đọc thêm khi thấy dấu hiệu dữ liệu cũ.

### 3. Ảnh trong note: Blob trong IndexedDB

- **DB `sein` nâng lên version 2** và thêm store `images`:
  - key: hash SHA-256 dạng hex của nội dung ảnh
  - value: `{ blob, at }`, trong đó `at` là thời điểm ghi
  - Nâng version phải giữ nguyên store `media`.
- **Dạng lưu trong `msg`:** `<img data-img="<hash>">`, không có `src`.
  - Lúc render, gắn `src` bằng object URL lấy từ một `Map` hash → URL. Mỗi tab tạo mỗi URL một lần.
  - Chuỗi `msg` được tạo từ DOM của editor: clone editor, bỏ `src` của các `img[data-img]`, rồi lấy `innerHTML`. Làm vậy để `blob:` URL không bao giờ lọt vào storage.
- **Khi dán ảnh:**
  - Nếu `clipboardData` có file ảnh: `preventDefault`, hash file, `put` vào IndexedDB, rồi mới chèn `<img data-img src=objectURL>` tại con trỏ. Note chỉ được lưu sau khi `put` xong.
  - Nếu nội dung dán (HTML) có `img[src^="data:"]`: sau khi dán, quét editor, chuyển từng ảnh thành Blob và gán `data-img`, rồi lưu.
- **Text expansion (`handleEqcode`) và hashtag:** vẫn chạy trên `innerHTML`. Ảnh giữ `src` blob trong DOM, còn serializer đã lo phần lưu.
- **Migrate:** chạy cùng lần đọc toàn bộ ở mục 1.
  1. Với mọi note có `data:` URL trong `msg`: decode, hash, `put` (chờ transaction xong), rồi mới ghi lại `msg` ở dạng tham chiếu.
  2. Một ảnh decode lỗi thì giữ nguyên ảnh đó trong `msg` và ghi `logger.error`. Ảnh lỗi không được chặn các ảnh khác.
  3. Idempotent.
- **Dọn ảnh mồ côi:** chạy ngầm, tối đa mỗi ngày một lần, cùng nhịp với `clearTrash`.
  - Xoá ảnh không có trong `img` của entry chỉ mục nào **và** có `at` cũ hơn 1 ngày.
  - Ngưỡng 1 ngày là để không xoá ảnh vừa dán ở tab khác mà note chưa kịp lưu.

### 4. Sync (A: server giữ nguyên)

- **`push`:**
  - Chọn note cần gửi theo chỉ mục (`u > push_date`). Note chưa nạp thì đọc theo key.
  - Trong bản gửi đi, `msg` được thay mỗi `<img data-img="h">` bằng `<img data-img="h" src="data:...">`. Máy chạy bản cũ vẫn hiển thị được nhờ `src`.
  - Bản lưu local không đổi.
- **`pull`:**
  - `exclude` lấy từ chỉ mục.
  - Merge theo `u` của chỉ mục: note đến mới hơn thì được ghi thẳng vào storage và chỉ mục.
  - Ảnh `data:` trong `msg` đến được tách ra IndexedDB trước khi lưu, giống bước migrate.
  - Render lại nếu note thuộc workspace đang hiển thị.
- **`clearTrash`:** dựa vào `r` trong chỉ mục, nên xoá được note và entry chỉ mục mà không cần nạp note.

### 5. Đồng bộ giữa các tab

- Vẫn dùng `onChanged` trên `note_*`. Thay đổi chỉ được áp vào bộ nhớ khi note đó đã nạp, hoặc thuộc một workspace đã nạp.
- Note đến chứa hash mà tab chưa có object URL thì đọc ảnh đó từ IndexedDB rồi mới render. Tab ghi đã `put` ảnh trước khi ghi note.

### 6. Backup / restore

- **Backup:** thêm `images: { <hash>: dataUrl }`. Các key `i:` trong `storage` của file backup được bỏ ra.
- **Restore** (vẫn thay toàn bộ, kiểm tra file trước):
  - Cũng xoá các key `i:` hiện có, xoá sạch store `images` khi backup có `local`, và ghi `images` của backup vào.
  - Sau khi reload, vì không có chỉ mục nên boot đọc toàn bộ: dựng lại chỉ mục, và migrate ảnh inline của các backup cũ.

### 7. Quy tắc an toàn (quyết định của tôi, sau builder check)

- **Nguồn sự thật là note trong `chrome.storage`, không phải chỉ mục.**
  - `i:<id>` chỉ được ghi sau khi lệnh `set` của note đó đã xong, và bị xoá sau khi `remove` đã xong.
  - Mỗi lần đọc một note (lúc boot, khi nạp ngầm, khi chuyển workspace), entry chỉ mục của nó được sửa cho khớp.
  - Nếu tab đóng ngay giữa hai lần ghi, chỉ mục có thể cũ trong vài ms. Lần đọc note kế tiếp sẽ sửa lại.
- **`flush` chỉ xoá những note bị xoá một cách tường minh.**
  - Có một tập `deleted`, được thêm vào khi `remove` hoặc `clearTrash` xoá note.
  - Note rời khỏi bộ nhớ vì lý do khác (ví dụ tab khác chuyển nó sang một workspace chưa nạp) thì đồng thời bị bỏ khỏi `noter.saved` và **không bao giờ** bị xoá khỏi storage.
  - Đây là thay đổi so với cách dò "có trong `saved` nhưng không còn trong `notes`" hiện nay.
- **Workspace đang hiển thị là trạng thái riêng của từng tab.**
  - Lúc boot đọc từ `storage.workspace`, khi chuyển workspace thì cập nhật cả hai.
  - Tab khác đổi `storage.workspace` không làm thay đổi thứ tab này đang hiển thị.
- **Dọn ảnh mồ côi không dùng chỉ mục.**
  - Danh sách ảnh đang được dùng lấy từ chính nội dung note, bằng một lần `get(null)` ngầm.
  - Sau khi ảnh đã tách khỏi `msg` thì lần đọc này nhẹ, và nó chỉ chạy tối đa mỗi ngày một lần.
  - Vẫn giữ ngưỡng `at` > 1 ngày.
- **Ảnh không có trong IndexedDB** (ví dụ restore từ backup thiếu ảnh): `img` vẫn giữ `data-img` nhưng không có `src`. Ghi `logger.warning` một lần cho mỗi hash. Nếu sau đó ảnh xuất hiện (qua `pull` hoặc tab khác) thì gắn `src` khi render lại.
- **Phiên bản Chrome:** thêm `"minimum_chrome_version": "130"` vào manifest vì cần `getKeys()`. Không viết đường dự phòng.
- **Chuyển sang thùng rác** chờ đọc xong cả notes lẫn ảnh rồi mới render. Đây là thao tác theo yêu cầu, nên được phép chậm vài ms.
- **`push`** đọc toàn bộ Blob của các note cần gửi vào bộ nhớ cùng lúc. Chấp nhận được, vì đúng như chi phí hiện nay.

## Phần để builder tự quyết

- Tên module (ví dụ `core/noteIndex.js`, `core/images.js`, `core/hash.js`).
- Có tách `media.js` thành một lớp DB chung (`core/db.js`) cho cả hai store hay không.
- Chia commit, và cách tổ chức các test mới.
- Cập nhật `CLAUDE.md`.
