// Local collection browser with smart search, real-road routing (motorbike/car), drag-to-reorder, infinite scroll, and swipe-to-delete.
const libraryStates = {
  saved: { query: '', sort: 'recent', date: '' },
  history: { query: '', sort: 'recent', date: '' }
};
const LIBRARY_BATCH_SIZE = 30;
try {
  const prefs = JSON.parse(localStorage.libraryPrefs || '{}');
  for (const key of ['saved', 'history']) {
    if (['recent', 'route', 'name', 'nameDesc'].includes(prefs[key]?.sort)) libraryStates[key].sort = prefs[key].sort;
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
  if (state.query.trim() || !history.length) {
    box.hidden = true;
    return;
  }
  const label = document.createElement('span');
  label.className = 'chip-label';
  label.textContent = 'Gần đây:';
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
  if ($('headerTitle')) $('headerTitle').textContent = t === 'saved' ? 'Đã lưu' : 'Gần đây';
  if ($('headerMenuBtn')) $('headerMenuBtn').style.display = t === 'saved' ? 'grid' : 'none';

  if (t === 'map') {
    setTimeout(() => map.invalidateSize(), 60);
    window.scrollTo(0, 0);
    return;
  }

  libraryTab = t;
  const state = libraryStates[t];
  if (t === 'saved' && typeof syncAutoWorkday === 'function') syncAutoWorkday(false);

  $('savedView').innerHTML = `
    <div class="library-search">
      <span aria-hidden="true">⌕</span>
      <input id="libraryQuery" type="search" enterkeyhint="search" placeholder="Tìm tên nhà thuốc, mã, viết tắt (nt...), tọa độ…" aria-label="Tìm trong ${t === 'saved' ? 'địa điểm đã lưu' : 'địa điểm gần đây'}" maxlength="200">
      <button id="clearLibraryQuery" aria-label="Xóa từ khóa">×</button>
    </div>
    <div id="libraryChips" class="search-chips" hidden></div>
    <div class="filter-chips-bar">
      ${t === 'saved' ? '<select id="libraryDate" class="filter-chip-select" aria-label="Ngày làm việc"></select><button id="todayQuickBtn" type="button" class="filter-chip-btn" hidden>Hôm nay</button><button id="routeQuickBtn" type="button" class="filter-chip-route">🧭 Gợi ý tuyến</button>' : ''}
      <select id="librarySort" class="filter-chip-select" aria-label="Sắp xếp">
        <option value="recent">Mới nhất</option>
        ${t === 'saved' ? '<option value="route">Tuyến đường thật</option>' : ''}
        <option value="name">Tên A → Z</option>
        <option value="nameDesc">Tên Z → A</option>
      </select>
      <span id="libraryCount" class="filter-chip-count" role="status" aria-live="polite"></span>
    </div>
    <div id="routeSummaryBar" class="route-summary-bar" hidden></div>
    <div id="todayBanner" class="today-banner" hidden></div>
    <div id="libraryUndo" class="library-undo" hidden></div>
    <div id="libraryItems"></div>
    <div id="librarySentinel" class="library-sentinel" hidden></div>
  `;

  if (t === 'saved') {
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
  }

  $('libraryQuery').value = state.query;
  $('librarySort').value = t === 'saved' ? state.sort : (state.sort === 'route' ? 'recent' : state.sort);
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
  libraryStates[libraryTab].date = '';
  userPickedDateManually = true;
  if ($('libraryDate')) {
    $('libraryDate').value = '';
    $('libraryDate').classList.remove('active-chip');
  }
  if ($('libraryQuery')) $('libraryQuery').value = '';
  renderLibrary();
}

function renderRouteSummaryBar() {
  const routeBar = $('routeSummaryBar');
  if (!routeBar) return;
  const state = libraryStates[libraryTab];
  const isRouteMode = libraryTab === 'saved' && state.sort === 'route';
  if (!isRouteMode || libraryFilteredRows.length < 2) {
    routeBar.hidden = true;
    return;
  }

  const vehicle = typeof getRouteVehicle === 'function' ? getRouteVehicle() : 'motorbike';
  const objective = typeof getRouteObjective === 'function' ? getRouteObjective() : 'distance';
  const startMode = typeof getRouteStartMode === 'function' ? getRouteStartMode() : 'auto';
  const count = libraryFilteredRows.length;
  const distText = typeof formatDistance === 'function' ? formatDistance(activeRouteMeta.totalMeters) : '';
  const durText = activeRouteMeta.totalSeconds > 0 && typeof formatDuration === 'function' ? ` · ~${formatDuration(activeRouteMeta.totalSeconds)}` : '';
  const savedBadge = (!activeRouteMeta.loading && activeRouteMeta.realRoad && !activeRouteMeta.isCustom && activeRouteMeta.savedMeters >= 100 && activeRouteMeta.savedPercent >= 3)
    ? `<span class="route-saved-badge">Tiết kiệm ${esc(formatDistance(activeRouteMeta.savedMeters))} (-${activeRouteMeta.savedPercent}%)</span>`
    : '';

  let statusLine = '';
  if (activeRouteMeta.loading) {
    statusLine = `Đang tối ưu ma trận đường bộ (${vehicle === 'car' ? 'Ô tô' : 'Xe máy'})…`;
  } else if (activeRouteMeta.realRoad) {
    const label = activeRouteMeta.isCustom
      ? 'Lịch trình tự chọn'
      : (activeRouteMeta.exactOptimal ? 'Đường bộ tối ưu tuyệt đối' : 'Đường bộ tối ưu');
    statusLine = `${label} · ${count} điểm · <b>${esc(distText)}</b>${esc(durText)}`;
  } else if (activeRouteMeta.limited) {
    statusLine = `Ước lượng (${count} điểm, tối đa 45 điểm/ngày để tính đường thật) · ~<b>${esc(distText)}</b>`;
  } else {
    statusLine = `Ngoại tuyến (ước lượng) · ${count} điểm · ~<b>${esc(distText)}</b>`;
  }

  routeBar.innerHTML = `
    <div class="route-summary-top">
      <span class="route-summary-info">${statusLine}</span>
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
      <button type="button" id="startModeBtn" class="route-sub-btn${startMode === 'pin' ? ' active' : ''}">${startMode === 'pin' ? '📍 Từ điểm đang ghim' : '✨ Đầu tuyến tự động'}</button>
      ${activeRouteMeta.isCustom || (!activeRouteMeta.realRoad && !activeRouteMeta.loading) ? '<button type="button" id="reoptimizeRouteBtn" class="route-sub-btn">↺ Tối ưu lại</button>' : ''}
      <button type="button" id="showRouteMapBtn" class="route-map-btn">Xem bản đồ</button>
    </div>
    <div class="route-drag-hint">Giữ tay cầm <b>⋮⋮</b> kéo thả đổi lịch trình · Chấm xanh là điểm xuất phát, chấm đỏ là điểm cuối.</div>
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
    toast(next === 'pin' ? 'Xuất phát từ điểm gần ghim hiện tại trên bản đồ.' : 'Tự động chọn đầu tuyến ngắn nhất toàn khu vực.');
    renderLibrary();
  };
  const reoptBtn = $('reoptimizeRouteBtn');
  if (reoptBtn) {
    reoptBtn.onclick = () => {
      if (typeof clearCustomRouteOrder === 'function') clearCustomRouteOrder(state.date);
      toast('Đang tối ưu lại thứ tự ngắn nhất trên ma trận đường bộ…');
      renderLibrary();
    };
  }
  $('showRouteMapBtn').onclick = () => {
    const dateLabel = state.date ? `Ngày ${state.date}` : 'Tuyến lọc';
    if (typeof showRouteOnMap === 'function') {
      showRouteOnMap(
        libraryFilteredRows,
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

// Tạo thẻ địa điểm gọn 2 dòng (có tay cầm kéo thả ⋮⋮ khi ở chế độ Tuyến, và vuốt sang trái để xóa).
function createPlaceCard(rowObj, key, trimmedQuery, showDateTag, draggable) {
  const { place, index } = rowObj;
  const wrap = document.createElement('div');
  wrap.className = 'place-swipe-wrap';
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
    handle.setAttribute('aria-label', 'Kéo thả đổi thứ tự');
    handle.title = 'Giữ và kéo để đổi thứ tự';
    attachDragReorder(handle, wrap);
    card.append(handle);
  }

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
    openPlace(libraryTab, index);
  };
  main.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); main.onclick(); } };

  // Dòng 1: Huy hiệu số thứ tự tuyến (nếu bật tuyến) + Tên nhà thuốc in đậm.
  const line1 = document.createElement('div');
  line1.className = 'place-line-1';
  if (rowObj.routeOrder) {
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

  // Dòng 2: Tọa độ + Khoảng cách & thời gian chặng đường bộ + Mã khách hàng + Ngày (chỉ khi xem Tất cả).
  const line2 = document.createElement('div');
  line2.className = 'place-line-2';
  const coordsEl = document.createElement('span');
  coordsEl.className = 'place-coords';
  coordsEl.textContent = `${place.lat.toFixed(5)}, ${place.lon.toFixed(5)}`;
  line2.append(coordsEl);

  if (rowObj.routeOrder && typeof formatDistance === 'function') {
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
  if (key === 'saved') {
    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'place-act-btn place-edit-btn';
    editBtn.textContent = '✎';
    editBtn.setAttribute('aria-label', 'Sửa ' + displayPlace(place));
    editBtn.onclick = e => { e.stopPropagation(); editPlace(place); };
    actionsCol.append(editBtn);
  }
  const delBtn = document.createElement('button');
  delBtn.type = 'button';
  delBtn.className = 'place-act-btn place-del-btn';
  delBtn.textContent = '×';
  delBtn.setAttribute('aria-label', 'Xóa ' + place.name);
  delBtn.onclick = e => { e.stopPropagation(); confirmRemovePlace(key, place); };
  actionsCol.append(delBtn);

  card.append(main, actionsCol);
  attachSwipeToDelete(card, () => confirmRemovePlace(key, place));
  wrap.append(swipeBg, card);
  return wrap;
}

// Kéo thả đổi thứ tự danh sách bằng Pointer Events (mượt trên cả cảm ứng điện thoại và chuột máy ảo).
function attachDragReorder(handle, wrap) {
  handle.addEventListener('pointerdown', e => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.preventDefault();
    e.stopPropagation();
    const listEl = $('libraryItems');
    if (!listEl) return;
    handle.setPointerCapture(e.pointerId);
    wrap.classList.add('dragging-item');
    let moved = false;

    const onMove = ev => {
      moved = true;
      const y = ev.clientY;
      const siblings = [...listEl.children].filter(el => el !== wrap && el.classList.contains('place-swipe-wrap'));
      let placed = false;
      for (const sib of siblings) {
        const rect = sib.getBoundingClientRect();
        if (y < rect.top + rect.height / 2) {
          listEl.insertBefore(wrap, sib);
          placed = true;
          break;
        }
      }
      if (!placed && siblings.length) listEl.append(wrap);
      // Tự cuộn nhẹ danh sách khi kéo gần mép trên/dưới.
      const scroller = $('savedView');
      if (scroller) {
        const sr = scroller.getBoundingClientRect();
        if (y < sr.top + 60) scroller.scrollTop -= 12;
        else if (y > sr.bottom - 70) scroller.scrollTop += 12;
      }
    };

    const onEnd = () => {
      wrap.classList.remove('dragging-item');
      handle.removeEventListener('pointermove', onMove);
      handle.removeEventListener('pointerup', onEnd);
      handle.removeEventListener('pointercancel', onEnd);
      if (!moved) return;

      // Đọc thứ tự mới từ DOM và lưu lại lịch trình tự chọn cho ngày đang xem.
      const domIds = [...listEl.children].map(el => el.dataset.placeId).filter(Boolean);
      const byId = new Map(libraryFilteredRows.map(r => [workIdentity(r.place), r]));
      const reordered = [];
      const seen = new Set();
      for (const id of domIds) {
        if (byId.has(id) && !seen.has(id)) {
          reordered.push(byId.get(id));
          seen.add(id);
        }
      }
      // Giữ lại các mục chưa cuộn tới (nếu danh sách dài).
      for (const r of libraryFilteredRows) {
        const id = workIdentity(r.place);
        if (!seen.has(id)) { reordered.push(r); seen.add(id); }
      }

      const state = libraryStates[libraryTab];
      if (typeof saveCustomRouteOrder === 'function') {
        saveCustomRouteOrder(state.date, reordered.map(r => workIdentity(r.place)));
      }
      libraryFilteredRows = reordered.map((r, i) => ({ ...r, routeOrder: i + 1 }));
      window.lastActiveRoutePlaces = libraryFilteredRows.map(r => r.place);
      if (typeof syncNativeQuickState === 'function') syncNativeQuickState();
      toast('Đã lưu thứ tự lịch trình · Đang tính lại quãng đường thực tế…');
      // Tính lại quãng đường đường bộ thực tế cho đúng thứ tự người dùng vừa kéo thả.
      recomputeRealRoadForCurrentRows(reordered, 'route', true);
    };

    handle.addEventListener('pointermove', onMove);
    handle.addEventListener('pointerup', onEnd);
    handle.addEventListener('pointercancel', onEnd);
  });
}

function attachSwipeToDelete(card, onDelete) {
  let startX = 0, startY = 0, currentDx = 0, swiping = false, lockedVertical = false;
  card.addEventListener('touchstart', e => {
    if (e.touches.length !== 1 || e.target.closest('.drag-handle')) return;
    startX = e.touches[0].clientX;
    startY = e.touches[0].clientY;
    currentDx = card.dataset.swiped === '1' ? -76 : 0;
    swiping = false;
    lockedVertical = false;
    card.style.transition = 'none';
  }, { passive: true });

  card.addEventListener('touchmove', e => {
    if (lockedVertical || e.touches.length !== 1 || e.target.closest('.drag-handle')) return;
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
    if (e.target.closest('.drag-handle')) return;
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
  const showDateTag = key !== 'saved' || !state.date;
  const draggable = key === 'saved' && state.sort === 'route' && !trimmedQuery && libraryFilteredRows.length >= 2;
  const end = Math.min(libraryFilteredRows.length, libraryMountedCount + LIBRARY_BATCH_SIZE);
  const frag = document.createDocumentFragment();
  for (let i = libraryMountedCount; i < end; i++) {
    frag.append(createPlaceCard(libraryFilteredRows[i], key, trimmedQuery, showDateTag, draggable));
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

function recomputeRealRoadForCurrentRows(baseRows, mode, isCustom) {
  const vehicle = typeof getRouteVehicle === 'function' ? getRouteVehicle() : 'motorbike';
  const objective = typeof getRouteObjective === 'function' ? getRouteObjective() : 'distance';
  const startMode = typeof getRouteStartMode === 'function' ? getRouteStartMode() : 'auto';
  const token = ++activeRouteMeta.requestToken;
  activeRouteMeta = {
    ...activeRouteMeta,
    loading: true,
    isCustom,
    vehicle,
    objective,
    startMode,
    requestToken: token
  };
  renderRouteSummaryBar();
  requestRealRoadRoute(baseRows, mode, vehicle, objective, startMode, typeof point !== 'undefined' ? point : null, result => {
    if (token !== activeRouteMeta.requestToken) return;
    libraryFilteredRows = result.rows;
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
      limited: Boolean(result.limited)
    };
    window.lastActiveRoutePlaces = libraryFilteredRows.map(r => r.place);
    if (typeof syncNativeQuickState === 'function') syncNativeQuickState();
    if ($('savedView').style.display === 'block' && libraryTab === 'saved') {
      paintCurrentRows();
    }
  });
}

function renderLibrary() {
  clearTimeout(librarySearchTimer);
  const key = collectionKey(libraryTab), state = libraryStates[libraryTab];
  const all = collectionRows(key);
  const trimmedQuery = state.query.trim();
  const isRouteSort = key === 'saved' && state.sort === 'route';

  const baseRows = typeof filterLibraryRows === 'function'
    ? filterLibraryRows(all, trimmedQuery, state.date, isRouteSort ? 'recent' : state.sort)
    : all;

  $('clearLibraryQuery').hidden = !state.query;
  renderLibraryHistoryChips();
  $('libraryCount').textContent = baseRows.length ? `${baseRows.length} điểm` : '0 điểm';

  const items = $('libraryItems');
  const sentinel = $('librarySentinel');
  if (!baseRows.length) {
    libraryFilteredRows = [];
    window.lastActiveRoutePlaces = null;
    if ($('routeSummaryBar')) $('routeSummaryBar').hidden = true;
    items.replaceChildren();
    if (sentinel) sentinel.hidden = true;

    const otherDatesMatches = (key === 'saved' && state.date && trimmedQuery && typeof filterLibraryRows === 'function')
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

  if (isRouteSort && baseRows.length >= 2 && typeof requestRealRoadRoute === 'function') {
    const customOrdered = !trimmedQuery && typeof applyCustomRouteOrder === 'function'
      ? applyCustomRouteOrder(baseRows, state.date)
      : null;
    const isCustom = Boolean(customOrdered);
    const workingRows = customOrdered || baseRows;

    // Hiển thị nhanh trước danh sách (thứ tự tự chọn hoặc ước lượng sơ bộ), sau đó cập nhật đường bộ thực tế.
    const initial = isCustom
      ? buildFallbackSequential(workingRows)
      : optimizeDayRoute(workingRows, typeof point !== 'undefined' ? point : null);
    libraryFilteredRows = initial.rows;
    activeRouteMeta = {
      ...activeRouteMeta,
      loading: true,
      realRoad: false,
      isCustom,
      totalMeters: initial.totalMeters,
      totalSeconds: 0,
      geometry: null
    };
    window.lastActiveRoutePlaces = libraryFilteredRows.map(r => r.place);
    paintCurrentRows();
    recomputeRealRoadForCurrentRows(workingRows, isCustom ? 'route' : 'trip', isCustom);
    return;
  }

  // Các chế độ sắp xếp bình thường (Mới nhất / A-Z / Z-A).
  activeRouteMeta.requestToken++;
  libraryFilteredRows = baseRows;
  window.lastActiveRoutePlaces = null;
  paintCurrentRows();
}

function openPlace(t, index) {
  const place = list(collectionKey(t))[index];
  if (!place) { toast('Địa điểm không còn tồn tại.'); return; }
  tab('map');
  pick(place.lat, place.lon, place.name);
  point = { ...place };
  localStorage.point = JSON.stringify(point);
  $('place').textContent = displayPlace(place);
  if (typeof syncNativeQuickState === 'function') syncNativeQuickState();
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
  const box = $('libraryUndo'); box.replaceChildren(); box.hidden = !libraryUndo;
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
