// Dedicated-emulator integration test: opens Android's file picker and exercises mock GPS.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
const adb=process.env.ADB || `${process.env.HOME}/Library/Android/sdk/platform-tools/adb`;
const shell=(...args)=>execFileSync(adb,['shell',...args],{encoding:'utf8'});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const pages=await(await fetch('http://localhost:9222/json')).json();
const ws=new WebSocket(pages.find(p=>p.url.includes('appassets.androidplatform.net')).webSocketDebuggerUrl);
await new Promise(r=>ws.addEventListener('open',r,{once:true}));let id=0;const pending=new Map();
ws.addEventListener('message',e=>{const m=JSON.parse(e.data);if(m.id){pending.get(m.id)?.(m);pending.delete(m.id)}});
async function evaluate(expression){const n=++id,p=new Promise(r=>pending.set(n,r));ws.send(JSON.stringify({id:n,method:'Runtime.evaluate',params:{expression,returnByValue:true}}));const m=await p;if(m.error||m.result.exceptionDetails)throw Error(JSON.stringify(m));return m.result.result.value;}
function nodes(){shell('uiautomator','dump','/sdcard/pinly-window.xml');const xml=shell('cat','/sdcard/pinly-window.xml');return [...xml.matchAll(/<node\s+([^>]+)>?/g)].map(m=>Object.fromEntries([...m[1].matchAll(/([\w-]+)="([^"]*)"/g)].map(a=>[a[1],a[2]])));}
function tap(node){assert.ok(node,'Missing file-picker control');const coords=node.bounds.match(/\d+/g).map(Number);shell('input','tap',String(Math.round((coords[0]+coords[2])/2)),String(Math.round((coords[1]+coords[3])/2)));}
let backup;
try{
 for(let i=0;i<50;i++){if(await evaluate("typeof restoreDrift==='function' && typeof pick==='function'"))break;await sleep(100)}
 backup=await evaluate("JSON.stringify({saved:localStorage.getItem('saved'),history:localStorage.getItem('history'),driftEnabled:localStorage.getItem('driftEnabled'),driftRadius:localStorage.getItem('driftRadius'),point:localStorage.getItem('point')})");
 await evaluate("Android.stop();$('dialog').close();localStorage.saved='[]';tab('saved');beginImport()");await sleep(1000);
 let visible=nodes(), file=visible.find(n=>n.text==='Pinly-dia-diem-mau.xlsx');
 if(!file){
  tap(visible.find(n=>/Show roots|navigation drawer|Hiển thị gốc/i.test(n['content-desc']||'')));await sleep(300);
  visible=nodes();tap(visible.find(n=>/^(Downloads|Tải xuống)$/.test(n.text||'')));await sleep(350);
  visible=nodes();file=visible.find(n=>n.text==='Pinly-dia-diem-mau.xlsx');
 }
 tap(file);
 for(let i=0;i<100;i++){if(await evaluate("importDraft!==null && !!$('confirmImport')"))break;await sleep(100)}
 assert.equal(await evaluate('importDraft.rows.length'),4);
 assert.equal(await evaluate('importSelection().places.length'),3);
 assert.equal(await evaluate("list('saved').length"),0);
 if(process.env.SCREENSHOT==='1') {shell('screencap','-p','/sdcard/import-preview.png');execFileSync(adb,['pull','/sdcard/import-preview.png','docs/import-preview.png']);}
 await evaluate('confirmImport()');
 assert.equal(await evaluate("list('saved').length"),3);
 assert.equal(await evaluate("list('saved')[0].lon"),105.8522);
 // Reordered headers, duplicate rows, decimal comma, bounds and blank coordinates.
 const payload={sheet:'Test',rows:[['Y','Tên','X'],['21,0287','Trùng',105.8522],['16,1','Mới','108,2'],['16,1','Trùng file','108,2'],['91','Sai',108],['','Trống',108]],rowNumbers:[1,2,3,4,5,6],formulas:0};
 await evaluate(`importLoaded(${JSON.stringify(JSON.stringify(payload))})`);
 assert.deepEqual(JSON.parse(await evaluate('JSON.stringify({valid:importSelection().places.length,duplicates:importSelection().duplicates,invalid:importSelection().invalid})')),{valid:1,duplicates:2,invalid:[5,6]});
 await evaluate("$('importY').value='2';refreshImport()");assert.equal(await evaluate("$('confirmImport').disabled"),true);
 await evaluate("$('importY').value='0';refreshImport();confirmImport()");assert.equal(await evaluate("list('saved').length"),4);
 // The optional header toggle must preserve a headerless first data row.
 await evaluate(`importLoaded(${JSON.stringify(JSON.stringify({sheet:'No header',rows:[['Nơi A',107,17],['Nơi B',108,18]],rowNumbers:[1,2],formulas:0}))});$('importHeader').checked=false;refreshImport()`);
 assert.equal(await evaluate('importSelection().places.length'),2);
 await evaluate("$('dialog').close();tab('map');pick(10.7769,106.7009,'Điểm gốc thử nghiệm');$('driftEnabled').checked=true;$('driftRadius').value='29';saveDrift()");
 for(const permission of ['ACCESS_FINE_LOCATION','ACCESS_COARSE_LOCATION','POST_NOTIFICATIONS'])shell('pm','grant','vn.pinly','android.permission.'+permission);
 shell('appops','set','vn.pinly','android:mock_location','allow');await evaluate('toggle()');
 await sleep(2000);assert.equal(await evaluate('active'),true);assert.equal(await evaluate("$('driftEnabled').disabled"),true);
 const points=[];
 for(let i=0;i<7;i++){await sleep(1100);points.push(JSON.parse(await evaluate('JSON.stringify(driftDot.getLatLng())')));}
 const distance=p=>{const a=10.7769*Math.PI/180,b=p.lat*Math.PI/180,dLat=b-a,dLon=(p.lng-106.7009)*Math.PI/180;return 6371008.8*2*Math.asin(Math.sqrt(Math.sin(dLat/2)**2+Math.cos(a)*Math.cos(b)*Math.sin(dLon/2)**2))};
 assert.ok(points.every(p=>distance(p)<29));assert.equal(new Set(points.map(p=>p.lat+','+p.lng)).size,1);
 // Selecting another map point cannot move the running session's fixed center.
 await evaluate("pick(21.0287,105.8522,'Điểm cho phiên sau')");await sleep(1500);
 assert.equal(await evaluate('driftArea.getLatLng().lat'),10.7769);
 shell('input','keyevent','KEYCODE_HOME');await sleep(1600);shell('am','start','-n','vn.pinly/.MainActivity');
 assert.equal(await evaluate('active'),true);
 if(process.env.SCREENSHOT==='1'){await evaluate("pick(10.7769,106.7009,'Điểm gốc thử nghiệm');$('driftEnabled').scrollIntoView({block:'center'})");await sleep(1800);shell('screencap','-p','/sdcard/drift-preview.png');execFileSync(adb,['pull','/sdcard/drift-preview.png','docs/drift-preview.png']);}
 await evaluate('Android.stop()');await sleep(1800);assert.equal(await evaluate('active'),false);assert.equal(await evaluate('driftDot===null&&driftArea===null'),true);
 // Disabled mode must keep the selected coordinate exact.
 await evaluate("$('driftEnabled').checked=false;saveDrift();pick(10.7769,106.7009,'Cố định');toggle()");await sleep(1800);
 const dump=shell('dumpsys','location');assert.match(dump,/10\.7769/);assert.equal(await evaluate('driftDot===null'),true);
 console.log(JSON.stringify({result:'PASS',xlsxSystemPicker:true,previewAndConfirm:true,reorderedColumns:true,duplicatesAndInvalidRows:true,headerless:true,driftSamples:points.length,maxObservedMeters:Math.max(...points.map(distance)).toFixed(2),fixedCenterWhileSelecting:true,backgroundSession:true,stop:true,disabledMode:true}));
}finally{
 await evaluate('Android.stop()');await sleep(1200);
 if(backup)await evaluate(`(()=>{const b=${backup};for(const [key,value] of Object.entries(b)){if(value===null)localStorage.removeItem(key);else localStorage.setItem(key,value)}importDraft=null;importBusy=false;$('dialog').close();restoreDrift();tab('map');if(b.point){const p=JSON.parse(b.point);pick(p.lat,p.lon,p.name)}})()`);
 ws.close();
}
