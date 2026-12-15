// Kiểm thử tự động: copy/paste tọa độ, thiết lập nút tròn (bỏ PiP) và trạng thái GPS sẵn sàng.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const assetsDir = new URL('../app/src/main/assets/', import.meta.url);

// 1. Nạp route-coords.js vào sandbox để kiểm thử mọi tình huống copy/paste tọa độ thực tế.
const sandbox = {
  localStorage: { getItem: () => null, setItem: () => {} },
  Map, Set, Array, Number, String, Math, JSON, Date, Int32Array, Uint8Array,
  window: {}
};
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(new URL('route-coords.js', assetsDir), 'utf8'), sandbox, { filename: 'route-coords.js' });

const {
  normalizeVietnamCoordinate,
  parseVietnamLatLonPair,
  extractCoordinatePairFromText,
  formatCoordClean
} = sandbox;

// Test chuẩn hóa số đơn có ký hiệu độ, nhãn, dấu ngoặc, hướng.
assert.equal(normalizeVietnamCoordinate('21.5912426°', 'lat').value, 21.5912426);
assert.equal(normalizeVietnamCoordinate('105.8352893°E', 'lon').value, 105.8352893);
assert.equal(normalizeVietnamCoordinate('Lat: 21.5912426', 'lat').value, 21.5912426);
assert.equal(normalizeVietnamCoordinate('216099089', 'lat').formatted, '21.6099089');
assert.equal(normalizeVietnamCoordinate('105806949', 'lon').formatted, '105.806949');
assert.equal(normalizeVietnamCoordinate('33.8688°S', 'lat').value, -33.8688);

// Test bóc tách cặp tọa độ từ các định dạng copy phổ biến (Google Maps, Zalo, Excel, đảo ngược).
const cases = [
  ['21.5912426, 105.8352893', 21.5912426, 105.8352893],
  ['21.5912426° , 105.8352893°', 21.5912426, 105.8352893],
  ['21.5912426°N 105.8352893°E', 21.5912426, 105.8352893],
  ['105.8352893°E, 21.5912426°N', 21.5912426, 105.8352893],
  ['(21.5912426; 105.8352893)', 21.5912426, 105.8352893],
  ['Lat: 21.5912426, Lon: 105.8352893', 21.5912426, 105.8352893],
  ['Vĩ độ: 21.5912426\nKinh độ: 105.8352893', 21.5912426, 105.8352893],
  ['21.5912426\t105.8352893', 21.5912426, 105.8352893],
  ['https://www.google.com/maps/@21.5912426,105.8352893,17z', 21.5912426, 105.8352893],
  ['https://maps.google.com/?q=21.5912426,105.8352893', 21.5912426, 105.8352893],
  ['216099089 105806949', 21.6099089, 105.806949],
  ['105806949, 216099089', 21.6099089, 105.806949]
];

for (const [input, expLat, expLon] of cases) {
  const res = extractCoordinatePairFromText(input);
  assert.ok(res && res.valid, `Phải nhận diện được chuỗi: ${input}`);
  assert.ok(Math.abs(res.lat - expLat) < 1e-7, `Sai vĩ độ cho "${input}": ${res.lat}`);
  assert.ok(Math.abs(res.lon - expLon) < 1e-7, `Sai kinh độ cho "${input}": ${res.lon}`);
}

// Test dữ liệu không hợp lệ phải trả về null / invalid.
assert.equal(extractCoordinatePairFromText('95.123, 105.835'), null);
assert.equal(extractCoordinatePairFromText('Nhà thuốc Minh Cầu'), null);
assert.equal(extractCoordinatePairFromText(''), null);
assert.equal(parseVietnamLatLonPair('91', '105').valid, false);

// Test formatCoordClean giữ đủ 7 số thập phân và loại bỏ số 0 vô nghĩa.
assert.equal(formatCoordClean(21.5912426), '21.5912426');
assert.equal(formatCoordClean(105.8352893), '105.8352893');
assert.equal(formatCoordClean(10.7769), '10.7769');

// 2. Kiểm tra Thiết lập ứng dụng chỉ còn nút tròn, đã bỏ hẳn "Thu nhỏ khung hình" / PiP.
const responsiveJs = fs.readFileSync(new URL('responsive.js', assetsDir), 'utf8');
const responsiveCss = fs.readFileSync(new URL('responsive.css', assetsDir), 'utf8');
assert.ok(responsiveJs.includes('settingsBubbleBtn'), 'Phải giữ nút Thu thành nút tròn');
assert.ok(!responsiveJs.includes('settingsPipBtn'), 'Không được còn nút Thu nhỏ khung hình');
assert.ok(!responsiveJs.includes('Thu nhỏ khung hình'), 'Không được còn văn bản Thu nhỏ khung hình');
assert.ok(!responsiveJs.includes('enterPipMode'), 'Không được còn lời gọi enterPipMode');
assert.ok(!responsiveCss.includes('.pip-mode'), 'Đã dọn CSS .pip-mode thừa');

// 3. Kiểm tra giao diện chính có cầu nối copyText native + nút copy/paste trong dialog + trạng thái GPS sẵn sàng.
const indexHtml = fs.readFileSync(new URL('index.html', assetsDir), 'utf8');
assert.ok(indexHtml.includes('Android.copyText'), 'Phải dùng Android.copyText cho sao chép tin cậy');
assert.ok(indexHtml.includes('copyPairBtn') && indexHtml.includes('pastePairBtn'), 'Dialog tọa độ phải có nút sao chép và dán');
assert.ok(indexHtml.includes('⏳ Đang chuyển GPS…'), 'Phải hiển thị trạng thái chờ khi GPS chưa chuyển xong');
assert.ok(indexHtml.includes('✓ Sẵn sàng'), 'Phải hiển thị ký hiệu ✓ Sẵn sàng khi GPS đã chuyển');

// 4. Kiểm tra tính năng Tự kiểm tra & Cập nhật trực tuyến (updater.js + Thiết lập).
const updaterJs = fs.readFileSync(new URL('updater.js', assetsDir), 'utf8');
assert.ok(updaterJs.includes('checkAppUpdate'), 'updater.js phải gọi Android.checkAppUpdate');
assert.ok(updaterJs.includes('downloadAndInstallUpdate'), 'updater.js phải gọi Android.downloadAndInstallUpdate');
assert.ok(responsiveJs.includes('settingsCheckUpdateBtn'), 'Thiết lập phải có nút Kiểm tra cập nhật');
assert.ok(indexHtml.includes('updater.js'), 'index.html phải nạp updater.js');

let modalOpens = 0, toastCount = 0;
const fakeDialog = { open: false, close() { this.open = false; }, addEventListener() {} };
const fakeBtn = { onclick: null, disabled: false, textContent: '', hidden: false, classList: { toggle() {}, add() {}, remove() {} } };
const updaterCtx = {
  window: {},
  localStorage: { getItem: () => '', setItem: () => {} },
  setTimeout: () => 0,
  $: id => (id === 'dialog' ? fakeDialog : fakeBtn),
  esc: s => String(s),
  modal: () => { modalOpens++; fakeDialog.open = true; },
  toast: () => { toastCount++; },
  Number, String, Math, JSON, Date
};
vm.createContext(updaterCtx);
vm.runInContext(updaterJs, updaterCtx, { filename: 'updater.js' });
assert.equal(updaterCtx.formatApkSize(541619), '529 KB');
assert.equal(updaterCtx.formatApkSize(2 * 1024 * 1024), '2,0 MB');
assert.ok(!updaterCtx.formatReleaseNotes('### Pinly 1.6.2\n- Sua loi copy\n- Tai truc tiep tep APK: https://github.com/x').includes('Tai truc tiep tep APK'));

// Khi mở app tự check: không có bản mới hoặc mất mạng -> im lặng bỏ qua (0 popup, 0 toast).
updaterCtx.appUpdateChecked(JSON.stringify({ ok: true, manual: false, hasUpdate: false, currentVersion: '1.6.5', latestVersion: '1.6.5' }));
updaterCtx.appUpdateChecked(JSON.stringify({ ok: false, manual: false, hasUpdate: false, error: 'Offline' }));
assert.equal(modalOpens, 0, 'Không có bản mới / mất mạng không được hiện popup');
assert.equal(toastCount, 0, 'Auto-check không được hiện toast làm phiền');

// Khi mở app tự check và CÓ bản mới -> hiện popup yêu cầu cập nhật ngay lập tức.
updaterCtx.appUpdateChecked(JSON.stringify({
  ok: true, manual: false, hasUpdate: true,
  currentVersion: '1.6.5', latestVersion: '1.6.6', tagName: 'v1.6.6',
  apkUrl: 'https://github.com/KhanhNguyenDuy97/Pinly/releases/download/v1.6.6/Pinly-v1.6.6.apk', apkSize: 580000
}));
assert.equal(modalOpens, 1, 'Có bản mới phải bật popup yêu cầu cập nhật ngay');

console.log(`PASS: ${cases.length} coordinate copy/paste cases, bubble-only settings, GPS readiness, and in-app updater checks.`);
