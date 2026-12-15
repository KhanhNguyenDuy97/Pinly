package vn.pinly;

import android.Manifest;
import android.app.AppOpsManager;
import android.app.Service;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.PixelFormat;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.SystemClock;
import android.provider.Settings;
import android.text.TextUtils;
import android.util.DisplayMetrics;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.WindowManager;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.Locale;

/**
 * Dịch vụ hiển thị cửa sổ nổi thu gọn (Popup / Bong bóng đồng hồ đếm phút:giây)
 * trên các ứng dụng khác, cho phép bật/tắt nhanh và chuyển điểm tuyến trong ngày.
 */
public class OverlayService extends Service {
 public static volatile boolean active = false;

 private WindowManager windowManager;
 private WindowManager.LayoutParams params;
 private LinearLayout rootView;
 private LinearLayout cardBox;
 private TextView bubbleView;
 private TextView statusDot;
 private TextView statusLabel;
 private TextView placeTitle;
 private TextView placeMeta;
 private LinearLayout routeNavRow;
 private TextView routeIndexLabel;
 private TextView toggleBtn;

 private boolean collapsed = false;
 private long lastNotifiedReadySeq = 0L;
 private boolean pulseOn = false;
 private final Handler handler = new Handler(Looper.getMainLooper());
 private final Runnable refreshTask = new Runnable() {
  @Override
  public void run() {
   pulseOn = !pulseOn;
   refreshUi();
   handler.postDelayed(this, 250);
  }
 };

 private int dp(int value) {
  return Math.round(value * getResources().getDisplayMetrics().density);
 }

 private GradientDrawable roundedBox(int fillColor, int radiusDp, int strokeColor, int strokeDp) {
  GradientDrawable bg = new GradientDrawable();
  bg.setColor(fillColor);
  bg.setCornerRadius(dp(radiusDp));
  if (strokeDp > 0) bg.setStroke(dp(strokeDp), strokeColor);
  return bg;
 }

 // Định dạng số giây thành MM:SS (số phút và giây).
 private String formatMinutesSeconds(long totalSeconds) {
  long sec = Math.max(0L, totalSeconds);
  long minutes = sec / 60L;
  long seconds = sec % 60L;
  return String.format(Locale.US, "%02d:%02d", minutes, seconds);
 }

 private long currentElapsedSeconds() {
  // Chỉ đếm thời gian sau khi hệ thống GPS đã thực sự xác minh chuyển sang tọa độ giả lập.
  if (!MockService.running || !MockService.gpsReady || MockService.startedAtElapsed <= 0L) return 0L;
  return Math.max(0L, (SystemClock.elapsedRealtime() - MockService.startedAtElapsed) / 1000L);
 }

 @Override
 public void onCreate() {
  super.onCreate();
  if (!Settings.canDrawOverlays(this)) {
   stopSelf();
   return;
  }
  active = true;
  lastNotifiedReadySeq = MockService.readySeq;
  windowManager = (WindowManager) getSystemService(WINDOW_SERVICE);
  buildOverlayView();
  DisplayMetrics dm = getResources().getDisplayMetrics();
  params = new WindowManager.LayoutParams(
   WindowManager.LayoutParams.WRAP_CONTENT,
   WindowManager.LayoutParams.WRAP_CONTENT,
   WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
   WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE | WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
   PixelFormat.TRANSLUCENT
  );
  params.gravity = Gravity.TOP | Gravity.START;
  params.x = Math.max(dp(12), dm.widthPixels - dp(268));
  params.y = dp(90);
  try {
   windowManager.addView(rootView, params);
  } catch (Exception e) {
   active = false;
   stopSelf();
   return;
  }
  refreshUi();
  handler.postDelayed(refreshTask, 250);
 }

 @Override
 public int onStartCommand(Intent intent, int flags, int startId) {
  if (intent != null && "close".equals(intent.getAction())) {
   stopSelf();
   return START_NOT_STICKY;
  }
  if (intent != null && intent.getBooleanExtra("collapsed", false)) {
   setCollapsed(true);
  }
  refreshUi();
  return START_NOT_STICKY;
 }

 private void buildOverlayView() {
  rootView = new LinearLayout(this);
  rootView.setOrientation(LinearLayout.VERTICAL);

  // Bong bóng nổi tối giản đen trắng, độ trong suốt cao: hiện đồng hồ MM:SS khi đang chạy.
  bubbleView = new TextView(this);
  bubbleView.setText("♥");
  bubbleView.setTextColor(0xCCFFFFFF);
  bubbleView.setTextSize(18);
  bubbleView.setTypeface(Typeface.MONOSPACE, Typeface.BOLD);
  bubbleView.setGravity(Gravity.CENTER);
  bubbleView.setBackground(roundedBox(0x3D000000, 26, 0x4DFFFFFF, 1));
  bubbleView.setElevation(0);
  LinearLayout.LayoutParams bubbleLp = new LinearLayout.LayoutParams(dp(52), dp(52));
  bubbleView.setLayoutParams(bubbleLp);
  bubbleView.setVisibility(View.GONE);
  attachDragAndClick(bubbleView, () -> setCollapsed(false));

  // Thẻ cửa sổ nổi điều khiển nhanh.
  cardBox = new LinearLayout(this);
  cardBox.setOrientation(LinearLayout.VERTICAL);
  cardBox.setBackground(roundedBox(0xFFFDFCFF, 18, 0xFFDED7F5, 1));
  cardBox.setElevation(dp(10));
  LinearLayout.LayoutParams cardLp = new LinearLayout.LayoutParams(dp(252), LinearLayout.LayoutParams.WRAP_CONTENT);
  cardBox.setLayoutParams(cardLp);

  // Thanh đầu thẻ dùng để kéo thả vị trí cửa sổ nổi.
  LinearLayout header = new LinearLayout(this);
  header.setOrientation(LinearLayout.HORIZONTAL);
  header.setGravity(Gravity.CENTER_VERTICAL);
  header.setPadding(dp(12), dp(8), dp(8), dp(8));
  GradientDrawable headerBg = new GradientDrawable(
   GradientDrawable.Orientation.LEFT_RIGHT,
   new int[]{0xFF7360EA, 0xFF9C69F2}
  );
  headerBg.setCornerRadii(new float[]{dp(17), dp(17), dp(17), dp(17), 0, 0, 0, 0});
  header.setBackground(headerBg);
  attachDragAndClick(header, null);

  statusDot = new TextView(this);
  statusDot.setText("●");
  statusDot.setTextSize(12);
  statusDot.setTextColor(0xFFE0DAFF);
  header.addView(statusDot);

  statusLabel = new TextView(this);
  statusLabel.setText(" Pinly · Sẵn sàng");
  statusLabel.setTextColor(Color.WHITE);
  statusLabel.setTextSize(12);
  statusLabel.setTypeface(null, Typeface.BOLD);
  statusLabel.setSingleLine(true);
  statusLabel.setEllipsize(TextUtils.TruncateAt.END);
  LinearLayout.LayoutParams statusLp = new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f);
  statusLabel.setLayoutParams(statusLp);
  header.addView(statusLabel);

  header.addView(makeHeaderButton("—", "Thu gọn thành nút tròn", () -> setCollapsed(true)));
  header.addView(makeHeaderButton("⤢", "Mở lại toàn màn hình", this::openMainApp));
  header.addView(makeHeaderButton("×", "Đóng cửa sổ nổi", this::stopSelf));
  cardBox.addView(header);

  // Phần thân hiển thị tên địa điểm, tọa độ và nút thao tác nhanh.
  LinearLayout body = new LinearLayout(this);
  body.setOrientation(LinearLayout.VERTICAL);
  body.setPadding(dp(12), dp(10), dp(12), dp(12));

  placeTitle = new TextView(this);
  placeTitle.setTextColor(0xFF24243D);
  placeTitle.setTextSize(14);
  placeTitle.setTypeface(null, Typeface.BOLD);
  placeTitle.setMaxLines(2);
  placeTitle.setEllipsize(TextUtils.TruncateAt.END);
  body.addView(placeTitle);

  placeMeta = new TextView(this);
  placeMeta.setTextColor(0xFF7B7891);
  placeMeta.setTextSize(11);
  placeMeta.setPadding(0, dp(3), 0, dp(8));
  // Chạm vào dòng tọa độ trên cửa sổ nổi để sao chép nhanh vào bộ nhớ tạm Android.
  placeMeta.setOnClickListener(v -> copyOverlayCoords());
  body.addView(placeMeta);

  // Hàng chuyển nhanh điểm trước / điểm sau trong tuyến hôm nay.
  routeNavRow = new LinearLayout(this);
  routeNavRow.setOrientation(LinearLayout.HORIZONTAL);
  routeNavRow.setGravity(Gravity.CENTER_VERTICAL);
  routeNavRow.setPadding(0, 0, 0, dp(8));

  TextView prevBtn = makeMiniButton("‹ Trước", () -> stepRoute(-1));
  routeIndexLabel = new TextView(this);
  routeIndexLabel.setTextColor(0xFF6B6682);
  routeIndexLabel.setTextSize(11);
  routeIndexLabel.setGravity(Gravity.CENTER);
  routeIndexLabel.setLayoutParams(new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));
  TextView nextBtn = makeMiniButton("Sau ›", () -> stepRoute(1));

  routeNavRow.addView(prevBtn);
  routeNavRow.addView(routeIndexLabel);
  routeNavRow.addView(nextBtn);
  body.addView(routeNavRow);

  // Nút Bắt đầu / Dừng kèm đồng hồ đếm phút:giây ngay trên cửa sổ nổi.
  toggleBtn = new TextView(this);
  toggleBtn.setText("Bắt đầu");
  toggleBtn.setTextColor(Color.WHITE);
  toggleBtn.setTextSize(13);
  toggleBtn.setTypeface(null, Typeface.BOLD);
  toggleBtn.setGravity(Gravity.CENTER);
  toggleBtn.setPadding(dp(10), dp(10), dp(10), dp(10));
  toggleBtn.setBackground(roundedBox(0xFF7360EA, 12, 0, 0));
  toggleBtn.setOnClickListener(v -> toggleMockFromOverlay());
  body.addView(toggleBtn);

  cardBox.addView(body);
  rootView.addView(bubbleView);
  rootView.addView(cardBox);
 }

 private TextView makeHeaderButton(String label, String description, Runnable action) {
  TextView btn = new TextView(this);
  btn.setText(label);
  btn.setContentDescription(description);
  btn.setTextColor(Color.WHITE);
  btn.setTextSize(14);
  btn.setTypeface(null, Typeface.BOLD);
  btn.setGravity(Gravity.CENTER);
  btn.setBackground(roundedBox(0x2EFFFFFF, 8, 0, 0));
  LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(dp(28), dp(28));
  lp.leftMargin = dp(4);
  btn.setLayoutParams(lp);
  btn.setOnClickListener(v -> action.run());
  return btn;
 }

 private TextView makeMiniButton(String label, Runnable action) {
  TextView btn = new TextView(this);
  btn.setText(label);
  btn.setTextColor(0xFF5D4BD8);
  btn.setTextSize(11);
  btn.setTypeface(null, Typeface.BOLD);
  btn.setGravity(Gravity.CENTER);
  btn.setPadding(dp(10), dp(6), dp(10), dp(6));
  btn.setBackground(roundedBox(0xFFEEEAFD, 9, 0, 0));
  btn.setOnClickListener(v -> action.run());
  return btn;
 }

 private void attachDragAndClick(View handle, Runnable onClick) {
  handle.setOnTouchListener(new View.OnTouchListener() {
   private int startX, startY;
   private float touchX, touchY;
   private boolean moved;

   @Override
   public boolean onTouch(View v, MotionEvent event) {
    if (params == null || windowManager == null) return false;
    switch (event.getAction()) {
     case MotionEvent.ACTION_DOWN:
      startX = params.x;
      startY = params.y;
      touchX = event.getRawX();
      touchY = event.getRawY();
      moved = false;
      return true;
     case MotionEvent.ACTION_MOVE:
      int dx = Math.round(event.getRawX() - touchX);
      int dy = Math.round(event.getRawY() - touchY);
      if (Math.abs(dx) > dp(6) || Math.abs(dy) > dp(6)) moved = true;
      DisplayMetrics dm = getResources().getDisplayMetrics();
      int maxX = Math.max(0, dm.widthPixels - Math.max(dp(60), rootView.getWidth()));
      int maxY = Math.max(0, dm.heightPixels - Math.max(dp(60), rootView.getHeight()));
      params.x = Math.max(0, Math.min(maxX, startX + dx));
      params.y = Math.max(dp(24), Math.min(maxY, startY + dy));
      try { windowManager.updateViewLayout(rootView, params); } catch (Exception ignored) {}
      return true;
     case MotionEvent.ACTION_UP:
      if (!moved && onClick != null) onClick.run();
      return true;
     default:
      return false;
    }
   }
  });
 }

 private void setCollapsed(boolean value) {
  collapsed = value;
  if (bubbleView != null && cardBox != null) {
   bubbleView.setVisibility(collapsed ? View.VISIBLE : View.GONE);
   cardBox.setVisibility(collapsed ? View.GONE : View.VISIBLE);
  }
  refreshUi();
 }

 private void openMainApp() {
  Intent intent = new Intent(this, MainActivity.class);
  intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT);
  startActivity(intent);
  // Đóng ngay cửa sổ nổi / nút tròn khi chuyển về giao diện toàn màn hình.
  stopSelf();
 }

 private SharedPreferences quickPrefs() {
  return getSharedPreferences("quick_state", 0);
 }

 private String formatCoordClean(double value) {
  if (!Double.isFinite(value)) return "";
  return new java.math.BigDecimal(String.format(Locale.US, "%.7f", value))
   .stripTrailingZeros()
   .toPlainString();
 }

 private void copyOverlayCoords() {
  SharedPreferences prefs = quickPrefs();
  try {
   double lat = Double.parseDouble(prefs.getString("lat", "10.7769"));
   double lon = Double.parseDouble(prefs.getString("lon", "106.7009"));
   String text = formatCoordClean(lat) + ", " + formatCoordClean(lon);
   ClipboardManager cm = (ClipboardManager) getSystemService(CLIPBOARD_SERVICE);
   if (cm != null) {
    cm.setPrimaryClip(ClipData.newPlainText("Pinly coordinates", text));
    Toast.makeText(this, "Đã sao chép tọa độ: " + text, Toast.LENGTH_SHORT).show();
   }
  } catch (Exception ignored) {}
 }

 private void stepRoute(int delta) {
  SharedPreferences prefs = quickPrefs();
  String raw = prefs.getString("routeJson", "[]");
  try {
   JSONArray arr = new JSONArray(raw);
   if (arr.length() < 2) return;
   int idx = prefs.getInt("routeIndex", 0);
   int next = (idx + delta + arr.length()) % arr.length();
   JSONObject item = arr.getJSONObject(next);
   String name = item.optString("name", "Địa điểm đã chọn");
   double lat = item.optDouble("lat", Double.NaN);
   double lon = item.optDouble("lon", Double.NaN);
   if (!Double.isFinite(lat) || !Double.isFinite(lon)) return;
   prefs.edit()
    .putString("name", name)
    .putString("lat", String.valueOf(lat))
    .putString("lon", String.valueOf(lon))
    .putString("code", item.optString("code", ""))
    .putString("workDate", item.optString("workDate", ""))
    .putString("id", item.optString("id", ""))
    .putInt("routeIndex", next)
    .putBoolean("pendingSync", true)
    .apply();
   refreshUi();
   if (MockService.running) {
    startMockWithCurrentState();
   }
  } catch (Exception ignored) {}
 }

 private void toggleMockFromOverlay() {
  if (MockService.running) {
   stopService(new Intent(this, MockService.class));
   refreshUi();
   return;
  }
  startMockWithCurrentState();
 }

 private void startMockWithCurrentState() {
  if (checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED) {
   Toast.makeText(this, "Mở Pinly để cấp quyền vị trí trước khi bắt đầu.", Toast.LENGTH_SHORT).show();
   openMainApp();
   return;
  }
  try {
   AppOpsManager ops = (AppOpsManager) getSystemService(APP_OPS_SERVICE);
   if (ops.checkOpNoThrow(AppOpsManager.OPSTR_MOCK_LOCATION, android.os.Process.myUid(), getPackageName()) != AppOpsManager.MODE_ALLOWED) {
    Toast.makeText(this, "Chọn Pinly làm ứng dụng vị trí mô phỏng trong Tùy chọn nhà phát triển.", Toast.LENGTH_SHORT).show();
    openMainApp();
    return;
   }
  } catch (Exception e) {
   openMainApp();
   return;
  }
  SharedPreferences prefs = quickPrefs();
  double lat, lon;
  try {
   lat = Double.parseDouble(prefs.getString("lat", "10.7769"));
   lon = Double.parseDouble(prefs.getString("lon", "106.7009"));
  } catch (Exception e) {
   return;
  }
  int minutes = Math.max(0, Math.min(120, prefs.getInt("minutes", 0)));
  int driftRadius = Math.max(0, Math.min(29, prefs.getInt("driftRadius", 0)));
  Intent serviceIntent = new Intent(this, MockService.class)
   .putExtra("lat", lat)
   .putExtra("lon", lon)
   .putExtra("minutes", minutes)
   .putExtra("driftRadius", driftRadius);
  startForegroundService(serviceIntent);
  handler.postDelayed(this::refreshUi, 300);
 }

 private void refreshUi() {
  if (rootView == null) return;
  SharedPreferences prefs = quickPrefs();
  boolean isRunning = MockService.running;
  boolean isGpsReady = isRunning && MockService.gpsReady;
  String name = prefs.getString("name", "Chưa chọn địa điểm");
  String code = prefs.getString("code", "");
  String displayName = (code != null && !code.isEmpty() ? "[" + code + "] " : "") + name;
  double lat = 10.7769, lon = 106.7009;
  try {
   lat = Double.parseDouble(prefs.getString("lat", "10.7769"));
   lon = Double.parseDouble(prefs.getString("lon", "106.7009"));
  } catch (Exception ignored) {}

  placeTitle.setText(displayName);
  String warning = isRunning && !isGpsReady ? MockService.verifyWarning : "";
  if (warning != null && !warning.isEmpty()) {
   placeMeta.setTextColor(0xFFC25E00);
   placeMeta.setText("⚠ " + warning);
  } else {
   placeMeta.setTextColor(0xFF7B7891);
   placeMeta.setText(String.format(Locale.US, "%.5f, %.5f ❐", lat, lon));
  }

  if (isGpsReady) {
   // Báo 1 lần ngay khoảnh khắc GPS xác minh đã chuyển sang tọa độ giả lập.
   long seq = MockService.readySeq;
   if (seq > lastNotifiedReadySeq) {
    lastNotifiedReadySeq = seq;
    Toast.makeText(this, "✓ Vị trí GPS đã sẵn sàng: " + displayName, Toast.LENGTH_SHORT).show();
   }
   String timerText = formatMinutesSeconds(currentElapsedSeconds());
   statusDot.setTextColor(0xFF4ADE80);
   statusLabel.setText(" ✓ Sẵn sàng · " + timerText);
   toggleBtn.setText("■ Dừng · ✓ " + timerText);
   toggleBtn.setBackground(roundedBox(0xFFE56878, 12, 0, 0));
   // Nút tròn đếm phút:giây với viền xanh lá báo GPS đã sẵn sàng.
   bubbleView.setText(timerText);
   bubbleView.setTextSize(12);
   bubbleView.setTextColor(0xF5FFFFFF);
   bubbleView.setBackground(roundedBox(0x66000000, 26, 0xCC4ADE80, 2));
  } else if (isRunning) {
   // Đang đẩy tín hiệu và chờ GPS hệ thống xác minh đã chuyển xong (chưa chạy đồng hồ).
   statusDot.setTextColor(pulseOn ? 0xFFF7B955 : 0xFFFFE082);
   statusLabel.setText(" Đang chuyển GPS…");
   toggleBtn.setText("⏳ Đang chuyển GPS…");
   toggleBtn.setBackground(roundedBox(0xFFE5953A, 12, 0, 0));
   bubbleView.setText("…");
   bubbleView.setTextSize(18);
   bubbleView.setTextColor(0xFFFDE68A);
   bubbleView.setBackground(roundedBox(0x66000000, 26, 0xCCF7B955, 2));
  } else {
   statusDot.setTextColor(0xFFE0DAFF);
   statusLabel.setText(" Pinly · Chờ bắt đầu");
   toggleBtn.setText("Bắt đầu");
   toggleBtn.setBackground(roundedBox(0xFF7360EA, 12, 0, 0));
   bubbleView.setText("♥");
   bubbleView.setTextSize(18);
   bubbleView.setTextColor(0xCCFFFFFF);
   bubbleView.setBackground(roundedBox(0x3D000000, 26, 0x4DFFFFFF, 1));
  }

  int total = prefs.getInt("routeCount", 0);
  int idx = prefs.getInt("routeIndex", 0);
  if (total >= 2) {
   routeNavRow.setVisibility(View.VISIBLE);
   routeIndexLabel.setText((idx + 1) + " / " + total);
  } else {
   routeNavRow.setVisibility(View.GONE);
  }
 }

 @Override
 public void onDestroy() {
  active = false;
  handler.removeCallbacks(refreshTask);
  if (windowManager != null && rootView != null) {
   try { windowManager.removeView(rootView); } catch (Exception ignored) {}
  }
  super.onDestroy();
 }

 @Override
 public IBinder onBind(Intent intent) {
  return null;
 }
}
