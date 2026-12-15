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
    refreshMapRouteBar();
  } catch (_) { }
}

// Lấy danh sách tuyến hiện hành cho màn hình bản đồ (ưu tiên đúng thứ tự tuyến đang bật / thứ tự kéo thả của ngày hôm nay).
function getActiveRouteStopsForMap() {
  const today = typeof todayWorkDate === 'function' ? todayWorkDate() : '';
  const saved = list('saved');
  const targetDate = libraryStates?.saved?.date || (saved.some(p => p.workDate === today) ? today : '');
  let stops;
  if (Array.isArray(window.lastActiveRoutePlaces) && window.lastActiveRoutePlaces.length) {
    stops = window.lastActiveRoutePlaces;
  } else {
    stops = targetDate ? saved.filter(p => p.workDate === targetDate) : saved;
    if (typeof applyCustomRouteOrder === 'function' && stops.length >= 2) {
      const custom = applyCustomRouteOrder(stops.map((place, index) => ({ place, index })), targetDate);
      if (custom) stops = custom.map(r => r.place);
    }
  }
  return { stops, targetDate };
}

function findMatchingSavedPoint(p) {
  if (!p) return null;
  const saved = list('saved');
  const key = workIdentity(p);
  return saved.find(s => workIdentity(s) === key)
    || saved.find(s => Math.abs(s.lat - p.lat) < 1e-6 && Math.abs(s.lon - p.lon) < 1e-6)
    || null;
}

// Cập nhật thanh chuyển nhanh điểm tuyến (‹ Trước · X/Y · ✓ Xong · Sau ›) và nút tích thủ công ngay trên màn hình bản đồ.
function refreshMapRouteBar() {
  const navBar = $('mapRouteQuickNav');
  const doneBtn = $('quickDoneBtn');
  if (!navBar) return;

  const { stops, targetDate } = getActiveRouteStopsForMap();
  const matchedSaved = findMatchingSavedPoint(point);
  const effectiveDate = targetDate || matchedSaved?.workDate || (typeof todayWorkDate === 'function' ? todayWorkDate() : '');
  const curDone = matchedSaved && typeof getPlaceCompletionInfo === 'function'
    ? getPlaceCompletionInfo(matchedSaved, effectiveDate).done
    : false;

  if (stops.length >= 2) {
    let idx = stops.findIndex(p => workIdentity(p) === workIdentity(point));
    if (idx < 0) idx = stops.findIndex(p => Math.abs(p.lat - point.lat) < 1e-6 && Math.abs(p.lon - point.lon) < 1e-6);
    const remainCount = typeof getPlaceCompletionInfo === 'function'
      ? stops.filter(p => !getPlaceCompletionInfo(p, effectiveDate).done).length
      : stops.length;

    const infoEl = $('mrqInfo');
    if (infoEl) {
      infoEl.textContent = idx >= 0
        ? `Điểm ${idx + 1}/${stops.length} · Còn ${remainCount}`
        : `Tuyến ngày · Còn ${remainCount}/${stops.length}`;
    }
    const mrqDone = $('mrqDoneNext');
    if (mrqDone) {
      mrqDone.hidden = !matchedSaved;
      mrqDone.classList.toggle('checked', curDone);
      mrqDone.textContent = curDone ? '✓ Đã xong' : '✓ Xong';
    }
    navBar.hidden = false;
    if (doneBtn) doneBtn.hidden = true;
  } else {
    navBar.hidden = true;
    if (doneBtn) {
      doneBtn.hidden = !matchedSaved;
      doneBtn.classList.toggle('checked', curDone);
      doneBtn.textContent = curDone ? '✓ Đã xong' : '○ Đánh dấu xong';
    }
  }
}

function stepMapRoute(delta) {
  const { stops } = getActiveRouteStopsForMap();
  if (stops.length < 2) return;
  let idx = stops.findIndex(p => workIdentity(p) === workIdentity(point));
  if (idx < 0) idx = stops.findIndex(p => Math.abs(p.lat - point.lat) < 1e-6 && Math.abs(p.lon - point.lon) < 1e-6);
  const nextIdx = idx < 0 ? 0 : (idx + delta + stops.length) % stops.length;
  const target = stops[nextIdx];
  if (!target) return;
  pick(target.lat, target.lon, target.name, true);
  point = { ...target };
  localStorage.point = JSON.stringify(point);
  $('place').textContent = displayPlace(target);
  if (typeof syncNativeQuickState === 'function') syncNativeQuickState();
  refreshMapRouteBar();
}

function toggleCurrentPointDone() {
  const matched = findMatchingSavedPoint(point);
  if (!matched || typeof togglePlaceCompleted !== 'function') return;
  const { targetDate } = getActiveRouteStopsForMap();
  const res = togglePlaceCompleted(matched, targetDate || matched.workDate || '');
  toast(res.done ? `✓ Đã hoàn thành #${res.order}: ${matched.name}` : `Đã bỏ đánh dấu: ${matched.name}`);
  refreshMapRouteBar();
}

function markCurrentAndNext() {
  const matched = findMatchingSavedPoint(point);
  if (!matched || typeof togglePlaceCompleted !== 'function') return;
  const { stops, targetDate } = getActiveRouteStopsForMap();
  const dateKey = targetDate || matched.workDate || '';
  const res = togglePlaceCompleted(matched, dateKey);
  if (!res.done) {
    toast(`Đã bỏ đánh dấu: ${matched.name}`);
    refreshMapRouteBar();
    return;
  }
  // Tìm điểm CHƯA hoàn thành kế tiếp trong tuyến để chuyển nhanh chỉ bằng 1 chạm.
  const curIdx = stops.findIndex(p => workIdentity(p) === workIdentity(matched));
  let nextStop = null;
  if (stops.length >= 2) {
    for (let step = 1; step <= stops.length; step++) {
      const cand = stops[(Math.max(0, curIdx) + step) % stops.length];
      if (cand && workIdentity(cand) !== workIdentity(matched) && !getPlaceCompletionInfo(cand, dateKey).done) {
        nextStop = cand;
        break;
      }
    }
  }
  if (nextStop) {
    pick(nextStop.lat, nextStop.lon, nextStop.name, true);
    point = { ...nextStop };
    localStorage.point = JSON.stringify(point);
    $('place').textContent = displayPlace(nextStop);
    if (typeof syncNativeQuickState === 'function') syncNativeQuickState();
    toast(`✓ Xong #${res.order} · Chuyển sang: ${nextStop.name}`);
  } else {
    toast(`🎉 Xong #${res.order}: ${matched.name} · Đã hết khách chưa xong!`);
  }
  refreshMapRouteBar();
}

// Đồng bộ điểm hiện tại và danh sách tuyến hôm nay (ưu tiên khách chưa xong, đúng thứ tự kéo thả) sang Android cho cửa sổ nổi.
function syncNativeQuickState() {
  if (!window.Android?.syncQuickState) return;
  try {
    const today = typeof todayWorkDate === 'function' ? todayWorkDate() : '';
    const saved = list('saved');
    const targetDate = libraryStates?.saved?.date || (saved.some(p => p.workDate === today) ? today : '');
    let routeSource;
    if (Array.isArray(window.lastActiveRoutePlaces) && window.lastActiveRoutePlaces.length) {
      routeSource = window.lastActiveRoutePlaces;
    } else {
      let base = targetDate ? saved.filter(p => p.workDate === targetDate) : saved;
      if (typeof applyCustomRouteOrder === 'function' && base.length >= 2) {
        const custom = applyCustomRouteOrder(base.map((place, index) => ({ place, index })), targetDate);
        if (custom) base = custom.map(r => r.place);
      }
      if (targetDate && typeof getPlaceCompletionInfo === 'function') {
        const uncompleted = base.filter(p => !getPlaceCompletionInfo(p, targetDate).done);
        if (uncompleted.length) base = uncompleted;
      }
      routeSource = base;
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

function readSystemHealth() {
  if (window.Android?.getSystemHealth) {
    try {
      const parsed = JSON.parse(Android.getSystemHealth());
      if (parsed && typeof parsed === 'object') return parsed;
    } catch (_) {}
  }
  return null;
}

function openSettings() {
  const mode = getLayoutMode();
  const modeText = mode === 'split' ? 'Gọn / Chia đôi' : mode === 'full' ? 'Đầy đủ' : 'Tự động';
  const autoDate = typeof isAutoWorkdayEnabled === 'function' ? isAutoWorkdayEnabled() : true;
  const today = typeof todayWorkDate === 'function' ? todayWorkDate() : '';
  const multiText = nativeWindowMode.multiWindow ? 'Đang bật chia đôi' : 'Chưa chia đôi';
  const verName = typeof appVersionInfo !== 'undefined' ? appVersionInfo.versionName : '1.6.5';
  const verCode = typeof appVersionInfo !== 'undefined' ? appVersionInfo.versionCode : 12;
  const hasNewUpdate = Boolean(typeof latestUpdateState !== 'undefined' && latestUpdateState?.ok && latestUpdateState.hasUpdate);

  // Kiểm tra sức khỏe hệ thống thực tế từ tầng Android để hiển thị bảng chẩn đoán 1 chạm.
  const health = readSystemHealth();
  const healthItems = health ? [
    { id: 'hcMock', label: 'Vị trí mô phỏng', ok: Boolean(health.mockLocation), action: 'mock' },
    { id: 'hcGps', label: 'Vị trí (GPS)', ok: Boolean(health.gpsEnabled), action: 'gps' },
    { id: 'hcFine', label: 'Quyền định vị', ok: Boolean(health.fineLocation), action: 'fine' },
    { id: 'hcOverlay', label: 'Cửa sổ nổi', ok: Boolean(health.overlay), action: 'overlay' },
    { id: 'hcBattery', label: 'Pin không hạn chế', ok: Boolean(health.batteryUnrestricted), action: 'battery' }
  ] : [];
  const okCount = healthItems.filter(x => x.ok).length;
  const missingCount = healthItems.length - okCount;

  const healthCardHtml = health ? `
    <div class="settings-health-card${missingCount === 0 ? ' all-ok' : ''}">
      <div class="settings-health-head">
        <span>${missingCount === 0 ? '✓ Sẵn sàng chạy ổn định' : `⚠ Cần kiểm tra ${missingCount} mục`}</span>
        <strong>${okCount}/${healthItems.length}</strong>
      </div>
      <div class="health-chips">
        ${healthItems.map(item => `
          <button type="button" class="health-chip${item.ok ? ' ok' : ' warn'}" data-health="${item.action}">
            <span>${item.ok ? '✓' : '!'}</span>${esc(item.label)}
          </button>
        `).join('')}
      </div>
    </div>
  ` : '';

  modal(`
    <h2>Thiết lập thông minh</h2>
    ${healthCardHtml}

    <div class="settings-group">
      <h3>Thu nhỏ dạng cửa sổ nổi</h3>
      <p class="settings-hint">Khi GPS đã chuyển sẵn sàng, đồng hồ sẽ tự đếm phút:giây trực tiếp trên cửa sổ nổi hoặc nút tròn.</p>
      <div class="settings-actions">
        <button type="button" id="settingsOverlayToggle" class="primary">${nativeWindowMode.overlayActive ? 'Đóng cửa sổ nổi đang bật' : 'Mở cửa sổ nổi điều khiển nhanh'}</button>
        <button type="button" id="settingsBubbleBtn" class="iconbutton" style="width:100%">♥ Thu thành nút tròn</button>
      </div>
    </div>

    <details class="settings-acc">
      <summary><span>Giao diện &amp; Chia đôi</span><small id="accLayoutSummary">${esc(modeText)}</small></summary>
      <div class="settings-acc-body">
        <p class="settings-hint">Trạng thái: <b>${esc(multiText)}</b>. Chọn chế độ gọn để dùng song song 2 ứng dụng dễ nhìn hơn.</p>
        <div class="mode-pills" role="radiogroup" aria-label="Chế độ giao diện">
          <button type="button" class="mode-pill${mode === 'auto' ? ' active' : ''}" data-mode="auto">Tự động</button>
          <button type="button" class="mode-pill${mode === 'split' ? ' active' : ''}" data-mode="split">Gọn / Chia đôi</button>
          <button type="button" class="mode-pill${mode === 'full' ? ' active' : ''}" data-mode="full">Đầy đủ</button>
        </div>
        <p class="settings-hint">Mẹo chia đôi Android: mở danh sách ứng dụng gần đây → chạm biểu tượng <b>Pinly</b> → chọn <b>Chia đôi màn hình</b>.</p>
      </div>
    </details>

    <details class="settings-acc">
      <summary><span>Ngày làm việc tự động</span><small id="accWorkdaySummary">${autoDate ? 'Đang bật' : 'Đang tắt'}</small></summary>
      <div class="settings-acc-body">
        <label class="settings-toggle">
          <input id="settingsAutoWorkday" type="checkbox"${autoDate ? ' checked' : ''}>
          <span>Tự động chọn đúng ngày hôm nay (<b>${esc(today)}</b>) theo thời gian thực khi mở danh sách Đã lưu.</span>
        </label>
      </div>
    </details>

    <details class="settings-acc">
      <summary><span>Chống nhảy về vị trí thật</span><small>${health?.batteryUnrestricted ? 'Đã tối ưu pin' : 'Khuyên bật'}</small></summary>
      <div class="settings-acc-body">
        <p class="settings-hint">Pinly tự phát tín hiệu 4 lần/giây và tự phục hồi khi đổi mạng. Bật 2 thiết lập sau để không bị Wi-Fi kéo về vị trí cũ:</p>
        <div class="settings-row-2">
          <button type="button" class="iconbutton" onclick="Android.requestIgnoreBatteryOptimization()">Tắt giới hạn pin</button>
          <button type="button" class="iconbutton" onclick="Android.openLocationSettings()">Cài đặt Vị trí</button>
        </div>
        <p class="settings-hint">Trong <b>Cài đặt Vị trí</b> → <i>Dịch vụ vị trí</i> → tắt <b>Độ chính xác vị trí của Google</b> và <b>Quét Wi-Fi / Bluetooth</b>.</p>
      </div>
    </details>

    <details class="settings-acc"${hasNewUpdate ? ' open' : ''}>
      <summary><span>Cập nhật trực tuyến &amp; Thông tin</span><small class="${hasNewUpdate ? 'acc-badge-new' : ''}">${hasNewUpdate ? 'Có bản mới!' : 'v' + esc(verName)}</small></summary>
      <div class="settings-acc-body">
        <p class="settings-hint">Phiên bản hiện tại: <b>Pinly v${esc(verName)}</b> (Mã ${esc(verCode)}).</p>
        <p id="settingsUpdateStatus" class="settings-hint">Tự động kiểm tra bản mới miễn phí từ GitHub Releases.</p>
        <div class="settings-actions">
          <button type="button" id="settingsInstallUpdateBtn" class="primary" hidden>⬇ Cập nhật ngay</button>
          <button type="button" id="settingsCheckUpdateBtn" class="iconbutton" style="width:100%">↻ Kiểm tra cập nhật</button>
        </div>
        <p class="settings-hint" style="margin-top:10px!important">Không root · Không quảng cáo · Không mua trong ứng dụng. Ứng dụng khác có thể nhận biết vị trí mô phỏng.</p>
        <div class="settings-row-2">
          <button type="button" class="iconbutton" onclick="setup('Chọn Pinly làm ứng dụng vị trí mô phỏng.')">Vị trí mô phỏng</button>
          <button type="button" class="iconbutton" onclick="help()">Hướng dẫn sử dụng</button>
        </div>
      </div>
    </details>
  `);

  // Hành động 1 chạm cho các chip sức khỏe hệ thống.
  document.querySelectorAll('.health-chip').forEach(chip => {
    chip.onclick = () => {
      const act = chip.dataset.health;
      if (act === 'mock') setup('Chọn Pinly làm ứng dụng vị trí mô phỏng trong Tùy chọn nhà phát triển.');
      else if (act === 'gps' && window.Android?.openLocationSettings) Android.openLocationSettings();
      else if (act === 'fine' && window.Android?.requestLocationPermission) Android.requestLocationPermission();
      else if (act === 'overlay') openPopupMode(false);
      else if (act === 'battery' && window.Android?.requestIgnoreBatteryOptimization) Android.requestIgnoreBatteryOptimization();
    };
  });

  document.querySelectorAll('.mode-pill').forEach(btn => {
    btn.onclick = () => {
      setLayoutMode(btn.dataset.mode);
      document.querySelectorAll('.mode-pill').forEach(b => b.classList.toggle('active', b === btn));
      const label = btn.dataset.mode === 'split' ? 'Gọn / Chia đôi' : btn.dataset.mode === 'full' ? 'Đầy đủ' : 'Tự động';
      if ($('accLayoutSummary')) $('accLayoutSummary').textContent = label;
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
    if ($('accWorkdaySummary')) $('accWorkdaySummary').textContent = e.target.checked ? 'Đang bật' : 'Đang tắt';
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
refreshMapRouteBar();
if (window.Android?.requestWindowMode) Android.requestWindowMode();
