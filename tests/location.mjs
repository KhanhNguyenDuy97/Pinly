// Dedicated-emulator test. Injects emulator GPS, grants permissions and restores app data.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
const adb=process.env.ADB||`${process.env.HOME}/Library/Android/sdk/platform-tools/adb`;
const shell=(...args)=>execFileSync(adb,['shell',...args],{encoding:'utf8'});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const pages=await(await fetch('http://localhost:9222/json')).json();
const ws=new WebSocket(pages.find(p=>p.url.includes('appassets.androidplatform.net')).webSocketDebuggerUrl);
await new Promise(r=>ws.addEventListener('open',r,{once:true}));
let id=0;const pending=new Map();
ws.addEventListener('message',e=>{const m=JSON.parse(e.data);if(m.id){pending.get(m.id)?.(m);pending.delete(m.id)}});
async function evaluate(expression){const n=++id,p=new Promise(r=>pending.set(n,r));ws.send(JSON.stringify({id:n,method:'Runtime.evaluate',params:{expression,returnByValue:true}}));const m=await p;if(m.error||m.result.exceptionDetails)throw Error(JSON.stringify(m));return m.result.result.value;}
let backup, locationEnabled;
try {
 for(let i=0;i<50;i++){if(await evaluate("typeof locateReal==='function' && typeof pick==='function'"))break;await sleep(100)}
 backup=await evaluate("JSON.stringify({point:localStorage.getItem('point'),history:localStorage.getItem('history'),driftEnabled:localStorage.getItem('driftEnabled'),driftRadius:localStorage.getItem('driftRadius')})");
 locationEnabled=shell('cmd','location','is-location-enabled').trim();
 shell('cmd','location','set-location-enabled','true');
 for(const permission of ['ACCESS_FINE_LOCATION','ACCESS_COARSE_LOCATION','POST_NOTIFICATIONS'])shell('pm','grant','vn.pinly','android.permission.'+permission);
 shell('appops','set','vn.pinly','android:mock_location','allow');
 await evaluate("$('dialog').close();Android.stop();tab('map')");await sleep(1200);
 await evaluate("pick(21.0287,105.8522,'Điểm khác');locateReal()");
 for(let i=0;i<30;i++) {
  execFileSync(adb,['emu','geo','fix','106.701','10.777']);await sleep(400);
  if(!await evaluate('realLocating'))break;
 }
 assert.equal(await evaluate('realLocating'),false);
 assert.equal(await evaluate('point.name'),'Vị trí thật của bạn');
 assert.ok(Math.abs(await evaluate('point.lat')-10.777)<.00001);
 assert.ok(Math.abs(await evaluate('point.lon')-106.701)<.00001);
 assert.match(await evaluate("$('realLocationStatus').textContent"),/Độ chính xác/);
 assert.equal(await evaluate('active'),false);
 // Cancellation prevents a later hardware update from moving the map.
 await evaluate('locateReal();locateReal()');
 execFileSync(adb,['emu','geo','fix','108.2','16.1']);await sleep(1000);
 assert.ok(Math.abs(await evaluate('point.lat')-10.777)<.00001);
 shell('cmd','location','set-location-enabled','false');
 await evaluate('locateReal()');for(let i=0;i<30&&await evaluate('realLocating');i++)await sleep(100);
 assert.equal(await evaluate('realLocating'),false);
 assert.match(await evaluate("$('realLocationStatus').textContent"),/bật/i);
 shell('cmd','location','set-location-enabled','true');
 await evaluate("pick(10.7769,106.7009,'Tâm random 30 giây');$('driftEnabled').checked=true;$('driftRadius').value='29';saveDrift();toggle()");
 const start=Date.now();await sleep(2000);
 assert.equal(await evaluate('active'),true);
 assert.equal(await evaluate("$('realLocation').disabled"),true);
 await evaluate('Android.currentLocation()');await sleep(200);
 assert.equal(await evaluate('point.name'),'Tâm random 30 giây');
 assert.match(await evaluate("$('realLocationStatus').textContent"),/dừng/i);
 const first=JSON.parse(await evaluate('JSON.stringify(driftDot.getLatLng())'));
 await sleep(6000);
 assert.deepEqual(JSON.parse(await evaluate('JSON.stringify(driftDot.getLatLng())')),first);
 // Selecting another point only prepares the next session, never changes this center.
 await evaluate("pick(21.0287,105.8522,'Điểm cho lần sau')");
 assert.equal(await evaluate('driftArea.getLatLng().lat'),10.7769);
 shell('input','keyevent','KEYCODE_HOME');await sleep(1200);shell('am','start','-n','vn.pinly/.MainActivity');
 await sleep(Math.max(0,start+36000-Date.now()));
 const second=JSON.parse(await evaluate('JSON.stringify(driftDot.getLatLng())'));
 assert.notDeepEqual(second,first);
 const distance=p=>{const a=10.7769*Math.PI/180,b=p.lat*Math.PI/180,dLat=b-a,dLon=(p.lng-106.7009)*Math.PI/180;return 6371008.8*2*Math.asin(Math.sqrt(Math.sin(dLat/2)**2+Math.cos(a)*Math.cos(b)*Math.sin(dLon/2)**2))};
 assert.ok(distance(first)<29&&distance(second)<29);
 assert.equal(await evaluate('active'),true);
 await evaluate('Android.stop()');await sleep(1400);
 assert.equal(await evaluate("$('realLocation').disabled"),false);
 await evaluate('locateReal()');
 for(let i=0;i<30;i++){execFileSync(adb,['emu','geo','fix','106.701','10.777']);await sleep(400);if(!await evaluate('realLocating'))break;}
 assert.equal(await evaluate('point.name'),'Vị trí thật của bạn');
 assert.ok(Math.abs(await evaluate('point.lat')-10.777)<.00001);
 console.log(JSON.stringify({result:'PASS',freshEmulatorGps:true,cancel:true,gpsDisabledError:true,blockedDuringMock:true,heldPositionBefore30s:true,changedAfter30s:true,within29m:true,fixedCenter:true,background:true,realLocationAfterStopping:true}));
} finally {
 await evaluate('Android.cancelRealLocation();Android.stop()');await sleep(1200);
 if(backup)await evaluate(`(()=>{const b=${backup};for(const [key,value] of Object.entries(b)){if(value===null)localStorage.removeItem(key);else localStorage.setItem(key,value)}finishRealLocation();$('realLocationStatus').textContent='';restoreDrift();tab('map');if(b.point){const p=JSON.parse(b.point);pick(p.lat,p.lon,p.name)}})()`);
 if(locationEnabled==='false'||locationEnabled==='true')shell('cmd','location','set-location-enabled',locationEnabled);
 ws.close();
}
