package vn.pinly;

import android.app.Instrumentation;
import android.os.Bundle;
import org.json.*;
import java.io.*;
import java.util.Random;

public final class FeatureInstrumentation extends Instrumentation {
    private int checks;
    @Override public void onCreate(Bundle arguments) { super.onCreate(arguments); start(); }
    @Override public void onStart() {
        new Thread(() -> {
            Bundle result = new Bundle();
            try {
                testExcel(); testDrift(); testRealFixFilter();
                result.putString("stream", "PASS: XLSX parser, sparse rows, shared/rich strings, formulas, invalid/oversized inputs; 30-second random points, dateline, poles, disabled mode; real-fix filtering. Checks="+checks);
                finish(-1, result);
            } catch (Throwable error) {
                result.putString("stream", "FAIL: "+android.util.Log.getStackTraceString(error)); finish(1,result);
            }
        }).start();
    }
    private void check(boolean value, String reason) {checks++;if(!value)throw new AssertionError(reason);}
    private JSONObject parse(String name) throws Exception {
        try(InputStream input=getContext().getAssets().open(name)){return ExcelImporter.parse(input);}
    }
    private void rejects(String name) throws Exception {
        try {parse(name);}catch(Exception expected){checks++;return;}
        throw new AssertionError("Accepted invalid input: "+name);
    }
    private void testExcel() throws Exception {
        JSONObject parsed=parse("inline.xlsx");JSONArray rows=parsed.getJSONArray("rows");
        check(rows.length()==5,"Blank rows skipped");
        check(parsed.getJSONArray("rowNumbers").getInt(2)==4,"Physical row preserved");
        check(rows.getJSONArray(1).getString(0).equals("Hà Nội"),"Unicode name");
        check(rows.getJSONArray(2).getString(1).equals("108,2498"),"Decimal comma retained for preview");
        check(rows.getJSONArray(4).getString(1).isEmpty(),"Formula not evaluated or imported from cached value");
        check(parsed.getInt("formulas")==1,"Formula warning count");
        check(parse("shared.xlsx").getJSONArray("rows").getJSONArray(1).getString(0).equals("Hồ Gươm"),"Shared rich text");
        rejects("too-many.xlsx");rejects("traversal.xlsx");rejects("doctype.xlsx");rejects("expanded.xlsx");rejects("shared-expanded.xlsx");
        try{ExcelImporter.parse(new ByteArrayInputStream(new byte[5*1024*1024+1]));throw new AssertionError("Accepted large file");}catch(IOException expected){checks++;}
        try{ExcelImporter.parse(new ByteArrayInputStream("not a workbook".getBytes()));throw new AssertionError("Accepted non-XLSX");}catch(IOException expected){checks++;}
    }
    private static double distance(double lat1,double lon1,double lat2,double lon2) {
        double a=Math.pow(Math.sin(Math.toRadians(lat2-lat1)/2),2)+Math.cos(Math.toRadians(lat1))*Math.cos(Math.toRadians(lat2))*Math.pow(Math.sin(Math.toRadians(lon2-lon1)/2),2);
        return 6371008.8*2*Math.asin(Math.sqrt(Math.min(1,a)));
    }
    private void testDrift() {
        double[][] centers={{10.7769,106.7009},{21.0287,105.8522},{0,179.99999},{89.9999,-179.99999},{90,0},{-90,0}};
        for(double[] center:centers) for(int radius:new int[]{0,5,15,29}) {
            LocationDrift drift=new LocationDrift(center[0],center[1],radius,new Random(42));
            double lastLat=center[0],lastLon=center[1];boolean changed=false;
            for(int i=0;i<20000;i++) {
                double[] point=drift.next();
                check(Double.isFinite(point[0])&&Double.isFinite(point[1])&&Math.abs(point[0])<=90&&Math.abs(point[1])<=180,"Coordinate bounds");
                check(distance(center[0],center[1],point[0],point[1])<=radius+0.02,"Escaped fixed radius");
                if(radius==0)check(point[0]==center[0]&&point[1]==center[1],"Disabled drift moved center");

                if(distance(center[0],center[1],point[0],point[1])>.1)changed=true;
                lastLat=point[0];lastLon=point[1];
            }
            if(radius>0)check(changed,"Drift never changed position");
        }
        LocationDrift held=new LocationDrift(10.7769,106.7009,29,new Random(99));
        double[] first=held.positionAt(1000);
        check(java.util.Arrays.equals(first,held.positionAt(30999)),"Position changed before 30 seconds");
        double[] second=held.positionAt(31000);
        check(!java.util.Arrays.equals(first,second),"Position did not change at 30 seconds");
        check(java.util.Arrays.equals(second,held.positionAt(60999)),"Second position changed early");
        double[] afterSleep=held.positionAt(180000);
        check(java.util.Arrays.equals(afterSleep,held.positionAt(180001)),"Missed intervals produced a burst");
        double[] protectedCopy=held.positionAt(180001);protectedCopy[0]=0;
        check(held.positionAt(180001)[0]!=0,"Caller mutated internal held position");
        try{new LocationDrift(10,106,30,new Random());throw new AssertionError("Accepted 30m");}catch(IllegalArgumentException expected){checks++;}
    }
    private void testRealFixFilter() {
        long now=android.os.SystemClock.elapsedRealtimeNanos(), start=now-1000000000L;
        android.location.Location fix=new android.location.Location("gps");
        fix.setLatitude(10.777);fix.setLongitude(106.701);fix.setAccuracy(4);fix.setElapsedRealtimeNanos(now);
        check(RealLocationController.isUsable(fix,start,now),"Rejected fresh real fix");
        fix.setElapsedRealtimeNanos(start-1);
        check(!RealLocationController.isUsable(fix,start,now),"Accepted stale fix");
        fix.setElapsedRealtimeNanos(now+1);
        check(!RealLocationController.isUsable(fix,start,now),"Accepted future fix");
        fix.setElapsedRealtimeNanos(now);fix.setLatitude(Double.NaN);
        check(!RealLocationController.isUsable(fix,start,now),"Accepted invalid coordinates");
        fix.setLatitude(10.777);fix.removeAccuracy();
        check(!RealLocationController.isUsable(fix,start,now),"Accepted missing accuracy");
        fix.setAccuracy(4);
        if(android.os.Build.VERSION.SDK_INT>=31){fix.setMock(true);check(!RealLocationController.isUsable(fix,start,now),"Accepted mock as real");}
    }

}
