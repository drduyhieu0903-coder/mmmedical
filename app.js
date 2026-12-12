import { SEED_PATIENTS } from './data/mmcr-seed.js';
import {
  getIconPngUrl,
  getIconIcoUrl,
  getSyntheticAvatarUrl,
  getModalityThumbUrl,
  getAssetCardThumbUrl,
  getClinicalGuideSpec
} from './clinical-media.js';
import { mountCBCTWorkstation, loadDicomFilesFromInput } from './cbct-mpr-viewer.js';
import {
  BUILTIN_CBCT_STUDY_ID,
  listCbctStudies,
  saveCustomCbctStudy,
  deleteCustomCbctStudy,
  listCbctCaptures,
  saveCbctCapture,
  updateCbctCaptureMeta,
  deleteCbctCapture,
  openPrintableCbctReport
} from './cbct-study-manager.js';
import { MMCRViewer3D } from './viewer-3d.js';
import { renderQRToSVG, renderArtisticQRToDataURL } from './qr-generator.js';

const cbctStudioState = {
  subMode: 'workstation', // 'workstation' | 'library'
  pendingStudyId: null,
  pendingBookmark: null,
  studies: [],
  captures: [],
  planeFilter: 'all',
  patientFilter: 'all',
  query: '',
  compareIds: [],
  editingCapId: null
};

const state = {
  patients: [],
  activePatientId: 'VH-2025-001',
  activeEncounterId: null, // null = All Visits
  activeSubtab: 'overview',
  activeModality: 'facial',
  iosArch: 'upper',
  activeAssetId: null,
  activeFileCategory: '3d',
  activeRoute: 'dashboard',
  theme: 'dark',
  sidebarCollapsed: false,
  user: null,
  authToken: '',
  demoHintEnabled: true,
  qrShareToken: '',
  role: 'Viewer',
  tunnel: { status: 'starting', publicUrl: null, canControl: false },
  activeToolDrawer: null, // slice | segmentation | superimpose | measure | null
  clipAxis: 'y',
  clipOffset: 0,
  clipEnabled: false,
  shadingMode: 'realistic',
  overlayAssetId: '',
  primaryOpacity: 1.0,
  overlayOpacity: 0.48,
  activeVideoAssetId: null,
  avatarMode: 'portrait', // portrait | hologram | bone
  iconPackManifest: null,
  iconFilterCategory: 'all',
  iconSearchQuery: '',
  importQueue: [],
  draggingAssetId: null,
  casesSubMode: 'detail', // 'detail' | 'cohort'
  caseStudioSearch: '',
  caseStudioStatus: 'all',
  caseStudioSelectedId: null,
  caseStudioSort: 'id-asc',
  caseStudioPage: 1,
  caseStudioPageSize: 8,
  overviewSearch: '',
  overviewStatus: 'all',
  overviewMissingKey: 'all',
  overviewSort: 'completeness-asc',
  overviewPage: 1,
  overviewPageSize: 10,
  dataSubMode: 'gallery', // 'gallery' | 'table'
  dataGalleryCat: 'all', // 'all' | 'extraoral' | 'intraoral' | 'radiograph' | 'video' | 'report'
  dataStudioScope: 'active', // 'active' | 'all'
  dataStudioPatientFilter: 'all',
  dataStudioType: 'all', // 'all' | '3d' | 'photo' | 'radiograph' | 'video' | 'report' | 'real'
  dataStudioEncounter: 'all',
  dataStudioSearch: '',
  dataStudioPage: 1,
  dataStudioPageSize: 20,
  dataStudioSelectedIds: new Set(),
  triStudioFullscreen: false,
  triStudioSync: true,
  triStudioLayout: 'tri-col', // 'tri-col' | 'tri-hero'
  triStudioShading: 'realistic',
  triStudioAutoRotate: false,
  triStudioSoloPane: null, // null | 'facial' | 'ios' | 'cbct'
  triStudioSelectedIds: { facial: '', ios: '', cbct: '' },
  aboutSubMode: 'system', // 'system' | 'icons'
  auditLogs: []
};

let viewer = null;
const triViewers = { facial: null, ios: null, cbct: null };
let triSyncLock = false;
let activeTriDragPane = null;
let triNativeFsActive = false;
let triLoadedPatientId = '';
const triLoadedAssetIds = { facial: '', ios: '', cbct: '' };
let activeCbctWorkstation = null;
let inlineCbctWorkstation = null;

function disposeInlineCbctWorkstation() {
  if (inlineCbctWorkstation) {
    inlineCbctWorkstation.dispose();
    inlineCbctWorkstation = null;
  }
}

/* ==================== UTILITIES ==================== */
function showToast(msg) {
  const stack = document.getElementById('toast-stack');
  if (!stack) return;
  const el = document.createElement('div');
  el.className = 'toast-item';
  el.textContent = msg;
  stack.appendChild(el);
  setTimeout(() => el.remove(), 3400);
}

function getActivePatient() {
  return state.patients.find((p) => p.patientId === state.activePatientId) || state.patients[0];
}

function getEncounterAssets(patient, filter3dOnly = false) {
  if (!patient) return [];
  let list = patient.assets || [];
  if (state.activeEncounterId) {
    const exact = list.filter((a) => a.encounterId === state.activeEncounterId);
    // For 3D stage continuity, keep primary 3D modality assets accessible if encounter has fewer 3D scans
    if (!filter3dOnly || exact.some((a) => a.type === '3d')) {
      list = exact.length ? exact : list;
    }
  }
  return filter3dOnly ? list.filter((a) => a.type === '3d') : list;
}

function getShareUrl() {
  const base = state.tunnel?.publicUrl || window.location.origin;
  const url = new URL(base);
  url.searchParams.set('patient', state.activePatientId);
  if (state.activeEncounterId) url.searchParams.set('encounter', state.activeEncounterId);
  return url.toString();
}

function canMutate() {
  return Boolean(state.user && state.user.role !== 'Viewer' && !state.user.isGuest && state.role !== 'Viewer');
}

function syncViewersAuthToken() {
  viewer?.setAuthToken?.(state.authToken);
  for (const k of ['facial', 'ios', 'cbct']) {
    triViewers[k]?.setAuthToken?.(state.authToken);
  }
}

function syncViewerPauseWithRoute() {
  const locked = document.body.classList.contains('auth-locked');
  if (locked) {
    viewer?.setPaused(true);
    setTriViewersPaused(true);
    return;
  }
  if (state.activeRoute === 'dashboard') {
    setTriViewersPaused(true);
    viewer?.setPaused(false);
    viewer?.resize();
    viewer?.renderFrameOnce?.();
  } else if (state.activeRoute === 'models') {
    viewer?.setPaused(true);
    setTriViewersPaused(false);
    resizeTriViewers();
    for (const k of ['facial', 'ios', 'cbct']) {
      triViewers[k]?.renderFrameOnce?.();
    }
  } else {
    viewer?.setPaused(true);
    setTriViewersPaused(true);
  }
}

function setAuthLocked(locked) {
  const gate = document.getElementById('auth-gate');
  if (gate) gate.hidden = !locked;
  document.body.classList.toggle('auth-locked', Boolean(locked));
  if (locked) {
    setTriStudioFullscreen(false, false);
  }
  syncViewerPauseWithRoute();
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
  const res = await fetch(url, {
    credentials: 'same-origin',
    ...fetchOpts,
    headers
  });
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

  const metaTheme = document.getElementById('meta-theme-color');
  if (metaTheme) metaTheme.content = next === 'light' ? '#eef3fa' : '#060b16';

  const updateBtn = (btn) => {
    if (!btn) return;
    const icon = btn.querySelector('.theme-icon');
    const lbl = btn.querySelector('.theme-label');
    if (icon) icon.textContent = next === 'light' ? '🌙' : '☀';
    if (lbl) lbl.textContent = next === 'light' ? 'Tối' : 'Sáng';
  };
  updateBtn(document.getElementById('btn-theme-toggle'));
  updateBtn(document.getElementById('btn-auth-theme-toggle'));

  document.querySelectorAll('[data-set-theme]').forEach((b) => {
    b.classList.toggle('active', b.dataset.setTheme === next);
  });

  viewer?.setTheme(next);
  for (const k of ['facial', 'ios', 'cbct']) {
    triViewers[k]?.setTheme(next);
  }
}

function applySidebarCollapsed(collapsed) {
  state.sidebarCollapsed = Boolean(collapsed);
  const shell = document.querySelector('.mmcr-shell');
  if (shell) shell.classList.toggle('sidebar-collapsed', state.sidebarCollapsed);
  const btn = document.getElementById('btn-collapse-sidebar');
  if (btn) btn.textContent = state.sidebarCollapsed ? '»' : '«';
  try { localStorage.setItem('mmcr_sidebar_collapsed', state.sidebarCollapsed ? '1' : '0'); } catch { /* ignore */ }
  setTimeout(() => {
    viewer?.resize();
    resizeTriViewers();
  }, 220);
}

function setMobileSidebarOpen(open) {
  const sidebar = document.getElementById('mmcr-sidebar');
  const backdrop = document.getElementById('sidebar-backdrop');
  if (sidebar) sidebar.classList.toggle('open', Boolean(open));
  if (backdrop) backdrop.hidden = !open;
}

function renderProfileChip() {
  const u = state.user;
  const av = document.getElementById('profile-avatar');
  const nm = document.getElementById('profile-name');
  const rl = document.getElementById('profile-role-label');
  if (av) av.textContent = u?.initials || 'MM';
  if (nm) nm.textContent = u?.name || 'Chưa đăng nhập';
  if (rl) rl.textContent = u?.role || 'Viewer';
}

/* ==================== HYDRATE DATA FROM SEED + SERVER ==================== */
async function hydrateState() {
  const cloned = structuredClone(SEED_PATIENTS).map((p) => ({ ...p, isSeed: true }));
  try {
    const res = await apiFetch('/api/mmcr/state');
    if (res.ok) {
      const data = await res.json();
      if (data.tunnel) state.tunnel = data.tunnel;
      if (data.user) {
        state.user = data.user;
        state.role = data.user.role;
        renderProfileChip();
      }

      // Custom patients
      for (const cp of data.customPatients || []) {
        if (!cloned.some((p) => p.patientId === cp.patientId)) {
          cloned.push({ ...cp, isSeed: false });
        }
      }

      // Patient metadata overrides
      const pOverrides = data.patientOverrides || {};
      for (const p of cloned) {
        const ov = pOverrides[p.patientId];
        if (ov) {
          Object.assign(p, ov, {
            clinicalInfo: ov.clinicalInfo ? { ...(p.clinicalInfo || {}), ...ov.clinicalInfo } : p.clinicalInfo
          });
        }
      }

      // Custom encounters
      for (const ce of data.customEncounters || []) {
        const p = cloned.find((x) => x.patientId === ce.patientId);
        if (p && !p.encounters.some((e) => e.encounterId === ce.encounterId)) {
          p.encounters.push({ ...ce, isCustomEncounter: true });
        }
      }

      // Custom assets
      for (const ca of data.customAssets || []) {
        const assetCopy = { ...ca };
        if (state.qrShareToken && assetCopy.url && assetCopy.url.startsWith('/api/mmcr/assets/')) {
          const sep = assetCopy.url.includes('?') ? '&' : '?';
          assetCopy.url = `${assetCopy.url}${sep}shareToken=${encodeURIComponent(state.qrShareToken)}`;
        }
        const p = cloned.find((x) => x.patientId === assetCopy.patientId) || cloned[0];
        if (p && !p.assets.some((a) => a.id === assetCopy.id)) {
          p.assets.unshift(assetCopy);
        }
      }

      // Asset metadata overrides
      const aOverrides = data.assetOverrides || {};
      for (const p of cloned) {
        for (const a of p.assets || []) {
          if (aOverrides[a.id]) {
            Object.assign(a, aOverrides[a.id]);
          }
        }
      }

      // Link legacy MED3D-09.stl cleanly if user previously uploaded extra models
      const p0 = cloned[0];
      for (const lm of data.legacyModels || []) {
        if (lm.id === 'MED3D-08' || lm.id === 'MED3D-10') continue; // already linked as primary facial & CBCT
        if (!p0.assets.some((a) => a.id === lm.id)) {
          p0.assets.push({
            id: lm.id,
            patientId: p0.patientId,
            encounterId: 'ENC-001-2',
            modality: lm.category === 'dental' ? 'ios' : 'facial',
            type: '3d',
            title: lm.title || lm.id,
            shortLabel: lm.title || lm.id,
            anatomicalRegion: lm.categoryLabel || 'Uploaded Vault 3D',
            deviceVendor: 'Legacy Vault Import',
            originalFormat: lm.format || 'STL',
            previewFormat: lm.storageFormat || 'STL',
            url: `/api/models/${encodeURIComponent(lm.id)}/file`,
            units: 'mm (uncalibrated web preview)',
            capturedAt: new Date(lm.createdAt || Date.now()).toISOString(),
            phase: 'scan',
            status: 'ready',
            disclaimer: 'Visualization only – not validated for clinical measurement'
          });
        }
      }
    }
  } catch (err) {
    console.warn('Offline seed fallback:', err);
  }

  state.patients = cloned;

  // Resolve URL query params (from QR scan or share token)
  const params = new URLSearchParams(window.location.search);
  const qToken = params.get('token');
  if (qToken) {
    try {
      const tr = await apiFetch(`/api/mmcr/share/${encodeURIComponent(qToken)}`, { skipAuthLock: true });
      if (tr.ok) {
        const td = await tr.json();
        if (td.share?.patientId) state.activePatientId = td.share.patientId;
        if (td.share?.encounterId) state.activeEncounterId = td.share.encounterId;
      } else {
        showToast('QR share token expired or revoked');
      }
    } catch { /* ignore */ }
  }
  const qp = params.get('patient');
  const qe = params.get('encounter');
  if (qp && state.patients.some((p) => p.patientId === qp)) state.activePatientId = qp;
  if (qe) state.activeEncounterId = qe;

  renderAll();
  loadModalityOnStage('facial');

  let savedRoute = 'dashboard';
  try {
    savedRoute = sessionStorage.getItem('mmcr_active_route') || 'dashboard';
  } catch { /* ignore */ }
  const validRoutes = ['dashboard', 'cases', 'data', 'models', 'cbct', 'about', 'overview', 'media', 'analysis', 'icons'];
  if (validRoutes.includes(savedRoute) && savedRoute !== 'dashboard') {
    switchRoute(savedRoute);
  }
  syncViewerPauseWithRoute();
}

/* ==================== RENDERING ==================== */
function renderTopbarPatientSwitcher() {
  const countPill = document.getElementById('nav-patient-count');
  if (countPill) countPill.textContent = String(state.patients.length);

  const sel = document.getElementById('topbar-patient-select');
  if (!sel) return;
  sel.innerHTML = state.patients.map((p) => {
    const cl = getPatientModalityChecklist(p);
    const pct = Math.round((cl.filter((c) => c.count > 0).length / cl.length) * 100);
    return `<option value="${escapeHtml(p.patientId)}" ${p.patientId === state.activePatientId ? 'selected' : ''}>${escapeHtml(p.caseBadge)} • ${escapeHtml(p.patientId)} (${pct}%)</option>`;
  }).join('');
}

function renderAll() {
  renderTopbarPatientSwitcher();
  renderTopbarTunnel();
  renderRolePermissions();
  renderPatientSummaryCard();
  renderModalityTabs();
  renderLinkedModelsGrid();
  renderCaseFilesCard();
  renderVideoCard();
  renderTimelineCard();
  renderQRCard();
  renderActiveSecondaryView();
}

function renderTopbarTunnel() {
  const dot = document.getElementById('topbar-share-dot');
  if (dot) {
    const online = state.tunnel?.status === 'connected' || state.tunnel?.mode === 'cloud';
    dot.classList.toggle('connected', Boolean(online));
  }
  const pill = document.getElementById('cf-pill-btn');
  const txt = document.getElementById('cf-pill-text');
  if (!pill || !txt) return;
  pill.className = `cf-pill ${state.tunnel.status || 'starting'}`;
  if (state.tunnel.status === 'connected' && state.tunnel.publicUrl) {
    const host = state.tunnel.publicUrl.replace(/^https?:\/\//, '');
    const prefix = state.tunnel.mode === 'cloud' ? 'Web Cloud' : 'Cloudflare';
    txt.textContent = `${prefix}: ${host.slice(0, 24)}${host.length > 24 ? '…' : ''}`;
  } else if (state.tunnel.mode === 'cloud') {
    txt.textContent = 'Web Cloud Ready';
  } else if (state.tunnel.status === 'starting') {
    txt.textContent = 'Cloudflare Tunnel Connecting...';
  } else {
    txt.textContent = 'Localhost Ready';
  }
}

function renderRolePermissions() {
  const addBtn = document.getElementById('btn-open-upload');
  const stageAdd = document.getElementById('btn-stage-add');
  const allowed = canMutate();
  if (addBtn) addBtn.style.display = allowed ? 'inline-flex' : 'none';
  if (stageAdd) stageAdd.style.display = allowed ? 'inline-flex' : 'none';
}

function renderPatientSummaryCard() {
  const p = getActivePatient();
  if (!p) return;
  document.getElementById('p-case-badge').textContent = p.caseBadge;
  const stPill = document.getElementById('p-status-pill');
  stPill.textContent = `● ${p.status}`;
  stPill.style.color = p.status === 'Complete' ? '#34d399' : '#fbbf24';

  document.getElementById('p-avatar-img').src = getSyntheticAvatarUrl(p, state.avatarMode);
  document.getElementById('p-id').textContent = p.patientId;
  document.getElementById('p-age-gender').textContent = `${p.age} / ${p.gender}`;
  document.getElementById('p-diagnosis').textContent = p.diagnosis;

  document.querySelectorAll('#patient-subtabs .subtab-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.subtab === state.activeSubtab);
  });

  const body = document.getElementById('patient-subtab-body');
  if (state.activeSubtab === 'overview') {
    body.innerHTML = `
      <div class="findings-title">
        <span style="color:#38bdf8">✦</span> Phát hiện chính
      </div>
      <ul class="findings-list">
        ${(p.keyFindings || []).map((f) => `
          <li><span class="finding-check">✓</span><span>${escapeHtml(f)}</span></li>
        `).join('')}
      </ul>
    `;
  } else if (state.activeSubtab === 'clinical') {
    const ci = p.clinicalInfo || {};
    body.innerHTML = `
      <div class="clinical-kv">
        <div><strong>Lý do khám</strong><span>${escapeHtml(ci.chiefComplaint || '-')}</span></div>
        <div><strong>Hình thái xương</strong><span>${escapeHtml(ci.skeletalPattern || '-')}</span></div>
        <div><strong>Tương quan khớp cắn</strong><span>${escapeHtml(ci.dentalRelation || '-')}</span></div>
        <div><strong>Thiết bị thu nhận</strong><span>${escapeHtml(ci.acquisitionDevices || '-')}</span></div>
      </div>
    `;
  } else if (state.activeSubtab === 'timeline') {
    body.innerHTML = `
      <div class="ps-block-head" style="margin-bottom:8px;">
        <span style="font-size:11.5px;color:var(--text-muted);">Chạm mốc khám để lọc 3D &amp; tư liệu</span>
        ${state.activeEncounterId ? `<button type="button" class="chip-sm" id="btn-reset-encounter-inline">Tất cả</button>` : ''}
      </div>
      <div class="timeline-list">
        ${(p.encounters || []).map((enc) => {
          const active = state.activeEncounterId === enc.encounterId;
          return `
            <div class="timeline-item ${active ? 'active' : ''}" data-encounter-id="${escapeHtml(enc.encounterId)}">
              <div class="tl-date">${escapeHtml(enc.date)}</div>
              <div class="tl-title">${escapeHtml(enc.title)}</div>
            </div>
          `;
        }).join('')}
      </div>
    `;
  } else {
    body.innerHTML = `
      <div class="clinical-kv">
        ${(p.treatmentPlan || []).map((tp) => `
          <div class="treatment-step-card">
            <div class="treatment-step-head">
              <strong>${escapeHtml(tp.phase)} • ${escapeHtml(tp.title)}</strong>
              <span class="treatment-step-date">${escapeHtml(tp.date)}</span>
            </div>
            <span>${escapeHtml(tp.summary)}</span>
          </div>
        `).join('')}
      </div>
    `;
  }
}

function renderModalityTabs() {
  document.querySelectorAll('#modality-tabs .mod-tab[data-modality]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.modality === state.activeModality);
  });
  const iosSub = document.getElementById('ios-subbar');
  if (iosSub) {
    iosSub.hidden = state.activeModality !== 'ios';
    iosSub.querySelectorAll('.ios-sub-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.arch === state.iosArch);
    });
  }

  const p = getActivePatient();
  const enc = p?.encounters.find((e) => e.encounterId === state.activeEncounterId);
  const encBadge = document.getElementById('stage-encounter-badge');
  if (encBadge) {
    encBadge.textContent = enc ? `${enc.date} • ${enc.title}` : `All Visits (${p?.encounters?.length || 0})`;
  }
}

function renderLinkedModelsGrid() {
  const p = getActivePatient();
  const grid = document.getElementById('linked-models-grid');
  if (!p || !grid) return;

  const models3d = p.assets.filter((a) => a.type === '3d');
  const slots = [
    models3d.find((a) => a.modality === 'ios' && (!a.subVariant || a.subVariant === 'Upper Arch')),
    models3d.find((a) => a.modality === 'cbct'),
    models3d.find((a) => a.modality === 'exocad'),
    models3d.find((a) => a.modality === 'ceph') || models3d.find((a) => a.modality === 'ios' && a.subVariant === 'Lower Arch')
  ].filter(Boolean);

  grid.innerHTML = slots.map((m) => {
    const isActive = state.activeAssetId === m.id;
    const isInEnc = !state.activeEncounterId || m.encounterId === state.activeEncounterId;
    const slotKey = m.modality === 'ios' ? 'ios' : m.modality === 'cbct' ? 'cbct' : m.modality === 'exocad' ? 'exocad' : 'ceph';
    const subLabel = m.modality === 'cbct' ? '(STL / DICOM)' : `(${m.originalFormat.split(' ')[0]})`;

    return `
      <div class="linked-model-tile ${isActive ? 'active' : ''}" draggable="true" data-drag-asset-id="${m.id}" data-asset-id="${m.id}" style="opacity:${isInEnc ? 1 : 0.65}" title="Click to view • Drag onto Stage to Load or Superimpose">
        <div class="lm-thumb">
          <span class="lm-drag-grip" aria-hidden="true">⋮⋮</span>
          <img src="${getModalityThumbUrl(slotKey)}" alt="${escapeHtml(m.shortLabel || m.title)}" draggable="false" />
          ${m.modality === 'cbct' ? `<button type="button" class="lm-ohif-btn" data-open-dicom="${m.id}" title="Open CBCT DICOM Multi-Planar Slices"><img src="${getIconPngUrl('dicom-slices-viewer')}" alt="" />DICOM Slices</button>` : ''}
        </div>
        <div class="lm-foot">
          <div>
            <strong>${escapeHtml(m.shortLabel || m.title)}</strong>
            <span>${escapeHtml(subLabel)}</span>
          </div>
          <span class="lm-eye" title="Active / Available">${isActive ? '◉' : '👁'}</span>
        </div>
      </div>
    `;
  }).join('');
}

function renderCaseFilesCard() {
  const p = getActivePatient();
  const strip = document.getElementById('case-files-strip');
  if (!p || !strip) return;

  document.querySelectorAll('#files-filter-tabs .ftab').forEach((b) => {
    b.classList.toggle('active', b.dataset.fcat === state.activeFileCategory);
  });

  if (state.activeFileCategory === '3d') {
    const models3d = getEncounterAssets(p, false).filter((a) => a.type === '3d');
    const all3d = models3d.length ? models3d : p.assets.filter((a) => a.type === '3d');
    strip.innerHTML = all3d.map((m) => {
      const isActive = state.activeAssetId === m.id;
      const slotKey = m.modality === 'ios' ? 'ios' : m.modality === 'cbct' ? 'cbct' : m.modality === 'exocad' ? 'exocad' : m.modality === 'ceph' ? 'ceph' : 'facial';
      const fmt = m.originalFormat?.split(' ')[0] || '3D';
      return `
        <div class="file-thumb-card is-3d-tile ${isActive ? 'active' : ''}" draggable="true" data-drag-asset-id="${escapeHtml(m.id)}" data-select-3d-asset="${escapeHtml(m.id)}" title="Bấm để mở trên khung 3D • Kéo thả vào sân khấu để Chồng hình">
          <img src="${getModalityThumbUrl(slotKey)}" alt="${escapeHtml(m.shortLabel || m.title)}" draggable="false" />
          ${m.modality === 'cbct' ? `<button type="button" class="tile-cbct-badge" data-open-dicom="${escapeHtml(m.id)}" title="Mở CBCT &amp; Multislice">▦ MPR</button>` : ''}
          <div class="file-thumb-label">${escapeHtml(m.shortLabel || m.title)} (${escapeHtml(fmt)})</div>
        </div>
      `;
    }).join('') + `
      <div class="more-files-tile" id="tile-more-files">
        <strong>+${Math.max(0, p.assets.filter((a) => a.type !== '3d').length)}</strong>
        <span>Kho Tư liệu</span>
      </div>
    `;
    return;
  }

  let files = getEncounterAssets(p, false).filter((a) => a.type !== '3d');
  if (state.activeFileCategory === 'images') files = files.filter((a) => a.type === 'image');
  else if (state.activeFileCategory === 'videos') files = files.filter((a) => a.type === 'video');
  else if (state.activeFileCategory === 'reports') files = files.filter((a) => a.type === 'report');

  const top4 = files.slice(0, 4);
  const extraCount = Math.max(files.length - 4, 0);

  strip.innerHTML = top4.map((item) => {
    const thumb = getAssetCardThumbUrl(item);
    return `
      <div class="file-thumb-card" draggable="true" data-drag-asset-id="${escapeHtml(item.id)}" data-open-file="${escapeHtml(item.id)}" title="Bấm để xem • Kéo thả vào mốc khám">
        <img src="${thumb}" alt="${escapeHtml(item.title)}" draggable="false" />
        <div class="file-thumb-label">${escapeHtml(item.title)}</div>
      </div>
    `;
  }).join('') + `
    <div class="more-files-tile" id="tile-more-files">
      <strong>+${extraCount}</strong>
      <span>Xem tất cả</span>
    </div>
  `;
}

function getVideoPhaseLabel(t) {
  if (t < 3.5) return '01 • Rest & Occlusion';
  if (t < 7.5) return '02 • Dynamic Smile Arc';
  if (t < 11.5) return '03 • Max Opening (44.2mm)';
  return '04 • Lateral Excursion';
}

function syncVideoPhasePills(t) {
  const idx = t < 3.5 ? 0 : t < 7.5 ? 1 : t < 11.5 ? 2 : 3;
  document.querySelectorAll('#video-phase-pills .vp-pill').forEach((btn, i) => {
    btn.classList.toggle('active', i === idx);
  });
  const tag = document.getElementById('video-phase-tag');
  if (tag) tag.textContent = getVideoPhaseLabel(t);
}

function renderVideoCard() {
  const p = getActivePatient();
  if (!p) return;
  const videos = getEncounterAssets(p, false).filter((a) => a.type === 'video');
  const activeVid = videos[0] || p.assets.find((a) => a.type === 'video');
  state.activeVideoAssetId = activeVid?.id || null;

  const vidEl = document.getElementById('studio-video-el');
  const centerPlay = document.getElementById('btn-video-center-play');
  const playBtn = document.getElementById('btn-video-play');
  if (!vidEl) return;

  const targetUrl = activeVid?.url || './assets/demo_videos/dynamic_occlusion_studio.webm';
  const targetPoster = activeVid?.posterUrl || './assets/demo_videos/dynamic_occlusion_poster.jpg';

  vidEl.autoplay = false;
  vidEl.pause();
  vidEl.poster = targetPoster;
  if (vidEl.getAttribute('src') !== targetUrl) {
    vidEl.setAttribute('src', targetUrl);
    vidEl.load();
  }
  document.getElementById('video-scrub').value = '0';
  document.getElementById('video-time-label').textContent = '0:00 / 0:15';
  if (playBtn) playBtn.textContent = '▶';
  centerPlay?.classList.remove('hidden');
  syncVideoPhasePills(0);
}

function renderTimelineCard() {
  const p = getActivePatient();
  const list = document.getElementById('dashboard-timeline-list');
  if (!p || !list) return;

  list.innerHTML = (p.encounters || []).map((enc) => {
    const active = state.activeEncounterId === enc.encounterId;
    return `
      <div class="timeline-item ${active ? 'active' : ''}" data-encounter-id="${enc.encounterId}">
        <div class="tl-date">${escapeHtml(enc.date)}</div>
        <div class="tl-title">${escapeHtml(enc.title)}</div>
      </div>
    `;
  }).join('');
}

function renderQRCard() {
  const frame = document.getElementById('dashboard-qr-frame');
  const meta = document.getElementById('qr-share-meta');
  if (!frame) return;
  const url = getShareUrl();
  frame.innerHTML = renderQRToSVG(url, { quiet: 2, fg: '#091124', bg: '#ffffff' });
  if (meta) {
    meta.textContent = state.tunnel?.publicUrl
      ? 'Cloudflare HTTPS • Any 4G/Wi-Fi'
      : 'Local Network • Connecting Tunnel';
  }
}

/* ==================== 3D MODEL LOADING ==================== */
function findAssetForModality(modality) {
  const p = getActivePatient();
  if (!p) return null;
  const candidates = p.assets.filter((a) => a.type === '3d' && a.modality === modality);
  if (modality === 'ios' && candidates.length > 1) {
    const archMatch = candidates.find((a) =>
      state.iosArch === 'lower' ? a.subVariant === 'Lower Arch' : (!a.subVariant || a.subVariant === 'Upper Arch')
    );
    if (archMatch) return archMatch;
  }
  if (state.activeEncounterId) {
    const inEnc = candidates.find((a) => a.encounterId === state.activeEncounterId);
    if (inEnc) return inEnc;
  }
  return candidates[0] || p.assets.find((a) => a.type === '3d');
}

function loadModalityOnStage(modality) {
  state.activeModality = modality;
  const asset = findAssetForModality(modality);
  renderModalityTabs();
  if (asset) {
    loadAssetOnStage(asset);
  }
}

function loadAssetOnStage(asset) {
  if (!asset || !viewer) return;
  state.activeAssetId = asset.id;
  if (['facial', 'ios', 'cbct', 'exocad'].includes(asset.modality)) {
    state.activeModality = asset.modality;
  }
  renderModalityTabs();
  renderLinkedModelsGrid();
  viewer.loadAsset(asset);
}

/* ==================== 3D TOOLS DRAWER ==================== */
function renderToolDrawer() {
  const drawer = document.getElementById('stage-tool-drawer');
  if (!drawer) return;
  document.querySelectorAll('.tool-tile-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.tool === state.activeToolDrawer);
  });

  if (!state.activeToolDrawer) {
    drawer.hidden = true;
    return;
  }

  drawer.hidden = false;
  const p = getActivePatient();
  const models3d = (p?.assets || []).filter((a) => a.type === '3d');

  if (state.activeToolDrawer === 'slice') {
    drawer.innerHTML = `
      <div class="drawer-head"><span>Cross-Section Slice</span><button class="drawer-close" id="drawer-close-btn">✕</button></div>
      <div class="drawer-row">
        <label style="display:flex;align-items:center;gap:6px;cursor:pointer;">
          <input type="checkbox" id="chk-clip-enable" ${state.clipEnabled ? 'checked' : ''} />
          <span>Enable Clipping Plane</span>
        </label>
        <div class="drawer-btn-row">
          ${['x', 'y', 'z'].map((ax) => `<button type="button" class="chip-sm ${state.clipAxis === ax ? 'active' : ''}" data-clip-axis="${ax}">Axis ${ax.toUpperCase()}</button>`).join('')}
        </div>
        <input type="range" id="rng-clip-offset" min="-1" max="1" step="0.02" value="${state.clipOffset}" />
      </div>
      <div class="disclaimer-mini">Section cut for visual anatomy inspection only.</div>
    `;
  } else if (state.activeToolDrawer === 'segmentation') {
    drawer.innerHTML = `
      <div class="drawer-head"><span>Surface &amp; Layer Shading</span><button class="drawer-close" id="drawer-close-btn">✕</button></div>
      <div class="drawer-row">
        <div class="drawer-btn-row">
          ${[
            ['realistic', 'Clinical Realistic'],
            ['clay', 'Anatomical Clay'],
            ['xray', 'X-Ray Shell'],
            ['wireframe', 'Mesh Wireframe']
          ].map(([k, lbl]) => `<button type="button" class="chip-sm ${state.shadingMode === k ? 'active' : ''}" data-shade="${k}">${lbl}</button>`).join('')}
        </div>
      </div>
      <div class="drawer-row">
        <label>Primary Opacity (${Math.round(state.primaryOpacity * 100)}%)</label>
        <input type="range" id="rng-primary-op" min="0.15" max="1" step="0.05" value="${state.primaryOpacity}" />
      </div>
    `;
  } else if (state.activeToolDrawer === 'superimpose') {
    const primaryAsset = models3d.find((m) => m.id === state.activeAssetId);
    const overlayAsset = models3d.find((m) => m.id === state.overlayAssetId);
    drawer.innerHTML = `
      <div class="drawer-head"><span>Multimodal Superimpose</span><button class="drawer-close" id="drawer-close-btn">✕</button></div>
      <div class="sup-drop-slots">
        <div class="sup-slot filled" id="sup-slot-a" title="Drop any 3D card here for Primary">
          <small>Slot A • Primary</small>
          <strong>${escapeHtml(primaryAsset?.shortLabel || primaryAsset?.title || 'None')}</strong>
        </div>
        <div class="sup-slot ${overlayAsset ? 'filled' : ''}" id="sup-slot-b" title="Drop any 3D card here to Overlay">
          <small>Slot B • Overlay</small>
          <strong>${escapeHtml(overlayAsset?.shortLabel || overlayAsset?.title || 'Drop 3D card here')}</strong>
        </div>
      </div>
      <div class="drawer-row">
        <select id="sel-overlay-asset" style="background:#070d1d;color:#f1f5f9;border:1px solid rgba(148,163,184,0.25);padding:6px;border-radius:7px;">
          <option value="">-- Select Overlay 3D Model --</option>
          ${models3d.filter((m) => m.id !== state.activeAssetId).map((m) =>
            `<option value="${m.id}" ${state.overlayAssetId === m.id ? 'selected' : ''}>${escapeHtml(m.title)} (${escapeHtml(m.originalFormat.split(' ')[0])})</option>`
          ).join('')}
        </select>
        <div class="drawer-btn-row">
          ${overlayAsset ? `<button type="button" class="chip-sm" id="btn-swap-overlay">⇄ Swap A ↔ B</button><button type="button" class="chip-sm" id="btn-clear-overlay">✕ Clear Overlay</button>` : ''}
        </div>
      </div>
      <div class="drawer-row">
        <label>Primary Opacity (${Math.round(state.primaryOpacity * 100)}%)</label>
        <input type="range" id="rng-primary-op" min="0.15" max="1" step="0.05" value="${state.primaryOpacity}" />
        <label>Overlay Opacity (${Math.round(state.overlayOpacity * 100)}%)</label>
        <input type="range" id="rng-overlay-op" min="0.1" max="1" step="0.05" value="${state.overlayOpacity}" />
      </div>
      <div class="disclaimer-mini">Visual Overlay Demo – Unregistered Coordinate Preview (drag Linked 3D Models onto Stage or Slot B).</div>
    `;
  } else if (state.activeToolDrawer === 'measure') {
    drawer.innerHTML = `
      <div class="drawer-head"><span>Point-to-Point Measure</span><button class="drawer-close" id="drawer-close-btn">✕</button></div>
      <div class="drawer-row" id="measure-readout">
        <span>Click 2 landmarks directly on the 3D surface to inspect relative distance.</span>
      </div>
      <div class="drawer-btn-row">
        <button type="button" class="chip-sm" id="btn-clear-measure">Clear Points</button>
      </div>
      <div class="disclaimer-mini" style="margin-top:8px;">Visualization only – uncalibrated scale. Not for clinical measurement.</div>
    `;
  }
}

/* ==================== SECONDARY VIEWS ==================== */
function switchRoute(rawRoute) {
  let route = rawRoute || 'dashboard';
  if (route === 'overview') {
    state.casesSubMode = 'cohort';
    route = 'cases';
  } else if (route === 'media') {
    state.dataSubMode = 'gallery';
    route = 'data';
  } else if (route === 'icons') {
    state.aboutSubMode = 'icons';
    route = 'about';
  } else if (route === 'analysis') {
    cbctStudioState.subMode = 'workstation';
    route = 'cbct';
  }

  state.activeRoute = route;
  try { sessionStorage.setItem('mmcr_active_route', route); } catch { /* ignore */ }
  document.querySelectorAll('#sidebar-nav .nav-item').forEach((b) => {
    b.classList.toggle('active', b.dataset.view === route);
  });
  document.querySelectorAll('#tablet-bottom-dock .dock-btn[data-view]').forEach((b) => {
    b.classList.toggle('active', b.dataset.view === route);
  });
  document.querySelectorAll('.route-view').forEach((sec) => {
    sec.classList.toggle('active', sec.id === `view-${route}`);
  });
  setMobileSidebarOpen(false);

  if (route !== 'cbct') {
    disposeInlineCbctWorkstation();
  }

  if (route === 'dashboard') {
    state.triStudioFullscreen = false;
    syncViewerPauseWithRoute();
    setTimeout(() => { viewer?.resize(); viewer?.renderFrameOnce?.(); }, 40);
  } else {
    if (route !== 'models') {
      state.triStudioFullscreen = false;
    }
    syncViewerPauseWithRoute();
    renderActiveSecondaryView();
    if (route === 'models') {
      syncViewerPauseWithRoute();
      setTimeout(() => { resizeTriViewers(); for (const k of ['facial', 'ios', 'cbct']) triViewers[k]?.renderFrameOnce?.(); }, 50);
    }
  }
}

function renderActiveSecondaryView() {
  if (state.activeRoute === 'cases') renderCaseLibraryView();
  else if (state.activeRoute === 'data') renderDataStudioView();
  else if (state.activeRoute === 'models') renderModelsCenterView();
  else if (state.activeRoute === 'cbct') renderCbctStudioView();
  else if (state.activeRoute === 'about') renderAboutView();
}

function renderCohortOverviewMarkup() {

  const patients = state.patients || [];
  const totalPatients = patients.length;
  const rows = patients.map((p) => {
    const checklist = getPatientModalityChecklist(p);
    const coveredCount = checklist.filter((c) => c.count > 0).length;
    const pct = checklist.length ? Math.round((coveredCount / checklist.length) * 100) : 0;
    return {
      patient: p,
      checklist,
      coveredCount,
      pct,
      encCount: p.encounters?.length || 0,
      assetCount: p.assets?.length || 0,
      realCount: (p.assets || []).filter((a) => a.isCustomUpload || (a.url && !a.renderKind)).length,
      customBytes: (p.assets || []).reduce((s, a) => s + Number(a.byteLength || 0), 0)
    };
  });

  const completeCount = rows.filter((r) => r.patient.status === 'Complete').length;
  const inProgCount = rows.filter((r) => r.patient.status === 'In Progress').length;
  const followUpCount = Math.max(0, totalPatients - completeCount - inProgCount);
  const full100Count = rows.filter((r) => r.pct === 100).length;
  const incompleteCount = rows.filter((r) => r.pct < 100).length;
  const avgPct = totalPatients ? Math.round(rows.reduce((s, r) => s + r.pct, 0) / totalPatients) : 0;
  const totalEnc = rows.reduce((s, r) => s + r.encCount, 0);
  const totalAssets = rows.reduce((s, r) => s + r.assetCount, 0);
  const totalCustomMb = (rows.reduce((s, r) => s + r.customBytes, 0) / (1024 * 1024)).toFixed(2);
  const femaleCount = patients.filter((p) => String(p.gender).toLowerCase() === 'female').length;
  const maleCount = Math.max(0, totalPatients - femaleCount);
  const avgAge = totalPatients ? (patients.reduce((s, p) => s + Number(p.age || 0), 0) / totalPatients).toFixed(1) : '0';

  const modalityDefs = [
    { key: 'facial', short: 'Facial', label: '3D Facial Scan', slotId: 'facial' },
    { key: 'ios', short: 'IOS', label: 'IOS Upper / Lower', slotId: 'ios' },
    { key: 'cbct', short: 'CBCT', label: 'CBCT 3D Mesh', slotId: 'cbct' },
    { key: 'exocad', short: 'Exo', label: 'Exocad / CAD', slotId: 'exocad' },
    { key: 'extraoral', short: 'Ngoài', label: 'Ảnh ngoài mặt', slotId: 'photo-front' },
    { key: 'intraoral', short: 'Trong', label: 'Ảnh trong miệng', slotId: 'photo-intra-front' },
    { key: 'xray', short: 'X-Q', label: 'X-quang OPG/Ceph', slotId: 'xray-opg' },
    { key: 'media', short: 'Vid/PDF', label: 'Video & Báo cáo PDF', slotId: 'video' }
  ];

  const coverageStats = modalityDefs.map((md) => {
    const covered = rows.filter((r) => (r.checklist.find((c) => c.key === md.key)?.count || 0) > 0).length;
    const pct = totalPatients ? Math.round((covered / totalPatients) * 100) : 0;
    return { ...md, covered, total: totalPatients, pct };
  });

  const q = state.overviewSearch.trim().toLowerCase();
  let filtered = rows.filter((r) => {
    const p = r.patient;
    if (state.overviewStatus !== 'all' && p.status !== state.overviewStatus) return false;
    if (state.overviewMissingKey === 'incomplete' && r.pct >= 100) return false;
    if (state.overviewMissingKey !== 'all' && state.overviewMissingKey !== 'incomplete') {
      const cnt = r.checklist.find((c) => c.key === state.overviewMissingKey)?.count || 0;
      if (cnt > 0) return false;
    }
    if (q) {
      const hay = `${p.patientId} ${p.caseBadge} ${p.diagnosis} ${(p.keyFindings || []).join(' ')}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  if (state.overviewSort === 'completeness-asc') {
    filtered.sort((a, b) => a.pct - b.pct || a.patient.patientId.localeCompare(b.patient.patientId));
  } else if (state.overviewSort === 'completeness-desc') {
    filtered.sort((a, b) => b.pct - a.pct || a.patient.patientId.localeCompare(b.patient.patientId));
  } else if (state.overviewSort === 'assets-desc') {
    filtered.sort((a, b) => b.assetCount - a.assetCount);
  } else {
    filtered.sort((a, b) => a.patient.patientId.localeCompare(b.patient.patientId));
  }

  const pageSize = Number(state.overviewPageSize || 10);
  const totalFiltered = filtered.length;
  const totalPages = Math.max(1, Math.ceil(totalFiltered / pageSize));
  state.overviewPage = Math.max(1, Math.min(state.overviewPage, totalPages));
  const startIdx = (state.overviewPage - 1) * pageSize;
  const pageRows = filtered.slice(startIdx, startIdx + pageSize);

  const alertRows = rows.filter((r) => r.pct < 100).sort((a, b) => a.pct - b.pct).slice(0, 4);

  const pctTotal = (n) => (totalPatients ? Math.round((n / totalPatients) * 100) : 0);

  return `
    <div class="overview-kpi-grid">
      <div class="glass-card studio-kpi-card">
        <span class="kpi-label">Tổng số bệnh nhân</span>
        <strong class="kpi-value">${totalPatients}</strong>
        <small>${femaleCount} Nữ • ${maleCount} Nam • TB ${avgAge} tuổi</small>
      </div>
      <div class="glass-card studio-kpi-card">
        <span class="kpi-label">Hoàn thiện trung bình Cohort</span>
        <strong class="kpi-value" style="color:#34d399;">${avgPct}%</strong>
        <small>${full100Count}/${totalPatients} ca đủ 8/8 nhóm dữ liệu</small>
      </div>
      <div class="glass-card studio-kpi-card" style="cursor:pointer;" data-ov-filter-incomplete="1" title="Bấm để lọc các ca còn thiếu dữ liệu">
        <span class="kpi-label">Ca cần bổ sung dữ liệu</span>
        <strong class="kpi-value" style="color:#fbbf24;">${incompleteCount}</strong>
        <small>Bấm để lọc riêng ca dưới 100%</small>
      </div>
      <div class="glass-card studio-kpi-card">
        <span class="kpi-label">Tổng tài nguyên đa phương thức</span>
        <strong class="kpi-value" style="color:var(--cyan);">${totalAssets}</strong>
        <small>${totalCustomMb} MB tệp người dùng đã tải lên</small>
      </div>
      <div class="glass-card studio-kpi-card">
        <span class="kpi-label">Tổng đợt khám (Encounters)</span>
        <strong class="kpi-value">${totalEnc}</strong>
        <small>Trung bình ${totalPatients ? (totalEnc / totalPatients).toFixed(1) : '0'} mốc / bệnh nhân</small>
      </div>
    </div>

    <div class="overview-charts-grid">
      <article class="glass-card ov-analytics-card">
        <div class="ps-block-head" style="margin-bottom:10px;">
          <strong>Độ phủ 8 nhóm dữ liệu toàn Cohort</strong>
          <small>${state.overviewMissingKey !== 'all' ? `<button type="button" class="chip-sm" id="btn-ov-clear-missing">Bỏ lọc thiếu</button>` : 'Bấm vào từng thanh để lọc ca còn thiếu mục đó'}</small>
        </div>
        <div class="ov-coverage-list">
          ${coverageStats.map((st) => `
            <button type="button" class="ov-cov-row ${state.overviewMissingKey === st.key ? 'active-filter' : ''}" data-ov-cov-key="${escapeHtml(st.key)}">
              <span class="ov-cov-name">${escapeHtml(st.label)}</span>
              <div class="ov-cov-bar-track">
                <div class="ov-cov-bar-fill" style="width:${st.pct}%;background:${st.pct === 100 ? '#10b981' : st.pct >= 70 ? '#38bdf8' : '#f59e0b'};"></div>
              </div>
              <span class="ov-cov-num">${st.covered}/${st.total} (${st.pct}%)</span>
            </button>
          `).join('')}
        </div>
      </article>

      <article class="glass-card ov-analytics-card">
        <div class="ps-block-head" style="margin-bottom:10px;">
          <strong>Trạng thái ca bệnh &amp; Cảnh báo thiếu dữ liệu</strong>
          <small>Cập nhật theo thời gian thực</small>
        </div>
        <div class="ov-stacked-bar" aria-label="Case status distribution">
          <div style="width:${pctTotal(completeCount)}%;background:#10b981;" title="Complete: ${completeCount}"></div>
          <div style="width:${pctTotal(inProgCount)}%;background:#f59e0b;" title="In Progress: ${inProgCount}"></div>
          <div style="width:${pctTotal(followUpCount)}%;background:#38bdf8;" title="Follow-up: ${followUpCount}"></div>
        </div>
        <div class="ov-dist-chips">
          <span class="ov-legend-chip"><i style="background:#10b981;"></i>Complete: <b>${completeCount}</b></span>
          <span class="ov-legend-chip"><i style="background:#f59e0b;"></i>In Progress: <b>${inProgCount}</b></span>
          <span class="ov-legend-chip"><i style="background:#38bdf8;"></i>Follow-up: <b>${followUpCount}</b></span>
        </div>

        <div class="ps-block-head" style="margin:12px 0 8px;">
          <strong>Ca ưu tiên bổ sung dữ liệu</strong>
          <small>${alertRows.length} ca chưa đủ 100%</small>
        </div>
        <div class="ov-alert-list">
          ${alertRows.length ? alertRows.map((r) => {
            const firstMiss = r.checklist.find((c) => c.count === 0);
            return `
              <div class="ov-alert-row">
                <div style="min-width:0;flex:1;">
                  <strong style="font-size:12px;">${escapeHtml(r.patient.caseBadge)} • ${escapeHtml(r.patient.patientId)}</strong>
                  <div style="font-size:11px;color:var(--text-muted);">${r.pct}% • Thiếu: ${r.checklist.filter((c) => c.count === 0).map((c) => c.label).join(', ')}</div>
                </div>
                ${canMutate() && firstMiss
                  ? `<button type="button" class="chip-sm" data-ov-quick-upload="${escapeHtml(firstMiss.slotId)}" data-patient-id="${escapeHtml(r.patient.patientId)}">+ Tải ${escapeHtml(firstMiss.label)}</button>`
                  : `<button type="button" class="chip-sm" data-ov-manage="${escapeHtml(r.patient.patientId)}">Mở ca</button>`}
              </div>
            `;
          }).join('') : `<div style="padding:12px;border-radius:10px;background:rgba(16,185,129,0.1);border:1px solid rgba(16,185,129,0.3);font-size:12px;color:#6ee7b7;">✓ Tất cả các ca đều đã đủ 8/8 nhóm dữ liệu!</div>`}
        </div>
      </article>
    </div>

    <div class="studio-toolbar">
      <input type="text" class="studio-search-input" id="ov-search" value="${escapeHtml(state.overviewSearch)}" placeholder="Tìm bệnh nhân theo mã, tên ca, chẩn đoán hoặc dấu hiệu lâm sàng..." />
      <select id="ov-status-filter" class="ds-select-control">
        <option value="all" ${state.overviewStatus === 'all' ? 'selected' : ''}>Tất cả trạng thái</option>
        <option value="Complete" ${state.overviewStatus === 'Complete' ? 'selected' : ''}>Complete</option>
        <option value="In Progress" ${state.overviewStatus === 'In Progress' ? 'selected' : ''}>In Progress</option>
        <option value="Follow-up" ${state.overviewStatus === 'Follow-up' ? 'selected' : ''}>Follow-up</option>
      </select>
      <select id="ov-missing-filter" class="ds-select-control">
        <option value="all" ${state.overviewMissingKey === 'all' ? 'selected' : ''}>Độ đầy đủ: Tất cả</option>
        <option value="incomplete" ${state.overviewMissingKey === 'incomplete' ? 'selected' : ''}>Chỉ ca thiếu dữ liệu (&lt;100%)</option>
        ${modalityDefs.map((md) => `<option value="${md.key}" ${state.overviewMissingKey === md.key ? 'selected' : ''}>Thiếu: ${escapeHtml(md.label)}</option>`).join('')}
      </select>
      <select id="ov-sort" class="ds-select-control">
        <option value="completeness-asc" ${state.overviewSort === 'completeness-asc' ? 'selected' : ''}>Sắp xếp: Thiếu nhiều nhất trước</option>
        <option value="completeness-desc" ${state.overviewSort === 'completeness-desc' ? 'selected' : ''}>Sắp xếp: Đầy đủ nhất trước</option>
        <option value="id-asc" ${state.overviewSort === 'id-asc' ? 'selected' : ''}>Sắp xếp: Mã ID (A → Z)</option>
        <option value="assets-desc" ${state.overviewSort === 'assets-desc' ? 'selected' : ''}>Sắp xếp: Nhiều file nhất</option>
      </select>
      <select id="ov-pagesize" class="ds-select-control" aria-label="Rows per page">
        <option value="10" ${pageSize === 10 ? 'selected' : ''}>10 / trang</option>
        <option value="25" ${pageSize === 25 ? 'selected' : ''}>25 / trang</option>
        <option value="50" ${pageSize === 50 ? 'selected' : ''}>50 / trang</option>
      </select>
    </div>

    <div class="glass-card cohort-matrix-wrap">
      <table class="cohort-matrix-table">
        <thead>
          <tr>
            <th>Bệnh nhân</th>
            <th>Chẩn đoán</th>
            <th>Trạng thái</th>
            <th>Hoàn thiện</th>
            ${modalityDefs.map((md) => `<th title="${escapeHtml(md.label)}" style="text-align:center;">${escapeHtml(md.short)}</th>`).join('')}
            <th style="text-align:center;">Mốc</th>
            <th style="text-align:right;">Thao tác</th>
          </tr>
        </thead>
        <tbody>
          ${pageRows.length ? pageRows.map((r) => {
            const p = r.patient;
            const isAct = p.patientId === state.activePatientId;
            return `
              <tr class="${isAct ? 'ov-row-active' : ''}">
                <td>
                  <div class="ds-asset-cell">
                    <img src="${getSyntheticAvatarUrl(p, 'portrait')}" alt="" draggable="false" />
                    <div style="min-width:0;">
                      <strong style="font-size:12.5px;color:#f8fafc;">${escapeHtml(p.caseBadge)}</strong>
                      <div class="mono" style="font-size:10.5px;color:var(--cyan);">${escapeHtml(p.patientId)} • ${p.age}T/${escapeHtml(p.gender === 'Male' ? 'Nam' : 'Nữ')}</div>
                    </div>
                  </div>
                </td>
                <td><div class="ov-diag-cell">${escapeHtml(p.diagnosis)}</div></td>
                <td><span class="status-complete-pill" style="color:${p.status === 'Complete' ? '#34d399' : p.status === 'Follow-up' ? '#38bdf8' : '#fbbf24'};">${escapeHtml(p.status)}</span></td>
                <td>
                  <div class="ps-progress-row" style="min-width:96px;">
                    <div class="ps-progress-track"><div class="ps-progress-fill" style="width:${r.pct}%;"></div></div>
                    <span>${r.pct}%</span>
                  </div>
                </td>
                ${modalityDefs.map((md) => {
                  const cnt = r.checklist.find((c) => c.key === md.key)?.count || 0;
                  return cnt > 0
                    ? `<td style="text-align:center;"><span class="mtx-dot-ok" title="${escapeHtml(md.label)}: ${cnt} tệp">✓${cnt}</span></td>`
                    : `<td style="text-align:center;"><button type="button" class="mtx-dot-miss" data-ov-quick-upload="${escapeHtml(md.slotId)}" data-patient-id="${escapeHtml(p.patientId)}" title="Thiếu ${escapeHtml(md.label)} — bấm để tải lên">+</button></td>`;
                }).join('')}
                <td style="text-align:center;"><span class="hud-badge">${r.encCount}</span></td>
                <td>
                  <div class="ds-actions-cell">
                    <button type="button" class="chip-sm" data-select-patient="${escapeHtml(p.patientId)}">3D</button>
                    <button type="button" class="chip-sm" data-ov-manage="${escapeHtml(p.patientId)}">Hồ sơ</button>
                    <button type="button" class="chip-sm" data-ov-files="${escapeHtml(p.patientId)}">File (${r.assetCount})</button>
                  </div>
                </td>
              </tr>
            `;
          }).join('') : `<tr><td colspan="14" style="text-align:center;padding:22px;color:var(--text-muted);">Không có bệnh nhân khớp bộ lọc hiện tại.</td></tr>`}
        </tbody>
      </table>
      <div class="studio-pagination">
        <span>Hiển thị <strong>${totalFiltered ? startIdx + 1 : 0}–${Math.min(startIdx + pageSize, totalFiltered)}</strong> / ${totalFiltered} bệnh nhân</span>
        <div style="display:flex;gap:6px;align-items:center;">
          <button type="button" class="chip-sm" data-ov-page="${state.overviewPage - 1}" ${state.overviewPage <= 1 ? 'disabled' : ''}>← Trước</button>
          <span class="mono" style="font-size:11.5px;">Trang ${state.overviewPage} / ${totalPages}</span>
          <button type="button" class="chip-sm" data-ov-page="${state.overviewPage + 1}" ${state.overviewPage >= totalPages ? 'disabled' : ''}>Sau →</button>
        </div>
      </div>
    </div>
  `;
}

function exportCohortCsv() {
  const cols = ['PatientID', 'CaseBadge', 'Status', 'Age', 'Gender', 'Diagnosis', 'CompletenessPct', 'Encounters', 'TotalAssets', 'Facial3D', 'IOS', 'CBCT', 'Exocad', 'ExtraoralPhoto', 'IntraoralPhoto', 'XRay', 'VideoOrPDF'];
  const csvEsc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = [cols.join(',')];
  for (const p of state.patients) {
    const cl = getPatientModalityChecklist(p);
    const pct = Math.round((cl.filter((c) => c.count > 0).length / cl.length) * 100);
    const byKey = Object.fromEntries(cl.map((c) => [c.key, c.count]));
    lines.push([
      p.patientId, p.caseBadge, p.status, p.age, p.gender, p.diagnosis, pct,
      p.encounters?.length || 0, p.assets?.length || 0,
      byKey.facial || 0, byKey.ios || 0, byKey.cbct || 0, byKey.exocad || 0,
      byKey.extraoral || 0, byKey.intraoral || 0, byKey.xray || 0, byKey.media || 0
    ].map(csvEsc).join(','));
  }
  const blob = new Blob([`\uFEFF${lines.join('\r\n')}`], { type: 'text/csv;charset=utf-8;' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `MMCR_Cohort_Overview_${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  showToast(`Đã xuất bảng tổng hợp ${state.patients.length} bệnh nhân (.CSV)`);
}

function getPatientModalityChecklist(patient) {
  const assets = patient?.assets || [];
  const check = (pred) => assets.filter(pred).length;
  return [
    { key: 'facial', label: '3D Facial Scan', slotId: 'facial', count: check((a) => a.type === '3d' && a.modality === 'facial') },
    { key: 'ios', label: 'IOS Upper / Lower', slotId: 'ios', count: check((a) => a.type === '3d' && a.modality === 'ios') },
    { key: 'cbct', label: 'CBCT 3D Mesh', slotId: 'cbct', count: check((a) => a.type === '3d' && a.modality === 'cbct') },
    { key: 'exocad', label: 'Exocad / CAD', slotId: 'exocad', count: check((a) => a.type === '3d' && a.modality === 'exocad') },
    { key: 'extraoral', label: 'Ảnh ngoài mặt', slotId: 'photo-front', count: check((a) => a.type === 'image' && a.subCategory === 'extraoral') },
    { key: 'intraoral', label: 'Ảnh trong miệng', slotId: 'photo-intra-front', count: check((a) => a.type === 'image' && (a.subCategory === 'intraoral' || a.subCategory === 'occlusal')) },
    { key: 'xray', label: 'X-quang OPG/Ceph', slotId: 'xray-opg', count: check((a) => a.subCategory === 'radiograph' && a.type === 'image') },
    { key: 'media', label: 'Video & Báo cáo PDF', slotId: 'video', count: check((a) => a.type === 'video' || a.type === 'report') }
  ];
}

function renderCaseLibraryView() {
  const el = document.getElementById('view-cases');
  if (!el) return;

  const totalPatients = state.patients.length;
  const completeCount = state.patients.filter((p) => p.status === 'Complete').length;
  const totalEncounters = state.patients.reduce((s, p) => s + (p.encounters?.length || 0), 0);
  const allAssets = state.patients.flatMap((p) => p.assets || []);
  const realCount = allAssets.filter((a) => a.isCustomUpload || a.url).length;

  const q = state.caseStudioSearch.trim().toLowerCase();
  const filteredPatients = state.patients.filter((p) => {
    const matchStatus = state.caseStudioStatus === 'all' || p.status === state.caseStudioStatus;
    const matchQ = !q || `${p.patientId} ${p.caseBadge} ${p.diagnosis} ${(p.keyFindings || []).join(' ')}`.toLowerCase().includes(q);
    return matchStatus && matchQ;
  }).sort((a, b) => {
    if (state.caseStudioSort === 'assets-desc') return (b.assets?.length || 0) - (a.assets?.length || 0);
    if (state.caseStudioSort === 'completeness-asc' || state.caseStudioSort === 'completeness-desc') {
      const pa = getPatientModalityChecklist(a).filter((c) => c.count > 0).length;
      const pb = getPatientModalityChecklist(b).filter((c) => c.count > 0).length;
      return state.caseStudioSort === 'completeness-asc' ? pa - pb : pb - pa;
    }
    return a.patientId.localeCompare(b.patientId);
  });

  const psPageSize = Number(state.caseStudioPageSize || 8);
  const psTotal = filteredPatients.length;
  const psTotalPages = Math.max(1, Math.ceil(psTotal / psPageSize));
  state.caseStudioPage = Math.max(1, Math.min(state.caseStudioPage, psTotalPages));
  const psStart = (state.caseStudioPage - 1) * psPageSize;
  const pagedPatients = filteredPatients.slice(psStart, psStart + psPageSize);

  if (!state.caseStudioSelectedId || !state.patients.some((p) => p.patientId === state.caseStudioSelectedId)) {
    state.caseStudioSelectedId = state.activePatientId;
  }
  const selected = state.patients.find((p) => p.patientId === state.caseStudioSelectedId) || pagedPatients[0] || getActivePatient();
  const selectedChecklist = selected ? getPatientModalityChecklist(selected) : [];
  const selectedPct = selectedChecklist.length
    ? Math.round((selectedChecklist.filter((c) => c.count > 0).length / selectedChecklist.length) * 100)
    : 0;

  const headerSwitch = `
    <div class="cbct-studio-topbar">
      <div class="segmented-tabs">
        <button type="button" class="seg-tab ${state.casesSubMode === 'detail' ? 'active' : ''}" data-cases-submode="detail">Hồ sơ &amp; Mốc khám</button>
        <button type="button" class="seg-tab ${state.casesSubMode === 'cohort' ? 'active' : ''}" data-cases-submode="cohort">Tổng hợp Toàn viện (${totalPatients})</button>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
        <span class="compact-stat-pill">${totalPatients} ca bệnh • ${completeCount} hoàn chỉnh • ${totalEncounters} mốc khám</span>
        ${state.casesSubMode === 'cohort' ? `<button type="button" class="btn-ghost btn-sm" id="btn-export-cohort-csv">⬇ Xuất CSV</button>` : `<a class="btn-ghost btn-sm" href="/api/mmcr/case-template-zip" download="MMCR_Case_Template.zip" style="text-decoration:none;">⬇ Thư mục mẫu (.ZIP)</a>`}
        ${canMutate() ? `<button type="button" class="btn-ghost btn-sm" id="btn-studio-open-import">+ Nhập .ZIP</button>` : ''}
        ${canMutate() ? `<button type="button" class="btn-primary-glow btn-sm" id="btn-new-patient-cta">+ Tạo bệnh nhân</button>` : ''}
      </div>
    </div>
  `;

  if (state.casesSubMode === 'cohort') {
    el.innerHTML = `${headerSwitch}${renderCohortOverviewMarkup()}`;
    return;
  }

  el.innerHTML = `
    ${headerSwitch}

    <div class="studio-toolbar">
      <input type="text" class="studio-search-input" id="ps-search" value="${escapeHtml(state.caseStudioSearch)}" placeholder="Tìm theo mã bệnh nhân (VH-2025-...), tên ca, chẩn đoán..." />
      <select id="ps-sort" class="ds-select-control">
        <option value="id-asc" ${state.caseStudioSort === 'id-asc' ? 'selected' : ''}>Mã ID (A → Z)</option>
        <option value="completeness-asc" ${state.caseStudioSort === 'completeness-asc' ? 'selected' : ''}>Thiếu dữ liệu trước</option>
        <option value="completeness-desc" ${state.caseStudioSort === 'completeness-desc' ? 'selected' : ''}>Đầy đủ nhất trước</option>
        <option value="assets-desc" ${state.caseStudioSort === 'assets-desc' ? 'selected' : ''}>Nhiều file nhất</option>
      </select>
      <div class="files-filter-tabs" style="margin-bottom:0;">
        <button type="button" class="ftab ${state.caseStudioStatus === 'all' ? 'active' : ''}" data-ps-status="all">Tất cả (${totalPatients})</button>
        <button type="button" class="ftab ${state.caseStudioStatus === 'Complete' ? 'active' : ''}" data-ps-status="Complete">Complete</button>
        <button type="button" class="ftab ${state.caseStudioStatus === 'In Progress' ? 'active' : ''}" data-ps-status="In Progress">In Progress</button>
      </div>
    </div>

    <div class="studio-split-grid">
      <div class="ps-list-col">
        ${pagedPatients.length ? pagedPatients.map((p) => {
          const isSel = p.patientId === selected?.patientId;
          const isAct = p.patientId === state.activePatientId;
          const cl = getPatientModalityChecklist(p);
          const pct = Math.round((cl.filter((c) => c.count > 0).length / cl.length) * 100);
          const n3d = p.assets.filter((a) => a.type === '3d').length;
          const nMedia = p.assets.length - n3d;
          return `
            <article class="glass-card ps-card ${isSel ? 'selected' : ''}" data-ps-select="${escapeHtml(p.patientId)}">
              <div class="ps-card-top">
                <img src="${getSyntheticAvatarUrl(p, 'portrait')}" alt="" class="ps-card-avatar" />
                <div style="min-width:0;flex:1;">
                  <div class="ps-card-badges">
                    <span class="case-badge-pill">${escapeHtml(p.caseBadge)} • ${escapeHtml(p.patientId)}</span>
                    <span class="status-complete-pill" style="color:${p.status === 'Complete' ? '#34d399' : '#fbbf24'};">${escapeHtml(p.status)}</span>
                  </div>
                  <div class="ps-card-diag">${escapeHtml(p.diagnosis)}</div>
                  <div class="ps-card-meta">${p.age} tuổi • ${escapeHtml(p.gender)} • ${p.encounters.length} mốc khám • ${n3d} 3D / ${nMedia} media</div>
                </div>
              </div>
              <div class="ps-progress-row">
                <div class="ps-progress-track"><div class="ps-progress-fill" style="width:${pct}%;"></div></div>
                <span>${pct}%</span>
              </div>
              <div class="ps-card-foot">
                <span style="font-size:10.5px;color:${isAct ? 'var(--cyan)' : 'var(--text-muted)'};">${isAct ? '● Đang mở trên 3D Cockpit' : (p.isSeed ? 'Hồ sơ chuẩn mẫu' : 'Hồ sơ người dùng')}</span>
                <button type="button" class="chip-sm" data-select-patient="${escapeHtml(p.patientId)}">Mở 3D →</button>
              </div>
            </article>
          `;
        }).join('') : `<div class="glass-card" style="padding:18px;text-align:center;color:var(--text-muted);">Không tìm thấy ca bệnh khớp từ khóa "${escapeHtml(state.caseStudioSearch)}".</div>`}
        ${psTotalPages > 1 ? `
          <div class="glass-card studio-pagination" style="padding:8px 12px;">
            <span>${psStart + 1}–${Math.min(psStart + psPageSize, psTotal)} / ${psTotal}</span>
            <div style="display:flex;gap:6px;align-items:center;">
              <button type="button" class="chip-sm" data-ps-page="${state.caseStudioPage - 1}" ${state.caseStudioPage <= 1 ? 'disabled' : ''}>←</button>
              <span class="mono" style="font-size:11px;">${state.caseStudioPage}/${psTotalPages}</span>
              <button type="button" class="chip-sm" data-ps-page="${state.caseStudioPage + 1}" ${state.caseStudioPage >= psTotalPages ? 'disabled' : ''}>→</button>
            </div>
          </div>
        ` : ''}
      </div>

      <div class="ps-detail-col">
        ${selected ? `
          <article class="glass-card ps-inspector-card">
            <div class="ps-inspector-head">
              <div style="display:flex;align-items:center;gap:12px;min-width:0;">
                <img src="${getSyntheticAvatarUrl(selected, state.avatarMode)}" alt="" class="ps-inspector-avatar" />
                <div style="min-width:0;">
                  <div style="display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin-bottom:4px;">
                    <span class="case-badge-pill">${escapeHtml(selected.caseBadge)}</span>
                    <span class="mono" style="font-size:12px;color:var(--cyan);">${escapeHtml(selected.patientId)}</span>
                    <span class="status-complete-pill">${escapeHtml(selected.status)}</span>
                  </div>
                  <h3 style="margin:0;font-size:16px;line-height:1.3;">${escapeHtml(selected.diagnosis)}</h3>
                  <p style="margin:3px 0 0;font-size:12px;color:var(--text-muted);">${selected.age} tuổi • ${escapeHtml(selected.gender)} • ${escapeHtml(selected.clinicalInfo?.chiefComplaint || '')}</p>
                </div>
              </div>
            </div>

            <div class="ps-action-bar">
              <button type="button" class="btn-primary-glow" data-select-patient="${escapeHtml(selected.patientId)}">Mở trên 3D Dashboard →</button>
              ${canMutate() ? `<button type="button" class="btn-ghost" data-edit-patient="${escapeHtml(selected.patientId)}">✏ Sửa hồ sơ</button>` : ''}
              ${canMutate() ? `<button type="button" class="btn-ghost" data-add-encounter="${escapeHtml(selected.patientId)}">+ Thêm mốc khám</button>` : ''}
              ${canMutate() ? `<button type="button" class="btn-ghost" data-import-for-patient="${escapeHtml(selected.patientId)}">+ Import dữ liệu</button>` : ''}
              <button type="button" class="btn-ghost" data-open-data-patient="${escapeHtml(selected.patientId)}">Quản lý file (${selected.assets.length})</button>
              <button type="button" class="btn-ghost" data-export-manifest="${escapeHtml(selected.patientId)}">⬇ Manifest JSON</button>
              ${canMutate() && !selected.isSeed ? `<button type="button" class="btn-ghost" style="color:#fca5a5;border-color:rgba(248,113,113,0.35);" data-delete-patient="${escapeHtml(selected.patientId)}">🗑 Xóa ca</button>` : ''}
            </div>

            <div class="ps-section-block">
              <div class="ps-block-head">
                <strong>Bộ dữ liệu Digital Patient Twin (${selectedPct}% hoàn thiện)</strong>
                <small>Bấm vào từng mục để tải bổ sung đúng loại file</small>
              </div>
              <div class="ps-checklist-grid">
                ${selectedChecklist.map((c) => `
                  <button type="button" class="ps-check-pill ${c.count > 0 ? 'done' : 'missing'}" data-ps-slot-upload="${escapeHtml(c.slotId)}" data-patient-id="${escapeHtml(selected.patientId)}">
                    <span class="ps-check-dot">${c.count > 0 ? '✓' : '+'}</span>
                    <div style="text-align:left;min-width:0;">
                      <strong>${escapeHtml(c.label)}</strong>
                      <small>${c.count > 0 ? `${c.count} tài nguyên` : 'Chưa có • Bấm tải'}</small>
                    </div>
                  </button>
                `).join('')}
              </div>
            </div>

            <div class="ps-section-block">
              <div class="ps-block-head">
                <strong>Các mốc khám / Encounters (${selected.encounters.length})</strong>
                ${canMutate() ? `<button type="button" class="chip-sm" data-add-encounter="${escapeHtml(selected.patientId)}">+ Thêm mốc</button>` : ''}
              </div>
              <div class="ps-enc-list">
                ${(selected.encounters || []).map((enc, idx) => {
                  const linkedCount = (selected.assets || []).filter((a) => a.encounterId === enc.encounterId).length;
                  const canDelEnc = canMutate() && (enc.isCustomEncounter || (!selected.isSeed && selected.encounters.length > 1 && idx > 0));
                  return `
                    <div class="ps-enc-row">
                      <div style="min-width:0;flex:1;">
                        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                          <span class="mono" style="font-size:11.5px;color:var(--cyan);font-weight:700;">${escapeHtml(enc.date)}</span>
                          <strong style="font-size:13px;">${escapeHtml(enc.title)}</strong>
                          <span class="hud-badge">${escapeHtml(enc.phase || 'scan')}</span>
                        </div>
                        <p style="margin:3px 0 0;font-size:11.5px;color:var(--text-muted);">${escapeHtml(enc.summary || '')} • <b>${linkedCount} file</b></p>
                      </div>
                      <div style="display:flex;gap:6px;flex-shrink:0;">
                        <button type="button" class="chip-sm" data-open-data-enc="${escapeHtml(enc.encounterId)}" data-patient-id="${escapeHtml(selected.patientId)}">Xem file (${linkedCount})</button>
                        ${canDelEnc ? `<button type="button" class="chip-sm" style="color:#fca5a5;" data-delete-encounter="${escapeHtml(enc.encounterId)}" title="Xóa mốc khám">✕</button>` : ''}
                      </div>
                    </div>
                  `;
                }).join('')}
              </div>
            </div>
          </article>
        ` : ''}
      </div>
    </div>
  `;
}

function getDataStudioAssetKind(asset) {
  if (asset.type === '3d') return '3d';
  if (asset.type === 'video') return 'video';
  if (asset.type === 'report') return 'report';
  if (asset.subCategory === 'radiograph') return 'radiograph';
  return 'photo';
}

function renderDataStudioView() {
  const el = document.getElementById('view-data');
  if (!el) return;

  const activeP = getActivePatient();
  const scopedPatients = state.dataStudioScope === 'all' ? state.patients : (activeP ? [activeP] : []);
  const scopedRows = [];
  for (const p of scopedPatients) {
    for (const a of p.assets || []) {
      scopedRows.push({ patient: p, asset: a });
    }
  }

  const totalAssets = scopedRows.length;
  const realRows = scopedRows.filter((r) => r.asset.isCustomUpload || (r.asset.url && !r.asset.renderKind));
  const totalBytes = scopedRows.reduce((s, r) => s + Number(r.asset.byteLength || 0), 0);
  const count3d = scopedRows.filter((r) => r.asset.type === '3d').length;
  const countMedia = totalAssets - count3d;

  const q = state.dataStudioSearch.trim().toLowerCase();
  const encOptions = [];
  const seenEnc = new Set();
  for (const p of scopedPatients) {
    for (const e of p.encounters || []) {
      if (!seenEnc.has(e.encounterId)) {
        seenEnc.add(e.encounterId);
        encOptions.push({ patientBadge: p.caseBadge, ...e });
      }
    }
  }

  const filteredRows = scopedRows.filter(({ patient, asset }) => {
    const kind = getDataStudioAssetKind(asset);
    const isReal = Boolean(asset.isCustomUpload || (asset.url && !asset.renderKind));
    if (state.dataStudioScope === 'all' && state.dataStudioPatientFilter !== 'all' && patient.patientId !== state.dataStudioPatientFilter) return false;
    if (state.dataStudioType === 'real' && !isReal) return false;
    if (state.dataStudioType !== 'all' && state.dataStudioType !== 'real' && kind !== state.dataStudioType) return false;
    if (state.dataStudioEncounter !== 'all' && asset.encounterId !== state.dataStudioEncounter) return false;
    if (q) {
      const hay = `${asset.title} ${asset.id} ${asset.modality} ${asset.subCategory} ${asset.viewTag} ${asset.deviceVendor} ${asset.originalFormat} ${patient.patientId} ${patient.caseBadge}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const dsPageSize = Number(state.dataStudioPageSize || 20);
  const dsTotal = filteredRows.length;
  const dsTotalPages = Math.max(1, Math.ceil(dsTotal / dsPageSize));
  state.dataStudioPage = Math.max(1, Math.min(state.dataStudioPage, dsTotalPages));
  const dsStart = (state.dataStudioPage - 1) * dsPageSize;
  const pageDataRows = filteredRows.slice(dsStart, dsStart + dsPageSize);

  // Clean up stale selections
  const visibleIds = new Set(pageDataRows.map((r) => r.asset.id));
  for (const id of Array.from(state.dataStudioSelectedIds)) {
    if (!visibleIds.has(id)) state.dataStudioSelectedIds.delete(id);
  }

  const selCount = state.dataStudioSelectedIds.size;
  const kindLabel = { '3d': '3D Mesh', photo: 'Ảnh lâm sàng', radiograph: 'X-quang', video: 'Video', report: 'PDF' };

  const topSwitch = `
    <div class="cbct-studio-topbar">
      <div class="segmented-tabs">
        <button type="button" class="seg-tab ${state.dataSubMode === 'gallery' ? 'active' : ''}" data-data-submode="gallery">🖼 Thư viện Ảnh · Video · PDF</button>
        <button type="button" class="seg-tab ${state.dataSubMode === 'table' ? 'active' : ''}" data-data-submode="table">📋 Bảng Quản lý Tệp (${totalAssets})</button>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
        <span class="compact-stat-pill">${count3d} Model 3D • ${countMedia} Tư liệu 2D • ${realRows.length} File thực tế</span>
        <a class="btn-ghost btn-sm" href="/api/mmcr/case-template-zip" download="MMCR_Case_Template.zip" style="text-decoration:none;">⬇ Thư mục mẫu</a>
        ${canMutate() ? `<button type="button" class="btn-primary-glow btn-sm" id="btn-ds-import">+ Tải dữ liệu</button>` : ''}
      </div>
    </div>
  `;

  if (state.dataSubMode === 'gallery') {
    const galleryAssets = (activeP?.assets || []).filter((a) => a.type !== '3d').filter((a) => {
      if (state.dataGalleryCat === 'all') return true;
      if (state.dataGalleryCat === 'video') return a.type === 'video';
      if (state.dataGalleryCat === 'report') return a.type === 'report';
      if (state.dataGalleryCat === 'radiograph') return a.subCategory === 'radiograph';
      if (state.dataGalleryCat === 'extraoral') return a.subCategory === 'extraoral';
      if (state.dataGalleryCat === 'intraoral') return a.subCategory === 'intraoral' || a.subCategory === 'occlusal';
      return true;
    });
    const gTabs = [
      ['all', 'Tất cả 2D'],
      ['extraoral', 'Ngoài mặt'],
      ['intraoral', 'Trong miệng'],
      ['radiograph', 'X-Quang'],
      ['video', 'Video'],
      ['report', 'Báo cáo PDF']
    ];
    el.innerHTML = `
      ${topSwitch}
      <div class="studio-toolbar" style="margin-bottom:12px;">
        <span style="font-size:12.5px;color:var(--text-muted);">Ca đang xem: <strong style="color:var(--text-main);">${escapeHtml(activeP?.caseBadge || '')} (${escapeHtml(activeP?.patientId || '')})</strong></span>
        <div class="files-filter-tabs" style="margin-bottom:0;">
          ${gTabs.map(([k, lbl]) => `<button type="button" class="ftab ${state.dataGalleryCat === k ? 'active' : ''}" data-data-gcat="${k}">${lbl}</button>`).join('')}
        </div>
      </div>
      <div class="cards-grid-3">
        ${galleryAssets.length ? galleryAssets.map((item) => {
          const img = getAssetCardThumbUrl(item);
          return `
            <article class="glass-card media-gallery-card">
              <img src="${img}" alt="${escapeHtml(item.title)}" style="width:100%;height:175px;object-fit:contain;background:#070c1a;padding:8px;border-radius:10px;border:1px solid var(--border-subtle);margin-bottom:8px;cursor:pointer;" data-open-file="${escapeHtml(item.id)}" />
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
                <strong style="font-size:13px;">${escapeHtml(item.title)}</strong>
                <span class="hud-badge">${escapeHtml((item.subCategory || item.type).toUpperCase())}</span>
              </div>
              <p style="font-size:11.5px;color:var(--text-muted);margin:4px 0 8px;">${escapeHtml(item.viewTag || '')} • ${escapeHtml(item.encounterId)}</p>
              <button type="button" class="btn-ghost btn-sm" data-open-file="${escapeHtml(item.id)}">${!item.url && item.renderKind ? 'Xem hướng dẫn &amp; tải' : 'Xem toàn màn hình'}</button>
            </article>
          `;
        }).join('') : `<div class="glass-card" style="padding:24px;text-align:center;color:var(--text-muted);grid-column:1/-1;">Chưa có tư liệu trong nhóm này.</div>`}
      </div>
    `;
    return;
  }

  el.innerHTML = `
    ${topSwitch}

    <div class="studio-toolbar ds-toolbar-col">
      <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;justify-content:space-between;width:100%;">
        <div class="files-filter-tabs" style="margin-bottom:0;">
          <button type="button" class="ftab ${state.dataStudioScope === 'active' ? 'active' : ''}" data-ds-scope="active">Ca đang chọn</button>
          <button type="button" class="ftab ${state.dataStudioScope === 'all' ? 'active' : ''}" data-ds-scope="all">Tất cả bệnh nhân</button>
        </div>
        <div class="files-filter-tabs" style="margin-bottom:0;">
          ${[
            ['all', 'Tất cả'],
            ['3d', '3D Models'],
            ['photo', 'Ảnh lâm sàng'],
            ['radiograph', 'X-quang'],
            ['video', 'Video'],
            ['report', 'PDF'],
            ['real', 'Chỉ file thật']
          ].map(([k, lbl]) => `<button type="button" class="ftab ${state.dataStudioType === k ? 'active' : ''}" data-ds-type="${k}">${lbl}</button>`).join('')}
        </div>
      </div>
      <div style="display:flex;flex-wrap:wrap;gap:8px;width:100%;">
        <input type="text" class="studio-search-input" id="ds-search" value="${escapeHtml(state.dataStudioSearch)}" placeholder="Lọc theo tên file, mã asset, định dạng (.GLB/.STL/.JPG), thiết bị..." style="flex:1;min-width:220px;" />
        ${state.dataStudioScope === 'all' ? `
          <select id="ds-patient-filter" class="ds-select-control">
            <option value="all">Tất cả bệnh nhân (${state.patients.length})</option>
            ${state.patients.map((p) => `<option value="${escapeHtml(p.patientId)}" ${state.dataStudioPatientFilter === p.patientId ? 'selected' : ''}>${escapeHtml(p.caseBadge)} — ${escapeHtml(p.patientId)}</option>`).join('')}
          </select>
        ` : ''}
        <select id="ds-enc-filter" class="ds-select-control">
          <option value="all">Tất cả mốc khám (${encOptions.length})</option>
          ${encOptions.map((e) => `<option value="${escapeHtml(e.encounterId)}" ${state.dataStudioEncounter === e.encounterId ? 'selected' : ''}>${state.dataStudioScope === 'all' ? `[${escapeHtml(e.patientBadge)}] ` : ''}${escapeHtml(e.date)} — ${escapeHtml(e.title)}</option>`).join('')}
        </select>
        <select id="ds-pagesize" class="ds-select-control" aria-label="Rows per page">
          <option value="20" ${dsPageSize === 20 ? 'selected' : ''}>20 / trang</option>
          <option value="50" ${dsPageSize === 50 ? 'selected' : ''}>50 / trang</option>
          <option value="100" ${dsPageSize === 100 ? 'selected' : ''}>100 / trang</option>
        </select>
      </div>
    </div>

    ${selCount > 0 ? `
      <div class="ds-bulk-bar">
        <span>Đã chọn <strong>${selCount}</strong> mục</span>
        <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;">
          ${canMutate() && activeP ? `
            <select id="ds-bulk-enc" class="ds-select-control">
              ${(activeP.encounters || []).map((e) => `<option value="${escapeHtml(e.encounterId)}">${escapeHtml(e.date)} — ${escapeHtml(e.title)}</option>`).join('')}
            </select>
            <button type="button" class="btn-ghost" id="btn-ds-bulk-relink">Chuyển mốc khám</button>
            <button type="button" class="btn-ghost" style="color:#fca5a5;" id="btn-ds-bulk-delete">Xóa file đã tải lên</button>
          ` : ''}
          <button type="button" class="chip-sm" id="btn-ds-bulk-clear">Bỏ chọn</button>
        </div>
      </div>
    ` : ''}

    <div class="glass-card ds-table-wrap">
      <table class="ds-table">
        <thead>
          <tr>
            <th style="width:34px;"><input type="checkbox" id="ds-check-all" ${pageDataRows.length && selCount === pageDataRows.length ? 'checked' : ''} aria-label="Select all visible assets" /></th>
            <th>Tài nguyên (Asset)</th>
            <th>Ca bệnh</th>
            <th>Phân loại</th>
            <th>Mốc khám (Encounter)</th>
            <th>Nguồn / Kích thước</th>
            <th style="text-align:right;">Thao tác</th>
          </tr>
        </thead>
        <tbody>
          ${pageDataRows.length ? pageDataRows.map(({ patient, asset }) => {
            const thumb = asset.type === '3d'
              ? getIconPngUrl(asset.iconSlug || (asset.modality === 'ios' ? 'ios-model' : asset.modality === 'cbct' ? 'cbct-3d-scan' : asset.modality === 'exocad' ? 'exocad-view' : '3d-facial-scan'))
              : getAssetCardThumbUrl(asset);
            const isCustom = Boolean(asset.isCustomUpload);
            const isReal = isCustom || (asset.url && !asset.renderKind);
            const sizeTxt = asset.byteLength ? `${(asset.byteLength / (1024 * 1024)).toFixed(2)} MB` : (asset.url ? 'Mẫu 3D/Studio' : 'Chưa tải file');
            const kind = getDataStudioAssetKind(asset);
            return `
              <tr>
                <td><input type="checkbox" data-ds-check="${escapeHtml(asset.id)}" ${state.dataStudioSelectedIds.has(asset.id) ? 'checked' : ''} aria-label="Select asset" /></td>
                <td>
                  <div class="ds-asset-cell">
                    <img src="${thumb}" alt="" draggable="false" />
                    <div style="min-width:0;">
                      <strong class="ds-asset-title">${escapeHtml(asset.title)}</strong>
                      <div class="ds-asset-sub">
                        <span class="fmt-pill">${escapeHtml(asset.originalFormat || asset.previewFormat || asset.type.toUpperCase())}</span>
                        <span>${escapeHtml(asset.viewTag || asset.deviceVendor || asset.id)}</span>
                      </div>
                    </div>
                  </div>
                </td>
                <td>
                  <span class="case-badge-pill">${escapeHtml(patient.caseBadge)}</span>
                  <div class="mono" style="font-size:10px;color:var(--text-muted);margin-top:2px;">${escapeHtml(patient.patientId)}</div>
                </td>
                <td><span class="hud-badge">${escapeHtml(kindLabel[kind] || asset.type.toUpperCase())}</span></td>
                <td>
                  <select class="ds-inline-enc" data-ds-inline-enc="${escapeHtml(asset.id)}" data-patient-id="${escapeHtml(patient.patientId)}" ${!canMutate() ? 'disabled' : ''}>
                    ${(patient.encounters || []).map((e) => `<option value="${escapeHtml(e.encounterId)}" ${e.encounterId === asset.encounterId ? 'selected' : ''}>${escapeHtml(e.date)} — ${escapeHtml(e.title)}</option>`).join('')}
                  </select>
                </td>
                <td>
                  <span class="${isReal ? 'ds-badge-real' : 'ds-badge-template'}">${isCustom ? 'File đã tải lên' : (isReal ? 'Demo 3D / WebM' : 'Hướng dẫn mẫu')}</span>
                  <div class="mono" style="font-size:10.5px;color:var(--text-muted);margin-top:2px;">${escapeHtml(sizeTxt)}</div>
                </td>
                <td>
                  <div class="ds-actions-cell">
                    ${asset.type === '3d'
                      ? `<button type="button" class="chip-sm" data-load-3d="${escapeHtml(asset.id)}" data-patient-id="${escapeHtml(patient.patientId)}">Mở 3D</button>`
                      : `<button type="button" class="chip-sm" data-open-file="${escapeHtml(asset.id)}" data-patient-id="${escapeHtml(patient.patientId)}">${!asset.url && asset.renderKind ? 'Hướng dẫn' : 'Xem'}</button>`}
                    ${canMutate() ? `<button type="button" class="chip-sm" data-edit-asset="${escapeHtml(asset.id)}" data-patient-id="${escapeHtml(patient.patientId)}" title="Sửa tên & metadata">✏</button>` : ''}
                    ${asset.url ? `<a class="chip-sm" href="${escapeHtml(asset.url)}" download style="text-decoration:none;" title="Tải về">⬇</a>` : ''}
                    ${isCustom && canMutate() ? `<button type="button" class="chip-sm" style="color:#fca5a5;" data-delete-asset="${escapeHtml(asset.id)}" data-patient-id="${escapeHtml(patient.patientId)}" title="Xóa file">🗑</button>` : ''}
                  </div>
                </td>
              </tr>
            `;
          }).join('') : `
            <tr><td colspan="7" style="text-align:center;padding:24px;color:var(--text-muted);">Không có dữ liệu phù hợp bộ lọc hiện tại.</td></tr>
          `}
        </tbody>
      </table>
      <div class="studio-pagination">
        <span>Hiển thị <strong>${dsTotal ? dsStart + 1 : 0}–${Math.min(dsStart + dsPageSize, dsTotal)}</strong> / ${dsTotal} tài nguyên</span>
        <div style="display:flex;gap:6px;align-items:center;">
          <button type="button" class="chip-sm" data-ds-page="${state.dataStudioPage - 1}" ${state.dataStudioPage <= 1 ? 'disabled' : ''}>← Trước</button>
          <span class="mono" style="font-size:11.5px;">Trang ${state.dataStudioPage} / ${dsTotalPages}</span>
          <button type="button" class="chip-sm" data-ds-page="${state.dataStudioPage + 1}" ${state.dataStudioPage >= dsTotalPages ? 'disabled' : ''}>Sau →</button>
        </div>
      </div>
    </div>
  `;
}

function setTriStudioFullscreen(enable, useNativeFs = true) {
  const wantFs = Boolean(enable);
  state.triStudioFullscreen = wantFs;
  const shell = document.getElementById('tri-studio-shell');
  const fsElem = document.fullscreenElement || document.webkitFullscreenElement;
  if (useNativeFs && shell) {
    const reqFs = shell.requestFullscreen || shell.webkitRequestFullscreen;
    const exitFs = document.exitFullscreen || document.webkitExitFullscreen;
    if (wantFs && !fsElem && reqFs) {
      Promise.resolve(reqFs.call(shell)).catch(() => {});
    } else if (!wantFs && fsElem && exitFs) {
      Promise.resolve(exitFs.call(document)).catch(() => {});
    }
  }
  syncTriStudioControlsDOM();
  setTimeout(resizeTriViewers, 60);
  setTimeout(resizeTriViewers, 220);
}

function setTriViewersPaused(paused) {
  if (paused) {
    document.documentElement.classList.remove('tri-fs-lock');
    document.body.classList.remove('tri-fs-lock');
  } else if (state.triStudioFullscreen) {
    document.documentElement.classList.add('tri-fs-lock');
    document.body.classList.add('tri-fs-lock');
  }
  for (const key of ['facial', 'ios', 'cbct']) {
    triViewers[key]?.setPaused(paused);
  }
}

function resizeTriViewers() {
  for (const key of ['facial', 'ios', 'cbct']) {
    triViewers[key]?.resize();
  }
}

function getTriPaneCandidates(patient, paneKey) {
  const models = (patient?.assets || []).filter((a) => a.type === '3d');
  if (paneKey === 'facial') {
    const primary = models.filter((m) => m.modality === 'facial' || m.modality === 'ceph');
    return primary.length ? primary : models;
  }
  if (paneKey === 'ios') {
    const iosOnly = models.filter((m) => m.modality === 'ios' || m.modality === 'exocad');
    return iosOnly;
  }
  return models.filter((m) => m.modality === 'cbct');
}

function resolveTriAssetForPane(patient, paneKey) {
  const all3d = (patient?.assets || []).filter((a) => a.type === '3d');
  const preferred = getTriPaneCandidates(patient, paneKey);
  const chosenId = state.triStudioSelectedIds[paneKey];
  if (chosenId) {
    const exact = all3d.find((a) => a.id === chosenId);
    if (exact && (preferred.some((x) => x.id === exact.id) || paneKey === 'facial')) return exact;
  }
  if (paneKey === 'facial') {
    return all3d.find((a) => a.modality === 'facial') || preferred[0] || null;
  }
  if (paneKey === 'ios') {
    return all3d.find((a) => a.modality === 'ios') || all3d.find((a) => a.modality === 'exocad') || null;
  }
  return all3d.find((a) => a.modality === 'cbct') || null;
}

function initTriViewers() {
  const configs = [
    { key: 'facial', stageId: 'tri-stage-facial', gizmoId: 'tri-gizmo-facial', loadId: 'tri-load-facial', badgeId: 'tri-badge-facial' },
    { key: 'ios', stageId: 'tri-stage-ios', gizmoId: 'tri-gizmo-ios', loadId: 'tri-load-ios', badgeId: 'tri-badge-ios' },
    { key: 'cbct', stageId: 'tri-stage-cbct', gizmoId: 'tri-gizmo-cbct', loadId: 'tri-load-cbct', badgeId: 'tri-badge-cbct' }
  ];

  for (const cfg of configs) {
    if (triViewers[cfg.key]) continue;
    const stageEl = document.getElementById(cfg.stageId);
    const gizmoEl = document.getElementById(cfg.gizmoId);
    if (!stageEl) continue;

    const markActivePane = () => {
      activeTriDragPane = cfg.key;
    };
    stageEl.addEventListener('pointerdown', markActivePane, { passive: true });
    stageEl.addEventListener('wheel', markActivePane, { passive: true });

    const v = new MMCRViewer3D(stageEl, gizmoEl, {
      onLoadStart: () => {
        const l = document.getElementById(cfg.loadId);
        if (l) l.hidden = false;
      },
      onLoadEnd: (asset, stats) => {
        const l = document.getElementById(cfg.loadId);
        if (l) l.hidden = true;
        const b = document.getElementById(cfg.badgeId);
        if (b) {
          const trisK = `${(stats.triangles / 1000).toFixed(1)}k tris`;
          b.textContent = `${asset.originalFormat?.split(' ')[0] || '3D'} • ${trisK}`;
        }
      },
      onLoadError: (asset) => {
        const l = document.getElementById(cfg.loadId);
        if (l) l.hidden = true;
        const b = document.getElementById(cfg.badgeId);
        if (b) b.textContent = `Lỗi tải ${asset.shortLabel || '3D'}`;
      },
      onCameraChange: (camState, isInteracting) => {
        if (!state.triStudioSync || triSyncLock) return;
        if (!isInteracting && activeTriDragPane !== cfg.key) return;
        if (activeTriDragPane && activeTriDragPane !== cfg.key) return;
        triSyncLock = true;
        try {
          for (const otherKey of ['facial', 'ios', 'cbct']) {
            if (otherKey !== cfg.key && triViewers[otherKey]) {
              triViewers[otherKey].applyCameraState(camState);
            }
          }
        } finally {
          triSyncLock = false;
        }
      }
    });
    v.setAuthToken?.(state.authToken);
    v.setTheme?.(state.theme);
    v.setAutoRotate(state.triStudioAutoRotate);
    v.setShadingMode(state.triStudioShading);
    triViewers[cfg.key] = v;
  }
}

function loadTriStudioModels(forceReload = false) {
  const p = getActivePatient();
  if (!p) return;
  if (triLoadedPatientId !== p.patientId) {
    triLoadedPatientId = p.patientId;
    state.triStudioSelectedIds = { facial: '', ios: '', cbct: '' };
  }

  for (const paneKey of ['facial', 'ios', 'cbct']) {
    const v = triViewers[paneKey];
    if (!v) continue;
    v.setAutoRotate(state.triStudioAutoRotate);
    v.setShadingMode(state.triStudioShading);

    const asset = resolveTriAssetForPane(p, paneKey);
    const emptyEl = document.getElementById(`tri-empty-${paneKey}`);
    const badgeEl = document.getElementById(`tri-badge-${paneKey}`);
    const loadEl = document.getElementById(`tri-load-${paneKey}`);
    const selEl = document.querySelector(`[data-tri-asset-select="${paneKey}"]`);

    if (asset) {
      if (emptyEl) emptyEl.hidden = true;
      state.triStudioSelectedIds[paneKey] = asset.id;
      if (selEl) selEl.value = asset.id;
      if (forceReload || triLoadedAssetIds[paneKey] !== asset.id) {
        triLoadedAssetIds[paneKey] = asset.id;
        v.loadAsset(asset).then(() => {
          v.setAutoRotate(state.triStudioAutoRotate);
          v.setShadingMode(state.triStudioShading);
        });
      }
    } else {
      triLoadedAssetIds[paneKey] = '';
      v.clearModel();
      if (loadEl) loadEl.hidden = true;
      if (emptyEl) emptyEl.hidden = false;
      if (badgeEl) badgeEl.textContent = 'Chưa có dữ liệu';
    }
  }
}

function syncTriStudioControlsDOM() {
  const p = getActivePatient();
  if (!p) return;

  const shell = document.getElementById('tri-studio-shell');
  const isFs = Boolean(state.triStudioFullscreen);
  const lockFs = Boolean(isFs && state.activeRoute === 'models');
  if (shell) shell.classList.toggle('is-fullscreen', isFs);
  document.documentElement.classList.toggle('tri-fs-lock', lockFs);
  document.body.classList.toggle('tri-fs-lock', lockFs);

  const grid = document.getElementById('tri-viewports-grid');
  if (grid) {
    grid.classList.toggle('layout-hero', state.triStudioLayout === 'tri-hero');
    grid.classList.toggle('solo-active', Boolean(state.triStudioSoloPane));
    grid.querySelectorAll('.tri-pane').forEach((pane) => {
      pane.classList.toggle('is-solo', pane.dataset.triPane === state.triStudioSoloPane);
    });
  }

  const pSel = document.getElementById('tri-patient-select');
  if (pSel) {
    pSel.innerHTML = state.patients.map((pat) =>
      `<option value="${escapeHtml(pat.patientId)}" ${pat.patientId === p.patientId ? 'selected' : ''}>${escapeHtml(pat.caseBadge)} • ${escapeHtml(pat.patientId)}</option>`
    ).join('');
  }

  const models = (p.assets || []).filter((a) => a.type === '3d');
  for (const paneKey of ['facial', 'ios', 'cbct']) {
    const sel = document.querySelector(`[data-tri-asset-select="${paneKey}"]`);
    if (!sel) continue;
    const preferred = getTriPaneCandidates(p, paneKey);
    const others = models.filter((m) => !preferred.some((x) => x.id === m.id));
    const options = [...preferred, ...others];
    const resolved = resolveTriAssetForPane(p, paneKey);
    sel.innerHTML = options.length
      ? options.map((m) => `<option value="${escapeHtml(m.id)}" ${resolved?.id === m.id ? 'selected' : ''}>${escapeHtml(m.title)} (${escapeHtml(m.originalFormat?.split(' ')[0] || '3D')})</option>`).join('')
      : '<option value="">-- Chưa có model 3D --</option>';
  }

  document.getElementById('btn-tri-sync')?.classList.toggle('active', state.triStudioSync);
  document.getElementById('btn-tri-autorotate')?.classList.toggle('active', state.triStudioAutoRotate);
  document.getElementById('btn-tri-layout')?.classList.toggle('active', state.triStudioLayout === 'tri-hero');
  const layoutBtn = document.getElementById('btn-tri-layout');
  if (layoutBtn) layoutBtn.textContent = state.triStudioLayout === 'tri-hero' ? '⊞ 1+2' : '⊟ 3 Cột';

  const fsBtn = document.getElementById('btn-tri-fullscreen');
  if (fsBtn) {
    fsBtn.classList.toggle('active', state.triStudioFullscreen);
    fsBtn.textContent = state.triStudioFullscreen ? '✕ Thu gọn' : '⛶ Toàn màn hình';
  }

  document.querySelectorAll('[data-tri-shading]').forEach((b) => {
    b.classList.toggle('active', b.dataset.triShading === state.triStudioShading);
  });
  document.querySelectorAll('[data-tri-solo]').forEach((b) => {
    b.classList.toggle('active', b.dataset.triSolo === state.triStudioSoloPane);
  });

  const metaSub = document.getElementById('tri-models-subhead');
  if (metaSub) {
    metaSub.textContent = `Chi tiết kỹ thuật ${models.length} mô hình 3D của ${p.caseBadge} (${p.patientId}) — chạm để mở trên sân khấu đơn hoặc xem DICOM MPR.`;
  }
  const metaGrid = document.getElementById('tri-models-meta-grid');
  if (metaGrid) {
    metaGrid.innerHTML = models.map((m) => `
      <article class="glass-card asset-meta-card">
        <div class="card-header-row">
          <strong style="font-size:15px;">${escapeHtml(m.title)}</strong>
          <span class="hud-badge">${escapeHtml(m.modality.toUpperCase())}</span>
        </div>
        <div class="meta-table">
          <span>Asset ID</span><span class="mono">${escapeHtml(m.id)}</span>
          <span>Encounter</span><span>${escapeHtml(m.encounterId)} (${escapeHtml(m.phase)})</span>
          <span>Region</span><span>${escapeHtml(m.anatomicalRegion || '-')}</span>
          <span>Device</span><span>${escapeHtml(m.deviceVendor || '-')}</span>
          <span>Formats</span><span>${escapeHtml(m.originalFormat)} → ${escapeHtml(m.previewFormat)}</span>
          <span>Units</span><span>${escapeHtml(m.units || 'mm')}</span>
          <span>Status</span><span style="color:#34d399;">${escapeHtml(m.status)}</span>
        </div>
        <div class="disclaimer-mini" style="margin-bottom:10px;">${escapeHtml(m.disclaimer || 'Visualization only')}</div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button type="button" class="btn-primary-glow" data-load-3d="${m.id}">Load in 3D Stage</button>
          ${m.modality === 'cbct' ? `<button type="button" class="btn-ghost" data-open-dicom="${m.id}">Open DICOM Slices</button>` : ''}
          ${m.isCustomUpload && canMutate() ? `<button type="button" class="btn-ghost" style="color:#fca5a5;" data-delete-asset="${m.id}">Delete</button>` : ''}
        </div>
      </article>
    `).join('');
  }
}

function renderModelsCenterView() {
  const el = document.getElementById('view-models');
  const p = getActivePatient();
  if (!el || !p) return;

  if (!document.getElementById('tri-studio-shell')) {
    el.innerHTML = `
      <div class="tri-studio-shell ${state.triStudioFullscreen ? 'is-fullscreen' : ''}" id="tri-studio-shell">
        <div class="tri-toolbar">
          <div class="tri-toolbar-left">
            <span class="tri-brand-pill">3D Studio • Quan sát Đa chiều</span>
            <select id="tri-patient-select" class="ds-select-control" aria-label="Chọn bệnh nhân"></select>
          </div>

          <div class="tri-toolbar-center">
            <div class="tri-btn-group" aria-label="Góc nhìn giải phẫu">
              <button type="button" class="chip-sm" data-tri-preset="front">Chính diện</button>
              <button type="button" class="chip-sm" data-tri-preset="right">Phải 90°</button>
              <button type="button" class="chip-sm" data-tri-preset="left">Trái 90°</button>
              <button type="button" class="chip-sm" data-tri-preset="top">Mặt nhai</button>
              <button type="button" class="chip-sm" data-tri-preset="iso">3/4 ISO</button>
            </div>
            <div class="tri-btn-group" aria-label="Chế độ vật liệu">
              <button type="button" class="chip-sm active" data-tri-shading="realistic">Thực tế</button>
              <button type="button" class="chip-sm" data-tri-shading="clay">Thạch cao</button>
              <button type="button" class="chip-sm" data-tri-shading="xray">X-Ray</button>
              <button type="button" class="chip-sm" data-tri-shading="wireframe">Lưới</button>
            </div>
          </div>

          <div class="tri-toolbar-right">
            <button type="button" class="chip-sm active" id="btn-tri-sync" title="Đồng bộ góc xoay giữa cả 3 model">🔗 Đồng bộ xoay</button>
            <button type="button" class="chip-sm" id="btn-tri-autorotate" title="Tự xoay cả 3 model">↻ Tự xoay</button>
            <button type="button" class="chip-sm" id="btn-tri-layout" title="Đổi bố cục 3 cột / 1+2">⊟ 3 Cột</button>
            ${canMutate() ? `<button type="button" class="chip-sm" id="btn-models-upload">+ Tải 3D</button>` : ''}
            <button type="button" class="btn-primary-glow tri-fs-btn" id="btn-tri-fullscreen">⛶ Toàn màn hình</button>
          </div>
        </div>

        <div class="tri-viewports-grid" id="tri-viewports-grid">
          <section class="tri-pane" data-tri-pane="facial">
            <header class="tri-pane-head">
              <div class="tri-pane-title">
                <span class="tri-step-num">01</span>
                <div>
                  <strong>3D Facial Scan</strong>
                  <small>Mô mềm khuôn mặt</small>
                </div>
              </div>
              <div class="tri-pane-actions">
                <select class="tri-asset-select" data-tri-asset-select="facial" aria-label="Chọn 3D Facial Scan"></select>
                <button type="button" class="chip-sm" data-tri-reset="facial" title="Reset góc nhìn">↻</button>
                <button type="button" class="chip-sm" data-tri-solo="facial" title="Phóng to riêng ô này">⛶</button>
              </div>
            </header>
            <div class="tri-canvas-wrap" id="tri-stage-facial">
              <span class="hud-badge tri-hud-badge" id="tri-badge-facial">Loading...</span>
              <canvas class="xyz-gizmo-canvas tri-gizmo" id="tri-gizmo-facial" width="58" height="58"></canvas>
              <div class="stage-loading" id="tri-load-facial" hidden><div class="spinner"></div><span>Đang tải Facial 3D...</span></div>
              <div class="tri-empty-state" id="tri-empty-facial" hidden>
                <strong>Chưa có 3D Facial Scan</strong>
                ${canMutate() ? `<button type="button" class="btn-primary-glow" data-tri-empty-upload="facial">+ Tải Facial 3D / Scaniverse ZIP</button>` : ''}
              </div>
            </div>
          </section>

          <section class="tri-pane" data-tri-pane="ios">
            <header class="tri-pane-head">
              <div class="tri-pane-title">
                <span class="tri-step-num">02</span>
                <div>
                  <strong>Intraoral Scan (IOS)</strong>
                  <small>Cung hàm trên / dưới / Exocad</small>
                </div>
              </div>
              <div class="tri-pane-actions">
                <select class="tri-asset-select" data-tri-asset-select="ios" aria-label="Chọn IOS Model"></select>
                <button type="button" class="chip-sm" data-tri-reset="ios" title="Reset góc nhìn">↻</button>
                <button type="button" class="chip-sm" data-tri-solo="ios" title="Phóng to riêng ô này">⛶</button>
              </div>
            </header>
            <div class="tri-canvas-wrap" id="tri-stage-ios">
              <span class="hud-badge tri-hud-badge" id="tri-badge-ios">Loading...</span>
              <canvas class="xyz-gizmo-canvas tri-gizmo" id="tri-gizmo-ios" width="58" height="58"></canvas>
              <div class="stage-loading" id="tri-load-ios" hidden><div class="spinner"></div><span>Đang tải IOS...</span></div>
              <div class="tri-empty-state" id="tri-empty-ios" hidden>
                <strong>Ca này chưa có IOS Cung hàm</strong>
                ${canMutate() ? `<button type="button" class="btn-primary-glow" data-tri-empty-upload="ios">+ Tải IOS (.PLY / .STL)</button>` : ''}
              </div>
            </div>
          </section>

          <section class="tri-pane" data-tri-pane="cbct">
            <header class="tri-pane-head">
              <div class="tri-pane-title">
                <span class="tri-step-num">03</span>
                <div>
                  <strong>CBCT STL (Xương hàm)</strong>
                  <small>Cấu trúc xương tách từ CBCT</small>
                </div>
              </div>
              <div class="tri-pane-actions">
                <select class="tri-asset-select" data-tri-asset-select="cbct" aria-label="Chọn CBCT STL"></select>
                <button type="button" class="chip-sm" id="btn-tri-dicom-mpr" title="Mở CBCT &amp; Multislice">MPR</button>
                <button type="button" class="chip-sm" data-tri-reset="cbct" title="Reset góc nhìn">↻</button>
                <button type="button" class="chip-sm" data-tri-solo="cbct" title="Phóng to riêng ô này">⛶</button>
              </div>
            </header>
            <div class="tri-canvas-wrap" id="tri-stage-cbct">
              <span class="hud-badge tri-hud-badge" id="tri-badge-cbct">Loading...</span>
              <canvas class="xyz-gizmo-canvas tri-gizmo" id="tri-gizmo-cbct" width="58" height="58"></canvas>
              <div class="stage-loading" id="tri-load-cbct" hidden><div class="spinner"></div><span>Đang tải CBCT STL...</span></div>
              <div class="tri-empty-state" id="tri-empty-cbct" hidden>
                <strong>Ca này chưa có CBCT STL</strong>
                ${canMutate() ? `<button type="button" class="btn-primary-glow" data-tri-empty-upload="cbct">+ Tải CBCT STL</button>` : ''}
              </div>
            </div>
          </section>
        </div>
      </div>
    `;
    initTriViewers();
  }

  syncTriStudioControlsDOM();
  loadTriStudioModels();
  syncViewerPauseWithRoute();
}

async function renderAboutView() {
  const el = document.getElementById('view-about');
  if (!el) return;

  const topSwitch = `
    <div class="cbct-studio-topbar">
      <div class="segmented-tabs">
        <button type="button" class="seg-tab ${state.aboutSubMode === 'system' ? 'active' : ''}" data-about-submode="system">Hệ thống &amp; Nhật ký Audit</button>
        <button type="button" class="seg-tab ${state.aboutSubMode === 'icons' ? 'active' : ''}" data-about-submode="icons">Bộ Icon 3D Tham khảo (104)</button>
      </div>
      <button type="button" class="btn-ghost btn-sm" id="btn-back-dashboard">← Về Quan sát 3D</button>
    </div>
  `;

  if (state.aboutSubMode === 'icons') {
    if (!state.iconPackManifest) {
      try {
        const r = await fetch('./assets/icons/manifest.json');
        if (r.ok) state.iconPackManifest = await r.json();
      } catch { /* ignore */ }
    }
    const manifest = state.iconPackManifest || { total: 104, categories: [], icons: [] };
    const q = state.iconSearchQuery.trim().toLowerCase();
    const filtered = (manifest.icons || []).filter((ic) => {
      const matchCat = state.iconFilterCategory === 'all' || ic.category === state.iconFilterCategory;
      const matchQ = !q || `${ic.label} ${ic.slug} ${ic.category} ${ic.categoryLabel || ''}`.toLowerCase().includes(q);
      return matchCat && matchQ;
    });
    el.innerHTML = `
      ${topSwitch}
      <div class="icon-pack-toolbar">
        <div class="files-filter-tabs" id="icon-pack-cats" style="margin-bottom:0;">
          <button type="button" class="ftab ${state.iconFilterCategory === 'all' ? 'active' : ''}" data-icat="all">All (${manifest.total || 104})</button>
          ${(manifest.categories || []).map((c) => {
            const cid = typeof c === 'object' ? c.id : c;
            const clabel = typeof c === 'object' ? c.label : c;
            return `<button type="button" class="ftab ${state.iconFilterCategory === cid ? 'active' : ''}" data-icat="${escapeHtml(cid)}">${escapeHtml(clabel)}</button>`;
          }).join('')}
        </div>
        <input type="text" id="icon-pack-search" value="${escapeHtml(state.iconSearchQuery)}" placeholder="Tìm trong 104 icon (PNG / ICO)..." style="background:#070d1d;border:1px solid var(--border-subtle);color:#f1f5f9;padding:7px 12px;border-radius:9px;font-size:12.5px;min-width:210px;" />
      </div>
      <div class="icon-pack-grid">
        ${filtered.map((ic) => `
          <article class="glass-card icon-pack-card">
            <img src="${getIconPngUrl(ic.slug)}" alt="${escapeHtml(ic.label)}" class="icon-pack-thumb" />
            <div class="icon-pack-title">${escapeHtml(ic.label)}</div>
            <div class="icon-pack-slug">${escapeHtml(ic.slug)}</div>
            <div class="icon-dl-row">
              <a class="icon-dl-btn" href="${getIconPngUrl(ic.slug)}" download="${escapeHtml(ic.slug)}.png">⬇ PNG</a>
              <a class="icon-dl-btn" href="${getIconIcoUrl(ic.slug)}" download="${escapeHtml(ic.slug)}.ico">⬇ ICO</a>
            </div>
          </article>
        `).join('')}
      </div>
    `;
    return;
  }

  try {
    const r = await apiFetch('/api/mmcr/audit');
    if (r.ok) state.auditLogs = (await r.json()).logs || [];
  } catch { /* ignore */ }

  el.innerHTML = `
    ${topSwitch}
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(320px,1fr));gap:14px;">
      <article class="glass-card about-panel">
        <h3 style="margin-top:0;color:var(--cyan);">Tuân thủ Ẩn danh &amp; Pháp lý Y tế</h3>
        <p style="font-size:13px;line-height:1.55;color:#cbd5e1;">
          Hệ thống MMCR được thiết kế phục vụ đào tạo Răng Hàm Mặt, hội chẩn đa phương thức và nghiên cứu lâm sàng.
          Áp dụng nguyên tắc ẩn danh dữ liệu, phân quyền vai trò (Admin / Bác sĩ / Viewer), chia sẻ QR có token tạm thời và ghi nhận Audit Log theo <strong>Luật Bảo vệ dữ liệu cá nhân 91/2025/QH15</strong> và <strong>Thông tư 13/2025/TT-BYT</strong>.
        </p>
        <div class="disclaimer-mini">Tài liệu trực quan hóa hỗ trợ hội chẩn — không thay thế HIS/EMR/PACS chính thức.</div>
      </article>
      <article class="glass-card about-panel">
        <h3 style="margin-top:0;color:var(--cyan);">Nhật ký Hoạt động Hệ thống (Audit Log)</h3>
        <div style="max-height:260px;overflow-y:auto;display:flex;flex-direction:column;gap:6px;font-size:12px;">
          ${state.auditLogs.length ? state.auditLogs.slice(0, 12).map((a) => `
            <div style="padding:7px 9px;border-radius:8px;background:rgba(8,14,30,0.75);border:1px solid var(--border-subtle);">
              <strong style="color:#7dd3fc;">${escapeHtml(a.action)}</strong> • ${escapeHtml(a.targetId)}
              <div style="color:var(--text-muted);font-size:11px;">${escapeHtml(a.actor)} (${escapeHtml(a.role)}) — ${escapeHtml(a.detail)}</div>
            </div>
          `).join('') : '<span style="color:var(--text-muted);">Chưa có nhật ký mới.</span>'}
        </div>
      </article>
    </div>
  `;
}

/* ==================== MODALS (LIGHTBOX / DICOM MPR / UPLOAD / NEW CASE) ==================== */
function openFileLightbox(assetId) {
  const p = getActivePatient();
  const item = p?.assets.find((a) => a.id === assetId);
  if (!item) return;

  const modal = document.getElementById('media-modal');
  document.getElementById('media-modal-eyebrow').textContent = `${p.caseBadge} • ${item.encounterId} • ${(item.subCategory || item.type).toUpperCase()}`;
  document.getElementById('media-modal-title').textContent = item.title;
  const body = document.getElementById('media-modal-body');

  if (item.type === 'video' && item.url) {
    body.innerHTML = `
      <video src="${item.url}" ${item.posterUrl ? `poster="${item.posterUrl}"` : ''} controls playsinline style="width:100%;max-height:70vh;border-radius:10px;background:#000;"></video>
      <p style="margin:10px 0 0;font-size:12.5px;color:var(--text-muted);">${escapeHtml(item.viewTag || '')} • Captured ${escapeHtml(item.capturedAt?.slice(0, 10) || '')}</p>
    `;
  } else if (item.type === 'image' && item.url && !item.renderKind) {
    body.innerHTML = `
      <img src="${item.url}" alt="${escapeHtml(item.title)}" style="width:100%;max-height:66vh;object-fit:contain;border-radius:10px;background:#020617;" />
      <p style="margin:10px 0 0;font-size:12.5px;color:var(--text-muted);">${escapeHtml(item.viewTag || '')} • Captured ${escapeHtml(item.capturedAt?.slice(0, 10) || '')}</p>
    `;
  } else if (item.type === 'report' && item.url && !item.renderKind) {
    body.innerHTML = `
      <iframe src="${item.url}" title="${escapeHtml(item.title)}" style="width:100%;height:64vh;border:1px solid var(--border-subtle);border-radius:10px;background:#fff;"></iframe>
      <div class="guide-footer-actions" style="margin-top:12px;">
        <a class="btn-primary-glow" href="${item.url}" download style="text-decoration:none;">⬇ Tải file PDF</a>
        <button type="button" class="btn-ghost" data-close-modal="media-modal">Đóng</button>
      </div>
    `;
  } else {
    const guide = getClinicalGuideSpec(item);
    body.innerHTML = `
      <div class="clinical-guide-panel">
        <div class="guide-hero-box">
          <img class="guide-hero-icon" src="${getIconPngUrl(guide.iconSlug)}" alt="${escapeHtml(guide.titleVi)}" draggable="false" />
          <div class="guide-hero-info">
            <div class="guide-hero-badges">
              <span class="guide-status-pill">Chưa có file thật • Hướng dẫn chuẩn hóa</span>
              ${(guide.formats || []).map((f) => `<span class="fmt-pill">${escapeHtml(f)}</span>`).join('')}
            </div>
            <h4>${escapeHtml(guide.titleVi)}</h4>
            <p>${escapeHtml(guide.subtitle)}</p>
          </div>
        </div>

        <div class="guide-checkpoints">
          <span class="guide-cp-label">Tiêu chuẩn đạt:</span>
          ${(guide.checkpoints || []).map((cp) => `<span class="guide-cp-chip">✓ ${escapeHtml(cp)}</span>`).join('')}
        </div>

        <div class="guide-steps-grid">
          ${(guide.steps || []).map((st) => `
            <div class="guide-step-card">
              <span class="guide-step-num">${escapeHtml(st.num)}</span>
              <div>
                <strong>${escapeHtml(st.title)}</strong>
                <p>${escapeHtml(st.detail)}</p>
              </div>
            </div>
          `).join('')}
        </div>

        <div class="guide-footer-actions">
          <button type="button" class="btn-ghost" data-close-modal="media-modal">Đóng</button>
          ${canMutate() ? `<button type="button" class="btn-primary-glow" data-guide-upload-slot="${escapeHtml(guide.slotId)}">+ Tải file thật cho mục này</button>` : ''}
        </div>
      </div>
    `;
  }
  modal.hidden = false;
}

function closeModalById(closeId) {
  const modalEl = document.getElementById(closeId);
  if (!modalEl) return;
  modalEl.hidden = true;
  if (closeId === 'dicom-modal') {
    if (document.fullscreenElement === document.getElementById('dicom-modal-panel')) {
      document.exitFullscreen?.().catch(() => {});
    }
    activeCbctWorkstation?.dispose();
    activeCbctWorkstation = null;
    const body = document.getElementById('dicom-modal-body');
    if (body) body.innerHTML = '';
  }
}

function openDicomMprModal(assetId, launchOpts = {}) {
  closeModalById('cbct-cap-modal');
  closeModalById('media-modal');
  cbctStudioState.subMode = 'workstation';
  cbctStudioState.pendingStudyId = launchOpts.studyId || BUILTIN_CBCT_STUDY_ID;
  cbctStudioState.pendingBookmark = launchOpts.bookmark || null;

  if (state.activeRoute === 'cbct') {
    if (inlineCbctWorkstation && !launchOpts.studyId && !launchOpts.bookmark) {
      inlineCbctWorkstation.scheduleRender();
      return;
    }
    renderCbctStudioView();
  } else {
    switchRoute('cbct');
  }
}

async function openCbctCaptureModal(capId) {
  const cap = cbctStudioState.captures.find((c) => c.id === capId);
  if (!cap) return;
  cbctStudioState.editingCapId = cap.id;
  document.getElementById('cbct-cap-modal-eyebrow').textContent = `${cap.planeType || 'CBCT'} • ${cap.patientId || 'VH-2025-001'}`;
  document.getElementById('cbct-cap-modal-title').textContent = cap.toothRegion || cap.studyTitle || 'Chi tiết ảnh cắt lớp CBCT';
  const img = document.getElementById('cbct-cap-modal-img');
  if (img) img.src = cap.dataUrl;
  const regInp = document.getElementById('cbct-cap-region');
  const plInp = document.getElementById('cbct-cap-plane');
  const noteInp = document.getElementById('cbct-cap-note');
  if (regInp) regInp.value = cap.toothRegion || '';
  if (plInp) plInp.value = cap.planeType || 'CBCT';
  if (noteInp) noteInp.value = cap.note || '';
  const mprBtn = document.getElementById('btn-cbct-cap-open-mpr');
  if (mprBtn) mprBtn.hidden = !cap.bookmark;
  document.getElementById('cbct-cap-modal').hidden = false;
}

function openCbctCompareModal() {
  const picked = cbctStudioState.compareIds
    .map((id) => cbctStudioState.captures.find((c) => c.id === id))
    .filter(Boolean);
  if (picked.length < 2) {
    showToast('Vui lòng tick chọn 2 ảnh CBCT để đối chiếu song song.', 'warn');
    return;
  }
  const body = document.getElementById('cbct-compare-body');
  if (!body) return;
  body.innerHTML = `
    <div class="cbct-compare-grid">
      ${picked.slice(0, 2).map((c, idx) => `
        <div class="cbct-compare-slot">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">
            <strong style="color:#38bdf8;">#${idx + 1} • ${escapeHtml(c.planeType)}</strong>
            <span class="mono" style="font-size:11px;color:#94a3b8;">${escapeHtml(c.patientId || '')}</span>
          </div>
          <img src="${c.dataUrl}" alt="${escapeHtml(c.toothRegion || c.planeType)}" />
          <div style="font-size:12px;color:#f8fafc;font-weight:600;">${escapeHtml(c.toothRegion || 'Chưa gắn vùng răng')}</div>
          <div style="font-size:11.5px;color:#cbd5e1;">${escapeHtml(c.note || '')}</div>
        </div>
      `).join('')}
    </div>
  `;
  document.getElementById('cbct-compare-modal').hidden = false;
}

async function renderCbctStudioView() {
  const el = document.getElementById('view-cbct');
  if (!el) return;

  const p = getActivePatient();
  const [studies, captures] = await Promise.all([
    listCbctStudies(null),
    listCbctCaptures(null)
  ]);
  cbctStudioState.studies = studies;
  cbctStudioState.captures = captures;

  const topHeader = `
    <div class="cbct-studio-topbar">
      <div class="segmented-tabs">
        <button type="button" class="seg-tab ${cbctStudioState.subMode === 'workstation' ? 'active' : ''}" data-cbct-submode="workstation">▦ Trạm Đọc phim &amp; Multislice</button>
        <button type="button" class="seg-tab ${cbctStudioState.subMode === 'library' ? 'active' : ''}" data-cbct-submode="library">🗂 Quản lý Ảnh &amp; Ca phim (<span id="cbct-lib-tab-count">${captures.length}</span>)</button>
      </div>
      <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;">
        ${cbctStudioState.subMode === 'workstation' ? `
          <span class="compact-stat-pill">${escapeHtml(p?.caseBadge || '')} • ${escapeHtml(p?.patientId || '')}</span>
          <button type="button" class="btn-ghost btn-sm" id="btn-cbct-inline-fs">⛶ Toàn màn hình</button>
        ` : `
          <button type="button" class="btn-ghost btn-sm" id="cbct-studio-upload-dicom">📂 Nạp DICOM / ZIP</button>
          <button type="button" class="btn-ghost btn-sm" id="cbct-studio-upload-img">🖼 Tải ảnh ngoài</button>
          <button type="button" class="btn-ghost btn-sm" id="cbct-studio-print-report">🖨 In báo cáo A4</button>
          <input type="file" id="cbct-studio-dicom-inp" accept=".dcm,.zip" multiple hidden />
          <input type="file" id="cbct-studio-img-inp" accept="image/*" multiple hidden />
        `}
      </div>
    </div>
  `;

  if (cbctStudioState.subMode === 'workstation') {
    disposeInlineCbctWorkstation();
    el.innerHTML = `
      ${topHeader}
      <div class="cbct-inline-shell" id="cbct-inline-shell">
        <div id="cbct-inline-ws-host" class="cbct-inline-ws-host"></div>
      </div>
    `;

    const host = document.getElementById('cbct-inline-ws-host');
    const studyId = cbctStudioState.pendingStudyId || BUILTIN_CBCT_STUDY_ID;
    const bookmark = cbctStudioState.pendingBookmark || null;
    cbctStudioState.pendingBookmark = null;

    inlineCbctWorkstation = mountCBCTWorkstation(host, {
      compact: false,
      caseLabel: `${p?.caseBadge || ''} • ${p?.patientId || ''}`,
      patientId: p?.patientId || 'VH-2025-001',
      encounterId: p?.encounters?.[0]?.encounterId || '',
      initialStudyId: studyId,
      initialBookmark: bookmark,
      apiFetch,
      canMutateServer: canMutate(),
      onCapture: async () => {
        const nextCaps = await listCbctCaptures(null);
        cbctStudioState.captures = nextCaps;
        const cntEl = document.getElementById('cbct-lib-tab-count');
        if (cntEl) cntEl.textContent = String(nextCaps.length);
      },
      onVolumeImported: async () => {
        cbctStudioState.studies = await listCbctStudies(null);
      }
    });

    el.querySelectorAll('[data-cbct-submode]').forEach((b) => {
      b.addEventListener('click', () => {
        cbctStudioState.subMode = b.dataset.cbctSubmode;
        renderCbctStudioView();
      });
    });

    document.getElementById('btn-cbct-inline-fs')?.addEventListener('click', () => {
      const shell = document.getElementById('cbct-inline-shell');
      if (!shell) return;
      if (document.fullscreenElement === shell) {
        document.exitFullscreen?.().catch(() => {});
      } else {
        shell.requestFullscreen?.().catch(() => {});
      }
      setTimeout(() => inlineCbctWorkstation?.scheduleRender(), 80);
    });
    return;
  }

  disposeInlineCbctWorkstation();

  const planeTabs = ['all', 'Multislice', 'Panoramic', 'Axial', 'Coronal', 'Sagittal', '4-Khung', 'Upload'];
  const q = cbctStudioState.query.trim().toLowerCase();
  const filteredCaptures = captures.filter((c) => {
    if (cbctStudioState.planeFilter !== 'all' && c.planeType !== cbctStudioState.planeFilter) return false;
    if (cbctStudioState.patientFilter === 'active' && c.patientId !== p?.patientId) return false;
    if (q) {
      const hay = `${c.toothRegion || ''} ${c.note || ''} ${c.studyTitle || ''} ${c.planeType || ''} ${c.patientId || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  el.innerHTML = `
    ${topHeader}

    <div class="cbct-studio-section-hdr">
      <h3 style="margin:0;font-size:14.5px;">Kho Ca phim 3D CBCT (${studies.length})</h3>
      <span style="font-size:12px;color:var(--text-muted);">Các khối DICOM tự nạp được lưu bền vững ngay trong trình duyệt.</span>
    </div>
    <div class="cbct-studies-grid">
      ${studies.map((s) => `
        <article class="cbct-study-card">
          <div class="cbct-study-card-top">
            <div>
              <h4>${escapeHtml(s.title)}</h4>
              <div class="cbct-study-meta mono">${escapeHtml((s.dims || []).join('×'))} • ${s.spacingMm?.[0] || 0.675} mm • ${s.sliceCount || s.dims?.[2] || '--'} lát</div>
            </div>
            <span class="badge-chip">${s.isBuiltin ? 'Mẫu chuẩn NNT' : 'DICOM Tự nạp'}</span>
          </div>
          <div class="cbct-study-meta">FOV: ${escapeHtml((s.fovMm || []).map((v) => Math.round(v)).join('×'))} mm • Ca: <strong>${escapeHtml(s.patientId || 'VH-2025-001')}</strong></div>
          <div class="cbct-study-actions">
            <button type="button" class="btn-primary-glow btn-sm" data-open-cbct-study="${escapeHtml(s.studyId)}">▶ Mở MPR &amp; Multislice</button>
            ${!s.isBuiltin ? `<button type="button" class="btn-ghost btn-sm" data-del-cbct-study="${escapeHtml(s.studyId)}">🗑 Xóa khối</button>` : ''}
          </div>
        </article>
      `).join('')}
    </div>

    <div class="cbct-studio-section-hdr">
      <h3 style="margin:0;font-size:14.5px;">Thư viện Hình ảnh Cắt lớp CBCT (${filteredCaptures.length}/${captures.length})</h3>
      <div style="display:flex;gap:8px;align-items:center;">
        <button type="button" class="btn-ghost btn-sm" id="cbct-studio-compare-btn" ${cbctStudioState.compareIds.length < 2 ? 'disabled' : ''}>
          ⇄ Đối chiếu 2 ảnh (${cbctStudioState.compareIds.length}/2)
        </button>
        ${cbctStudioState.compareIds.length ? `<button type="button" class="btn-ghost btn-sm" id="cbct-studio-clear-cmp">Bỏ chọn</button>` : ''}
      </div>
    </div>

    <div class="cbct-filter-bar">
      <div class="cbct-filter-tabs">
        ${planeTabs.map((t) => `
          <button type="button" class="chip-sm ${cbctStudioState.planeFilter === t ? 'active' : ''}" data-cbct-plane-filter="${escapeHtml(t)}">
            ${t === 'all' ? 'Tất cả mặt cắt' : escapeHtml(t)}
          </button>
        `).join('')}
      </div>
      <div class="cbct-filter-controls">
        <select id="cbct-studio-patient-filter">
          <option value="all" ${cbctStudioState.patientFilter === 'all' ? 'selected' : ''}>Tất cả bệnh nhân</option>
          <option value="active" ${cbctStudioState.patientFilter === 'active' ? 'selected' : ''}>Chỉ ${escapeHtml(p?.caseBadge || 'Ca hiện tại')}</option>
        </select>
        <input type="search" id="cbct-studio-search" value="${escapeHtml(cbctStudioState.query)}" placeholder="Tìm vùng răng, ghi chú, mã ca..." />
      </div>
    </div>

    ${filteredCaptures.length ? `
      <div class="cbct-gallery-grid">
        ${filteredCaptures.map((c) => {
          const isSel = cbctStudioState.compareIds.includes(c.id);
          return `
            <article class="cbct-cap-card ${isSel ? 'is-selected' : ''}">
              <div class="cbct-cap-thumb" data-inspect-cbct-cap="${escapeHtml(c.id)}">
                <img src="${c.dataUrl}" alt="${escapeHtml(c.toothRegion || c.planeType)}" loading="lazy" />
                <span class="cbct-cap-badge">${escapeHtml(c.planeType)}</span>
                <label class="cbct-cap-check" onclick="event.stopPropagation();">
                  <input type="checkbox" data-cmp-cbct-cap="${escapeHtml(c.id)}" ${isSel ? 'checked' : ''} /> So sánh
                </label>
              </div>
              <div class="cbct-cap-body">
                <h4 class="cbct-cap-title">${escapeHtml(c.toothRegion || c.planeType)}</h4>
                <p class="cbct-cap-note">${escapeHtml(c.note || 'Chưa có ghi chú lâm sàng.')}</p>
                <div class="cbct-cap-meta mono">${escapeHtml(c.patientId || 'VH-2025-001')} • ${new Date(c.createdAt || Date.now()).toLocaleString('vi-VN')}</div>
                <div class="cbct-cap-actions">
                  ${c.bookmark ? `<button type="button" class="btn-primary-glow btn-sm" data-mpr-bookmark="${escapeHtml(c.id)}">▦ Mở vị trí MPR</button>` : ''}
                  <button type="button" class="btn-ghost btn-sm" data-inspect-cbct-cap="${escapeHtml(c.id)}">✎ Ghi chú</button>
                  <a class="btn-ghost btn-sm" href="${c.dataUrl}" download="CBCT_${escapeHtml(c.planeType)}_${escapeHtml(c.id)}.png" style="text-decoration:none;">⬇</a>
                  ${!c.isBuiltin ? `<button type="button" class="btn-ghost btn-sm" data-del-cbct-cap="${escapeHtml(c.id)}">🗑</button>` : ''}
                </div>
              </div>
            </article>
          `;
        }).join('')}
      </div>
    ` : `
      <div class="panel" style="text-align:center;padding:28px;color:var(--text-muted);">
        Chưa có ảnh phù hợp bộ lọc. Chuyển sang tab <b>Trạm Đọc phim &amp; Multislice</b> rồi bấm nút 📷 ở bất kỳ khung nào để lưu ảnh ngay vào đây.
      </div>
    `}
  `;

  el.querySelectorAll('[data-cbct-submode]').forEach((b) => {
    b.addEventListener('click', () => {
      cbctStudioState.subMode = b.dataset.cbctSubmode;
      renderCbctStudioView();
    });
  });

  document.getElementById('cbct-studio-upload-dicom')?.addEventListener('click', () => {
    document.getElementById('cbct-studio-dicom-inp')?.click();
  });
  document.getElementById('cbct-studio-upload-img')?.addEventListener('click', () => {
    document.getElementById('cbct-studio-img-inp')?.click();
  });
  document.getElementById('cbct-studio-print-report')?.addEventListener('click', () => {
    openPrintableCbctReport(p, filteredCaptures);
  });

  document.getElementById('cbct-studio-dicom-inp')?.addEventListener('change', async (e) => {
    const files = e.target.files;
    if (!files?.length) return;
    try {
      showToast('Đang đọc & lưu chuỗi DICOM / ZIP vào CBCT Studio...', 'info');
      const vol = await loadDicomFilesFromInput(files);
      const saved = await saveCustomCbctStudy(vol, {
        patientId: p?.patientId || 'VH-2025-001',
        title: vol.meta?.title || `CBCT DICOM (${vol.dims?.join('×')})`
      });
      showToast(`Đã lưu ca phim ${saved.title}`, 'success');
      renderCbctStudioView();
    } catch (err) {
      showToast(`Không nạp được DICOM: ${err.message}`, 'error');
    }
    e.target.value = '';
  });

  document.getElementById('cbct-studio-img-inp')?.addEventListener('change', async (e) => {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;
    for (const f of files) {
      const dataUrl = await new Promise((resolve, reject) => {
        const rd = new FileReader();
        rd.onload = () => resolve(rd.result);
        rd.onerror = () => reject(new Error('Đọc file thất bại'));
        rd.readAsDataURL(f);
      });
      await saveCbctCapture({
        patientId: p?.patientId || 'VH-2025-001',
        studyId: BUILTIN_CBCT_STUDY_ID,
        studyTitle: f.name,
        planeType: 'Upload',
        toothRegion: f.name.replace(/\.[^/.]+$/, ''),
        note: 'Ảnh CBCT tải lên trực tiếp từ máy trạm',
        dataUrl,
        bookmark: null
      }, apiFetch, canMutate());
    }
    showToast(`Đã lưu ${files.length} ảnh CBCT vào thư viện.`, 'success');
    e.target.value = '';
    renderCbctStudioView();
  });

  document.getElementById('cbct-studio-compare-btn')?.addEventListener('click', openCbctCompareModal);
  document.getElementById('cbct-studio-clear-cmp')?.addEventListener('click', () => {
    cbctStudioState.compareIds = [];
    renderCbctStudioView();
  });

  document.getElementById('cbct-studio-patient-filter')?.addEventListener('change', (e) => {
    cbctStudioState.patientFilter = e.target.value;
    renderCbctStudioView();
  });
  document.getElementById('cbct-studio-search')?.addEventListener('input', (e) => {
    cbctStudioState.query = e.target.value;
    renderCbctStudioView();
    const inp = document.getElementById('cbct-studio-search');
    if (inp) {
      inp.focus();
      inp.setSelectionRange(inp.value.length, inp.value.length);
    }
  });

  el.querySelectorAll('[data-cbct-plane-filter]').forEach((b) => {
    b.addEventListener('click', () => {
      cbctStudioState.planeFilter = b.dataset.cbctPlaneFilter;
      renderCbctStudioView();
    });
  });

  el.querySelectorAll('[data-open-cbct-study]').forEach((b) => {
    b.addEventListener('click', () => {
      const sid = b.dataset.openCbctStudy;
      const st = cbctStudioState.studies.find((x) => x.studyId === sid);
      openDicomMprModal(null, { studyId: sid, studyTitle: st?.title || sid });
    });
  });

  el.querySelectorAll('[data-del-cbct-study]').forEach((b) => {
    b.addEventListener('click', async () => {
      await deleteCustomCbctStudy(b.dataset.delCbctStudy);
      showToast('Đã xóa ca phim CBCT tự nạp.', 'info');
      renderCbctStudioView();
    });
  });

  el.querySelectorAll('[data-mpr-bookmark]').forEach((b) => {
    b.addEventListener('click', () => {
      const cap = cbctStudioState.captures.find((c) => c.id === b.dataset.mprBookmark);
      if (!cap) return;
      openDicomMprModal(null, {
        studyId: cap.studyId || BUILTIN_CBCT_STUDY_ID,
        studyTitle: cap.studyTitle || cap.toothRegion,
        bookmark: cap.bookmark || null
      });
    });
  });

  el.querySelectorAll('[data-inspect-cbct-cap]').forEach((node) => {
    node.addEventListener('click', () => openCbctCaptureModal(node.dataset.inspectCbctCap));
  });

  el.querySelectorAll('[data-cmp-cbct-cap]').forEach((chk) => {
    chk.addEventListener('change', () => {
      const id = chk.dataset.cmpCbctCap;
      if (chk.checked) {
        if (!cbctStudioState.compareIds.includes(id)) {
          if (cbctStudioState.compareIds.length >= 2) cbctStudioState.compareIds.shift();
          cbctStudioState.compareIds.push(id);
        }
      } else {
        cbctStudioState.compareIds = cbctStudioState.compareIds.filter((x) => x !== id);
      }
      renderCbctStudioView();
    });
  });

  el.querySelectorAll('[data-del-cbct-cap]').forEach((b) => {
    b.addEventListener('click', async () => {
      await deleteCbctCapture(b.dataset.delCbctCap, apiFetch, canMutate());
      cbctStudioState.compareIds = cbctStudioState.compareIds.filter((x) => x !== b.dataset.delCbctCap);
      showToast('Đã xóa ảnh CBCT.', 'info');
      renderCbctStudioView();
    });
  });
}

const IMPORT_MODALITY_OPTIONS = [
  ['facial', '3D Facial Scan', '3d-facial-scan', '3d', 'extraoral', ''],
  ['ios-upper', 'IOS Upper Arch', 'ios-model', '3d', 'intraoral', 'Upper Arch'],
  ['ios-lower', 'IOS Lower Arch', 'mandibular-arch-lower', '3d', 'intraoral', 'Lower Arch'],
  ['cbct', 'CBCT Segmentation', 'cbct-3d-scan', '3d', 'radiograph', ''],
  ['exocad', 'Exocad CAD View', 'exocad-view', '3d', 'occlusal', ''],
  ['ceph', '3D Asymmetry / Ceph', 'color-heatmap', '3d', 'radiograph', ''],
  ['image-extraoral', 'Photo — Extraoral', 'facial-photo-front', 'image', 'extraoral', ''],
  ['image-intraoral', 'Photo — Intraoral', 'intraoral-frontal', 'image', 'intraoral', ''],
  ['image-occlusal', 'Photo — Occlusal', 'occlusal-view-upper-lower', 'image', 'occlusal', ''],
  ['image-radiograph', 'Radiograph OPG/Ceph', 'panoramic-opg', 'image', 'radiograph', ''],
  ['video', 'Dynamic Video', 'dynamic-occlusion-smile-arc', 'video', 'video', ''],
  ['report', 'Clinical Report PDF', 'digital-case-summary', 'report', 'document', ''],
  ['zip', 'ZIP Case Archive', 'cloud-sync-and-backup', 'zip', 'archive', '']
];

const ALLOWED_IMPORT_EXT = new Set(['stl', 'ply', 'obj', 'glb', 'gltf', 'png', 'jpg', 'jpeg', 'webp', 'mp4', 'webm', 'mov', 'pdf', 'zip']);

function autoClassifyFile(file, forcedKey = '') {
  const name = file.name || '';
  const low = name.toLowerCase();
  const ext = low.split('.').pop() || '';
  const cleanTitle = name.replace(/\.[^/.]+$/, '').replace(/[_-]+/g, ' ').trim() || name;

  let key = forcedKey;
  if (!key) {
    if (ext === 'zip') key = 'zip';
    else if (['mp4', 'webm', 'mov'].includes(ext)) key = 'video';
    else if (ext === 'pdf') key = 'report';
    else if (['stl', 'ply', 'obj', 'glb', 'gltf'].includes(ext)) {
      if (/upper|maxilla|ham_tren/.test(low)) key = 'ios-upper';
      else if (/lower|mandib|ham_duoi/.test(low)) key = 'ios-lower';
      else if (/cbct|bone|skull|seg|xuong/.test(low)) key = 'cbct';
      else if (/exo|occlu|bite|wax|crown|cad|splint/.test(low)) key = 'exocad';
      else if (/asym|heat|ceph/.test(low)) key = 'ceph';
      else if (/ios|arch|dental/.test(low)) key = 'ios-upper';
      else key = 'facial';
    } else if (/opg|panor|ceph|xray/.test(low)) key = 'image-radiograph';
    else if (/occlu|mirror/.test(low)) key = 'image-occlusal';
    else if (/intra|crossbite/.test(low)) key = 'image-intraoral';
    else key = 'image-extraoral';
  }
  return { file, ext, title: cleanTitle, modalityKey: key };
}

const IMPORT_MODALITY_FALLBACK_SLOT = {
  facial: 'facial',
  ceph: 'facial',
  'ios-upper': 'ios',
  'ios-lower': 'ios',
  cbct: 'cbct',
  exocad: 'exocad',
  'image-extraoral': 'photo-front',
  'image-intraoral': 'photo-intra-front',
  'image-occlusal': 'photo-occlusal-upper',
  'image-radiograph': 'xray-opg',
  video: 'video',
  report: 'report',
  zip: 'report'
};

function renderImportSlotBadges() {
  const counts = {};
  document.querySelectorAll('.import-slot-card[data-slot-id]').forEach((card) => {
    counts[card.dataset.slotId] = 0;
  });

  for (const item of state.importQueue) {
    const sid = item.slotId || IMPORT_MODALITY_FALLBACK_SLOT[item.modalityKey] || '';
    if (sid && Object.prototype.hasOwnProperty.call(counts, sid)) {
      counts[sid]++;
    }
  }

  document.querySelectorAll('.import-slot-card[data-slot-id]').forEach((card) => {
    const slotId = card.dataset.slotId;
    const count = counts[slotId] || 0;
    const badge = card.querySelector('[data-slot-badge]');
    card.classList.toggle('has-files', count > 0);
    if (badge) {
      badge.textContent = count > 0 ? `✓ ${count} file` : '+ Chọn / Kéo thả';
    }
  });
}

function renderImportQueue() {
  const wrap = document.getElementById('import-queue-wrap');
  const listEl = document.getElementById('import-queue-list');
  const cntEl = document.getElementById('import-queue-count');
  const submitBtn = document.getElementById('up-submit-btn');
  if (!wrap || !listEl) return;

  renderImportSlotBadges();

  if (!state.importQueue.length) {
    wrap.hidden = true;
    submitBtn.disabled = true;
    submitBtn.textContent = 'Import Selected Assets';
    return;
  }

  wrap.hidden = false;
  submitBtn.disabled = false;
  cntEl.textContent = `${state.importQueue.length} file(s) staged for smart import`;
  submitBtn.textContent = `Import All (${state.importQueue.length})`;

  listEl.innerHTML = state.importQueue.map((item, idx) => {
    const opt = IMPORT_MODALITY_OPTIONS.find((o) => o[0] === item.modalityKey) || IMPORT_MODALITY_OPTIONS[0];
    const mb = `${(item.file.size / (1024 * 1024)).toFixed(2)} MB`;
    const iconSlug = item.slotIcon || opt[2];
    return `
      <div class="import-queue-row" data-qidx="${idx}">
        <img src="${getIconPngUrl(iconSlug)}" alt="" />
        <input type="text" class="q-title-input" value="${escapeHtml(item.title)}" />
        <select class="q-mod-select">
          ${IMPORT_MODALITY_OPTIONS.map(([k, lbl]) => `<option value="${k}" ${k === item.modalityKey ? 'selected' : ''}>${escapeHtml(lbl)}</option>`).join('')}
        </select>
        <span class="import-queue-size">${mb}</span>
        <button type="button" class="import-queue-rm" title="Remove">✕</button>
      </div>
    `;
  }).join('');
}

function stageFilesForImport(fileList, forcedKey = '', allowedExts = null, slotTitle = '', slotId = '', slotIcon = '') {
  const added = [];
  const rejected = [];
  const isAngleSlot = Boolean(slotId && (slotId.startsWith('photo-') || slotId.startsWith('xray-')) && slotTitle);

  for (const f of Array.from(fileList || [])) {
    if (!f?.name || f.name.startsWith('.')) continue;
    const ext = (f.name.split('.').pop() || '').toLowerCase();
    if (!ALLOWED_IMPORT_EXT.has(ext) || (allowedExts && !allowedExts.has(ext))) {
      rejected.push(f.name);
      continue;
    }
    let resolvedKey = forcedKey;
    if (ext === 'zip') {
      resolvedKey = 'zip';
    } else if (forcedKey === 'image-auto') {
      resolvedKey = '';
    } else if (forcedKey === 'report-or-zip') {
      resolvedKey = 'report';
    }
    const item = autoClassifyFile(f, resolvedKey);
    if (slotId) item.slotId = slotId;
    if (slotIcon) item.slotIcon = slotIcon;
    if (isAngleSlot && /^(img|dsc|pxl|photo|image|screenshot|anh|pic|scan)[\s_-]*\d*$/i.test(item.title)) {
      item.title = `${slotTitle} (${item.title})`;
    }
    added.push(item);
  }

  if (rejected.length && allowedExts && slotTitle) {
    const allowedList = Array.from(allowedExts).map((e) => `.${e.toUpperCase()}`).join(', ');
    showToast(`${slotTitle} chỉ hỗ trợ: ${allowedList} (bỏ qua ${rejected.length} file không hợp lệ)`);
  } else if (!added.length) {
    showToast('No supported files (.stl/.ply/.obj/.glb/photos/videos/.pdf/.zip)');
  }

  if (!added.length) return;
  state.importQueue = [...state.importQueue, ...added];
  renderImportQueue();
}

function openUploadModal(preselectFiles = null, forcedKey = '', focusSlotId = '') {
  if (!canMutate()) {
    showToast('Viewer role is read-only');
    return;
  }
  const pSel = document.getElementById('up-patient');
  const eSel = document.getElementById('up-encounter');
  pSel.innerHTML = state.patients.map((p) =>
    `<option value="${p.patientId}" ${p.patientId === state.activePatientId ? 'selected' : ''}>${escapeHtml(p.caseBadge)} (${escapeHtml(p.patientId)})</option>`
  ).join('');

  const populateEncs = () => {
    const p = state.patients.find((x) => x.patientId === pSel.value) || getActivePatient();
    eSel.innerHTML = (p?.encounters || []).map((e) =>
      `<option value="${e.encounterId}" ${e.encounterId === state.activeEncounterId ? 'selected' : ''}>${escapeHtml(e.date)} — ${escapeHtml(e.title)}</option>`
    ).join('');
  };
  pSel.onchange = populateEncs;
  populateEncs();

  if (preselectFiles?.length) stageFilesForImport(preselectFiles, forcedKey);
  else renderImportQueue();

  document.getElementById('upload-modal').hidden = false;

  if (focusSlotId) {
    const slotCard = document.querySelector(`.import-slot-card[data-slot-id="${focusSlotId}"]`);
    if (slotCard) {
      slotCard.scrollIntoView({ behavior: 'smooth', block: 'center' });
      slotCard.classList.remove('slot-pulse');
      void slotCard.offsetWidth;
      slotCard.classList.add('slot-pulse');
      setTimeout(() => slotCard.classList.remove('slot-pulse'), 1400);
    }
  }
}

async function runBatchImport(stageDropMode = 'primary') {
  if (!state.importQueue.length) return;
  const createNew = document.getElementById('imp-create-new')?.checked;
  let targetPatientId = document.getElementById('up-patient').value || state.activePatientId;
  let targetEncounterId = document.getElementById('up-encounter').value || 'ENC-001-2';

  const progWrap = document.getElementById('import-progress-wrap');
  const progFill = document.getElementById('import-progress-fill');
  const progText = document.getElementById('import-progress-text');
  const btn = document.getElementById('up-submit-btn');
  btn.disabled = true;
  progWrap.hidden = false;

  try {
    if (createNew && !state.importQueue.every((q) => q.modalityKey === 'zip')) {
      const seq = 1 + state.patients.length;
      const npRes = await apiFetch('/api/mmcr/patients', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          patientId: `VH-2025-00${seq}`,
          caseBadge: document.getElementById('imp-new-badge').value.trim() || `Case #00${seq}`,
          diagnosis: document.getElementById('imp-new-diag').value.trim() || 'Smart Batch Imported Case',
          role: state.role
        })
      });
      if (npRes.ok) {
        const { patient } = await npRes.json();
        state.patients.push(patient);
        targetPatientId = patient.patientId;
        targetEncounterId = patient.encounters[0].encounterId;
      }
    }

    let first3d = null;
    let firstVideo = null;
    let totalImported = 0;

    for (let i = 0; i < state.importQueue.length; i++) {
      const item = state.importQueue[i];
      progFill.style.width = `${Math.round(((i + 0.3) / state.importQueue.length) * 100)}%`;
      progText.textContent = `Importing (${i + 1}/${state.importQueue.length}): ${item.file.name}`;

      if (item.modalityKey === 'zip' || item.ext === 'zip') {
        const zipMeta = {
          patientId: targetPatientId,
          encounterId: targetEncounterId,
          createNewPatient: Boolean(createNew),
          newCaseBadge: document.getElementById('imp-new-badge').value.trim() || undefined,
          newDiagnosis: document.getElementById('imp-new-diag').value.trim() || item.title,
          role: state.role
        };
        const encoded = btoa(unescape(encodeURIComponent(JSON.stringify(zipMeta))));
        const res = await apiFetch('/api/mmcr/import-zip', {
          method: 'POST',
          headers: { 'X-Import-Meta': encoded },
          body: item.file
        });
        if (!res.ok) throw new Error(`ZIP import failed (${res.status})`);
        const data = await res.json();
        if (data.patient) {
          state.patients.push(data.patient);
          targetPatientId = data.patient.patientId;
          targetEncounterId = data.patient.encounters[0]?.encounterId || targetEncounterId;
        }
        const p = state.patients.find((x) => x.patientId === targetPatientId);
        for (const a of data.assets || []) {
          p?.assets.unshift(a);
          if (a.type === '3d' && !first3d) first3d = a;
          if (a.type === 'video' && !firstVideo) firstVideo = a;
          totalImported++;
        }
      } else {
        const opt = IMPORT_MODALITY_OPTIONS.find((o) => o[0] === item.modalityKey) || IMPORT_MODALITY_OPTIONS[0];
        const apiModality = item.modalityKey.startsWith('ios-') ? 'ios' : item.modalityKey.startsWith('image-') ? 'photo' : item.modalityKey;
        const meta = {
          patientId: targetPatientId,
          encounterId: targetEncounterId,
          modality: apiModality,
          type: opt[3],
          subCategory: opt[4],
          subVariant: opt[5] || undefined,
          iconSlug: item.slotIcon || opt[2],
          title: item.title,
          ext: item.ext,
          originalFormat: item.ext.toUpperCase(),
          previewFormat: item.ext.toUpperCase(),
          role: state.role
        };
        const encoded = btoa(unescape(encodeURIComponent(JSON.stringify(meta))));
        const res = await apiFetch('/api/mmcr/assets', {
          method: 'POST',
          headers: { 'X-Asset-Meta': encoded },
          body: item.file
        });
        if (!res.ok) throw new Error(`Failed uploading ${item.file.name}`);
        const { asset } = await res.json();
        const p = state.patients.find((x) => x.patientId === asset.patientId);
        p?.assets.unshift(asset);
        if (asset.type === '3d' && !first3d) first3d = asset;
        if (asset.type === 'video' && !firstVideo) firstVideo = asset;
        totalImported++;
      }
    }

    progFill.style.width = '100%';
    state.activePatientId = targetPatientId;
    state.importQueue = [];
    document.getElementById('upload-modal').hidden = true;
    progWrap.hidden = true;
    renderAll();
    if (first3d) {
      if (stageDropMode === 'overlay') {
        state.overlayAssetId = first3d.id;
        state.activeToolDrawer = 'superimpose';
        viewer.loadOverlayAsset(first3d);
        renderToolDrawer();
      } else {
        loadAssetOnStage(first3d);
      }
    }
    if (firstVideo) renderVideoCard();
    showToast(`Successfully imported ${totalImported} asset(s) into ${targetPatientId}`);
  } catch (err) {
    showToast(`Import error: ${err.message}`);
  } finally {
    btn.disabled = false;
    renderImportQueue();
  }
}

/* ==================== DOWNLOAD QR PNG ==================== */
function downloadQrCardPng() {
  const url = getShareUrl();
  const svgStr = renderQRToSVG(url, { quiet: 3, fg: '#091124', bg: '#ffffff' });
  const svgBlob = new Blob([svgStr], { type: 'image/svg+xml;charset=utf-8' });
  const blobUrl = URL.createObjectURL(svgBlob);
  const img = new Image();
  img.onload = () => {
    const c = document.createElement('canvas');
    c.width = 560;
    c.height = 680;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#0b1326';
    ctx.fillRect(0, 0, 560, 680);
    ctx.fillStyle = '#ffffff';
    ctx.beginPath(); ctx.roundRect(70, 56, 420, 420, 20); ctx.fill();
    ctx.drawImage(img, 90, 76, 380, 380);
    ctx.fillStyle = '#f8fafc';
    ctx.textAlign = 'center';
    ctx.font = '700 22px Inter, sans-serif';
    const p = getActivePatient();
    ctx.fillText(`MMCR • ${p?.caseBadge || ''} (${p?.patientId || ''})`, 280, 526);
    ctx.fillStyle = '#38bdf8';
    ctx.font = '500 14px Inter, sans-serif';
    ctx.fillText('SYNTHETIC / DE-IDENTIFIED DEMO • SCAN TO VIEW IN BROWSER', 280, 560);
    ctx.fillStyle = '#94a3b8';
    ctx.font = '400 12px monospace';
    ctx.fillText(url.slice(0, 58), 280, 594);

    const a = document.createElement('a');
    a.href = c.toDataURL('image/png');
    a.download = `MMCR_QR_${p?.patientId || 'case'}.png`;
    a.click();
    URL.revokeObjectURL(blobUrl);
    showToast('Downloaded QR Case Card PNG');
  };
  img.src = blobUrl;
}

/* ==================== EVENT WIRING ==================== */
function bindUIEvents() {
  // Sidebar nav
  document.getElementById('sidebar-nav')?.addEventListener('click', (e) => {
    const btn = e.target.closest('.nav-item[data-view]');
    if (btn) switchRoute(btn.dataset.view);
  });

  document.getElementById('btn-open-sidebar')?.addEventListener('click', () => setMobileSidebarOpen(true));
  document.getElementById('btn-close-sidebar')?.addEventListener('click', () => setMobileSidebarOpen(false));
  document.getElementById('sidebar-backdrop')?.addEventListener('click', () => setMobileSidebarOpen(false));
  document.getElementById('btn-collapse-sidebar')?.addEventListener('click', () => applySidebarCollapsed(!state.sidebarCollapsed));

  // iPad / Tablet bottom quick-nav dock
  document.getElementById('tablet-bottom-dock')?.addEventListener('click', (e) => {
    if (e.target.closest('#btn-dock-menu')) {
      setMobileSidebarOpen(true);
      return;
    }
    const btn = e.target.closest('.dock-btn[data-view]');
    if (btn) switchRoute(btn.dataset.view);
  });

  // Dark / Light Theme toggle
  const toggleThemeHandler = () => applyTheme(state.theme === 'light' ? 'dark' : 'light');
  document.getElementById('btn-theme-toggle')?.addEventListener('click', toggleThemeHandler);
  document.getElementById('btn-auth-theme-toggle')?.addEventListener('click', toggleThemeHandler);
  document.querySelectorAll('[data-set-theme]').forEach((b) => {
    b.addEventListener('click', () => applyTheme(b.dataset.setTheme));
  });

  // Desktop -> iPad / Mobile Artistic Medical QR Art Launcher
  let ipadNetInfo = null;
  let ipadQrMode = 'lan';
  let qrArtThemeId = 'opg-xray';
  let qrArtCustomImageUrl = '';
  const getCurrentQrModalUrl = () => {
    const p = getActivePatient();
    const base = ipadQrMode === 'pub' && ipadNetInfo?.ipadPublicUrl
      ? ipadNetInfo.ipadPublicUrl
      : (ipadNetInfo?.ipadLanUrl || `${window.location.origin}/ipad`);
    return `${base}?patient=${encodeURIComponent(p?.patientId || 'VH-2025-001')}`;
  };
  const renderIpadQrModalContent = async () => {
    const p = getActivePatient();
    const url = getCurrentQrModalUrl();
    document.getElementById('btn-ipad-mode-lan')?.classList.toggle('active', ipadQrMode === 'lan');
    document.getElementById('btn-ipad-mode-pub')?.classList.toggle('active', ipadQrMode === 'pub');
    document.querySelectorAll('#qr-art-theme-bar [data-qr-theme]').forEach((b) => {
      b.classList.toggle('active', !qrArtCustomImageUrl && b.dataset.qrTheme === qrArtThemeId);
    });
    const urlEl = document.getElementById('ipad-qr-url');
    if (urlEl) urlEl.textContent = url;
    const prevLink = document.getElementById('btn-preview-ipad');
    if (prevLink) prevLink.href = `./ipad?patient=${encodeURIComponent(p?.patientId || 'VH-2025-001')}`;
    const frame = document.getElementById('ipad-qr-frame');
    if (frame) {
      try {
        const dataUrl = await renderArtisticQRToDataURL(url, {
          themeId: qrArtThemeId,
          customImageUrl: qrArtCustomImageUrl,
          sizePx: 520,
          withCardFrame: false
        });
        frame.innerHTML = `<img src="${dataUrl}" alt="Artistic Medical QR Code" style="width:236px;height:236px;border-radius:12px;display:block;margin:0 auto;box-shadow:0 8px 24px rgba(0,0,0,0.45);" />`;
      } catch {
        frame.innerHTML = renderQRToSVG(url, { fg: '#0f172a', bg: '#ffffff' });
      }
    }
  };

  document.getElementById('qr-art-theme-bar')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-qr-theme]');
    if (!btn) return;
    qrArtThemeId = btn.dataset.qrTheme;
    qrArtCustomImageUrl = '';
    renderIpadQrModalContent();
  });
  document.getElementById('btn-qr-custom-img')?.addEventListener('click', () => {
    document.getElementById('inp-qr-custom-img')?.click();
  });
  document.getElementById('inp-qr-custom-img')?.addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const rd = new FileReader();
    rd.onload = () => {
      qrArtCustomImageUrl = String(rd.result || '');
      renderIpadQrModalContent();
    };
    rd.readAsDataURL(file);
    e.target.value = '';
  });
  document.getElementById('btn-download-qr-art')?.addEventListener('click', async () => {
    const p = getActivePatient();
    const url = getCurrentQrModalUrl();
    const posterUrl = await renderArtisticQRToDataURL(url, {
      themeId: qrArtThemeId,
      customImageUrl: qrArtCustomImageUrl,
      sizePx: 620,
      withCardFrame: true,
      caseBadge: p?.caseBadge || 'Case #001',
      patientId: p?.patientId || 'VH-2025-001',
      diagnosis: p?.diagnosis || ''
    });
    const a = document.createElement('a');
    a.href = posterUrl;
    a.download = `MMCR_QR_Art_${p?.patientId || 'Case'}_${qrArtThemeId}.png`;
    a.click();
    showToast('Đã tải thẻ Artistic Medical QR Art (.PNG)!', 'success');
  });

  document.getElementById('btn-switch-to-ipad')?.addEventListener('click', () => {
    try { sessionStorage.removeItem('mmcr_prefer_desktop'); } catch { /* ignore */ }
    const p = getActivePatient();
    const qs = new URLSearchParams();
    if (p?.patientId) qs.set('patient', p.patientId);
    if (state.activeEncounterId) qs.set('encounter', state.activeEncounterId);
    window.location.href = `./ipad?${qs.toString()}`;
  });

  document.getElementById('btn-open-ipad-qr')?.addEventListener('click', async () => {
    try {
      const r = await apiFetch('/api/network', { skipAuthLock: true });
      if (r.ok) ipadNetInfo = await r.json();
    } catch { /* ignore */ }
    renderIpadQrModalContent();
    document.getElementById('ipad-qr-modal').hidden = false;
  });
  document.getElementById('btn-ipad-mode-lan')?.addEventListener('click', () => { ipadQrMode = 'lan'; renderIpadQrModalContent(); });
  document.getElementById('btn-ipad-mode-pub')?.addEventListener('click', () => { ipadQrMode = 'pub'; renderIpadQrModalContent(); });
  document.getElementById('btn-copy-ipad-url')?.addEventListener('click', async () => {
    const url = document.getElementById('ipad-qr-url')?.textContent || '';
    try { await navigator.clipboard.writeText(url); } catch { /* ignore */ }
    showToast(`Đã sao chép link iPad: ${url}`);
  });

  // Authentication Portal & Account Modal
  const submitLoginWithCreds = async (username, password, remember = true) => {
    const errBox = document.getElementById('login-error');
    const subBtn = document.getElementById('btn-login-submit');
    if (errBox) errBox.hidden = true;
    if (subBtn) subBtn.disabled = true;
    try {
      const r = await apiFetch('/api/auth/login', {
        skipAuthLock: true,
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password, remember })
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok || !data.ok) {
        if (errBox) {
          errBox.textContent = data.error || 'Đăng nhập thất bại.';
          errBox.hidden = false;
        }
        return false;
      }
      state.user = data.user;
      state.role = data.user.role;
      state.authToken = data.token || '';
      triLoadedPatientId = '';
      triLoadedAssetIds.facial = '';
      triLoadedAssetIds.ios = '';
      triLoadedAssetIds.cbct = '';
      try {
        if (remember && data.token) localStorage.setItem('mmcr_auth_token', data.token);
        else localStorage.removeItem('mmcr_auth_token');
      } catch { /* ignore */ }
      syncViewersAuthToken();
      renderProfileChip();
      setAuthLocked(false);
      await hydrateState();
      syncViewerPauseWithRoute();
      setTimeout(() => syncViewerPauseWithRoute(), 100);
      showToast(`Xin chào ${data.user.name} (${data.user.role})`);
      return true;
    } catch (err) {
      if (errBox) {
        errBox.textContent = err.message || 'Lỗi kết nối máy chủ.';
        errBox.hidden = false;
      }
      return false;
    } finally {
      if (subBtn) subBtn.disabled = false;
    }
  };

  document.getElementById('login-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const u = document.getElementById('login-username').value.trim();
    const p = document.getElementById('login-password').value;
    const rem = document.getElementById('login-remember')?.checked !== false;
    await submitLoginWithCreds(u, p, rem);
  });

  document.getElementById('btn-toggle-pw')?.addEventListener('click', () => {
    const inp = document.getElementById('login-password');
    if (inp) inp.type = inp.type === 'password' ? 'text' : 'password';
  });

  const DEMO_ACCOUNTS = {
    admin: 'Mmcr@2026',
    doctor: 'Clinic@2026',
    viewer: 'Viewer@2026'
  };
  document.getElementById('login-demo-pills')?.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-demo-user]');
    if (!btn) return;
    const u = btn.dataset.demoUser;
    const pw = DEMO_ACCOUNTS[u];
    if (!pw) return;
    document.getElementById('login-username').value = u;
    document.getElementById('login-password').value = pw;
    await submitLoginWithCreds(u, pw, true);
  });

  const refreshAdminUsersList = async () => {
    const panel = document.getElementById('admin-users-panel');
    const listEl = document.getElementById('admin-users-list');
    if (!panel || !listEl) return;
    if (state.user?.role !== 'Admin') {
      panel.hidden = true;
      return;
    }
    panel.hidden = false;
    const r = await apiFetch('/api/auth/users', { skipAuthLock: true });
    if (!r.ok) return;
    const { users = [] } = await r.json();
    listEl.innerHTML = users.map((u) => `
      <div class="admin-user-row">
        <div><strong>${escapeHtml(u.name)}</strong> <span class="mono" style="color:var(--text-muted);">@${escapeHtml(u.username)}</span></div>
        <span class="hud-badge">${escapeHtml(u.role)}</span>
      </div>
    `).join('');
  };

  document.getElementById('btn-account-menu')?.addEventListener('click', async () => {
    const u = state.user;
    if (!u) { setAuthLocked(true); return; }
    document.getElementById('acc-avatar').textContent = u.initials || 'MM';
    document.getElementById('acc-name').textContent = u.name || 'User';
    document.getElementById('acc-username').textContent = `@${u.username || 'guest'}`;
    document.getElementById('acc-role-badge').textContent = u.role || 'Viewer';
    document.getElementById('change-pw-form').hidden = Boolean(u.isGuest);
    await refreshAdminUsersList();
    document.getElementById('account-modal').hidden = false;
  });

  document.getElementById('change-pw-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const cur = document.getElementById('cp-current').value;
    const nxt = document.getElementById('cp-new').value;
    const r = await apiFetch('/api/auth/change-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ currentPassword: cur, newPassword: nxt })
    });
    const data = await r.json().catch(() => ({}));
    if (r.ok && data.ok) {
      e.target.reset();
      showToast('Đã cập nhật mật khẩu thành công');
    } else {
      showToast(data.error || 'Không thể đổi mật khẩu');
    }
  });

  document.getElementById('admin-create-user-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const payload = {
      username: document.getElementById('nu-username').value.trim(),
      name: document.getElementById('nu-name').value.trim(),
      role: document.getElementById('nu-role').value,
      password: document.getElementById('nu-password').value
    };
    const r = await apiFetch('/api/auth/users', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const data = await r.json().catch(() => ({}));
    if (r.ok && data.ok) {
      e.target.reset();
      await refreshAdminUsersList();
      showToast(`Đã lưu tài khoản @${data.user.username} (${data.user.role})`);
    } else {
      showToast(data.error || 'Không thể tạo tài khoản');
    }
  });

  document.getElementById('btn-logout')?.addEventListener('click', async () => {
    await apiFetch('/api/auth/logout', { method: 'POST', skipAuthLock: true }).catch(() => {});
    state.user = null;
    state.authToken = '';
    triLoadedPatientId = '';
    triLoadedAssetIds.facial = '';
    triLoadedAssetIds.ios = '';
    triLoadedAssetIds.cbct = '';
    try { localStorage.removeItem('mmcr_auth_token'); } catch { /* ignore */ }
    syncViewersAuthToken();
    document.getElementById('account-modal').hidden = true;
    renderProfileChip();
    setAuthLocked(true);
    showToast('Đã đăng xuất an toàn');
  });

  // Global search
  const searchInput = document.getElementById('global-search-input');
  const searchPop = document.getElementById('search-results-popover');
  searchInput?.addEventListener('input', () => {
    const q = searchInput.value.trim().toLowerCase();
    if (!q) { searchPop.hidden = true; return; }
    const hits = [];
    for (const p of state.patients) {
      if (`${p.patientId} ${p.caseBadge} ${p.diagnosis}`.toLowerCase().includes(q)) {
        hits.push({ label: `${p.caseBadge} (${p.patientId}) — ${p.diagnosis}`, patientId: p.patientId });
      }
      for (const a of p.assets) {
        if (`${a.title} ${a.modality} ${a.anatomicalRegion || ''}`.toLowerCase().includes(q)) {
          hits.push({ label: `${p.caseBadge} • ${a.title}`, patientId: p.patientId, assetId: a.id });
        }
      }
    }
    if (!hits.length) {
      searchPop.innerHTML = `<div class="search-hit" style="color:var(--text-muted)">No matching patient case or asset</div>`;
    } else {
      searchPop.innerHTML = hits.slice(0, 7).map((h) => `
        <div class="search-hit" data-search-patient="${h.patientId}" data-search-asset="${h.assetId || ''}">
          <span>${escapeHtml(h.label)}</span><span style="color:var(--cyan)">Open →</span>
        </div>
      `).join('');
    }
    searchPop.hidden = false;
  });

  searchPop?.addEventListener('click', (e) => {
    const hit = e.target.closest('.search-hit[data-search-patient]');
    if (!hit) return;
    state.activePatientId = hit.dataset.searchPatient;
    state.activeEncounterId = null;
    searchPop.hidden = true;
    searchInput.value = '';
    switchRoute('dashboard');
    renderAll();
    const aid = hit.dataset.searchAsset;
    const p = getActivePatient();
    const asset = aid ? p.assets.find((a) => a.id === aid) : null;
    if (asset?.type === '3d') loadAssetOnStage(asset);
    else loadModalityOnStage('facial');
  });

  document.getElementById('btn-cf-refresh')?.addEventListener('click', async () => {
    const res = await apiFetch('/api/tunnel/start', { method: 'POST' });
    if (res.ok) {
      state.tunnel = await res.json();
      renderTopbarTunnel();
      showToast('Refreshing Cloudflare Quick Tunnel URL...');
    } else {
      showToast('Tunnel restart allowed from host PC only');
    }
  });

  // Patient subtabs
  document.getElementById('patient-subtabs')?.addEventListener('click', (e) => {
    const btn = e.target.closest('.subtab-btn[data-subtab]');
    if (!btn) return;
    state.activeSubtab = btn.dataset.subtab;
    renderPatientSummaryCard();
  });

  // Modality tabs + IOS arch switcher
  document.getElementById('modality-tabs')?.addEventListener('click', (e) => {
    const btn = e.target.closest('.mod-tab[data-modality]');
    if (btn) loadModalityOnStage(btn.dataset.modality);
  });
  document.getElementById('ios-subbar')?.addEventListener('click', (e) => {
    const btn = e.target.closest('.ios-sub-btn[data-arch]');
    if (!btn) return;
    state.iosArch = btn.dataset.arch;
    loadModalityOnStage('ios');
  });

  // Right vertical control rail
  document.getElementById('tool-rotate')?.addEventListener('click', (e) => {
    const on = viewer.toggleAutoRotate();
    e.currentTarget.classList.toggle('active', on);
  });
  document.getElementById('tool-zoom')?.addEventListener('click', () => viewer.zoomStep(0.84));
  document.getElementById('tool-pan')?.addEventListener('click', (e) => {
    const next = viewer.interactionMode === 'pan' ? 'orbit' : 'pan';
    viewer.setInteractionMode(next);
    e.currentTarget.classList.toggle('active', next === 'pan');
    document.getElementById('tool-measure')?.classList.remove('active');
  });
  document.getElementById('tool-reset')?.addEventListener('click', () => {
    viewer.setInteractionMode('orbit');
    document.getElementById('tool-pan')?.classList.remove('active');
    document.getElementById('tool-measure')?.classList.remove('active');
    viewer.resetView();
  });
  document.getElementById('tool-measure')?.addEventListener('click', (e) => {
    const next = viewer.interactionMode === 'measure' ? 'orbit' : 'measure';
    viewer.setInteractionMode(next);
    e.currentTarget.classList.toggle('active', next === 'measure');
    document.getElementById('tool-pan')?.classList.remove('active');
    state.activeToolDrawer = next === 'measure' ? 'measure' : null;
    renderToolDrawer();
  });
  // Cloudflare pill copy
  document.getElementById('cf-pill-btn')?.addEventListener('click', async () => {
    const url = getShareUrl();
    try {
      await navigator.clipboard.writeText(url);
      showToast(`Copied Share URL: ${url}`);
    } catch {
      showToast(url);
    }
  });

  document.getElementById('tool-fullscreen')?.addEventListener('click', () => {
    const card = document.getElementById('viewer-stage-card');
    const fsElem = document.fullscreenElement || document.webkitFullscreenElement;
    const reqFs = card?.requestFullscreen || card?.webkitRequestFullscreen;
    const exitFs = document.exitFullscreen || document.webkitExitFullscreen;
    if (!fsElem && reqFs) reqFs.call(card);
    else if (fsElem && exitFs) exitFs.call(document);
  });

  // Dashboard direct Observation Bar (Camera presets + Surface Shading)
  document.querySelector('.stage-obs-bar')?.addEventListener('click', (e) => {
    const presetBtn = e.target.closest('[data-stage-preset]');
    if (presetBtn && viewer) {
      viewer.setAutoRotate(false);
      viewer.setViewPreset(presetBtn.dataset.stagePreset);
      document.getElementById('tool-rotate')?.classList.remove('active');
      document.querySelectorAll('.stage-obs-bar [data-stage-preset]').forEach((b) => {
        b.classList.toggle('active', b === presetBtn);
      });
      return;
    }
    const shadeBtn = e.target.closest('[data-stage-shade]');
    if (shadeBtn && viewer) {
      state.shadingMode = shadeBtn.dataset.stageShade;
      viewer.setShadingMode(state.shadingMode);
      document.querySelectorAll('.stage-obs-bar [data-stage-shade]').forEach((b) => {
        b.classList.toggle('active', b.dataset.stageShade === state.shadingMode);
      });
      if (state.activeToolDrawer === 'segmentation') renderToolDrawer();
    }
  });

  // 3D Tools buttons
  document.querySelector('.tools-3d-row')?.addEventListener('click', (e) => {
    const btn = e.target.closest('.tool-tile-btn[data-tool]');
    if (!btn) return;
    const t = btn.dataset.tool;
    if (t === 'compare') {
      switchRoute('data');
      return;
    }
    state.activeToolDrawer = state.activeToolDrawer === t ? null : t;
    renderToolDrawer();
  });

  // Tool drawer interactions (delegated)
  document.getElementById('stage-tool-drawer')?.addEventListener('click', (e) => {
    if (e.target.id === 'drawer-close-btn') {
      state.activeToolDrawer = null;
      renderToolDrawer();
    } else if (e.target.dataset.clipAxis) {
      state.clipAxis = e.target.dataset.clipAxis;
      viewer.setClipping(state.clipEnabled, state.clipAxis, state.clipOffset);
      renderToolDrawer();
    } else if (e.target.dataset.shade) {
      state.shadingMode = e.target.dataset.shade;
      viewer.setShadingMode(state.shadingMode);
      document.querySelectorAll('.stage-obs-bar [data-stage-shade]').forEach((b) => {
        b.classList.toggle('active', b.dataset.stageShade === state.shadingMode);
      });
      renderToolDrawer();
    } else if (e.target.id === 'btn-clear-measure') {
      viewer.clearMeasure();
    } else if (e.target.id === 'btn-clear-overlay') {
      state.overlayAssetId = '';
      viewer.clearOverlay();
      renderToolDrawer();
      showToast('Cleared Superimpose overlay');
    } else if (e.target.id === 'btn-swap-overlay') {
      const prevPrimary = state.activeAssetId;
      const prevOverlay = state.overlayAssetId;
      const p = getActivePatient();
      const nextPrimaryAsset = p?.assets.find((a) => a.id === prevOverlay);
      const nextOverlayAsset = p?.assets.find((a) => a.id === prevPrimary);
      if (nextPrimaryAsset) {
        loadAssetOnStage(nextPrimaryAsset);
        if (nextOverlayAsset) {
          state.overlayAssetId = nextOverlayAsset.id;
          viewer.loadOverlayAsset(nextOverlayAsset);
        }
        renderToolDrawer();
      }
    }
  });
  document.getElementById('stage-tool-drawer')?.addEventListener('input', (e) => {
    if (e.target.id === 'chk-clip-enable') {
      state.clipEnabled = e.target.checked;
      viewer.setClipping(state.clipEnabled, state.clipAxis, state.clipOffset);
    } else if (e.target.id === 'rng-clip-offset') {
      state.clipOffset = Number(e.target.value);
      state.clipEnabled = true;
      viewer.setClipping(true, state.clipAxis, state.clipOffset);
    } else if (e.target.id === 'rng-primary-op' || e.target.id === 'rng-overlay-op') {
      if (e.target.id === 'rng-primary-op') state.primaryOpacity = Number(e.target.value);
      if (e.target.id === 'rng-overlay-op') state.overlayOpacity = Number(e.target.value);
      viewer.setOpacities(state.primaryOpacity, state.overlayOpacity);
    } else if (e.target.id === 'sel-overlay-asset') {
      state.overlayAssetId = e.target.value;
      const asset = getActivePatient()?.assets.find((a) => a.id === state.overlayAssetId);
      viewer.loadOverlayAsset(asset || null);
    }
  });

  // Linked 3D Models click + View All
  document.getElementById('linked-models-grid')?.addEventListener('click', (e) => {
    const dicomBtn = e.target.closest('[data-open-dicom]');
    if (dicomBtn) {
      e.stopPropagation();
      openDicomMprModal(dicomBtn.dataset.openDicom);
      return;
    }
    const tile = e.target.closest('.linked-model-tile[data-asset-id]');
    if (!tile) return;
    const asset = getActivePatient()?.assets.find((a) => a.id === tile.dataset.assetId);
    if (asset) loadAssetOnStage(asset);
  });

  document.getElementById('btn-view-all-models')?.addEventListener('click', () => switchRoute('models'));
  document.getElementById('btn-view-all-media')?.addEventListener('click', () => {
    state.dataSubMode = 'gallery';
    switchRoute('data');
  });

  // Case Files tabs & Lightbox / 3D quick tiles
  document.getElementById('files-filter-tabs')?.addEventListener('click', (e) => {
    const btn = e.target.closest('.ftab[data-fcat]');
    if (!btn) return;
    state.activeFileCategory = btn.dataset.fcat;
    renderCaseFilesCard();
  });
  document.getElementById('case-files-strip')?.addEventListener('click', (e) => {
    const dicomBtn = e.target.closest('[data-open-dicom]');
    if (dicomBtn) {
      e.stopPropagation();
      openDicomMprModal(dicomBtn.dataset.openDicom);
      return;
    }
    if (e.target.closest('#tile-more-files')) {
      state.dataSubMode = 'gallery';
      switchRoute('data');
      return;
    }
    const sel3d = e.target.closest('[data-select-3d-asset]');
    if (sel3d) {
      const asset = getActivePatient()?.assets.find((a) => a.id === sel3d.dataset.select3dAsset);
      if (asset) loadAssetOnStage(asset);
      return;
    }
    const card = e.target.closest('[data-open-file]');
    if (card) openFileLightbox(card.dataset.openFile);
  });

  // Studio HTML5 Video player controls (Manual play only — NEVER autoplays)
  const vidEl = document.getElementById('studio-video-el');
  const scrubEl = document.getElementById('video-scrub');
  const timeEl = document.getElementById('video-time-label');
  const playBtn = document.getElementById('btn-video-play');
  const centerPlay = document.getElementById('btn-video-center-play');
  const speedBtn = document.getElementById('btn-video-speed');

  const fmtTime = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
  const toggleVid = () => {
    if (!vidEl) return;
    if (vidEl.paused) vidEl.play().catch(() => {});
    else vidEl.pause();
  };

  if (vidEl) {
    vidEl.addEventListener('loadedmetadata', () => {
      const dur = Number.isFinite(vidEl.duration) && vidEl.duration > 0 ? vidEl.duration : 15;
      scrubEl.max = String(dur);
      timeEl.textContent = `${fmtTime(vidEl.currentTime)} / ${fmtTime(dur)}`;
    });
    vidEl.addEventListener('timeupdate', () => {
      const dur = Number.isFinite(vidEl.duration) && vidEl.duration > 0 ? vidEl.duration : 15;
      scrubEl.value = String(vidEl.currentTime);
      timeEl.textContent = `${fmtTime(vidEl.currentTime)} / ${fmtTime(dur)}`;
      syncVideoPhasePills(vidEl.currentTime);
    });
    vidEl.addEventListener('play', () => {
      if (playBtn) playBtn.textContent = '❚❚';
      centerPlay?.classList.add('hidden');
    });
    vidEl.addEventListener('pause', () => {
      if (playBtn) playBtn.textContent = '▶';
      centerPlay?.classList.remove('hidden');
    });
    vidEl.addEventListener('ended', () => {
      if (playBtn) playBtn.textContent = '▶';
      centerPlay?.classList.remove('hidden');
    });
  }

  centerPlay?.addEventListener('click', toggleVid);
  playBtn?.addEventListener('click', toggleVid);
  scrubEl?.addEventListener('input', (e) => {
    if (!vidEl) return;
    vidEl.currentTime = Number(e.target.value);
    syncVideoPhasePills(vidEl.currentTime);
  });
  document.getElementById('video-phase-pills')?.addEventListener('click', (e) => {
    const pill = e.target.closest('.vp-pill[data-seek]');
    if (!pill || !vidEl) return;
    vidEl.currentTime = Number(pill.dataset.seek);
    syncVideoPhasePills(vidEl.currentTime);
  });
  speedBtn?.addEventListener('click', () => {
    if (!vidEl) return;
    vidEl.playbackRate = vidEl.playbackRate === 1 ? 0.5 : 1;
    speedBtn.textContent = `${vidEl.playbackRate}x`;
  });
  document.getElementById('btn-video-fs')?.addEventListener('click', () => {
    const box = document.getElementById('video-player-box');
    if (!document.fullscreenElement) box.requestFullscreen?.();
    else document.exitFullscreen?.();
  });

  // Case Timeline encounter switching (inline inside left Patient Summary card)
  document.getElementById('patient-subtab-body')?.addEventListener('click', (e) => {
    if (e.target.id === 'btn-reset-encounter-inline') {
      state.activeEncounterId = null;
      renderAll();
      return;
    }
    const item = e.target.closest('.timeline-item[data-encounter-id]');
    if (!item) return;
    const encId = item.dataset.encounterId;
    state.activeEncounterId = state.activeEncounterId === encId ? null : encId;
    renderAll();
    const enc3d = getActivePatient()?.assets.find((a) => a.type === '3d' && a.encounterId === state.activeEncounterId);
    if (enc3d) loadAssetOnStage(enc3d);
  });
  document.getElementById('btn-reset-encounter')?.addEventListener('click', () => {
    state.activeEncounterId = null;
    renderAll();
  });

  // QR actions
  document.getElementById('btn-download-qr')?.addEventListener('click', downloadQrCardPng);
  document.getElementById('dashboard-qr-frame')?.addEventListener('click', async () => {
    const url = getShareUrl();
    try { await navigator.clipboard.writeText(url); } catch { /* ignore */ }
    showToast(`QR Share Link copied: ${url}`);
  });

  // Smart Batch / Folder / ZIP Import triggers & Global Drag-and-Drop
  document.getElementById('btn-open-upload')?.addEventListener('click', () => openUploadModal());
  document.getElementById('btn-stage-add')?.addEventListener('click', () => openUploadModal());
  document.getElementById('btn-files-quick-import')?.addEventListener('click', () => openUploadModal());
  document.getElementById('btn-video-quick-import')?.addEventListener('click', () => openUploadModal(null, '', 'video'));

  const fileInput = document.getElementById('up-file-input');
  const folderInput = document.getElementById('up-folder-input');
  const zipInput = document.getElementById('up-zip-input');
  const slotFileInput = document.getElementById('up-slot-file-input');

  document.getElementById('btn-pick-files')?.addEventListener('click', () => fileInput?.click());
  document.getElementById('btn-pick-folder')?.addEventListener('click', () => folderInput?.click());
  document.getElementById('btn-pick-zip')?.addEventListener('click', () => zipInput?.click());

  fileInput?.addEventListener('change', () => {
    stageFilesForImport(fileInput.files);
    fileInput.value = '';
  });
  folderInput?.addEventListener('change', () => {
    stageFilesForImport(folderInput.files);
    folderInput.value = '';
  });
  zipInput?.addEventListener('change', () => {
    stageFilesForImport(zipInput.files, 'zip');
    zipInput.value = '';
  });
  slotFileInput?.addEventListener('change', () => {
    const slotKey = slotFileInput.dataset.slotKey || '';
    const slotTitle = slotFileInput.dataset.slotTitle || '';
    const slotId = slotFileInput.dataset.slotId || '';
    const slotIcon = slotFileInput.dataset.slotIcon || '';
    const extsStr = slotFileInput.dataset.slotExts || '';
    const extSet = extsStr ? new Set(extsStr.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)) : null;
    stageFilesForImport(slotFileInput.files, slotKey, extSet, slotTitle, slotId, slotIcon);
    slotFileInput.value = '';
  });

  // Modality-Slot Import Cards: click, inline Upper/Lower IOS toggle, keyboard Enter/Space, and per-slot Drag-and-Drop
  const slotsSection = document.getElementById('import-slots-section');
  slotsSection?.addEventListener('click', (e) => {
    const archBtn = e.target.closest('.slot-arch-btn[data-ios-arch]');
    if (archBtn) {
      e.stopPropagation();
      const card = archBtn.closest('.import-slot-card');
      if (card) {
        card.querySelectorAll('.slot-arch-btn').forEach((b) => b.classList.toggle('active', b === archBtn));
        card.dataset.slotKey = archBtn.dataset.iosArch;
        showToast(`IOS slot → ${archBtn.dataset.iosArch === 'ios-lower' ? 'Hàm dưới (Lower Arch)' : 'Hàm trên (Upper Arch)'}`);
      }
      return;
    }

    const card = e.target.closest('.import-slot-card');
    if (!card || !slotFileInput) return;
    slotFileInput.accept = card.dataset.accept || '';
    slotFileInput.dataset.slotKey = card.dataset.slotKey || '';
    slotFileInput.dataset.slotExts = card.dataset.slotExts || '';
    slotFileInput.dataset.slotTitle = card.dataset.slotTitle || '';
    slotFileInput.dataset.slotId = card.dataset.slotId || '';
    slotFileInput.dataset.slotIcon = card.dataset.slotIcon || '';
    slotFileInput.click();
  });

  slotsSection?.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    if (e.target.closest('.slot-arch-btn')) return;
    const card = e.target.closest('.import-slot-card');
    if (!card) return;
    e.preventDefault();
    card.click();
  });

  document.querySelectorAll('.import-slot-card').forEach((card) => {
    card.addEventListener('dragover', (e) => {
      e.preventDefault();
      e.stopPropagation();
      card.classList.add('drop-hover');
    });
    card.addEventListener('dragleave', (e) => {
      if (!card.contains(e.relatedTarget)) {
        card.classList.remove('drop-hover');
      }
    });
    card.addEventListener('drop', (e) => {
      e.preventDefault();
      e.stopPropagation();
      card.classList.remove('drop-hover');
      const extsStr = card.dataset.slotExts || '';
      const extSet = extsStr ? new Set(extsStr.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)) : null;
      stageFilesForImport(
        e.dataTransfer?.files,
        card.dataset.slotKey || '',
        extSet,
        card.dataset.slotTitle || '',
        card.dataset.slotId || '',
        card.dataset.slotIcon || ''
      );
    });
  });

  document.getElementById('imp-create-new')?.addEventListener('change', (e) => {
    const isNew = e.target.checked;
    document.getElementById('imp-existing-row').hidden = isNew;
    document.getElementById('imp-new-row').hidden = !isNew;
  });

  document.getElementById('btn-clear-queue')?.addEventListener('click', () => {
    state.importQueue = [];
    renderImportQueue();
  });

  document.getElementById('import-queue-list')?.addEventListener('input', (e) => {
    const row = e.target.closest('.import-queue-row[data-qidx]');
    if (!row) return;
    const item = state.importQueue[Number(row.dataset.qidx)];
    if (!item) return;
    if (e.target.classList.contains('q-title-input')) item.title = e.target.value;
    if (e.target.classList.contains('q-mod-select')) {
      item.modalityKey = e.target.value;
      renderImportQueue();
    }
  });
  document.getElementById('import-queue-list')?.addEventListener('click', (e) => {
    if (!e.target.classList.contains('import-queue-rm')) return;
    const row = e.target.closest('.import-queue-row[data-qidx]');
    if (!row) return;
    state.importQueue.splice(Number(row.dataset.qidx), 1);
    renderImportQueue();
  });

  document.getElementById('up-submit-btn')?.addEventListener('click', runBatchImport);

  const modalDrop = document.getElementById('up-dropzone');
  modalDrop?.addEventListener('dragover', (e) => { e.preventDefault(); modalDrop.classList.add('drop-zone-active'); });
  modalDrop?.addEventListener('dragleave', () => modalDrop.classList.remove('drop-zone-active'));
  modalDrop?.addEventListener('drop', (e) => {
    e.preventDefault();
    modalDrop.classList.remove('drop-zone-active');
    stageFilesForImport(e.dataTransfer?.files);
  });

  // Global & Zone-Direct Drag-and-Drop
  const globalOverlay = document.getElementById('global-drop-overlay');
  let dragDepth = 0;
  window.addEventListener('dragenter', (e) => {
    if (!e.dataTransfer?.types?.includes('Files')) return;
    dragDepth++;
    if (document.getElementById('upload-modal')?.hidden) {
      globalOverlay.hidden = false;
    }
  });
  window.addEventListener('dragleave', () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) globalOverlay.hidden = true;
  });
  window.addEventListener('dragover', (e) => {
    if (e.dataTransfer?.types?.includes('Files')) e.preventDefault();
  });
  // In-app Drag & Drop for 3D Model Cards, Modality Tabs & Case Files + External File Drops
  const stageDndOverlay = document.getElementById('stage-dnd-overlay');
  const dropPrimary = document.getElementById('drop-target-primary');
  const dropOverlay = document.getElementById('drop-target-overlay');

  const apply3dDropAction = (asset, targetMode) => {
    if (!asset) return;
    if (targetMode === 'overlay') {
      state.overlayAssetId = asset.id;
      state.activeToolDrawer = 'superimpose';
      viewer.loadOverlayAsset(asset);
      renderToolDrawer();
      showToast(`Superimposed: ${asset.shortLabel || asset.title}`);
    } else {
      loadAssetOnStage(asset);
      if (state.activeToolDrawer === 'superimpose') renderToolDrawer();
      showToast(`Loaded 3D Primary: ${asset.shortLabel || asset.title}`);
    }
  };

  document.addEventListener('dragstart', (e) => {
    const modBtn = e.target.closest('.mod-tab[data-modality]');
    const assetEl = e.target.closest('[data-drag-asset-id]');
    let draggedId = assetEl?.dataset.dragAssetId || null;

    if (!draggedId && modBtn) {
      draggedId = findAssetForModality(modBtn.dataset.modality)?.id || null;
    }
    if (!draggedId) return;

    state.draggingAssetId = draggedId;
    e.dataTransfer?.setData('text/mmcr-asset', draggedId);
    if (e.dataTransfer) e.dataTransfer.effectAllowed = 'copyMove';
    assetEl?.classList.add('dragging');

    const asset = getActivePatient()?.assets.find((a) => a.id === draggedId);
    if (asset?.type === '3d' && stageDndOverlay) {
      stageDndOverlay.hidden = false;
    }
  });

  document.addEventListener('dragend', () => {
    state.draggingAssetId = null;
    document.querySelectorAll('.dragging').forEach((el) => el.classList.remove('dragging'));
    document.querySelectorAll('.active-drop,.drop-hover').forEach((el) => el.classList.remove('active-drop', 'drop-hover'));
    if (stageDndOverlay) stageDndOverlay.hidden = true;
  });

  // Wire Dual Stage Drop Targets (Primary vs Superimpose Overlay) for both In-app & External Files
  const wireStageHalfDrop = (zoneEl, targetMode) => {
    if (!zoneEl) return;
    zoneEl.addEventListener('dragover', (e) => {
      e.preventDefault();
      e.stopPropagation();
      zoneEl.classList.add('active-drop');
    });
    zoneEl.addEventListener('dragleave', () => zoneEl.classList.remove('active-drop'));
    zoneEl.addEventListener('drop', async (e) => {
      e.preventDefault();
      e.stopPropagation();
      dragDepth = 0;
      globalOverlay.hidden = true;
      zoneEl.classList.remove('active-drop');
      if (stageDndOverlay) stageDndOverlay.hidden = true;

      const draggedId = e.dataTransfer?.getData('text/mmcr-asset') || state.draggingAssetId;
      const asset = draggedId ? getActivePatient()?.assets.find((a) => a.id === draggedId) : null;
      if (asset?.type === '3d') {
        apply3dDropAction(asset, targetMode);
        return;
      }

      const files = e.dataTransfer?.files;
      if (files?.length) {
        openUploadModal(files);
        if (files.length === 1 && /\.(stl|ply|obj|glb|gltf|zip)$/i.test(files[0].name)) {
          await runBatchImport(targetMode);
        }
      }
    });
  };
  wireStageHalfDrop(dropPrimary, 'primary');
  wireStageHalfDrop(dropOverlay, 'overlay');

  // Show dual-stage overlay when dragging external OS files over 3D Stage
  const stageWrap = document.getElementById('viewer-canvas-wrap');
  stageWrap?.addEventListener('dragover', (e) => {
    if (!e.dataTransfer?.types?.includes('Files')) return;
    e.preventDefault();
    if (stageDndOverlay) stageDndOverlay.hidden = false;
  });
  stageWrap?.addEventListener('dragleave', (e) => {
    if (!stageWrap.contains(e.relatedTarget) && stageDndOverlay && !state.draggingAssetId) {
      stageDndOverlay.hidden = true;
    }
  });

  // Wire Superimpose Drawer Slot A & Slot B drop targets (delegated on #stage-tool-drawer)
  const drawerEl = document.getElementById('stage-tool-drawer');
  drawerEl?.addEventListener('dragover', (e) => {
    const slot = e.target.closest('#sup-slot-a, #sup-slot-b');
    if (!slot) return;
    e.preventDefault();
    slot.classList.add('drop-hover');
  });
  drawerEl?.addEventListener('dragleave', (e) => {
    e.target.closest('#sup-slot-a, #sup-slot-b')?.classList.remove('drop-hover');
  });
  drawerEl?.addEventListener('drop', (e) => {
    const slot = e.target.closest('#sup-slot-a, #sup-slot-b');
    if (!slot) return;
    e.preventDefault();
    slot.classList.remove('drop-hover');
    const draggedId = e.dataTransfer?.getData('text/mmcr-asset') || state.draggingAssetId;
    const asset = getActivePatient()?.assets.find((a) => a.id === draggedId);
    if (asset?.type === '3d') {
      apply3dDropAction(asset, slot.id === 'sup-slot-a' ? 'primary' : 'overlay');
    }
  });

  // Wire Case Timeline Encounters as drop targets to re-link assets to visits
  const tlList = document.getElementById('dashboard-timeline-list');
  tlList?.addEventListener('dragover', (e) => {
    const row = e.target.closest('.timeline-item[data-encounter-id]');
    if (!row || !state.draggingAssetId) return;
    e.preventDefault();
    row.classList.add('drop-hover');
  });
  tlList?.addEventListener('dragleave', (e) => {
    e.target.closest('.timeline-item[data-encounter-id]')?.classList.remove('drop-hover');
  });
  tlList?.addEventListener('drop', async (e) => {
    const row = e.target.closest('.timeline-item[data-encounter-id]');
    if (!row) return;
    e.preventDefault();
    row.classList.remove('drop-hover');
    const draggedId = e.dataTransfer?.getData('text/mmcr-asset') || state.draggingAssetId;
    const p = getActivePatient();
    const asset = p?.assets.find((a) => a.id === draggedId);
    const enc = p?.encounters.find((x) => x.encounterId === row.dataset.encounterId);
    if (!asset || !enc) return;

    asset.encounterId = enc.encounterId;
    asset.phase = enc.phase;
    try {
      await apiFetch(`/api/mmcr/assets/${encodeURIComponent(asset.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ encounterId: enc.encounterId, phase: enc.phase, role: state.role })
      });
    } catch { /* ignore */ }
    renderAll();
    showToast(`Linked "${asset.shortLabel || asset.title}" → ${enc.date} ${enc.title}`);
  });

  // Zone-Direct File Drops (Video Box, Case Files)
  const wireZoneDrop = (elId, handler) => {
    const el = document.getElementById(elId);
    if (!el) return;
    el.addEventListener('dragover', (e) => {
      if (!e.dataTransfer?.types?.includes('Files')) return;
      e.preventDefault();
      el.classList.add('drop-zone-active');
    });
    el.addEventListener('dragleave', () => el.classList.remove('drop-zone-active'));
    el.addEventListener('drop', (e) => {
      if (!e.dataTransfer?.files?.length) return;
      e.preventDefault();
      e.stopPropagation();
      dragDepth = 0;
      globalOverlay.hidden = true;
      if (stageDndOverlay) stageDndOverlay.hidden = true;
      el.classList.remove('drop-zone-active');
      handler(e.dataTransfer.files);
    });
  };

  wireZoneDrop('video-player-box', async (files) => {
    openUploadModal(files, 'video');
    if (files.length === 1 && /\.(mp4|webm|mov)$/i.test(files[0].name)) {
      await runBatchImport();
    }
  });
  wireZoneDrop('case-files-card', (files) => {
    openUploadModal(files);
  });

  window.addEventListener('drop', (e) => {
    if (!e.dataTransfer?.files?.length) return;
    e.preventDefault();
    dragDepth = 0;
    globalOverlay.hidden = true;
    if (stageDndOverlay) stageDndOverlay.hidden = true;
    const uploadModal = document.getElementById('upload-modal');
    if (uploadModal && !uploadModal.hidden) return;
    openUploadModal(e.dataTransfer.files);
  });

  document.getElementById('new-patient-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const payload = {
      patientId: document.getElementById('np-id').value.trim(),
      caseBadge: document.getElementById('np-badge').value.trim(),
      age: Number(document.getElementById('np-age').value),
      gender: document.getElementById('np-gender').value,
      diagnosis: document.getElementById('np-diagnosis').value.trim(),
      keyFindings: document.getElementById('np-findings').value.split(',').map((s) => s.trim()).filter(Boolean),
      role: state.role
    };
    const res = await apiFetch('/api/mmcr/patients', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    if (res.ok) {
      const { patient } = await res.json();
      state.patients.push({ ...patient, isSeed: false });
      state.activePatientId = patient.patientId;
      state.caseStudioSelectedId = patient.patientId;
      state.activeEncounterId = null;
      document.getElementById('new-patient-modal').hidden = true;
      renderAll();
      showToast(`Created patient case ${patient.caseBadge}`);
    }
  });

  // Patient Studio & Data Studio Modal Submits
  document.getElementById('edit-patient-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const pid = document.getElementById('ep-id').value.trim();
    const payload = {
      caseBadge: document.getElementById('ep-badge').value.trim(),
      status: document.getElementById('ep-status').value,
      age: Number(document.getElementById('ep-age').value),
      gender: document.getElementById('ep-gender').value,
      diagnosis: document.getElementById('ep-diagnosis').value.trim(),
      keyFindings: document.getElementById('ep-findings').value.split(',').map((s) => s.trim()).filter(Boolean),
      clinicalInfo: { chiefComplaint: document.getElementById('ep-complaint').value.trim() },
      role: state.role
    };
    const res = await apiFetch(`/api/mmcr/patients/${encodeURIComponent(pid)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    if (res.ok) {
      const p = state.patients.find((x) => x.patientId === pid);
      if (p) {
        Object.assign(p, {
          caseBadge: payload.caseBadge,
          status: payload.status,
          age: payload.age,
          gender: payload.gender,
          diagnosis: payload.diagnosis,
          keyFindings: payload.keyFindings.length ? payload.keyFindings : p.keyFindings,
          clinicalInfo: { ...(p.clinicalInfo || {}), ...payload.clinicalInfo }
        });
      }
      document.getElementById('edit-patient-modal').hidden = true;
      renderAll();
      showToast(`Đã cập nhật hồ sơ ${payload.caseBadge}`);
    }
  });

  document.getElementById('new-encounter-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const pid = document.getElementById('ne-patient-id').value.trim();
    const rawDate = document.getElementById('ne-date').value;
    const fmtDate = rawDate
      ? `${rawDate.slice(5, 7)}/${rawDate.slice(8, 10)}/${rawDate.slice(0, 4)}`
      : new Date().toLocaleDateString('en-US', { month: '2-digit', day: '2-digit', year: 'numeric' });
    const payload = {
      patientId: pid,
      date: fmtDate,
      phase: document.getElementById('ne-phase').value,
      title: document.getElementById('ne-title').value.trim(),
      summary: document.getElementById('ne-summary').value.trim() || 'Added in Patient Studio',
      role: state.role
    };
    const res = await apiFetch('/api/mmcr/encounters', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    if (res.ok) {
      const { encounter } = await res.json();
      const p = state.patients.find((x) => x.patientId === pid);
      p?.encounters.push({ ...encounter, isCustomEncounter: true });
      document.getElementById('new-encounter-modal').hidden = true;
      renderAll();
      showToast(`Đã thêm mốc khám: ${encounter.title}`);
    }
  });

  document.getElementById('edit-asset-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const aid = document.getElementById('ea-id').value.trim();
    const pid = document.getElementById('ea-patient-id').value.trim();
    const payload = {
      title: document.getElementById('ea-title').value.trim(),
      shortLabel: document.getElementById('ea-title').value.trim().slice(0, 32),
      viewTag: document.getElementById('ea-viewtag').value.trim(),
      encounterId: document.getElementById('ea-encounter').value,
      phase: document.getElementById('ea-phase').value,
      deviceVendor: document.getElementById('ea-vendor').value.trim(),
      role: state.role
    };
    const res = await apiFetch(`/api/mmcr/assets/${encodeURIComponent(aid)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    if (res.ok) {
      const p = state.patients.find((x) => x.patientId === pid) || getActivePatient();
      const asset = p?.assets.find((a) => a.id === aid);
      if (asset) Object.assign(asset, payload);
      document.getElementById('edit-asset-modal').hidden = true;
      renderAll();
      showToast(`Đã lưu thông tin "${payload.title}"`);
    }
  });

  const openEditPatientModal = (pid) => {
    const p = state.patients.find((x) => x.patientId === pid);
    if (!p) return;
    document.getElementById('ep-id').value = p.patientId;
    document.getElementById('ep-badge').value = p.caseBadge || '';
    document.getElementById('ep-status').value = ['Complete', 'In Progress', 'Follow-up'].includes(p.status) ? p.status : 'Complete';
    document.getElementById('ep-age').value = p.age || 22;
    document.getElementById('ep-gender').value = p.gender === 'Male' ? 'Male' : 'Female';
    document.getElementById('ep-diagnosis').value = p.diagnosis || '';
    document.getElementById('ep-findings').value = (p.keyFindings || []).join(', ');
    document.getElementById('ep-complaint').value = p.clinicalInfo?.chiefComplaint || '';
    document.getElementById('edit-patient-modal').hidden = false;
  };

  const openNewEncounterModal = (pid) => {
    document.getElementById('ne-patient-id').value = pid;
    document.getElementById('ne-date').value = new Date().toISOString().slice(0, 10);
    document.getElementById('ne-title').value = '';
    document.getElementById('ne-summary').value = '';
    document.getElementById('new-encounter-modal').hidden = false;
  };

  const openEditAssetModal = (aid, pid) => {
    const p = state.patients.find((x) => x.patientId === pid) || getActivePatient();
    const asset = p?.assets.find((a) => a.id === aid);
    if (!p || !asset) return;
    document.getElementById('ea-id').value = asset.id;
    document.getElementById('ea-patient-id').value = p.patientId;
    document.getElementById('ea-title').value = asset.title || '';
    document.getElementById('ea-viewtag').value = asset.viewTag || '';
    document.getElementById('ea-vendor').value = asset.deviceVendor || '';
    const encSel = document.getElementById('ea-encounter');
    encSel.innerHTML = (p.encounters || []).map((enc) =>
      `<option value="${escapeHtml(enc.encounterId)}" ${enc.encounterId === asset.encounterId ? 'selected' : ''}>${escapeHtml(enc.date)} — ${escapeHtml(enc.title)}</option>`
    ).join('');
    document.getElementById('ea-phase').value = ['baseline', 'scan', 'planning', 'follow_up'].includes(asset.phase) ? asset.phase : 'scan';
    document.getElementById('edit-asset-modal').hidden = false;
  };

  const exportPatientManifestJson = (pid) => {
    const p = state.patients.find((x) => x.patientId === pid);
    if (!p) return;
    const manifest = {
      schema: 'mmcr-manifest-v1',
      patient: {
        createNewPatient: true,
        patientId: p.patientId,
        caseBadge: p.caseBadge,
        age: p.age,
        gender: p.gender,
        diagnosis: p.diagnosis,
        keyFindings: p.keyFindings,
        clinicalInfo: p.clinicalInfo
      },
      encounters: (p.encounters || []).map((e) => ({
        key: e.phase || e.encounterId,
        date: e.date,
        title: e.title,
        phase: e.phase,
        summary: e.summary
      })),
      assets: (p.assets || []).map((a) => ({
        path: a.fileName || a.id,
        slot: a.modality === 'ios' ? (a.subVariant === 'Lower Arch' ? 'ios-lower' : 'ios-upper') : (a.modality || a.subCategory || a.type),
        encounterKey: a.phase || a.encounterId,
        title: a.title
      }))
    };
    const blob = new Blob([JSON.stringify(manifest, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${p.patientId}_mmcr_manifest.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    showToast(`Đã xuất ${p.patientId}_mmcr_manifest.json`);
  };

  // Topbar Quick Patient Switcher
  document.getElementById('topbar-patient-select')?.addEventListener('change', (e) => {
    const pid = e.target.value;
    if (!pid) return;
    state.activePatientId = pid;
    state.caseStudioSelectedId = pid;
    state.activeEncounterId = null;
    state.dataStudioEncounter = 'all';
    const nextP = getActivePatient();
    if (inlineCbctWorkstation && nextP) {
      inlineCbctWorkstation.setCaseLabel(`${nextP.caseBadge || ''} • ${nextP.patientId || ''}`);
    }
    renderAll();
    loadModalityOnStage('facial');
  });

  // Patient Studio + Consolidated Cohort Overview interactions
  const viewCases = document.getElementById('view-cases');
  viewCases?.addEventListener('change', (e) => {
    if (e.target.id === 'ps-sort') {
      state.caseStudioSort = e.target.value;
      state.caseStudioPage = 1;
      renderCaseLibraryView();
    } else if (e.target.id === 'ov-status-filter') {
      state.overviewStatus = e.target.value;
      state.overviewPage = 1;
      renderCaseLibraryView();
    } else if (e.target.id === 'ov-missing-filter') {
      state.overviewMissingKey = e.target.value;
      state.overviewPage = 1;
      renderCaseLibraryView();
    } else if (e.target.id === 'ov-sort') {
      state.overviewSort = e.target.value;
      state.overviewPage = 1;
      renderCaseLibraryView();
    } else if (e.target.id === 'ov-pagesize') {
      state.overviewPageSize = Number(e.target.value) || 10;
      state.overviewPage = 1;
      renderCaseLibraryView();
    }
  });
  viewCases?.addEventListener('input', (e) => {
    if (e.target.id === 'ps-search') {
      const pos = e.target.selectionStart || e.target.value.length;
      state.caseStudioSearch = e.target.value;
      state.caseStudioPage = 1;
      renderCaseLibraryView();
      const inp = document.getElementById('ps-search');
      if (inp) {
        inp.focus();
        inp.setSelectionRange(pos, pos);
      }
    } else if (e.target.id === 'ov-search') {
      const pos = e.target.selectionStart || e.target.value.length;
      state.overviewSearch = e.target.value;
      state.overviewPage = 1;
      renderCaseLibraryView();
      const inp = document.getElementById('ov-search');
      if (inp) {
        inp.focus();
        inp.setSelectionRange(pos, pos);
      }
    }
  });
  viewCases?.addEventListener('click', async (e) => {
    const cSub = e.target.closest('[data-cases-submode]')?.dataset.casesSubmode;
    if (cSub) {
      state.casesSubMode = cSub;
      renderCaseLibraryView();
      return;
    }
    if (e.target.id === 'btn-ov-import') { openUploadModal(); return; }
    if (e.target.id === 'btn-export-cohort-csv') { exportCohortCsv(); return; }
    if (e.target.id === 'btn-ov-clear-missing') {
      state.overviewMissingKey = 'all';
      state.overviewPage = 1;
      renderCaseLibraryView();
      return;
    }
    if (e.target.closest('[data-ov-filter-incomplete]')) {
      state.overviewMissingKey = state.overviewMissingKey === 'incomplete' ? 'all' : 'incomplete';
      state.overviewPage = 1;
      renderCaseLibraryView();
      return;
    }
    const covKey = e.target.closest('[data-ov-cov-key]')?.dataset.ovCovKey;
    if (covKey) {
      state.overviewMissingKey = state.overviewMissingKey === covKey ? 'all' : covKey;
      state.overviewPage = 1;
      renderCaseLibraryView();
      return;
    }
    const quickUp = e.target.closest('[data-ov-quick-upload]');
    if (quickUp) {
      if (quickUp.dataset.patientId) state.activePatientId = quickUp.dataset.patientId;
      openUploadModal(null, '', quickUp.dataset.ovQuickUpload);
      return;
    }
    const managePid = e.target.closest('[data-ov-manage]')?.dataset.ovManage;
    if (managePid) {
      state.activePatientId = managePid;
      state.caseStudioSelectedId = managePid;
      state.casesSubMode = 'detail';
      renderAll();
      return;
    }
    const filesPid = e.target.closest('[data-ov-files]')?.dataset.ovFiles;
    if (filesPid) {
      state.activePatientId = filesPid;
      state.dataStudioScope = 'active';
      state.dataStudioEncounter = 'all';
      state.dataSubMode = 'table';
      switchRoute('data');
      renderAll();
      return;
    }
    const ovPageBtn = e.target.closest('[data-ov-page]');
    if (ovPageBtn) {
      state.overviewPage = Math.max(1, Number(ovPageBtn.dataset.ovPage) || 1);
      renderCaseLibraryView();
      return;
    }
    if (e.target.id === 'btn-studio-open-import') { openUploadModal(null, 'zip'); return; }
    const psPageBtn = e.target.closest('[data-ps-page]');
    if (psPageBtn) {
      state.caseStudioPage = Math.max(1, Number(psPageBtn.dataset.psPage) || 1);
      renderCaseLibraryView();
      return;
    }
    const psStatus = e.target.closest('[data-ps-status]')?.dataset.psStatus;
    if (psStatus) {
      state.caseStudioStatus = psStatus;
      state.caseStudioPage = 1;
      renderCaseLibraryView();
      return;
    }
    if (e.target.closest('[data-select-patient]')) return; // let body handler open dashboard
    const psSel = e.target.closest('[data-ps-select]')?.dataset.psSelect;
    if (psSel) {
      state.caseStudioSelectedId = psSel;
      renderCaseLibraryView();
      return;
    }
    const editPid = e.target.closest('[data-edit-patient]')?.dataset.editPatient;
    if (editPid) { openEditPatientModal(editPid); return; }
    const addEncPid = e.target.closest('[data-add-encounter]')?.dataset.addEncounter;
    if (addEncPid) { openNewEncounterModal(addEncPid); return; }
    const impPid = e.target.closest('[data-import-for-patient]')?.dataset.importForPatient;
    if (impPid) {
      state.activePatientId = impPid;
      openUploadModal();
      return;
    }
    const slotBtn = e.target.closest('[data-ps-slot-upload]');
    if (slotBtn) {
      if (slotBtn.dataset.patientId) state.activePatientId = slotBtn.dataset.patientId;
      openUploadModal(null, '', slotBtn.dataset.psSlotUpload);
      return;
    }
    const expPid = e.target.closest('[data-export-manifest]')?.dataset.exportManifest;
    if (expPid) { exportPatientManifestJson(expPid); return; }
    const openDataPat = e.target.closest('[data-open-data-patient]')?.dataset.openDataPatient;
    if (openDataPat) {
      state.activePatientId = openDataPat;
      state.dataStudioScope = 'active';
      state.dataStudioEncounter = 'all';
      switchRoute('data');
      renderAll();
      return;
    }
    const openDataEnc = e.target.closest('[data-open-data-enc]');
    if (openDataEnc) {
      if (openDataEnc.dataset.patientId) state.activePatientId = openDataEnc.dataset.patientId;
      state.dataStudioScope = 'active';
      state.dataStudioEncounter = openDataEnc.dataset.openDataEnc;
      switchRoute('data');
      renderAll();
      return;
    }
    const delPat = e.target.closest('[data-delete-patient]')?.dataset.deletePatient;
    if (delPat) {
      const r = await apiFetch(`/api/mmcr/patients/${encodeURIComponent(delPat)}`, { method: 'DELETE' });
      if (r.ok) {
        state.patients = state.patients.filter((p) => p.patientId !== delPat);
        if (state.activePatientId === delPat) state.activePatientId = state.patients[0]?.patientId || '';
        state.caseStudioSelectedId = state.activePatientId;
        renderAll();
        showToast(`Đã xóa ca bệnh ${delPat}`);
      } else {
        showToast('Không thể xóa ca mẫu tham chiếu mặc định');
      }
      return;
    }
    const delEnc = e.target.closest('[data-delete-encounter]')?.dataset.deleteEncounter;
    if (delEnc) {
      const r = await apiFetch(`/api/mmcr/encounters/${encodeURIComponent(delEnc)}`, { method: 'DELETE' });
      if (r.ok) {
        for (const p of state.patients) {
          p.encounters = (p.encounters || []).filter((x) => x.encounterId !== delEnc);
        }
        renderAll();
        showToast('Đã xóa mốc khám');
      }
    }
  });

  // Data Studio interactions (search, filters, inline encounter relink, bulk operations)
  const viewData = document.getElementById('view-data');
  viewData?.addEventListener('input', (e) => {
    if (e.target.id === 'ds-search') {
      const pos = e.target.selectionStart || e.target.value.length;
      state.dataStudioSearch = e.target.value;
      state.dataStudioPage = 1;
      renderDataStudioView();
      const inp = document.getElementById('ds-search');
      if (inp) {
        inp.focus();
        inp.setSelectionRange(pos, pos);
      }
    }
  });
  viewData?.addEventListener('change', async (e) => {
    if (e.target.id === 'ds-patient-filter') {
      state.dataStudioPatientFilter = e.target.value;
      state.dataStudioPage = 1;
      renderDataStudioView();
      return;
    }
    if (e.target.id === 'ds-pagesize') {
      state.dataStudioPageSize = Number(e.target.value) || 20;
      state.dataStudioPage = 1;
      renderDataStudioView();
      return;
    }
    if (e.target.id === 'ds-enc-filter') {
      state.dataStudioEncounter = e.target.value;
      state.dataStudioPage = 1;
      renderDataStudioView();
      return;
    }
    if (e.target.id === 'ds-check-all') {
      const checked = e.target.checked;
      viewData.querySelectorAll('[data-ds-check]').forEach((cb) => {
        if (checked) state.dataStudioSelectedIds.add(cb.dataset.dsCheck);
        else state.dataStudioSelectedIds.delete(cb.dataset.dsCheck);
      });
      renderDataStudioView();
      return;
    }
    const checkId = e.target.dataset?.dsCheck;
    if (checkId) {
      if (e.target.checked) state.dataStudioSelectedIds.add(checkId);
      else state.dataStudioSelectedIds.delete(checkId);
      renderDataStudioView();
      return;
    }
    const inlineAid = e.target.dataset?.dsInlineEnc;
    if (inlineAid) {
      const pid = e.target.dataset.patientId;
      const newEncId = e.target.value;
      const p = state.patients.find((x) => x.patientId === pid);
      const asset = p?.assets.find((a) => a.id === inlineAid);
      const enc = p?.encounters.find((x) => x.encounterId === newEncId);
      if (!asset || !enc) return;
      asset.encounterId = enc.encounterId;
      asset.phase = enc.phase;
      await apiFetch(`/api/mmcr/assets/${encodeURIComponent(inlineAid)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ encounterId: enc.encounterId, phase: enc.phase, role: state.role })
      }).catch(() => {});
      renderAll();
      showToast(`Đã chuyển "${asset.shortLabel || asset.title}" → ${enc.date}`);
    }
  });
  viewData?.addEventListener('click', async (e) => {
    const dSub = e.target.closest('[data-data-submode]')?.dataset.dataSubmode;
    if (dSub) {
      state.dataSubMode = dSub;
      renderDataStudioView();
      return;
    }
    const gCat = e.target.closest('[data-data-gcat]')?.dataset.dataGcat;
    if (gCat) {
      state.dataGalleryCat = gCat;
      renderDataStudioView();
      return;
    }
    if (e.target.id === 'btn-ds-import') { openUploadModal(); return; }
    const dsPageBtn = e.target.closest('[data-ds-page]');
    if (dsPageBtn) {
      state.dataStudioPage = Math.max(1, Number(dsPageBtn.dataset.dsPage) || 1);
      renderDataStudioView();
      return;
    }
    const scope = e.target.closest('[data-ds-scope]')?.dataset.dsScope;
    if (scope) {
      state.dataStudioScope = scope;
      state.dataStudioPatientFilter = 'all';
      state.dataStudioEncounter = 'all';
      state.dataStudioPage = 1;
      renderDataStudioView();
      return;
    }
    const dtype = e.target.closest('[data-ds-type]')?.dataset.dsType;
    if (dtype) {
      state.dataStudioType = dtype;
      state.dataStudioPage = 1;
      renderDataStudioView();
      return;
    }
    const editBtn = e.target.closest('[data-edit-asset]');
    if (editBtn) {
      openEditAssetModal(editBtn.dataset.editAsset, editBtn.dataset.patientId);
      return;
    }
    if (e.target.id === 'btn-ds-bulk-clear') {
      state.dataStudioSelectedIds.clear();
      renderDataStudioView();
      return;
    }
    if (e.target.id === 'btn-ds-bulk-relink') {
      const targetEncId = document.getElementById('ds-bulk-enc')?.value;
      if (!targetEncId) return;
      const ids = Array.from(state.dataStudioSelectedIds);
      for (const p of state.patients) {
        const enc = p.encounters.find((x) => x.encounterId === targetEncId);
        if (!enc) continue;
        for (const a of p.assets) {
          if (ids.includes(a.id)) {
            a.encounterId = enc.encounterId;
            a.phase = enc.phase;
            await apiFetch(`/api/mmcr/assets/${encodeURIComponent(a.id)}`, {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ encounterId: enc.encounterId, phase: enc.phase, role: state.role })
            }).catch(() => {});
          }
        }
      }
      state.dataStudioSelectedIds.clear();
      renderAll();
      showToast(`Đã chuyển ${ids.length} tài nguyên sang mốc khám mới`);
      return;
    }
    if (e.target.id === 'btn-ds-bulk-delete') {
      const ids = Array.from(state.dataStudioSelectedIds);
      let deleted = 0;
      for (const p of state.patients) {
        for (const a of [...p.assets]) {
          if (ids.includes(a.id) && a.isCustomUpload) {
            const r = await apiFetch(`/api/mmcr/assets/${encodeURIComponent(a.id)}`, { method: 'DELETE' });
            if (r.ok) {
              p.assets = p.assets.filter((x) => x.id !== a.id);
              deleted++;
            }
          }
        }
      }
      state.dataStudioSelectedIds.clear();
      renderAll();
      showToast(deleted ? `Đã xóa ${deleted} tệp đã tải lên` : 'Chỉ xóa được các tệp do người dùng tải lên');
    }
  });

  // Secondary view delegated actions + Modal close buttons
  document.body.addEventListener('click', async (e) => {
    const closeId = e.target.closest('[data-close-modal]')?.dataset.closeModal;
    if (closeId) {
      closeModalById(closeId);
      return;
    }
    if (e.target.id === 'btn-dicom-ws-fs') {
      const panel = document.getElementById('dicom-modal-panel');
      if (panel) {
        if (document.fullscreenElement === panel) {
          document.exitFullscreen?.().catch(() => {});
        } else {
          panel.requestFullscreen?.().catch(() => {});
        }
        setTimeout(() => activeCbctWorkstation?.scheduleRender(), 80);
      }
      return;
    }
    const guideUploadSlot = e.target.closest('[data-guide-upload-slot]')?.dataset.guideUploadSlot;
    if (guideUploadSlot) {
      document.getElementById('media-modal').hidden = true;
      openUploadModal(null, '', guideUploadSlot);
      return;
    }
    if (e.target.id === 'btn-back-dashboard') switchRoute('dashboard');
    if (e.target.id === 'btn-new-patient-cta') document.getElementById('new-patient-modal').hidden = false;
    if (e.target.id === 'btn-models-upload') openUploadModal();
    if (e.target.id === 'btn-launch-dicom-mpr' || e.target.id === 'btn-launch-dicom-mpr-card') {
      const cbct = getActivePatient()?.assets.find((a) => a.modality === 'cbct');
      openDicomMprModal(cbct?.id || '');
    }
    if (e.target.id === 'btn-cycle-avatar') {
      const order = ['portrait', 'hologram', 'bone'];
      state.avatarMode = order[(order.indexOf(state.avatarMode) + 1) % order.length];
      renderPatientSummaryCard();
      showToast(`Avatar Mode: ${state.avatarMode}`);
    }
    const icatBtn = e.target.closest('[data-icat]');
    if (icatBtn) {
      state.iconFilterCategory = icatBtn.dataset.icat;
      renderAboutView();
    }
    const aboutSub = e.target.closest('[data-about-submode]')?.dataset.aboutSubmode;
    if (aboutSub) {
      state.aboutSubMode = aboutSub;
      renderAboutView();
    }
    if (e.target.id === 'btn-compare-encounters') {
      state.dataSubMode = 'gallery';
      switchRoute('data');
    }
    const launchTool = e.target.closest('[data-launch-tool]')?.dataset.launchTool;
    if (launchTool) {
      switchRoute('dashboard');
      state.activeToolDrawer = launchTool;
      renderToolDrawer();
    }
    const selPat = e.target.closest('[data-select-patient]')?.dataset.selectPatient;
    if (selPat) {
      state.activePatientId = selPat;
      state.activeEncounterId = null;
      switchRoute('dashboard');
      renderAll();
      loadModalityOnStage('facial');
    }
    const load3dBtn = e.target.closest('[data-load-3d]');
    if (load3dBtn) {
      const pid = load3dBtn.dataset.patientId;
      if (pid && pid !== state.activePatientId) state.activePatientId = pid;
      const asset = getActivePatient()?.assets.find((a) => a.id === load3dBtn.dataset.load3d);
      switchRoute('dashboard');
      renderAll();
      if (asset) loadAssetOnStage(asset);
    }
    const dicomId = e.target.closest('[data-open-dicom]')?.dataset.openDicom;
    if (dicomId && state.activeRoute !== 'dashboard') {
      openDicomMprModal(dicomId);
    }
    const openFileBtn = e.target.closest('[data-open-file]');
    if (openFileBtn && state.activeRoute !== 'dashboard') {
      const pid = openFileBtn.dataset.patientId;
      if (pid && pid !== state.activePatientId) state.activePatientId = pid;
      openFileLightbox(openFileBtn.dataset.openFile);
    }
    const delBtn = e.target.closest('[data-delete-asset]');
    if (delBtn) {
      const delId = delBtn.dataset.deleteAsset;
      const r = await apiFetch(`/api/mmcr/assets/${encodeURIComponent(delId)}`, { method: 'DELETE' });
      if (r.ok) {
        const pid = delBtn.dataset.patientId;
        const p = (pid ? state.patients.find((x) => x.patientId === pid) : null) || getActivePatient();
        if (p) p.assets = p.assets.filter((a) => a.id !== delId);
        renderAll();
        showToast('Asset deleted');
      }
    }
  });

  document.getElementById('view-about')?.addEventListener('input', (e) => {
    if (e.target.id === 'icon-pack-search') {
      state.iconSearchQuery = e.target.value;
      renderAboutView();
      setTimeout(() => {
        const inp = document.getElementById('icon-pack-search');
        if (inp) {
          inp.focus();
          inp.setSelectionRange(inp.value.length, inp.value.length);
        }
      }, 20);
    }
  });

  document.getElementById('btn-notifications')?.addEventListener('click', () => switchRoute('about'));

  // Launch Fullscreen Tri-Viewport 3D Studio from Dashboard stage
  document.getElementById('btn-launch-mpr-quick')?.addEventListener('click', () => {
    const cbct = getActivePatient()?.assets.find((a) => a.modality === 'cbct');
    openDicomMprModal(cbct?.id || '');
  });
  document.getElementById('btn-launch-tri-studio')?.addEventListener('click', () => {
    state.triStudioFullscreen = true;
    switchRoute('models');
    setTriStudioFullscreen(true, true);
  });

  // Sync Browser Native Fullscreen state with Tri-Studio UI (standard + Safari webkit)
  const handleFullscreenChange = () => {
    const shell = document.getElementById('tri-studio-shell');
    const fsElem = document.fullscreenElement || document.webkitFullscreenElement;
    if (fsElem && shell && fsElem === shell) {
      triNativeFsActive = true;
      state.triStudioFullscreen = true;
      syncTriStudioControlsDOM();
      setTimeout(resizeTriViewers, 60);
    } else if (!fsElem && triNativeFsActive) {
      triNativeFsActive = false;
      setTriStudioFullscreen(false, false);
    }
  };
  document.addEventListener('fullscreenchange', handleFullscreenChange);
  document.addEventListener('webkitfullscreenchange', handleFullscreenChange);

  // Escape & Workstation Keyboard Shortcuts
  document.addEventListener('keydown', (e) => {
    const tag = e.target?.tagName;
    const isTyping = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';

    const dicomModal = document.getElementById('dicom-modal');
    const modalWsActive = Boolean(dicomModal && !dicomModal.hidden && activeCbctWorkstation);
    const inlineWsActive = Boolean(state.activeRoute === 'cbct' && cbctStudioState.subMode === 'workstation' && inlineCbctWorkstation);
    const cbctWs = modalWsActive ? activeCbctWorkstation : (inlineWsActive ? inlineCbctWorkstation : null);

    if (e.key === 'Escape') {
      const cmpM = document.getElementById('cbct-compare-modal');
      const capM = document.getElementById('cbct-cap-modal');
      if (cmpM && !cmpM.hidden) { closeModalById('cbct-compare-modal'); return; }
      if (capM && !capM.hidden) { closeModalById('cbct-cap-modal'); return; }
      if (modalWsActive) { closeModalById('dicom-modal'); return; }
      if (inlineWsActive && document.fullscreenElement) { document.exitFullscreen?.().catch(() => {}); return; }
      if (state.activeRoute === 'models' && state.triStudioFullscreen) {
        setTriStudioFullscreen(false, true);
        return;
      }
    }

    if (cbctWs && !isTyping) {
      if (e.key === 'ArrowUp' || e.key === 'ArrowRight') {
        e.preventDefault();
        cbctWs.stepPlane('axial', 1);
        return;
      }
      if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') {
        e.preventDefault();
        cbctWs.stepPlane('axial', -1);
        return;
      }
      if (e.key === 'r' || e.key === 'R') {
        cbctWs.resetAll();
        return;
      }
      if (e.key === 'c' || e.key === 'C') {
        cbctWs.state.showCrosshairs = !cbctWs.state.showCrosshairs;
        cbctWs.syncControlsUI();
        cbctWs.scheduleRender();
        return;
      }
      if (e.key === 'f' || e.key === 'F') {
        if (modalWsActive) document.getElementById('btn-dicom-ws-fs')?.click();
        else document.getElementById('btn-cbct-inline-fs')?.click();
      }
    }
  });

  // 3D Studio (Tri-Viewport Dashboard) interactions
  const viewModels = document.getElementById('view-models');
  viewModels?.addEventListener('change', (e) => {
    if (e.target.id === 'tri-patient-select') {
      const pid = e.target.value;
      if (!pid) return;
      state.activePatientId = pid;
      state.caseStudioSelectedId = pid;
      state.activeEncounterId = null;
      state.triStudioSelectedIds = { facial: '', ios: '', cbct: '' };
      renderAll();
      return;
    }
    const paneKey = e.target.dataset?.triAssetSelect;
    if (paneKey && e.target.value) {
      state.triStudioSelectedIds[paneKey] = e.target.value;
      loadTriStudioModels(true);
    }
  });

  viewModels?.addEventListener('click', (e) => {
    const presetBtn = e.target.closest('[data-tri-preset]');
    if (presetBtn) {
      const preset = presetBtn.dataset.triPreset;
      activeTriDragPane = null;
      state.triStudioAutoRotate = false;
      for (const k of ['facial', 'ios', 'cbct']) {
        triViewers[k]?.setAutoRotate(false);
        triViewers[k]?.setViewPreset(preset);
      }
      syncTriStudioControlsDOM();
      return;
    }

    const shadeBtn = e.target.closest('[data-tri-shading]');
    if (shadeBtn) {
      state.triStudioShading = shadeBtn.dataset.triShading;
      for (const k of ['facial', 'ios', 'cbct']) {
        triViewers[k]?.setShadingMode(state.triStudioShading);
      }
      syncTriStudioControlsDOM();
      return;
    }

    if (e.target.id === 'btn-tri-sync') {
      activeTriDragPane = null;
      state.triStudioSync = !state.triStudioSync;
      syncTriStudioControlsDOM();
      showToast(state.triStudioSync ? 'Đã bật đồng bộ xoay 3 model' : 'Đã tắt đồng bộ — xoay độc lập từng model');
      return;
    }

    if (e.target.id === 'btn-tri-autorotate') {
      activeTriDragPane = null;
      state.triStudioAutoRotate = !state.triStudioAutoRotate;
      for (const k of ['facial', 'ios', 'cbct']) {
        triViewers[k]?.setAutoRotate(state.triStudioAutoRotate);
      }
      syncTriStudioControlsDOM();
      return;
    }

    if (e.target.id === 'btn-tri-layout') {
      state.triStudioLayout = state.triStudioLayout === 'tri-col' ? 'tri-hero' : 'tri-col';
      state.triStudioSoloPane = null;
      syncTriStudioControlsDOM();
      setTimeout(resizeTriViewers, 50);
      return;
    }

    if (e.target.id === 'btn-tri-fullscreen') {
      setTriStudioFullscreen(!state.triStudioFullscreen, true);
      return;
    }

    if (e.target.id === 'btn-tri-dicom-mpr') {
      const cbct = getActivePatient()?.assets.find((a) => a.modality === 'cbct');
      openDicomMprModal(cbct?.id || '');
      return;
    }

    const soloBtn = e.target.closest('[data-tri-solo]');
    if (soloBtn) {
      const paneKey = soloBtn.dataset.triSolo;
      state.triStudioSoloPane = state.triStudioSoloPane === paneKey ? null : paneKey;
      syncTriStudioControlsDOM();
      setTimeout(resizeTriViewers, 50);
      return;
    }

    const resetBtn = e.target.closest('[data-tri-reset]');
    if (resetBtn) {
      const paneKey = resetBtn.dataset.triReset;
      triViewers[paneKey]?.resetView();
      return;
    }

    const emptyUpBtn = e.target.closest('[data-tri-empty-upload]');
    if (emptyUpBtn) {
      openUploadModal(null, '', emptyUpBtn.dataset.triEmptyUpload);
    }
  });

  document.getElementById('btn-cbct-cap-save')?.addEventListener('click', async () => {
    const id = cbctStudioState.editingCapId;
    if (!id) return;
    const toothRegion = document.getElementById('cbct-cap-region')?.value.trim() || '';
    const note = document.getElementById('cbct-cap-note')?.value.trim() || '';
    await updateCbctCaptureMeta(id, { toothRegion, note });
    closeModalById('cbct-cap-modal');
    showToast('Đã cập nhật vùng răng & ghi chú CBCT.', 'success');
    if (state.activeRoute === 'cbct') renderCbctStudioView();
  });

  document.getElementById('btn-cbct-cap-open-mpr')?.addEventListener('click', () => {
    const cap = cbctStudioState.captures.find((c) => c.id === cbctStudioState.editingCapId);
    if (!cap) return;
    closeModalById('cbct-cap-modal');
    openDicomMprModal(null, {
      studyId: cap.studyId || BUILTIN_CBCT_STUDY_ID,
      studyTitle: cap.studyTitle || cap.toothRegion,
      bookmark: cap.bookmark || null
    });
  });
}

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

async function initAuthAndHydrate() {
  try {
    state.authToken = localStorage.getItem('mmcr_auth_token') || '';
  } catch {
    state.authToken = '';
  }
  syncViewersAuthToken();

  const params = new URLSearchParams(window.location.search);
  const qToken = params.get('token');
  if (qToken) state.qrShareToken = qToken;

  const meUrl = qToken
    ? `/api/auth/me?shareToken=${encodeURIComponent(qToken)}`
    : '/api/auth/me';

  try {
    const res = await apiFetch(meUrl, { skipAuthLock: true });
    if (res.ok) {
      const data = await res.json();
      state.demoHintEnabled = data.demoHintEnabled !== false;
      const demoBox = document.getElementById('login-demo-pills');
      if (demoBox) demoBox.hidden = !state.demoHintEnabled;

      if (data.authenticated && data.user) {
        state.user = data.user;
        state.role = data.user.role;
        syncViewersAuthToken();
        renderProfileChip();
        setAuthLocked(false);
        await hydrateState();
        return;
      }
    }
  } catch { /* fall through to auth gate */ }

  renderProfileChip();
  setAuthLocked(true);
  setTimeout(() => document.getElementById('login-username')?.focus(), 80);
}

/* ==================== BOOT ==================== */
function boot() {
  viewer = new MMCRViewer3D(
    document.getElementById('three-stage-container'),
    document.getElementById('xyz-gizmo-canvas'),
    {
      onLoadStart: () => {
        document.getElementById('stage-loading').hidden = false;
      },
      onLoadEnd: (asset, stats) => {
        document.getElementById('stage-loading').hidden = true;
        const trisK = `${(stats.triangles / 1000).toFixed(1)}k tris`;
        const rotTxt = viewer.controls.autoRotate ? 'Smooth Rotate' : 'Static';
        document.getElementById('stage-asset-badge').textContent = `${asset.title} • ${trisK} • ${rotTxt}`;
        document.getElementById('tool-rotate')?.classList.toggle('active', viewer.controls.autoRotate);
      },
      onLoadError: (asset, err) => {
        document.getElementById('stage-loading').hidden = true;
        showToast(`Failed to load ${asset.title}: ${err?.message || 'Error'}`);
      },
      onMeasureResult: (res) => {
        const el = document.getElementById('measure-readout');
        if (!el) return;
        if (!res) el.innerHTML = '<span>Click 2 landmarks directly on the 3D surface.</span>';
        else if (res.pending) el.innerHTML = '<span style="color:var(--cyan);">Point 1 placed — click Point 2...</span>';
        else el.innerHTML = `<strong style="color:#38bdf8;font-size:14px;">${res.rawApprox.toFixed(1)} raw units</strong><span>(${res.sceneUnits.toFixed(2)} viewport units)</span>`;
      }
    }
  );

  let savedTheme = 'dark';
  let savedCollapsed = false;
  try {
    savedTheme = localStorage.getItem('mmcr_theme') || 'dark';
    savedCollapsed = localStorage.getItem('mmcr_sidebar_collapsed') === '1';
  } catch { /* ignore */ }

  applyTheme(savedTheme);
  applySidebarCollapsed(savedCollapsed);
  bindUIEvents();
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) syncViewerPauseWithRoute();
  });
  window.addEventListener('pagehide', () => {
    viewer?.dispose();
    for (const k of ['facial', 'ios', 'cbct']) {
      triViewers[k]?.dispose();
      triViewers[k] = null;
    }
  });
  initAuthAndHydrate();

  // Poll Cloudflare tunnel / Web Cloud status
  const pollTunnel = async () => {
    try {
      const r = await apiFetch('/api/tunnel', { skipAuthLock: true });
      if (r.ok) {
        const next = await r.json();
        const changed = next.publicUrl !== state.tunnel.publicUrl || next.status !== state.tunnel.status || next.mode !== state.tunnel.mode;
        state.tunnel = next;
        if (changed) {
          renderTopbarTunnel();
          renderQRCard();
        }
      }
    } catch { /* ignore */ }
  };
  pollTunnel();
  setInterval(pollTunnel, 5000);
}

boot();
