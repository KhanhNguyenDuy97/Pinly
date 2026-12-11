package vn.pinly;

import android.Manifest;
import android.content.Context;
import android.content.pm.PackageManager;
import android.location.*;
import android.os.*;

/** One foreground request, fresh non-mock fixes only. Never returns a cached mock. */
public final class RealLocationController {
    public interface Callback {
        void success(Location location);
        void error(String message);
    }
    private final Context context;
    private final LocationManager manager;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Callback callback;
    private LocationListener listener;
    private long startedNanos;
    private final Runnable timeout = () -> fail("Chưa lấy được vị trí thật sau 30 giây. Bật Vị trí, thử ra nơi thoáng rồi định vị lại.");

    public RealLocationController(Context context, Callback callback) {
        this.context = context;
        this.manager = (LocationManager) context.getSystemService(Context.LOCATION_SERVICE);
        this.callback = callback;
    }

    public static boolean isUsable(Location fix, long startedNanos, long nowNanos) {
        if (fix == null || fix.isFromMockProvider() || !Double.isFinite(fix.getLatitude())
                || !Double.isFinite(fix.getLongitude()) || Math.abs(fix.getLatitude()) > 90
                || Math.abs(fix.getLongitude()) > 180 || !fix.hasAccuracy()
                || !Float.isFinite(fix.getAccuracy()) || fix.getAccuracy() < 0) return false;
        long timestamp = fix.getElapsedRealtimeNanos();
        // Request listeners can deliver historical fixes; reject anything before this request.
        return timestamp >= startedNanos && timestamp <= nowNanos;
    }

    public void request() {
        cancel();
        if (MockService.running) { callback.error("Hãy dừng phiên giả lập rồi bấm Vị trí thật."); return; }
        if (Build.VERSION.SDK_INT >= 28 && !manager.isLocationEnabled()) {
            callback.error("Hãy bật Vị trí/GPS trong cài đặt Android rồi thử lại."); return;
        }
        startedNanos = SystemClock.elapsedRealtimeNanos();
        listener = new LocationListener() {
            @Override public void onLocationChanged(Location fix) {
                if (listener != this) return;
                if (MockService.running) { fail("Phiên giả lập đã bắt đầu; đã hủy định vị thật."); return; }
                if (!isUsable(fix, startedNanos, SystemClock.elapsedRealtimeNanos())) return;
                Location result = new Location(fix);
                cancel(); callback.success(result);
            }
            @Override public void onProviderEnabled(String provider) {}
            @Override public void onProviderDisabled(String provider) {
                if (listener == this && Build.VERSION.SDK_INT >= 28 && !manager.isLocationEnabled())
                    fail("Hãy bật Vị trí/GPS trong cài đặt Android rồi thử lại.");
            }
            @Override public void onStatusChanged(String provider, int status, Bundle extras) {}
        };
        boolean registered = false;
        boolean fine = context.checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED;
        for (String provider : new String[] {LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER, "fused"}) {
            if (LocationManager.GPS_PROVIDER.equals(provider) && !fine) continue;
            try {
                if (!manager.isProviderEnabled(provider)) continue;
                manager.requestLocationUpdates(provider, 500, 0, listener, Looper.getMainLooper());
                registered = true;
            } catch (IllegalArgumentException ignored) {
                // A provider can be absent on this device.
            } catch (SecurityException denied) {
                fail("Chưa có quyền định vị. Hãy cấp quyền vị trí cho Pinly rồi thử lại."); return;
            }
        }
        if (!registered) { fail("Hãy bật Vị trí/GPS trong cài đặt Android rồi thử lại."); return; }
        if (listener != null) handler.postDelayed(timeout, 30000);
    }

    private void fail(String message) { cancel(); callback.error(message); }

    public boolean isPending() { return listener != null; }

    public void cancel() {
        handler.removeCallbacks(timeout);
        if (listener != null) {
            try { manager.removeUpdates(listener); } catch (SecurityException ignored) {}
            listener = null;
        }
    }
}
