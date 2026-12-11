package vn.pinly;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.location.Location;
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
 * Dịch vụ phát tọa độ giả lập độ ổn định cao:
 * - Chạy trên luồng ưu tiên cao riêng (HandlerThread) độc lập với giao diện.
 * - Phát liên tục 4 lần/giây (250 ms) tới cả 3 nguồn gps, network, fused để áp đảo tín hiệu Wi-Fi/Cell thật.
 * - Tự phục hồi nguồn định vị nếu Android đặt lại khi đổi mạng; giữ WakeLock nhẹ tránh bị trì hoãn nền.
 */
public class MockService extends Service {
 public static volatile String details = "{}";
 public static volatile boolean running = false;
 // Lưu mốc thời gian đơn điệu (elapsedRealtime) để đếm phút:giây chính xác kể cả khi đổi giờ máy.
 public static volatile long startedAtElapsed = 0L;
 public static volatile long deadlineElapsed = 0L;

 private static final String[] PROVIDERS = new String[]{
  LocationManager.GPS_PROVIDER,
  LocationManager.NETWORK_PROVIDER,
  "fused"
 };
 private static final long TICK_INTERVAL_MS = 250L;

 private LocationDrift drift;
 private int driftRadius;
 private LocationManager lm;
 private HandlerThread workerThread;
 private Handler workerHandler;
 private PowerManager.WakeLock wakeLock;

 private double lat, lon;
 private long deadline;
 private boolean failed = false;
 private String lastSavedState = "";
 private int tickCount = 0;

 private final Runnable tick = new Runnable() {
  @Override
  public void run() {
   long now = SystemClock.elapsedRealtime();
   if (deadline > 0 && now >= deadline) {
    stopSelf();
    return;
   }
   try {
    double[] position = drift.positionAt(now);
    long elapsedSec = startedAtElapsed > 0 ? Math.max(0L, (now - startedAtElapsed) / 1000L) : 0L;
    long remainingSec = deadline > 0 ? Math.max(0L, (deadline - now + 999L) / 1000L) : -1L;

    // Cập nhật chuỗi thông tin chi tiết mỗi 2 nhịp (~500ms) để tiết kiệm CPU mà vẫn mượt đồng hồ.
    if (tickCount % 2 == 0) {
     details = new JSONObject()
      .put("lat", position[0])
      .put("lon", position[1])
      .put("centerLat", lat)
      .put("centerLon", lon)
      .put("radius", driftRadius)
      .put("nextChangeSeconds", Math.max(0, (drift.getNextChangeAt() - now + 999) / 1000))
      .put("elapsedSeconds", elapsedSec)
      .put("remainingSeconds", remainingSec)
      .toString();
    }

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
      setState("error");
      stopSelf();
      return;
     }
     // Thử khôi phục toàn bộ nguồn định vị ở nhịp tiếp theo nếu tạm thời chưa đẩy được.
     registerAllProviders();
    } else {
     failed = false;
     setState("active");
    }

    tickCount++;
    if (workerHandler != null) {
     workerHandler.postDelayed(this, TICK_INTERVAL_MS);
    }
   } catch (Exception e) {
    failed = true;
    setState("error");
    stopSelf();
   }
  }
 };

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
  lm = (LocationManager) getSystemService(LOCATION_SERVICE);
  workerThread = new HandlerThread("pinly-mock-loop", Process.THREAD_PRIORITY_MORE_FAVORABLE);
  workerThread.start();
  workerHandler = new Handler(workerThread.getLooper());

  NotificationManager nm = getSystemService(NotificationManager.class);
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
  lat = i.getDoubleExtra("lat", 0);
  lon = i.getDoubleExtra("lon", 0);
  driftRadius = Math.max(0, Math.min(29, i.getIntExtra("driftRadius", 0)));
  try {
   drift = new LocationDrift(lat, lon, driftRadius, new Random());
  } catch (IllegalArgumentException invalid) {
   failed = true;
   setState("error");
   stopSelf();
   return START_NOT_STICKY;
  }

  int minutes = Math.max(0, Math.min(120, i.getIntExtra("minutes", 0)));
  long now = SystemClock.elapsedRealtime();
  startedAtElapsed = now;
  deadline = minutes == 0 ? 0 : now + minutes * 60000L;
  deadlineElapsed = deadline;
  tickCount = 0;

  PendingIntent open = PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class), PendingIntent.FLAG_IMMUTABLE);
  PendingIntent stop = PendingIntent.getService(this, 1, new Intent(this, MockService.class).setAction("stop"), PendingIntent.FLAG_IMMUTABLE);
  Notification n = new Notification.Builder(this, "mock")
   .setSmallIcon(vn.pinly.R.drawable.ic_pin)
   .setContentTitle("Pinly · Đang hoạt động")
   .setContentText(String.format(Locale.US, "%.5f, %.5f · " + (driftRadius > 0 ? "Dao động ≤ " + driftRadius + " m" : "Cố định"), lat, lon))
   .setContentIntent(open)
   .setOngoing(true)
   .addAction(new Notification.Action.Builder(null, "Dừng", stop).build())
   .build();

  startForeground(1, n);
  acquireWakeLock();

  if (workerHandler != null) workerHandler.removeCallbacks(tick);
  int registered = registerAllProviders();
  if (registered == 0) {
   failed = true;
   setState("error");
   stopSelf();
   return START_NOT_STICKY;
  }

  failed = false;
  if (workerHandler != null) workerHandler.post(tick);
  return START_REDELIVER_INTENT;
 }

 @Override
 public void onDestroy() {
  details = "{}";
  startedAtElapsed = 0L;
  deadlineElapsed = 0L;
  if (workerHandler != null) {
   workerHandler.removeCallbacks(tick);
   workerHandler = null;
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
