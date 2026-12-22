# Settings dạng modal (bản A) và 6 workspace cố định

Ngày: 2026-12-22. Trạng thái: đã làm (người dùng giao toàn quyền quyết định phần còn lại).

## Mục đích

Màn Settings hiện tại là một trang phủ kín màn hình, nền đặc, style riêng, không giống palette hay click menu. Config
phải sửa bằng JSON thô (sync phải gõ `url#secret`), lưu xong bật `alert`. Người dùng muốn làm lại thành **modal theo
style của command palette**, bố cục **bản A** (một cột, các nhóm in hoa, mỗi thiết lập một hàng có điều khiển bên phải,
cuộn dọc), và **dễ thêm loại setting mới về sau**: đó là lý do chọn bản A.

Kèm theo: số workspace cố định là **6 (0–5), cộng thêm Trash là 7 chip**, không còn chỉnh được.

Bản mẫu đã duyệt: `.superpowers/brainstorm/9939-1797872891/content/settings-layouts.html`, bản A (thư mục bị ignore,
chỉ để tham khảo lúc làm).

## Mục tiêu

- Settings là modal: lớp phủ mờ, hộp 620px cách trên 70px, cao tối đa `100vh - 140px`, cùng token của palette (nền
  `rgba(30,34,40,.82)` + blur 24px, viền `rgba(255,255,255,.08)`, bo 14px, nhóm in hoa 11px `#8e98a3`, nhấn `#7aa7ff`,
  hàng chọn có vạch trái), fade vào/ra như palette (class `open`, có `prefers-reduced-motion`).
- Đầu hộp: icon bánh răng (cùng SVG với `#menu_settings`) + chữ “Settings” + `<kbd>Esc</kbd>`. Thân cuộn (scrollbar
  giống `#palette_list`). Chân hộp: gợi ý phím (`↑↓` move, `Enter` change, `Ctrl+P` search) và “Changes save at once”.
- Các nhóm, theo thứ tự:
  1. **Wallpaper · N in new tabs**: lưới 6×2 bằng CSS grid (bỏ tính kích thước bằng JS), tỉ lệ 16:10, bo 8px.
  2. **Sync**: hàng Server (ô URL), hàng Secret (ô mật khẩu, có nút show), dòng phụ “Last push … · last pull …”.
  3. **Data**: hàng Backup data (dòng phụ: notes, wallpapers, images, settings trong một file), hàng Restore from file
     (dòng phụ cảnh báo: thay toàn bộ dữ liệu, trang sẽ tải lại).
  4. **Advanced**: hàng Log level (segmented error / warning / info / debug), hàng Raw config (JSON) bấm để mở ra
     textarea + nút Save.
- Thêm một setting mới = thêm một mục vào danh sách khai báo (xem Cách làm), không phải sửa HTML hay CSS.
- Thay đổi lưu ngay, không có nút Save (trừ Raw config), không có `alert` khi lưu thành công.
- Đóng: Esc, click ra ngoài hộp, Ctrl+P (palette mở và đóng settings như bây giờ); không có nút đóng, như palette. Đóng
  xong trả focus về chỗ cũ.

## Ngoài phạm vi

- Nhóm Workspaces trong settings: số workspace đã cố định, không còn gì để chỉnh.
- Ô tìm kiếm settings (bản C), sidebar (bản B), kéo thả file backup (bản E).
- Đổi định dạng lưu trữ: `storage.config` giữ nguyên, `sync_url` vẫn lưu dạng `<url>#<secret>`, metadata wallpaper giữ
  nguyên.
- Note đang nằm ở workspace ≥ 6: **bỏ qua**, người dùng xác nhận không ai dùng. Không migrate, không hiện.

## Không được xảy ra

- Mất hay đổi dữ liệu chỉ vì mở/đóng settings.
- Thay đổi logic backup/restore (thứ tự ghi, `missing`, kiểm tra file): chỉ đổi giao diện gọi tới nó.
- Lưu `sync_url` hỏng: URL và secret ghép lại đúng `url#secret`; URL rỗng thì `sync_url` là `''` (sync tắt) dù secret
  còn hay không.

## Ràng buộc

- Theo CLAUDE.md: element theo id, `click-emit` cho thao tác chuột, không mở rộng prototype, Prettier, tests chỉ qua DOM
  và storage, `yarn build` rồi commit bundle cùng source, commit thẳng lên master.
- Giữ các tên event đang có để logic không đổi: `setting_open`, `setting_close`, `setting_backup`, `setting_restore`,
  `setting_config_save`, `setting_wallpaper_toggle:<i>`, `setting_wallpaper_edit:<i>`.
- Giữ id `setting_box` (hộp) và `setting_config_input` (textarea JSON). Lớp phủ mới là `#setting`, danh sách là
  `#setting_list`.

## Các hướng đã cân nhắc

1. **Danh sách khai báo trong JS** (chọn). Mỗi setting là một mục `{ section, key, type, label, hint, get?, set? }`;
   một renderer dựng nhóm và hàng theo style bản A, đọc/ghi `storage.config`, lo phím ↑↓/Enter. Wallpaper là một mục
   `type: 'custom'` tự vẽ khối của nó. Thêm setting = thêm một dòng.
2. **Viết tay từng hàng trong `index.html`**, JS gắn theo id (cách app đang làm). Đơn giản lúc đầu, nhưng mỗi setting mới
   phải sửa HTML + JS + CSS và nối phím tay. Trái với lý do chọn bản A.

Người dùng giao phần cách làm; chọn hướng 1.

## Cách làm

### Danh sách khai báo

File mới `src/settingItems.js` xuất mảng các mục. Các `type`:

| type     | điều khiển                   | khi đổi                                    |
| -------- | ---------------------------- | ------------------------------------------ |
| `custom` | `render(container)` tự vẽ    | tự lo                                      |
| `text`   | ô nhập                       | lưu khi `change` (blur hoặc Enter)         |
| `secret` | ô `password` + nút show/hide | như `text`                                 |
| `select` | segmented, `options: [...]`  | lưu khi bấm, hoặc ←→ khi hàng đang chọn    |
| `toggle` | công tắc                     | lưu khi bấm hoặc Enter                     |
| `number` | stepper −/+ (`min`, `max`)   | lưu khi bấm, hoặc ←→                       |
| `action` | dấu `›`, cả hàng bấm được    | `event.emit(item.emit)` khi bấm hoặc Enter |

Mặc định một mục đọc `storage.config[key]` và ghi `storage.config = { ...storage.config, [key]: value }`; `get`/`set`
riêng khi cần (Sync tách/ghép `sync_url`; Log level còn đặt `logger.log_level` ngay). `toggle` và `number` chưa có mục
nào dùng nhưng có sẵn để thêm về sau (người dùng muốn linh hoạt); tests phủ chúng qua một mục giả là không được (tests
không import module), nên chỉ làm khi viết gọn được, để builder quyết.

Các mục hiện có:

- Wallpaper: `custom`.
- Sync Server: `text`, get = phần trước `#`, set = ghép với secret hiện tại.
- Sync Secret: `secret`, get = phần sau `#`, set = ghép với URL hiện tại.
- Dòng trạng thái sync: phần của mục Server (`hint`), từ `storage.push_date` / `storage.pull_date`, dạng tương đối
  (“2 min ago”, “never”). Chỉ tính lúc mở settings.
- Backup data: `action`, emit `setting_backup`.
- Restore from file: `action`, emit `setting_restore`.
- Log level: `select`, options `error`, `warning`, `info`, `debug` (đúng `LEVELS` của logger).
- Raw config (JSON): `custom` hoặc `action` mở ra textarea `#setting_config_input` + nút Save
  (`click-emit="setting_config_save"`); nội dung là `JSON.stringify(storage.config, null, 2)` lúc mở ra. Lỗi parse hiện
  ngay dưới textarea (chữ đỏ), không `alert`; lưu xong thì dựng lại các hàng (để Sync, Log level khớp JSON mới).

### Khối Wallpaper

- Đọc `wallpapers` và `media.all()` như `setting.render` bây giờ; ô tạm (placeholder) cho tới khi đọc xong.
- Mỗi ô: ảnh (`background-image`, URL như `previewUrl`), dấu tick góc phải trên (xanh khi active), nhãn `VIDEO` góc trái
  trên khi có video (ô mặc định: `video` trong metadata; ô người dùng: `media` value có `video`), nhãn `On screen` cho
  `wallpaper.current`. Ô người dùng có nút `Replace` hiện khi hover (`setting_wallpaper_edit:<i>`).
- Click ô = `setting_wallpaper_toggle:<i>` (như cũ). **Không cho bỏ tick ô active cuối cùng** (giống tick ở click menu):
  ô đó vẫn bấm được nhưng không đổi gì. Quyết định của mình, để nhất quán.
- Ô người dùng chưa có media hiện thành ô trống `+`; click mở chọn file (như Replace), không toggle.
- **Kéo thả** một file ảnh/video lên ô người dùng = Replace với file đó (cùng đường xử lý với `setting_wallpaper_edit`,
  tách phần sau `pickFile` thành một hàm nhận `file`). Ô mặc định không nhận thả. Đề xuất của mình, người dùng không bác.
- Dòng phụ dưới lưới: “Click a tile to offer it to new tabs · drop an image or video on a tile to replace it”.
- Tiêu đề nhóm cập nhật số `N in new tabs` khi toggle.

### Bàn phím

- Mở settings: focus vào hàng đầu tiên chọn được (hàng có `tabindex`); lưới wallpaper là một hàng, ←→ trong lưới đi giữa
  các ô, Enter/Space toggle ô đang chọn (để builder: nếu phức tạp thì lưới chỉ dùng chuột).
- ↑↓ đi giữa các hàng khi focus không ở trong ô nhập; trong ô nhập, ↑↓ để mặc định, Enter lưu và blur.
- Esc: đang trong ô nhập thì blur (giá trị đã gõ được lưu qua `change`), không thì đóng settings.
- Không chặn Ctrl+P (palette tự xử lý, đóng settings).

### Đóng/mở

- `setting.toggle(state)` giữ nguyên tên; thêm/bỏ class `open` trên `#setting` thay cho `hidden` trên `#setting_box`.
- Click lên lớp phủ ngoài `#setting_box` đóng. Mở settings đóng click menu (như bây giờ qua `menu_settings`).
- z-index: settings 52 (trên modal ảnh 50, dưới palette 55). Ghi chú z-index trong CSS palette sửa cho khớp.
- Video poster tạm (`videoPoster`) vẫn gắn vào `#setting_box` như cũ.

### 6 workspace cố định

- Hằng số `WORKSPACES = 6` ở một chỗ (ví dụ `src/core/workspaces.js`), dùng trong `menu.js`, `palette.js` và hai chỗ
  của `noter.js` thay cho `storage.config?.number_of_workspace ?? 2`.
- Mặc định config ở `index.js` thành `{ log_level: 'error', ...storage.config }` và **xoá** key `number_of_workspace`
  khỏi config đã lưu (để Raw config không còn key chết). Quyết định của mình.
- Click menu: 6 chip + Trash vừa hàng 360px (7 × 32px + khoảng cách), không cần đổi CSS; builder kiểm tra lại.

### CSS

- Bỏ toàn bộ CSS `#setting_box` cũ, `.setting-*`, `.settings-btn`, `#settings_wallpapers`, `#setting_config_input` cũ.
- Lớp mới đặt tên `setting-*` (ví dụ `.setting-group`, `.setting-row`, `.setting-tile`), dùng lại giá trị token của
  palette (chép giá trị, không gộp selector với palette để hai cái sửa độc lập).

### Tests

- Sửa các test characterization đang dùng DOM cũ (`test/modules.test.js` describe `setting`, `menu.test.js`,
  `palette.test.js`): `#setting.open` thay `.hidden`, `.setting-tile` thay `.settings-wall-pre`, đóng bằng Esc/click
  ngoài thay `.setting-close`. Test config save: bỏ kỳ vọng `alert`, kiểm tra lỗi parse hiện inline.
- Test boot config: kỳ vọng `{ log_level: 'error' }`, và `number_of_workspace` cũ bị xoá.
- Test mới: Sync tách/ghép `sync_url` (gồm URL rỗng), Log level lưu và áp dụng ngay, ô active cuối không bỏ được,
  ô trống mở chọn file, thả file lên ô người dùng, Esc/click ngoài đóng và trả focus, menu luôn có 6 chip + Trash dù
  config cũ ghi số khác.

### Tài liệu

- CLAUDE.md: sửa đoạn `storage.config` (bỏ `number_of_workspace`), thêm một mục Settings trong Architecture (modal,
  danh sách khai báo, cách thêm setting), sửa câu click menu nếu cần.

## Để builder quyết

- Tách file (`settingItems.js` riêng hay trong `setting.js`), tên class CSS, cách viết renderer.
- Định dạng thời gian tương đối của dòng sync.
- Bàn phím trong lưới wallpaper (xem trên).
- Có làm sẵn `toggle`/`number` hay chưa.

## Ghi chú khi làm

- `toggle` và `number` đã có sẵn trong renderer nhưng chưa có hàng nào dùng, nên chưa có test (tests không import
  module). Hàng đầu tiên dùng chúng nên kèm test.
- Bàn phím trong lưới wallpaper đã làm: ←/→ đi giữa các ô, Enter/Space toggle (hoặc mở chọn file ở ô trống).
- Focus khi đóng không trả về click menu hay palette (đã đóng): Enter sẽ bấm một nút không ai thấy.
- Upload vẽ lại ô tại chỗ (cùng element), không đọc lại cả lưới.
- Video poster tạm gắn vào `body` thay vì `#setting_box` (hộp có `backdrop-filter` và `overflow: hidden`).
