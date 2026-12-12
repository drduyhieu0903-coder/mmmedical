import { SEED_PATIENTS } from './data/mmcr-seed.js';
import {
  getSyntheticAvatarUrl,
  getAssetCardThumbUrl,
  getClinicalGuideSpec
} from './clinical-media.js';
import { mountCBCTWorkstation } from './cbct-mpr-viewer.js';
import { listCbctCaptures, openPrintableCbctReport, BUILTIN_CBCT_STUDY_ID } from './cbct-study-manager.js';
import { MMCRViewer3D } from './viewer-3d.js';
import { renderQRToSVG, renderArtisticQRToDataURL } from './qr-generator.js';

const DEMO_ACCOUNTS = {
  admin: 'Mmcr@2026',
  doctor: 'Clinic@2026',
  viewer: 'Viewer@2026'
};

const SLOT_UPLOAD_META = {
  'photo-front': { modality: 'photo', type: 'image', subCategory: 'extraoral', iconSlug: 'facial-photo-front', title: 'Ảnh chính diện nghỉ' },
  'photo-profile': { modality: 'photo', type: 'image', subCategory: 'extraoral', iconSlug: 'facial-photo-profile', title: 'Ảnh nghiêng 90°' },
  'photo-intra': { modality: 'photo', type: 'image', subCategory: 'intraoral', iconSlug: 'intraoral-frontal', title: 'Ảnh trong miệng' },
  xray: { modality: 'xray', type: 'image', subCategory: 'radiograph', iconSlug: 'panoramic-opg', title: 'Phim X-Quang' },
  facial: { modality: 'facial', type: '3d', subCategory: 'extraoral', iconSlug: '3d-facial-scan', title: '3D Facial Scan' },
  'ios-upper': { modality: 'ios', type: '3d', subCategory: 'intraoral', subVariant: 'Upper Arch', iconSlug: 'ios-model', title: 'IOS Hàm trên' },
  'ios-lower': { modality: 'ios', type: '3d', subCategory: 'intraoral', subVariant: 'Lower Arch', iconSlug: 'mandibular-arch-lower', title: 'IOS Hàm dưới' },
  cbct: { modality: 'cbct', type: '3d', subCategory: 'radiograph', iconSlug: 'cbct-3d-scan', title: 'CBCT Xương hàm' },
  video: { modality: 'video', type: 'video', subCategory: 'video', iconSlug: 'video-analysis', title: 'Video lâm sàng' }
};

const state = {
  patients: [],
  activePatientId: 'VH-2025-001',
  activeEncounterId: null,
  activeTab: '3d',
  layoutMode: window.innerWidth >= 768 ? '2' : '1',
  activeModality: 'facial',
  iosArch: 'upper',
  paneSelectedIds: ['', '', ''],
  syncEnabled: true,
  autoRotate: false,
  shadingMode: 'realistic',
  clipEnabled: false,
  clipAxis: 'y',
  clipOffset: 0,
  theme: 'dark',
  user: null,
  authToken: '',
  qrShareToken: '',
  demoHintEnabled: true,
  patSearch: '',
  patFilter: 'all',
  mediaCat: 'mpr',
  mprSlice: { axial: 0.52, coronal: 0.48, sagittal: 0.5 },
  networkInfo: null,
  qrMode: 'lan'
};

const viewers = [null, null, null];
const loadedAssetIds = ['', '', ''];
let loadedPatientId = '';
let activeDragIdx = null;
let syncLock = false;
let ipadCbctWs = null;

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function showToast(msg) {
  const stack = document.getElementById('m-toast-stack');
  if (!stack) return;
  const el = document.createElement('div');
  el.className = 'm-toast';
  el.textContent = msg;
  stack.appendChild(el);
  setTimeout(() => el.remove(), 3200);
}

function getActivePatient() {
  return state.patients.find((p) => p.patientId === state.activePatientId) || state.patients[0];
}

function canMutate() {
  return Boolean(state.user && state.user.role !== 'Viewer' && !state.user.isGuest);
}

function setAuthLocked(locked) {
  const gate = document.getElementById('m-auth-gate');
  if (gate) gate.hidden = !locked;
  syncVisibleViewers();
}

async function apiFetch(url, opts = {}) {
  const { skipAuthLock, ...fetchOpts } = opts;
  const headers = new Headers(fetchOpts.headers || {});
  if (state.authToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${state.authToken}`);
  }
  if (state.qrShareToken && !headers.has('X-Share-Token')) {
    headers.set('X-Share-Token', state.qrShareToken);
  }
  const res = await fetch(url, { credentials: 'same-origin', ...fetchOpts, headers });
  if (res.status === 401 && !skipAuthLock) {
    state.user = null;
    state.authToken = '';
    try { localStorage.removeItem('mmcr_auth_token'); } catch { /* ignore */ }
    setAuthLocked(true);
  }
  return res;
}

function applyTheme(theme) {
  const next = theme === 'light' ? 'light' : 'dark';
  state.theme = next;
  document.documentElement.dataset.theme = next;
  try { localStorage.setItem('mmcr_theme', next); } catch { /* ignore */ }

  const meta = document.getElementById('m-meta-theme-color');
  if (meta) meta.content = next === 'light' ? '#eef3fa' : '#060b16';

  const ico = next === 'light' ? '🌙' : '☀';
  const topIco = document.querySelector('#m-theme-btn .m-theme-ico');
  if (topIco) topIco.textContent = ico;
  const authBtn = document.getElementById('m-auth-theme-btn');
  if (authBtn) authBtn.textContent = ico;

  document.querySelectorAll('[data-m-set-theme]').forEach((b) => {
    b.classList.toggle('active', b.dataset.mSetTheme === next);
  });

  for (const v of viewers) v?.setTheme(next);
}

function getVisiblePaneCount() {
  const gate = document.getElementById('m-auth-gate');
  if (gate && !gate.hidden) return 0;
  if (state.activeTab !== '3d') return 0;
  return Number(state.layoutMode) || 2;
}

function ensureViewer(idx) {
  if (viewers[idx]) return viewers[idx];
  const stageEl = document.getElementById(`m-stage-${idx}`);
  const gizmoEl = document.getElementById(`m-gizmo-${idx}`);
  if (!stageEl) return null;

  const markDrag = () => { activeDragIdx = idx; };
  stageEl.addEventListener('pointerdown', markDrag, { passive: true });
  stageEl.addEventListener('wheel', markDrag, { passive: true });

  const v = new MMCRViewer3D(stageEl, gizmoEl, {
    onLoadStart: () => {
      const l = document.getElementById(`m-load-${idx}`);
      if (l) l.hidden = false;
    },
    onLoadEnd: (asset, stats) => {
      const l = document.getElementById(`m-load-${idx}`);
      if (l) l.hidden = true;
      const b = document.getElementById(`m-badge-${idx}`);
      if (b) b.textContent = `${asset.originalFormat?.split(' ')[0] || '3D'} • ${(stats.triangles / 1000).toFixed(1)}k tris`;
    },
    onLoadError: (asset) => {
      const l = document.getElementById(`m-load-${idx}`);
      if (l) l.hidden = true;
      const b = document.getElementById(`m-badge-${idx}`);
      if (b) b.textContent = `Lỗi tải ${asset.shortLabel || '3D'}`;
    },
    onCameraChange: (camState, isInteracting) => {
      if (!state.syncEnabled || syncLock || Number(state.layoutMode) < 2) return;
      if (!isInteracting && activeDragIdx !== idx) return;
      if (activeDragIdx !== null && activeDragIdx !== idx) return;
      syncLock = true;
      try {
        const count = getVisiblePaneCount();
        for (let j = 0; j < count; j++) {
          if (j !== idx && viewers[j]) viewers[j].applyCameraState(camState);
        }
      } finally {
        syncLock = false;
      }
    }
  });
  v.setAuthToken(state.authToken);
  v.setTheme(state.theme);
  v.setAutoRotate(state.autoRotate);
  v.setShadingMode(state.shadingMode);
  v.setClipping(state.clipEnabled, state.clipAxis, state.clipOffset);
  viewers[idx] = v;
  return v;
}

function syncVisibleViewers() {
  const count = getVisiblePaneCount();
  for (let i = 0; i < 3; i++) {
    if (i < count) {
      const v = ensureViewer(i);
      if (v) {
        v.setPaused(false);
        v.resize();
        v.renderFrameOnce?.();
      }
    } else if (viewers[i]) {
      viewers[i].setPaused(true);
    }
  }
}

function resolveAssetForPane(patient, idx) {
  const models = (patient?.assets || []).filter((a) => a.type === '3d');
  if (!models.length) return null;

  if (Number(state.layoutMode) === 1 && idx === 0) {
    const customId = state.paneSelectedIds[0];
    if (customId) {
      const exact = models.find((m) => m.id === customId && m.modality === state.activeModality);
      if (exact) return exact;
    }
    if (state.activeModality === 'ios') {
      return models.find((m) => m.modality === 'ios' && (state.iosArch === 'lower' ? m.subVariant === 'Lower Arch' : m.subVariant !== 'Lower Arch'))
        || models.find((m) => m.modality === 'ios');
    }
    return models.find((m) => m.modality === state.activeModality) || models[0];
  }

  const chosen = state.paneSelectedIds[idx];
  if (chosen) {
    const exact = models.find((m) => m.id === chosen);
    if (exact) return exact;
  }
  if (idx === 0) return models.find((m) => m.modality === 'facial') || models[0];
  if (idx === 1) return models.find((m) => m.modality === 'ios') || models.find((m) => m.modality === 'exocad') || models[1] || models[0];
  return models.find((m) => m.modality === 'cbct') || models[2] || models[0];
}

function render3DPanes(forceReload = false) {
  const p = getActivePatient();
  if (!p) return;

  if (loadedPatientId !== p.patientId) {
    loadedPatientId = p.patientId;
    state.paneSelectedIds = ['', '', ''];
  }

  const grid = document.getElementById('m-stage-grid');
  if (grid) grid.dataset.layout = state.layoutMode;

  document.querySelectorAll('[data-m-layout]').forEach((b) => {
    b.classList.toggle('active', b.dataset.mLayout === state.layoutMode);
  });

  const modBar = document.getElementById('m-mod-pills');
  if (modBar) {
    modBar.querySelectorAll('[data-m-mod]').forEach((b) => {
      b.hidden = state.layoutMode !== '1';
      b.classList.toggle('active', b.dataset.mMod === state.activeModality);
    });
    const archWrap = document.getElementById('m-ios-arch-wrap');
    if (archWrap) {
      archWrap.hidden = !(state.layoutMode === '1' && state.activeModality === 'ios');
      archWrap.querySelectorAll('[data-m-arch]').forEach((b) => b.classList.toggle('active', b.dataset.mArch === state.iosArch));
    }
  }

  const syncBtn = document.getElementById('m-btn-sync');
  if (syncBtn) {
    syncBtn.hidden = state.layoutMode === '1';
    syncBtn.classList.toggle('active', state.syncEnabled);
  }
  document.getElementById('m-btn-autorotate')?.classList.toggle('active', state.autoRotate);
  const shadeBtn = document.getElementById('m-btn-shade');
  if (shadeBtn) {
    const lbls = { realistic: 'Thực tế', clay: 'Thạch cao', xray: 'X-Ray' };
    shadeBtn.textContent = lbls[state.shadingMode] || 'Thực tế';
    shadeBtn.classList.toggle('active', state.shadingMode !== 'realistic');
  }
  document.getElementById('m-btn-slice')?.classList.toggle('active', state.clipEnabled);

  const count = getVisiblePaneCount();
  const models = (p.assets || []).filter((a) => a.type === '3d');
  const paneTitles = ['01 • Facial', '02 • IOS', '03 • CBCT'];

  for (let i = 0; i < count; i++) {
    const v = ensureViewer(i);
    if (!v) continue;
    const asset = resolveAssetForPane(p, i);
    const sel = document.querySelector(`[data-m-pane-sel="${i}"]`);
    if (sel) {
      sel.innerHTML = models.length
        ? models.map((m) => `<option value="${escapeHtml(m.id)}" ${asset?.id === m.id ? 'selected' : ''}>${escapeHtml(m.title)} (${escapeHtml(m.originalFormat?.split(' ')[0] || '3D')})</option>`).join('')
        : '<option value="">Chưa có 3D</option>';
    }
    const tag = document.getElementById(`m-pane-label-${i}`);
    if (tag) {
      tag.textContent = state.layoutMode === '1' ? `${asset?.modality?.toUpperCase() || '3D'}` : paneTitles[i];
    }
    if (asset && (forceReload || loadedAssetIds[i] !== asset.id)) {
      loadedAssetIds[i] = asset.id;
      v.loadAsset(asset).then(() => {
        v.setAutoRotate(state.autoRotate);
        v.setShadingMode(state.shadingMode);
        v.setClipping(state.clipEnabled, state.clipAxis, state.clipOffset);
      });
    } else if (!asset) {
      loadedAssetIds[i] = '';
      v.clearModel();
      const b = document.getElementById(`m-badge-${i}`);
      if (b) b.textContent = 'Chưa có 3D';
    }
  }
  syncVisibleViewers();
}

function renderQuickInfoSheet() {
  const p = getActivePatient();
  if (!p) return;
  document.getElementById('m-info-title').textContent = `${p.caseBadge} • ${p.patientId}`;
  document.getElementById('m-info-diag').textContent = p.diagnosis || '';

  const encWrap = document.getElementById('m-encounter-pills');
  if (encWrap) {
    encWrap.innerHTML = [
      `<button type="button" class="m-chip ${!state.activeEncounterId ? 'active' : ''}" data-m-enc="">Tất cả (${p.encounters.length})</button>`,
      ...(p.encounters || []).map((e) => `<button type="button" class="m-chip ${state.activeEncounterId === e.encounterId ? 'active' : ''}" data-m-enc="${escapeHtml(e.encounterId)}">${escapeHtml(e.date)} • ${escapeHtml(e.title)}</button>`)
    ].join('');
  }
  const fWrap = document.getElementById('m-findings-chips');
  if (fWrap) {
    fWrap.innerHTML = (p.keyFindings || []).map((f) => `<span class="m-finding-pill">✓ ${escapeHtml(f)}</span>`).join('');
  }
}

function renderPatientsTab() {
  const listEl = document.getElementById('m-patient-list');
  const detailEl = document.getElementById('m-patient-detail');
  if (!listEl || !detailEl) return;

  const q = state.patSearch.trim().toLowerCase();
  const filtered = state.patients.filter((p) => {
    if (state.patFilter !== 'all' && p.status !== state.patFilter) return false;
    if (q && !`${p.patientId} ${p.caseBadge} ${p.diagnosis}`.toLowerCase().includes(q)) return false;
    return true;
  });

  listEl.innerHTML = filtered.length
    ? filtered.map((p) => `
      <button type="button" class="m-pat-item ${p.patientId === state.activePatientId ? 'active' : ''}" data-m-pick-pat="${escapeHtml(p.patientId)}">
        <img src="${getSyntheticAvatarUrl(p, 'portrait')}" alt="" />
        <div style="min-width:0;flex:1;">
          <div style="display:flex;justify-content:space-between;gap:6px;">
            <strong style="font-size:13px;">${escapeHtml(p.caseBadge)}</strong>
            <span class="m-badge">${escapeHtml(p.status)}</span>
          </div>
          <div style="font-size:11.5px;color:var(--m-cyan);margin-top:2px;">${escapeHtml(p.patientId)} • ${p.age}/${escapeHtml(p.gender)}</div>
          <div style="font-size:11.5px;color:var(--m-muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(p.diagnosis)}</div>
        </div>
      </button>
    `).join('')
    : '<p style="color:var(--m-muted);font-size:13px;padding:10px;">Không tìm thấy hồ sơ phù hợp.</p>';

  const p = getActivePatient();
  if (!p) return;
  const ci = p.clinicalInfo || {};
  detailEl.innerHTML = `
    <div class="m-card">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;">
        <div>
          <span class="m-badge">${escapeHtml(p.caseBadge)} • ${escapeHtml(p.patientId)}</span>
          <h2 style="margin:8px 0 4px;font-size:18px;">${escapeHtml(p.diagnosis)}</h2>
          <small style="color:var(--m-muted);">${p.age} tuổi • ${escapeHtml(p.gender)} • ${p.assets?.length || 0} tài nguyên</small>
        </div>
        <button type="button" class="m-btn-primary" id="m-open-pat-3d">Mở 3D ca này →</button>
      </div>
    </div>

    <div class="m-card">
      <strong>Phát hiện chính &amp; Thông tin lâm sàng</strong>
      <div style="display:flex;flex-wrap:wrap;gap:6px;margin:10px 0;">
        ${(p.keyFindings || []).map((f) => `<span class="m-finding-pill">✓ ${escapeHtml(f)}</span>`).join('')}
      </div>
      <div style="display:grid;gap:6px;font-size:13px;">
        <div><strong style="color:var(--m-cyan);">Than phiền chính:</strong> ${escapeHtml(ci.chiefComplaint || '-')}</div>
        <div><strong style="color:var(--m-cyan);">Hình thái xương:</strong> ${escapeHtml(ci.skeletalPattern || '-')}</div>
        <div><strong style="color:var(--m-cyan);">Khớp cắn:</strong> ${escapeHtml(ci.dentalRelation || '-')}</div>
        <div><strong style="color:var(--m-cyan);">Thiết bị thu nhận:</strong> ${escapeHtml(ci.acquisitionDevices || '-')}</div>
      </div>
    </div>

    <div class="m-card">
      <strong>Mốc khám &amp; Tiến trình điều trị (${p.encounters?.length || 0})</strong>
      <div style="display:flex;flex-direction:column;gap:8px;margin-top:10px;">
        ${(p.encounters || []).map((e) => `
          <div style="padding:9px 11px;border-radius:10px;border:1px solid var(--m-border);background:var(--m-surface-soft);">
            <div style="display:flex;justify-content:space-between;font-size:12px;">
              <strong>${escapeHtml(e.title)}</strong>
              <span style="color:var(--m-cyan);">${escapeHtml(e.date)}</span>
            </div>
            <div style="font-size:12px;color:var(--m-muted);margin-top:3px;">${escapeHtml(e.summary || '')}</div>
          </div>
        `).join('')}
      </div>
    </div>
  `;
}

async function renderIpadCbctCapturesBar(patient) {
  const bar = document.getElementById('m-cbct-captures-bar');
  if (!bar) return;
  const caps = await listCbctCaptures(null);
  bar.innerHTML = `
    <div class="m-cbct-gallery-hdr">
      <strong style="font-size:13px;">Thư viện Ảnh CBCT (${caps.length})</strong>
      <button type="button" class="m-chip" id="m-cbct-print-btn">🖨 In báo cáo A4</button>
    </div>
    <div class="m-cbct-gallery-strip">
      ${caps.map((c) => `
        <article class="m-cbct-cap-chip">
          <img src="${c.dataUrl}" alt="${escapeHtml(c.toothRegion || c.planeType)}" />
          <div class="m-cbct-cap-meta">
            <strong>${escapeHtml(c.planeType)} • ${escapeHtml(c.toothRegion || '')}</strong>
            <span style="color:var(--m-muted);font-size:10px;">${escapeHtml(c.note || '')}</span>
            ${c.bookmark ? `<button type="button" data-ipad-mpr-bm="${escapeHtml(c.id)}">▦ Mở vị trí MPR</button>` : ''}
          </div>
        </article>
      `).join('')}
    </div>
  `;
  document.getElementById('m-cbct-print-btn')?.addEventListener('click', () => {
    openPrintableCbctReport(patient, caps);
  });
  bar.querySelectorAll('[data-ipad-mpr-bm]').forEach((b) => {
    b.addEventListener('click', () => {
      const cap = caps.find((x) => x.id === b.dataset.ipadMprBm);
      if (!cap || !ipadCbctWs) return;
      if (cap.studyId && cap.studyId !== (ipadCbctWs.volume?.meta?.studyId || BUILTIN_CBCT_STUDY_ID)) {
        ipadCbctWs.options.initialBookmark = cap.bookmark;
        ipadCbctWs.loadStudyById(cap.studyId);
      } else {
        ipadCbctWs.applyBookmarkState(cap.bookmark);
      }
      document.getElementById('m-cbct-workstation-root')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  });
}

function ensureIpadCbctWorkstation(patient) {
  const host = document.getElementById('m-cbct-workstation-root');
  if (!host) return;
  if (!ipadCbctWs) {
    ipadCbctWs = mountCBCTWorkstation(host, {
      compact: true,
      caseLabel: `${patient?.caseBadge || ''} • ${patient?.patientId || ''}`,
      patientId: patient?.patientId || 'VH-2025-001',
      apiFetch,
      canMutateServer: Boolean(state.user && state.user.role !== 'viewer'),
      onCapture: () => renderIpadCbctCapturesBar(patient),
      onVolumeImported: () => renderIpadCbctCapturesBar(patient)
    });
  } else {
    ipadCbctWs.setCaseLabel(`${patient?.caseBadge || ''} • ${patient?.patientId || ''}`);
    ipadCbctWs.scheduleRender();
  }
  renderIpadCbctCapturesBar(patient);
}

function renderMediaTab() {
  const p = getActivePatient();
  if (!p) return;

  document.querySelectorAll('[data-m-media-cat]').forEach((x) => {
    x.classList.toggle('active', x.dataset.mMediaCat === state.mediaCat);
  });

  const mprSec = document.getElementById('m-mpr-section');
  const grid = document.getElementById('m-media-grid');
  if (state.mediaCat === 'mpr') {
    if (mprSec) {
      mprSec.hidden = false;
      ensureIpadCbctWorkstation(p);
    }
    if (grid) {
      grid.hidden = true;
      grid.innerHTML = '';
    }
    return;
  }

  if (mprSec) mprSec.hidden = true;
  if (!grid) return;
  grid.hidden = false;

  const list = (p.assets || []).filter((a) => {
    if (a.type === '3d') return false;
    if (state.activeEncounterId && a.encounterId !== state.activeEncounterId) return false;
    if (state.mediaCat === 'image') return a.type === 'image' && a.subCategory !== 'radiograph';
    if (state.mediaCat === 'xray') return a.subCategory === 'radiograph';
    if (state.mediaCat === 'video') return a.type === 'video';
    return true;
  });

  grid.innerHTML = list.length
    ? list.map((item) => `
      <article class="m-media-card" data-m-open-asset="${escapeHtml(item.id)}">
        <img src="${escapeHtml(getAssetCardThumbUrl(item))}" alt="" />
        <strong>${escapeHtml(item.title)}</strong>
        <small>${escapeHtml(item.viewTag || item.subCategory || item.type)} • ${escapeHtml(item.encounterId)}</small>
      </article>
    `).join('')
    : '<p style="color:var(--m-muted);font-size:13px;">Chưa có ảnh/video ở bộ lọc này.</p>';
}

function openMediaLightbox(assetId) {
  const p = getActivePatient();
  const asset = p?.assets.find((a) => a.id === assetId);
  if (!asset) return;

  document.getElementById('m-modal-sub').textContent = `${p.caseBadge} • ${asset.encounterId} • ${(asset.subCategory || asset.type).toUpperCase()}`;
  document.getElementById('m-modal-title').textContent = asset.title;
  const body = document.getElementById('m-modal-body');

  if (asset.url && asset.type === 'image') {
    body.innerHTML = `<img src="${escapeHtml(asset.url)}" alt="${escapeHtml(asset.title)}" style="width:100%;max-height:68dvh;object-fit:contain;border-radius:12px;" />`;
  } else if (asset.url && asset.type === 'video') {
    body.innerHTML = `<video src="${escapeHtml(asset.url)}" controls playsinline style="width:100%;max-height:65dvh;border-radius:12px;background:#000;"></video>`;
  } else if (asset.url && asset.type === 'report') {
    body.innerHTML = `<iframe src="${escapeHtml(asset.url)}" style="width:100%;height:65dvh;border:none;border-radius:12px;background:#fff;"></iframe>`;
  } else if (asset.renderKind) {
    const spec = getClinicalGuideSpec(asset);
    body.innerHTML = `
      <div style="display:flex;flex-direction:column;gap:10px;">
        <h4 style="margin:0;color:var(--m-cyan);">${escapeHtml(spec.titleVi)}</h4>
        <p style="margin:0;font-size:13px;color:var(--m-muted);">${escapeHtml(spec.subtitle)}</p>
        <div style="display:grid;gap:8px;">
          ${(spec.steps || []).map((st) => `
            <div style="padding:10px;border-radius:11px;border:1px solid var(--m-border);background:var(--m-surface-soft);">
              <strong style="font-size:13px;">${escapeHtml(st.num)}. ${escapeHtml(st.title)}</strong>
              <p style="margin:4px 0 0;font-size:12.5px;color:var(--m-muted);">${escapeHtml(st.detail)}</p>
            </div>
          `).join('')}
        </div>
      </div>
    `;
  } else {
    body.innerHTML = `<p style="font-size:13px;color:var(--m-muted);">${escapeHtml(asset.anatomicalRegion || '')}</p>`;
  }
  document.getElementById('m-media-modal').hidden = false;
}

function renderCaptureTab() {
  const p = getActivePatient();
  if (!p) return;
  document.getElementById('m-cap-patient-badge').textContent = `Ca đang chọn: ${p.caseBadge} (${p.patientId})`;
  document.getElementById('m-cap-role-pill').textContent = state.user?.role || 'Viewer';
  const editable = canMutate();
  document.getElementById('m-cap-readonly').hidden = editable;
  document.getElementById('m-cap-controls').hidden = !editable;

  const encSel = document.getElementById('m-cap-encounter');
  if (encSel) {
    encSel.innerHTML = (p.encounters || []).map((e) => `<option value="${escapeHtml(e.encounterId)}">${escapeHtml(e.date)} — ${escapeHtml(e.title)}</option>`).join('');
  }
}

async function uploadSelectedFiles(fileList, forceZip = false) {
  const files = Array.from(fileList || []);
  if (!files.length || !canMutate()) return;

  const p = getActivePatient();
  const encId = document.getElementById('m-cap-encounter')?.value || p.encounters?.[0]?.encounterId || 'ENC-001-2';
  const slotKey = document.getElementById('m-cap-slot')?.value || 'photo-front';
  const progWrap = document.getElementById('m-cap-prog-wrap');
  const progFill = document.getElementById('m-cap-prog-fill');
  const statusEl = document.getElementById('m-cap-status');
  const recentEl = document.getElementById('m-cap-recent');

  progWrap.hidden = false;
  progFill.style.width = '15%';

  try {
    let uploadedCount = 0;
    let first3d = null;
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      const ext = f.name.split('.').pop()?.toLowerCase() || 'bin';
      statusEl.textContent = `Đang tải (${i + 1}/${files.length}): ${f.name}`;
      progFill.style.width = `${Math.round(((i + 0.4) / files.length) * 100)}%`;

      if (forceZip || ext === 'zip') {
        const meta = { patientId: p.patientId, encounterId: encId, createNewPatient: false, role: state.role };
        const res = await apiFetch('/api/mmcr/import-zip', {
          method: 'POST',
          headers: { 'X-Import-Meta': btoa(unescape(encodeURIComponent(JSON.stringify(meta)))) },
          body: f
        });
        if (!res.ok) throw new Error(`Lỗi nhập ZIP (${res.status})`);
        const data = await res.json();
        for (const a of data.assets || []) {
          p.assets.unshift(a);
          if (a.type === '3d' && !first3d) first3d = a;
          uploadedCount++;
        }
      } else {
        const preset = SLOT_UPLOAD_META[slotKey] || SLOT_UPLOAD_META['photo-front'];
        const extType = ['stl', 'ply', 'obj', 'glb', 'gltf'].includes(ext) ? '3d'
          : ['mp4', 'webm', 'mov'].includes(ext) ? 'video'
          : ext === 'pdf' ? 'report' : preset.type;
        const meta = {
          patientId: p.patientId,
          encounterId: encId,
          modality: extType === '3d' && preset.type !== '3d' ? 'facial' : preset.modality,
          type: extType,
          subCategory: preset.subCategory,
          subVariant: preset.subVariant,
          iconSlug: preset.iconSlug,
          title: f.name.replace(/\.[^.]+$/, ''),
          ext,
          originalFormat: ext.toUpperCase(),
          previewFormat: ext.toUpperCase(),
          role: state.user?.role
        };
        const res = await apiFetch('/api/mmcr/assets', {
          method: 'POST',
          headers: { 'X-Asset-Meta': btoa(unescape(encodeURIComponent(JSON.stringify(meta)))) },
          body: f
        });
        if (!res.ok) throw new Error(`Lỗi tải ${f.name} (${res.status})`);
        const { asset } = await res.json();
        p.assets.unshift(asset);
        if (asset.type === '3d' && !first3d) first3d = asset;
        uploadedCount++;
      }
    }
    progFill.style.width = '100%';
    statusEl.textContent = `Hoàn tất: đã lưu ${uploadedCount} tệp vào ${p.caseBadge}`;
    showToast(`Đã tải lên ${uploadedCount} tệp thành công`);
    if (recentEl && first3d) {
      recentEl.innerHTML = `<button type="button" class="m-btn-primary" id="m-jump-uploaded-3d">Xem model vừa tải trong 3D Studio →</button>`;
      document.getElementById('m-jump-uploaded-3d')?.addEventListener('click', () => {
        state.paneSelectedIds[0] = first3d.id;
        switchTab('3d');
        render3DPanes(true);
      });
    }
    renderAll();
  } catch (err) {
    statusEl.textContent = err.message || 'Tải lên thất bại';
    showToast(statusEl.textContent);
  }
}

async function renderSettingsTab() {
  const u = state.user;
  document.getElementById('m-set-avatar').textContent = u?.initials || 'MM';
  document.getElementById('m-set-name').textContent = u?.name || 'Khách';
  document.getElementById('m-set-user').textContent = `@${u?.username || 'guest'}`;
  document.getElementById('m-set-role').textContent = u?.role || 'Viewer';
  document.getElementById('m-cp-form').hidden = Boolean(u?.isGuest);

  if (!state.networkInfo) {
    try {
      const r = await apiFetch('/api/network', { skipAuthLock: true });
      if (r.ok) state.networkInfo = await r.json();
    } catch { /* ignore */ }
  }
  const p = getActivePatient();
  const base = state.qrMode === 'pub' && state.networkInfo?.ipadPublicUrl
    ? state.networkInfo.ipadPublicUrl
    : (state.networkInfo?.ipadLanUrl || `${window.location.origin}/ipad`);
  const shareUrl = `${base}?patient=${encodeURIComponent(p?.patientId || 'VH-2025-001')}`;

  document.getElementById('m-qr-mode-lan')?.classList.toggle('active', state.qrMode === 'lan');
  document.getElementById('m-qr-mode-pub')?.classList.toggle('active', state.qrMode === 'pub');
  document.getElementById('m-qr-url').textContent = shareUrl;
  const qrBox = document.getElementById('m-qr-svg');
  if (qrBox) {
    renderArtisticQRToDataURL(shareUrl, { themeId: 'opg-xray', sizePx: 440, withCardFrame: false })
      .then((dataUrl) => {
        qrBox.innerHTML = `<img src="${dataUrl}" alt="Artistic Medical QR Code" style="width:100%;height:100%;object-fit:contain;border-radius:10px;display:block;" />`;
      })
      .catch(() => {
        qrBox.innerHTML = renderQRToSVG(shareUrl, { fg: '#0f172a', bg: '#ffffff' });
      });
  }
}

function renderAll() {
  const p = getActivePatient();
  const sel = document.getElementById('m-patient-select');
  if (sel) {
    sel.innerHTML = state.patients.map((pat) => `<option value="${escapeHtml(pat.patientId)}" ${pat.patientId === p?.patientId ? 'selected' : ''}>${escapeHtml(pat.caseBadge)} • ${escapeHtml(pat.patientId)}</option>`).join('');
  }
  const u = state.user;
  document.getElementById('m-avatar').textContent = u?.initials || 'MM';
  document.getElementById('m-user-name').textContent = u?.role || 'Viewer';

  renderQuickInfoSheet();
  if (state.activeTab === '3d') render3DPanes();
  else if (state.activeTab === 'patients') renderPatientsTab();
  else if (state.activeTab === 'media') renderMediaTab();
  else if (state.activeTab === 'capture') renderCaptureTab();
  else if (state.activeTab === 'settings') renderSettingsTab();
}

function switchTab(tab) {
  state.activeTab = tab;
  try { sessionStorage.setItem('mmcr_ipad_tab', tab); } catch { /* ignore */ }
  document.querySelectorAll('#m-tabbar .m-tab').forEach((b) => b.classList.toggle('active', b.dataset.mTab === tab));
  document.querySelectorAll('.m-view').forEach((v) => v.classList.toggle('active', v.dataset.view === tab));

  syncVisibleViewers();
  renderAll();
}

async function hydrateData() {
  const cloned = structuredClone(SEED_PATIENTS).map((p) => ({ ...p, isSeed: true }));
  try {
    const res = await apiFetch('/api/mmcr/state');
    if (res.ok) {
      const data = await res.json();
      if (data.user) state.user = data.user;
      for (const cp of data.customPatients || []) {
        if (!cloned.some((x) => x.patientId === cp.patientId)) cloned.push({ ...cp, isSeed: false });
      }
      const pOv = data.patientOverrides || {};
      for (const p of cloned) {
        if (pOv[p.patientId]) Object.assign(p, pOv[p.patientId]);
      }
      for (const ce of data.customEncounters || []) {
        const p = cloned.find((x) => x.patientId === ce.patientId);
        if (p && !p.encounters.some((e) => e.encounterId === ce.encounterId)) p.encounters.push(ce);
      }
      for (const ca of data.customAssets || []) {
        const copy = { ...ca };
        if (state.qrShareToken && copy.url?.startsWith('/api/mmcr/assets/')) {
          copy.url += `${copy.url.includes('?') ? '&' : '?'}shareToken=${encodeURIComponent(state.qrShareToken)}`;
        }
        const p = cloned.find((x) => x.patientId === copy.patientId) || cloned[0];
        if (p && !p.assets.some((a) => a.id === copy.id)) p.assets.unshift(copy);
      }
    }
  } catch { /* offline seed fallback */ }

  state.patients = cloned;

  const params = new URLSearchParams(window.location.search);
  const qp = params.get('patient');
  let savedPid = '';
  try { savedPid = sessionStorage.getItem('mmcr_ipad_patient') || ''; } catch { /* ignore */ }
  if (qp && state.patients.some((p) => p.patientId === qp)) state.activePatientId = qp;
  else if (savedPid && state.patients.some((p) => p.patientId === savedPid)) state.activePatientId = savedPid;

  let savedTab = '3d';
  try { savedTab = sessionStorage.getItem('mmcr_ipad_tab') || '3d'; } catch { /* ignore */ }
  switchTab(['3d', 'patients', 'media', 'capture', 'settings'].includes(savedTab) ? savedTab : '3d');
  render3DPanes(true);
}

function bindEvents() {
  const switchToDesktopVersion = () => {
    try { sessionStorage.setItem('mmcr_prefer_desktop', '1'); } catch { /* ignore */ }
    const p = getActivePatient();
    const qs = new URLSearchParams({ view: 'desktop' });
    if (p?.patientId) qs.set('patient', p.patientId);
    if (state.activeEncounterId) qs.set('encounter', state.activeEncounterId);
    window.location.href = `./?${qs.toString()}`;
  };
  document.getElementById('m-btn-switch-desktop')?.addEventListener('click', switchToDesktopVersion);
  document.getElementById('m-btn-go-desktop')?.addEventListener('click', (e) => {
    e.preventDefault();
    switchToDesktopVersion();
  });

  const toggleTheme = () => applyTheme(state.theme === 'light' ? 'dark' : 'light');
  document.getElementById('m-theme-btn')?.addEventListener('click', toggleTheme);
  document.getElementById('m-auth-theme-btn')?.addEventListener('click', toggleTheme);
  document.querySelectorAll('[data-m-set-theme]').forEach((b) => {
    b.addEventListener('click', () => applyTheme(b.dataset.mSetTheme));
  });

  document.getElementById('m-user-pill')?.addEventListener('click', () => switchTab('settings'));
  document.getElementById('m-tabbar')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-m-tab]');
    if (btn) switchTab(btn.dataset.mTab);
  });

  document.getElementById('m-patient-select')?.addEventListener('change', (e) => {
    state.activePatientId = e.target.value;
    state.activeEncounterId = null;
    try { sessionStorage.setItem('mmcr_ipad_patient', state.activePatientId); } catch { /* ignore */ }
    renderAll();
    if (state.activeTab === '3d') render3DPanes(true);
  });

  // Auth Events
  const doLogin = async (username, password, remember = true) => {
    const errBox = document.getElementById('m-login-err');
    const sub = document.getElementById('m-login-submit');
    errBox.hidden = true;
    sub.disabled = true;
    try {
      const r = await apiFetch('/api/auth/login', {
        skipAuthLock: true,
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password, remember })
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok || !data.ok) {
        errBox.textContent = data.error || 'Đăng nhập thất bại.';
        errBox.hidden = false;
        return;
      }
      state.user = data.user;
      state.authToken = data.token || '';
      try {
        if (remember && data.token) localStorage.setItem('mmcr_auth_token', data.token);
        else localStorage.removeItem('mmcr_auth_token');
      } catch { /* ignore */ }
      for (const v of viewers) v?.setAuthToken(state.authToken);
      setAuthLocked(false);
      await hydrateData();
      showToast(`Xin chào ${data.user.name}`);
    } finally {
      sub.disabled = false;
    }
  };

  document.getElementById('m-login-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    doLogin(
      document.getElementById('m-login-user').value.trim(),
      document.getElementById('m-login-pass').value,
      document.getElementById('m-login-remember')?.checked !== false
    );
  });
  document.getElementById('m-toggle-pw')?.addEventListener('click', () => {
    const inp = document.getElementById('m-login-pass');
    if (inp) inp.type = inp.type === 'password' ? 'text' : 'password';
  });
  document.getElementById('m-demo-pills')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-demo]');
    if (!btn) return;
    const u = btn.dataset.demo;
    document.getElementById('m-login-user').value = u;
    document.getElementById('m-login-pass').value = DEMO_ACCOUNTS[u];
    doLogin(u, DEMO_ACCOUNTS[u], true);
  });
  document.getElementById('m-logout-btn')?.addEventListener('click', async () => {
    await apiFetch('/api/auth/logout', { method: 'POST', skipAuthLock: true }).catch(() => {});
    state.user = null;
    state.authToken = '';
    try { localStorage.removeItem('mmcr_auth_token'); } catch { /* ignore */ }
    setAuthLocked(true);
    showToast('Đã đăng xuất');
  });

  // 3D Studio Touch Controls
  document.querySelectorAll('[data-m-layout]').forEach((b) => {
    b.addEventListener('click', () => {
      state.layoutMode = b.dataset.mLayout;
      try { sessionStorage.setItem('mmcr_ipad_layout', state.layoutMode); } catch { /* ignore */ }
      render3DPanes();
    });
  });

  document.getElementById('m-mod-pills')?.addEventListener('click', (e) => {
    if (e.target.id === 'm-btn-quick-mpr') {
      state.mediaCat = 'mpr';
      switchTab('media');
      return;
    }
    const mb = e.target.closest('[data-m-mod]');
    if (mb) {
      state.activeModality = mb.dataset.mMod;
      state.paneSelectedIds[0] = '';
      render3DPanes();
      return;
    }
    const ab = e.target.closest('[data-m-arch]');
    if (ab) {
      state.iosArch = ab.dataset.mArch;
      state.paneSelectedIds[0] = '';
      render3DPanes();
    }
  });

  document.getElementById('m-stage-grid')?.addEventListener('change', (e) => {
    const idx = e.target.dataset?.mPaneSel;
    if (idx !== undefined && e.target.value) {
      state.paneSelectedIds[Number(idx)] = e.target.value;
      render3DPanes(true);
    }
  });
  document.getElementById('m-stage-grid')?.addEventListener('click', (e) => {
    const rb = e.target.closest('[data-m-pane-reset]');
    if (rb) viewers[Number(rb.dataset.mPaneReset)]?.resetView();
  });

  document.querySelector('.m-rail')?.addEventListener('click', (e) => {
    const pb = e.target.closest('[data-m-preset]');
    if (pb) {
      activeDragIdx = null;
      state.autoRotate = false;
      const count = getVisiblePaneCount();
      for (let i = 0; i < count; i++) {
        viewers[i]?.setAutoRotate(false);
        viewers[i]?.setViewPreset(pb.dataset.mPreset);
      }
      render3DPanes();
      return;
    }
    if (e.target.id === 'm-btn-shade') {
      const order = ['realistic', 'clay', 'xray'];
      state.shadingMode = order[(order.indexOf(state.shadingMode) + 1) % order.length];
      for (const v of viewers) v?.setShadingMode(state.shadingMode);
      render3DPanes();
    } else if (e.target.id === 'm-btn-sync') {
      activeDragIdx = null;
      state.syncEnabled = !state.syncEnabled;
      render3DPanes();
      showToast(state.syncEnabled ? 'Đã bật đồng bộ xoay' : 'Xoay độc lập từng khung');
    } else if (e.target.id === 'm-btn-autorotate') {
      state.autoRotate = !state.autoRotate;
      for (const v of viewers) v?.setAutoRotate(state.autoRotate);
      render3DPanes();
    } else if (e.target.id === 'm-btn-slice') {
      const pop = document.getElementById('m-slice-popover');
      if (pop) pop.hidden = !pop.hidden;
    } else if (e.target.id === 'm-btn-reset') {
      activeDragIdx = null;
      for (let i = 0; i < getVisiblePaneCount(); i++) viewers[i]?.resetView();
    }
  });

  document.getElementById('m-clip-close')?.addEventListener('click', () => {
    document.getElementById('m-slice-popover').hidden = true;
  });
  document.getElementById('m-slice-popover')?.addEventListener('click', (e) => {
    const ab = e.target.closest('[data-m-clip-axis]');
    if (ab) {
      state.clipAxis = ab.dataset.mClipAxis;
      document.querySelectorAll('[data-m-clip-axis]').forEach((b) => b.classList.toggle('active', b === ab));
      for (const v of viewers) v?.setClipping(state.clipEnabled, state.clipAxis, state.clipOffset);
    }
  });
  document.getElementById('m-clip-enable')?.addEventListener('change', (e) => {
    state.clipEnabled = e.target.checked;
    for (const v of viewers) v?.setClipping(state.clipEnabled, state.clipAxis, state.clipOffset);
    render3DPanes();
  });
  document.getElementById('m-clip-offset')?.addEventListener('input', (e) => {
    state.clipOffset = Number(e.target.value);
    state.clipEnabled = true;
    document.getElementById('m-clip-enable').checked = true;
    for (const v of viewers) v?.setClipping(true, state.clipAxis, state.clipOffset);
  });

  document.getElementById('m-info-toggle')?.addEventListener('click', () => {
    const body = document.getElementById('m-info-body');
    const arrow = document.getElementById('m-info-arrow');
    body.hidden = !body.hidden;
    arrow.textContent = body.hidden ? '▲' : '▼';
    setTimeout(syncVisibleViewers, 40);
  });
  document.getElementById('m-encounter-pills')?.addEventListener('click', (e) => {
    const eb = e.target.closest('[data-m-enc]');
    if (!eb) return;
    state.activeEncounterId = eb.dataset.mEnc || null;
    renderQuickInfoSheet();
  });

  // Patients Split Tab
  document.getElementById('m-pat-search')?.addEventListener('input', (e) => {
    state.patSearch = e.target.value;
    renderPatientsTab();
  });
  document.getElementById('m-pat-filters')?.addEventListener('click', (e) => {
    const b = e.target.closest('[data-m-pfilter]');
    if (!b) return;
    state.patFilter = b.dataset.mPfilter;
    document.querySelectorAll('[data-m-pfilter]').forEach((x) => x.classList.toggle('active', x === b));
    renderPatientsTab();
  });
  document.getElementById('m-patient-list')?.addEventListener('click', (e) => {
    const item = e.target.closest('[data-m-pick-pat]');
    if (!item) return;
    state.activePatientId = item.dataset.mPickPat;
    try { sessionStorage.setItem('mmcr_ipad_patient', state.activePatientId); } catch { /* ignore */ }
    renderAll();
  });
  document.getElementById('m-patient-detail')?.addEventListener('click', (e) => {
    if (e.target.id === 'm-open-pat-3d') {
      switchTab('3d');
      render3DPanes(true);
    }
  });

  // Media & MPR Tab
  document.getElementById('m-media-filters')?.addEventListener('click', (e) => {
    const b = e.target.closest('[data-m-media-cat]');
    if (!b) return;
    state.mediaCat = b.dataset.mMediaCat;
    document.querySelectorAll('[data-m-media-cat]').forEach((x) => x.classList.toggle('active', x === b));
    renderMediaTab();
  });
  document.getElementById('m-media-grid')?.addEventListener('click', (e) => {
    const card = e.target.closest('[data-m-open-asset]');
    if (card) openMediaLightbox(card.dataset.mOpenAsset);
  });
  document.getElementById('m-modal-close')?.addEventListener('click', () => { document.getElementById('m-media-modal').hidden = true; });
  document.getElementById('m-modal-close-bg')?.addEventListener('click', () => { document.getElementById('m-media-modal').hidden = true; });

  // Capture Tab
  document.getElementById('m-btn-camera')?.addEventListener('click', () => document.getElementById('m-inp-camera')?.click());
  document.getElementById('m-btn-files')?.addEventListener('click', () => document.getElementById('m-inp-files')?.click());
  document.getElementById('m-btn-zip')?.addEventListener('click', () => document.getElementById('m-inp-zip')?.click());
  document.getElementById('m-inp-camera')?.addEventListener('change', (e) => { uploadSelectedFiles(e.target.files, false); e.target.value = ''; });
  document.getElementById('m-inp-files')?.addEventListener('change', (e) => { uploadSelectedFiles(e.target.files, false); e.target.value = ''; });
  document.getElementById('m-inp-zip')?.addEventListener('change', (e) => { uploadSelectedFiles(e.target.files, true); e.target.value = ''; });

  // Settings Tab
  document.getElementById('m-qr-mode-lan')?.addEventListener('click', () => { state.qrMode = 'lan'; renderSettingsTab(); });
  document.getElementById('m-qr-mode-pub')?.addEventListener('click', () => { state.qrMode = 'pub'; renderSettingsTab(); });
  document.getElementById('m-qr-copy')?.addEventListener('click', async () => {
    const url = document.getElementById('m-qr-url')?.textContent || '';
    try { await navigator.clipboard.writeText(url); } catch { /* ignore */ }
    showToast(`Đã sao chép: ${url}`);
  });
  document.getElementById('m-cp-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const res = await apiFetch('/api/auth/change-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        currentPassword: document.getElementById('m-cp-cur').value,
        newPassword: document.getElementById('m-cp-new').value
      })
    });
    const d = await res.json().catch(() => ({}));
    if (res.ok && d.ok) { e.target.reset(); showToast('Đã đổi mật khẩu'); }
    else showToast(d.error || 'Không thể đổi mật khẩu');
  });

  window.addEventListener('resize', () => syncVisibleViewers());
  window.addEventListener('orientationchange', () => setTimeout(syncVisibleViewers, 160));
  document.addEventListener('visibilitychange', () => { if (!document.hidden) syncVisibleViewers(); });
  window.addEventListener('pagehide', () => {
    ipadCbctWs?.dispose();
    ipadCbctWs = null;
    for (let i = 0; i < 3; i++) {
      viewers[i]?.dispose();
      viewers[i] = null;
    }
  });
}

async function boot() {
  try {
    state.theme = localStorage.getItem('mmcr_theme') || 'dark';
    state.authToken = localStorage.getItem('mmcr_auth_token') || '';
    const savedLayout = sessionStorage.getItem('mmcr_ipad_layout');
    if (savedLayout && ['1', '2', '3'].includes(savedLayout)) state.layoutMode = savedLayout;
  } catch { /* ignore */ }

  applyTheme(state.theme);
  bindEvents();

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js', { scope: '/' }).catch(() => {});
  }

  const params = new URLSearchParams(window.location.search);
  const qToken = params.get('token');
  if (qToken) state.qrShareToken = qToken;
  const meUrl = qToken ? `/api/auth/me?shareToken=${encodeURIComponent(qToken)}` : '/api/auth/me';

  try {
    const res = await apiFetch(meUrl, { skipAuthLock: true });
    if (res.ok) {
      const data = await res.json();
      state.demoHintEnabled = data.demoHintEnabled !== false;
      document.getElementById('m-demo-pills').hidden = !state.demoHintEnabled;
      if (data.authenticated && data.user) {
        state.user = data.user;
        setAuthLocked(false);
        await hydrateData();
        return;
      }
    }
  } catch { /* show login */ }

  setAuthLocked(true);
}

boot();
