let driftArea=null, driftDot=null;
function restoreDrift() {
  $('driftEnabled').checked=localStorage.driftEnabled==='true';
  const radius=Number(localStorage.driftRadius||29);
  $('driftRadius').value=[5,10,15,20,29].includes(radius)?radius:29;
  updateDriftControls(false);
}
function saveDrift() {
  localStorage.driftEnabled=String($('driftEnabled').checked);
  localStorage.driftRadius=$('driftRadius').value;
  updateDriftControls(active);
  if(typeof syncNativeQuickState==='function')syncNativeQuickState();
}
function updateDriftControls(running) {
  const on=$('driftEnabled').checked;
  $('driftEnabled').disabled=running;
  $('driftRadius').disabled=running||!on;
  const chip=$('driftChipBox');
  if(chip)chip.classList.toggle('on',on);
}
function clearDriftOverlay() {
  if(driftArea){map.removeLayer(driftArea);driftArea=null;}
  if(driftDot){map.removeLayer(driftDot);driftDot=null;}
  if($('driftLive'))$('driftLive').textContent='';
}
function sessionDetails(raw) {
  let state;try{state=JSON.parse(raw)}catch(_){return;}
  if(typeof syncSessionGpsDetails==='function'){
    syncSessionGpsDetails(state);
  }
  if(active&&state.gpsReady&&Number.isFinite(state.elapsedSeconds)&&typeof syncSessionClock==='function'){
    syncSessionClock(state.elapsedSeconds);
  }
  if(!active||!state.radius){clearDriftOverlay();return;}
  if(!Number.isFinite(state.lat)||!Number.isFinite(state.lon))return;
  const center=[state.centerLat,state.centerLon], position=[state.lat,state.lon];
  if(!driftArea)driftArea=L.circle(center,{radius:state.radius,color:'#7360ea',weight:1,fillOpacity:.12,interactive:false}).addTo(map);
  else driftArea.setLatLng(center).setRadius(state.radius);
  if(!driftDot)driftDot=L.circleMarker(position,{radius:5,color:'white',weight:2,fillColor:'#279f85',fillOpacity:1,interactive:false}).addTo(map);
  else driftDot.setLatLng(position);
}
