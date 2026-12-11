let realLocating=false;
function syncRealLocationControls() {
  const btn=$('realLocation');
  if(btn){
    btn.disabled=active;
    btn.textContent=realLocating?'×':'◎';
    btn.classList.toggle('locating',realLocating);
    btn.setAttribute('aria-label',realLocating?'Hủy định vị':'Vị trí thật');
    btn.title=realLocating?'Hủy định vị':'Vị trí thật';
  }
  $('start').disabled=realLocating;
}
function finishRealLocation() {
  realLocating=false;
  syncRealLocationControls();
}
function locateReal() {
  if(active){toast('Dừng trước khi lấy vị trí thật.');return;}
  if(realLocating){Android.cancelRealLocation();finishRealLocation();toast('Đã hủy định vị.');return;}
  realLocating=true;syncRealLocationControls();
  toast('Đang lấy vị trí thật từ thiết bị…');
  Android.currentLocation();
}
function realLocationResult(raw) {
  if(!realLocating)return;
  let location;try{location=JSON.parse(raw)}catch(_){realLocationError('Không đọc được vị trí thật.');return;}
  if(active){realLocationError('Đang chạy giả lập; đã bỏ qua vị trí thật.');return;}
  finishRealLocation();tab('map');
  if(pick(location.lat,location.lon,'Vị trí thật của bạn')){
    toast('Đã đưa bản đồ về vị trí thật.');
  }
}
function realLocationError(message) {
  finishRealLocation();toast(message);
}
