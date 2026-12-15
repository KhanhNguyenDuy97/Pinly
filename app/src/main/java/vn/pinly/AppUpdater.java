package vn.pinly;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.BufferedReader;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Bộ quản lý cập nhật trực tuyến qua GitHub Releases miễn phí:
 * - Kiểm tra phiên bản mới từ API GitHub (có hỗ trợ ETag / 304 và cooldown để tiết kiệm băng thông).
 * - Tải tệp APK chỉ từ tên miền HTTPS chính thức của GitHub, kiểm tra tính toàn vẹn & đúng mã gói vn.pinly.
 * - Mở trình cài đặt Android trực tiếp qua UpdateFileProvider để cài đè giữ nguyên dữ liệu đã lưu.
 */
public final class AppUpdater {
 public interface Listener {
  void onCheckResult(JSONObject payload);
  void onDownloadProgress(JSONObject payload);
  void onDownloadError(String message);
  void onNeedInstallPermission();
  void onInstallerLaunched();
 }

 public static final String GITHUB_REPO = "KhanhNguyenDuy97/Pinly";
 public static final String LATEST_RELEASE_API = "https://api.github.com/repos/" + GITHUB_REPO + "/releases/latest";
 public static final String RELEASES_PAGE_URL = "https://github.com/" + GITHUB_REPO + "/releases/latest";

 // Thời gian chờ ngắn 30 giây chỉ để chống gọi trùng khi xoay màn hình; kết hợp ETag (304) nên không tốn quota GitHub API.
 private static final long AUTO_CHECK_COOLDOWN_MS = 30L * 1000L;
 private static final long MIN_APK_BYTES = 100L * 1024L;       // Tối thiểu 100 KB
 private static final long MAX_APK_BYTES = 60L * 1024L * 1024L; // Tối đa 60 MB
 private static final int MAX_REDIRECTS = 5;
 private static final Pattern VERSION_CODE_PATTERN = Pattern.compile("(?i)(?:m[aã]\\s*phi[eê]n\\s*b[aả]n|versionCode)\\s*[:=]\\s*(\\d+)");

 private final Context appContext;
 private final Listener listener;
 private final ExecutorService executor = Executors.newSingleThreadExecutor();
 private final AtomicBoolean checking = new AtomicBoolean(false);
 private final AtomicBoolean downloading = new AtomicBoolean(false);
 private volatile boolean pendingInstallAfterPermission = false;

 public AppUpdater(Context context, Listener listener) {
  this.appContext = context.getApplicationContext();
  this.listener = listener;
  cleanupObsoleteApk();
 }

 private SharedPreferences prefs() {
  return appContext.getSharedPreferences("app_updater", Context.MODE_PRIVATE);
 }

 @SuppressWarnings("deprecation")
 public static long getVersionCodeCompat(PackageInfo info) {
  if (info == null) return 0L;
  return Build.VERSION.SDK_INT >= 28 ? info.getLongVersionCode() : info.versionCode;
 }

 public JSONObject getCurrentVersionInfo() {
  JSONObject obj = new JSONObject();
  try {
   PackageInfo info = appContext.getPackageManager().getPackageInfo(appContext.getPackageName(), 0);
   obj.put("versionName", info.versionName != null ? info.versionName : "1.0.0");
   obj.put("versionCode", getVersionCodeCompat(info));
   obj.put("repo", GITHUB_REPO);
   obj.put("releasesUrl", RELEASES_PAGE_URL);
   obj.put("lastCheckedAt", prefs().getLong("lastCheckedAt", 0L));
  } catch (Exception ignored) {}
  return obj;
 }

 // So sánh phiên bản ngữ nghĩa (vd: 1.6.10 > 1.6.2). Trả >0 nếu remote mới hơn, 0 nếu bằng, <0 nếu cũ hơn.
 public static int compareSemVer(String remoteRaw, String currentRaw) {
  int[] a = parseVersionParts(remoteRaw);
  int[] b = parseVersionParts(currentRaw);
  int len = Math.max(a.length, b.length);
  for (int i = 0; i < len; i++) {
   int va = i < a.length ? a[i] : 0;
   int vb = i < b.length ? b[i] : 0;
   if (va != vb) return Integer.compare(va, vb);
  }
  return 0;
 }

 private static int[] parseVersionParts(String raw) {
  if (raw == null) return new int[]{0};
  String clean = raw.trim().replaceFirst("^[vV]", "");
  int dash = clean.indexOf('-');
  if (dash >= 0) clean = clean.substring(0, dash);
  String[] tokens = clean.split("\\.");
  int[] out = new int[tokens.length];
  for (int i = 0; i < tokens.length; i++) {
   String digits = tokens[i].replaceAll("[^0-9]", "");
   try {
    out[i] = digits.isEmpty() ? 0 : Integer.parseInt(digits);
   } catch (Exception ignored) {
    out[i] = 0;
   }
  }
  return out;
 }

 // Chỉ cho phép tải APK qua HTTPS từ tên miền chính thức của GitHub.
 public static boolean isTrustedDownloadUrl(String rawUrl) {
  if (rawUrl == null) return false;
  try {
   URL url = new URL(rawUrl.trim());
   if (!"https".equalsIgnoreCase(url.getProtocol())) return false;
   String host = url.getHost() == null ? "" : url.getHost().toLowerCase(Locale.US);
   return host.equals("github.com")
    || host.equals("api.github.com")
    || host.endsWith(".githubusercontent.com");
  } catch (Exception e) {
   return false;
  }
 }

 public static long extractVersionCodeFromBody(String body) {
  if (body == null || body.isEmpty()) return 0L;
  Matcher m = VERSION_CODE_PATTERN.matcher(body);
  if (m.find()) {
   try { return Long.parseLong(m.group(1)); } catch (Exception ignored) {}
  }
  return 0L;
 }

 public void checkForUpdate(boolean manual) {
  if (!checking.compareAndSet(false, true)) return;
  executor.execute(() -> {
   try {
    JSONObject current = getCurrentVersionInfo();
    String currentName = current.optString("versionName", "1.0.0");
    long currentCode = current.optLong("versionCode", 0L);

    SharedPreferences sp = prefs();
    long now = System.currentTimeMillis();
    long lastChecked = sp.getLong("lastCheckedAt", 0L);

    // Chống gọi mạng liên tục trong 30 giây; nếu vẫn còn trong 30 giây thì dùng nhanh dữ liệu vừa nhận.
    if (!manual && lastChecked > 0 && (now - lastChecked) < AUTO_CHECK_COOLDOWN_MS) {
     String cachedRaw = sp.getString("cachedReleaseJson", "");
     if (!cachedRaw.isEmpty()) {
      JSONObject cached = buildCheckPayload(new JSONObject(cachedRaw), currentName, currentCode, false, true);
      listener.onCheckResult(cached);
      return;
     }
    }

    HttpURLConnection conn = (HttpURLConnection) new URL(LATEST_RELEASE_API).openConnection();
    conn.setRequestMethod("GET");
    // Auto-check lúc mở app dùng timeout ngắn để không chờ lâu khi mạng chập chờn.
    conn.setConnectTimeout(manual ? 10000 : 5000);
    conn.setReadTimeout(manual ? 12000 : 6000);
    conn.setRequestProperty("Accept", "application/vnd.github+json");
    conn.setRequestProperty("User-Agent", "Pinly/" + currentName + " Android");
    String etag = sp.getString("etag", "");
    if (!etag.isEmpty()) {
     conn.setRequestProperty("If-None-Match", etag);
    }

    try {
     int code = conn.getResponseCode();
     if (code == 304) {
      sp.edit().putLong("lastCheckedAt", now).apply();
      String cachedRaw = sp.getString("cachedReleaseJson", "");
      if (!cachedRaw.isEmpty()) {
       JSONObject payload = buildCheckPayload(new JSONObject(cachedRaw), currentName, currentCode, manual, true);
       listener.onCheckResult(payload);
       return;
      }
     }
     if (code == 404) {
      listener.onCheckResult(buildErrorPayload("Chưa có bản phát hành nào trên GitHub.", manual, currentName, currentCode));
      return;
     }
     if (code == 403) {
      listener.onCheckResult(buildErrorPayload("GitHub đang giới hạn tạm thời số lần kiểm tra. Thử lại sau vài phút.", manual, currentName, currentCode));
      return;
     }
     if (code != 200) {
      listener.onCheckResult(buildErrorPayload("Không kiểm tra được cập nhật (HTTP " + code + ").", manual, currentName, currentCode));
      return;
     }

     String bodyStr = readAllText(conn.getInputStream());
     JSONObject release = new JSONObject(bodyStr);
     String newEtag = conn.getHeaderField("ETag");
     sp.edit()
      .putLong("lastCheckedAt", now)
      .putString("cachedReleaseJson", release.toString())
      .putString("etag", newEtag != null ? newEtag : "")
      .apply();

     JSONObject payload = buildCheckPayload(release, currentName, currentCode, manual, false);
     listener.onCheckResult(payload);
    } finally {
     conn.disconnect();
    }
   } catch (Exception e) {
    JSONObject cur = getCurrentVersionInfo();
    listener.onCheckResult(buildErrorPayload(
     "Không kết nối được máy chủ cập nhật. Kiểm tra mạng rồi thử lại.",
     manual,
     cur.optString("versionName", "1.0.0"),
     cur.optLong("versionCode", 0L)
    ));
   } finally {
    checking.set(false);
   }
  });
 }

 private JSONObject buildCheckPayload(JSONObject release, String currentName, long currentCode, boolean manual, boolean fromCache) throws Exception {
  String tagName = release.optString("tag_name", "").trim();
  String latestVersion = tagName.replaceFirst("^[vV]", "");
  String releaseName = release.optString("name", tagName);
  String notes = release.optString("body", "").trim();
  String htmlUrl = release.optString("html_url", RELEASES_PAGE_URL);
  String publishedAt = release.optString("published_at", "");

  String apkUrl = "";
  String apkName = "";
  long apkSize = 0L;
  JSONArray assets = release.optJSONArray("assets");
  if (assets != null) {
   for (int i = 0; i < assets.length(); i++) {
    JSONObject asset = assets.getJSONObject(i);
    String name = asset.optString("name", "");
    String url = asset.optString("browser_download_url", "");
    if (name.toLowerCase(Locale.US).endsWith(".apk") && isTrustedDownloadUrl(url)) {
     apkName = name;
     apkUrl = url;
     apkSize = asset.optLong("size", 0L);
     break;
    }
   }
  }

  long remoteCode = extractVersionCodeFromBody(notes);
  int cmp = compareSemVer(latestVersion, currentName);
  boolean hasUpdate = !apkUrl.isEmpty() && (cmp > 0 || (cmp == 0 && remoteCode > currentCode));

  return new JSONObject()
   .put("ok", true)
   .put("manual", manual)
   .put("fromCache", fromCache)
   .put("hasUpdate", hasUpdate)
   .put("currentVersion", currentName)
   .put("currentVersionCode", currentCode)
   .put("latestVersion", latestVersion)
   .put("tagName", tagName)
   .put("releaseName", releaseName)
   .put("notes", notes)
   .put("publishedAt", publishedAt)
   .put("apkName", apkName)
   .put("apkUrl", apkUrl)
   .put("apkSize", apkSize)
   .put("releaseUrl", isTrustedDownloadUrl(htmlUrl) ? htmlUrl : RELEASES_PAGE_URL);
 }

 private JSONObject buildErrorPayload(String message, boolean manual, String currentName, long currentCode) {
  JSONObject obj = new JSONObject();
  try {
   obj.put("ok", false)
    .put("manual", manual)
    .put("hasUpdate", false)
    .put("currentVersion", currentName)
    .put("currentVersionCode", currentCode)
    .put("error", message)
    .put("releaseUrl", RELEASES_PAGE_URL);
  } catch (Exception ignored) {}
  return obj;
 }

 public void downloadAndInstall(Activity activity, String apkUrl, long expectedSize) {
  if (!isTrustedDownloadUrl(apkUrl)) {
   listener.onDownloadError("Liên kết tải bản cập nhật không hợp lệ.");
   return;
  }
  if (!downloading.compareAndSet(false, true)) return;

  executor.execute(() -> {
   File targetFile = UpdateFileProvider.getApkFile(appContext);
   File parent = targetFile.getParentFile();
   if (parent != null && !parent.exists()) parent.mkdirs();
   File partFile = new File(parent, "pinly-update.apk.part");

   try {
    emitProgress("downloading", 0, 0L, expectedSize);
    HttpURLConnection conn = openTrustedConnectionWithRedirects(apkUrl);
    try {
     long total = conn.getContentLengthLong();
     if (total <= 0) total = expectedSize;
     if (total > MAX_APK_BYTES) {
      throw new IOException("Tệp cập nhật vượt quá dung lượng cho phép.");
     }

     long downloaded = 0L;
     int lastPercent = -1;
     byte[] buffer = new byte[16 * 1024];
     try (InputStream in = new BufferedInputStream(conn.getInputStream());
          FileOutputStream out = new FileOutputStream(partFile)) {
      int read;
      while ((read = in.read(buffer)) != -1) {
       downloaded += read;
       if (downloaded > MAX_APK_BYTES) {
        throw new IOException("Tệp tải về vượt quá giới hạn an toàn.");
       }
       out.write(buffer, 0, read);
       int pct = total > 0 ? (int) Math.min(99L, (downloaded * 100L) / total) : -1;
       if (pct != lastPercent && (pct < 0 || pct == 0 || pct >= lastPercent + 3)) {
        lastPercent = pct;
        emitProgress("downloading", pct, downloaded, total);
       }
      }
      out.flush();
     }

     if (downloaded < MIN_APK_BYTES) {
      throw new IOException("Tệp APK tải về chưa đầy đủ.");
     }
     if (expectedSize > 0 && Math.abs(downloaded - expectedSize) > 4096) {
      throw new IOException("Dung lượng tệp APK không khớp với máy chủ.");
     }

     // Xác minh tệp APK hợp lệ và đúng mã gói ứng dụng vn.pinly trước khi mở cài đặt.
     emitProgress("verifying", 100, downloaded, downloaded);
     verifyDownloadedApk(partFile);

     if (targetFile.exists()) targetFile.delete();
     if (!partFile.renameTo(targetFile)) {
      throw new IOException("Không lưu được tệp cài đặt vào bộ nhớ tạm.");
     }

     emitProgress("ready", 100, downloaded, downloaded);
     launchInstaller(activity);
    } finally {
     conn.disconnect();
    }
   } catch (Exception e) {
    if (partFile.exists()) partFile.delete();
    String msg = e.getMessage();
    listener.onDownloadError((msg != null && !msg.trim().isEmpty()) ? msg : "Không tải được tệp cập nhật. Kiểm tra mạng và thử lại.");
   } finally {
    downloading.set(false);
   }
  });
 }

 private HttpURLConnection openTrustedConnectionWithRedirects(String initialUrl) throws IOException {
  String current = initialUrl;
  for (int hop = 0; hop <= MAX_REDIRECTS; hop++) {
   if (!isTrustedDownloadUrl(current)) {
    throw new IOException("Chuyển hướng tới địa chỉ tải không đáng tin cậy.");
   }
   HttpURLConnection conn = (HttpURLConnection) new URL(current).openConnection();
   conn.setInstanceFollowRedirects(false);
   conn.setConnectTimeout(12000);
   conn.setReadTimeout(25000);
   conn.setRequestProperty("User-Agent", "Pinly-Updater Android");
   int code = conn.getResponseCode();
   if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) {
    String location = conn.getHeaderField("Location");
    conn.disconnect();
    if (location == null || location.trim().isEmpty()) {
     throw new IOException("Liên kết chuyển hướng tải APK bị lỗi.");
    }
    current = new URL(new URL(current), location).toString();
    continue;
   }
   if (code != 200) {
    conn.disconnect();
    throw new IOException("Máy chủ trả về lỗi HTTP " + code + " khi tải APK.");
   }
   return conn;
  }
  throw new IOException("Quá nhiều bước chuyển hướng khi tải tệp cập nhật.");
 }

 private void verifyDownloadedApk(File apkFile) throws IOException {
  PackageManager pm = appContext.getPackageManager();
  PackageInfo archive = pm.getPackageArchiveInfo(apkFile.getAbsolutePath(), 0);
  if (archive == null) {
   throw new IOException("Tệp tải về không phải gói cài đặt Android (.apk) hợp lệ.");
  }
  if (!appContext.getPackageName().equals(archive.packageName)) {
   throw new IOException("Tệp APK không khớp với ứng dụng Pinly.");
  }
  try {
   PackageInfo installed = pm.getPackageInfo(appContext.getPackageName(), 0);
   if (getVersionCodeCompat(archive) < getVersionCodeCompat(installed)) {
    throw new IOException("Tệp tải về cũ hơn phiên bản đang cài trên máy.");
   }
  } catch (PackageManager.NameNotFoundException ignored) {}
 }

 public void launchInstaller(Activity activity) {
  if (activity == null || activity.isFinishing() || activity.isDestroyed()) return;
  File apkFile = UpdateFileProvider.getApkFile(appContext);
  if (!apkFile.exists()) {
   listener.onDownloadError("Không tìm thấy tệp APK đã tải.");
   return;
  }
  activity.runOnUiThread(() -> {
   if (activity.isFinishing() || activity.isDestroyed()) return;
   if (!activity.getPackageManager().canRequestPackageInstalls()) {
    pendingInstallAfterPermission = true;
    listener.onNeedInstallPermission();
    try {
     Intent permIntent = new Intent(
      Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
      Uri.parse("package:" + activity.getPackageName())
     );
     activity.startActivity(permIntent);
    } catch (Exception e) {
     pendingInstallAfterPermission = false;
     listener.onDownloadError("Hãy bật quyền 'Cài đặt ứng dụng không xác định' cho Pinly trong Cài đặt.");
    }
    return;
   }
   pendingInstallAfterPermission = false;
   try {
    Intent install = new Intent(Intent.ACTION_VIEW);
    install.setDataAndType(UpdateFileProvider.APK_URI, "application/vnd.android.package-archive");
    install.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
    activity.startActivity(install);
    listener.onInstallerLaunched();
   } catch (Exception e) {
    listener.onDownloadError("Không mở được trình cài đặt Android. Bạn có thể tải trực tiếp qua trình duyệt.");
   }
  });
 }

 // Gọi trong MainActivity.onResume(): nếu người dùng vừa cấp quyền cài đặt APK, tự bật tiếp hộp thoại cài đặt ngay.
 public void resumePendingInstallIfPermitted(Activity activity) {
  if (!pendingInstallAfterPermission) return;
  if (activity.getPackageManager().canRequestPackageInstalls()) {
   pendingInstallAfterPermission = false;
   launchInstaller(activity);
  }
 }

 // Dọn tệp APK lưu tạm cũ hơn hoặc bằng bản hiện tại để tiết kiệm dung lượng máy.
 private void cleanupObsoleteApk() {
  executor.execute(() -> {
   try {
    File apkFile = UpdateFileProvider.getApkFile(appContext);
    if (!apkFile.exists()) return;
    PackageManager pm = appContext.getPackageManager();
    PackageInfo archive = pm.getPackageArchiveInfo(apkFile.getAbsolutePath(), 0);
    PackageInfo installed = pm.getPackageInfo(appContext.getPackageName(), 0);
    if (archive == null || getVersionCodeCompat(archive) <= getVersionCodeCompat(installed)) {
     apkFile.delete();
    }
   } catch (Exception ignored) {}
  });
 }

 private void emitProgress(String stage, int percent, long downloaded, long total) {
  try {
   listener.onDownloadProgress(new JSONObject()
    .put("stage", stage)
    .put("percent", percent)
    .put("downloaded", downloaded)
    .put("total", total));
  } catch (Exception ignored) {}
 }

 private static String readAllText(InputStream in) throws IOException {
  try (BufferedReader reader = new BufferedReader(new InputStreamReader(in, StandardCharsets.UTF_8))) {
   StringBuilder sb = new StringBuilder();
   String line;
   while ((line = reader.readLine()) != null) sb.append(line);
   return sb.toString();
  }
 }

 public void shutdown() {
  executor.shutdownNow();
 }
}
