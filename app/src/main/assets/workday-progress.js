// Quản lý mục tiêu hoàn thành thủ công (✓) theo từng ngày làm việc và giữ đúng thứ tự đã làm việc trong ngày.
const DAILY_COMPLETION_KEY = 'pinlyDailyCompletion';
const MAX_STORED_COMPLETION_DAYS = 90;

function readDailyCompletionStore() {
  try {
    const raw = JSON.parse(localStorage.getItem(DAILY_COMPLETION_KEY) || '{}');
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  } catch (_) {
    return {};
  }
}

function writeDailyCompletionStore(store) {
  try {
    // Giữ tối đa 90 ngày gần nhất để localStorage luôn gọn nhẹ.
    const keys = Object.keys(store).sort((a, b) => {
      const iso = x => x.split('/').reverse().join('');
      return iso(b).localeCompare(iso(a));
    });
    const trimmed = {};
    for (const k of keys.slice(0, MAX_STORED_COMPLETION_DAYS)) {
      if (Array.isArray(store[k]) && store[k].length) trimmed[k] = store[k];
    }
    localStorage.setItem(DAILY_COMPLETION_KEY, JSON.stringify(trimmed));
    return true;
  } catch (_) {
    if (typeof toast === 'function') toast('Không lưu được trạng thái hoàn thành vì bộ nhớ đầy.');
    return false;
  }
}

// Xác định ngày lưu trạng thái hoàn thành: ưu tiên ngày đang lọc, tiếp theo là ngày của khách hàng, cuối cùng là hôm nay.
function resolveCompletionDate(place, activeDate = '') {
  if (activeDate && String(activeDate).trim()) return String(activeDate).trim();
  if (place?.workDate && String(place.workDate).trim()) return String(place.workDate).trim();
  return typeof todayWorkDate === 'function' ? todayWorkDate() : '';
}

function getDayCompletedEntries(dateStr) {
  if (!dateStr) return [];
  const store = readDailyCompletionStore();
  const arr = store[dateStr];
  if (!Array.isArray(arr)) return [];
  return arr.filter(item => item && item.id).map((item, idx) => ({
    ...item,
    order: idx + 1
  }));
}

function getDayCompletedMap(dateStr) {
  const map = new Map();
  for (const entry of getDayCompletedEntries(dateStr)) {
    map.set(entry.id, entry);
  }
  return map;
}

function getPlaceCompletionInfo(place, activeDate = '') {
  if (!place) return { done: false, order: 0, completedAt: 0, dateKey: '' };
  const dateKey = resolveCompletionDate(place, activeDate);
  if (!dateKey) return { done: false, order: 0, completedAt: 0, dateKey: '' };
  const id = workIdentity(place);
  const entry = getDayCompletedMap(dateKey).get(id);
  if (!entry) return { done: false, order: 0, completedAt: 0, dateKey };
  return { done: true, order: entry.order, completedAt: entry.completedAt || 0, dateKey };
}

// Đánh dấu / bỏ đánh dấu hoàn thành thủ công cho 1 khách hàng trong ngày (không tự động tích).
function togglePlaceCompleted(place, activeDate = '') {
  if (!place) return { done: false, order: 0, dateKey: '' };
  const dateKey = resolveCompletionDate(place, activeDate);
  if (!dateKey) return { done: false, order: 0, dateKey: '' };

  const id = workIdentity(place);
  const store = readDailyCompletionStore();
  const current = Array.isArray(store[dateKey]) ? store[dateKey].filter(x => x && x.id) : [];
  const existingIdx = current.findIndex(x => x.id === id);

  let done = false;
  let order = 0;
  if (existingIdx >= 0) {
    current.splice(existingIdx, 1);
    done = false;
  } else {
    current.push({
      id,
      name: place.name || 'Địa điểm',
      code: place.code || '',
      workDate: place.workDate || dateKey,
      lat: place.lat,
      lon: place.lon,
      completedAt: Date.now()
    });
    done = true;
    order = current.length;
  }

  if (current.length) store[dateKey] = current;
  else delete store[dateKey];
  writeDailyCompletionStore(store);

  if (typeof syncNativeQuickState === 'function') syncNativeQuickState();
  return { done, order, dateKey };
}

function clearDayCompleted(dateStr) {
  if (!dateStr) return false;
  const store = readDailyCompletionStore();
  delete store[dateStr];
  const ok = writeDailyCompletionStore(store);
  if (ok && typeof syncNativeQuickState === 'function') syncNativeQuickState();
  return ok;
}

function getAllProgressDates() {
  const set = new Set();
  const today = typeof todayWorkDate === 'function' ? todayWorkDate() : '';
  if (today) set.add(today);
  for (const p of list('saved')) {
    if (p.workDate) set.add(p.workDate);
  }
  const store = readDailyCompletionStore();
  for (const k of Object.keys(store)) {
    if (Array.isArray(store[k]) && store[k].length) set.add(k);
  }
  return [...set].sort((a, b) => {
    const iso = x => x.split('/').reverse().join('');
    return iso(a).localeCompare(iso(b));
  });
}

function formatTimeHM(ts) {
  if (!Number.isFinite(ts) || ts <= 0) return '';
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}
