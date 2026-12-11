// Requires Pinly open in an emulator; forward WebView DevTools to localhost:9222.
// Fixture data is restored in finally; run on a dedicated test emulator.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
const pages = await (await fetch('http://localhost:9222/json')).json();
const page = pages.find(p => p.url.includes('appassets.androidplatform.net'));
assert.ok(page, 'Open Pinly before running this test');
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise(resolve => ws.addEventListener('open', resolve, { once: true }));
let id = 0; const pending = new Map();
ws.addEventListener('message', e => { const message = JSON.parse(e.data); if (message.id) { pending.get(message.id)?.(message); pending.delete(message.id); } });
async function evaluate(expression) {
  const key = ++id, response = new Promise(resolve => pending.set(key, resolve));
  ws.send(JSON.stringify({ id: key, method: 'Runtime.evaluate', params: { expression, returnByValue: true, awaitPromise: true } }));
  const message = await response;
  if (message.error || message.result.exceptionDetails) throw new Error(JSON.stringify(message));
  return message.result.result.value;
}
let backup;
try {
  for (let i = 0; i < 50; i++) { if (await evaluate("typeof libraryStates !== 'undefined'")) break; await new Promise(r => setTimeout(r, 100)); }
  backup = await evaluate("JSON.stringify({saved:localStorage.getItem('saved'),history:localStorage.getItem('history'),prefs:localStorage.getItem('libraryPrefs'),point:localStorage.getItem('point')})");
  await evaluate(`$('dialog').close();localStorage.saved=JSON.stringify(Array.from({length:105},(_,i)=>({name:i%2?'Đà Nẵng '+i:'Hà Nội '+i,lat:10+i/10000,lon:106+i/10000})));localStorage.history=localStorage.saved;tab('saved')`);
  assert.equal(await evaluate("document.querySelectorAll('.place-card').length"), 20);
  await evaluate("$('libraryPager').lastElementChild.click()");
  assert.equal(await evaluate('libraryStates.saved.page'), 6);
  assert.equal(await evaluate("document.querySelectorAll('.place-card').length"), 5);
  // Search the actual input with Vietnamese normalization and a debounce.
  await evaluate("$('libraryQuery').value='ha noi 104';$('libraryQuery').dispatchEvent(new Event('input'))");
  await new Promise(r => setTimeout(r, 250));
  assert.equal(await evaluate('libraryStates.saved.page'), 1);
  assert.equal(await evaluate("document.querySelectorAll('.place-card').length"), 1);
  assert.equal(await evaluate("document.querySelector('.place-details strong').textContent"), 'Hà Nội 104');
  await evaluate("document.querySelector('.place-open').click()");
  assert.equal(await evaluate('point.name'), 'Hà Nội 104');
  await evaluate("tab('saved');document.querySelector('.place-remove').click()");
  assert.equal(await evaluate("list('saved').length"), 105); // Confirmation has not been accepted.
  await evaluate("$('confirmPlaceDelete').click()");
  assert.equal(await evaluate("list('saved').some(p=>p.name==='Hà Nội 104')"), false);
  assert.equal(await evaluate("document.querySelectorAll('.place-card').length"), 0);
  await evaluate("$('libraryUndo').querySelector('button').click()");
  assert.equal(await evaluate("list('saved').length"), 105);
  assert.equal(await evaluate("document.querySelector('.place-details strong').textContent"), 'Hà Nội 104');
  await evaluate("tab('history');$('libraryQuery').value='da nang';$('libraryQuery').dispatchEvent(new Event('input'))");
  await new Promise(r => setTimeout(r, 250));
  assert.match(await evaluate("$('libraryCount').textContent"), /52/);
  await evaluate("$('librarySort').value='nameDesc';$('librarySort').dispatchEvent(new Event('change'));$('librarySize').value='10';$('librarySize').dispatchEvent(new Event('change'))");
  assert.equal(await evaluate("document.querySelectorAll('.place-card').length"), 10);
  assert.equal(await evaluate("document.querySelector('.place-details strong').textContent"), 'Đà Nẵng 103');
  await evaluate("$('libraryPager').lastElementChild.click();tab('saved');tab('history')");
  assert.equal(await evaluate("$('libraryQuery').value"), 'da nang');
  assert.equal(await evaluate('libraryStates.history.page'), 6);
  assert.equal(await evaluate("document.querySelectorAll('.place-card').length"), 2);
  // Removing the only entry on the final page must clamp to the previous page.
  await evaluate("localStorage.saved=JSON.stringify(list('saved').slice(0,21));libraryStates.saved.query='';libraryStates.saved.size=20;libraryStates.saved.page=2;tab('saved');document.querySelector('.place-remove').click();$('confirmPlaceDelete').click()");
  assert.equal(await evaluate('libraryStates.saved.page'), 1);
  assert.equal(await evaluate("document.querySelectorAll('.place-card').length"), 20);
  // Empty results, clearing, and invalid direct page jumps.
  await evaluate("libraryStates.saved.query='khong-co-ket-qua';renderLibrary()");
  assert.equal(await evaluate("document.querySelectorAll('.place-card').length"), 0);
  await evaluate("$('libraryEmptyAction').click()");
  assert.equal(await evaluate("document.querySelectorAll('.place-card').length"), 20);
  // Coordinate search, escaped names, and storage growth beyond the former cap.
  await evaluate("record('saved',{name:'<img src=x onerror=alert(1)>',lat:21.12345,lon:105.54321});libraryStates.saved.query='21.12345';renderLibrary()");
  assert.equal(await evaluate("document.querySelector('.place-details strong').textContent"), '<img src=x onerror=alert(1)>');
  assert.equal(await evaluate("$('libraryItems').querySelectorAll('img').length"), 0);
  await evaluate("localStorage.saved=JSON.stringify(Array.from({length:10000},(_,i)=>({name:'Địa điểm '+i,lat:i/10000,lon:100+i/10000})));libraryStates.saved.query='';libraryStates.saved.page=1;libraryStates.saved.sort='name';tab('saved')");
  const metrics = await evaluate(`JSON.stringify((()=>{const start=performance.now();for(let i=0;i<20;i++){libraryStates.saved.page=i+1;renderLibrary()}return {elapsedMs:Math.round(performance.now()-start),mounted:document.querySelectorAll('.place-card').length,total:list('saved').length}})())`);
  assert.equal(JSON.parse(metrics).mounted, 20);
  assert.equal(JSON.parse(metrics).total, 10000);
  await evaluate("record('saved',{name:'Mục mới',lat:80,lon:120})");
  assert.equal(await evaluate("list('saved').length"), 10001);
  await evaluate("localStorage.history=JSON.stringify(list('saved').slice(0,1000));record('history',{name:'Mới nhất',lat:81,lon:121})");
  assert.equal(await evaluate("list('history').length"), 1000);
  assert.equal(await evaluate("list('history')[0].name"), 'Mới nhất');
  await evaluate("libraryStates.saved.query='';libraryStates.saved.size=20;tab('saved');$('libraryPage').value='9999';$('libraryPage').dispatchEvent(new Event('change'))");
  assert.equal(await evaluate("$('libraryPage').value"), '20');
  // A quota failure must preserve every existing favorite and leave save retryable.
  const quota = await evaluate(`JSON.stringify((()=>{const raw=localStorage.saved,original=Storage.prototype.setItem;Storage.prototype.setItem=()=>{throw new DOMException('Full','QuotaExceededError')};try{return {ok:record('saved',{name:'Cannot save',lat:89,lon:179}),preserved:localStorage.saved===raw}}finally{Storage.prototype.setItem=original}})())`);
  assert.deepEqual(JSON.parse(quota), {ok:false,preserved:true});
  if (process.env.SCREENSHOT === '1') {
    await evaluate("localStorage.saved=JSON.stringify(Array.from({length:105},(_,i)=>({name:['Hà Nội · Hồ Hoàn Kiếm','Đà Nẵng · Biển Mỹ Khê','TP. Hồ Chí Minh · Phố đi bộ','Đà Lạt · Hồ Xuân Hương','Huế · Cầu Trường Tiền'][i%5]+' '+(i+1),lat:10+i/100,lon:106+i/100})));libraryStates.saved.query='';libraryStates.saved.page=1;libraryStates.saved.sort='recent';libraryUndo=null;tab('saved');$('toast').style.display='none'");
    await new Promise(r=>setTimeout(r,300));
    const adb=process.env.ADB || `${process.env.HOME}/Library/Android/sdk/platform-tools/adb`;
    execFileSync(adb,['shell','screencap','-p','/sdcard/pinly-library.png']);
    execFileSync(adb,['pull','/sdcard/pinly-library.png','docs/library-preview.png']);
  }
  console.log('PASS: 105-item pagination, accent-insensitive search, coordinates, correct filtered selection/deletion, confirmation, undo, page clamping, independent tabs, sorting, page sizes, escaped names, 10,001 favorites, 1,000-item history.');
  console.log('10,000 records / 20 page renders:', metrics);
} finally {
  if (backup) await evaluate(`(()=>{const b=${backup};for(const [key,value] of Object.entries({saved:b.saved,history:b.history,libraryPrefs:b.prefs,point:b.point})){if(value===null)localStorage.removeItem(key);else localStorage.setItem(key,value)}libraryUndo=null;for(const s of Object.values(libraryStates)){s.query='';s.page=1;s.size=20;s.sort='recent'}tab('map');if(b.point){const p=JSON.parse(b.point);pick(p.lat,p.lon,p.name)}})()`);
  ws.close();
}
