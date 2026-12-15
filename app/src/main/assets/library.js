// Quản lý Đã lưu & Gần đây: tìm kiếm thông minh, kéo thả mượt mọi chế độ, tối ưu tuyến đường bộ (ưu tiên khách chưa xong) và theo dõi hoàn thành thủ công (✓) theo từng ngày.
const libraryStates = {
  saved: { query: '', sort: 'recent', date: '' },
  history: { query: '', sort: 'recent', date: '', subTab: 'remaining' }
};
const LIBRARY_BATCH_SIZE = 30;
try {
  const prefs = JSON.parse(localStorage.libraryPrefs || '{}');
  for (const key of ['saved', 'history']) {
    if (['recent', 'route', 'name', 'nameDesc'].includes(prefs[key]?.sort)) libraryStates[key].sort = prefs[key].sort;
  }
  if (['remaining', 'completed'].includes(prefs.history?.subTab)) {
    libraryStates.history.subTab = prefs.history.subTab;
  }
} catch (_) {}

let libraryTab = 'saved', librarySearchTimer, libraryUndo = null;
let libraryFilteredRows = [], libraryMountedCount = 0, libraryObserver = null;
let activeRouteMeta = {
  loading: false,
  realRoad: false,
  isCustom: false,
  totalMeters: 0,
  totalSeconds: 0,
  savedMeters: 0,
  savedPercent: 0,
  exactOptimal: false,
  geometry: null,
  vehicle: 'motorbike',
  objective: 'distance',
  startMode: 'auto',
  includeDone: false,
  excludedDoneCount: 0,
  limited: false,
  requestToken: 0
};
window.lastActiveRoutePlaces = null;

const libraryCache = {};
const librarySelectionCache = {};
const libraryCollator = new Intl.Collator('vi', { numeric: true, sensitivity: 'base' });

function normalizePlace(text) {
  return String(text).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'd').toLowerCase();
}
function collectionKey(tabName) { return tabName === 'saved' ? 'saved' : 'history'; }
function placeKey(place) { return workIdentity(place); }

function collectionRows(key) {
  const raw = localStorage.getItem(key) || '[]';
  if (libraryCache[key]?.raw === raw) return libraryCache[key].rows;
  const rows = list(key).map((place, index) => ({
    place, index,
    text: normalizePlace(`${place.code||''} ${place.workDate||''} ${place.name} ${place.lat} ${place.lon} ${place.lat.toFixed(5)} ${place.lon.toFixed(5)}`),
    search: typeof buildRowSearchIndex === 'function' ? buildRowSearchIndex(place) : null
  }));
  libraryCache[key] = { raw, rows };
  return rows;
}

function writeCollection(key, places) {
  try { localStorage.setItem(key, JSON.stringify(places)); return true; }
  catch (_) { toast('Bộ nhớ đã đầy. Hãy xóa bớt địa điểm; dữ liệu hiện có vẫn được giữ.'); return false; }
}

function record(key, place) {
  const places = list(key), old = places.find(p => placeKey(p) === placeKey(place));
  const next = [{ ...place, createdAt: old?.createdAt || Date.now(), updatedAt: Date.now() },
    ...places.filter(p => placeKey(p) !== placeKey(place))];
  const saved = writeCollection(key, key === 'history' ? next.slice(0, 1000) : next);
  if (saved && $('savedView').style.display === 'block' && collectionKey(libraryTab) === key) renderLibrary();
  return saved;
}

function openLibraryMenu() {
  const savedCount = list('saved').length;
  modal(`
    <h2>Quản lý dữ liệu Excel</h2>
    <p>Nhập thêm địa điểm từ bảng tính hoặc xuất danh sách đang lọc (hiện có <b>${savedCount}</b> địa điểm đã lưu).</p>
    <div class="settings-actions">
      <button type="button" class="primary" onclick="beginImport()">＋ Nhập từ Excel (.xlsx)</button>
      <button type="button" class="iconbutton" style="width:100%" onclick="exportExcel()">↗ Xuất ra Excel (.xlsx)</button>
    </div>
  `);
}

function renderLibraryHistoryChips() {
  const box = $('libraryChips');
  if (!box || typeof getSearchHistory !== 'function') return;
  const state = libraryStates[libraryTab];
  const history = getSearchHistory();
  box.replaceChildren();
  if (state.query.trim() || !history.length || libraryTab === 'history') {
    box.hidden = true;
    return;
  }
  const label = document.createElement('span');
  label.className = 'chip-label';
  label.textContent = 'Tìm nhanh:';
  box.append(label);
  for (const term of history) {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'search-chip';
    chip.textContent = term;
    chip.onclick = () => {
      state.query = term;
      $('libraryQuery').value = term;
      renderLibrary();
    };
    box.append(chip);
  }
  box.hidden = false;
}

// Xác định ngày mặc định khi mở tab Gần đây (tiến độ ngày): ưu tiên ngày đang chọn ở Đã lưu -> Hôm nay -> Ngày gần nhất có dữ liệu.
function resolveDefaultProgressDate() {
  const today = typeof todayWorkDate === 'function' ? todayWorkDate() : '';
  const dates = typeof getAllProgressDates === 'function' ? getAllProgressDates() : [];
  if (libraryStates.history.date && dates.includes(libraryStates.history.date)) return libraryStates.history.date;
  if (libraryStates.saved.date && dates.includes(libraryStates.saved.date)) return libraryStates.saved.date;
  if (today && dates.includes(today)) return today;
  return dates[dates.length - 1] || today;
}

function tab(t) {
  clearTimeout(librarySearchTimer);
  if (libraryObserver) { libraryObserver.disconnect(); libraryObserver = null; }
  document.body.classList.remove('tab-map', 'tab-saved', 'tab-history');
  document.body.classList.add('tab-' + t);
  const suggest = $('globalSearchSuggest');
  if (suggest) suggest.hidden = true;

  $('explore').style.display = t === 'map' ? 'flex' : 'none';
  $('savedView').style.display = t === 'map' ? 'none' : 'block';
  ['Map', 'Saved', 'History'].forEach(x => $('nav' + x).classList.toggle('selected', x.toLowerCase() === t));
  if ($('headerTitle')) $('headerTitle').textContent = t === 'saved' ? 'Đã lưu' : 'Tiến độ ngày';
  if ($('headerMenuBtn')) $('headerMenuBtn').style.display = t === 'saved' ? 'grid' : 'none';

  if (t === 'map') {
    setTimeout(() => map.invalidateSize(), 60);
    window.scrollTo(0, 0);
    return;
  }

  libraryTab = t;
  const state = libraryStates[t];
  if (t === 'saved' && typeof syncAutoWorkday === 'function') syncAutoWorkday(false);
  if (t === 'history') {
    state.date = resolveDefaultProgressDate();
    if (!['remaining', 'completed'].includes(state.subTab)) state.subTab = 'remaining';
  }

  if (t === 'history') {
    const today = typeof todayWorkDate === 'function' ? todayWorkDate() : '';
    const dates = typeof getAllProgressDates === 'function' ? getAllProgressDates() : [];
    const optionsHtml = dates.map(d => {
      const label = d === today ? `${d} · Hôm nay` : d;
      return `<option value="${esc(d)}">${esc(label)}</option>`;
    }).join('');

    $('savedView').innerHTML = `
      <div class="library-search">
        <span aria-hidden="true">⌕</span>
        <input id="libraryQuery" type="search" enterkeyhint="search" placeholder="Tìm khách trong ngày đang chọn…" aria-label="Tìm trong tiến độ ngày" maxlength="200">
        <button id="clearLibraryQuery" aria-label="Xóa từ khóa">×</button>
      </div>
      <div class="filter-chips-bar">
        <select id="progressDateSelect" class="filter-chip-select active-chip" aria-label="Chọn ngày theo dõi">${optionsHtml}</select>
        <button id="progressTodayBtn" type="button" class="filter-chip-btn" hidden>Hôm nay</button>
        <button id="progressResetDayBtn" type="button" class="filter-chip-reset" hidden>↺ Làm mới ngày</button>
        <span id="libraryCount" class="filter-chip-count" role="status" aria-live="polite"></span>
      </div>
      <div id="dailyProgressBar" class="daily-progress-card" hidden></div>
      <div class="progress-subtabs" role="tablist" aria-label="Phân loại tiến độ ngày">
        <button type="button" id="subTabRemaining" class="progress-subtab${state.subTab === 'remaining' ? ' active' : ''}" role="tab">Chưa xong (0)</button>
        <button type="button" id="subTabCompleted" class="progress-subtab${state.subTab === 'completed' ? ' active' : ''}" role="tab">Đã làm theo thứ tự (0)</button>
      </div>
      <div id="libraryUndo" class="library-undo" hidden></div>
      <div id="libraryItems"></div>
      <div id="librarySentinel" class="library-sentinel" hidden></div>
    `;

    $('progressDateSelect').value = state.date;
    $('progressDateSelect').onchange = () => {
      state.date = $('progressDateSelect').value;
      renderLibrary();
    };
    $('progressTodayBtn').onclick = () => {
      if (!today) return;
      state.date = today;
      $('progressDateSelect').value = today;
      renderLibrary();
    };
    $('progressResetDayBtn').onclick = () => confirmResetDayProgress(state.date);
    $('subTabRemaining').onclick = () => {
      state.subTab = 'remaining';
      saveLibraryPrefs();
      renderLibrary();
    };
    $('subTabCompleted').onclick = () => {
      state.subTab = 'completed';
      saveLibraryPrefs();
      renderLibrary();
    };
    $('libraryQuery').value = state.query;
    $('libraryQuery').addEventListener('input', event => {
      state.query = event.target.value;
      clearTimeout(librarySearchTimer);
      if (!event.isComposing) librarySearchTimer = setTimeout(() => renderLibrary(), 120);
    });
    $('libraryQuery').addEventListener('compositionend', () => {
      clearTimeout(librarySearchTimer);
      librarySearchTimer = setTimeout(() => renderLibrary(), 120);
    });
    $('clearLibraryQuery').onclick = clearLibrarySearch;
    renderLibrary();
    $('savedView').scrollTop = 0;
    return;
  }

  // Tab Đã lưu (saved)
  $('savedView').innerHTML = `
    <div class="library-search">
      <span aria-hidden="true">⌕</span>
      <input id="libraryQuery" type="search" enterkeyhint="search" placeholder="Tìm tên nhà thuốc, mã, viết tắt (nt...), tọa độ…" aria-label="Tìm trong địa điểm đã lưu" maxlength="200">
      <button id="clearLibraryQuery" aria-label="Xóa từ khóa">×</button>
    </div>
    <div id="libraryChips" class="search-chips" hidden></div>
    <div class="filter-chips-bar">
      <select id="libraryDate" class="filter-chip-select" aria-label="Ngày làm việc"></select>
      <button id="todayQuickBtn" type="button" class="filter-chip-btn" hidden>Hôm nay</button>
      <button id="routeQuickBtn" type="button" class="filter-chip-route">🧭 Gợi ý tuyến</button>
      <select id="librarySort" class="filter-chip-select" aria-label="Sắp xếp">
        <option value="recent">Thứ tự của tôi</option>
        <option value="route">Tuyến tối ưu</option>
        <option value="name">Tên A → Z</option>
        <option value="nameDesc">Tên Z → A</option>
      </select>
      <span id="libraryCount" class="filter-chip-count" role="status" aria-live="polite"></span>
    </div>
    <div id="dailyProgressBar" class="daily-progress-card" hidden></div>
    <div id="routeSummaryBar" class="route-summary-bar" hidden></div>
    <div id="todayBanner" class="today-banner" hidden></div>
    <div id="libraryUndo" class="library-undo" hidden></div>
    <div id="libraryItems"></div>
    <div id="librarySentinel" class="library-sentinel" hidden></div>
  `;

  const today = typeof todayWorkDate === 'function' ? todayWorkDate() : '';
  const { dates, counts } = typeof savedWorkDates === 'function' ? savedWorkDates() : { dates: [], counts: new Map() };
  const totalSaved = list('saved').length;
  const hasToday = Boolean(today && dates.includes(today));
  $('libraryDate').innerHTML =
    `<option value="">Tất cả (${totalSaved})</option>` +
    dates.map(d => {
      const count = counts.get(d) || 0;
      const label = d === today ? `${d} · Hôm nay (${count})` : `${d} (${count})`;
      return `<option value="${esc(d)}">${esc(label)}</option>`;
    }).join('');
  if (state.date && !dates.includes(state.date)) state.date = '';
  $('libraryDate').value = state.date || '';

  const updateTodayControls = () => {
    const btn = $('todayQuickBtn');
    const banner = $('todayBanner');
    const select = $('libraryDate');
    if (!btn || !banner || !select) return;
    const isViewingToday = hasToday && state.date === today;
    select.classList.toggle('active-chip', Boolean(state.date));
    btn.hidden = !hasToday || isViewingToday;
    if (!hasToday && dates.length && !state.date) {
      banner.textContent = `Hôm nay (${today}) chưa có tuyến — đang hiển thị tất cả các ngày.`;
      banner.hidden = false;
    } else {
      banner.hidden = true;
    }
  };
  updateTodayControls();

  $('libraryDate').onchange = () => {
    userPickedDateManually = true;
    state.date = $('libraryDate').value;
    updateTodayControls();
    renderLibrary();
    if (typeof syncNativeQuickState === 'function') syncNativeQuickState();
  };
  $('todayQuickBtn').onclick = () => {
    if (!hasToday) return;
    userPickedDateManually = false;
    state.date = today;
    $('libraryDate').value = today;
    updateTodayControls();
    renderLibrary();
    if (typeof syncNativeQuickState === 'function') syncNativeQuickState();
  };
  const routeBtn = $('routeQuickBtn');
  if (routeBtn) {
    routeBtn.classList.toggle('active', state.sort === 'route');
    routeBtn.onclick = () => {
      state.sort = state.sort === 'route' ? 'recent' : 'route';
      $('librarySort').value = state.sort;
      routeBtn.classList.toggle('active', state.sort === 'route');
      saveLibraryPrefs();
      renderLibrary();
      if (typeof syncNativeQuickState === 'function') syncNativeQuickState();
    };
  }

  $('libraryQuery').value = state.query;
  $('librarySort').value = state.sort;
  $('libraryQuery').addEventListener('input', event => {
    state.query = event.target.value;
    clearTimeout(librarySearchTimer);
    if (!event.isComposing) librarySearchTimer = setTimeout(() => renderLibrary(), 120);
  });
  $('libraryQuery').addEventListener('compositionend', () => {
    clearTimeout(librarySearchTimer);
    librarySearchTimer = setTimeout(() => renderLibrary(), 120);
  });
  $('libraryQuery').addEventListener('keydown', event => {
    if (event.key === 'Enter' && state.query.trim().length >= 2 && typeof pushSearchHistory === 'function') {
      pushSearchHistory(state.query.trim());
    }
  });
  $('clearLibraryQuery').onclick = clearLibrarySearch;
  $('librarySort').onchange = () => {
    state.sort = $('librarySort').value;
    if ($('routeQuickBtn')) $('routeQuickBtn').classList.toggle('active', state.sort === 'route');
    saveLibraryPrefs();
    renderLibrary();
    if (typeof syncNativeQuickState === 'function') syncNativeQuickState();
  };

  renderLibrary();
  $('savedView').scrollTop = 0;
}

function saveLibraryPrefs() {
  try { localStorage.libraryPrefs = JSON.stringify(libraryStates); } catch (_) {}
}

function clearLibrarySearch() {
  clearTimeout(librarySearchTimer);
  libraryStates[libraryTab].query = '';
  $('libraryQuery').value = '';
  renderLibrary();
  $('libraryQuery').focus();
}

function clearAllLibraryFilters() {
  clearTimeout(librarySearchTimer);
  libraryStates[libraryTab].query = '';
  if (libraryTab === 'saved') {
    libraryStates.saved.date = '';
    userPickedDateManually = true;
    if ($('libraryDate')) {
      $('libraryDate').value = '';
      $('libraryDate').classList.remove('active-chip');
    }
  }
  if ($('libraryQuery')) $('libraryQuery').value = '';
  renderLibrary();
}

function confirmResetDayProgress(dateStr) {
  if (!dateStr) return;
  const doneCount = typeof getDayCompletedEntries === 'function' ? getDayCompletedEntries(dateStr).length : 0;
  if (!doneCount) { toast('Ngày này chưa có mục nào được đánh dấu hoàn thành.'); return; }
  modal(`
    <h2>Làm mới tiến độ ngày?</h2>
    <p>Toàn bộ <b>${doneCount} dấu hoàn thành (✓)</b> của ngày <b>${esc(dateStr)}</b> sẽ được đặt lại về Chưa xong để bạn làm lại từ đầu. Danh sách khách hàng đã lưu không bị xóa.</p>
    <button type="button" id="confirmResetProgressBtn" class="primary">Đặt lại tiến độ ngày</button>
  `);
  $('confirmResetProgressBtn').onclick = () => {
    clearDayCompleted(dateStr);
    $('dialog').close();
    toast(`Đã làm mới tiến độ ngày ${dateStr}.`);
    renderLibrary();
  };
}

function renderDailyProgressBar(dateStr, totalCount, doneCount, showDragHint = false) {
  const bar = $('dailyProgressBar');
  if (!bar) return;
  if (!dateStr || totalCount <= 0) {
    bar.hidden = true;
    return;
  }
  const remain = Math.max(0, totalCount - doneCount);
  const pct = Math.min(100, Math.round((doneCount / totalCount) * 100));
  const customSaved = libraryTab === 'saved' && libraryStates.saved.sort !== 'route' && typeof getCustomRouteOrder === 'function' && Boolean(getCustomRouteOrder(dateStr));
  bar.innerHTML = `
    <div class="daily-progress-top">
      <span>Mục tiêu <b>${esc(dateStr)}</b>: <b>${doneCount}/${totalCount}</b> xong · Còn <b>${remain}</b></span>
      <span class="daily-progress-pct">${pct}%</span>
    </div>
    <div class="daily-progress-track"><div class="daily-progress-fill" style="width:${pct}%"></div></div>
    ${showDragHint ? `<div class="daily-progress-sub"><span>Giữ <b>⋮⋮</b> kéo thả hoặc chạm nhẹ để đổi thứ tự · Tích <b>✓</b> thủ công khi xong</span>${customSaved ? '<button type="button" id="resetCustomOrderBtn" class="mini-link-btn">Mặc định</button>' : ''}</div>` : ''}
  `;
  bar.hidden = false;
  const resetOrderBtn = $('resetCustomOrderBtn');
  if (resetOrderBtn) {
    resetOrderBtn.onclick = () => {
      if (typeof clearCustomRouteOrder === 'function') clearCustomRouteOrder(dateStr);
      toast('Đã khôi phục thứ tự mặc định.');
      renderLibrary();
      if (typeof syncNativeQuickState === 'function') syncNativeQuickState();
    };
  }
}

function renderRouteSummaryBar() {
  const routeBar = $('routeSummaryBar');
  if (!routeBar) return;
  const state = libraryStates[libraryTab];
  const isRouteMode = libraryTab === 'saved' && state.sort === 'route';
  if (!isRouteMode || libraryFilteredRows.length < 1) {
    routeBar.hidden = true;
    return;
  }

  const vehicle = typeof getRouteVehicle === 'function' ? getRouteVehicle() : 'motorbike';
  const objective = typeof getRouteObjective === 'function' ? getRouteObjective() : 'distance';
  const startMode = typeof getRouteStartMode === 'function' ? getRouteStartMode() : 'auto';
  const includeDone = typeof getRouteIncludeDone === 'function' ? getRouteIncludeDone() : false;
  const activeCount = libraryFilteredRows.filter(r => r.routeOrder).length;
  const distText = typeof formatDistance === 'function' ? formatDistance(activeRouteMeta.totalMeters) : '';
  const durText = activeRouteMeta.totalSeconds > 0 && typeof formatDuration === 'function' ? ` · ~${formatDuration(activeRouteMeta.totalSeconds)}` : '';
  const savedBadge = (!activeRouteMeta.loading && activeRouteMeta.realRoad && !activeRouteMeta.isCustom && activeRouteMeta.savedMeters >= 80 && activeRouteMeta.savedPercent >= 2)
    ? `<span class="route-saved-badge">Tiết kiệm ${esc(formatDistance(activeRouteMeta.savedMeters))} (-${activeRouteMeta.savedPercent}%)</span>`
    : '';

  let statusLine = '';
  if (activeCount < 2) {
    statusLine = activeCount === 1
      ? 'Chỉ còn 1 điểm chưa xong trong ngày — đã sẵn sàng đi thẳng.'
      : 'Tất cả khách hàng trong ngày đã hoàn thành ✓';
  } else if (activeRouteMeta.loading) {
    statusLine = `Đang tối ưu quãng đường (${vehicle === 'car' ? 'Ô tô' : 'Xe máy'}) cho ${activeCount} điểm…`;
  } else if (activeRouteMeta.realRoad) {
    const label = activeRouteMeta.isCustom
      ? 'Lịch trình bạn tự sắp'
      : (activeRouteMeta.exactOptimal ? 'Quãng đường tối ưu tuyệt đối 100%' : 'Quãng đường tối ưu chuyên sâu');
    statusLine = `${label} · ${activeCount} điểm · <b>${esc(distText)}</b>${esc(durText)}`;
  } else if (activeRouteMeta.limited) {
    statusLine = `Ước lượng (${activeCount} điểm, tối đa 60 điểm đường bộ) · ~<b>${esc(distText)}</b>`;
  } else {
    statusLine = `Ngoại tuyến (ước lượng tối ưu) · ${activeCount} điểm · ~<b>${esc(distText)}</b>`;
  }

  const excludedNote = (!includeDone && activeRouteMeta.excludedDoneCount > 0)
    ? ` · Đã loại trừ ${activeRouteMeta.excludedDoneCount} khách xong`
    : '';

  routeBar.innerHTML = `
    <div class="route-summary-top">
      <span class="route-summary-info">${statusLine}${esc(excludedNote)}</span>
      ${savedBadge}
    </div>
    <div class="route-summary-actions">
      <div class="vehicle-toggle" role="group" aria-label="Phương tiện di chuyển">
        <button type="button" id="vehMotorbike" class="veh-btn${vehicle === 'motorbike' ? ' active' : ''}">🏍 Xe máy</button>
        <button type="button" id="vehCar" class="veh-btn${vehicle === 'car' ? ' active' : ''}">🚗 Ô tô</button>
      </div>
      <div class="vehicle-toggle" role="group" aria-label="Mục tiêu tối ưu">
        <button type="button" id="objDistance" class="veh-btn${objective === 'distance' ? ' active' : ''}">📏 Ngắn nhất</button>
        <button type="button" id="objDuration" class="veh-btn${objective === 'duration' ? ' active' : ''}">⏱ Nhanh nhất</button>
      </div>
    </div>
    <div class="route-summary-actions">
      <button type="button" id="startModeBtn" class="route-sub-btn${startMode === 'pin' ? ' active' : ''}">${startMode === 'pin' ? '📍 Từ ghim hiện tại' : '✨ Đầu tuyến ngắn nhất'}</button>
      <button type="button" id="includeDoneBtn" class="route-sub-btn${!includeDone ? ' active' : ''}">${includeDone ? 'Gồm cả đã xong' : '✓ Chỉ chưa xong'}</button>
      ${activeRouteMeta.isCustom || (!activeRouteMeta.realRoad && !activeRouteMeta.loading && activeCount >= 2) ? '<button type="button" id="reoptimizeRouteBtn" class="route-sub-btn">↺ Tối ưu lại</button>' : ''}
      ${activeCount >= 2 ? '<button type="button" id="showRouteMapBtn" class="route-map-btn">Xem bản đồ</button>' : ''}
    </div>
    <div class="route-drag-hint">Giữ tay cầm <b>⋮⋮</b> kéo thả (hoặc chạm nhẹ để chỉnh từng bậc) · Chấm xanh: điểm đầu, chấm đỏ: điểm cuối.</div>
  `;
  routeBar.hidden = false;

  $('vehMotorbike').onclick = () => {
    if (getRouteVehicle() === 'motorbike') return;
    setRouteVehicle('motorbike');
    renderLibrary();
  };
  $('vehCar').onclick = () => {
    if (getRouteVehicle() === 'car') return;
    setRouteVehicle('car');
    renderLibrary();
  };
  $('objDistance').onclick = () => {
    if (getRouteObjective() === 'distance') return;
    setRouteObjective('distance');
    if (typeof clearCustomRouteOrder === 'function') clearCustomRouteOrder(state.date);
    renderLibrary();
  };
  $('objDuration').onclick = () => {
    if (getRouteObjective() === 'duration') return;
    setRouteObjective('duration');
    if (typeof clearCustomRouteOrder === 'function') clearCustomRouteOrder(state.date);
    renderLibrary();
  };
  $('startModeBtn').onclick = () => {
    const next = getRouteStartMode() === 'pin' ? 'auto' : 'pin';
    setRouteStartMode(next);
    if (typeof clearCustomRouteOrder === 'function') clearCustomRouteOrder(state.date);
    toast(next === 'pin' ? 'Xuất phát từ điểm gần ghim hiện tại trên bản đồ.' : 'Tự động chọn đầu tuyến có tổng quãng đường ngắn nhất.');
    renderLibrary();
  };
  $('includeDoneBtn').onclick = () => {
    const next = !getRouteIncludeDone();
    setRouteIncludeDone(next);
    if (typeof clearCustomRouteOrder === 'function') clearCustomRouteOrder(state.date);
    toast(next ? 'Đang tối ưu cho toàn bộ danh sách (kể cả đã xong).' : 'Chỉ tối ưu quãng đường cho các khách chưa hoàn thành.');
    renderLibrary();
  };
  const reoptBtn = $('reoptimizeRouteBtn');
  if (reoptBtn) {
    reoptBtn.onclick = () => {
      if (typeof clearCustomRouteOrder === 'function') clearCustomRouteOrder(state.date);
      toast('Đang giải lại lộ trình ngắn nhất trên ma trận đường bộ…');
      renderLibrary();
    };
  }
  const mapBtn = $('showRouteMapBtn');
  if (mapBtn) {
    mapBtn.onclick = () => {
      const dateLabel = state.date ? `Ngày ${state.date}` : 'Tuyến lọc';
      const activeRows = libraryFilteredRows.filter(r => r.routeOrder);
      if (typeof showRouteOnMap === 'function' && activeRows.length) {
        showRouteOnMap(
          activeRows,
          activeRouteMeta.totalMeters,
          activeRouteMeta.totalSeconds,
          activeRouteMeta.geometry,
          dateLabel,
          activeRouteMeta.realRoad,
          vehicle
        );
      }
    };
  }
}

// Hộp thoại dịch chuyển nhanh 1 chạm khi người dùng chạm nhẹ vào tay cầm ⋮⋮ (phụ trợ chính xác cho kéo thả).
function openQuickMoveDialog(placeId) {
  const idx = libraryFilteredRows.findIndex(r => workIdentity(r.place) === placeId);
  if (idx < 0 || libraryFilteredRows.length < 2) return;
  const target = libraryFilteredRows[idx].place;
  const total = libraryFilteredRows.length;
  modal(`
    <h2>Đổi thứ tự khách hàng</h2>
    <p><b>#${idx + 1} / ${total} · ${esc(target.name)}</b></p>
    <div class="coord-quick-row">
      <button type="button" id="moveUpBtn" class="iconbutton"${idx === 0 ? ' disabled' : ''}>▲ Lên 1 bậc</button>
      <button type="button" id="moveDownBtn" class="iconbutton"${idx === total - 1 ? ' disabled' : ''}>▼ Xuống 1 bậc</button>
    </div>
    <div class="coord-quick-row">
      <button type="button" id="moveTopBtn" class="iconbutton"${idx === 0 ? ' disabled' : ''}>⤒ Đưa lên đầu</button>
      <button type="button" id="moveBottomBtn" class="iconbutton"${idx === total - 1 ? ' disabled' : ''}>⤓ Đưa xuống cuối</button>
    </div>
  `);
  const applyMove = newIndex => {
    if (newIndex < 0 || newIndex >= total || newIndex === idx) return;
    const next = [...libraryFilteredRows];
    const [moved] = next.splice(idx, 1);
    next.splice(newIndex, 0, moved);
    $('dialog').close();
    commitReorderedRows(next);
  };
  $('moveUpBtn').onclick = () => applyMove(idx - 1);
  $('moveDownBtn').onclick = () => applyMove(idx + 1);
  $('moveTopBtn').onclick = () => applyMove(0);
  $('moveBottomBtn').onclick = () => applyMove(total - 1);
}

// Lưu thứ tự mới sau khi kéo thả hoặc dịch chuyển bậc ở bất kỳ chế độ nào trong Đã lưu.
function commitReorderedRows(reordered) {
  const state = libraryStates.saved;
  const ids = reordered.map(r => workIdentity(r.place));
  if (typeof saveCustomRouteOrder === 'function') {
    saveCustomRouteOrder(state.date, ids);
  }
  if (state.sort === 'route') {
    const includeDone = typeof getRouteIncludeDone === 'function' ? getRouteIncludeDone() : false;
    const activeRows = [];
    const doneRows = [];
    for (const r of reordered) {
      const done = typeof getPlaceCompletionInfo === 'function' && getPlaceCompletionInfo(r.place, state.date).done;
      if (!includeDone && done) doneRows.push({ ...r, routeOrder: 0, legMeters: 0, legSeconds: 0 });
      else activeRows.push(r);
    }
    const numberedActive = activeRows.map((r, i) => ({ ...r, routeOrder: i + 1 }));
    libraryFilteredRows = [...numberedActive, ...doneRows];
    window.lastActiveRoutePlaces = numberedActive.map(r => r.place);
    if (typeof syncNativeQuickState === 'function') syncNativeQuickState();
    paintCurrentRows();
    if (numberedActive.length >= 2) {
      toast('Đã lưu thứ tự · Đang tính lại quãng đường thực tế…');
      recomputeRealRoadForCurrentRows(numberedActive, 'route', true, doneRows);
    } else {
      toast('Đã lưu thứ tự danh sách.');
    }
    return;
  }

  // Nếu đang ở A-Z hoặc Z-A mà người dùng kéo thả, chuyển sang "Thứ tự của tôi" để giữ ngay thứ tự vừa sắp.
  if (state.sort !== 'recent') {
    state.sort = 'recent';
    if ($('librarySort')) $('librarySort').value = 'recent';
    saveLibraryPrefs();
  }
  libraryFilteredRows = reordered;
  window.lastActiveRoutePlaces = reordered.map(r => r.place);
  if (typeof syncNativeQuickState === 'function') syncNativeQuickState();
  paintCurrentRows();
  toast('Đã lưu thứ tự sắp xếp cho danh sách.');
}

// Tạo thẻ địa điểm gọn 2 dòng: hỗ trợ nút tích ✓ thủ công, tay cầm kéo thả mượt, sửa/xóa và vuốt xóa.
function createPlaceCard(rowObj, key, trimmedQuery, showDateTag, draggable, options = {}) {
  const { place, index } = rowObj;
  const activeDate = options.activeDate || '';
  const completion = typeof getPlaceCompletionInfo === 'function'
    ? getPlaceCompletionInfo(place, activeDate)
    : { done: false, order: 0, completedAt: 0 };
  const isDone = Boolean(completion.done);

  const wrap = document.createElement('div');
  wrap.className = 'place-swipe-wrap' + (isDone && !options.isCompletedList ? ' place-done' : '');
  wrap.dataset.placeId = workIdentity(place);

  const swipeBg = document.createElement('button');
  swipeBg.type = 'button';
  swipeBg.className = 'place-swipe-delete';
  swipeBg.textContent = 'Xóa';
  swipeBg.setAttribute('aria-label', `Xóa ${place.name}`);
  swipeBg.onclick = () => confirmRemovePlace(key, place);

  const card = document.createElement('div');
  card.className = 'place-card';

  if (draggable) {
    const handle = document.createElement('div');
    handle.className = 'drag-handle';
    handle.textContent = '⋮⋮';
    handle.setAttribute('aria-label', 'Giữ kéo thả hoặc chạm để đổi thứ tự');
    handle.title = 'Giữ kéo thả hoặc chạm nhẹ để đổi thứ tự';
    attachDragReorder(handle, wrap);
    card.append(handle);
  }

  // Nút tích hoàn thành thủ công ✓ (không tự động tích).
  const checkBtn = document.createElement('button');
  checkBtn.type = 'button';
  checkBtn.className = 'place-check-btn' + (isDone ? ' checked' : '');
  checkBtn.textContent = isDone ? '✓' : '';
  checkBtn.setAttribute('aria-label', isDone ? `Bỏ hoàn thành ${place.name}` : `Đánh dấu đã xong ${place.name}`);
  checkBtn.title = isDone ? 'Bấm để bỏ đánh dấu hoàn thành' : 'Đánh dấu hoàn thành';
  checkBtn.onclick = e => {
    e.stopPropagation();
    if (typeof togglePlaceCompleted !== 'function') return;
    const res = togglePlaceCompleted(place, activeDate);
    toast(res.done ? `✓ Đã hoàn thành #${res.order}: ${place.name}` : `Đã bỏ đánh dấu: ${place.name}`);
    renderLibrary();
  };
  card.append(checkBtn);

  const main = document.createElement('div');
  main.className = 'place-main';
  main.setAttribute('role', 'button');
  main.tabIndex = 0;
  main.onclick = () => {
    if (card.dataset.swiped === '1') {
      card.style.transform = '';
      card.dataset.swiped = '0';
      return;
    }
    if (trimmedQuery.length >= 2 && typeof pushSearchHistory === 'function') pushSearchHistory(trimmedQuery);
    openPlaceDirect(place);
  };
  main.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); main.onclick(); } };

  // Dòng 1: Thứ tự (tuyến hoặc thứ tự đã làm việc trong ngày) + Tên nhà thuốc in đậm.
  const line1 = document.createElement('div');
  line1.className = 'place-line-1';
  if (options.completedOrder) {
    const doneOrderBadge = document.createElement('span');
    doneOrderBadge.className = 'done-order-badge';
    doneOrderBadge.textContent = `#${options.completedOrder}`;
    line1.append(doneOrderBadge);
  } else if (rowObj.routeOrder) {
    const orderBadge = document.createElement('span');
    orderBadge.className = 'route-order-badge';
    orderBadge.textContent = String(rowObj.routeOrder);
    line1.append(orderBadge);
  }

  const nameEl = document.createElement('strong');
  if (trimmedQuery && typeof renderHighlightedText === 'function') {
    renderHighlightedText(nameEl, place.name, trimmedQuery);
  } else {
    nameEl.textContent = place.name;
  }
  line1.append(nameEl);

  // Dòng 2: Tọa độ + Khoảng cách chặng + Thẻ trạng thái đã xong (#lượt · giờ) + Mã KH + Ngày.
  const line2 = document.createElement('div');
  line2.className = 'place-line-2';
  const coordsEl = document.createElement('span');
  coordsEl.className = 'place-coords';
  coordsEl.textContent = `${place.lat.toFixed(5)}, ${place.lon.toFixed(5)}`;
  line2.append(coordsEl);

  if (isDone) {
    const doneTag = document.createElement('span');
    doneTag.className = 'place-done-tag';
    const hm = typeof formatTimeHM === 'function' ? formatTimeHM(completion.completedAt) : '';
    doneTag.textContent = `✓ #${completion.order}${hm ? ' · ' + hm : ''}`;
    line2.append(doneTag);
  } else if (rowObj.routeOrder && typeof formatDistance === 'function') {
    const legBadge = document.createElement('span');
    legBadge.className = 'route-leg-tag';
    if (rowObj.routeOrder === 1) {
      legBadge.textContent = 'Điểm đầu';
    } else {
      const durPart = rowObj.legSeconds > 0 && typeof formatShortDuration === 'function' ? ` · ${formatShortDuration(rowObj.legSeconds)}` : '';
      legBadge.textContent = `+${formatDistance(rowObj.legMeters)}${durPart}`;
    }
    line2.append(legBadge);
  }

  if (place.code) {
    const codeBadge = document.createElement('span');
    codeBadge.className = 'place-code-tag';
    if (trimmedQuery && typeof renderHighlightedText === 'function') {
      renderHighlightedText(codeBadge, place.code, trimmedQuery);
    } else {
      codeBadge.textContent = place.code;
    }
    line2.append(codeBadge);
  }

  if (showDateTag && place.workDate) {
    const dateBadge = document.createElement('span');
    dateBadge.className = 'place-date-tag';
    dateBadge.textContent = place.workDate;
    line2.append(dateBadge);
  }

  main.append(line1, line2);

  const actionsCol = document.createElement('div');
  actionsCol.className = 'place-actions-col';
  if (options.isCompletedList) {
    const redoBtn = document.createElement('button');
    redoBtn.type = 'button';
    redoBtn.className = 'place-redo-btn';
    redoBtn.textContent = '↻ Làm lại';
    redoBtn.setAttribute('aria-label', 'Mở lại ' + place.name);
    redoBtn.onclick = e => {
      e.stopPropagation();
      openPlaceDirect(place);
      toast(`Đã mở lại điểm #${options.completedOrder}: ${place.name}`);
    };
    actionsCol.append(redoBtn);
  } else {
    if (key === 'saved') {
      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'place-act-btn place-edit-btn';
      editBtn.textContent = '✎';
      editBtn.setAttribute('aria-label', 'Sửa ' + displayPlace(place));
      editBtn.onclick = e => { e.stopPropagation(); editPlace(place); };
      actionsCol.append(editBtn);
    }
    if (!options.hideDelete) {
      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'place-act-btn place-del-btn';
      delBtn.textContent = '×';
      delBtn.setAttribute('aria-label', 'Xóa ' + place.name);
      delBtn.onclick = e => { e.stopPropagation(); confirmRemovePlace(key, place); };
      actionsCol.append(delBtn);
    }
  }

  card.append(main, actionsCol);
  if (!options.hideDelete && !options.isCompletedList) {
    attachSwipeToDelete(card, () => confirmRemovePlace(key, place));
    wrap.append(swipeBg, card);
  } else {
    wrap.append(card);
  }
  return wrap;
}

// Kéo thả mượt bằng Floating Transform (KHÔNG đổi DOM giữa lúc đang kéo -> triệt tiêu lỗi pointercancel trên Android WebView).
function attachDragReorder(handle, wrap) {
  let activeDrag = false;
  let startY = 0;
  let lastClientY = 0;
  let moved = false;
  let itemsList = [];
  let itemCenters = [];
  let fromIndex = -1;
  let targetIndex = -1;
  let cardStep = 64;
  let scrollRaf = 0;

  const stopAutoScroll = () => {
    if (scrollRaf) { cancelAnimationFrame(scrollRaf); scrollRaf = 0; }
  };

  const updateTransforms = clientY => {
    lastClientY = clientY;
    const scroller = $('savedView');
    const dy = clientY - startY;
    wrap.style.transform = `translate3d(0, ${dy}px, 0) scale(1.015)`;

    // Tính vị trí đích dựa trên tâm thực tế của các thẻ hiện có trong danh sách.
    const draggedCenter = itemCenters[fromIndex] + dy;
    let nextTarget = fromIndex;
    for (let i = 0; i < itemCenters.length; i++) {
      if (i === fromIndex) continue;
      if (i < fromIndex && draggedCenter < itemCenters[i]) {
        nextTarget = Math.min(nextTarget, i);
      } else if (i > fromIndex && draggedCenter > itemCenters[i]) {
        nextTarget = Math.max(nextTarget, i);
      }
    }
    targetIndex = nextTarget;

    // Trượt né nhẹ các thẻ nằm giữa vị trí cũ và vị trí đích để người dùng thấy rõ chỗ thả.
    for (let i = 0; i < itemsList.length; i++) {
      if (i === fromIndex) continue;
      let shift = 0;
      if (fromIndex < targetIndex && i > fromIndex && i <= targetIndex) shift = -cardStep;
      else if (fromIndex > targetIndex && i >= targetIndex && i < fromIndex) shift = cardStep;
      itemsList[i].style.transform = shift ? `translate3d(0, ${shift}px, 0)` : '';
    }

    // Tự cuộn mượt khi ngón tay kéo sát mép trên / mép dưới khung cuộn.
    if (scroller && !scrollRaf) {
      const tickScroll = () => {
        if (!activeDrag) { scrollRaf = 0; return; }
        const sr = scroller.getBoundingClientRect();
        let delta = 0;
        if (lastClientY < sr.top + 56) delta = -10;
        else if (lastClientY > sr.bottom - 66) delta = 10;
        if (delta !== 0) {
          const before = scroller.scrollTop;
          scroller.scrollTop += delta;
          const actual = scroller.scrollTop - before;
          if (actual !== 0) {
            startY -= actual;
            itemCenters = itemCenters.map(c => c - actual);
            updateTransforms(lastClientY);
          }
          scrollRaf = requestAnimationFrame(tickScroll);
        } else {
          scrollRaf = 0;
        }
      };
      const sr = scroller.getBoundingClientRect();
      if (lastClientY < sr.top + 56 || lastClientY > sr.bottom - 66) {
        scrollRaf = requestAnimationFrame(tickScroll);
      }
    }
  };

  const beginDrag = clientY => {
    const listEl = $('libraryItems');
    if (!listEl) return false;
    itemsList = [...listEl.children].filter(el => el.classList.contains('place-swipe-wrap'));
    fromIndex = itemsList.indexOf(wrap);
    if (fromIndex < 0 || itemsList.length < 2) return false;

    activeDrag = true;
    moved = false;
    startY = clientY;
    lastClientY = clientY;
    targetIndex = fromIndex;
    itemCenters = itemsList.map(el => {
      const r = el.getBoundingClientRect();
      return r.top + r.height / 2;
    });
    const rect0 = itemsList[fromIndex].getBoundingClientRect();
    cardStep = Math.round(rect0.height + 6);
    for (let i = 0; i < itemsList.length; i++) {
      if (i !== fromIndex) itemsList[i].style.transition = 'transform .14s ease';
    }
    wrap.classList.add('dragging-item');
    return true;
  };

  const finishDrag = cancelled => {
    if (!activeDrag) return;
    activeDrag = false;
    stopAutoScroll();
    wrap.classList.remove('dragging-item');
    for (const el of itemsList) {
      el.style.transform = '';
      el.style.transition = '';
    }

    if (cancelled) return;
    if (!moved) {
      // Chạm nhẹ vào tay cầm ⋮⋮ -> mở hộp thoại đổi vị trí chính xác 1 chạm.
      openQuickMoveDialog(wrap.dataset.placeId);
      return;
    }
    if (targetIndex === fromIndex) return;

    // Áp dụng thứ tự mới trực tiếp trên mảng libraryFilteredRows.
    const movedId = itemsList[fromIndex]?.dataset.placeId;
    const targetId = itemsList[targetIndex]?.dataset.placeId;
    const rowFrom = libraryFilteredRows.findIndex(r => workIdentity(r.place) === movedId);
    const rowTo = libraryFilteredRows.findIndex(r => workIdentity(r.place) === targetId);
    if (rowFrom < 0 || rowTo < 0 || rowFrom === rowTo) return;

    const nextRows = [...libraryFilteredRows];
    const [picked] = nextRows.splice(rowFrom, 1);
    nextRows.splice(rowTo, 0, picked);
    commitReorderedRows(nextRows);
  };

  // Hỗ trợ ưu tiên Touch Events trên điện thoại Android WebView để tránh bị trình duyệt cuộn cướp sự kiện.
  let usingTouch = false;
  handle.addEventListener('touchstart', e => {
    if (e.touches.length !== 1) return;
    usingTouch = true;
    e.preventDefault();
    e.stopPropagation();
    beginDrag(e.touches[0].clientY);
  }, { passive: false });

  handle.addEventListener('touchmove', e => {
    if (!activeDrag || !usingTouch || e.touches.length !== 1) return;
    e.preventDefault();
    e.stopPropagation();
    const y = e.touches[0].clientY;
    if (!moved && Math.abs(y - startY) > 6) moved = true;
    if (moved) updateTransforms(y);
  }, { passive: false });

  handle.addEventListener('touchend', e => {
    if (!usingTouch) return;
    e.preventDefault();
    usingTouch = false;
    finishDrag(false);
  }, { passive: false });

  handle.addEventListener('touchcancel', () => {
    if (!usingTouch) return;
    usingTouch = false;
    finishDrag(true);
  }, { passive: true });

  // Hỗ trợ chuột trên máy tính / máy ảo Android.
  handle.addEventListener('mousedown', e => {
    if (usingTouch || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    if (!beginDrag(e.clientY)) return;
    const onMouseMove = ev => {
      if (!activeDrag) return;
      if (!moved && Math.abs(ev.clientY - startY) > 5) moved = true;
      if (moved) updateTransforms(ev.clientY);
    };
    const onMouseUp = () => {
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
      finishDrag(false);
    };
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
  });
}

function attachSwipeToDelete(card, onDelete) {
  let startX = 0, startY = 0, currentDx = 0, swiping = false, lockedVertical = false;
  card.addEventListener('touchstart', e => {
    if (e.touches.length !== 1 || e.target.closest('.drag-handle,.place-check-btn')) return;
    startX = e.touches[0].clientX;
    startY = e.touches[0].clientY;
    currentDx = card.dataset.swiped === '1' ? -76 : 0;
    swiping = false;
    lockedVertical = false;
    card.style.transition = 'none';
  }, { passive: true });

  card.addEventListener('touchmove', e => {
    if (lockedVertical || e.touches.length !== 1 || e.target.closest('.drag-handle,.place-check-btn')) return;
    const dx = e.touches[0].clientX - startX;
    const dy = e.touches[0].clientY - startY;
    if (!swiping) {
      if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) { lockedVertical = true; return; }
      if (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy)) swiping = true;
      else return;
    }
    const nextX = Math.max(-130, Math.min(0, currentDx + dx));
    card.style.transform = `translateX(${nextX}px)`;
  }, { passive: true });

  card.addEventListener('touchend', e => {
    if (e.target.closest('.drag-handle,.place-check-btn')) return;
    card.style.transition = 'transform .18s ease';
    if (!swiping) {
      if (card.dataset.swiped !== '1') card.style.transform = '';
      return;
    }
    const endDx = (e.changedTouches[0]?.clientX || startX) - startX;
    const finalX = currentDx + endDx;
    if (finalX < -108) {
      card.style.transform = '';
      card.dataset.swiped = '0';
      onDelete();
    } else if (finalX < -46) {
      card.style.transform = 'translateX(-76px)';
      card.dataset.swiped = '1';
    } else {
      card.style.transform = '';
      card.dataset.swiped = '0';
    }
  }, { passive: true });
}

function appendNextLibraryBatch() {
  const items = $('libraryItems');
  const sentinel = $('librarySentinel');
  if (!items || !sentinel) return;
  if (libraryMountedCount >= libraryFilteredRows.length) {
    sentinel.hidden = true;
    return;
  }
  const key = collectionKey(libraryTab);
  const state = libraryStates[libraryTab];
  const trimmedQuery = state.query.trim();
  const showDateTag = libraryTab === 'saved' && !state.date;
  // Kéo thả hoạt động ở MỌI chế độ trong Đã lưu (khi không lọc từ khóa tìm kiếm và có >= 2 điểm).
  const draggable = libraryTab === 'saved' && !trimmedQuery && libraryFilteredRows.length >= 2;
  const end = Math.min(libraryFilteredRows.length, libraryMountedCount + LIBRARY_BATCH_SIZE);
  const frag = document.createDocumentFragment();
  for (let i = libraryMountedCount; i < end; i++) {
    const row = libraryFilteredRows[i];
    frag.append(createPlaceCard(row, key, trimmedQuery, showDateTag, draggable, {
      activeDate: state.date || '',
      isCompletedList: libraryTab === 'history' && state.subTab === 'completed',
      completedOrder: row.completedOrder || 0,
      hideDelete: libraryTab === 'history'
    }));
  }
  items.append(frag);
  libraryMountedCount = end;
  sentinel.hidden = libraryMountedCount >= libraryFilteredRows.length;
  if (!sentinel.hidden) sentinel.textContent = `Đang hiển thị ${libraryMountedCount} / ${libraryFilteredRows.length} · Cuộn để xem thêm`;
}

function setupInfiniteScroll() {
  if (libraryObserver) { libraryObserver.disconnect(); libraryObserver = null; }
  const sentinel = $('librarySentinel');
  const scroller = $('savedView');
  if (!sentinel || sentinel.hidden) return;
  if ('IntersectionObserver' in window) {
    libraryObserver = new IntersectionObserver(entries => {
      if (entries.some(e => e.isIntersecting)) appendNextLibraryBatch();
    }, { root: scroller, rootMargin: '160px' });
    libraryObserver.observe(sentinel);
  }
  scroller.onscroll = () => {
    if (libraryMountedCount < libraryFilteredRows.length &&
        scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 200) {
      appendNextLibraryBatch();
    }
  };
}

function paintCurrentRows() {
  const items = $('libraryItems');
  const sentinel = $('librarySentinel');
  if (!items) return;
  items.replaceChildren();
  libraryMountedCount = 0;
  if (sentinel) sentinel.hidden = true;
  appendNextLibraryBatch();
  setupInfiniteScroll();
  renderRouteSummaryBar();
  renderUndo();
}

function recomputeRealRoadForCurrentRows(activeRows, mode, isCustom, trailingDoneRows = []) {
  const vehicle = typeof getRouteVehicle === 'function' ? getRouteVehicle() : 'motorbike';
  const objective = typeof getRouteObjective === 'function' ? getRouteObjective() : 'distance';
  const startMode = typeof getRouteStartMode === 'function' ? getRouteStartMode() : 'auto';
  const includeDone = typeof getRouteIncludeDone === 'function' ? getRouteIncludeDone() : false;
  const token = ++activeRouteMeta.requestToken;
  activeRouteMeta = {
    ...activeRouteMeta,
    loading: true,
    isCustom,
    vehicle,
    objective,
    startMode,
    includeDone,
    excludedDoneCount: trailingDoneRows.length,
    requestToken: token
  };
  renderRouteSummaryBar();
  requestRealRoadRoute(activeRows, mode, vehicle, objective, startMode, typeof point !== 'undefined' ? point : null, result => {
    if (token !== activeRouteMeta.requestToken) return;
    libraryFilteredRows = [...result.rows, ...trailingDoneRows];
    activeRouteMeta = {
      ...activeRouteMeta,
      loading: false,
      realRoad: Boolean(result.realRoad),
      isCustom,
      totalMeters: result.totalMeters || 0,
      totalSeconds: result.totalSeconds || 0,
      savedMeters: result.savedMeters || 0,
      savedPercent: result.savedPercent || 0,
      exactOptimal: Boolean(result.exactOptimal),
      geometry: result.geometry || null,
      vehicle,
      objective,
      startMode,
      includeDone,
      excludedDoneCount: trailingDoneRows.length,
      limited: Boolean(result.limited)
    };
    // Đồng bộ danh sách khách đang cần đi (chưa xong) sang Cửa sổ nổi.
    window.lastActiveRoutePlaces = result.rows.map(r => r.place);
    if (typeof syncNativeQuickState === 'function') syncNativeQuickState();
    if ($('savedView').style.display === 'block' && libraryTab === 'saved') {
      paintCurrentRows();
    }
  });
}

// Render tab "Gần đây / Tiến độ ngày" tách rõ 2 tab nhỏ: Chưa xong & Đã làm theo thứ tự của ngày đó.
function renderDailyProgressTab() {
  const state = libraryStates.history;
  const today = typeof todayWorkDate === 'function' ? todayWorkDate() : '';
  const selectedDate = state.date || resolveDefaultProgressDate();
  state.date = selectedDate;

  const trimmedQuery = state.query.trim();
  $('clearLibraryQuery').hidden = !state.query;

  const todayBtn = $('progressTodayBtn');
  if (todayBtn) todayBtn.hidden = !today || selectedDate === today;

  // Lấy toàn bộ mục tiêu khách hàng của ngày đang chọn trong Đã lưu (áp dụng đúng thứ tự người dùng đã sắp nếu có).
  const allSaved = collectionRows('saved');
  let dayGoalRows = allSaved.filter(r => r.place.workDate === selectedDate);
  if (typeof applyCustomRouteOrder === 'function' && dayGoalRows.length >= 2) {
    const custom = applyCustomRouteOrder(dayGoalRows, selectedDate);
    if (custom) dayGoalRows = custom;
  }

  const completedEntries = typeof getDayCompletedEntries === 'function' ? getDayCompletedEntries(selectedDate) : [];
  const completedMap = new Map(completedEntries.map(e => [e.id, e]));

  // 1. Tập CHƯA XONG: loại trừ hoàn toàn các khách đã đánh dấu ✓ trong ngày đó.
  const remainingRows = dayGoalRows.filter(r => !completedMap.has(workIdentity(r.place)));

  // 2. Tập ĐÃ LÀM THEO THỨ TỰ: giữ nguyên đúng thứ tự đã làm việc (#1, #2, #3...) trong ngày đó.
  const savedById = new Map(allSaved.map(r => [workIdentity(r.place), r]));
  const completedRows = completedEntries.map((entry, idx) => {
    const matched = savedById.get(entry.id);
    const placeObj = matched ? matched.place : {
      id: entry.id,
      name: entry.name,
      code: entry.code || '',
      workDate: entry.workDate || selectedDate,
      lat: entry.lat,
      lon: entry.lon
    };
    return {
      place: placeObj,
      index: matched ? matched.index : -1,
      completedOrder: idx + 1,
      text: normalizePlace(`${placeObj.code||''} ${placeObj.workDate||''} ${placeObj.name} ${placeObj.lat} ${placeObj.lon}`),
      search: typeof buildRowSearchIndex === 'function' ? buildRowSearchIndex(placeObj) : null
    };
  });

  const resetBtn = $('progressResetDayBtn');
  if (resetBtn) resetBtn.hidden = completedRows.length === 0;

  if ($('subTabRemaining')) {
    $('subTabRemaining').textContent = `Chưa xong (${remainingRows.length})`;
    $('subTabRemaining').classList.toggle('active', state.subTab === 'remaining');
  }
  if ($('subTabCompleted')) {
    $('subTabCompleted').textContent = `Đã làm theo thứ tự (${completedRows.length})`;
    $('subTabCompleted').classList.toggle('active', state.subTab === 'completed');
  }

  const totalGoal = dayGoalRows.length;
  const doneInGoal = dayGoalRows.filter(r => completedMap.has(workIdentity(r.place))).length;
  renderDailyProgressBar(selectedDate, Math.max(totalGoal, completedRows.length), totalGoal > 0 ? doneInGoal : completedRows.length, false);

  let activeRows = state.subTab === 'completed' ? completedRows : remainingRows;
  if (trimmedQuery && typeof filterLibraryRows === 'function') {
    activeRows = filterLibraryRows(activeRows, trimmedQuery, '', 'recent');
  }

  $('libraryCount').textContent = `${activeRows.length} điểm`;
  const items = $('libraryItems');
  const sentinel = $('librarySentinel');

  if (!activeRows.length) {
    libraryFilteredRows = [];
    items.replaceChildren();
    if (sentinel) sentinel.hidden = true;
    if (trimmedQuery) {
      items.innerHTML = `<div class="library-empty"><span>⌕</span><h3>Không tìm thấy “${esc(trimmedQuery)}”</h3><p>Thử xóa từ khóa hoặc chuyển sang tab còn lại của ngày ${esc(selectedDate)}.</p><button class="iconbutton" id="libraryEmptyAction">Xóa từ khóa</button></div>`;
      $('libraryEmptyAction').onclick = clearLibrarySearch;
    } else if (state.subTab === 'remaining') {
      if (totalGoal > 0 && remainingRows.length === 0) {
        items.innerHTML = `<div class="library-empty"><span>🎉</span><h3>Hoàn thành toàn bộ mục tiêu ${esc(selectedDate)}!</h3><p>Tất cả ${totalGoal} khách hàng của ngày này đã được đánh dấu xong. Chuyển sang tab <b>Đã làm theo thứ tự</b> để xem lại hoặc làm lại điểm bất kỳ.</p><button class="primary" id="viewCompletedBtn">Xem thứ tự đã làm (${completedRows.length})</button></div>`;
        $('viewCompletedBtn').onclick = () => { state.subTab = 'completed'; saveLibraryPrefs(); renderLibrary(); };
      } else {
        items.innerHTML = `<div class="library-empty"><span>📅</span><h3>Ngày ${esc(selectedDate)} chưa có danh sách mục tiêu</h3><p>Nhập file Excel có cột Ngày làm việc hoặc lưu địa điểm cho ngày này trong mục <b>Đã lưu</b>.</p><button class="iconbutton" id="goSavedBtn">Mở danh sách Đã lưu</button></div>`;
        $('goSavedBtn').onclick = () => tab('saved');
      }
    } else {
      items.innerHTML = `<div class="library-empty"><span>✓</span><h3>Chưa có khách nào hoàn thành ngày ${esc(selectedDate)}</h3><p>Bấm vào nút tròn <b>○</b> bên trái từng khách hàng khi bạn đã hoàn thành để lưu đúng thứ tự làm việc trong ngày.</p><button class="iconbutton" id="viewRemainingBtn">Xem khách chưa xong (${remainingRows.length})</button></div>`;
      $('viewRemainingBtn').onclick = () => { state.subTab = 'remaining'; saveLibraryPrefs(); renderLibrary(); };
    }
    renderUndo();
    return;
  }

  libraryFilteredRows = activeRows;
  paintCurrentRows();
}

function renderLibrary() {
  clearTimeout(librarySearchTimer);
  if (libraryTab === 'history') {
    renderDailyProgressTab();
    return;
  }

  const key = 'saved', state = libraryStates.saved;
  const all = collectionRows(key);
  const trimmedQuery = state.query.trim();
  const isRouteSort = state.sort === 'route';

  let baseRows = typeof filterLibraryRows === 'function'
    ? filterLibraryRows(all, trimmedQuery, state.date, isRouteSort ? 'recent' : state.sort)
    : all;

  // Áp dụng thứ tự kéo thả tùy chỉnh đã lưu của ngày đang xem khi ở chế độ "Thứ tự của tôi".
  if (!trimmedQuery && state.sort === 'recent' && baseRows.length >= 2 && typeof applyCustomRouteOrder === 'function') {
    const custom = applyCustomRouteOrder(baseRows, state.date);
    if (custom) baseRows = custom;
  }

  $('clearLibraryQuery').hidden = !state.query;
  renderLibraryHistoryChips();
  $('libraryCount').textContent = baseRows.length ? `${baseRows.length} điểm` : '0 điểm';

  // Hiển thị thanh tiến độ hoàn thành theo ngày (nếu đang lọc 1 ngày cụ thể hoặc hôm nay).
  const progressDate = state.date || '';
  if (progressDate && baseRows.length > 0 && typeof getPlaceCompletionInfo === 'function') {
    const doneCount = baseRows.filter(r => getPlaceCompletionInfo(r.place, progressDate).done).length;
    renderDailyProgressBar(progressDate, baseRows.length, doneCount, !isRouteSort && !trimmedQuery && baseRows.length >= 2);
  } else if (!isRouteSort && !trimmedQuery && baseRows.length >= 2) {
    renderDailyProgressBar('', 0, 0, false);
  } else {
    renderDailyProgressBar('', 0, 0, false);
  }

  const items = $('libraryItems');
  const sentinel = $('librarySentinel');
  if (!baseRows.length) {
    libraryFilteredRows = [];
    window.lastActiveRoutePlaces = null;
    if ($('routeSummaryBar')) $('routeSummaryBar').hidden = true;
    items.replaceChildren();
    if (sentinel) sentinel.hidden = true;

    const otherDatesMatches = (state.date && trimmedQuery && typeof filterLibraryRows === 'function')
      ? filterLibraryRows(all, trimmedQuery, '', 'recent').length
      : 0;
    if (otherDatesMatches > 0) {
      items.innerHTML = `<div class="library-empty"><span>⌕</span><h3>Không thấy trong ngày ${esc(state.date)}</h3><p>Tìm thấy <b>${otherDatesMatches} địa điểm</b> khớp với “${esc(trimmedQuery)}” ở các ngày làm việc khác.</p><button class="primary" id="libraryCrossDateBtn" style="margin-top:8px">Xem cả ${otherDatesMatches} kết quả ở mọi ngày</button></div>`;
      $('libraryCrossDateBtn').onclick = () => {
        userPickedDateManually = true;
        state.date = '';
        if ($('libraryDate')) { $('libraryDate').value = ''; $('libraryDate').classList.remove('active-chip'); }
        if ($('todayQuickBtn')) $('todayQuickBtn').hidden = false;
        renderLibrary();
      };
    } else {
      items.innerHTML = `<div class="library-empty"><span>${(trimmedQuery || state.date) ? '⌕' : '♡'}</span><h3>${(trimmedQuery || state.date) ? 'Chưa thấy nơi bạn tìm' : 'Chưa có địa điểm nào'}</h3><p>${(trimmedQuery || state.date) ? 'Thử tên không dấu, viết tắt (nt...), mã hoặc tọa độ.' : 'Chọn điểm trên bản đồ để lưu hoặc bấm ⋮ góc phải để nhập Excel.'}</p><button class="iconbutton" id="libraryEmptyAction">${(trimmedQuery || state.date) ? 'Xóa bộ lọc' : 'Khám phá bản đồ'}</button></div>`;
      $('libraryEmptyAction').onclick = (trimmedQuery || state.date) ? clearAllLibraryFilters : () => tab('map');
    }
    renderUndo();
    return;
  }

  if (isRouteSort && typeof requestRealRoadRoute === 'function') {
    const includeDone = typeof getRouteIncludeDone === 'function' ? getRouteIncludeDone() : false;
    const startMode = typeof getRouteStartMode === 'function' ? getRouteStartMode() : 'auto';

    // Mặc định chỉ tối ưu quãng đường cho khách CHƯA hoàn thành; khách đã xong vẫn hiển thị mờ phía dưới.
    const activeTargetRows = [];
    const trailingDoneRows = [];
    for (const r of baseRows) {
      const done = typeof getPlaceCompletionInfo === 'function' && getPlaceCompletionInfo(r.place, state.date).done;
      if (!includeDone && done) trailingDoneRows.push({ ...r, routeOrder: 0, legMeters: 0, legSeconds: 0 });
      else activeTargetRows.push(r);
    }

    if (activeTargetRows.length < 2) {
      activeRouteMeta.requestToken++;
      const singleNumbered = activeTargetRows.map((r, i) => ({ ...r, routeOrder: i + 1, legMeters: 0, legSeconds: 0 }));
      libraryFilteredRows = [...singleNumbered, ...trailingDoneRows];
      activeRouteMeta = {
        ...activeRouteMeta,
        loading: false,
        realRoad: false,
        isCustom: false,
        totalMeters: 0,
        totalSeconds: 0,
        geometry: null,
        includeDone,
        excludedDoneCount: trailingDoneRows.length
      };
      window.lastActiveRoutePlaces = singleNumbered.map(r => r.place);
      if (typeof syncNativeQuickState === 'function') syncNativeQuickState();
      paintCurrentRows();
      return;
    }

    const customOrdered = !trimmedQuery && typeof applyCustomRouteOrder === 'function'
      ? applyCustomRouteOrder(activeTargetRows, state.date)
      : null;
    const isCustom = Boolean(customOrdered);
    const workingRows = customOrdered || activeTargetRows;

    // Preview ban đầu: CHỈ neo theo ghim khi người dùng chọn startMode === 'pin', còn 'auto' tối ưu toàn cục thực sự.
    const initial = isCustom
      ? buildFallbackSequential(workingRows)
      : optimizeDayRoute(workingRows, startMode === 'pin' && typeof point !== 'undefined' ? point : null);
    libraryFilteredRows = [...initial.rows, ...trailingDoneRows];
    activeRouteMeta = {
      ...activeRouteMeta,
      loading: true,
      realRoad: false,
      isCustom,
      totalMeters: initial.totalMeters,
      totalSeconds: 0,
      geometry: null,
      includeDone,
      excludedDoneCount: trailingDoneRows.length
    };
    window.lastActiveRoutePlaces = initial.rows.map(r => r.place);
    paintCurrentRows();
    recomputeRealRoadForCurrentRows(workingRows, isCustom ? 'route' : 'trip', isCustom, trailingDoneRows);
    return;
  }

  // Các chế độ sắp xếp bình thường (Thứ tự của tôi / A-Z / Z-A).
  activeRouteMeta.requestToken++;
  libraryFilteredRows = baseRows;
  window.lastActiveRoutePlaces = baseRows
    .filter(r => !(typeof getPlaceCompletionInfo === 'function' && getPlaceCompletionInfo(r.place, state.date).done))
    .map(r => r.place);
  if (!window.lastActiveRoutePlaces.length) window.lastActiveRoutePlaces = baseRows.map(r => r.place);
  paintCurrentRows();
}

function openPlaceDirect(place) {
  if (!place || !Number.isFinite(place.lat) || !Number.isFinite(place.lon)) {
    toast('Địa điểm không còn tồn tại.');
    return;
  }
  tab('map');
  pick(place.lat, place.lon, place.name);
  point = { ...place };
  localStorage.point = JSON.stringify(point);
  $('place').textContent = displayPlace(place);
  if (typeof syncNativeQuickState === 'function') syncNativeQuickState();
}

function openPlace(t, index) {
  const place = list(collectionKey(t))[index];
  if (!place) { toast('Địa điểm không còn tồn tại.'); return; }
  openPlaceDirect(place);
}

function removePlace(t, index) {
  const key = collectionKey(t), place = list(key)[index];
  if (place) confirmRemovePlace(key, place);
}

function confirmRemovePlace(key, place) {
  modal(`<h2>Xóa địa điểm?</h2><p><b>${esc(place.name)}</b> sẽ được xóa khỏi ${key === 'saved' ? 'mục đã lưu' : 'lịch sử'}. Bạn có thể hoàn tác ngay sau đó.</p><button id="confirmPlaceDelete" class="primary">Xóa địa điểm</button>`);
  $('confirmPlaceDelete').onclick = () => {
    const places = list(key), index = places.findIndex(p => placeKey(p) === placeKey(place));
    if (index < 0) { $('dialog').close(); renderLibrary(); return; }
    const deleted = places.splice(index, 1)[0];
    if (!writeCollection(key, places)) return;
    libraryUndo = { key, place: deleted, index }; $('dialog').close(); renderLibrary();
  };
}

function renderUndo() {
  const box = $('libraryUndo');
  if (!box) return;
  box.replaceChildren();
  box.hidden = !libraryUndo;
  if (!libraryUndo) return;
  const text = document.createElement('span'); text.textContent = `Đã xóa “${libraryUndo.place.name}”`;
  const button = document.createElement('button'); button.textContent = 'Hoàn tác';
  button.onclick = () => {
    const { key, place, index } = libraryUndo, places = list(key);
    if (places.some(p => placeKey(p) === placeKey(place))) { libraryUndo = null; renderLibrary(); return; }
    places.splice(Math.min(index, places.length, key === 'history' ? 999 : places.length), 0, place);
    if (writeCollection(key, key === 'history' ? places.slice(0, 1000) : places)) { libraryUndo = null; renderLibrary(); }
  };
  box.append(text, button);
}
