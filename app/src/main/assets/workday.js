const WORK_HEADERS=['Ngày làm việc','Code khách hàng','Tên khách hàng','Kinh độ','Vĩ độ'];
const AUTO_WORKDAY_KEY='pinlyAutoWorkday';
let lastDetectedToday='';
let userPickedDateManually=false;

// Lấy ngày hiện tại theo đồng hồ thời gian thực của thiết bị dưới dạng DD/MM/YYYY.
function todayWorkDate(now=new Date()){
  const d=String(now.getDate()).padStart(2,'0');
  const m=String(now.getMonth()+1).padStart(2,'0');
  const y=now.getFullYear();
  return `${d}/${m}/${y}`;
}

function isAutoWorkdayEnabled(){
  return localStorage.getItem(AUTO_WORKDAY_KEY)!=='0';
}

function setAutoWorkdayEnabled(enabled){
  try{localStorage.setItem(AUTO_WORKDAY_KEY,enabled?'1':'0');}catch(_){}
  if(enabled){
    userPickedDateManually=false;
    syncAutoWorkday(true);
    if($('savedView').style.display==='block'&&libraryTab==='saved')tab('saved');
  }
}

function savedWorkDates(){
  const counts=new Map();
  for(const p of list('saved')){
    if(!p.workDate)continue;
    counts.set(p.workDate,(counts.get(p.workDate)||0)+1);
  }
  const dates=[...counts.keys()].sort((a,b)=>{
    const iso=x=>x.split('/').reverse().join('');
    return iso(a).localeCompare(iso(b));
  });
  return {dates,counts};
}

// Tự động đồng bộ bộ lọc Ngày làm việc theo ngày hôm nay trên thiết bị.
function syncAutoWorkday(force=false){
  const today=todayWorkDate();
  const dayChanged=Boolean(lastDetectedToday&&lastDetectedToday!==today);
  lastDetectedToday=today;
  if(!isAutoWorkdayEnabled()&&!force)return {today,matched:false,dayChanged};
  const {dates}=savedWorkDates();
  const hasToday=dates.includes(today);
  if(dayChanged)userPickedDateManually=false;
  if(force||!userPickedDateManually){
    if(hasToday){
      const changed=libraryStates.saved.date!==today;
      libraryStates.saved.date=today;
      if(dayChanged&&changed&&typeof toast==='function'){
        toast(`Đã sang ngày mới (${today}) · Tự động lọc tuyến hôm nay.`);
      }
      return {today,matched:true,dayChanged};
    }
    if(libraryStates.saved.date&&!dates.includes(libraryStates.saved.date)){
      libraryStates.saved.date='';
    }
  }
  return {today,matched:hasToday,dayChanged};
}

// Theo dõi thời gian thực khi sang ngày mới hoặc khi người dùng mở lại ứng dụng.
function watchRealtimeWorkday(){
  const check=()=>{
    const beforeDate=libraryStates.saved.date;
    const beforeToday=lastDetectedToday;
    const info=syncAutoWorkday(false);
    if((info.dayChanged||beforeToday!==info.today)&&$('savedView').style.display==='block'&&libraryTab==='saved'){
      if(beforeDate!==libraryStates.saved.date||info.dayChanged)tab('saved');
    }
  };
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)check();});
  window.addEventListener('focus',check);
  setInterval(check,30000);
}

function workDate(value){
  if(value==null||String(value).trim()==='')return '';
  if(typeof value==='number'||/^\d{5}(\.0+)?$/.test(String(value))){const d=XLSX.SSF.parse_date_code(Number(value));return d?workDate(`${d.d}/${d.m}/${d.y}`):null;}
  const s=String(value).trim();let m=s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);if(!m){const iso=s.match(/^(\d{4})-(\d{2})-(\d{2})(?:T.*)?$/);if(iso)m=[s,iso[3],iso[2],iso[1]];}if(!m)return null;
  const d=new Date(Date.UTC(+m[3],+m[2]-1,+m[1]));if(d.getUTCFullYear()!=+m[3]||d.getUTCMonth()!=+m[2]-1||d.getUTCDate()!=+m[1])return null;
  return `${m[1].padStart(2,'0')}/${m[2].padStart(2,'0')}/${m[3]}`;
}
function coordinatePair(x,y){
  let lon=typeof normalizeVietnamCoordinate==='function'?normalizeVietnamCoordinate(x,'lon').value:importNumber(x);
  let lat=typeof normalizeVietnamCoordinate==='function'?normalizeVietnamCoordinate(y,'lat').value:importNumber(y);
  let swapped=false;
  if(lon>=8&&lon<=24&&lat>=102&&lat<=110){[lon,lat]=[lat,lon];swapped=true;}
  return {lon,lat,swapped,valid:Number.isFinite(lon)&&Number.isFinite(lat)&&Math.abs(lon)<=180&&Math.abs(lat)<=90};
}
function displayPlace(p){return `${p.code?'['+p.code+'] ':''}${p.name}`;}
function workDedupKey(p){return `${p.workDate||''}|${p.code||''}|${p.name}|${p.lat},${p.lon}`;}
function workIdentity(p){return p.id||workDedupKey(p);}
function selectedLibraryPlaces(){
  const s=libraryStates.saved;
  if(s.sort==='route'&&Array.isArray(window.lastActiveRoutePlaces)&&window.lastActiveRoutePlaces.length){
    return window.lastActiveRoutePlaces;
  }
  let rows=typeof filterLibraryRows==='function'
    ? filterLibraryRows(collectionRows('saved'),s.query,s.date,s.sort==='route'?'recent':s.sort)
    : collectionRows('saved');
  if(s.sort==='route'&&typeof optimizeDayRoute==='function'&&rows.length>1){
    rows=optimizeDayRoute(rows,typeof point!=='undefined'?point:null).rows;
  }
  return rows.map(r=>r.place);
}
function exportExcel(){const filtered=selectedLibraryPlaces(),all=list('saved');modal(`<h2>Xuất địa điểm</h2><p>File gồm đúng 5 cột chuẩn, giữ Code dạng văn bản. Xuất toàn bộ kết quả lọc, không chỉ trang đang xem.</p><button id="exportFiltered" class="primary">Xuất danh sách đang lọc (${filtered.length})</button><button id="exportAll" class="iconbutton" style="width:100%;margin-top:10px">Xuất tất cả (${all.length})</button>`);$('exportFiltered').disabled=!filtered.length;$('exportAll').disabled=!all.length;$('exportFiltered').onclick=()=>writeExcel(filtered);$('exportAll').onclick=()=>writeExcel(all);}
function writeExcel(places){try{const book=XLSX.utils.book_new(),sheet=XLSX.utils.aoa_to_sheet([WORK_HEADERS,...places.map(p=>[p.workDate||'',String(p.code||''),p.name,p.lon,p.lat])]);sheet['!cols']=[{wch:18},{wch:22},{wch:38},{wch:20},{wch:20}];sheet['!autofilter']={ref:sheet['!ref']};XLSX.utils.book_append_sheet(book,sheet,'Địa điểm');const data=XLSX.write(book,{type:'base64',bookType:'xlsx'});if(window.Android?.exportWorkbook)Android.exportWorkbook(data);else{const bytes=Uint8Array.from(atob(data),c=>c.charCodeAt(0)),url=URL.createObjectURL(new Blob([bytes],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'})),a=document.createElement('a');a.href=url;a.download='Pinly-dia-diem.xlsx';a.click();setTimeout(()=>URL.revokeObjectURL(url),60000);toast('Đã tạo file Excel.');}}catch(e){toast('Không xuất được file. Hãy thử danh sách nhỏ hơn.');}}
function exportResult(message){toast(message);}
function editPlace(place,isNew=false){
  const identity=workIdentity(place);
  const defaultDate=place.workDate||(isNew?todayWorkDate():'');
  const lonText=typeof formatCoordClean==='function'?formatCoordClean(place.lon):place.lon;
  const latText=typeof formatCoordClean==='function'?formatCoordClean(place.lat):place.lat;
  modal(`<h2>${isNew?'Lưu địa điểm':'Sửa địa điểm'}</h2><label>Ngày làm việc (DD/MM/YYYY)<input id="editDate" placeholder="DD/MM/YYYY" value="${esc(defaultDate)}"></label><label>Code khách hàng<input id="editCode" maxlength="100" value="${esc(place.code||'')}"></label><label>Tên khách hàng<input id="editName" maxlength="200" value="${esc(place.name)}"></label><label>Kinh độ (vd: 105.806949 hoặc 105806949)<div class="coord-input-row"><input id="editLon" type="text" inputmode="decimal" value="${lonText}"><button type="button" id="editCopyLon" class="coord-mini-btn" aria-label="Sao chép kinh độ" title="Sao chép kinh độ">❐</button><button type="button" id="editClearLon" class="coord-mini-btn" aria-label="Xóa kinh độ" title="Xóa">×</button></div></label><label>Vĩ độ (vd: 21.6099089 hoặc 216099089)<div class="coord-input-row"><input id="editLat" type="text" inputmode="decimal" value="${latText}"><button type="button" id="editCopyLat" class="coord-mini-btn" aria-label="Sao chép vĩ độ" title="Sao chép vĩ độ">❐</button><button type="button" id="editClearLat" class="coord-mini-btn" aria-label="Xóa vĩ độ" title="Xóa">×</button></div></label><div class="coord-quick-row"><button type="button" id="editCopyPair" class="iconbutton">❐ Sao chép tọa độ</button><button type="button" id="editFromPin" class="iconbutton">⌖ Lấy theo ghim</button></div><p id="editError" role="alert"></p><button id="editConfirm" class="primary">Lưu thay đổi</button>`);
  const formatEditFields=()=>{
    if(typeof normalizeVietnamCoordinate!=='function')return;
    const lonRes=normalizeVietnamCoordinate($('editLon').value,'lon');
    const latRes=normalizeVietnamCoordinate($('editLat').value,'lat');
    if(lonRes.autoFormatted&&Number.isFinite(lonRes.value))$('editLon').value=lonRes.formatted;
    if(latRes.autoFormatted&&Number.isFinite(latRes.value))$('editLat').value=latRes.formatted;
  };
  // Hỗ trợ dán cả cặp tọa độ vào ô Kinh độ hoặc Vĩ độ
  const handleEditPaste=e=>{
    const pasted=e.clipboardData?.getData('text')||'';
    const pair=typeof extractCoordinatePairFromText==='function'?extractCoordinatePairFromText(pasted):null;
    if(pair){
      e.preventDefault();
      $('editLat').value=pair.latFormatted;
      $('editLon').value=pair.lonFormatted;
      toast('Đã điền cặp tọa độ từ bộ nhớ tạm.');
    }
  };
  $('editLon').addEventListener('paste',handleEditPaste);
  $('editLat').addEventListener('paste',handleEditPaste);
  $('editLon').addEventListener('blur',formatEditFields);
  $('editLat').addEventListener('blur',formatEditFields);
  $('editCopyLon').onclick=()=>{const v=$('editLon').value.trim();if(v)copyTextReliable(v,'kinh độ');};
  $('editCopyLat').onclick=()=>{const v=$('editLat').value.trim();if(v)copyTextReliable(v,'vĩ độ');};
  $('editClearLon').onclick=()=>{$('editLon').value='';$('editLon').focus();};
  $('editClearLat').onclick=()=>{$('editLat').value='';$('editLat').focus();};
  $('editCopyPair').onclick=()=>{
    const la=$('editLat').value.trim(), lo=$('editLon').value.trim();
    if(la&&lo)copyTextReliable(`${la}, ${lo}`,'tọa độ');
    else toast('Chưa có đủ tọa độ để sao chép.');
  };
  $('editFromPin').onclick=()=>{$('editLon').value=typeof formatCoordClean==='function'?formatCoordClean(point.lon):point.lon;$('editLat').value=typeof formatCoordClean==='function'?formatCoordClean(point.lat):point.lat;};
  $('editConfirm').onclick=()=>{
    formatEditFields();
    const date=workDate($('editDate').value),name=$('editName').value.trim(),code=$('editCode').value.trim(),coords=coordinatePair($('editLon').value,$('editLat').value);
    if(date===null||!name||!coords.valid){$('editError').textContent='Kiểm tra ngày hợp lệ, tên và tọa độ thập phân.';return;}
    const a=list('saved'),i=isNew?-1:a.findIndex(p=>workIdentity(p)===identity);
    if(!isNew&&i<0){$('editError').textContent='Địa điểm đã thay đổi. Đóng và mở lại.';return;}
    const updated={...place,id:place.id||crypto.randomUUID(),name,code,workDate:date,lon:coords.lon,lat:coords.lat,updatedAt:Date.now()};
    if(i>=0)a[i]=updated;else a.unshift(updated);
    if(!writeCollection('saved',a))return;
    $('dialog').close();
    if($('savedView').style.display==='block')tab('saved');
    if(typeof syncNativeQuickState==='function')syncNativeQuickState();
    toast(coords.swapped?'Đã lưu và sửa cặp kinh/vĩ độ bị đảo.':'Đã lưu địa điểm.');
  };
}
function save(){editPlace({...point},true);}
