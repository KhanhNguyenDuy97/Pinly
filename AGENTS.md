---
description: Quy tắc riêng cho dự án Pinly (FakeGps) về tự động tăng phiên bản, CI/CD đóng gói APK trên GitHub và ngôn ngữ giao tiếp.
---

# Quy tắc bắt buộc cho dự án Pinly (FakeGps)

## 1. Tự động tăng phiên bản mỗi lần sửa lỗi hoặc cập nhật
- Mỗi khi thực hiện **bất kỳ bản sửa lỗi (fix), nâng cấp tính năng (update), hoặc đóng gói APK mới nào**, BẮT BUỘC cập nhật phiên bản trong `app/build.gradle` trước khi đóng gói:
  - **Tăng `versionCode` lên ít nhất `+1`** (ví dụ `7` → `8` → `9`...) để hệ điều hành Android luôn cho phép **cài đè trực tiếp** mà không cần gỡ ứng dụng cũ.
  - **Cập nhật `versionName` tăng dần** tương ứng:
    - Sửa lỗi / tinh chỉnh nhỏ: tăng số cuối (ví dụ `1.6.0` → `1.6.1`).
    - Thêm tính năng mới / thay đổi lớn: tăng số giữa (ví dụ `1.6.1` → `1.7.0`).

## 2. Bảo toàn dữ liệu khi cài đặt / cập nhật thiết bị
- **Giữ nguyên** `applicationId 'vn.pinly'` và dùng cùng khóa ký (keystore) giữa các lần đóng gói (kể cả trên máy chủ GitHub Actions thông qua Secret `PINLY_KEYSTORE_BASE64`) để đảm bảo cài đè thành công trên cả máy ảo và điện thoại thật.
- Khi đẩy bản mới lên máy ảo hoặc điện thoại thật qua ADB, **LUÔN dùng `adb install -r`** (cài đè), **TUYỆT ĐỐI KHÔNG** gỡ cài đặt bản cũ hay xóa dữ liệu ứng dụng (`pm clear`) để giữ nguyên toàn bộ danh sách địa điểm/nhà thuốc đã lưu của người dùng.
- Khi đóng gói cục bộ, sao chép tệp cài đặt ra thư mục `releases/Pinly-<versionName>.apk`.

## 3. Quy trình "push kèm build" tự động trên GitHub (CI/CD)
- Mỗi khi người dùng yêu cầu **"push kèm build"** (hoặc đẩy mã nguồn kèm đóng gói phát hành mới):
  1. Chạy tập lệnh `scripts/publish.ps1` (mặc định `-Type patch` cho sửa lỗi, hoặc `-Type minor` khi thêm tính năng mới) để tự tăng phiên bản, kiểm tra mã nguồn, lưu bản ghi, gắn thẻ `v<versionName>` và đẩy lên GitHub.
  2. Thẻ `v*` sẽ tự động kích hoạt quy trình `.github/workflows/build-release.yml` trên GitHub Actions đóng gói APK bằng đúng khóa ký cố định và đính kèm vào **GitHub Releases**.
  3. Theo dõi quy trình đóng gói hoàn tất (`gh run watch`) và **trả lại đường dẫn tải trực tiếp tệp `.apk` trên GitHub** (`https://github.com/<user>/<repo>/releases/download/v<versionName>/Pinly-v<versionName>.apk`) cho người dùng.

## 4. Giao tiếp với người dùng
- Luôn giải thích và trao đổi **100% bằng tiếng Việt**, tránh chêm từ tiếng Anh vào câu giải thích.
