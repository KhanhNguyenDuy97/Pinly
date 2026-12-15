// Smart search, ranking, safe highlighting, search history, and global autocomplete for Pinly.
const SEARCH_HISTORY_KEY = 'pinlySearchHistory';
const SEARCH_ALIASES = {
  nt: 'nha thuoc',
  hkd: 'ho kinh doanh',
  pk: 'phong kham',
  bv: 'benh vien',
  ch: 'cua hang',
  cty: 'cong ty',
  tt: 'trung tam',
  tp: 'thanh pho',
  hn: 'ha noi',
  hcm: 'ho chi minh'
};

function normalizeSearchText(text) {
  return String(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

function buildAcronym(normText) {
  if (!normText) return '';
  return normText.split(/\s+/).filter(Boolean).map(w => w[0]).join('');
}

function buildRowSearchIndex(place) {
  const nameRaw = String(place.name || '');
  const codeRaw = String(place.code || '');
  const dateRaw = String(place.workDate || '');
  const nameNorm = normalizeSearchText(nameRaw);
  const codeNorm = normalizeSearchText(codeRaw);
  const codeCompact = codeNorm.replace(/\s+/g, '');
  const dateNorm = normalizeSearchText(dateRaw);
  const dateShort = dateRaw ? dateRaw.replace(/^0/, '').replace(/\/0/g, '/') : '';
  const coordsNorm = `${place.lat} ${place.lon} ${place.lat.toFixed(5)} ${place.lon.toFixed(5)}`;
  const words = `${codeNorm} ${nameNorm}`.split(/\s+/).filter(Boolean);
  const acronym = buildAcronym(nameNorm);
  const combined = `${codeNorm} ${codeCompact} ${dateNorm} ${dateRaw.toLowerCase()} ${dateShort} ${nameNorm} ${coordsNorm}`;
  return { nameNorm, codeNorm, codeCompact, dateRaw, dateShort, words, acronym, combined };
}

// Damerau-Levenshtein <= 1 check for lightweight typo tolerance on terms with length >= 4.
function withinOneEdit(a, b) {
  const la = a.length, lb = b.length;
  if (Math.abs(la - lb) > 1) return false;
  if (a === b) return true;
  let i = 0, j = 0, diffs = 0;
  while (i < la && j < lb) {
    if (a[i] === b[j]) { i++; j++; continue; }
    diffs++;
    if (diffs > 1) return false;
    if (la === lb) {
      if (i + 1 < la && a[i] === b[j + 1] && a[i + 1] === b[j]) { i += 2; j += 2; }
      else { i++; j++; }
    } else if (la > lb) {
      i++;
    } else {
      j++;
    }
  }
  return diffs + (la - i) + (lb - j) <= 1;
}

function parseSmartQuery(rawQuery) {
  const trimmed = String(rawQuery || '').trim();
  if (!trimmed) return { empty: true, raw: '', norm: '', compact: '', terms: [], expandedTerms: [], highlightTerms: [] };
  const today = typeof todayWorkDate === 'function' ? todayWorkDate() : '';
  let norm = normalizeSearchText(trimmed);
  if (today && (norm === 'hom nay' || norm === 'today')) {
    norm = normalizeSearchText(today);
  }
  const rawTerms = norm.split(/\s+/).filter(Boolean);
  // Expand Vietnamese domain abbreviations like "nt" -> "nha thuoc" for flexible lookup.
  const expandedGroups = rawTerms.map(term => {
    const alias = SEARCH_ALIASES[term];
    return alias ? [term, ...alias.split(' ')] : [term];
  });
  const compact = norm.replace(/\s+/g, '');
  const rawLower = trimmed.toLowerCase();
  const dateLike = /^\d{1,2}\/\d{1,2}(?:\/\d{2,4})?$/.test(trimmed);
  const highlightTerms = [...new Set(rawTerms.flatMap(t => SEARCH_ALIASES[t] ? [t, ...SEARCH_ALIASES[t].split(' ')] : [t]))]
    .filter(t => t.length >= 1);
  return { empty: false, raw: trimmed, rawLower, norm, compact, terms: rawTerms, expandedGroups, dateLike, highlightTerms };
}

function scorePlaceRow(row, parsed) {
  if (parsed.empty) return 1;
  const idx = row.search || (row.search = buildRowSearchIndex(row.place));
  // Direct date shorthand match (e.g. "9/12" or "09/12").
  if (parsed.dateLike && idx.dateRaw) {
    const qClean = parsed.raw.replace(/^0/, '').replace(/\/0/g, '/');
    if (idx.dateRaw.includes(parsed.raw) || idx.dateShort.includes(qClean)) return 92;
  }
  if (idx.codeCompact && idx.codeCompact === parsed.compact) return 100;
  if (idx.codeCompact && parsed.compact.length >= 2 && idx.codeCompact.startsWith(parsed.compact)) return 90;
  if (idx.nameNorm && idx.nameNorm.startsWith(parsed.norm)) return 82;
  if (idx.nameNorm && idx.nameNorm.includes(parsed.norm)) return 74;
  if (idx.codeCompact && parsed.compact.length >= 2 && idx.codeCompact.includes(parsed.compact)) return 70;
  if (idx.combined.includes(parsed.rawLower) || idx.combined.includes(parsed.norm)) return 66;

  // Match all terms, supporting abbreviation expansion and mild typo tolerance.
  let allExact = true;
  let usedFuzzy = false;
  for (let g = 0; g < parsed.expandedGroups.length; g++) {
    const group = parsed.expandedGroups[g];
    const primary = group[0];
    const primaryHit = idx.combined.includes(primary);
    const aliasHit = group.length > 1 && group.slice(1).every(part => idx.combined.includes(part));
    if (primaryHit || aliasHit) continue;
    if (primary.length >= 4 && idx.words.some(w => w.length >= 3 && (withinOneEdit(primary, w) || withinOneEdit(primary, w.slice(0, primary.length))))) {
      usedFuzzy = true;
      continue;
    }
    allExact = false;
    break;
  }
  if (allExact) return usedFuzzy ? 40 : 60;

  // Acronym lookup (e.g. "ntnn" -> "Nha Thuoc Nam Nhan").
  if (parsed.compact.length >= 2 && idx.acronym && idx.acronym.includes(parsed.compact)) return 52;
  return 0;
}

function filterLibraryRows(rows, query, date, sort) {
  const parsed = parseSmartQuery(query);
  const matched = [];
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (date && row.place.workDate !== date) continue;
    const score = parsed.empty ? 1 : scorePlaceRow(row, parsed);
    if (score > 0) matched.push({ row, score });
  }
  if (!parsed.empty) {
    // Rank best matches first; break ties with user-selected sort order.
    const today = typeof todayWorkDate === 'function' ? todayWorkDate() : '';
    matched.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      const aToday = a.row.place.workDate === today ? 1 : 0;
      const bToday = b.row.place.workDate === today ? 1 : 0;
      if (bToday !== aToday) return bToday - aToday;
      if (sort === 'name' || sort === 'nameDesc') {
        const cmp = libraryCollator.compare(a.row.place.name, b.row.place.name);
        return (sort === 'nameDesc' ? -cmp : cmp) || a.row.index - b.row.index;
      }
      return a.row.index - b.row.index;
    });
    return matched.map(m => m.row);
  }
  const result = matched.map(m => m.row);
  if (sort !== 'recent') {
    result.sort((a, b) => {
      const comparison = libraryCollator.compare(a.place.name, b.place.name);
      return (sort === 'nameDesc' ? -comparison : comparison) || a.index - b.index;
    });
  }
  return result;
}

// Safely highlight matching substrings using DOM TextNodes + <mark> without innerHTML.
function renderHighlightedText(container, text, rawQuery) {
  container.replaceChildren();
  const str = String(text || '');
  const parsed = parseSmartQuery(rawQuery);
  if (parsed.empty || !str || !parsed.highlightTerms.length) {
    container.textContent = str;
    return;
  }
  // Map each normalized character back to its original character index.
  let normStr = '';
  const indexMap = [];
  for (let i = 0; i < str.length; i++) {
    const folded = str[i].normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'd').toLowerCase();
    for (let k = 0; k < folded.length; k++) {
      normStr += folded[k];
      indexMap.push(i);
    }
  }
  const mask = new Uint8Array(str.length);
  for (const term of parsed.highlightTerms) {
    if (!term) continue;
    let pos = normStr.indexOf(term);
    while (pos !== -1) {
      const startOrig = indexMap[pos];
      const endOrig = indexMap[pos + term.length - 1];
      for (let i = startOrig; i <= endOrig; i++) mask[i] = 1;
      pos = normStr.indexOf(term, pos + term.length);
    }
  }
  let i = 0;
  while (i < str.length) {
    const on = mask[i];
    let j = i + 1;
    while (j < str.length && mask[j] === on) j++;
    const slice = str.slice(i, j);
    if (on) {
      const mark = document.createElement('mark');
      mark.className = 'search-hl';
      mark.textContent = slice;
      container.append(mark);
    } else {
      container.append(document.createTextNode(slice));
    }
    i = j;
  }
}

function getSearchHistory() {
  try {
    const items = JSON.parse(localStorage.getItem(SEARCH_HISTORY_KEY) || '[]');
    return Array.isArray(items) ? items.filter(x => typeof x === 'string' && x.trim()).slice(0, 6) : [];
  } catch (_) {
    return [];
  }
}

function pushSearchHistory(query) {
  const clean = String(query || '').trim();
  if (clean.length < 2) return;
  const next = [clean, ...getSearchHistory().filter(x => x.toLowerCase() !== clean.toLowerCase())].slice(0, 6);
  try { localStorage.setItem(SEARCH_HISTORY_KEY, JSON.stringify(next)); } catch (_) {}
}

function removeSearchHistory(query) {
  const next = getSearchHistory().filter(x => x !== query);
  try { localStorage.setItem(SEARCH_HISTORY_KEY, JSON.stringify(next)); } catch (_) {}
}

// Parse direct coordinate input like "21.60582, 105.81992", "21.60°N 105.81°E", Google Maps URL, "216099089 105806949", or swapped VN pairs.
function parseDirectCoordinates(raw) {
  const s = String(raw || '').trim();
  if (typeof extractCoordinatePairFromText === 'function') {
    const extracted = extractCoordinatePairFromText(s);
    if (extracted) return extracted;
  }
  const match = s.match(/^([+-]?\d+(?:[.,]\d+)?)\s*[,;\s]\s*([+-]?\d+(?:[.,]\d+)?)$/);
  if (!match) return null;
  if (typeof parseVietnamLatLonPair === 'function') {
    const parsed = parseVietnamLatLonPair(match[1], match[2]);
    return parsed.valid ? parsed : null;
  }
  let a = Number(match[1].replace(',', '.'));
  let b = Number(match[2].replace(',', '.'));
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  let lat = a, lon = b, swapped = false;
  if (a >= 102 && a <= 110 && b >= 8 && b <= 24) {
    lat = b; lon = a; swapped = true;
  }
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  return { lat, lon, swapped, autoFormatted: false };
}

// Initialize instant autocomplete dropdown on the top address search bar.
function initGlobalSmartSearch() {
  const form = document.querySelector('form.search');
  const input = $('query');
  if (!form || !input || $('globalSearchSuggest')) return;

  // Thêm nút xóa nhanh × ngay bên phải trong thanh tìm kiếm trên cùng (không còn nút Tìm thừa).
  const clearBtn = document.createElement('button');
  clearBtn.type = 'button';
  clearBtn.id = 'clearGlobalQuery';
  clearBtn.className = 'search-clear';
  clearBtn.textContent = '×';
  clearBtn.setAttribute('aria-label', 'Xóa nội dung tìm kiếm');
  clearBtn.hidden = true;
  form.append(clearBtn);

  const dropdown = document.createElement('div');
  dropdown.id = 'globalSearchSuggest';
  dropdown.className = 'search-suggest';
  dropdown.hidden = true;
  document.body.append(dropdown);

  let suggestTimer = null;

  function positionDropdown() {
    const rect = form.getBoundingClientRect();
    dropdown.style.top = `${Math.round(rect.bottom + 4)}px`;
    dropdown.style.left = `${Math.max(8, Math.round(rect.left))}px`;
    dropdown.style.width = `${Math.min(window.innerWidth - 16, Math.round(rect.width))}px`;
  }

  function hideDropdown() {
    dropdown.hidden = true;
  }

  function renderSuggestions() {
    const q = input.value.trim();
    clearBtn.hidden = !q;
    dropdown.replaceChildren();
    if (!q) {
      const history = getSearchHistory();
      if (!history.length) { hideDropdown(); return; }
      const title = document.createElement('div');
      title.className = 'suggest-header';
      title.textContent = 'Tìm gần đây';
      dropdown.append(title);
      for (const item of history) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'suggest-item';
        const icon = document.createElement('span');
        icon.className = 'suggest-icon';
        icon.textContent = '◷';
        const text = document.createElement('span');
        text.className = 'suggest-text';
        text.textContent = item;
        btn.append(icon, text);
        btn.onmousedown = e => e.preventDefault();
        btn.onclick = () => { input.value = item; renderSuggestions(); input.focus(); };
        dropdown.append(btn);
      }
      positionDropdown();
      dropdown.hidden = false;
      return;
    }

    const directCoords = parseDirectCoordinates(q);
    if (directCoords) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'suggest-item suggest-coords';
      const icon = document.createElement('span');
      icon.className = 'suggest-icon';
      icon.textContent = '⌖';
      const body = document.createElement('span');
      body.className = 'suggest-body';
      const title = document.createElement('strong');
      title.textContent = `Đi tới tọa độ ${directCoords.lat.toFixed(5)}, ${directCoords.lon.toFixed(5)}`;
      const sub = document.createElement('small');
      sub.textContent = directCoords.swapped ? 'Đã tự động nhận diện thứ tự vĩ độ / kinh độ' : 'Nhấn để đặt ghim ngay trên bản đồ';
      body.append(title, sub);
      btn.append(icon, body);
      btn.onmousedown = e => e.preventDefault();
      btn.onclick = () => {
        hideDropdown();
        tab('map');
        pick(directCoords.lat, directCoords.lon, 'Tọa độ tìm nhanh');
        pushSearchHistory(q);
        toast('Đã đặt ghim theo tọa độ vừa nhập.');
      };
      dropdown.append(btn);
    }

    const today = typeof todayWorkDate === 'function' ? todayWorkDate() : '';
    const savedRows = filterLibraryRows(collectionRows('saved'), q, '', 'recent').slice(0, 5);
    if (savedRows.length) {
      const header = document.createElement('div');
      header.className = 'suggest-header';
      header.textContent = 'Trong danh sách đã lưu';
      dropdown.append(header);
      for (const row of savedRows) {
        const p = row.place;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'suggest-item';
        const icon = document.createElement('span');
        icon.className = 'suggest-icon';
        icon.textContent = p.workDate === today ? '★' : '♡';
        const body = document.createElement('span');
        body.className = 'suggest-body';
        const title = document.createElement('strong');
        renderHighlightedText(title, displayPlace(p), q);
        const sub = document.createElement('small');
        sub.textContent = `${p.workDate ? (p.workDate === today ? `${p.workDate} · Hôm nay` : p.workDate) : 'Chưa có ngày'} · ${p.lat.toFixed(5)}, ${p.lon.toFixed(5)}`;
        body.append(title, sub);
        btn.append(icon, body);
        btn.onmousedown = e => e.preventDefault();
        btn.onclick = () => {
          hideDropdown();
          pushSearchHistory(q);
          openPlace('saved', row.index);
        };
        dropdown.append(btn);
      }
    }

    if (q.length >= 2 && !directCoords) {
      const geoBtn = document.createElement('button');
      geoBtn.type = 'button';
      geoBtn.className = 'suggest-item suggest-geo';
      const icon = document.createElement('span');
      icon.className = 'suggest-icon';
      icon.textContent = '⌕';
      const body = document.createElement('span');
      body.className = 'suggest-body';
      const title = document.createElement('strong');
      title.textContent = `Tìm địa chỉ trên bản đồ: “${q}”`;
      const sub = document.createElement('small');
      sub.textContent = 'Tìm đường phố, tỉnh thành qua dịch vụ địa chỉ của máy';
      body.append(title, sub);
      geoBtn.append(icon, body);
      geoBtn.onmousedown = e => e.preventDefault();
      geoBtn.onclick = () => { hideDropdown(); runGlobalAddressSearch(q); };
      dropdown.append(geoBtn);
    }

    if (dropdown.childElementCount) {
      positionDropdown();
      dropdown.hidden = false;
    } else {
      hideDropdown();
    }
  }

  function runGlobalAddressSearch(q) {
    const clean = String(q || input.value || '').trim();
    if (clean.length < 2) { toast('Nhập ít nhất 2 ký tự.'); return; }
    const direct = parseDirectCoordinates(clean);
    if (direct) {
      hideDropdown();
      tab('map');
      pick(direct.lat, direct.lon, 'Tọa độ tìm nhanh');
      pushSearchHistory(clean);
      toast('Đã đặt ghim theo tọa độ vừa nhập.');
      return;
    }
    pushSearchHistory(clean);
    hideDropdown();
    if (pending) return;
    pending = true;
    toast('Đang tìm địa chỉ…');
    Android.search(clean);
  }

  // Override default search() so pressing Enter or the Tìm button uses smart coordinate/address handling.
  window.search = () => runGlobalAddressSearch(input.value);

  clearBtn.onclick = () => {
    input.value = '';
    clearBtn.hidden = true;
    renderSuggestions();
    input.focus();
  };

  input.addEventListener('focus', () => renderSuggestions());
  input.addEventListener('input', event => {
    clearBtn.hidden = !input.value.trim();
    clearTimeout(suggestTimer);
    if (!event.isComposing) suggestTimer = setTimeout(renderSuggestions, 120);
  });
  input.addEventListener('compositionend', () => {
    clearTimeout(suggestTimer);
    suggestTimer = setTimeout(renderSuggestions, 120);
  });
  input.addEventListener('keydown', event => {
    if (event.key === 'Escape') hideDropdown();
  });
  document.addEventListener('click', event => {
    if (!form.contains(event.target) && !dropdown.contains(event.target)) hideDropdown();
  });
  window.addEventListener('resize', () => { if (!dropdown.hidden) positionDropdown(); });
}
