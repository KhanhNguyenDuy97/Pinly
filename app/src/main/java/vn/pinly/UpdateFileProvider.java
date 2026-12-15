package vn.pinly;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;

import java.io.File;
import java.io.FileNotFoundException;

/**
 * ContentProvider siêu gọn không cần thư viện AndroidX, chỉ phục vụ duy nhất tệp APK cập nhật
 * ở chế độ chỉ đọc cho trình cài đặt hệ thống (PackageInstaller) của Android.
 */
public class UpdateFileProvider extends ContentProvider {
 public static final String AUTHORITY = "vn.pinly.updateprovider";
 public static final String APK_PATH = "pinly-update.apk";
 public static final Uri APK_URI = Uri.parse("content://" + AUTHORITY + "/" + APK_PATH);

 static File getApkFile(android.content.Context context) {
  File dir = new File(context.getCacheDir(), "updates");
  return new File(dir, APK_PATH);
 }

 private boolean isAllowedUri(Uri uri) {
  if (uri == null || !AUTHORITY.equals(uri.getAuthority())) return false;
  String path = uri.getPath();
  return ("/" + APK_PATH).equals(path);
 }

 @Override
 public boolean onCreate() {
  return true;
 }

 @Override
 public String getType(Uri uri) {
  return isAllowedUri(uri) ? "application/vnd.android.package-archive" : null;
 }

 @Override
 public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
  if (!isAllowedUri(uri) || getContext() == null) {
   throw new FileNotFoundException("Đường dẫn tệp cập nhật không hợp lệ.");
  }
  // Chỉ cho phép mở ở chế độ chỉ đọc (chặn ghi đè từ tiến trình ngoài).
  if (mode == null || !"r".equals(mode)) {
   throw new SecurityException("Chỉ hỗ trợ chế độ chỉ đọc cho tệp cài đặt.");
  }
  File file = getApkFile(getContext());
  if (!file.exists() || !file.isFile()) {
   throw new FileNotFoundException("Chưa có tệp APK cập nhật.");
  }
  return ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY);
 }

 @Override
 public Cursor query(Uri uri, String[] projection, String selection, String[] selectionArgs, String sortOrder) {
  if (!isAllowedUri(uri) || getContext() == null) return null;
  File file = getApkFile(getContext());
  if (!file.exists()) return null;

  String[] cols = (projection != null && projection.length > 0)
   ? projection
   : new String[]{OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE};

  String[] validCols = new String[cols.length];
  Object[] values = new Object[cols.length];
  int i = 0;
  for (String col : cols) {
   if (OpenableColumns.DISPLAY_NAME.equals(col)) {
    validCols[i] = OpenableColumns.DISPLAY_NAME;
    values[i++] = APK_PATH;
   } else if (OpenableColumns.SIZE.equals(col)) {
    validCols[i] = OpenableColumns.SIZE;
    values[i++] = file.length();
   }
  }
  String[] finalCols = new String[i];
  Object[] finalVals = new Object[i];
  System.arraycopy(validCols, 0, finalCols, 0, i);
  System.arraycopy(values, 0, finalVals, 0, i);

  MatrixCursor cursor = new MatrixCursor(finalCols, 1);
  cursor.addRow(finalVals);
  return cursor;
 }

 @Override public Uri insert(Uri uri, ContentValues values) { throw new UnsupportedOperationException(); }
 @Override public int delete(Uri uri, String selection, String[] selectionArgs) { throw new UnsupportedOperationException(); }
 @Override public int update(Uri uri, ContentValues values, String selection, String[] selectionArgs) { throw new UnsupportedOperationException(); }
}
