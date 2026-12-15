package vn.pinly;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.location.provider.ProviderProperties;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.IBinder;
import android.os.PowerManager;
import android.os.Process;
import android.os.SystemClock;

import org.json.JSONObject;

import java.util.Locale;
import java.util.Random;

/**
 * Dịch vụ phát tọa độ giả lập độ ổn định cao kèm cơ chế xác minh GPS thực tế:
 * - Chạy tuần tự trên luồng ưu tiên cao riêng (HandlerThread) độc lập với giao diện để tránh xung đột luồng.
 * - Giai đoạn LOCKING ("starting"): đẩy tín hiệu 150 ms/nhịp và kiểm chứng ngược từ LocationManager
 *   (qua LocationListener + getLastKnownLocation) đảm bảo hệ thống GPS thực sự trả về tọa độ mới.
 * - Chỉ khi GPS đã xác nhận khớp mục tiêu (gpsReady = true) mới bắt đầu chạy đồng hồ đếm thời gian
 *   và chuyển trạng thái sang "active".
 */
public class MockService extends Service {
 public static volatile String details = "{}";
 public static volatile boolean running = false;
 // Chỉ true khi LocationManager của Android đã thực sự xác nhận trả về tọa độ giả lập mục tiêu.
 public static volatile boolean gpsReady = false;
 // Tăng thêm 1 mỗi lần GPS xác minh sẵn sàng cho điểm mới (dùng để báo Toast đúng 1 lần).
 public static volatile long readySeq = 0L;
 // Mốc thời gian bắt đầu đếm phút:giây — chỉ gán khi gpsReady chuyển sang true.
 public static volatile long startedAtElapsed = 0L;
 public static volatile long deadlineElapsed = 0L;
 // Thông báo cảnh báo nếu GPS hệ thống tắt hoặc phản hồi quá chậm trong lúc chuyển vị trí.
 public static volatile String verifyWarning = "";

 private static final String[] PROVIDERS = new String[]{
  LocationManager.GPS_PROVIDER,
  LocationManager.NETWORK_PROVIDER,
  "fused"
 };
 private static final long LOCKING_TICK_MS = 150L;
 private static final long ACTIVE_TICK_MS = 250L;
 private static final long MIN_LOCK_HOLD_MS = 500L;
 private static final long SLOW_LOCK_WARN_MS = 5000L;

 private LocationDrift drift;
 private int driftRadius;
 private LocationManager lm;
 private NotificationManager nm;
 private HandlerThread workerThread;
 private Handler workerHandler;
 private PowerManager.WakeLock wakeLock;

 // Tất cả biến trạng thái dưới đây chỉ được đọc/ghi trên workerThread để tránh race condition.
 private double lat, lon;
 private double lastPushedLat, lastPushedLon;
 private int pendingMinutes = 0;
 private long deadline = 0L;
 private boolean failed = false;
 private String lastSavedState = "";
 private int tickCount = 0;

 private long lockStartedElapsed = 0L;
 private long lockStartedNanos = 0L;
 private int consecutiveMatches = 0;
 private int listenerMatches = 0;
 private float lastVerifiedDistance = -1f;
 private LocationListener verifyListener = null;

 private final Runnable tick = new Runnable() {
  @Override
  public void run() {
   long now = SystemClock.elapsedRealtime();
   if (gpsReady && deadline > 0 && now >= deadline) {
    stopSelf();
    return;
   }
   if (drift == null) return;

   try {
    double[] position = drift.positionAt(now);
    lastPushedLat = position[0];
    lastPushedLon = position[1];

    long wallTime = System.currentTimeMillis();
    long realNanos = SystemClock.elapsedRealtimeNanos();
    boolean checkHealth = (tickCount % 40 == 0);
    int pushed = 0;
    boolean permissionDenied = false;

    for (String p : PROVIDERS) {
     if (checkHealth) {
      ensureProviderActive(p);
     }
     Location loc = buildMockLocation(p, position[0], position[1], wallTime, realNanos);
     try {
      lm.setTestProviderLocation(p, loc);
      pushed++;
     } catch (SecurityException denied) {
      permissionDenied = true;
     } catch (Exception broken) {
      // Nguồn định vị bị hệ thống gỡ/tắt tạm khi đổi mạng: tự đăng ký lại ngay thay vì dừng phiên.
      if (registerSingleProvider(p)) {
       try {
        lm.setTestProviderLocation(p, loc);
        pushed++;
       } catch (Exception ignored) {}
      }
     }
    }

    if (pushed == 0) {
     if (permissionDenied) {
      failed = true;
      gpsReady = false;
      startedAtElapsed = 0L;
      setState("error");
      stopSelf();
      return;
     }
     // Mất tín hiệu tạm thời: bỏ trạng thái sẵn sàng để không báo xanh giả và tự khôi phục lại.
     if (gpsReady) {
      resetVerificationState(now, SystemClock.elapsedRealtimeNanos());
      setState("starting");
      updateNotification(false);
     }
     registerAllProviders();
    } else {
     failed = false;
     if (!gpsReady) {
      evaluateGpsVerification(now);
     } else {
      setState("active");
     }
    }

    // Cập nhật thông tin chi tiết mỗi nhịp khi đang khóa vị trí, và mỗi 2 nhịp khi đã sẵn sàng.
    if (!gpsReady || tickCount % 2 == 0) {
     publishDetails(now, position[0], position[1]);
    }

    tickCount++;
    if (workerHandler != null) {
     workerHandler.postDelayed(this, gpsReady ? ACTIVE_TICK_MS : LOCKING_TICK_MS);
    }
   } catch (Exception e) {
    failed = true;
    gpsReady = false;
    startedAtElapsed = 0L;
    setState("error");
    stopSelf();
   }
  }
 };

 private void publishDetails(long now, double curLat, double curLon) {
  try {
   long elapsedSec = (gpsReady && startedAtElapsed > 0L)
    ? Math.max(0L, (now - startedAtElapsed) / 1000L)
    : 0L;
   long remainingSec = (gpsReady && deadline > 0L)
    ? Math.max(0L, (deadline - now + 999L) / 1000L)
    : -1L;

   details = new JSONObject()
    .put("lat", curLat)
    .put("lon", curLon)
    .put("centerLat", lat)
    .put("centerLon", lon)
    .put("radius", driftRadius)
    .put("nextChangeSeconds", drift != null ? Math.max(0, (drift.getNextChangeAt() - now + 999) / 1000) : 0)
    .put("elapsedSeconds", elapsedSec)
    .put("remainingSeconds", remainingSec)
    .put("gpsReady", gpsReady)
    .put("readySeq", readySeq)
    .put("verifiedDistance", lastVerifiedDistance >= 0f ? Math.round(lastVerifiedDistance * 10f) / 10f : -1)
    .put("warning", verifyWarning)
    .toString();
  } catch (Exception ignored) {}
 }

 // Đánh giá xem hệ thống GPS của Android đã thực sự chuyển sang tọa độ giả lập hay chưa.
 private void evaluateGpsVerification(long now) {
  if (lm == null) return;
  if (Build.VERSION.SDK_INT >= 28 && !lm.isLocationEnabled()) {
   consecutiveMatches = 0;
   listenerMatches = 0;
   verifyWarning = "Vị trí (GPS) trên điện thoại đang tắt. Hãy bật Vị trí để chuyển GPS.";
   setState("starting");
   return;
  }

  float readbackDist = readBackVerifiedDistance();
  if (readbackDist >= 0f) {
   consecutiveMatches++;
   lastVerifiedDistance = readbackDist;
   verifyWarning = "";
  } else if (listenerMatches > 0) {
   // Callback từ LocationListener đã xác nhận hệ thống phát đúng tọa độ mới.
   consecutiveMatches++;
   verifyWarning = "";
  } else {
   consecutiveMatches = 0;
  }

  long heldMs = now - lockStartedElapsed;
  // Chốt sẵn sàng khi đã đẩy ổn định tối thiểu 500ms và hệ thống GPS xác nhận khớp liên tiếp.
  boolean confirmed = heldMs >= MIN_LOCK_HOLD_MS
   && ((listenerMatches >= 1 && consecutiveMatches >= 2) || consecutiveMatches >= 3);

  if (confirmed) {
   gpsReady = true;
   readySeq++;
   startedAtElapsed = now;
   deadline = pendingMinutes == 0 ? 0L : now + pendingMinutes * 60000L;
   deadlineElapsed = deadline;
   verifyWarning = "";
   stopVerificationListener();
   setState("active");
   updateNotification(true);
   return;
  }

  if (heldMs >= SLOW_LOCK_WARN_MS && verifyWarning.isEmpty()) {
   verifyWarning = "Đang chờ GPS phản hồi — kiểm tra đã bật Vị trí (GPS) và chọn Pinly làm vị trí mô phỏng.";
  }
  setState("starting");
 }

 private float readBackVerifiedDistance() {
  if (lm == null) return -1f;
  if (checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED) {
   return -1f;
  }
  // Ưu tiên kiểm tra nguồn GPS chính, sau đó đến nguồn fused.
  String[] checkProviders = new String[]{LocationManager.GPS_PROVIDER, "fused"};
  for (String provider : checkProviders) {
   try {
    Location last = lm.getLastKnownLocation(provider);
    float dist = verifySampleDistance(last);
    if (dist >= 0f) return dist;
   } catch (Exception ignored) {}
  }
  return -1f;
 }

 // Kiểm tra 1 mẫu Location do Android trả về: phải là gói mock mới sinh sau lúc khóa và nằm gần mục tiêu.
 private float verifySampleDistance(Location sample) {
  if (sample == null) return -1f;
  boolean isMock = Build.VERSION.SDK_INT >= 31 ? sample.isMock() : sample.isFromMockProvider();
  if (!isMock) return -1f;
  if (sample.getElapsedRealtimeNanos() < lockStartedNanos) return -1f;
  if (!Double.isFinite(sample.getLatitude()) || !Double.isFinite(sample.getLongitude())) return -1f;

  float[] results = new float[1];
  Location.distanceBetween(sample.getLatitude(), sample.getLongitude(), lastPushedLat, lastPushedLon, results);
  float dist = results[0];
  float toleranceMeters = Math.max(30f, driftRadius + 15f);
  return (Float.isFinite(dist) && dist <= toleranceMeters) ? dist : -1f;
 }

 private void resetVerificationState(long nowElapsed, long nowNanos) {
  gpsReady = false;
  startedAtElapsed = 0L;
  deadline = 0L;
  deadlineElapsed = 0L;
  lockStartedElapsed = nowElapsed;
  lockStartedNanos = nowNanos;
  consecutiveMatches = 0;
  listenerMatches = 0;
  lastVerifiedDistance = -1f;
  verifyWarning = "";
  startVerificationListener();
 }

 private void startVerificationListener() {
  stopVerificationListener();
  if (lm == null || workerThread == null) return;
  if (checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED) return;

  verifyListener = new LocationListener() {
   @Override
   public void onLocationChanged(Location location) {
    if (verifyListener != this || gpsReady) return;
    float dist = verifySampleDistance(location);
    if (dist >= 0f) {
     listenerMatches++;
     lastVerifiedDistance = dist;
    }
   }

   @Override public void onProviderEnabled(String provider) {}
   @Override public void onProviderDisabled(String provider) {}
   @Override public void onStatusChanged(String provider, int status, Bundle extras) {}
  };

  for (String provider : new String[]{LocationManager.GPS_PROVIDER, "fused"}) {
   try {
    lm.requestLocationUpdates(provider, 100L, 0f, verifyListener, workerThread.getLooper());
   } catch (Exception ignored) {}
  }
 }

 private void stopVerificationListener() {
  if (lm != null && verifyListener != null) {
   try { lm.removeUpdates(verifyListener); } catch (Exception ignored) {}
  }
  verifyListener = null;
 }

 private Location buildMockLocation(String provider, double latitude, double longitude, long wallTime, long realNanos) {
  Location l = new Location(provider);
  l.setLatitude(latitude);
  l.setLongitude(longitude);
  l.setAltitude(12.0);
  // Độ chính xác cao (1m) + đầy đủ thông số 3D & số vệ tinh giúp ưu tiên cao hơn tín hiệu Wi-Fi/Cell thật.
  l.setAccuracy(1.0f);
  l.setVerticalAccuracyMeters(1.2f);
  l.setSpeed(0.0f);
  l.setSpeedAccuracyMetersPerSecond(0.1f);
  l.setBearing(0.0f);
  l.setBearingAccuracyDegrees(1.0f);
  l.setTime(wallTime);
  l.setElapsedRealtimeNanos(realNanos);
  if (Build.VERSION.SDK_INT >= 29) {
   l.setElapsedRealtimeUncertaintyNanos(0.0);
  }
  Bundle extras = new Bundle();
  extras.putInt("satellites", 12);
  l.setExtras(extras);
  return l;
 }

 private boolean registerSingleProvider(String provider) {
  if (lm == null) return false;
  try {
   try { lm.removeTestProvider(provider); } catch (Exception ignored) {}
   lm.addTestProvider(
    provider,
    false, false, false, false,
    true, true, true,
    ProviderProperties.POWER_USAGE_LOW,
    ProviderProperties.ACCURACY_FINE
   );
   lm.setTestProviderEnabled(provider, true);
   return true;
  } catch (Exception ignored) {
   return false;
  }
 }

 private void ensureProviderActive(String provider) {
  if (lm == null) return;
  try {
   if (!lm.isProviderEnabled(provider)) {
    lm.setTestProviderEnabled(provider, true);
   }
  } catch (Exception e) {
   registerSingleProvider(provider);
  }
 }

 private int registerAllProviders() {
  int okCount = 0;
  for (String p : PROVIDERS) {
   if (registerSingleProvider(p)) okCount++;
  }
  return okCount;
 }

 private void setState(String s) {
  if (s.equals(lastSavedState)) return;
  lastSavedState = s;
  getSharedPreferences("session", 0).edit().putString("state", s).apply();
 }

 private Notification buildNotification(double targetLat, double targetLon, int radius, boolean ready) {
  PendingIntent open = PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class), PendingIntent.FLAG_IMMUTABLE);
  PendingIntent stop = PendingIntent.getService(this, 1, new Intent(this, MockService.class).setAction("stop"), PendingIntent.FLAG_IMMUTABLE);
  String title = ready ? "Pinly · ✓ GPS đã sẵn sàng" : "Pinly · Đang chuyển GPS…";
  String text = String.format(
   Locale.US,
   "%.5f, %.5f · " + (radius > 0 ? "Dao động ≤ " + radius + " m" : "Cố định"),
   targetLat, targetLon
  );
  return new Notification.Builder(this, "mock")
   .setSmallIcon(vn.pinly.R.drawable.ic_pin)
   .setContentTitle(title)
   .setContentText(text)
   .setContentIntent(open)
   .setOngoing(true)
   .addAction(new Notification.Action.Builder(null, "Dừng", stop).build())
   .build();
 }

 private void updateNotification(boolean ready) {
  if (nm == null) return;
  try {
   nm.notify(1, buildNotification(lat, lon, driftRadius, ready));
  } catch (Exception ignored) {}
 }

 private void acquireWakeLock() {
  try {
   PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
   if (pm != null && wakeLock == null) {
    wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Pinly:MockLocationLock");
    wakeLock.setReferenceCounted(false);
    // Giới hạn tối đa 4 giờ để an toàn pin tuyệt đối.
    wakeLock.acquire(4L * 60L * 60L * 1000L);
   }
  } catch (Exception ignored) {}
 }

 private void releaseWakeLock() {
  try {
   if (wakeLock != null && wakeLock.isHeld()) wakeLock.release();
  } catch (Exception ignored) {}
  wakeLock = null;
 }

 @Override
 public void onCreate() {
  super.onCreate();
  running = true;
  gpsReady = false;
  startedAtElapsed = 0L;
  deadlineElapsed = 0L;
  verifyWarning = "";
  lm = (LocationManager) getSystemService(LOCATION_SERVICE);
  nm = getSystemService(NotificationManager.class);
  workerThread = new HandlerThread("pinly-mock-loop", Process.THREAD_PRIORITY_MORE_FAVORABLE);
  workerThread.start();
  workerHandler = new Handler(workerThread.getLooper());

  if (nm != null) {
   NotificationChannel ch = new NotificationChannel("mock", "Dịch vụ nền", NotificationManager.IMPORTANCE_MIN);
   ch.setShowBadge(false);
   ch.setSound(null, null);
   ch.enableVibration(false);
   nm.createNotificationChannel(ch);
  }
 }

 @Override
 public int onStartCommand(Intent i, int flags, int id) {
  if (i == null || "stop".equals(i.getAction())) {
   stopSelf();
   return START_NOT_STICKY;
  }

  final double reqLat = i.getDoubleExtra("lat", Double.NaN);
  final double reqLon = i.getDoubleExtra("lon", Double.NaN);
  final int reqDrift = Math.max(0, Math.min(29, i.getIntExtra("driftRadius", 0)));
  final int reqMinutes = Math.max(0, Math.min(120, i.getIntExtra("minutes", 0)));

  if (!Double.isFinite(reqLat) || !Double.isFinite(reqLon) || Math.abs(reqLat) > 90 || Math.abs(reqLon) > 180) {
   failed = true;
   setState("error");
   stopSelf();
   return START_NOT_STICKY;
  }

  // Gọi startForeground ngay trên main thread theo yêu cầu Android, trạng thái ban đầu là "Đang chuyển GPS…"
  gpsReady = false;
  startedAtElapsed = 0L;
  deadlineElapsed = 0L;
  verifyWarning = "";
  startForeground(1, buildNotification(reqLat, reqLon, reqDrift, false));
  acquireWakeLock();

  if (workerHandler != null) {
   workerHandler.removeCallbacksAndMessages(null);
   workerHandler.post(() -> {
    lat = reqLat;
    lon = reqLon;
    lastPushedLat = reqLat;
    lastPushedLon = reqLon;
    driftRadius = reqDrift;
    pendingMinutes = reqMinutes;
    tickCount = 0;

    try {
     drift = new LocationDrift(lat, lon, driftRadius, new Random());
    } catch (IllegalArgumentException invalid) {
     failed = true;
     setState("error");
     stopSelf();
     return;
    }

    int registered = registerAllProviders();
    if (registered == 0) {
     failed = true;
     setState("error");
     stopSelf();
     return;
    }

    failed = false;
    long nowElapsed = SystemClock.elapsedRealtime();
    long nowNanos = SystemClock.elapsedRealtimeNanos();
    resetVerificationState(nowElapsed, nowNanos);
    setState("starting");
    publishDetails(nowElapsed, lat, lon);
    if (workerHandler != null) {
     workerHandler.post(tick);
    }
   });
  }
  return START_REDELIVER_INTENT;
 }

 @Override
 public void onDestroy() {
  details = "{}";
  gpsReady = false;
  startedAtElapsed = 0L;
  deadlineElapsed = 0L;
  verifyWarning = "";
  if (workerHandler != null) {
   workerHandler.removeCallbacksAndMessages(null);
   workerHandler.post(this::stopVerificationListener);
   workerHandler = null;
  } else {
   stopVerificationListener();
  }
  if (workerThread != null) {
   workerThread.quitSafely();
   workerThread = null;
  }
  releaseWakeLock();
  if (lm != null) {
   for (String p : PROVIDERS) {
    try { lm.removeTestProvider(p); } catch (Exception ignored) {}
   }
  }
  running = false;
  lastSavedState = "";
  setState(failed ? "error" : "idle");
  stopForeground(STOP_FOREGROUND_REMOVE);
  super.onDestroy();
 }

 @Override
 public IBinder onBind(Intent i) {
  return null;
 }
}
