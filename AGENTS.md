---
description: Quy tắc riêng cho dự án Pinly (FakeGps) về tự động tăng phiên bản để cài đè giữ nguyên dữ liệu và ngôn ngữ giao tiếp.
---

# Quy tắc bắt buộc cho dự án Pinly (FakeGps)

## 1. Tự động tăng phiên bản mỗi lần sửa lỗi hoặc cập nhật
- Mỗi khi thực hiện **bất kỳ bản sửa lỗi (fix), nâng cấp tính năng (update), hoặc đóng gói APK mới nào**, BẮT BUỘC cập nhật phiên bản trong `app/build.gradle` trước khi đóng gói:
  - **Tăng `versionCode` lên ít nhất `+1`** (ví dụ `6` → `7` → `8`...) để hệ điều hành Android luôn cho phép **cài đè trực tiếp** mà không cần gỡ ứng dụng cũ.
  - **Cập nhật `versionName` tăng dần** tương ứng:
    - Sửa lỗi / tinh chỉnh nhỏ: tăng số cuối (ví dụ `1.6.0` → `1.6.1`).
    - Thêm tính năng mới / thay đổi lớn: tăng số giữa (ví dụ `1.6.1` → `1.7.0`).

## 2. Bảo toàn dữ liệu khi cài đặt / cập nhật thiết bị
- **Giữ nguyên** `applicationId 'vn.pinly'` và dùng cùng khóa ký (keystore) giữa các lần đóng gói để đảm bảo cài đè thành công trên cả máy ảo và điện thoại thật.
- Khi đẩy bản mới lên máy ảo hoặc điện thoại thật qua ADB, **LUÔN dùng `adb install -r`** (cài đè), **TUYỆT ĐỐI KHÔNG** gỡ cài đặt bản cũ hay xóa dữ liệu ứng dụng (`pm clear`) để giữ nguyên toàn bộ danh sách địa điểm/nhà thuốc đã lưu của người dùng.
- Sau khi đóng gói thành công, sao chép tệp cài đặt ra thư mục `releases/Pinly-<versionName>.apk` (ví dụ `releases/Pinly-1.6.0.apk`).

## 3. Giao tiếp với người dùng
- Luôn giải thích và trao đổi **100% bằng tiếng Việt**, tránh chêm từ tiếng Anh vào câu giải thích.
