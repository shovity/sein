# Command palette (Ctrl+P)

Ngày: 2026-12-21. Trạng thái: chờ duyệt.

## Mục đích

Ctrl+P mở một ô tìm kiếm để tới nhanh một bookmark hay một note ở bất kỳ workspace nào, không phải mở thanh bookmark hay
chuyển qua từng workspace để tìm. Kèm theo đó là các lệnh của menu chuột phải, dùng được bằng bàn phím.

## Mục tiêu

- Ctrl+P mở palette ở mọi lúc, kể cả khi đang gõ trong note. Hộp thoại in của Chrome không bao giờ hiện.
- Tìm trong bookmark (cả cây bookmark lẫn Most visited) và note của mọi workspace, **trừ thùng rác**.
- Cách khớp không phân biệt hoa thường, không phân biệt dấu (`hoa don` khớp “Hóa đơn”, `đ` khớp `d`), và khớp chữ cái
  rời theo thứ tự (`pwd` khớp “Playwright docs”).
- Kết quả hiện ngay khi gõ, không chờ đọc storage.

## Ngoài phạm vi

- Tìm trong thùng rác (người dùng bỏ).
- Tìm trên web khi không có kết quả (người dùng bỏ).
- Lọc riêng theo hashtag: `#todo` chỉ là chữ, được khớp như mọi chữ khác.
- Lịch sử duyệt web, tab đang mở (cần thêm quyền).
- Đổi phím tắt.

## Không được xảy ra

- Ctrl+P bật hộp thoại in.
- Palette làm mất chữ hay làm thay đổi một note chỉ vì tìm hay mở nó (không có ghi nào ngoài những gì việc chuyển
  workspace vốn ghi: `storage.workspace`).
- Mở palette làm chậm lúc mở tab: không có việc gì chạy trước lần Ctrl+P đầu tiên ngoài việc gắn listener.

## Ràng buộc

- Không thêm thư viện. Hàm khớp tự viết.
- Theo quy ước của repo (xem CLAUDE.md): element theo id, `click-emit` cho thao tác chuột, Prettier, tests chỉ đi qua
  DOM và storage, `yarn build` rồi commit bundle cùng source, commit thẳng lên master.
- Thanh địa chỉ đang được focus thì trang không nhận phím: Ctrl+P lúc đó vẫn là của Chrome. Không xử lý được, chấp nhận.

## Các hướng đã cân nhắc

- **A — note trong bộ nhớ (người dùng chọn).** Tìm trên `noter.notes`, vốn đã chứa mọi workspace không phải thùng rác
  sau lần nạp nền lúc boot (`loadWorkspace`), và tự cập nhật khi tab khác sửa note. Lúc mở palette, workspace nào chưa
  có trong `noter.loaded` thì gọi `noter.loadWorkspace(n)`, rồi kết quả cập nhật khi nạp xong. Nhanh, đúng với những gì
  đang hiện trên màn hình.
- **B — đọc lại `chrome.storage.local` mỗi lần mở.** Không chọn: đọc toàn bộ ở mỗi Ctrl+P, và có thể lệch với bản trong
  bộ nhớ khi đang gõ dở.
- **C — chỉ mục tìm kiếm riêng trong localStorage.** Không chọn: thêm một lớp dữ liệu phải giữ đồng bộ, chỉ đáng khi có
  hàng nghìn note.

## Thiết kế

### Giao diện (mockup bản 1, “Spotlight cổ điển”)

Hộp kính mờ, ngang giữa, cách mép trên khoảng 70px, rộng khoảng 620px; nền trang tối đi một chút phía sau. Trên cùng là ô
nhập (biểu tượng kính lúp, chữ cỡ lớn). Dưới là một danh sách duy nhất chia nhóm, mỗi nhóm có tiêu đề nhỏ viết hoa:

1. **Bookmark**: favicon (`/_favicon/?pageUrl=`, như thanh bookmark), tiêu đề, bên phải là tên miền.
2. **Note**: biểu tượng note, dòng đầu của note (chữ trơn, cắt bằng dấu …), bên phải là nhãn workspace (`WS 1`).
3. **Lệnh** (xem dưới).

Phần khớp trong tiêu đề được in đậm và gạch chân. Dòng đang chọn tô nền xanh nhạt với vạch xanh `#7aa7ff` bên trái (màu
nhấn của menu chuột phải). Chân hộp: gợi ý phím `↑↓ chọn · Enter mở · Ctrl+Enter tab mới · > lệnh · Esc`. Danh sách cao
tối đa khoảng nửa màn hình, cuộn bên trong, dòng đang chọn luôn được cuộn vào tầm nhìn.

### Trạng thái

- **Ô trống** (số lượng do người dùng chọn): nhóm “Most visited” (10 trang đầu của `chrome.topSites`), nhóm “Recent
  notes” (5 note sửa nội dung gần nhất theo `editedAt`, xem dưới; mọi workspace trừ thùng rác), rồi nhóm “Commands” (3
  lệnh đầu của danh sách lệnh: New note, Sort notes, Settings). Danh sách cuộn bên trong như mọi lúc.
- **Có chữ**: các nhóm Bookmark, Note, Lệnh như trên, nhóm nào trống thì ẩn. Số dòng chia động (xem “Giới hạn kết quả”).
- **Bắt đầu bằng `>`**: chỉ hiện lệnh, khớp với phần sau `>`; `>` trống thì hiện mọi lệnh.
- **Không có kết quả**: một dòng “No results”.

### Hành động

- **Bookmark**: Enter (hay click) mở ở tab này; Ctrl+Enter (hay Ctrl+click, click chuột giữa) mở ở tab mới, palette
  vẫn đóng. Bookmark `javascript:` không được đưa vào kết quả (trang extension không chạy được chúng).
- **Note**: đóng palette, `noter.switchWorkspace(note.workspace)` nếu khác workspace đang xem, rồi note nhấp nháy
  (một animation CSS ngắn) và con trỏ được đặt vào cuối nội dung note. Ctrl+Enter trên note giống Enter.
- **Lệnh**:
  - New note: tạo ở giữa màn hình, focus (như `menu_note_add`).
  - Sort notes: `noter.sort()` trên toàn màn hình.
  - Workspace 0 … N−1 (theo `storage.config.number_of_workspace`) và Trash: `noter.switchWorkspace`.
  - Next wallpaper / Previous wallpaper: `wallpaper.step(±1)`.
  - Settings: `event.emit('setting_open')`.
  - Backup: `event.emit('setting_backup')`.

### Bàn phím và đóng mở

- Ctrl+P (và Cmd+P trên Mac) bắt ở `keydown` pha capture trên `window`, luôn `preventDefault`. Palette đang mở thì
  Ctrl+P đóng nó.
- ↑/↓ di chuyển (vòng từ cuối về đầu), Enter chạy, Esc đóng. Mỗi lần mở, ô nhập trống và dòng đầu được chọn.
- Đóng bằng Esc hay click ra ngoài thì focus trả về element đang được focus trước khi mở (ví dụ note đang gõ dở). Đóng
  vì đã chạy một hành động thì focus theo hành động đó.
- Mở palette thì đóng menu chuột phải nếu nó đang mở.

### Dữ liệu và khớp

- Bookmark: mỗi lần mở đọc `chrome.bookmarks.getTree` và `chrome.topSites.get` một lần, làm phẳng cây, bỏ trùng theo URL
  (giữ bản trong cây bookmark). Tìm theo tiêu đề và URL.
- Note: từ `noter.notes` lọc `workspace !== -1`. Chữ để tìm là toàn bộ nội dung `msg` đã bỏ HTML; tiêu đề hiện ra là dòng
  không trống đầu tiên. Dữ liệu được tính lại mỗi lần gõ (không cache), nên một sửa đổi từ tab khác hiện ngay.
- Chuẩn hoá: `normalize('NFD')`, bỏ dấu kết hợp, `đ`→`d`, chữ thường.
- Điểm: khớp liền một chuỗi con thắng khớp rời; khớp ở đầu từ, ở đầu tiêu đề được cộng điểm; khớp tiêu đề thắng khớp
  URL hay thân note. Không khớp thì loại.
- Trong một nhóm: xếp theo điểm, bằng điểm thì note theo `editedAt` mới trước.

### Giới hạn kết quả (khi có chữ; người dùng chọn hướng B)

- Tổng khoảng 12 dòng kết quả. Mọi kết quả khớp (bookmark, note, lệnh) xếp chung theo điểm; lấy 12 kết quả tốt nhất, rồi
  hiện theo nhóm của chúng (thứ tự nhóm vẫn Bookmark, Note, Lệnh).
- Mỗi nhóm có kết quả được giữ ít nhất 2 dòng (hoặc hết số nó có, nếu ít hơn), lấy bớt từ phần của nhóm đông nhất, để
  không loại nào bị lấn mất.
- Nhóm còn kết quả bị ẩn có dòng cuối `+N more` (ví dụ `+7 more notes`). Chọn nó (Enter, click) thì nhóm đó hiện hết
  kết quả của nó; dòng chọn chuyển sang kết quả đầu tiên vừa hiện thêm. Gõ tiếp thì về lại cách chia mặc định.
- Gõ càng dài thì kết quả càng ít: danh sách tự co lại.
- Chế độ `>`: hiện mọi lệnh khớp, không giới hạn.
- Con số 12 và mức tối thiểu 2 là để người làm chỉnh khi thấy trên màn hình thật.

### Mốc sửa nội dung (`editedAt`)

“Recent notes” và thứ tự phụ của nhóm Note đi theo lần người dùng **sửa nội dung** note, không theo `updatedAt`
(người dùng chọn). Lý do: `sort`, kéo, đổi cỡ, đổi màu và chuyển vào thùng rác đều bump `updatedAt` để đồng bộ; nếu
dùng nó thì sau một lần Sort, “Recent notes” chỉ là các note của workspace vừa xếp.

- Trường mới `note.editedAt` (ms), cạnh `updatedAt`. Được đặt (cùng giá trị với `updatedAt` vừa bump) chỉ khi `msg`
  đổi do người dùng: tạo note (`noter.add`), gõ (`handleOnChange`, vốn chỉ chạy khi `msg` thật sự đổi), dán ảnh. Không
  đặt khi di chuyển, đổi cỡ, `sort`, `mark`, chuyển vào thùng rác, migration ảnh.
- Nó là một trường của note như mọi trường khác: được ghi trong `note_<id>`, đi theo `onChanged` sang tab khác, theo
  `push`/`pull` sang server và máy khác (server lưu nguyên note JSON; nếu server bỏ trường lạ thì note kéo về chỉ thiếu
  nó). Không thay đổi quy tắc hợp nhất: `updatedAt` vẫn là thứ quyết định bản nào thắng. Chỉ mục `i:` không cần nó
  (palette đọc từ bộ nhớ).
- Note chưa có `editedAt` (dữ liệu cũ, hay từ máy chạy bản cũ) dùng `updatedAt` thay thế. Hệ quả chấp nhận được: ngay
  sau khi cập nhật, một lần Sort vẫn đẩy các note cũ chưa sửa lên “Recent notes”, cho tới khi chúng được sửa lần đầu.
- Backup/restore giữ nó vì chép nguyên `chrome.storage.local`.
- CLAUDE.md (mục Noter) ghi thêm quy tắc: thay đổi `msg` do người dùng phải đặt `editedAt`.

### Mã nguồn

- `src/palette.js` mới, import trong `src/index.js`.
- Markup `#palette` trong `app/index.html`, CSS trong `app/css/index.css`.
- `noter` có thể cần thêm một hàm nhỏ để làm note nhấp nháy và focus nó (gọi được sau `switchWorkspace`).
- Tests mới trong `test/palette.test.js`, qua `bootApp` và `keydown` thật trên `window`.

## Những điều mình tự quyết (người dùng chưa nói)

- Chữ trên giao diện bằng tiếng Anh (“No results”, “Recent notes”, “New note”) để khớp với phần còn lại của app; mockup
  dùng tiếng Việt chỉ để minh hoạ.
- Lệnh cũng hiện trong tìm kiếm thường (nhóm cuối), không chỉ khi gõ `>`.
- Thứ tự nhóm ở ô trống (Most visited trước) và 3 lệnh hiện ở ô trống, Ctrl+P lần nữa để đóng.
- Lệnh “Trash” vẫn có (chuyển sang xem thùng rác), dù note trong thùng rác không được tìm.
- Nhãn workspace đánh số từ 0 như chip của menu chuột phải: `WS 1` là workspace 1.
- Note ở workspace từ `number_of_workspace` trở lên (sau khi giảm số workspace) vẫn được tìm thấy, với nhãn số của nó.
  Enter chuyển sang workspace đó như mọi note khác, để không note nào bị giấu.

## Để lại cho người làm

- Chi tiết thuật toán chấm điểm và animation nhấp nháy.
- Cách cắt dòng đầu của note dài.
