package vn.pinly;

import java.util.Random;

/** Independent random points around an immutable WGS84 center; never reads device GPS. */
public final class LocationDrift {
    private static final double EARTH_RADIUS = 6371008.8;
    private final double latitude, longitude, radius;
    private final Random random;
    public static final long INTERVAL_MS = 30000;
    private double[] heldPosition;
    private long nextChangeAt;

    public LocationDrift(double latitude, double longitude, double radius, Random random) {
        if (!Double.isFinite(latitude) || !Double.isFinite(longitude)
                || Math.abs(latitude) > 90 || Math.abs(longitude) > 180
                || !Double.isFinite(radius) || radius < 0 || radius > 29) {
            throw new IllegalArgumentException("Invalid center or radius");
        }
        this.latitude = latitude;
        this.longitude = longitude;
        this.radius = radius;
        this.random = random;
    }

    public double[] next() {
        if (radius == 0) return new double[] {latitude, longitude};
        double bearing = random.nextDouble() * 2 * Math.PI;
        // sqrt distributes samples across the disk, with a margin below the radius.
        double distance = Math.sqrt(random.nextDouble()) * radius * .98;
        double angular = distance / EARTH_RADIUS;
        double lat = Math.toRadians(latitude), lon = Math.toRadians(longitude);
        double resultLat = Math.asin(Math.max(-1, Math.min(1,
                Math.sin(lat) * Math.cos(angular) + Math.cos(lat) * Math.sin(angular) * Math.cos(bearing))));
        double resultLon = lon + Math.atan2(Math.sin(bearing) * Math.sin(angular) * Math.cos(lat),
                Math.cos(angular) - Math.sin(lat) * Math.sin(resultLat));
        return new double[] {Math.toDegrees(resultLat), ((Math.toDegrees(resultLon) + 540) % 360) - 180};
    }
    public double[] positionAt(long elapsedMillis) {
        if (heldPosition == null || elapsedMillis >= nextChangeAt) {
            heldPosition = next();
            nextChangeAt = elapsedMillis + INTERVAL_MS;
        }
        return heldPosition.clone();
    }

    public long getNextChangeAt() { return nextChangeAt; }

}
