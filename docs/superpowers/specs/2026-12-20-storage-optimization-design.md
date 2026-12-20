# Tối ưu storage: notes theo từng key, wallpaper thành Blob

Ngày: 2026-12-20. Trạng thái: chờ duyệt.

## Mục đích

Mỗi tab mới phải hiện wallpaper (ảnh + video) và notes **nhanh nhất có thể, ngay lập tức, không có trạng thái
loading, không lazy**. Ưu tiên thứ nhất là tốc độ, thứ hai là dung lượng.

Phân tích first principles (xem hội thoại) chỉ ra các điểm vi phạm:

1. Video tự upload được lưu thành chuỗi base64 (data URL) trong `chrome.storage.local`. Mỗi tab phải copy cả chuỗi
   (khoảng 1,33 lần cỡ file) qua IPC, rồi decode lại. Vì thế code hiện tại cố ý đọc video sau first paint
   (`setTimeout` trong `wallpaper.boot`).
2. Ảnh tự upload nằm dạng data URL trong localStorage (`storage.wallpapers`), bị `JSON.parse` đồng bộ trước first
   paint. Ảnh tốn gấp đôi vì localStorage lưu UTF-16, dễ vượt quota, và còn bị lưu trùng ở `chrome.storage.local`.
3. Mỗi `keyup` gọi `noter.save()`, ghi lại cả mảng `notes`. Mọi tab đang mở nhận `onChanged` chứa cả `oldValue` lẫn
   `newValue` của toàn mảng.
4. Base64 tốn thêm 33%, và poster video là JPEG ở độ phân giải gốc.

## Mục tiêu

- Đường khởi động không parse đồng bộ dữ liệu lớn, và không copy dữ liệu nhị phân qua chuỗi.
- Video được gắn ngay lúc boot, bỏ việc trì hoãn sau first paint.
- Chi phí mỗi lần sửa note tỉ lệ với cỡ **note đó**, không phải tổng cỡ tất cả notes.
- Dữ liệu nhị phân được lưu ở dạng nhị phân.
- Có số đo thật (`performance.mark`) để quyết định bước tiếp theo.

## Ngoài phạm vi (non-goals)

- Snapshot notes đồng bộ trong localStorage để notes có mặt ngay frame đầu. Việc này **chỉ làm sau**, nếu số đo cho
  thấy có khung hình trống notes. Đây là quyết định của người dùng.
- Tách ảnh dán trong note (`<img src="data:...">` trong `msg`) ra thành Blob.
- Đồng bộ thay đổi wallpaper giữa các tab đang mở (hiện tại cũng không có).
- Service worker, hay đổi giao thức với server sync.
- Nén lại hay thu nhỏ ảnh người dùng upload.

## Không được xảy ra (anti-goals)

- Mọi dạng loading thấy được: spinner, placeholder, fade-in chờ dữ liệu.
- Hoãn video hay notes lại sau first paint một cách có chủ đích.
- Mất dữ liệu khi migrate, kể cả khi tab bị đóng giữa chừng.
- Làm hỏng server sync (payload `push`/`pull` phải giữ nguyên) hoặc không restore được các bản backup cũ.

## Ràng buộc

- MV3, CSP của extension chặn script inline. Không có background service worker.
- Có `unlimitedStorage`, áp dụng cho cả `chrome.storage.local` lẫn IndexedDB của origin extension.
- Bundle được commit. Sau khi sửa `src/` phải chạy `yarn build` rồi commit bundle kèm theo.
- Characterization tests hiện khẳng định trực tiếp trên định dạng lưu (`notes`, `version`, `wallpapers` chứa data
  URL, `wallpaper_videos_N`). Đổi định dạng là thay đổi hành vi có chủ đích, nên **phải cập nhật test**, không được
  coi đó là lỗi hồi quy.
- jsdom không có IndexedDB và `URL.createObjectURL`. Harness thêm `test/helpers/fakeIndexedDB.js`, giống cách làm
  `fakeChrome.js`. Fake này giữ Blob theo tham chiếu và gọi callback bằng microtask, nên `flush()` vẫn chạy được.
  Không dùng `fake-indexeddb`, vì structured clone của Node không clone được Blob của jsdom (quyết định của tôi).
  Harness cũng stub `createObjectURL`.
- `fakeFetch` chặn `fetch`, vì vậy không được dùng `fetch(dataUrl)` để đổi data URL thành Blob. Phải decode bằng
  `atob`.

## Các hướng đã cân nhắc

- **A. Chỉ tách blob wallpaper sang IndexedDB.** Lợi lớn nhất, ít rủi ro nhất, nhưng không giải quyết chi phí ghi
  notes.
- **B. A + notes theo từng key trong `chrome.storage.local`.** **Người dùng chọn hướng này.** Vẫn giữ `onChanged` để
  đồng bộ giữa các tab (giờ chỉ truyền note đã đổi), backup vẫn dump được, và lớp storage của notes chỉ phải viết lại
  vừa phải.
- **C. Chuyển toàn bộ sang IndexedDB và dùng `BroadcastChannel`.** Mở rộng tốt nhất nhưng phải viết lại nhiều nhất.
  Với cỡ dữ liệu notes hiện nay thì chưa cần.

## Thiết kế

### 1. Notes: mỗi note một key

- Key `note_<id>` chứa object note (các trường giữ nguyên như hiện nay). Bỏ key `notes` và key `version` toàn cục.
- **Đọc:** một lần `chrome.storage.local.get(null)`, rồi lọc các key có tiền tố `note_`. Cách này nhanh vì blob đã ra
  khỏi `chrome.storage.local`, chỉ còn notes và metadata nhỏ.
- **Ghi:** `noter.save()` giữ nguyên chữ ký hiện tại. Noter giữ một `Map` `id → updatedAt` của lần ghi cuối.
  - Mỗi lần save, so `updatedAt` của từng note với Map (chỉ so số, rất rẻ):
    - note có `updatedAt` khác: `set`
    - id có trong Map nhưng không còn trong `noter.notes`: `remove`
  - Việc ghi gom vào **một** lượt mỗi microtask, nên các thay đổi trong cùng một sự kiện được ghi chung.
  - Không debounce theo thời gian, nên không mất chữ khi đóng tab.
  - Vì vậy mọi thay đổi bắt buộc phải bump `updatedAt` (quyết định của tôi, thay cho việc từng nơi gọi phải tự
    truyền note đã đổi).
- **Xoá hẳn** (note rỗng, hoặc note trong trash, hoặc `clearTrash`): gọi `chrome.storage.local.remove('note_<id>')`
  trong cùng lượt flush.
- **Đồng bộ giữa các tab:** `onChanged` được duyệt qua các key `note_*`.
  - Có `newValue` mà note chưa có ở local, hoặc `updatedAt` mới hơn: áp vào.
  - `newValue` là `undefined`: xoá note ở local.
  - Chỉ áp khi `updatedAt` mới hơn **hẳn**. Nhờ vậy thay đổi do chính tab mình ghi bị bỏ qua mà không cần so cả
    giá trị, vì giờ mọi thay đổi đều bump `updatedAt`.
  - Khi áp, cập nhật luôn Map ghi cuối để tab không ghi ngược lại (quyết định của tôi).
  - Render lại khi có note đã đổi thuộc workspace hiện tại. Vẫn giữ `noter.call.sync` để throttle.
- `noter.mark` hiện không bump `updatedAt`. Trước đây việc này không gây lỗi vì các tab so `version` toàn cục. Giờ
  `mark` sẽ bump `updatedAt`, đúng quy tắc của dự án "mọi thay đổi cần lan truyền đều bump `updatedAt`". Hệ quả là
  mark cũng được `push` lên server (quyết định của tôi).
- `push`/`pull` giữ nguyên logic: lọc theo `updatedAt` so với `push_date`, merge theo `updatedAt` mới nhất.
  `noter.notes` vẫn là mảng trong bộ nhớ.

### 2. Wallpaper: Blob trong IndexedDB

- Database `sein`, object store `media`. Key là chỉ số slot (số), value là `{ image: Blob, video: Blob | null }`.
- Metadata `chrome.storage.local.wallpapers` (12 slot) vẫn giữ nhưng không còn data URL:
  - Slot mặc định: `{ url: 'img/w0.jpg', video: 'video/w0.mp4', active }`. Đường dẫn video nằm luôn trong metadata, bỏ
    các key `wallpaper_videos_N`.
  - Slot người dùng: `{ media: true, editbale: true, active }`.
  - Placeholder: giữ như cũ.
- Cache trong localStorage `storage.wallpapers` vẫn chỉ chứa các slot active, nhưng giờ thêm chỉ số slot (`slot`) và
  rất nhỏ. Việc chọn ngẫu nhiên vẫn chạy đồng bộ.
- **Boot:**
  - Slot mặc định: gán ảnh và `src` của video **ngay lập tức** bằng đường dẫn file.
  - Slot người dùng: đọc `media.get(slot)`, rồi gán `URL.createObjectURL` cho ảnh và video ngay khi có. Không có
    placeholder, không fade.
  - Nếu IndexedDB không có blob cho slot đó (bị xoá, hoặc migration dở dang): chọn lại một slot active khác. Slot
    hỏng được bỏ khỏi cache và metadata (`active: false`), và ghi `logger.error` (quyết định của tôi).
- **Upload:**
  - Ảnh: lưu nguyên `File`/`Blob`, không đọc ra data URL.
  - Video: lưu nguyên Blob. Poster là frame đầu, thu về tối đa cỡ viewport, `canvas.toBlob('image/webp', 0.8)`.
  - Ô xem trước trong settings dùng object URL.
- Settings đọc ảnh xem trước từ IndexedDB khi mở panel. Đây không phải đường găng.

### 3. Đọc sớm

- Thêm entry webpack thứ hai `src/boot.js` → `app/js/boot.bundle.js`, nạp bằng `<script>` trong `<head>`.
- Script này chọn wallpaper (đồng bộ, từ cache localStorage), rồi khởi động **song song**:
  - `chrome.storage.local.get(null)`
  - đọc IndexedDB nếu slot được chọn là của người dùng
- Kết quả được đưa ra dưới dạng promise trên `window.sein_boot`. `index.js` dùng các promise đó. Nếu không có (ví dụ
  trong test chỉ import `src/index.js`) thì tự chạy cùng hàm khởi động.
- Gắn ảnh và video vào DOM ngay khi phần tử tồn tại. `#wall` và `#wall_video` nằm đầu `<body>`.

### 4. Migration (một lần, idempotent, không mất dữ liệu)

Chạy lúc boot khi phát hiện dữ liệu cũ:

- **Có key `notes` (mảng):** ghi từng `note_<id>`. Chờ ghi xong rồi mới `remove(['notes', 'version'])`.
- **Có wallpaper với `url` dạng `data:` hoặc `wallpaper_videos_N` dạng `data:`:**
  1. Decode bằng `atob` ra Blob và `put` vào IndexedDB.
  2. Chờ transaction hoàn tất.
  3. Cập nhật metadata và cache localStorage.
  4. Cuối cùng mới xoá các key `wallpaper_videos_N`.
- **Có `wallpaper_videos_N` là đường dẫn (bản mặc định cũ):** chuyển vào metadata.
- Nếu tab bị đóng giữa chừng, lần sau chạy lại vẫn ra cùng kết quả, vì dữ liệu cũ chỉ bị xoá sau khi bản mới đã được
  ghi xong.
- Nếu đã có cả mảng `notes` lẫn các key `note_*` (do migration bị ngắt giữa chừng, hoặc hai tab migrate cùng lúc),
  bản nào có `updatedAt` mới hơn thì thắng (quyết định của tôi).
- Lần boot đầu tiên sau khi cập nhật được phép chậm hơn.

### 5. Backup / restore

- **Backup:** `{ local, storage, media }`. `media` chứa các slot IndexedDB, được encode thành data URL. Encode bằng
  `FileReader` chứ không dùng `fetch`.
- **Restore thay toàn bộ** (người dùng chọn, giữ đúng ý nghĩa cũ):
  1. Xoá hết các key `note_*` và các key cũ `notes`, `version`, `wallpaper_videos_*`, rồi xoá sạch store `media`.
  2. Ghi `local` và `localStorage`, rồi ghi `media` vào IndexedDB.
  3. Reload.

  Kết quả giống hệt trạng thái lúc backup. Migration ở mục 4 lo luôn các
  bản backup cũ:
  - `local.notes` dạng mảng
  - `wallpaper_videos_N` dạng data URL
  - định dạng cũ hơn nữa có `notes` ở cấp cao nhất

### 6. Đo đạc

- Đặt `performance.mark` ở các mốc: `boot.js` bắt đầu, có dữ liệu notes, notes đã render, có media wallpaper, sự kiện
  `playing` của video.
- Khi `log_level` là `debug`, in tóm tắt các `performance.measure` ra console.
- Dùng các số đo này để quyết định có cần snapshot notes đồng bộ hay không. Đó là một việc riêng làm sau.

## Phần để builder tự quyết

- Đặt tên module (ví dụ `core/media.js` bọc IndexedDB).
- Chia nhỏ commit.
- Cách tổ chức các test mới cho migration, đồng bộ giữa tab theo từng key, và IndexedDB.
- Cập nhật mục "Two storage layers" và phần Noter trong `CLAUDE.md` cho đúng định dạng mới.
