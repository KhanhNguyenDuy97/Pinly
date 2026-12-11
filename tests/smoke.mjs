// Run with a booted emulator and Pinly open. Forward its WebView DevTools to port 9222 first.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
const adb=process.env.ADB || `${process.env.HOME}/Library/Android/sdk/platform-tools/adb`;
const pages=await(await fetch('http://localhost:9222/json')).json();
const ws=new WebSocket(pages[0].webSocketDebuggerUrl);await new Promise(r=>ws.addEventListener('open',r,{once:true}));let id=0;const pending=new Map();ws.addEventListener('message',e=>{const m=JSON.parse(e.data);if(m.id){pending.get(m.id)?.(m);pending.delete(m.id)}});
async function evaluate(expression){const n=++id;const p=new Promise(r=>pending.set(n,r));ws.send(JSON.stringify({id:n,method:'Runtime.evaluate',params:{expression,returnByValue:true,awaitPromise:true}}));const v=await p;if(v.error)throw Error(JSON.stringify(v.error));if(v.result.exceptionDetails)throw Error(JSON.stringify(v.result.exceptionDetails));return v.result.result.value;}
try{
 for(let attempt=0;attempt<30;attempt++){if(await evaluate("typeof pick==='function'"))break;await new Promise(r=>setTimeout(r,200))}
 assert.equal(await evaluate('typeof Android.start'),'function');
 await evaluate("$('dialog').close();manual();$('lat').value='91';applyCoords()");assert.equal(await evaluate("$('dialog').open"),true);
 await evaluate("$('lat').value='21.0285';$('lon').value='105.8542';applyCoords()");assert.equal(await evaluate('point.lat'),21.0285);
 await evaluate("save();$('saveName').value='Hà Nội test';confirmSave();tab('saved')");assert.equal(await evaluate("list('saved')[0].name"),'Hà Nội test');assert.equal(await evaluate("$('savedView').textContent.includes('Hà Nội test')"),true);
 await evaluate("openPlace('saved',0);map.fire('click',{latlng:L.latLng(10.7769,106.7009)});void 0");assert.equal(await evaluate('point.lon'),106.7009);
 execFileSync(adb,['shell','pm','grant','vn.pinly','android.permission.ACCESS_FINE_LOCATION']);execFileSync(adb,['shell','pm','grant','vn.pinly','android.permission.ACCESS_COARSE_LOCATION']);execFileSync(adb,['shell','pm','grant','vn.pinly','android.permission.POST_NOTIFICATIONS']);execFileSync(adb,['shell','appops','set','vn.pinly','android:mock_location','allow']);
 await evaluate('toggle()');await new Promise(r=>setTimeout(r,2500));assert.equal(await evaluate('active'),true);
 let dump=execFileSync(adb,['shell','dumpsys','location'],{encoding:'utf8'});assert.match(dump,/10\.7769/);assert.match(dump,/mock/);
 execFileSync(adb,['shell','input','keyevent','KEYCODE_HOME']);await new Promise(r=>setTimeout(r,1500));dump=execFileSync(adb,['shell','dumpsys','location'],{encoding:'utf8'});assert.match(dump,/10\.7769/);execFileSync(adb,['shell','am','start','-n','vn.pinly/.MainActivity']);
 await evaluate('Android.stop()');await new Promise(r=>setTimeout(r,1800));assert.equal(await evaluate('active'),false);assert.equal(await evaluate("list('history').length>0"),true);
 console.log('PASS: coordinate validation, map pin, favorites, history, mock GPS, background session, stop.');
 await evaluate('retryTiles()');await new Promise(r=>setTimeout(r,2500));const loaded=await evaluate("document.querySelectorAll('.leaflet-tile-loaded').length");assert.ok(loaded>0,'Map tiles must render with a working internet connection');console.log('Map tiles loaded:',loaded);
 await evaluate("localStorage.saved='[]';localStorage.history='[]';pick(10.7769,106.7009,'Trung tâm TP. Hồ Chí Minh');tab('map');$('query').value='Hà Nội';search()");
 await new Promise(r=>setTimeout(r,5000));console.log('Search:',await evaluate("JSON.stringify({results:found.length,pending,dialog:$('dialog').textContent,notice:$('toast').textContent})"));
 await evaluate("$('dialog').close();$('query').value='';window.scrollTo(0,0)");
}finally{ws.close()}
