// XLSX bytes stay on device. Only a validated preview is merged into favorites.
let importDraft = null, importBusy = false;
function beginImport() {
  if (importBusy) return;
  importBusy = true;
  modal('<h2>Nhập địa điểm từ Excel</h2><p>Chọn file <b>.xlsx</b>, tối đa 5 MB / 5.000 địa điểm. App đọc sheet đầu tiên, tối đa 16 cột. File được xử lý ngay trên máy.</p><p>Gợi ý cột: <b>Ngày làm việc · Code khách hàng · Tên khách hàng · Kinh độ · Vĩ độ</b>. Dùng tọa độ WGS84 dạng thập phân; không dùng tọa độ phẳng VN-2000.</p><p>Đang chờ chọn file…</p>');
  Android.importExcel();
}
function importCancelled() { importBusy = false; if ($('dialog').open) $('dialog').close(); }
function importFailed(message) { importBusy = false; modal('<h2>Chưa nhập được file</h2><p>'+esc(message)+'</p><button class="primary" onclick="beginImport()">Chọn file khác</button>'); }
function importLoaded(value) {
  importBusy = false;
  try { importDraft = JSON.parse(value); } catch (_) { importFailed('Không đọc được dữ liệu Excel.'); return; }
  const first = importDraft.rows[0];
  let columns = 5;
  for (const row of importDraft.rows) for (let i=0;i<row.length;i++) if (String(row[i]).trim()) columns = Math.max(columns,i+1);
  importDraft.columns = columns;
  const option = first.slice(0,columns).map((cell,i)=>`<option value="${i}">${String.fromCharCode(65+i)} · ${esc(String(cell).slice(0,40)||'Cột trống')}</option>`).join('');
  modal(`<h2>Xem trước khi nhập</h2><p>Sheet: <b>${esc(importDraft.sheet)}</b> · ${importDraft.rows.length} dòng không trống</p><label class="import-header"><input id="importHeader" type="checkbox" checked> Dòng đầu là tiêu đề</label><div class="import-mapping"><label>Ngày làm việc<select id="importDate"><option value="-1">Không có (file cũ)</option>${option}</select></label><label>Code khách hàng<select id="importCode"><option value="-1">Không có (file cũ)</option>${option}</select></label><label>Tên<select id="importName">${option}</select></label><label>X · Kinh độ<select id="importX">${option}</select></label><label>Y · Vĩ độ<select id="importY">${option}</select></label></div><p class="import-hint">Có thể đổi cột. X từ −180 đến 180, Y từ −90 đến 90. Chỉ nhận giá trị số; ô công thức phải chuyển sang giá trị trước.</p><div id="importSummary" role="status" aria-live="polite"></div><div id="importPreview"></div><p id="importInvalid" class="import-hint"></p><button id="confirmImport" class="primary" onclick="confirmImport()">Nhập vào Đã lưu</button>`);
  const normalized = first.map(normalizePlace);
  const find = (aliases, fallback) => { const i=normalized.findIndex(v=>aliases.includes(v.trim())); return i>=0?i:fallback; };
  const modern=normalized.some(v=>v.includes('ngay lam viec'))||first.length>=5&&String(first[4]||'').trim()!=='';
  $('importDate').value=find(['ngay lam viec','ngay','date'],modern?0:-1);$('importCode').value=find(['code khach hang','code','ma khach hang','ma kh'],modern?1:-1);
  $('importName').value=find(['ten khach hang','ten','name','ten dia diem','dia diem'],modern?2:0);
  $('importX').value=find(['x','toa do x','kinh do','longitude','lon','lng'],modern?3:1);
  $('importY').value=find(['y','toa do y','vi do','latitude','lat'],modern?4:2);
  for (const id of ['importDate','importCode','importHeader','importName','importX','importY']) $(id).onchange=refreshImport;
  refreshImport();
}
function importNumber(value) {
  const text=String(value).trim();
  if (!text || !/^[+-]?(?:\d+(?:[.,]\d*)?|[.,]\d+)(?:[eE][+-]?\d+)?$/.test(text)) return NaN;
  return Number(text.replace(',','.'));
}
function importSelection() {
  const name=Number($('importName').value), x=Number($('importX').value), y=Number($('importY').value);
  if (new Set([name,x,y]).size!==3) return {error:'Tên, X và Y phải chọn ba cột khác nhau.',places:[],invalid:[],duplicates:0};
  const dateCol=Number($('importDate').value),codeCol=Number($('importCode').value);
  const selected=[name,x,y,dateCol,codeCol].filter(n=>n>=0);if(new Set(selected).size!==selected.length)return {error:'Mỗi trường phải dùng một cột khác nhau.',places:[],invalid:[],duplicates:0};
  const existing=new Set(list('saved').map(workDedupKey)), seen=new Set(), places=[], invalid=[];
  let duplicates=0,swapped=0;
  const start=$('importHeader').checked?1:0;
  if(importDraft.rows.length-start>5000)return {error:'Tối đa 5.000 địa điểm mỗi lần nhập.',places:[],invalid:[],duplicates:0};
  for(let i=start;i<importDraft.rows.length;i++) {
    const row=importDraft.rows[i],label=String(row[name]||'').trim(),pair=coordinatePair(row[x],row[y]),{lon,lat}=pair,code=codeCol<0?'':String(row[codeCol]||'').trim(),date=dateCol<0?'':workDate(row[dateCol]);
    if(date===null || code.length>100 || !label || label.length>200 || !Number.isFinite(lat)||!Number.isFinite(lon)||Math.abs(lat)>90||Math.abs(lon)>180){invalid.push(importDraft.rowNumbers[i]);continue;}
    if(pair.swapped)swapped++;
    const p={name:label,lat,lon,code,workDate:date}, key=workDedupKey(p);
    if(existing.has(key)||seen.has(key)){duplicates++;continue;}
    seen.add(key);places.push(p);
  }
  return {places,invalid,duplicates,swapped};
}
function refreshImport() {
  if(!importDraft)return;
  const selection=importSelection();
  $('importSummary').textContent=selection.error||`${selection.places.length} mục mới · ${selection.duplicates} trùng · ${selection.invalid.length} không hợp lệ · ${selection.swapped||0} cặp đã đảo`;
  $('importPreview').replaceChildren();
  for(const p of selection.places.slice(0,5)) {
    const card=document.createElement('div');card.className='import-preview-item';
    const name=document.createElement('strong');name.textContent=displayPlace(p);
    const coords=document.createElement('small');coords.textContent=`${p.workDate||'Chưa có ngày'} · X ${p.lon.toFixed(6)} · Y ${p.lat.toFixed(6)}`;
    card.append(name,coords);$('importPreview').append(card);
  }
  $('importInvalid').textContent=selection.error?'':(selection.invalid.length?`Bỏ qua dòng ${selection.invalid.slice(0,12).join(', ')}${selection.invalid.length>12?'…':''}. `:'')+'Giữ nguyên mục đã có khi trùng ngày, Code, tên và tọa độ. Chỉ hiển thị trước tối đa 5 mục.'+(importDraft.formulas?' File có ô công thức; hãy chuyển sang giá trị nếu cần nhập các ô này.':'');
  $('confirmImport').disabled=Boolean(selection.error)||!selection.places.length;
  $('confirmImport').textContent=selection.places.length?`Nhập ${selection.places.length} địa điểm`:'Không có mục mới để nhập';
}
function confirmImport() {
  if(!importDraft)return;
  const selection=importSelection();if(selection.error||!selection.places.length){refreshImport();return;}
  const now=Date.now(), all=[...selection.places.map(p=>({...p,id:crypto.randomUUID(),createdAt:now,updatedAt:now})),...list('saved')];
  if(!writeCollection('saved',all))return;
  importDraft=null;$('dialog').close();libraryStates.saved.query='';libraryStates.saved.date='';libraryStates.saved.page=1;if(typeof userPickedDateManually!=='undefined')userPickedDateManually=false;if(typeof syncAutoWorkday==='function')syncAutoWorkday(true);tab('saved');
  toast(`Đã nhập ${selection.places.length} địa điểm. Bỏ qua ${selection.duplicates} mục trùng và ${selection.invalid.length} dòng lỗi.`);
}
