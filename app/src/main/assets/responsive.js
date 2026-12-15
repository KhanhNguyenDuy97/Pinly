const LAYOUT_MODE_KEY = 'pinlyLayoutMode';

let nativeWindowMode = { multiWindow: false, overlayActive: false, overlayPermission: false };

function getLayoutMode() {
  const mode = localStorage.getItem(LAYOUT_MODE_KEY);
  return ['auto', 'split', 'full'].includes(mode) ? mode : 'auto';
}

function setLayoutMode(mode) {
  if (!['auto', 'split', 'full'].includes(mode)) return;
  try { localStorage.setItem(LAYOUT_MODE_KEY, mode); } catch (_) { }
  updateCompact();
}

function updateCompact() {
  const mode = getLayoutMode();
  const isSystemSplit = Boolean(nativeWindowMode.multiWindow);
  const compact = isSystemSplit || mode === 'split' || (mode === 'auto' && (innerHeight <= 650 || innerWidth <= 440));
  const splitUi = isSystemSplit || mode === 'split';

  document.body.classList.toggle('compact', compact);
  document.body.classList.toggle('split-ui', splitUi);

  setTimeout(() => map.invalidateSize(), 50);
}

function windowModeChanged(raw) {
  try {
    nativeWindowMode = { ...nativeWindowMode, ...JSON.parse(raw) };
  } catch (_) { }
  updateCompact();
  const overlayBtn = $('settingsOverlayToggle');
  if (overlayBtn) {
    overlayBtn.textContent = nativeWindowMode.overlayActive ? 'Đóng cửa sổ nổi đang bật' : 'Mở cửa sổ nổi điều khiển nhanh';
  }
}

function syncPointFromOverlay(raw) {
  try {
    const p = JSON.parse(raw);
    if (!Number.isFinite(p.lat) || !Number.isFinite(p.lon)) return;
    pick(p.lat, p.lon, p.name || 'Địa điểm đã chọn', true);
    point = { ...point, ...p };
    localStorage.point = JSON.stringify(point);
    $('place').textContent = displayPlace(point);
    if (active) {
      runningPoint = { ...point };
      localStorage.runningPoint = JSON.stringify(runningPoint);
    }
  } catch (_) { }
}

// Đồng bộ điểm hiện tại và danh sách tuyến hôm nay sang tầng Android cho cửa sổ nổi.
function syncNativeQuickState() {
  if (!window.Android?.syncQuickState) return;
  try {
    const today = typeof todayWorkDate === 'function' ? todayWorkDate() : '';
    const saved = list('saved');
    const targetDate = libraryStates?.saved?.date || (saved.some(p => p.workDate === today) ? today : '');
    let routeSource = (Array.isArray(window.lastActiveRoutePlaces) && window.lastActiveRoutePlaces.length)
      ? window.lastActiveRoutePlaces
      : (targetDate ? saved.filter(p => p.workDate === targetDate) : saved);
    if (!window.lastActiveRoutePlaces && libraryStates?.saved?.sort === 'route' && typeof optimizeDayRoute === 'function' && routeSource.length > 1) {
      routeSource = optimizeDayRoute(routeSource.map((place, index) => ({ place, index })), point).rows.map(r => r.place);
    }
    const route = routeSource.slice(0, 200).map(p => ({
      id: p.id || '',
      name: p.name,
      code: p.code || '',
      workDate: p.workDate || '',
      lat: p.lat,
      lon: p.lon
    }));
    let routeIndex = route.findIndex(p => workIdentity(p) === workIdentity(point));
    if (routeIndex < 0) {
      routeIndex = route.findIndex(p => Math.abs(p.lat - point.lat) < 1e-6 && Math.abs(p.lon - point.lon) < 1e-6);
    }
    const payload = {
      id: point.id || '',
      name: point.name || '',
      code: point.code || '',
      workDate: point.workDate || '',
      lat: point.lat,
      lon: point.lon,
      minutes: Number($('timer')?.value || 0),
      driftRadius: $('driftEnabled')?.checked ? Number($('driftRadius')?.value || 0) : 0,
      route,
      routeIndex: Math.max(0, routeIndex)
    };
    Android.syncQuickState(JSON.stringify(payload));
  } catch (_) { }
}

function openPopupMode(collapsed = false) {
  syncNativeQuickState();
  if (window.Android?.openOverlayPopup) {
    if ($('dialog').open) $('dialog').close();
    Android.openOverlayPopup(Boolean(collapsed));
  } else {
    toast('Chế độ cửa sổ nổi chỉ hoạt động trên ứng dụng Android.');
  }
}

function openSettings() {
  const mode = getLayoutMode();
  const autoDate = typeof isAutoWorkdayEnabled === 'function' ? isAutoWorkdayEnabled() : true;
  const today = typeof todayWorkDate === 'function' ? todayWorkDate() : '';
  const multiText = nativeWindowMode.multiWindow ? 'Đang bật chia đôi màn hình' : 'Chưa chia đôi';

  modal(`
    <h2>Thiết lập ứng dụng</h2>

    <div class="settings-group">
      <h3>Giao diện &amp; Chia đôi màn hình</h3>
      <p class="settings-hint">Trạng thái hiện tại: <b>${esc(multiText)}</b>. Chọn chế độ gọn để dùng song song 2 ứng dụng dễ nhìn hơn.</p>
      <div class="mode-pills" role="radiogroup" aria-label="Chế độ giao diện">
        <button type="button" class="mode-pill${mode === 'auto' ? ' active' : ''}" data-mode="auto">Tự động</button>
        <button type="button" class="mode-pill${mode === 'split' ? ' active' : ''}" data-mode="split">Gọn / Chia đôi</button>
        <button type="button" class="mode-pill${mode === 'full' ? ' active' : ''}" data-mode="full">Đầy đủ</button>
      </div>
      <p class="settings-hint">Mẹo bật chia đôi của Android: vuốt lên giữ mở danh sách ứng dụng gần đây → chạm biểu tượng <b>Pinly</b> → chọn <b>Chia đôi màn hình</b>.</p>
    </div>

    <div class="settings-group">
      <h3>Thu nhỏ dạng cửa sổ nổi</h3>
      <p class="settings-hint">Khi GPS đã chuyển sẵn sàng, đồng hồ sẽ tự đếm phút:giây trực tiếp trên cửa sổ nổi hoặc nút tròn.</p>
      <div class="settings-actions">
        <button type="button" id="settingsOverlayToggle" class="primary">${nativeWindowMode.overlayActive ? 'Đóng cửa sổ nổi đang bật' : 'Mở cửa sổ nổi điều khiển nhanh'}</button>
        <button type="button" id="settingsBubbleBtn" class="iconbutton" style="width:100%">♥ Thu thành nút tròn</button>
      </div>
    </div>

    <div class="settings-group">
      <h3>Ngày làm việc tự động</h3>
      <label class="settings-toggle">
        <input id="settingsAutoWorkday" type="checkbox"${autoDate ? ' checked' : ''}>
        <span>Tự động chọn đúng ngày hôm nay (<b>${esc(today)}</b>) theo thời gian thực khi mở danh sách Đã lưu.</span>
      </label>
    </div>

    <div class="settings-group">
      <h3>Chống nhảy về vị trí thật (Ổn định cao)</h3>
      <p class="settings-hint">Pinly đã tự phát tín hiệu liên tục 4 lần/giây và tự phục hồi khi đổi mạng. Để trên điện thoại thật không bị Wi-Fi kéo về vị trí cũ, hãy bật 2 thiết lập sau:</p>
      <div class="settings-row-2">
        <button type="button" class="iconbutton" onclick="Android.requestIgnoreBatteryOptimization()">Tắt giới hạn pin</button>
        <button type="button" class="iconbutton" onclick="Android.openLocationSettings()">Cài đặt Vị trí</button>
      </div>
      <p class="settings-hint">Mẹo trong <b>Cài đặt Vị trí</b>: vào <i>Dịch vụ vị trí</i> → tắt <b>Độ chính xác vị trí của Google</b> và tắt <b>Quét Wi-Fi / Bluetooth</b>.</p>
    </div>

    <div class="settings-group">
      <h3>Cập nhật ứng dụng trực tuyến</h3>
      <p class="settings-hint">Phiên bản hiện tại: <b>Pinly v${esc(typeof appVersionInfo !== 'undefined' ? appVersionInfo.versionName : '1.6.2')}</b> (Mã ${esc(typeof appVersionInfo !== 'undefined' ? appVersionInfo.versionCode : 9)}).</p>
      <p id="settingsUpdateStatus" class="settings-hint">Tự động kiểm tra bản mới miễn phí từ GitHub Releases.</p>
      <div class="settings-actions">
        <button type="button" id="settingsInstallUpdateBtn" class="primary" hidden>⬇ Cập nhật ngay</button>
        <button type="button" id="settingsCheckUpdateBtn" class="iconbutton" style="width:100%">↻ Kiểm tra cập nhật</button>
      </div>
    </div>

    <div class="settings-group">
      <h3>Vị trí mô phỏng &amp; Thông tin</h3>
      <p class="settings-hint">Không root · Không quảng cáo · Không mua trong ứng dụng. Ứng dụng khác có thể nhận biết vị trí mô phỏng.</p>
      <div class="settings-row-2">
        <button type="button" class="iconbutton" onclick="setup('Chọn Pinly làm ứng dụng vị trí mô phỏng.')">Vị trí mô phỏng</button>
        <button type="button" class="iconbutton" onclick="help()">Hướng dẫn sử dụng</button>
      </div>
    </div>
  `);

  document.querySelectorAll('.mode-pill').forEach(btn => {
    btn.onclick = () => {
      setLayoutMode(btn.dataset.mode);
      document.querySelectorAll('.mode-pill').forEach(b => b.classList.toggle('active', b === btn));
      toast(btn.dataset.mode === 'split' ? 'Đã bật giao diện gọn cho chia đôi màn hình.' : btn.dataset.mode === 'full' ? 'Đã chuyển sang giao diện đầy đủ.' : 'Đã bật chế độ giao diện tự động.');
    };
  });

  $('settingsOverlayToggle').onclick = () => {
    if (nativeWindowMode.overlayActive && window.Android?.closeOverlayPopup) {
      Android.closeOverlayPopup();
      $('dialog').close();
      toast('Đã đóng cửa sổ nổi.');
    } else {
      openPopupMode(false);
    }
  };
  $('settingsBubbleBtn').onclick = () => openPopupMode(true);
  $('settingsAutoWorkday').onchange = e => {
    if (typeof setAutoWorkdayEnabled === 'function') setAutoWorkdayEnabled(e.target.checked);
    toast(e.target.checked ? `Đã bật tự nhận diện ngày hôm nay (${today}).` : 'Đã tắt tự lọc ngày làm việc.');
  };
  if ($('settingsCheckUpdateBtn')) {
    $('settingsCheckUpdateBtn').onclick = () => {
      if (typeof checkForAppUpdate === 'function') checkForAppUpdate(true);
    };
  }
  if ($('settingsInstallUpdateBtn')) {
    $('settingsInstallUpdateBtn').onclick = () => {
      if (typeof openUpdateModal === 'function' && typeof latestUpdateState !== 'undefined' && latestUpdateState?.hasUpdate) {
        openUpdateModal(latestUpdateState);
      }
    };
  }
  if (typeof refreshSettingsUpdateCard === 'function') refreshSettingsUpdateCard();
}

window.addEventListener('resize', updateCompact);
['timer', 'driftEnabled', 'driftRadius'].forEach(id => $(id)?.addEventListener('change', syncNativeQuickState));
updateCompact();
if (typeof initGlobalSmartSearch === 'function') initGlobalSmartSearch();
if (typeof watchRealtimeWorkday === 'function') watchRealtimeWorkday();
if (typeof syncAutoWorkday === 'function') syncAutoWorkday(false);
syncNativeQuickState();
if (window.Android?.requestWindowMode) Android.requestWindowMode();
