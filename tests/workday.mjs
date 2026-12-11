import assert from 'node:assert/strict';
import fs from 'node:fs';
const pages=await(await fetch('http://localhost:9222/json')).json(),ws=new WebSocket(pages.find(p=>p.url.includes('appassets')).webSocketDebuggerUrl);await new Promise(r=>ws.addEventListener('open',r));let id=0;const pending=new Map();ws.addEventListener('message',e=>{const m=JSON.parse(e.data);if(m.id){pending.get(m.id)(m);pending.delete(m.id)}});async function call(method,params){const n=++id,p=new Promise(r=>pending.set(n,r));ws.send(JSON.stringify({id:n,method,params}));const m=await p;if(m.error)throw Error(JSON.stringify(m.error));return m.result;}async function run(expression){const r=await call('Runtime.evaluate',{expression,returnByValue:true});if(r.exceptionDetails)throw Error(JSON.stringify(r.exceptionDetails));return r.result.value;}
const backup=await run('JSON.stringify({saved:localStorage.saved,point:localStorage.point})');
try{
 assert.equal(await run("workDate('29/02/2025')"),null);assert.equal(await run("workDate('1/2/2026')"),'01/02/2026');
 const input={sheet:'Tuyến',rows:[['Ngày làm việc','Code khách hàng','Tên khách hàng','Kinh độ','Vĩ độ'],['17/11/2026','001','Cửa hàng A','106,7','10,8'],['18/11/2026','001','Cửa hàng A','10,8','106,7'],['31/02/2026','002','Sai','106','10']],rowNumbers:[1,2,3,4],formulas:0};
 await run(`$('dialog').close();localStorage.saved='[]';importLoaded(${JSON.stringify(JSON.stringify(input))})`);
 assert.equal(await run('importSelection().places.length'),2);assert.equal(await run('importSelection().swapped'),1);assert.equal(await run('importSelection().invalid.length'),1);
 await run('confirmImport()');assert.equal(await run("list('saved').length"),2);
 await run("$('libraryDate').value='17/11/2026';$('libraryDate').dispatchEvent(new Event('change'))");assert.equal(await run("document.querySelectorAll('.place-card').length"),1);
 assert.match(await run("document.querySelector('.place-details').textContent"),/001/);
 await run("$('libraryQuery').value='001';$('libraryQuery').dispatchEvent(new Event('input'))");await new Promise(r=>setTimeout(r,200));assert.equal(await run('selectedLibraryPlaces().length'),1);
 // Capture workbook before Android picker to verify every exported value and type.
 await run("window.capture=null;window.originalWriter=XLSX.write;XLSX.write=(book,options)=>{window.capture=book;return originalWriter(book,options)};window.originalAndroid=window.Android;window.Android={exportWorkbook(){}};writeExcel(selectedLibraryPlaces());window.Android=originalAndroid;XLSX.write=originalWriter");
 assert.equal(await run("capture.Sheets['Địa điểm'].B2.t"),'s');assert.equal(await run("capture.Sheets['Địa điểm'].B2.v"),'001');assert.equal(await run("capture.Sheets['Địa điểm'].D2.v"),106.7);
 const roundtrip=await run("JSON.stringify(XLSX.utils.sheet_to_json(XLSX.read(XLSX.write(capture,{type:'array',bookType:'xlsx'}),{type:'array'}).Sheets['Địa điểm'],{header:1}))");assert.equal(JSON.parse(roundtrip)[1][0],'17/11/2026');
 await run("document.querySelector('[aria-label^=\"Sửa\"]').click();$('editName').value='Tên mới';$('editFromPin').click();$('editConfirm').click()");assert.equal(await run("list('saved')[0].name"),'Tên mới');
 await run(`importLoaded(${JSON.stringify(JSON.stringify(input))})`);assert.equal(await run('importSelection().duplicates'),1);await run("$('dialog').close();tab('map')");
 // Compact mode at typical split-screen CSS sizes.
 for(const [width,height] of [[360,450],[800,500],[420,700]]){
  await call('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:true});await new Promise(r=>setTimeout(r,250));
  assert.equal(await run("document.body.classList.contains('compact')"),true);
  const fit=JSON.parse(await run("JSON.stringify({header:document.querySelector('header').getBoundingClientRect().height,actions:document.querySelector('.actions').getBoundingClientRect().bottom,nav:document.querySelector('nav').getBoundingClientRect().top,overflow:document.documentElement.scrollWidth>innerWidth})"));
  assert.ok(fit.header<=44);assert.ok(fit.actions<=fit.nav,JSON.stringify({width,height,...fit}));assert.equal(fit.overflow,false);
 }
 console.log('PASS: five-column import, dates, comma coordinates, swapped pair, invalid date, multi-day same customer, date/code filters, editing from pin, XLSX roundtrip and Code text, compact layouts 360x450 / 800x500 / 420x700.');
}finally{await call('Emulation.clearDeviceMetricsOverride',{});await run(`(()=>{const b=${backup};for(const [k,v]of Object.entries(b)){if(v===undefined)localStorage.removeItem(k);else localStorage[k]=v}libraryStates.saved.date='';libraryStates.saved.query='';$('dialog').close();tab('map')})()`);ws.close();}
