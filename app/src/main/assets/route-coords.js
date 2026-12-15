// Tự nhận diện tọa độ Việt Nam, định tuyến đường bộ thực tế (Xe máy / Ô tô), lưu thứ tự tự kéo thả và vẽ bám đường phố.
const ROUTE_VEHICLE_KEY = 'pinlyRouteVehicle';
const ROUTE_OBJECTIVE_KEY = 'pinlyRouteObjective';
const ROUTE_START_MODE_KEY = 'pinlyRouteStartMode';
const ROUTE_INCLUDE_DONE_KEY = 'pinlyRouteIncludeDone';
const CUSTOM_ROUTES_KEY = 'pinlyCustomRoutes';
const MAX_ROAD_ROUTE_STOPS = 60;

const realRoadCache = new Map();
const pendingRoadCallbacks = new Map();
let roadReqSeq = 0;

function getRouteVehicle() {
  return localStorage.getItem(ROUTE_VEHICLE_KEY) === 'car' ? 'car' : 'motorbike';
}

function setRouteVehicle(v) {
  const next = v === 'car' ? 'car' : 'motorbike';
  try { localStorage.setItem(ROUTE_VEHICLE_KEY, next); } catch (_) {}
  return next;
}

function getRouteObjective() {
  return localStorage.getItem(ROUTE_OBJECTIVE_KEY) === 'duration' ? 'duration' : 'distance';
}

function setRouteObjective(obj) {
  const next = obj === 'duration' ? 'duration' : 'distance';
  try { localStorage.setItem(ROUTE_OBJECTIVE_KEY, next); } catch (_) {}
  return next;
}

function getRouteStartMode() {
  return localStorage.getItem(ROUTE_START_MODE_KEY) === 'pin' ? 'pin' : 'auto';
}

function setRouteStartMode(m) {
  const next = m === 'pin' ? 'pin' : 'auto';
  try { localStorage.setItem(ROUTE_START_MODE_KEY, next); } catch (_) {}
  return next;
}

// Mặc định chỉ tối ưu tuyến cho khách CHƯA hoàn thành trong ngày; có thể bật tính cả khách đã xong nếu cần.
function getRouteIncludeDone() {
  return localStorage.getItem(ROUTE_INCLUDE_DONE_KEY) === '1';
}

function setRouteIncludeDone(includeDone) {
  const next = Boolean(includeDone);
  try { localStorage.setItem(ROUTE_INCLUDE_DONE_KEY, next ? '1' : '0'); } catch (_) {}
  return next;
}

function customRouteKey(dateStr) {
  return dateStr ? `date:${dateStr}` : 'date:__all__';
}

function readCustomRoutesMap() {
  try {
    const obj = JSON.parse(localStorage.getItem(CUSTOM_ROUTES_KEY) || '{}');
    return obj && typeof obj === 'object' ? obj : {};
  } catch (_) {
    return {};
  }
}

function getCustomRouteOrder(dateStr) {
  const map = readCustomRoutesMap();
  const ids = map[customRouteKey(dateStr)];
  return Array.isArray(ids) && ids.length ? ids : null;
}

function saveCustomRouteOrder(dateStr, ids) {
  const map = readCustomRoutesMap();
  map[customRouteKey(dateStr)] = ids;
  try { localStorage.setItem(CUSTOM_ROUTES_KEY, JSON.stringify(map)); } catch (_) {}
}

function clearCustomRouteOrder(dateStr) {
  const map = readCustomRoutesMap();
  delete map[customRouteKey(dateStr)];
  try { localStorage.setItem(CUSTOM_ROUTES_KEY, JSON.stringify(map)); } catch (_) {}
}

function applyCustomRouteOrder(rows, dateStr) {
  const customIds = getCustomRouteOrder(dateStr);
  if (!customIds) return null;
  const posMap = new Map();
  customIds.forEach((id, i) => posMap.set(id, i));
  let matchedCount = 0;
  for (const r of rows) if (posMap.has(workIdentity(r.place))) matchedCount++;
  if (matchedCount < 2) return null;
  return [...rows].sort((a, b) => {
    const pa = posMap.has(workIdentity(a.place)) ? posMap.get(workIdentity(a.place)) : 1e9 + a.index;
    const pb = posMap.has(workIdentity(b.place)) ? posMap.get(workIdentity(b.place)) : 1e9 + b.index;
    return pa - pb;
  });
}

// Chuẩn hóa 1 giá trị tọa độ, hỗ trợ ký hiệu độ/hướng (° N S E W), dấu ngoặc và tự động chèn dấu chấm cho dữ liệu Việt Nam (vd: 216099089 -> 21.6099089, 105806949 -> 105.806949).
function normalizeVietnamCoordinate(raw, axis = 'auto') {
  const original = String(raw == null ? '' : raw).trim();
  if (!original) return { value: NaN, formatted: '', autoFormatted: false, detectedAxis: null };

  // Xác định dấu âm nếu có hướng Nam (S) hoặc Tây (W)
  const dirMatch = original.match(/[°º]?\s*([NSEWnsew])\s*$/);
  const dirLetter = dirMatch ? dirMatch[1].toUpperCase() : '';
  const signFromDir = (dirLetter === 'S' || dirLetter === 'W') ? -1 : 1;

  // Lọc bỏ nhãn thừa (lat:, lon:, vĩ độ:, kinh độ:), ký hiệu độ °, ngoặc, dấu nháy và chữ hướng
  let cleaned = original
    .replace(/^(?:lat(?:itude)?|lon(?:gitude)?|lng|v[ĩi]\s*[đd][ộo]|kinh\s*[đd][ộo]|[xy])\s*[:=]\s*/i, '')
    .replace(/[°º'"()\[\]]/g, '')
    .replace(/[NSEWnsew]\s*$/g, '')
    .replace(/\s+/g, '')
    .replace(',', '.');

  if (!cleaned) return { value: NaN, formatted: '', autoFormatted: false, detectedAxis: null };

  const hasDecimal = cleaned.includes('.');
  let direct = Number(cleaned);
  if (Number.isFinite(direct) && signFromDir < 0 && direct > 0) {
    direct = -direct;
    cleaned = String(direct);
  }

  if (hasDecimal && Number.isFinite(direct)) {
    const validForAxis = axis === 'lat' ? Math.abs(direct) <= 90 : Math.abs(direct) <= 180;
    if (validForAxis) {
      let detectedAxis = null;
      if (direct >= 8 && direct <= 24) detectedAxis = 'lat';
      else if (direct >= 102 && direct <= 110) detectedAxis = 'lon';
      return { value: direct, formatted: cleaned, autoFormatted: false, detectedAxis };
    }
  }

  if (!hasDecimal && Number.isFinite(direct)) {
    if (axis === 'lat' && Math.abs(direct) <= 90) {
      return { value: direct, formatted: String(direct), autoFormatted: false, detectedAxis: direct >= 8 && direct <= 24 ? 'lat' : null };
    }
    if (axis === 'lon' && Math.abs(direct) <= 180) {
      return { value: direct, formatted: String(direct), autoFormatted: false, detectedAxis: direct >= 102 && direct <= 110 ? 'lon' : null };
    }
    if (axis === 'auto' && Math.abs(direct) <= 180 && ((direct >= 8 && direct <= 24) || (direct >= 102 && direct <= 110))) {
      return { value: direct, formatted: String(direct), autoFormatted: false, detectedAxis: direct >= 102 ? 'lon' : 'lat' };
    }
  }

  if (/^\d{3,15}$/.test(cleaned)) {
    const prefix3 = Number(cleaned.slice(0, 3));
    const prefix2 = Number(cleaned.slice(0, 2));
    const prefix1 = Number(cleaned.slice(0, 1));

    if (cleaned.length >= 4 && prefix3 >= 102 && prefix3 <= 109 && axis !== 'lat') {
      const formatted = `${cleaned.slice(0, 3)}.${cleaned.slice(3)}`;
      return { value: Number(formatted), formatted, autoFormatted: true, detectedAxis: 'lon' };
    }
    if (axis !== 'lon') {
      if (cleaned.length >= 3 && prefix2 >= 10 && prefix2 <= 23) {
        const formatted = `${cleaned.slice(0, 2)}.${cleaned.slice(2)}`;
        return { value: Number(formatted), formatted, autoFormatted: true, detectedAxis: 'lat' };
      }
      if (cleaned.length >= 3 && (prefix1 === 8 || prefix1 === 9)) {
        const formatted = `${cleaned.slice(0, 1)}.${cleaned.slice(1)}`;
        return { value: Number(formatted), formatted, autoFormatted: true, detectedAxis: 'lat' };
      }
    }
    if (cleaned.length >= 4 && prefix3 >= 102 && prefix3 <= 109) {
      const formatted = `${cleaned.slice(0, 3)}.${cleaned.slice(3)}`;
      return { value: Number(formatted), formatted, autoFormatted: true, detectedAxis: 'lon' };
    }
    if (cleaned.length >= 3 && prefix2 >= 10 && prefix2 <= 23) {
      const formatted = `${cleaned.slice(0, 2)}.${cleaned.slice(2)}`;
      return { value: Number(formatted), formatted, autoFormatted: true, detectedAxis: 'lat' };
    }
    if (cleaned.length >= 3 && (prefix1 === 8 || prefix1 === 9)) {
      const formatted = `${cleaned.slice(0, 1)}.${cleaned.slice(1)}`;
      return { value: Number(formatted), formatted, autoFormatted: true, detectedAxis: 'lat' };
    }
  }

  return { value: NaN, formatted: cleaned, autoFormatted: false, detectedAxis: null };
}

// Bóc tách cặp tọa độ từ chuỗi sao chép thực tế: "21.59, 105.83", "21.59°N 105.83°E", "(21.59; 105.83)", "Lat: 21.59 Lon: 105.83", link Google Maps (@lat,lon hoặc ?q=lat,lon), tab từ Excel, hoặc 2 số liền Việt Nam.
function extractCoordinatePairFromText(raw) {
  const s = String(raw == null ? '' : raw).trim();
  if (!s) return null;

  // Trường hợp 1: Liên kết Google Maps dạng @lat,lon hoặc ?q=lat,lon hoặc query=lat,lon hoặc ll=lat,lon
  const urlMatch = s.match(/(?:@|[?&](?:q|query|ll|destination)=|\/place\/)([+-]?\d{1,3}\.\d+)\s*,\s*([+-]?\d{1,3}\.\d+)/i);
  if (urlMatch) {
    const parsed = parseVietnamLatLonPair(urlMatch[1], urlMatch[2]);
    if (parsed.valid) return parsed;
  }

  // Trường hợp 2: Chuỗi có nhãn hoặc cặp số phân tách bởi dấu phẩy, chấm phẩy, gạch đứng, tab, xuống dòng hoặc khoảng trắng
  const cleaned = s
    .replace(/^(?:tọa\s*[đd][ộo]|coords?|coordinates?)\s*[:=]\s*/i, '')
    .replace(/(?:lat(?:itude)?|lon(?:gitude)?|lng|v[ĩi]\s*[đd][ộo]|kinh\s*[đd][ộo])\s*[:=]\s*/gi, ' ')
    .replace(/[()\[\]"']/g, ' ')
    .trim();

  // Tách 2 token số có thể đi kèm dấu thập phân chấm/phẩy (khi phân tách bằng khoảng trắng/chấm phẩy/xuống dòng) hoặc dấu độ/hướng (kể cả khi đảo ngược E/N)
  const pairRegex = /^([+-]?\d+(?:[.,]\d+)?\s*[°º]?\s*[NSEWnsew]?)\s*[,;|\t\r\n/]+\s*([+-]?\d+(?:[.,]\d+)?\s*[°º]?\s*[NSEWnsew]?)$|^([+-]?\d+(?:[.,]\d+)?\s*[°º]?\s*[NSEWnsew]?)\s+([+-]?\d+(?:[.,]\d+)?\s*[°º]?\s*[NSEWnsew]?)$/;
  const match = cleaned.match(pairRegex);
  if (match) {
    const rawA = match[1] || match[3];
    const rawB = match[2] || match[4];
    const parsed = parseVietnamLatLonPair(rawA, rawB);
    if (parsed.valid) return parsed;
  }

  return null;
}

// Định dạng tọa độ giữ độ chính xác sạch (tối đa 7 chữ số thập phân, bỏ số 0 thừa ở cuối).
function formatCoordClean(num) {
  if (!Number.isFinite(num)) return '';
  return Number(num.toFixed(7)).toString();
}

// Chuẩn hóa một cặp (vĩ độ, kinh độ) — tự chèn dấu chấm Việt Nam và tự sửa kể cả khi gõ đảo ngược không dấu chấm.
function parseVietnamLatLonPair(rawLat, rawLon) {
  const inVnBox = (la, lo) => Number.isFinite(la) && Number.isFinite(lo) && la >= 8 && la <= 24 && lo >= 102 && lo <= 110;

  const directLat = normalizeVietnamCoordinate(rawLat, 'lat');
  const directLon = normalizeVietnamCoordinate(rawLon, 'lon');
  let lat = directLat.value, lon = directLon.value, swapped = false;
  let latFormatted = directLat.formatted, lonFormatted = directLon.formatted;
  let autoFormatted = directLat.autoFormatted || directLon.autoFormatted;

  if (!inVnBox(lat, lon)) {
    const revLat = normalizeVietnamCoordinate(rawLon, 'lat');
    const revLon = normalizeVietnamCoordinate(rawLat, 'lon');
    if (inVnBox(revLat.value, revLon.value)) {
      lat = revLat.value;
      lon = revLon.value;
      latFormatted = revLat.formatted;
      lonFormatted = revLon.formatted;
      autoFormatted = revLat.autoFormatted || revLon.autoFormatted;
      swapped = true;
    } else if (Number.isFinite(lat) && Number.isFinite(lon) && lat >= 102 && lat <= 110 && lon >= 8 && lon <= 24) {
      [lat, lon] = [lon, lat];
      [latFormatted, lonFormatted] = [lonFormatted, latFormatted];
      swapped = true;
    }
  }
  const valid = Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;
  return { lat, lon, latFormatted, lonFormatted, swapped, autoFormatted, valid };
}

function haversineMeters(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const toRad = d => d * Math.PI / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const sLat = Math.sin(dLat / 2);
  const sLon = Math.sin(dLon / 2);
  const a = sLat * sLat + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * sLon * sLon;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
}

function formatDistance(meters) {
  if (!Number.isFinite(meters) || meters < 0) return '';
  if (meters < 1000) return `${Math.round(meters)} m`;
  return `${(meters / 1000).toFixed(meters >= 10000 ? 1 : 2).replace('.', ',')} km`;
}

function formatDuration(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return '';
  const mins = Math.max(1, Math.round(seconds / 60));
  if (mins < 60) return `${mins} phút`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m ? `${h}g ${m}p` : `${h} giờ`;
}

function formatShortDuration(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return '';
  const mins = Math.max(1, Math.round(seconds / 60));
  if (mins < 60) return `${mins}p`;
  return `${Math.floor(mins / 60)}g${mins % 60 ? (mins % 60) + 'p' : ''}`;
}

function computeOptimizedOrder(rows, startIdx) {
  const n = rows.length;
  const visited = new Uint8Array(n);
  const order = new Int32Array(n);
  let cur = startIdx;
  order[0] = cur;
  visited[cur] = 1;

  for (let step = 1; step < n; step++) {
    let best = -1, bestDist = Infinity;
    const pCur = rows[cur].place;
    for (let j = 0; j < n; j++) {
      if (visited[j]) continue;
      const pJ = rows[j].place;
      const d = haversineMeters(pCur.lat, pCur.lon, pJ.lat, pJ.lon);
      if (d < bestDist) { bestDist = d; best = j; }
    }
    order[step] = best;
    visited[best] = 1;
    cur = best;
  }

  if (n >= 4 && n <= 150) {
    const dist = (a, b) => {
      const pa = rows[order[a]].place, pb = rows[order[b]].place;
      return haversineMeters(pa.lat, pa.lon, pb.lat, pb.lon);
    };
    const totalOf = arr => {
      let sum = 0;
      for (let t = 1; t < n; t++) {
        const pa = rows[arr[t - 1]].place, pb = rows[arr[t]].place;
        sum += haversineMeters(pa.lat, pa.lon, pb.lat, pb.lon);
      }
      return sum;
    };
    let improved = true, rounds = 0;
    while (improved && rounds < 30) {
      improved = false;
      rounds++;
      // 1. 2-Opt loại bỏ đoạn cắt chéo.
      for (let i = 1; i < n - 1; i++) {
        for (let k = i + 1; k < n; k++) {
          const before = dist(i - 1, i) + (k + 1 < n ? dist(k, k + 1) : 0);
          const after = dist(i - 1, k) + (k + 1 < n ? dist(i, k + 1) : 0);
          if (after + 0.5 < before) {
            for (let l = i, r = k; l < r; l++, r--) {
              const tmp = order[l]; order[l] = order[r]; order[r] = tmp;
            }
            improved = true;
          }
        }
      }
      // 2. Or-Opt (dời cụm 1..3 điểm) tinh chỉnh triệt để hơn trên tuyến ngoại tuyến.
      if (n <= 80) {
        let curTotal = totalOf(order);
        for (let seg = 1; seg <= 3; seg++) {
          for (let i = 1; i <= n - seg; i++) {
            for (let dest = 1; dest <= n - seg; dest++) {
              if (dest === i) continue;
              const trial = new Int32Array(n);
              let idx = 0;
              for (let k = 0; k < n; k++) {
                if (k >= i && k < i + seg) continue;
                if (idx === dest) {
                  for (let s = 0; s < seg; s++) trial[idx++] = order[i + s];
                }
                trial[idx++] = order[k];
              }
              if (idx === dest) {
                for (let s = 0; s < seg; s++) trial[idx++] = order[i + s];
              }
              const nextTotal = totalOf(trial);
              if (nextTotal + 0.5 < curTotal) {
                order.set(trial);
                curTotal = nextTotal;
                improved = true;
              }
            }
          }
        }
      }
    }
  }

  let totalMeters = 0;
  for (let i = 1; i < n; i++) {
    const a = rows[order[i - 1]].place, b = rows[order[i]].place;
    totalMeters += haversineMeters(a.lat, a.lon, b.lat, b.lon);
  }
  return { order, totalMeters };
}

// Dự phòng ngoại tuyến (khi không có mạng hoặc danh sách quá 45 điểm).
function optimizeDayRoute(rows, anchorPoint) {
  const n = rows.length;
  if (n <= 1) {
    return {
      rows: rows.map((row, idx) => ({ ...row, routeOrder: idx + 1, legMeters: 0, legSeconds: 0 })),
      totalMeters: 0,
      totalSeconds: 0,
      realRoad: false,
      geometry: null
    };
  }
  if (n > 250) {
    const refLat = anchorPoint?.lat ?? rows[0].place.lat;
    const refLon = anchorPoint?.lon ?? rows[0].place.lon;
    const sorted = [...rows].sort((a, b) =>
      haversineMeters(refLat, refLon, a.place.lat, a.place.lon) -
      haversineMeters(refLat, refLon, b.place.lat, b.place.lon)
    );
    let totalMeters = 0;
    const out = sorted.map((row, i) => {
      const leg = i === 0 ? 0 : haversineMeters(sorted[i - 1].place.lat, sorted[i - 1].place.lon, row.place.lat, row.place.lon);
      totalMeters += leg;
      return { ...row, routeOrder: i + 1, legMeters: leg, legSeconds: 0 };
    });
    return { rows: out, totalMeters, totalSeconds: 0, realRoad: false, geometry: null };
  }

  let bestResult = null;
  let anchorStart = -1;
  if (anchorPoint && Number.isFinite(anchorPoint.lat) && Number.isFinite(anchorPoint.lon)) {
    let minD = Infinity;
    for (let i = 0; i < n; i++) {
      const d = haversineMeters(anchorPoint.lat, anchorPoint.lon, rows[i].place.lat, rows[i].place.lon);
      if (d < minD) { minD = d; anchorStart = i; }
    }
    if (minD <= 25000) bestResult = computeOptimizedOrder(rows, anchorStart);
  }

  if (!bestResult) {
    const candidates = new Set();
    if (n <= 32) {
      // Thử toàn bộ điểm đầu để tìm đường đi ngắn nhất toàn cục thực sự.
      for (let i = 0; i < n; i++) candidates.add(i);
    } else {
      candidates.add(0);
      let minLat = 0, maxLat = 0, minLon = 0, maxLon = 0;
      for (let i = 1; i < n; i++) {
        if (rows[i].place.lat < rows[minLat].place.lat) minLat = i;
        if (rows[i].place.lat > rows[maxLat].place.lat) maxLat = i;
        if (rows[i].place.lon < rows[minLon].place.lon) minLon = i;
        if (rows[i].place.lon > rows[maxLon].place.lon) maxLon = i;
      }
      [minLat, maxLat, minLon, maxLon].forEach(c => candidates.add(c));
      const step = Math.max(1, Math.floor(n / 16));
      for (let i = 0; i < n; i += step) candidates.add(i);
    }
    for (const startIdx of candidates) {
      const cand = computeOptimizedOrder(rows, startIdx);
      if (!bestResult || cand.totalMeters < bestResult.totalMeters) bestResult = cand;
    }
  }

  const ordered = [];
  let totalMeters = 0;
  for (let i = 0; i < n; i++) {
    const base = rows[bestResult.order[i]];
    const leg = i === 0 ? 0 : haversineMeters(
      rows[bestResult.order[i - 1]].place.lat,
      rows[bestResult.order[i - 1]].place.lon,
      base.place.lat,
      base.place.lon
    );
    totalMeters += leg;
    ordered.push({ ...base, routeOrder: i + 1, legMeters: leg, legSeconds: 0 });
  }
  return { rows: ordered, totalMeters, totalSeconds: 0, realRoad: false, geometry: null };
}

function buildFallbackSequential(rows) {
  let totalMeters = 0;
  const out = rows.map((row, i) => {
    const leg = i === 0 ? 0 : haversineMeters(rows[i - 1].place.lat, rows[i - 1].place.lon, row.place.lat, row.place.lon);
    totalMeters += leg;
    return { ...row, routeOrder: i + 1, legMeters: leg, legSeconds: 0 };
  });
  return { rows: out, totalMeters, totalSeconds: 0, realRoad: false, geometry: null };
}

// Đưa điểm gần vị trí ghim hiện tại lên đầu để làm điểm xuất phát cho định tuyến đường bộ thực tế.
function prepareRowsWithStartAnchor(rows, anchorPoint) {
  if (!anchorPoint || !Number.isFinite(anchorPoint.lat) || !Number.isFinite(anchorPoint.lon) || rows.length < 2) {
    return rows;
  }
  let minIdx = 0, minD = Infinity;
  for (let i = 0; i < rows.length; i++) {
    const d = haversineMeters(anchorPoint.lat, anchorPoint.lon, rows[i].place.lat, rows[i].place.lon);
    if (d < minD) { minD = d; minIdx = i; }
  }
  if (minD > 25000 || minIdx === 0) return rows;
  return [rows[minIdx], ...rows.slice(0, minIdx), ...rows.slice(minIdx + 1)];
}

function buildRoadCacheKey(rows, mode, vehicle, objective, fixedStart) {
  const sig = rows.map(r => `${r.place.lon.toFixed(5)},${r.place.lat.toFixed(5)}`).join(';');
  return `${mode}|${vehicle}|${objective}|${fixedStart ? 1 : 0}|${sig}`;
}

function applyRoadResponseToRows(inputRows, mode, data) {
  const orderedBase = (mode === 'trip' && Array.isArray(data.order) && data.order.length === inputRows.length)
    ? data.order.map(idx => inputRows[idx])
    : inputRows;
  const legDist = Array.isArray(data.legDistances) ? data.legDistances : [];
  const legDur = Array.isArray(data.legDurations) ? data.legDurations : [];
  const outRows = orderedBase.map((row, i) => ({
    ...row,
    routeOrder: i + 1,
    legMeters: i === 0 ? 0 : (Number(legDist[i - 1]) || 0),
    legSeconds: i === 0 ? 0 : (Number(legDur[i - 1]) || 0)
  }));
  const totalMeters = Number(data.totalDistance) || 0;
  const originalMeters = Number(data.originalDistance) || 0;
  const savedMeters = originalMeters > totalMeters ? (originalMeters - totalMeters) : 0;
  const savedPercent = originalMeters > 0 && savedMeters > 0 ? Math.round((savedMeters / originalMeters) * 100) : 0;
  return {
    rows: outRows,
    totalMeters,
    totalSeconds: Number(data.totalDuration) || 0,
    originalMeters,
    savedMeters,
    savedPercent,
    exactOptimal: Boolean(data.exactOptimal),
    realRoad: true,
    vehicle: data.vehicle || getRouteVehicle(),
    objective: data.objective || getRouteObjective(),
    geometry: Array.isArray(data.geometry) ? data.geometry : null
  };
}

// Nhận kết quả từ MainActivity.fetchRoadRoute().
function roadRouteResult(raw) {
  let data;
  try { data = JSON.parse(raw); } catch (_) { return; }
  const cb = pendingRoadCallbacks.get(data.requestId);
  if (!cb) return;
  pendingRoadCallbacks.delete(data.requestId);
  cb(data);
}

// Yêu cầu tính tuyến đường bộ thực tế (mode: 'trip' tối ưu ma trận toàn cục, 'route' giữ đúng thứ tự tự kéo thả).
function requestRealRoadRoute(rows, mode, vehicle, objective, startMode, anchorPoint, onDone) {
  const fixedStart = mode === 'trip' && startMode === 'pin';
  const prepared = fixedStart ? prepareRowsWithStartAnchor(rows, anchorPoint) : rows;
  if (prepared.length < 2 || prepared.length > MAX_ROAD_ROUTE_STOPS || !window.Android?.fetchRoadRoute) {
    const fb = mode === 'trip' ? optimizeDayRoute(prepared, fixedStart ? anchorPoint : null) : buildFallbackSequential(prepared);
    onDone({ ...fb, limited: prepared.length > MAX_ROAD_ROUTE_STOPS });
    return null;
  }

  const cacheKey = buildRoadCacheKey(prepared, mode, vehicle, objective, fixedStart);
  if (realRoadCache.has(cacheKey)) {
    const cached = applyRoadResponseToRows(prepared, mode, realRoadCache.get(cacheKey));
    onDone(cached);
    return null;
  }

  const requestId = `rr_${++roadReqSeq}_${Date.now()}`;
  const coordsStr = prepared.map(r => `${r.place.lon.toFixed(6)},${r.place.lat.toFixed(6)}`).join(';');
  pendingRoadCallbacks.set(requestId, data => {
    if (data && data.ok) {
      realRoadCache.set(cacheKey, data);
      if (realRoadCache.size > 30) realRoadCache.delete(realRoadCache.keys().next().value);
      onDone(applyRoadResponseToRows(prepared, mode, data));
    } else {
      const fb = mode === 'trip' ? optimizeDayRoute(prepared, fixedStart ? anchorPoint : null) : buildFallbackSequential(prepared);
      onDone({ ...fb, error: data?.error || 'Ngoại tuyến' });
    }
  });
  Android.fetchRoadRoute(requestId, mode, vehicle, coordsStr, objective, fixedStart);
  return requestId;
}

// Vẽ lộ trình bám sát đường bộ thực tế (hoặc đường dự phòng khi ngoại tuyến) lên bản đồ Leaflet.
let mapRouteLayer = null;
function clearRouteOnMap() {
  if (mapRouteLayer && typeof map !== 'undefined') {
    map.removeLayer(mapRouteLayer);
    mapRouteLayer = null;
  }
  const pill = $('routeMapPill');
  if (pill) pill.hidden = true;
}

function showRouteOnMap(orderedRows, totalMeters, totalSeconds, geometry, labelText, isRealRoad, vehicle) {
  if (typeof map === 'undefined' || !orderedRows || !orderedRows.length) return;
  clearRouteOnMap();
  const group = L.layerGroup();
  const stopLatLngs = orderedRows.map(r => [r.place.lat, r.place.lon]);
  const linePath = (Array.isArray(geometry) && geometry.length >= 2) ? geometry : stopLatLngs;

  if (linePath.length >= 2) {
    if (isRealRoad && Array.isArray(geometry) && geometry.length >= 2) {
      // Vẽ đường bám đường phố thực tế gồm viền trắng mềm bên dưới + lõi tím sắc nét bên trên.
      L.polyline(linePath, { color: '#ffffff', weight: 6.5, opacity: 0.9, lineCap: 'round', lineJoin: 'round' }).addTo(group);
      L.polyline(linePath, { color: '#6c55e8', weight: 3.8, opacity: 0.95, lineCap: 'round', lineJoin: 'round' }).addTo(group);
    } else {
      L.polyline(linePath, { color: '#7360ea', weight: 3, opacity: 0.78, dashArray: '7 6' }).addTo(group);
    }
  }

  for (let i = 0; i < orderedRows.length; i++) {
    const row = orderedRows[i];
    const p = row.place;
    const num = row.routeOrder || (i + 1);
    const pinClass = i === 0 ? 'route-stop-pin pin-start' : (i === orderedRows.length - 1 ? 'route-stop-pin pin-end' : 'route-stop-pin');
    const stopMarker = L.marker([p.lat, p.lon], {
      icon: L.divIcon({
        className: pinClass,
        html: `<span>${num}</span>`,
        iconSize: [26, 26],
        iconAnchor: [13, 13]
      })
    });
    stopMarker.on('click', () => {
      pick(p.lat, p.lon, p.name, true);
      point = { ...p };
      localStorage.point = JSON.stringify(point);
      $('place').textContent = displayPlace(p);
      if (typeof syncNativeQuickState === 'function') syncNativeQuickState();
      const legInfo = row.legMeters ? ` · +${formatDistance(row.legMeters)}` : '';
      toast(`Điểm #${num}: ${p.name}${legInfo}`);
    });
    stopMarker.addTo(group);
  }

  mapRouteLayer = group.addTo(map);
  tab('map');
  setTimeout(() => {
    map.invalidateSize();
    if (linePath.length === 1) map.setView(linePath[0], 15);
    else map.fitBounds(L.latLngBounds(linePath), { padding: [36, 36], maxZoom: 16 });
  }, 80);

  const pill = $('routeMapPill');
  if (pill) {
    const textEl = $('routeMapPillText');
    const modeTag = isRealRoad ? (vehicle === 'car' ? '🚗 Ô tô' : '🏍 Xe máy') : 'Ước lượng';
    const durTag = totalSeconds > 0 ? ` · ~${formatDuration(totalSeconds)}` : '';
    if (textEl) textEl.textContent = `${modeTag} · ${orderedRows.length} điểm · ${formatDistance(totalMeters)}${durTag}`;
    pill.hidden = false;
  }
}
