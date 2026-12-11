// Emulator integration check. Never prints the API key or request URLs.
import assert from 'node:assert/strict';
const pages = await (await fetch('http://localhost:9222/json')).json();
const page = pages.find(p=>p.url.includes('appassets.androidplatform.net'));
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise(r=>ws.addEventListener('open',r,{once:true}));
let id=0;const pending=new Map(), responses=[], headers=[];
ws.addEventListener('message',event=>{
 const m=JSON.parse(event.data);
 if(m.id){pending.get(m.id)?.(m);pending.delete(m.id)}
 if(m.method==='Network.responseReceived'&&m.params.response.url.startsWith('https://api.maptiler.com/'))responses.push(m.params.response.status);
 if(m.method==='Network.requestWillBeSentExtraInfo')headers.push(m.params.headers);
});
async function call(method,params={}){const n=++id,p=new Promise(r=>pending.set(n,r));ws.send(JSON.stringify({id:n,method,params}));const m=await p;if(m.error)throw Error(m.error.message);return m.result;}
async function evaluate(expression){const r=await call('Runtime.evaluate',{expression,returnByValue:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.text);return r.result.value;}
try{
 await call('Network.enable');
 await call('Network.setCacheDisabled',{cacheDisabled:true});
 assert.equal(await evaluate("navigator.userAgent.includes('Pinly/1.0')"),true);
 assert.equal(await evaluate("location.origin"),'https://appassets.androidplatform.net');
 assert.equal(await evaluate("new URL(tiles.getTileUrl({x:0,y:0,z:0})).hostname"),'api.maptiler.com');
 const t=Date.now();await evaluate("tab('map');retryTiles()");await new Promise(r=>setTimeout(r,300));
 for(let i=0;i<100;i++){if(await evaluate("!tiles.isLoading() && document.querySelectorAll('.leaflet-tile-loaded').length>0"))break;await new Promise(r=>setTimeout(r,100));}
 const loaded=await evaluate("document.querySelectorAll('.leaflet-tile-loaded').length");
 assert.ok(loaded>0,'MapTiler tiles must load');
 assert.equal(await evaluate('tileFailures'),0);
 assert.ok(responses.length>0,'Expected actual MapTiler responses');
 assert.ok(responses.every(s=>s===200||s===304),'MapTiler rejected a request');
 const normalized=headers.map(h=>Object.fromEntries(Object.entries(h).map(([k,v])=>[k.toLowerCase(),v])));
 assert.ok(normalized.some(h=>h['user-agent']?.includes('Pinly/1.0')));
 assert.ok(normalized.some(h=>h.origin==='https://appassets.androidplatform.net'));
 assert.equal(await evaluate("document.querySelector('.map-provider-logo img').naturalWidth>0"),true);
 assert.equal(await evaluate("document.querySelector('.leaflet-control-attribution').textContent.includes('MapTiler')"),true);
 await evaluate("mapHttpError('429')");assert.match(await evaluate("$('mapLoadStatus').textContent"),/hạn mức/);
 await evaluate("mapHttpError('403')");assert.match(await evaluate("$('mapLoadStatus').textContent"),/key/);
 await evaluate("$('mapLoadStatus').hidden=true;$('dialog').close();$('toast').style.display='none';window.scrollTo(0,0)");
 console.log(JSON.stringify({result:'PASS',provider:'MapTiler Streets v4',loadedTiles:loaded,statusCodes:[...new Set(responses)],reloadElapsedMs:Date.now()-t,userAgentRestriction:true,originRestriction:true,logo:true,quotaAndKeyErrorMessages:true}));
}finally{await call('Network.setCacheDisabled',{cacheDisabled:false});ws.close()}
