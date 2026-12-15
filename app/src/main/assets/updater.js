// Tự động kiểm tra nhanh bản mới khi mở app từ GitHub Releases (miễn phí).
// Nếu có bản mới -> hiện popup yêu cầu cập nhật ngay; nếu không có hoặc mất mạng -> im lặng bỏ qua.
let appVersionInfo = { versionName: '1.6.5', versionCode: 12, repo: 'KhanhNguyenDuy97/Pinly', releasesUrl: 'https://github.com/KhanhNguyenDuy97/Pinly/releases/latest' };
let latestUpdateState = null;
let updateCheckBusy = false;
let updateDownloadBusy = false;
// Chỉ nhớ trạng thái "Để sau" trong phiên hiện tại; lần mở app tiếp theo sẽ kiểm tra & nhắc lại nếu vẫn chưa cập nhật.
let dismissedTagInSession = '';
let pendingAutoUpdateModal = null;
let lastResumeAutoCheckMs = Date.now();

function initAppVersionInfo() {
  if (window.Android?.getAppVersionInfo) {
    try {
      const parsed = JSON.parse(Android.getAppVersionInfo());
      if (parsed && parsed.versionName) appVersionInfo = { ...appVersionInfo, ...parsed };
    } catch (_) {}
  }
}

function formatApkSize(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n <= 0) return '';
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
  return `${(n / (1024 * 1024)).toFixed(1).replace('.', ',')} MB`;
}

function formatReleaseNotes(raw) {
  const text = String(raw || '').trim();
  if (!text) return 'Bản cập nhật cải thiện độ ổn định và tính năng mới cho Pinly.';
  // Loại bỏ dòng liên kết tải dài hoặc tiêu đề markdown thừa để dễ đọc trên màn hình điện thoại.
  const lines = text
    .split(/\r?\n/)
    .map(l => l.replace(/^#+\s*/, '').trim())
    .filter(l => l && !/^-\s*Tai truc tiep tep APK:/i.test(l));
  return lines.slice(0, 8).join('\n') || text;
}

function setSettingsUpdateBadge(hasUpdate) {
  const navBtn = $('navSettings');
  if (navBtn) navBtn.classList.toggle('has-update', Boolean(hasUpdate));
}

function refreshSettingsUpdateCard() {
  const statusEl = $('settingsUpdateStatus');
  const checkBtn = $('settingsCheckUpdateBtn');
  const installBtn = $('settingsInstallUpdateBtn');
  if (!statusEl || !checkBtn) return;

  if (updateCheckBusy) {
    statusEl.textContent = 'Đang kết nối GitHub để kiểm tra bản mới…';
    checkBtn.disabled = true;
    checkBtn.textContent = 'Đang kiểm tra…';
    return;
  }

  checkBtn.disabled = false;
  checkBtn.textContent = '↻ Kiểm tra cập nhật';

  if (latestUpdateState?.ok && latestUpdateState.hasUpdate) {
    const sizeTag = formatApkSize(latestUpdateState.apkSize);
    statusEl.textContent = `Đã có bản mới v${latestUpdateState.latestVersion}${sizeTag ? ' (' + sizeTag + ')' : ''} — sẵn sàng cài đè trực tiếp.`;
    statusEl.classList.add('update-ready-text');
    if (installBtn) {
      installBtn.hidden = false;
      installBtn.textContent = `⬇ Cập nhật lên v${latestUpdateState.latestVersion}`;
    }
  } else if (latestUpdateState?.ok) {
    statusEl.textContent = `Bạn đang dùng phiên bản mới nhất (v${appVersionInfo.versionName}).`;
    statusEl.classList.remove('update-ready-text');
    if (installBtn) installBtn.hidden = true;
  } else if (latestUpdateState && !latestUpdateState.ok && latestUpdateState.manual) {
    statusEl.textContent = latestUpdateState.error || 'Chưa kiểm tra được bản cập nhật.';
    statusEl.classList.remove('update-ready-text');
    if (installBtn) installBtn.hidden = true;
  } else {
    statusEl.textContent = 'Tự động kiểm tra bản mới miễn phí từ GitHub Releases.';
    statusEl.classList.remove('update-ready-text');
    if (installBtn) installBtn.hidden = true;
  }
}

function checkForAppUpdate(manual = false) {
  if (!window.Android?.checkAppUpdate) {
    if (manual) toast('Tính năng cập nhật trực tuyến chỉ hoạt động trên ứng dụng Android.');
    return;
  }
  if (updateCheckBusy) return;
  updateCheckBusy = true;
  refreshSettingsUpdateCard();
  if (manual) toast('Đang kiểm tra phiên bản mới…');
  Android.checkAppUpdate(Boolean(manual));
}

function appUpdateChecked(raw) {
  updateCheckBusy = false;
  let info;
  try { info = JSON.parse(raw); } catch (_) { return; }
  latestUpdateState = info;
  if (info.currentVersion) {
    appVersionInfo.versionName = info.currentVersion;
    appVersionInfo.versionCode = info.currentVersionCode || appVersionInfo.versionCode;
  }
  setSettingsUpdateBadge(Boolean(info.ok && info.hasUpdate));
  refreshSettingsUpdateCard();

  if (!info.ok) {
    if (info.manual) toast(info.error || 'Không kiểm tra được bản cập nhật.');
    return;
  }

  if (info.hasUpdate) {
    if (info.manual) {
      openUpdateModal(info);
      return;
    }
    if (dismissedTagInSession === info.tagName) return;
    const dlg = $('dialog');
    if (dlg && dlg.open) {
      // Nếu đang có hộp thoại khác mở (vd: hướng dẫn lần đầu), chờ đóng xong sẽ bật popup cập nhật ngay.
      pendingAutoUpdateModal = info;
      dlg.addEventListener('close', () => {
        if (pendingAutoUpdateModal && dismissedTagInSession !== pendingAutoUpdateModal.tagName) {
          const next = pendingAutoUpdateModal;
          pendingAutoUpdateModal = null;
          setTimeout(() => { if (!$('dialog')?.open) openUpdateModal(next); }, 180);
        }
      }, { once: true });
    } else {
      openUpdateModal(info);
    }
    return;
  }

  if (info.manual) {
    toast(`Pinly v${appVersionInfo.versionName} đang là phiên bản mới nhất.`);
  }
}

function openUpdateModal(info) {
  if (!info) return;
  const sizeText = formatApkSize(info.apkSize);
  const notesHtml = esc(formatReleaseNotes(info.notes)).replace(/\n/g, '<br>');

  modal(`
    <h2>Có bản cập nhật mới ✦</h2>
    <div class="update-version-pill">
      <span>v${esc(info.currentVersion || appVersionInfo.versionName)}</span>
      <strong>→ v${esc(info.latestVersion || info.tagName)}</strong>
      ${sizeText ? `<small>· ${esc(sizeText)}</small>` : ''}
    </div>
    <div class="update-notes-box">${notesHtml}</div>
    <div id="updateProgressWrap" class="update-progress-wrap" hidden>
      <div class="update-progress-track"><div id="updateProgressBar" class="update-progress-bar"></div></div>
      <div id="updateProgressText" class="update-progress-text">Đang chuẩn bị tải…</div>
    </div>
    <p class="update-safe-hint">✓ Cài đè trực tiếp, giữ nguyên 100% danh sách địa điểm đã lưu.</p>
    <button type="button" id="updateDownloadBtn" class="primary">⬇ Cập nhật ngay</button>
    <div class="coord-quick-row">
      <button type="button" id="updateBrowserBtn" class="iconbutton">↗ Mở trang tải</button>
      <button type="button" id="updateLaterBtn" class="iconbutton">Để sau</button>
    </div>
  `);

  $('updateDownloadBtn').onclick = () => {
    if (updateDownloadBusy) return;
    if (!window.Android?.downloadAndInstallUpdate) {
      toast('Chỉ hỗ trợ tự tải cài đặt trên Android.');
      return;
    }
    updateDownloadBusy = true;
    $('updateDownloadBtn').disabled = true;
    $('updateDownloadBtn').textContent = 'Đang tải bản cập nhật…';
    $('updateProgressWrap').hidden = false;
    $('updateProgressBar').style.width = '4%';
    $('updateProgressText').textContent = 'Đang kết nối máy chủ GitHub…';
    Android.downloadAndInstallUpdate(info.apkUrl, Number(info.apkSize || 0));
  };

  $('updateBrowserBtn').onclick = () => {
    if (window.Android?.openReleasePage) Android.openReleasePage(info.releaseUrl || appVersionInfo.releasesUrl);
  };

  $('updateLaterBtn').onclick = () => {
    dismissedTagInSession = info.tagName || '';
    pendingAutoUpdateModal = null;
    $('dialog').close();
  };
}

function appUpdateProgress(raw) {
  let p;
  try { p = JSON.parse(raw); } catch (_) { return; }
  const wrap = $('updateProgressWrap');
  const bar = $('updateProgressBar');
  const text = $('updateProgressText');
  const btn = $('updateDownloadBtn');
  if (wrap) wrap.hidden = false;

  if (p.stage === 'verifying') {
    if (bar) bar.style.width = '100%';
    if (text) text.textContent = 'Đang kiểm tra tính toàn vẹn tệp APK…';
    if (btn) btn.textContent = 'Đang xác minh…';
    return;
  }
  if (p.stage === 'ready') {
    if (bar) bar.style.width = '100%';
    if (text) text.textContent = 'Tải xong! Đang mở trình cài đặt Android…';
    return;
  }
  const pct = Number.isFinite(p.percent) && p.percent >= 0 ? Math.min(100, Math.max(2, p.percent)) : 35;
  if (bar) bar.style.width = `${pct}%`;
  const dl = formatApkSize(p.downloaded);
  const tot = formatApkSize(p.total);
  if (text) text.textContent = p.percent >= 0
    ? `Đang tải ${pct}%${dl && tot ? ` (${dl} / ${tot})` : ''}…`
    : `Đang tải${dl ? ` (${dl})` : ''}…`;
}

function appUpdateNeedPermission() {
  updateDownloadBusy = false;
  const text = $('updateProgressText');
  const btn = $('updateDownloadBtn');
  if (text) text.textContent = 'Bật công tắc "Cho phép từ nguồn này" cho Pinly rồi quay lại — app sẽ tự mở cài đặt ngay.';
  if (btn) {
    btn.disabled = false;
    btn.textContent = 'Tiếp tục cài đặt';
  }
  toast('Hãy bật "Cho phép cài đặt từ nguồn này" cho Pinly rồi quay lại.');
}

function appUpdateInstallerOpened() {
  updateDownloadBusy = false;
  const text = $('updateProgressText');
  const btn = $('updateDownloadBtn');
  if (text) text.textContent = 'Đã mở trình cài đặt Android. Chọn "Cập nhật" để hoàn tất.';
  if (btn) {
    btn.disabled = false;
    btn.textContent = 'Mở lại trình cài đặt';
  }
}

function appUpdateError(message) {
  updateDownloadBusy = false;
  const text = $('updateProgressText');
  const btn = $('updateDownloadBtn');
  if (text) text.textContent = '⚠ ' + (message || 'Không tải được bản cập nhật.');
  if (btn) {
    btn.disabled = false;
    btn.textContent = 'Thử tải lại';
  }
  toast(message || 'Không tải được bản cập nhật.');
}

initAppVersionInfo();
// MainActivity đã tự động gọi kiểm tra ngay khi mở app; khi quay lại từ nền sau > 15 phút sẽ kiểm tra nhanh lại.
if (typeof document !== 'undefined' && document.addEventListener) {
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    const now = Date.now();
    if (now - lastResumeAutoCheckMs >= 15 * 60 * 1000) {
      lastResumeAutoCheckMs = now;
      dismissedTagInSession = '';
      checkForAppUpdate(false);
    }
  });
}
