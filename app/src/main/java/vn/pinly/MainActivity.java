package vn.pinly;

import android.app.*;
import android.content.res.Configuration;
import android.net.Uri;
import android.os.*;
import android.Manifest;
import android.content.*;
import android.content.pm.PackageManager;
import android.location.*;
import android.provider.Settings;
import android.webkit.*;
import org.json.*;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.concurrent.*;

public class MainActivity extends Activity {
 byte[] pendingExport;
 RealLocationController realLocation; AppUpdater appUpdater; boolean awaitingRealPermission=false; boolean awaitingOverlayPermission=false;
 WebView web; boolean pageReady=false; final ArrayDeque<String> pendingScripts=new ArrayDeque<>(); final ExecutorService worker=Executors.newSingleThreadExecutor(); final ExecutorService importWorker=Executors.newSingleThreadExecutor();
 @Override public void onCreate(Bundle b){super.onCreate(b); boolean running=false; for(ActivityManager.RunningServiceInfo service:((ActivityManager)getSystemService(ACTIVITY_SERVICE)).getRunningServices(Integer.MAX_VALUE)) if(MockService.class.getName().equals(service.service.getClassName())) running=true; if(!running)getSharedPreferences("session",0).edit().putString("state","idle").apply(); getWindow().setStatusBarColor(0xfff7f6fc);getWindow().setNavigationBarColor(0xfff7f6fc);getWindow().getDecorView().setSystemUiVisibility(android.view.View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR);
 WebView.setWebContentsDebuggingEnabled((getApplicationInfo().flags & android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE)!=0);
 web=new WebView(this);android.widget.FrameLayout root=new android.widget.FrameLayout(this);root.addView(web,new android.widget.FrameLayout.LayoutParams(-1,-1));setContentView(root); root.setOnApplyWindowInsetsListener((v,insets)->{v.setPadding(insets.getSystemWindowInsetLeft(),insets.getSystemWindowInsetTop(),insets.getSystemWindowInsetRight(),insets.getSystemWindowInsetBottom());return insets.consumeSystemWindowInsets();}); web.setBackgroundColor(0xfff7f6fc);web.getSettings().setJavaScriptEnabled(true); web.getSettings().setDomStorageEnabled(true);web.getSettings().setCacheMode(WebSettings.LOAD_DEFAULT);web.getSettings().setAllowFileAccess(false);web.getSettings().setAllowContentAccess(false);web.getSettings().setUserAgentString(web.getSettings().getUserAgentString()+" Pinly/1.6");
 web.setWebViewClient(new WebViewClient(){@Override public void onPageStarted(WebView v,String url,android.graphics.Bitmap icon){pageReady=false;}
 @Override public void onPageFinished(WebView v,String url){pageReady=true;while(!pendingScripts.isEmpty())v.evaluateJavascript(pendingScripts.removeFirst(),null);emitWindowMode();}
 @Override public void onReceivedHttpError(WebView v,WebResourceRequest r,WebResourceResponse response){if("api.maptiler.com".equals(r.getUrl().getHost()))emit("mapHttpError",response.getStatusCode());}
 @Override public WebResourceResponse shouldInterceptRequest(WebView v,WebResourceRequest r){if("appassets.androidplatform.net".equals(r.getUrl().getHost())){try {String p=r.getUrl().getPath().substring(1);return new WebResourceResponse(p.endsWith("js")?"text/javascript":p.endsWith("css")?"text/css":p.endsWith("svg")?"image/svg+xml":"text/html","UTF-8",getAssets().open(p));}catch(Exception e){return new WebResourceResponse("text/plain","UTF-8",404,"Not found",null,null);}}return super.shouldInterceptRequest(v,r);} @Override public boolean shouldOverrideUrlLoading(WebView v,WebResourceRequest r){if("https".equals(r.getUrl().getScheme()) && ("www.openstreetmap.org".equals(r.getUrl().getHost()) || "www.maptiler.com".equals(r.getUrl().getHost())))try{startActivity(new Intent(Intent.ACTION_VIEW,r.getUrl()));}catch(Exception ignored){}return true;}});
 realLocation=new RealLocationController(this,new RealLocationController.Callback(){
  public void success(Location location){try{emit("realLocationResult",new JSONObject().put("lat",location.getLatitude()).put("lon",location.getLongitude()).put("accuracy",location.getAccuracy()));}catch(Exception error){emit("realLocationError","Không đọc được vị trí thật.");}}
  public void error(String message){emit("realLocationError",message);}
 });
 appUpdater=new AppUpdater(this,new AppUpdater.Listener(){
  public void onCheckResult(JSONObject payload){emit("appUpdateChecked",payload.toString());}
  public void onDownloadProgress(JSONObject payload){emit("appUpdateProgress",payload.toString());}
  public void onDownloadError(String message){emit("appUpdateError",message);}
  public void onNeedInstallPermission(){emit("appUpdateNeedPermission","");}
  public void onInstallerLaunched(){emit("appUpdateInstallerOpened","");}
 });
 web.addJavascriptInterface(new Bridge(),"Android"); web.loadUrl("https://appassets.androidplatform.net/index.html");
 // Tự động kiểm tra nhanh bản mới ngay trên luồng nền song song lúc mở app (không làm chậm giao diện).
 appUpdater.checkForUpdate(false); }

 void emit(String fn,Object value){runOnUiThread(()->{if(isFinishing()||isDestroyed())return;String script="if(typeof "+fn+"==='function')"+fn+"("+JSONObject.quote(String.valueOf(value))+")";if(pageReady)web.evaluateJavascript(script,null);else pendingScripts.addLast(script);});}

 // Gửi trạng thái chia đôi màn hình và cửa sổ nổi xuống giao diện WebView.
 void emitWindowMode(){
  try{
   JSONObject state=new JSONObject()
    .put("multiWindow",isInMultiWindowMode())
    .put("overlayActive",OverlayService.active)
    .put("overlayPermission",Settings.canDrawOverlays(this));
   emit("windowModeChanged",state.toString());
  }catch(Exception ignored){}
 }

 @Override protected void onResume(){
  super.onResume();
  // Nếu người dùng vừa cấp quyền hiển thị trên ứng dụng khác, tự mở cửa sổ nổi ngay.
  if(awaitingOverlayPermission){
   awaitingOverlayPermission=false;
   if(Settings.canDrawOverlays(this)){
    startService(new Intent(this,OverlayService.class));
    emitWindowMode();
    moveTaskToBack(true);
    return;
   }else{
    emit("toast","Chưa bật quyền hiển thị trên ứng dụng khác.");
   }
  }
  // Khi đã quay lại giao diện toàn màn hình, tự động ẩn cửa sổ nổi hoặc nút tròn nổi.
  if(OverlayService.active){
   stopService(new Intent(this,OverlayService.class));
  }
  if(appUpdater!=null)appUpdater.resumePendingInstallIfPermitted(this);
  emitWindowMode();
  // Đồng bộ ngược lại điểm nếu người dùng vừa đổi điểm bằng nút Trước/Sau trên cửa sổ nổi.
  SharedPreferences prefs=getSharedPreferences("quick_state",0);
  if(prefs.getBoolean("pendingSync",false)){
   prefs.edit().putBoolean("pendingSync",false).apply();
   try{
    JSONObject synced=new JSONObject()
     .put("name",prefs.getString("name",""))
     .put("code",prefs.getString("code",""))
     .put("workDate",prefs.getString("workDate",""))
     .put("id",prefs.getString("id",""))
     .put("lat",Double.parseDouble(prefs.getString("lat","10.7769")))
     .put("lon",Double.parseDouble(prefs.getString("lon","106.7009")));
    emit("syncPointFromOverlay",synced.toString());
   }catch(Exception ignored){}
  }
 }

 @Override public void onMultiWindowModeChanged(boolean isInMultiWindowMode, Configuration newConfig){
  super.onMultiWindowModeChanged(isInMultiWindowMode,newConfig);
  emitWindowMode();
 }

 @Override protected void onActivityResult(int requestCode,int resultCode,Intent data){
 super.onActivityResult(requestCode,resultCode,data);
 if(requestCode==43){if(resultCode!=RESULT_OK||data==null||data.getData()==null){pendingExport=null;emit("exportResult","Đã hủy xuất file.");return;}byte[] bytes=pendingExport;pendingExport=null;android.net.Uri target=data.getData();importWorker.execute(()->{try(java.io.OutputStream output=getContentResolver().openOutputStream(target)){if(output==null||bytes==null)throw new java.io.IOException();output.write(bytes);emit("exportResult","Đã lưu file Excel.");}catch(Exception e){emit("exportResult","Không lưu được file Excel.");}});return;}
 if(requestCode!=42)return;
 if(resultCode!=RESULT_OK||data==null||data.getData()==null){emit("importCancelled","");return;}
 android.net.Uri uri=data.getData();
 importWorker.execute(()->{try(java.io.InputStream input=getContentResolver().openInputStream(uri)){
  if(input==null)throw new java.io.IOException("Không mở được file.");
  emit("importLoaded",ExcelImporter.parse(input));
 }catch(Exception error){String message=error instanceof java.io.IOException?error.getMessage():"File không phải Excel .xlsx hợp lệ. Hãy lưu lại file bằng Excel hoặc Google Sheets.";emit("importFailed",message);}});
 }
 void requestRealLocation(){
  if(MockService.running){emit("realLocationError","Hãy dừng phiên giả lập và chờ dừng xong trước khi định vị thật.");return;}
  if(checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION)!=PackageManager.PERMISSION_GRANTED && checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION)!=PackageManager.PERMISSION_GRANTED){
   awaitingRealPermission=true;requestPermissions(new String[]{Manifest.permission.ACCESS_FINE_LOCATION,Manifest.permission.ACCESS_COARSE_LOCATION},9);return;
  }
  realLocation.request();
 }
 @Override public void onRequestPermissionsResult(int code,String[] permissions,int[] results){
  super.onRequestPermissionsResult(code,permissions,results);
  if(code!=9||!awaitingRealPermission)return;
  awaitingRealPermission=false;
  if(checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION)==PackageManager.PERMISSION_GRANTED || checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION)==PackageManager.PERMISSION_GRANTED)requestRealLocation();
  else emit("realLocationError","Cần quyền vị trí để định vị thật. Bạn có thể cấp quyền trong cài đặt ứng dụng.");
 }
 @Override protected void onStop(){
  super.onStop();
  if(realLocation!=null && (realLocation.isPending()||awaitingRealPermission)){awaitingRealPermission=false;realLocation.cancel();emit("realLocationError","Đã hủy định vị thật khi rời ứng dụng. Bấm Vị trí thật để thử lại.");}
 }
 class Bridge {
 @JavascriptInterface public void exportWorkbook(String base64){if(base64.length()>12000000){emit("exportResult","Danh sách quá lớn, hãy lọc theo ngày rồi xuất.");return;}runOnUiThread(()->{if(pendingExport!=null){emit("exportResult","Đang chờ lưu file trước.");return;}try{pendingExport=android.util.Base64.decode(base64,android.util.Base64.DEFAULT);Intent intent=new Intent(Intent.ACTION_CREATE_DOCUMENT).setType("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet").addCategory(Intent.CATEGORY_OPENABLE).putExtra(Intent.EXTRA_TITLE,"Pinly-dia-diem.xlsx");startActivityForResult(intent,43);}catch(Exception e){pendingExport=null;emit("exportResult","Không mở được nơi lưu file.");}});}

 @JavascriptInterface public void currentLocation(){runOnUiThread(()->requestRealLocation());}
 @JavascriptInterface public void cancelRealLocation(){runOnUiThread(()->{awaitingRealPermission=false;realLocation.cancel();});}

 @JavascriptInterface public void importExcel(){runOnUiThread(()->{try{Intent intent=new Intent(Intent.ACTION_OPEN_DOCUMENT).setType("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet").addCategory(Intent.CATEGORY_OPENABLE);startActivityForResult(intent,42);}catch(Exception e){emit("importFailed","Không mở được trình chọn file trên máy.");}});}

 @JavascriptInterface public void settings(){runOnUiThread(()->{try{startActivity(new Intent(Settings.ACTION_APPLICATION_DEVELOPMENT_SETTINGS));}catch(Exception e){emit("toast","Không mở được cài đặt. Hãy mở Tùy chọn nhà phát triển thủ công.");}});}
 @JavascriptInterface public void openLocationSettings(){runOnUiThread(()->{try{startActivity(new Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS));}catch(Exception e){emit("toast","Không mở được cài đặt Vị trí. Hãy vào Cài đặt → Vị trí thủ công.");}});}
 @JavascriptInterface public void requestIgnoreBatteryOptimization(){runOnUiThread(()->{try{PowerManager pm=(PowerManager)getSystemService(POWER_SERVICE);if(pm!=null&&pm.isIgnoringBatteryOptimizations(getPackageName())){emit("toast","Pinly đã được phép chạy nền không giới hạn pin.");return;}Intent intent=new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,Uri.parse("package:"+getPackageName()));startActivity(intent);}catch(Exception e){try{startActivity(new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS));}catch(Exception ex){emit("toast","Hãy vào Cài đặt → Ứng dụng → Pinly → Pin → chọn Không hạn chế.");}}});}
 @JavascriptInterface public void status(){
  String state;
  if(MockService.running){
   state=MockService.gpsReady?"active":"starting";
  }else{
   String saved=getSharedPreferences("session",0).getString("state","idle");
   state="error".equals(saved)?"error":"idle";
  }
  emit("session",state);
  emit("sessionDetails",MockService.details);
 }
 @JavascriptInterface public boolean copyText(String text){
  if(text==null)return false;
  try{
   ClipboardManager cm=(ClipboardManager)getSystemService(CLIPBOARD_SERVICE);
   if(cm==null)return false;
   cm.setPrimaryClip(ClipData.newPlainText("Pinly coordinates",text));
   return true;
  }catch(Exception e){return false;}
 }
 @JavascriptInterface public String readClipboard(){
  try{
   ClipboardManager cm=(ClipboardManager)getSystemService(CLIPBOARD_SERVICE);
   if(cm==null||!cm.hasPrimaryClip())return "";
   ClipData clip=cm.getPrimaryClip();
   if(clip==null||clip.getItemCount()==0)return "";
   CharSequence cs=clip.getItemAt(0).coerceToText(MainActivity.this);
   return cs==null?"":cs.toString();
  }catch(Exception e){return "";}
 }
 @JavascriptInterface public void stop(){stopService(new Intent(MainActivity.this,MockService.class));emit("session","idle");}
 @JavascriptInterface public void start(double lat,double lon,int minutes,int driftRadius){runOnUiThread(()->{
 awaitingRealPermission=false;if(realLocation.isPending()){realLocation.cancel();emit("realLocationError","Đã hủy định vị thật để bắt đầu phiên giả lập.");}

 if(!Double.isFinite(lat)||!Double.isFinite(lon)||Math.abs(lat)>90||Math.abs(lon)>180){emit("toast","Tọa độ không hợp lệ");return;}
 if(checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION)!=PackageManager.PERMISSION_GRANTED){requestPermissions(new String[]{Manifest.permission.ACCESS_FINE_LOCATION,Manifest.permission.ACCESS_COARSE_LOCATION},7);emit("toast","Cấp quyền vị trí chính xác rồi bấm bắt đầu lần nữa.");return;}
 try{AppOpsManager ops=(AppOpsManager)getSystemService(APP_OPS_SERVICE);if(ops.checkOpNoThrow(AppOpsManager.OPSTR_MOCK_LOCATION,android.os.Process.myUid(),getPackageName())!=AppOpsManager.MODE_ALLOWED)throw new SecurityException();
 Intent i=new Intent(MainActivity.this,MockService.class).putExtra("lat",lat).putExtra("lon",lon).putExtra("minutes",Math.max(0,Math.min(120,minutes))).putExtra("driftRadius",Math.max(0,Math.min(29,driftRadius)));startForegroundService(i);emit("session","starting");
 }catch(Exception e){emit("setup","Chọn Pinly làm ứng dụng vị trí mô phỏng trong Tùy chọn nhà phát triển.");}
 });}
 @JavascriptInterface public void search(String query){if(query.trim().length()<2)return;worker.execute(()->{JSONArray out=new JSONArray();try{if(!Geocoder.isPresent())throw new Exception();List<Address> found=new Geocoder(MainActivity.this,new Locale("vi")).getFromLocationName(query,6);if(found!=null)for(Address a:found){JSONObject j=new JSONObject();j.put("name",a.getAddressLine(0)==null?query:a.getAddressLine(0));j.put("lat",a.getLatitude());j.put("lon",a.getLongitude());out.put(j);}emit("results",out);}catch(Exception e){emit("searchError","Không tìm kiếm được. Kiểm tra mạng hoặc nhập tọa độ / ghim trên bản đồ.");}});}

 // Đồng bộ trạng thái địa điểm & tuyến hôm nay sang SharedPreferences cho cửa sổ nổi.
 @JavascriptInterface public void syncQuickState(String json){
  try{
   JSONObject obj=new JSONObject(json);
   SharedPreferences.Editor ed=getSharedPreferences("quick_state",0).edit();
   ed.putString("name",obj.optString("name",""))
    .putString("code",obj.optString("code",""))
    .putString("workDate",obj.optString("workDate",""))
    .putString("id",obj.optString("id",""))
    .putString("lat",String.valueOf(obj.optDouble("lat",10.7769)))
    .putString("lon",String.valueOf(obj.optDouble("lon",106.7009)))
    .putInt("minutes",obj.optInt("minutes",0))
    .putInt("driftRadius",obj.optInt("driftRadius",0));
   if(obj.has("route")){
    JSONArray route=obj.getJSONArray("route");
    ed.putString("routeJson",route.toString())
     .putInt("routeCount",route.length())
     .putInt("routeIndex",Math.max(0,obj.optInt("routeIndex",0)));
   }
   ed.apply();
  }catch(Exception ignored){}
 }

 // Mở cửa sổ nổi điều khiển nhanh trên các ứng dụng khác (xin quyền nếu chưa cấp).
 @JavascriptInterface public void openOverlayPopup(boolean collapsed){
  runOnUiThread(()->{
   if(!Settings.canDrawOverlays(MainActivity.this)){
    awaitingOverlayPermission=true;
    try{
     Intent intent=new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION,Uri.parse("package:"+getPackageName()));
     startActivity(intent);
     emit("toast","Bật công tắc 'Hiển thị trên các ứng dụng khác' cho Pinly rồi quay lại.");
    }catch(Exception e){
     awaitingOverlayPermission=false;
     emit("toast","Không mở được cài đặt cửa sổ nổi trên thiết bị này.");
    }
    return;
   }
   Intent i=new Intent(MainActivity.this,OverlayService.class).putExtra("collapsed",collapsed);
   startService(i);
   emitWindowMode();
   moveTaskToBack(true);
  });
 }

 @JavascriptInterface public void closeOverlayPopup(){
  runOnUiThread(()->{
   stopService(new Intent(MainActivity.this,OverlayService.class));
   emitWindowMode();
  });
 }

 @JavascriptInterface public void requestWindowMode(){runOnUiThread(()->emitWindowMode());}

 @JavascriptInterface public String getAppVersionInfo(){
  return appUpdater!=null?appUpdater.getCurrentVersionInfo().toString():"{}";
 }
 @JavascriptInterface public void checkAppUpdate(boolean manual){
  if(appUpdater!=null)appUpdater.checkForUpdate(manual);
 }
 @JavascriptInterface public void downloadAndInstallUpdate(String apkUrl,long expectedSize){
  if(appUpdater!=null)appUpdater.downloadAndInstall(MainActivity.this,apkUrl,expectedSize);
 }
 @JavascriptInterface public void openReleasePage(String url){
  runOnUiThread(()->{
   String target=AppUpdater.isTrustedDownloadUrl(url)?url:AppUpdater.RELEASES_PAGE_URL;
   try{startActivity(new Intent(Intent.ACTION_VIEW,Uri.parse(target)));}
   catch(Exception e){emit("toast","Không mở được trình duyệt tải bản cập nhật.");}
  });
 }

 @JavascriptInterface public void requestLocationPermission(){
  runOnUiThread(()->{
   if(checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION)==PackageManager.PERMISSION_GRANTED){
    emit("toast","Pinly đã có quyền vị trí chính xác.");
    return;
   }
   requestPermissions(new String[]{Manifest.permission.ACCESS_FINE_LOCATION,Manifest.permission.ACCESS_COARSE_LOCATION},7);
  });
 }

 // Kiểm tra nhanh sức khỏe hệ thống (quyền vị trí, vị trí mô phỏng, GPS tổng, cửa sổ nổi, tối ưu pin).
 @JavascriptInterface public String getSystemHealth(){
  JSONObject obj=new JSONObject();
  try{
   boolean fineLoc=checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION)==PackageManager.PERMISSION_GRANTED;
   boolean mockAllowed=false;
   try{
    AppOpsManager ops=(AppOpsManager)getSystemService(APP_OPS_SERVICE);
    mockAllowed=ops!=null && ops.checkOpNoThrow(AppOpsManager.OPSTR_MOCK_LOCATION,android.os.Process.myUid(),getPackageName())==AppOpsManager.MODE_ALLOWED;
   }catch(Exception ignored){}
   boolean gpsEnabled=true;
   try{
    LocationManager lm=(LocationManager)getSystemService(LOCATION_SERVICE);
    if(lm!=null && Build.VERSION.SDK_INT>=28)gpsEnabled=lm.isLocationEnabled();
   }catch(Exception ignored){}
   boolean overlayAllowed=Settings.canDrawOverlays(MainActivity.this);
   boolean batteryUnrestricted=false;
   try{
    PowerManager pm=(PowerManager)getSystemService(POWER_SERVICE);
    batteryUnrestricted=pm!=null && pm.isIgnoringBatteryOptimizations(getPackageName());
   }catch(Exception ignored){}
   obj.put("fineLocation",fineLoc)
    .put("mockLocation",mockAllowed)
    .put("gpsEnabled",gpsEnabled)
    .put("overlay",overlayAllowed)
    .put("batteryUnrestricted",batteryUnrestricted);
  }catch(Exception ignored){}
  return obj.toString();
 }

 // Tính tuyến đường bộ thực tế:
 // - mode="trip": gọi ma trận đường bộ thực tế (/table) -> giải tối ưu tuyệt đối bằng RouteOptimizer -> vẽ đường thật (/route).
 // - mode="route": giữ đúng thứ tự người dùng kéo thả -> tính đường bộ thực tế (/route).
 @JavascriptInterface public void fetchRoadRoute(String requestId,String mode,String vehicle,String coordsStr,String objective,boolean fixedStart){
  if(coordsStr==null||!coordsStr.matches("[0-9.,;\\-]+")){
   emitRoadRouteError(requestId,"Tọa độ không hợp lệ.");
   return;
  }
  final boolean isTrip="trip".equals(mode);
  final boolean isMotorbike=!"car".equals(vehicle);
  final boolean byDuration="duration".equals(objective);
  worker.execute(()->{
   String[] coordParts=coordsStr.split(";");
   if(coordParts.length<2){
    emitRoadRouteError(requestId,"Cần ít nhất 2 điểm để tính tuyến.");
    return;
   }
   String[] baseUrls=isMotorbike
    ? new String[]{"https://router.project-osrm.org","https://routing.openstreetmap.de/routed-car"}
    : new String[]{"https://routing.openstreetmap.de/routed-car","https://router.project-osrm.org"};

   if(isTrip){
    // Bước 1: Lấy ma trận khoảng cách & thời gian đường bộ thực tế giữa mọi cặp điểm.
    JSONObject table=null;
    String activeBase=null;
    for(String base:baseUrls){
     try{
      String tableUrl=base+"/table/v1/driving/"+coordsStr+"?annotations=distance,duration";
      JSONObject root=new JSONObject(httpGetString(tableUrl));
      if("Ok".equals(root.optString("code"))&&root.optJSONArray("distances")!=null){
       table=root;
       activeBase=base;
       break;
      }
     }catch(Exception ignored){}
    }
    if(table==null){
     emitRoadRouteError(requestId,"Không kết nối được máy chủ bản đồ đường bộ.");
     return;
    }

    try{
     JSONArray distArr=table.getJSONArray("distances");
     JSONArray durArr=table.optJSONArray("durations");
     int n=distArr.length();
     double[][] distMat=new double[n][n];
     double[][] durMat=new double[n][n];
     double[][] costMat=new double[n][n];
     for(int i=0;i<n;i++){
      JSONArray dRow=distArr.getJSONArray(i);
      JSONArray tRow=durArr!=null?durArr.getJSONArray(i):null;
      for(int j=0;j<n;j++){
       double d=dRow.isNull(j)?1e9:dRow.optDouble(j,1e9);
       double t=(tRow==null||tRow.isNull(j))?(d/8.0):tRow.optDouble(j,d/8.0);
       distMat[i][j]=d;
       durMat[i][j]=t;
       // Xây ma trận mục tiêu: Ngắn nhất dùng 100% thuần quãng đường (m); Nhanh nhất dùng thuần thời gian (s).
       costMat[i][j]=byDuration?t:d;
      }
     }

     // Quãng đường theo thứ tự gốc trước khi tối ưu để tính mức tiết kiệm thực tế.
     double originalDistance=0.0;
     for(int i=0;i<n-1;i++) originalDistance+=distMat[i][i+1];

     // Bước 2: Giải tối ưu lộ trình mở có hướng (Held-Karp chính xác 100% nếu <= 15 điểm, ILS+3-Opt+Or-Opt nếu > 15).
     int[] bestOrder=RouteOptimizer.solve(costMat,fixedStart);

     // Bước 3: Gọi /route theo đúng thứ tự tối ưu để lấy hình học đường phố bám sát thực tế.
     StringBuilder orderedCoords=new StringBuilder();
     for(int i=0;i<bestOrder.length;i++){
      if(i>0)orderedCoords.append(';');
      orderedCoords.append(coordParts[bestOrder[i]]);
     }
     String routePath="/route/v1/driving/"+orderedCoords+"?geometries=geojson&overview=full&steps=false";
     JSONObject parsed=null;
     String[] routeTry=new String[]{activeBase+routePath, baseUrls[0]+routePath, baseUrls[1]+routePath};
     for(String endpoint:routeTry){
      try{
       parsed=parseOsrmResponse(httpGetString(endpoint),requestId,false,isMotorbike);
       if(parsed!=null)break;
      }catch(Exception ignored){}
     }
     if(parsed==null){
      // Dự phòng vẫn trả về thứ tự tối ưu + khoảng cách từng chặng từ ma trận nếu /route lỗi tạm thời.
      parsed=buildMatrixOnlyResult(requestId,bestOrder,distMat,durMat,isMotorbike);
     }
     JSONArray orderJson=new JSONArray();
     for(int idx:bestOrder)orderJson.put(idx);
     parsed.put("order",orderJson);
     parsed.put("originalDistance",Math.round(originalDistance));
     parsed.put("exactOptimal",n<=15);
     parsed.put("objective",byDuration?"duration":"distance");
     emit("roadRouteResult",parsed.toString());
     return;
    }catch(Exception e){
     emitRoadRouteError(requestId,"Lỗi xử lý ma trận tuyến đường bộ.");
     return;
    }
   }

   // Chế độ "route": giữ nguyên thứ tự người dùng tự kéo thả và tính đường bộ thực tế.
   String query="?geometries=geojson&overview=full&steps=false";
   String path="/route/v1/driving/"+coordsStr+query;
   for(String base:baseUrls){
    try{
     JSONObject parsed=parseOsrmResponse(httpGetString(base+path),requestId,false,isMotorbike);
     if(parsed!=null){
      parsed.put("objective",byDuration?"duration":"distance");
      emit("roadRouteResult",parsed.toString());
      return;
     }
    }catch(Exception ignored){}
   }
   emitRoadRouteError(requestId,"Không kết nối được máy chủ bản đồ đường bộ.");
  });
 }
 }

 private JSONObject buildMatrixOnlyResult(String requestId,int[] order,double[][] distMat,double[][] durMat,boolean isMotorbike) throws Exception {
  double speedFactor=isMotorbike?0.85:1.15;
  double totalDist=0, totalDur=0;
  JSONArray legDist=new JSONArray(), legDur=new JSONArray();
  for(int i=0;i<order.length-1;i++){
   double d=distMat[order[i]][order[i+1]];
   double t=durMat[order[i]][order[i+1]]*speedFactor;
   totalDist+=d; totalDur+=t;
   legDist.put(Math.round(d)); legDur.put(Math.round(t));
  }
  return new JSONObject()
   .put("requestId",requestId).put("ok",true).put("realRoad",true)
   .put("vehicle",isMotorbike?"motorbike":"car")
   .put("totalDistance",Math.round(totalDist)).put("totalDuration",Math.round(totalDur))
   .put("legDistances",legDist).put("legDurations",legDur)
   .put("geometry",new JSONArray());
 }

 private void emitRoadRouteError(String requestId,String message){
  try{
   JSONObject err=new JSONObject().put("requestId",requestId).put("ok",false).put("error",message);
   emit("roadRouteResult",err.toString());
  }catch(Exception ignored){}
 }

 private String httpGetString(String urlStr) throws IOException {
  HttpURLConnection conn=(HttpURLConnection)new URL(urlStr).openConnection();
  conn.setRequestMethod("GET");
  conn.setConnectTimeout(10000);
  conn.setReadTimeout(12000);
  conn.setRequestProperty("User-Agent","Pinly/1.5");
  try{
   if(conn.getResponseCode()!=200)throw new IOException("HTTP "+conn.getResponseCode());
   try(BufferedReader reader=new BufferedReader(new InputStreamReader(conn.getInputStream(),StandardCharsets.UTF_8))){
    StringBuilder sb=new StringBuilder();
    String line;
    while((line=reader.readLine())!=null)sb.append(line);
    return sb.toString();
   }
  }finally{conn.disconnect();}
 }

 private JSONObject parseOsrmResponse(String body,String requestId,boolean isTrip,boolean isMotorbike) throws Exception {
  JSONObject root=new JSONObject(body);
  if(!"Ok".equals(root.optString("code")))return null;
  JSONArray listArr=root.optJSONArray(isTrip?"trips":"routes");
  if(listArr==null||listArr.length()==0)return null;
  JSONObject main=listArr.getJSONObject(0);
  JSONArray legs=main.optJSONArray("legs");
  JSONArray legDistances=new JSONArray();
  JSONArray legDurations=new JSONArray();
  double totalDistance=main.optDouble("distance",0);
  double rawDuration=main.optDouble("duration",0);
  // Ước lượng thời gian di chuyển sát thực tế đường phố Việt Nam theo phương tiện.
  double speedFactor=isMotorbike?0.85:1.15;
  if(legs!=null){
   for(int i=0;i<legs.length();i++){
    JSONObject leg=legs.getJSONObject(i);
    double d=leg.optDouble("distance",0);
    double t=leg.optDouble("duration",0)*speedFactor;
    legDistances.put(Math.round(d));
    legDurations.put(Math.round(t));
   }
  }
  JSONArray order=new JSONArray();
  if(isTrip){
   JSONArray waypoints=root.optJSONArray("waypoints");
   if(waypoints!=null){
    int[] orderedInputIdx=new int[waypoints.length()];
    Arrays.fill(orderedInputIdx,-1);
    for(int inputIdx=0;inputIdx<waypoints.length();inputIdx++){
     int wpPos=waypoints.getJSONObject(inputIdx).optInt("waypoint_index",inputIdx);
     if(wpPos>=0&&wpPos<orderedInputIdx.length)orderedInputIdx[wpPos]=inputIdx;
    }
    for(int idx:orderedInputIdx)if(idx>=0)order.put(idx);
   }
  }
  // Rút gọn nhẹ hình học nếu quá nhiều điểm (giữ tối đa ~600 đỉnh để vẽ mượt trên mọi máy).
  JSONArray geometryOut=new JSONArray();
  JSONObject geom=main.optJSONObject("geometry");
  if(geom!=null){
   JSONArray coords=geom.optJSONArray("coordinates");
   if(coords!=null){
    int len=coords.length();
    int step=len>600?Math.max(1,len/600):1;
    for(int i=0;i<len;i+=step){
     JSONArray pt=coords.getJSONArray(i);
     geometryOut.put(new JSONArray().put(pt.getDouble(1)).put(pt.getDouble(0)));
    }
    if(len>1&&(len-1)%step!=0){
     JSONArray last=coords.getJSONArray(len-1);
     geometryOut.put(new JSONArray().put(last.getDouble(1)).put(last.getDouble(0)));
    }
   }
  }
  return new JSONObject()
   .put("requestId",requestId)
   .put("ok",true)
   .put("realRoad",true)
   .put("vehicle",isMotorbike?"motorbike":"car")
   .put("totalDistance",Math.round(totalDistance))
   .put("totalDuration",Math.round(rawDuration*speedFactor))
   .put("legDistances",legDistances)
   .put("legDurations",legDurations)
   .put("order",order)
   .put("geometry",geometryOut);
 }
 @Override protected void onDestroy(){super.onDestroy();awaitingRealPermission=false;if(realLocation!=null)realLocation.cancel();if(appUpdater!=null)appUpdater.shutdown();worker.shutdownNow();importWorker.shutdownNow();web.removeJavascriptInterface("Android");web.destroy();}
}
