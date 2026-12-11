# Pinly 1.4 — Một chạm, một nơi mới

App Android giả lập vị trí bằng cơ chế Mock Location chính thức. Giao diện tiếng Việt, không root, không quảng cáo, không tài khoản, không mua trong ứng dụng. Android 8.0 trở lên.

## Cài đặt

APK: `app/build/outputs/apk/debug/app-debug.apk` (bản debug cài trực tiếp, chưa phải bản phát hành trên cửa hàng).

1. Chép APK sang điện thoại và cho phép cài đặt từ nguồn đó.
2. Bật Tùy chọn nhà phát triển: Cài đặt → Giới thiệu điện thoại → chạm 7 lần vào Số bản dựng. Một số hãng đặt mục này trong Thông tin phần mềm.
3. Trong Tùy chọn nhà phát triển, chọn **Ứng dụng vị trí mô phỏng → Pinly**.
4. Mở Pinly, chọn điểm trên bản đồ / tìm địa chỉ / nhập vĩ độ và kinh độ.
5. Bật **Vị trí/GPS** trên Android. Bấm **Bắt đầu giả lập**, cấp quyền vị trí chính xác và tùy chọn quyền thông báo, sau đó bấm Bắt đầu lần nữa.
6. Mở ứng dụng bạn muốn sử dụng. Dừng trong Pinly hoặc từ thông báo khi xong.

Không cần bật USB debugging. Không cần quyền vị trí chạy nền: phiên bắt đầu khi app đang mở và tiếp tục bằng foreground service có thông báo. Nếu bật tiết kiệm pin, hãng điện thoại có thể ngắt dịch vụ.

## Tính năng

- Bản đồ MapTiler Streets v4 (dữ liệu nền có OpenStreetMap), chạm để đặt ghim, phóng to/thu nhỏ. Tile 512px, chỉ tải khi dừng kéo/zoom, sử dụng HTTP cache theo header máy chủ.
- Tìm địa chỉ theo yêu cầu bằng Android Geocoder; không cần API key. Khả năng tìm kiếm tùy dịch vụ thiết bị, mạng và khu vực.
- Nhập tọa độ thập phân, kiểm tra phạm vi và dữ liệu trống.
- Đặt tên và lưu địa điểm yêu thích, không tự cắt danh sách ở 50 mục; giới hạn thực tế tùy bộ nhớ máy. Lịch sử giữ 1.000 địa điểm bắt đầu gần nhất.
- Tìm kiếm riêng trong Đã lưu/Gần đây theo tên không dấu hoặc tọa độ, xử lý sau khi ngừng gõ 150 ms và hỗ trợ bộ gõ tiếng Việt.
- Chia trang 10/20/50 mục, về đầu/cuối và nhập số trang trực tiếp. Thanh chuyển trang bám trên màn hình khi cuộn danh sách. Chỉ tạo thẻ của trang đang xem; giữ bộ chỉ mục và kết quả lọc/sắp xếp trong bộ nhớ cho đến khi dữ liệu hoặc bộ lọc đổi.
- Sắp xếp mới nhất, tên A–Z/Z–A theo tiếng Việt và thứ tự số tự nhiên; giữ lựa chọn sắp xếp/kích thước trang qua lần mở app.
- Giữ riêng từ khóa và trang của mỗi tab trong phiên; lọc mới trở về trang đầu. Xóa mục cuối tự điều chỉnh số trang.
- Xác nhận trước khi xóa, hoàn tác lần xóa gần nhất trong phiên. Lọc không có kết quả có nút xóa bộ lọc.
- Khi bộ nhớ đầy, báo lỗi và giữ nguyên dữ liệu cũ. Bản 1.1 dùng tiếp dữ liệu bản 1.0, không cần xóa app.
- Lưu điểm đã chọn qua các lần mở app.
- Phiên giả lập GPS/network/fused, cập nhật mỗi giây, thông báo có nút dừng. Random đổi điểm sau mỗi 30 giây quanh tâm cố định.
- Nút Vị trí thật khi không giả lập: yêu cầu fix mới, bỏ qua mock/cached cũ, có hủy và thời gian chờ tối đa 30 giây.
- Tự dừng sau 15/30/60/120 phút bằng thời gian monotonic, không tự chạy lại sau khởi động máy.
- Chọn điểm mới trong phiên không đổi vị trí đang phát: dừng và bắt đầu để áp dụng.
- Nhập tọa độ và danh sách đã lưu dùng được offline; bản đồ và tìm kiếm cần mạng.

## Giới hạn

Android đánh dấu vị trí mô phỏng. App không ẩn dấu mock, không vượt kiểm tra tính toàn vẹn và không bảo đảm các ứng dụng khác chấp nhận vị trí. Gửi một vị trí cố định trong ứng dụng chat có thể dùng quy trình riêng và không lấy vị trí từ GPS hệ thống. Vị trí thật có thể cần thời gian lấy lại tín hiệu sau khi dừng.

Không thu phí sử dụng app. Bản đồ sử dụng tài khoản MapTiler của bạn và tuân theo [gói/hạn mức](https://www.maptiler.com/cloud/pricing/) cùng [điều khoản](https://www.maptiler.com/terms/cloud/) tương ứng. Gói Free có giới hạn và dành cho mục đích phù hợp điều khoản; không cam kết bản đồ hoạt động khi hết quota. App không tự nâng gói hay bật dịch vụ trả phí. Không tải bản đồ hàng loạt/offline.

App không có máy chủ riêng, analytics hay quảng cáo. MapTiler nhận IP/khu vực tile và key của ứng dụng; Android Geocoder nhận truy vấn tìm kiếm (tìm kiếm chưa chuyển sang API MapTiler). Dữ liệu yêu thích/lịch sử lưu trong WebView của máy và được xóa khi xóa dữ liệu app. Logo và attribution MapTiler/OpenStreetMap hiển thị trên bản đồ, mở liên kết bằng trình duyệt bên ngoài.

## Build và kiểm tra

Cần JDK 17 trở lên, Android SDK 36. Đặt `sdk.dir` trong `local.properties` theo máy của bạn. Bản 1.2 cần thêm `maptiler.key=YOUR_CLIENT_KEY` trong file này hoặc biến môi trường `MAPTILER_API_KEY`. `local.properties` được gitignore. Gradle tạo `map-config.js` trong thư mục build; không commit key vào mã nguồn. Đây là client key có mặt trong APK, không phải bí mật có thể giấu khỏi người cài app.

Cấu hình key đang dùng: Allowed User-Agent `Pinly/1.0` (chuỗi nhận dạng giữ nguyên qua các bản app); Allowed HTTP Origins `appassets.androidplatform.net`. WebView gửi Origin/Referer HTTPS tương ứng. Không cần bỏ các giới hạn này.

```sh
./gradlew assembleDebug lintDebug
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

Kiểm tra trên emulator Android 16/API 36.1: giao diện WebView, kiểm tra tọa độ, ghim bản đồ, lưu yêu thích, lịch sử, tìm kiếm Hà Nội, phát vị trí mock và giữ phiên khi ra màn hình chính, dừng và xóa provider. Chưa kiểm tra trên điện thoại thật hoặc ứng dụng chat cụ thể; chưa chạy chờ toàn bộ thời lượng hẹn giờ.

Script smoke dùng Node 22+ và ADB, chỉ chạy trên emulator thử nghiệm vì sẽ cấp quyền và chọn Pinly làm mock app:

```sh
adb shell am start -n vn.pinly/.MainActivity
adb shell pidof vn.pinly
# Thay PID bên dưới bằng kết quả trên:
adb forward tcp:9222 localabstract:webview_devtools_remote_PID
node tests/smoke.mjs
```

WebView debugging chỉ bật trong bản debuggable. Mã JS/CSS Leaflet 1.9.4 đóng gói trong app; giấy phép nằm trong `app/src/main/assets/LEAFLET-LICENSE`. Các script chỉ chạy từ tài nguyên app, bridge Android không mở cho trang web bên ngoài.

## Kiểm tra bản 1.1

`node tests/library.mjs` dùng kết nối DevTools như script smoke ở trên. Script tạm tạo dữ liệu mẫu và khôi phục dữ liệu trong `finally`; chỉ chạy trên emulator kiểm thử. Đặt `SCREENSHOT=1` để lưu ảnh thư viện với dữ liệu minh họa vào `docs/library-preview.png`.

Đã kiểm tra 105 mục (6 trang ở mức 20 mục/trang), tìm không dấu, tọa độ, chuyển tab, sắp xếp, mở/xóa đúng mục đã lọc, xác nhận/hoàn tác, hiệu chỉnh trang, hết kết quả, từ chối số trang sai và lỗi hết bộ nhớ. Kiểm tra 10.001 mục yêu thích không bị cắt, lịch sử giới hạn 1.000. Đo thời gian JS/DOM cho 20 lần dựng trang với 10.000 mục; kết quả máy thử ở `docs/library-results.txt`, không phải số đo FPS hay cam kết tốc độ trên điện thoại thật.

Cài đè APK 1.1 lên 1.0 được ký bằng cùng debug key trên máy này để giữ dữ liệu. Không gỡ bản cũ trước khi cài. APK debug dành cho cài thử trực tiếp.

## Bản 1.2 — MapTiler

- Thay máy chủ tile OSM công cộng bằng MapTiler Streets v4; giữ nguyên origin nội bộ để đọc tiếp dữ liệu đã lưu và các giới hạn API key.
- Thêm trạng thái tải, nút thử lại và thông báo riêng cho lỗi quyền key (401/403), hạn mức (429), hoặc tài khoản (402).
- Logo MapTiler đóng gói cùng app từ `https://api.maptiler.com/resources/logo.svg`; chỉ thuộc bản quyền nhà cung cấp, sử dụng cho attribution.
- Chạy `node tests/maptiler.mjs` sau khi forward DevTools như trên. Script kiểm tra request thực trong Android WebView, HTTP 200, Origin/User-Agent, tile, logo, attribution và thông báo lỗi. Tạm tắt HTTP cache cho một đợt tải để kiểm tra request, sau đó bật lại.
- Kết quả ở `docs/maptiler-results.txt`; thời gian tải là đo trong emulator trên mạng thử nghiệm, không cam kết tốc độ trên điện thoại. Ảnh ở `docs/maptiler-preview.png`.
- Cài đè APK 1.2 lên bản trước bằng cùng debug key; không gỡ app để giữ dữ liệu.

## Bản 1.3 — Excel và dao động GPS

### Nhập Excel

Vào **Đã lưu → Nhập địa điểm từ Excel (.xlsx)**. File được chọn qua Android Storage Access Framework; không cần quyền đọc toàn bộ bộ nhớ và không gửi file lên mạng. App đọc sheet đầu tiên, tối đa 5 MB file / 12 MB giải nén / 5.000 địa điểm / 16 cột. Giới hạn một triệu ký tự worksheet và 512 ký tự mỗi ô để tránh cạn bộ nhớ. `.xls` cũ, file có mật khẩu và file nhị phân khác không được hỗ trợ: lưu lại thành `.xlsx` trước.

File mẫu: [Pinly-dia-diem-mau.xlsx](docs/Pinly-dia-diem-mau.xlsx), gồm cột **Tên / X / Y**. Mặc định X = kinh độ, Y = vĩ độ. Có thể chọn lại ba cột và bỏ chọn “Dòng đầu là tiêu đề” nếu file không có header. Tọa độ phải là WGS84 dạng độ thập phân, ví dụ X=105.8522, Y=21.0287; không tự chuyển tọa độ phẳng VN-2000. Dấu phẩy thập phân được chấp nhận.

Xem trước tối đa 5 mục, tổng mục mới/trùng/lỗi và số dòng sai trước khi bấm xác nhận. Dòng trống được bỏ qua; thiếu tên, tên quá 200 ký tự, thiếu/sai tọa độ, ngoài phạm vi đều không được nhập. Trùng tọa độ trong file hoặc với Đã lưu được bỏ qua và giữ tên cũ. Ô công thức/lỗi/boolean không được dùng làm tọa độ; hãy chuyển công thức sang giá trị trong Excel trước. Chỉ ghi một lần sau khi xác nhận, giữ dữ liệu cũ nếu hết dung lượng. Nhập xong tự mở Đã lưu ở trang đầu để tìm kiếm/phân trang như trước.

### Dao động GPS

Trước khi bắt đầu, bật **Dao động quanh điểm gốc** và chọn 5/10/15/20/29 m. Mặc định tắt, khi bật mặc định 15 m. Các lựa chọn được lưu trên máy. Chế độ/bán kính khóa trong phiên, dừng trước khi thay đổi.

Điểm gốc bất biến trong một phiên. Thuật toán random walk có bước tối đa 2,5 m mỗi giây, giới hạn offset ở 98% bán kính rồi chiếu theo mặt cầu WGS84. Mọi vị trí GPS/network/fused trong một tick dùng cùng tọa độ. Không gọi GPS thật, không dời tâm theo vị trí vừa sinh. Chọn ghim khác trong phiên chỉ chuẩn bị cho lần bắt đầu sau. Bản đồ hiển thị vòng giới hạn và chấm xanh vị trí mô phỏng đang phát; thông báo ghi chế độ/bán kính.

Dao động không tự kéo về GPS thật. Tuy nhiên khi dừng/hết giờ, hệ điều hành dừng dịch vụ, bị force-stop hoặc thu hồi quyền, provider mô phỏng bị gỡ và ứng dụng khác có thể nhận vị trí thật. Một ứng dụng khác có thể bỏ qua/mock hoặc dùng Wi-Fi/IP/nguồn định vị riêng. Không có cam kết giữ vị trí giả trong mọi ứng dụng, không ẩn cờ mock và không bảo đảm ứng dụng check-in/check-out chấp nhận.

### Kiểm tra 1.3

```sh
node tests/check-assets.mjs
python3 tests/make_excel_fixtures.py
./gradlew assembleDebug assembleDebugAndroidTest lintDebug
adb install -r app/build/outputs/apk/debug/app-debug.apk
adb install -r app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk
adb shell am instrument -w vn.pinly.test/vn.pinly.FeatureInstrumentation
```

Custom instrumentation kiểm tra reader trên Android: inline/shared/rich strings, Unicode, dòng thưa, công thức, path traversal, DTD, số dòng và dung lượng file/giải nén. Kiểm tra 480.000 mẫu dao động tại các tâm Việt Nam, đường đổi ngày và hai cực, tắt dao động, giới hạn bán kính/bước; không dùng dữ liệu vị trí thật. Kết quả: `docs/features-native-results.txt`.

Sau khi mở lại Pinly và forward DevTools tới PID mới, chạy `node tests/features.mjs`. Script cần file mẫu đã push vào `/sdcard/Download/Pinly-dia-diem-mau.xlsx`; chỉ chạy trên emulator kiểm thử. Nó thực sự mở trình chọn file Android, nhập mẫu, kiểm tra preview/xác nhận/đổi cột/trùng/lỗi/header; chạy phiên dao động, lấy mẫu điểm, kiểm tra tâm không đổi khi chọn ghim khác, chạy nền, dừng và chế độ cố định. `SCREENSHOT=1` tạo ảnh preview. Dữ liệu bộ sưu tập được khôi phục trong `finally`. Kết quả ở `docs/features-results.txt`. Chưa kiểm chứng trên điện thoại thật hoặc ứng dụng chấm công cụ thể.

APK cài thử: `releases/Pinly-1.3.apk`. Cài đè bằng cùng debug key, không gỡ bản cũ nếu muốn giữ dữ liệu.

## Bản 1.4 — Vị trí thật và random 30 giây

**Vị trí thật:** dừng phiên giả lập, sau đó bấm nút “Vị trí thật” ngay dưới tọa độ. Cấp quyền vị trí khi Android hỏi, bật GPS/Vị trí. App yêu cầu kết quả mới từ GPS/network/fused, từ chối fix mang cờ mock, fix cũ trước thời điểm yêu cầu, fix thời gian tương lai hoặc tọa độ/accuracy không hợp lệ. Không dùng `getLastKnownLocation`. Hiển thị độ chính xác do thiết bị cung cấp; có thể là vị trí gần đúng nếu chỉ cấp quyền gần đúng hoặc tín hiệu yếu. App không tự bắt đầu giả lập sau khi định vị thật.

Trong lúc chờ, nút đổi thành “Hủy định vị”; bấm để hủy. Chờ tối đa 30 giây, báo lỗi khi GPS tắt, thiếu quyền hoặc không có kết quả hợp lệ. Chọn điểm khác, bắt đầu giả lập hoặc rời ứng dụng sẽ hủy yêu cầu để kết quả cũ không dời ghim bất ngờ. Nút Vị trí thật bị khóa khi đang giả lập; native cũng chặn để không trả nhầm tọa độ mô phỏng. Không theo dõi vị trí thật liên tục/chạy nền. Chức năng chỉ định vị trên Pinly, không buộc ứng dụng khác xóa bộ nhớ vị trí đã lưu.

**Random 30 giây:** thay thuật toán random walk bản 1.3. Mỗi 30 giây chọn một điểm ngẫu nhiên phân bố trong đĩa quanh tâm gốc, giữ nguyên tọa độ giữa hai lần đổi. Vẫn phát fix mới mỗi giây cho các provider. Dùng đồng hồ monotonic; nếu Android trì hoãn lịch, đổi ở tick kế tiếp và không chạy dồn các lần bị lỡ. Có thể nhảy qua hai phía tâm, nên khoảng cách giữa hai điểm có thể gần gấp đôi bán kính; bán kính luôn đo từ tâm gốc. Mặc định mới là 29 m (~30 m, giữ điều kiện dưới 30 m); lựa chọn bán kính cũ được giữ khi nâng cấp. Tâm không đổi khi chọn ghim khác hoặc sau nhiều lần random.

Native instrumentation kiểm tra giữ nguyên đến 29.999 giây, đổi ở mốc 30 giây, giữ tiếp đến 59.999 giây và không đổi dồn sau khi trễ lịch; kiểm tra bộ lọc vị trí thật từ chối mock/stale/future/NaN/thiếu accuracy. Kết quả ở `docs/features-native-results.txt`.

`node tests/location.mjs` chạy trên emulator đã forward DevTools: dùng lệnh emulator `geo fix` để cấp tín hiệu GPS mô phỏng phần cứng, kiểm tra lấy vị trí thật trong app (không mang cờ Android mock), hủy yêu cầu, lỗi GPS tắt, chặn khi fake, giữ điểm trong 30 giây và đổi sau mốc 30 giây, tâm cố định, chạy nền và định vị lại sau khi dừng. Script cần khoảng 40–60 giây. Đây là kiểm tra bằng tọa độ emulator, không phải đo vị trí vật lý trên điện thoại. Kết quả ở `docs/location-results.txt`.

APK mới: `releases/Pinly-1.4.apk`, cài đè để giữ dữ liệu.

## Bản 1.5 — Tuyến theo ngày

- Schema: Ngày làm việc (DD/MM/YYYY), Code khách hàng (text), Tên khách hàng, Kinh độ, Vĩ độ. Vẫn đọc file cũ 3 cột với ngày/Code để trống. Đọc ngày DD/MM/YYYY, ISO hoặc Excel serial 1900; không tự đoán mm/dd/yyyy. Không dùng hệ tọa độ phẳng VN-2000.
- Đổi dấu phẩy thập phân; chỉ tự đảo cặp khi cột kinh độ mang giá trị 8–24 và cột vĩ độ mang giá trị 102–110. Các cặp mơ hồ không tự đảo; kiểm tra trước trên bản đồ. Preview ghi số cặp đã đảo và dòng lỗi.
- Bộ lọc ngày kết hợp tìm Code/tên/ngày/tọa độ và phân trang. Cùng khách hàng ở các ngày khác nhau được giữ riêng. Mỗi bản ghi mới có ID ổn định; dữ liệu cũ không bị xóa khi nâng cấp.
- Xuất XLSX đúng 5 cột: tất cả kết quả lọc (không chỉ trang) hoặc toàn bộ. Code là text, kinh/vĩ độ là số. Android mở trình chọn nơi lưu, trình duyệt tải file. Ngày của dữ liệu cũ có thể để trống để sửa bổ sung.
- Sửa cả 5 trường; lấy tọa độ từ ghim khi cần. Sửa mục đã lưu không thay đổi phiên giả lập đang chạy.
- Icon trái tim riêng của Pinly; giữ tên ứng dụng. Compact tự bật ở chiều cao <=650 CSS px hoặc chiều rộng <=440 CSS px. Header 44px, bottom bar 48px; thanh địa chỉ được di chuyển thật vào header, không nhân đôi. Bản đồ thích ứng chiều cao; các thiết lập phía dưới vẫn cuộn được. Kiểm tra fit các nút chính ở 360×450, 800×500, 420×700 CSS px. Màn hình nhỏ hơn hoặc bàn phím mở có thể cần cuộn.
- Browser mode: bản đồ/dữ liệu Excel/định vị thật cần HTTPS và quyền. Fake GPS hệ thống và tìm địa chỉ bằng Android Geocoder cần APK. Để host web phải cấp key MapTiler cho origin thật và bỏ giới hạn User-Agent Pinly/1.0 với key web riêng; không mở rộng key Android đang dùng. Chưa deploy web công khai. Samsung Tab S10 FE chưa được thử trên thiết bị vật lý.
- SheetJS CE 0.20.3 được đóng gói trong app, giấy phép trong assets/SHEETJS-LICENSE. Chức năng Excel không cần CDN khi chạy.
- Kiểm thử: `node tests/workday.mjs` qua WebView DevTools, xem `docs/workday-results.txt`. Kiểm tra XLSX roundtrip, Code có số 0 đầu, ngày, sửa từ ghim, lọc và viewport compact. Chưa đo FPS hoặc kiểm thử thực tế Samsung split-screen.

APK: `releases/Pinly-1.5.apk`, cài đè bản trước để giữ dữ liệu.
