// Kiểm thử tự động: tiến độ hoàn thành thủ công theo ngày, loại trừ khách đã xong, kéo thả mọi chế độ, Thiết lập thông minh và tối ưu quãng đường.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const assetsDir = new URL('../app/src/main/assets/', import.meta.url);

// 1. Kiểm thử workday-progress.js (tích ✓ thủ công theo ngày, giữ thứ tự #1, #2, #3, tách riêng từng ngày).
const store = new Map();
const progressCtx = {
  localStorage: {
    getItem: k => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: k => store.delete(k)
  },
  workIdentity: p => p.id || `${p.workDate || ''}|${p.name}|${p.lat},${p.lon}`,
  todayWorkDate: () => '15/12/2026',
  list: () => [
    { id: 'a', name: 'Nhà thuốc A', workDate: '15/12/2026', lat: 21.59, lon: 105.83 },
    { id: 'b', name: 'Nhà thuốc B', workDate: '15/12/2026', lat: 21.60, lon: 105.84 },
    { id: 'c', name: 'Nhà thuốc C', workDate: '15/12/2026', lat: 21.61, lon: 105.85 },
    { id: 'd', name: 'Nhà thuốc D', workDate: '16/12/2026', lat: 21.62, lon: 105.86 }
  ],
  Map, Set, Array, Object, Number, String, Date, JSON, Math
};
vm.createContext(progressCtx);
vm.runInContext(fs.readFileSync(new URL('workday-progress.js', assetsDir), 'utf8'), progressCtx, { filename: 'workday-progress.js' });

const pA = { id: 'a', name: 'Nhà thuốc A', workDate: '15/12/2026', lat: 21.59, lon: 105.83 };
const pB = { id: 'b', name: 'Nhà thuốc B', workDate: '15/12/2026', lat: 21.60, lon: 105.84 };
const pC = { id: 'c', name: 'Nhà thuốc C', workDate: '15/12/2026', lat: 21.61, lon: 105.85 };
const pD = { id: 'd', name: 'Nhà thuốc D', workDate: '16/12/2026', lat: 21.62, lon: 105.86 };

// Ban đầu chưa có khách nào tự động hoàn thành
assert.equal(progressCtx.getPlaceCompletionInfo(pA, '15/12/2026').done, false);

// Đánh dấu thủ công theo thứ tự B -> A -> C
const r1 = progressCtx.togglePlaceCompleted(pB, '15/12/2026');
const r2 = progressCtx.togglePlaceCompleted(pA, '15/12/2026');
const r3 = progressCtx.togglePlaceCompleted(pC, '15/12/2026');
assert.deepEqual([r1.done, r1.order], [true, 1]);
assert.deepEqual([r2.done, r2.order], [true, 2]);
assert.deepEqual([r3.done, r3.order], [true, 3]);

// Thứ tự đã làm việc trong ngày 15/12 phải đúng B (#1), A (#2), C (#3)
assert.deepEqual(progressCtx.getDayCompletedEntries('15/12/2026').map(x => x.id), ['b', 'a', 'c']);
// Ngày 16/12 độc lập hoàn toàn
assert.equal(progressCtx.getDayCompletedEntries('16/12/2026').length, 0);
progressCtx.togglePlaceCompleted(pD, '16/12/2026');
assert.deepEqual(progressCtx.getDayCompletedEntries('16/12/2026').map(x => x.id), ['d']);

// Bỏ tích A -> danh sách còn B (#1), C (#2)
const uncheckA = progressCtx.togglePlaceCompleted(pA, '15/12/2026');
assert.equal(uncheckA.done, false);
assert.deepEqual(progressCtx.getDayCompletedEntries('15/12/2026').map(x => [x.id, x.order]), [['b', 1], ['c', 2]]);

// Làm mới ngày 15/12 không ảnh hưởng ngày 16/12
progressCtx.clearDayCompleted('15/12/2026');
assert.equal(progressCtx.getDayCompletedEntries('15/12/2026').length, 0);
assert.equal(progressCtx.getDayCompletedEntries('16/12/2026').length, 1);

// 2. Kiểm thử route-coords.js tối ưu tuyến đường trên tập 16 điểm zíc-zắc.
const routeCtx = {
  localStorage: { getItem: () => null, setItem: () => {} },
  Map, Set, Array, Number, String, Math, JSON, Date, Int32Array, Uint8Array, window: {}
};
vm.createContext(routeCtx);
vm.runInContext(fs.readFileSync(new URL('route-coords.js', assetsDir), 'utf8'), routeCtx, { filename: 'route-coords.js' });

// Tạo 16 điểm nằm dọc tuyến thẳng nhưng bị xáo trộn zíc-zắc
const shuffled = [0, 15, 2, 13, 4, 11, 6, 9, 1, 14, 3, 12, 5, 10, 7, 8].map((k, index) => ({
  index,
  place: { id: 'p' + k, name: 'Điểm ' + k, lat: 21.58 + k * 0.004, lon: 105.82 + (k % 2) * 0.0005 }
}));
const rawSeq = routeCtx.buildFallbackSequential(shuffled);
const optimized = routeCtx.optimizeDayRoute(shuffled, null);
assert.ok(optimized.totalMeters < rawSeq.totalMeters * 0.35, `Tuyến tối ưu (${optimized.totalMeters}m) phải ngắn hơn nhiều so với zíc-zắc (${rawSeq.totalMeters}m)`);

// 3. Kiểm tra các thành phần UI mới trong library.js & responsive.js
const libraryJs = fs.readFileSync(new URL('library.js', assetsDir), 'utf8');
const responsiveJs = fs.readFileSync(new URL('responsive.js', assetsDir), 'utf8');
assert.ok(libraryJs.includes("libraryTab === 'saved' && !trimmedQuery && libraryFilteredRows.length >= 2"), 'Kéo thả phải bật ở mọi chế độ trong Đã lưu');
assert.ok(libraryJs.includes('subTabRemaining') && libraryJs.includes('subTabCompleted'), 'Gần đây phải có 2 tab Chưa xong và Đã làm theo thứ tự');
assert.ok(libraryJs.includes('openQuickMoveDialog'), 'Phải có nút đổi thứ tự nhanh 1 chạm khi chạm tay cầm');
assert.ok(libraryJs.includes('includeDoneBtn'), 'Gợi ý tuyến phải có nút lọc chỉ khách chưa xong / cả đã xong');
assert.ok(responsiveJs.includes('getSystemHealth') && responsiveJs.includes('settings-acc'), 'Thiết lập thông minh phải có bảng sức khỏe và Accordion gọn gàng');
assert.ok(!responsiveJs.includes('Thu nhỏ khung hình'), 'Vẫn giữ đúng yêu cầu không có Thu nhỏ khung hình');

console.log(`PASS: Daily completion progress, 2-tab history, drag-all-modes, smart settings, and offline route optimization (${Math.round(rawSeq.totalMeters)}m -> ${Math.round(optimized.totalMeters)}m).`);
