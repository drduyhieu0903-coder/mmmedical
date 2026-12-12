/**
 * MMCR CBCT Image & Study Management System (cbct-study-manager.js)
 * Persists user-imported 3D CBCT DICOM volumes + captured MPR/Multislice/OPG radiographs
 * & 3D anatomical bookmarks in IndexedDB (mmcr_cbct_vault_v1), with optional REST upload sync.
 */

const CBCT_DB_NAME = 'mmcr_cbct_vault_v1';
const CBCT_DB_VERSION = 1;
const STORE_STUDIES = 'cbct_studies';
const STORE_CAPTURES = 'cbct_captures';

export const BUILTIN_CBCT_STUDY_ID = 'MMCR-CBCT-NNT-01';

export const BUILTIN_CBCT_STUDY_META = {
  studyId: BUILTIN_CBCT_STUDY_ID,
  patientId: 'VH-2025-001',
  encounterId: 'ENC-001-2',
  isBuiltin: true,
  title: 'CBCT Hàm Mặt 618 Lát Cắt (NNT HYBPLUS • De-identified)',
  scanner: 'NNT HYBPLUS Dental CBCT (0.3 → 0.675 mm isotropic)',
  dims: [244, 246, 275],
  spacingMm: [0.675, 0.675, 0.675],
  sourceDims: [549, 555, 618],
  fovMm: [164.7, 166.1, 185.6],
  thumbDataUrl: './assets/demo_cbct/cbct_sample_opg.png',
  scoutThumbUrl: './assets/demo_cbct/cbct_sample_scout_lat.png',
  byteLength: 7845332,
  createdAt: '2025-12-05T10:05:00Z'
};

export const BUILTIN_SEED_CAPTURES = [
  {
    captureId: 'CAP-SEED-OPG-01',
    patientId: 'VH-2025-001',
    encounterId: 'ENC-001-2',
    studyId: BUILTIN_CBCT_STUDY_ID,
    plane: 'pano',
    title: 'Toàn cảnh OPG tái tạo (20 mm • NNT Reference)',
    toothRegion: 'Toàn hàm trên – dưới & Lồi cầu 2 bên',
    clinicalNote: 'Ảnh toàn cảnh trích xuất từ khối CBCT 618 lát cắt: thấy rõ cung răng, hai xoang hàm, cành lên và đường gãy góc hàm trái.',
    imageDataUrl: './assets/demo_cbct/cbct_sample_opg.png',
    wl: 550,
    ww: 2300,
    fovText: '244×246×275 • 0.675mm isotropic',
    mprBookmark: {
      studyId: BUILTIN_CBCT_STUDY_ID,
      layout: 'nnt',
      cx: 0.478,
      cy: 0.195,
      cz: 0.355,
      wl: 550,
      ww: 2300,
      multisliceCount: 3,
      multisliceStepMm: 2
    },
    isSeedRef: true,
    createdAt: '2025-12-05T10:06:00Z'
  },
  {
    captureId: 'CAP-SEED-SCOUT-01',
    patientId: 'VH-2025-001',
    encounterId: 'ENC-001-2',
    studyId: BUILTIN_CBCT_STUDY_ID,
    plane: 'sagittal',
    title: 'Scout Nghiêng CBCT (Định vị trước quét)',
    toothRegion: 'Mặt nghiêng • Sọ – Cột sống cổ – Đường thở',
    clinicalNote: 'Phim định vị nghiêng trường nhìn 165 × 185 mm xác nhận tư thế cắn và nền mũi – cằm.',
    imageDataUrl: './assets/demo_cbct/cbct_sample_scout_lat.png',
    wl: 550,
    ww: 2300,
    fovText: '618×555 • Scout Lateral',
    mprBookmark: {
      studyId: BUILTIN_CBCT_STUDY_ID,
      layout: 'nnt',
      nntOrthoPlane: 'sagittal',
      cx: 0.478,
      cy: 0.195,
      cz: 0.355,
      wl: 550,
      ww: 2300,
      multisliceCount: 3,
      multisliceStepMm: 2
    },
    isSeedRef: true,
    createdAt: '2025-12-05T10:04:00Z'
  }
];

function openCbctDB() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('Trình duyệt không hỗ trợ IndexedDB'));
      return;
    }
    const req = indexedDB.open(CBCT_DB_NAME, CBCT_DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_STUDIES)) {
        db.createObjectStore(STORE_STUDIES, { keyPath: 'studyId' });
      }
      if (!db.objectStoreNames.contains(STORE_CAPTURES)) {
        db.createObjectStore(STORE_CAPTURES, { keyPath: 'captureId' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function getAllFromStore(storeName) {
  return openCbctDB().then(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, 'readonly');
        const req = tx.objectStore(storeName).getAll();
        req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
        req.onerror = () => reject(req.error);
      })
  ).catch(() => []);
}

function getOneFromStore(storeName, key) {
  return openCbctDB().then(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, 'readonly');
        const req = tx.objectStore(storeName).get(key);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => reject(req.error);
      })
  ).catch(() => null);
}

function putToStore(storeName, record) {
  return openCbctDB().then(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, 'readwrite');
        tx.objectStore(storeName).put(record);
        tx.oncomplete = () => resolve(record);
        tx.onerror = () => reject(tx.error);
      })
  );
}

function deleteFromStore(storeName, key) {
  return openCbctDB().then(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, 'readwrite');
        tx.objectStore(storeName).delete(key);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => reject(tx.error);
      })
  ).catch(() => false);
}

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function generateAxialThumb(volObj) {
  try {
    const { data, nx, ny, nz, meta } = volObj;
    const z = Math.max(0, Math.min(nz - 1, Math.round((meta?.defaultCenter?.[2] ?? 0.35) * (nz - 1))));
    const canvas = document.createElement('canvas');
    canvas.width = nx;
    canvas.height = ny;
    const ctx = canvas.getContext('2d');
    const img = ctx.createImageData(nx, ny);
    const buf32 = new Uint32Array(img.data.buffer);
    const base = z * nx * ny;
    const wl = meta?.defaultWindow?.wl ?? 550;
    const ww = meta?.defaultWindow?.ww ?? 2300;
    const lo = wl - ww * 0.5;
    const inv = 255 / Math.max(2, ww);
    for (let i = 0; i < nx * ny; i++) {
      let v = (data[base + i] - lo) * inv;
      if (v < 0) v = 0;
      else if (v > 255) v = 255;
      else v = v | 0;
      buf32[i] = (255 << 24) | (v << 16) | (v << 8) | v;
    }
    ctx.putImageData(img, 0, 0);
    return canvas.toDataURL('image/jpeg', 0.86);
  } catch {
    return './assets/icons/png/cbct-3d-scan.png';
  }
}

export async function listCbctStudies(patientId = null) {
  const custom = await getAllFromStore(STORE_STUDIES);
  const cleanedCustom = custom
    .map(({ dataBuffer, ...rest }) => ({ ...rest, isBuiltin: false }))
    .sort((a, b) => Date.parse(b.createdAt || 0) - Date.parse(a.createdAt || 0));

  const filtered = patientId
    ? cleanedCustom.filter((s) => !s.patientId || s.patientId === patientId)
    : cleanedCustom;

  return [BUILTIN_CBCT_STUDY_META, ...filtered];
}

export async function saveCustomCbctStudy(volObj, overrides = {}) {
  const meta = volObj.meta || {};
  const studyId = meta.studyId || `CBCT-${Date.now().toString(36).toUpperCase()}`;
  const rawBuffer = volObj.data.buffer.slice(0);
  const record = {
    studyId,
    patientId: overrides.patientId || 'VH-2025-001',
    encounterId: overrides.encounterId || 'ENC-001-2',
    isBuiltin: false,
    title: overrides.title || meta.title || `DICOM CBCT (${volObj.nz} lát cắt)`,
    scanner: meta.scanner || 'Local De-identified DICOM Series',
    dims: [volObj.nx, volObj.ny, volObj.nz],
    spacingMm: meta.spacingMm || [0.6, 0.6, 0.6],
    sourceDims: meta.sourceDims || [volObj.nx, volObj.ny, volObj.nz],
    fovMm: meta.fovMm || [
      Number((volObj.nx * (meta.spacingMm?.[0] || 0.6)).toFixed(1)),
      Number((volObj.ny * (meta.spacingMm?.[1] || 0.6)).toFixed(1)),
      Number((volObj.nz * (meta.spacingMm?.[2] || 0.6)).toFixed(1))
    ],
    defaultCenter: meta.defaultCenter || [0.5, 0.45, 0.36],
    defaultWindow: meta.defaultWindow || { wl: 550, ww: 2300 },
    archCurve: meta.archCurve || [],
    thumbDataUrl: generateAxialThumb(volObj),
    byteLength: rawBuffer.byteLength,
    dataBuffer: rawBuffer,
    savedState: overrides.savedState || null,
    createdAt: new Date().toISOString()
  };
  await putToStore(STORE_STUDIES, record);
  const { dataBuffer, ...summary } = record;
  return summary;
}

export async function loadCustomCbctStudyVolume(studyId) {
  const record = await getOneFromStore(STORE_STUDIES, studyId);
  if (!record || !record.dataBuffer) return null;
  const data = new Int16Array(record.dataBuffer);
  const [nx, ny, nz] = record.dims;
  return {
    nx,
    ny,
    nz,
    data,
    savedState: record.savedState || null,
    meta: {
      schema: 'mmcr-cbct-saved-study',
      studyId: record.studyId,
      title: record.title,
      scanner: record.scanner,
      dims: record.dims,
      spacingMm: record.spacingMm,
      sourceDims: record.sourceDims,
      fovMm: record.fovMm,
      defaultCenter: record.defaultCenter,
      defaultWindow: record.defaultWindow,
      archCurve: record.archCurve
    }
  };
}

export async function updateCustomCbctStudyMeta(studyId, patch) {
  if (!studyId || studyId === BUILTIN_CBCT_STUDY_ID) return null;
  const rec = await getOneFromStore(STORE_STUDIES, studyId);
  if (!rec) return null;
  Object.assign(rec, patch, { updatedAt: new Date().toISOString() });
  await putToStore(STORE_STUDIES, rec);
  const { dataBuffer, ...summary } = rec;
  return summary;
}

export async function deleteCustomCbctStudy(studyId) {
  if (!studyId || studyId === BUILTIN_CBCT_STUDY_ID) return false;
  return deleteFromStore(STORE_STUDIES, studyId);
}

const PLANE_LABEL_MAP = {
  pano: 'Panoramic',
  panoramic: 'Panoramic',
  multislice: 'Multislice',
  axial: 'Axial',
  coronal: 'Coronal',
  sagittal: 'Sagittal',
  quad: '4-Khung',
  '4-khung': '4-Khung',
  upload: 'Upload'
};

function normalizePlaneKey(planeOrType) {
  const raw = String(planeOrType || 'multislice').trim().toLowerCase();
  if (raw.includes('pano')) return 'pano';
  if (raw.includes('multi')) return 'multislice';
  if (raw.includes('axial')) return 'axial';
  if (raw.includes('coronal')) return 'coronal';
  if (raw.includes('sagittal')) return 'sagittal';
  if (raw.includes('quad') || raw.includes('4-khung')) return 'quad';
  if (raw.includes('upload')) return 'upload';
  return raw;
}

function normalizeCaptureRecord(rec) {
  if (!rec) return null;
  const planeKey = normalizePlaneKey(rec.plane || rec.planeType);
  const planeType = rec.planeType || PLANE_LABEL_MAP[planeKey] || 'CBCT';
  const id = rec.id || rec.captureId;
  const dataUrl = rec.dataUrl || rec.imageDataUrl || '';
  const note = rec.note ?? rec.clinicalNote ?? '';
  const bookmark = rec.bookmark || rec.mprBookmark || null;
  const isBuiltin = Boolean(rec.isBuiltin || rec.isSeedRef);
  return {
    ...rec,
    id,
    captureId: id,
    plane: planeKey,
    planeType,
    note,
    clinicalNote: note,
    dataUrl,
    imageDataUrl: dataUrl,
    bookmark,
    mprBookmark: bookmark,
    isBuiltin,
    isSeedRef: isBuiltin
  };
}

export async function listCbctCaptures(patientId = null) {
  const saved = await getAllFromStore(STORE_CAPTURES);
  const combined = saved.map(normalizeCaptureRecord).filter(Boolean);
  for (const seed of BUILTIN_SEED_CAPTURES) {
    if (!combined.some((c) => c.captureId === seed.captureId)) {
      combined.push(normalizeCaptureRecord(seed));
    }
  }
  combined.sort((a, b) => Date.parse(b.createdAt || 0) - Date.parse(a.createdAt || 0));
  if (!patientId) return combined;
  return combined.filter((c) => c.patientId === patientId);
}

function dataUrlToBlob(dataUrl) {
  const parts = String(dataUrl).split(',');
  const mime = (parts[0].match(/data:([^;]+)/) || [])[1] || 'image/png';
  const bin = atob(parts[1] || '');
  const u8 = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  return new Blob([u8], { type: mime });
}

export async function saveCbctCapture(payload, apiFetchFn = null, canMutate = false) {
  const captureId = payload.captureId || payload.id || `CAP-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 5).toUpperCase()}`;
  const planeKey = normalizePlaneKey(payload.plane || payload.planeType);
  const planeType = payload.planeType || PLANE_LABEL_MAP[planeKey] || 'CBCT';
  const imageDataUrl = payload.imageDataUrl || payload.dataUrl || '';
  const clinicalNote = String(payload.clinicalNote ?? payload.note ?? '').slice(0, 500);
  const mprBookmark = payload.mprBookmark || payload.bookmark || null;
  const record = normalizeCaptureRecord({
    captureId,
    id: captureId,
    patientId: payload.patientId || 'VH-2025-001',
    encounterId: payload.encounterId || 'ENC-001-2',
    studyId: payload.studyId || BUILTIN_CBCT_STUDY_ID,
    studyTitle: payload.studyTitle || 'CBCT Hàm Mặt 618 Lát Cắt',
    plane: planeKey,
    planeType,
    title: String(payload.title || `${planeType} CBCT`).slice(0, 140),
    toothRegion: String(payload.toothRegion || '').slice(0, 100),
    clinicalNote,
    note: clinicalNote,
    imageDataUrl,
    dataUrl: imageDataUrl,
    wl: payload.wl ?? mprBookmark?.wl ?? 550,
    ww: payload.ww ?? mprBookmark?.ww ?? 2300,
    fovText: payload.fovText || '',
    mprBookmark,
    bookmark: mprBookmark,
    serverAssetId: payload.serverAssetId || '',
    createdAt: payload.createdAt || new Date().toISOString()
  });

  if (canMutate && apiFetchFn && String(record.imageDataUrl || '').startsWith('data:image/')) {
    try {
      const blob = dataUrlToBlob(record.imageDataUrl);
      const ext = blob.type.includes('jpeg') ? 'jpg' : 'png';
      const meta = {
        patientId: record.patientId,
        encounterId: record.encounterId,
        modality: 'cbct',
        type: 'image',
        subCategory: 'radiograph',
        subVariant: `CBCT ${record.plane.toUpperCase()}`,
        iconSlug: 'cbct-3d-scan',
        title: record.title,
        anatomicalRegion: record.toothRegion || 'CBCT Craniofacial Slice',
        deviceVendor: `CBCT MPR Capture (WL ${record.wl}/WW ${record.ww})`,
        ext,
        originalFormat: ext.toUpperCase(),
        previewFormat: ext.toUpperCase()
      };
      const res = await apiFetchFn('/api/mmcr/assets', {
        method: 'POST',
        headers: {
          'X-Asset-Meta': btoa(unescape(encodeURIComponent(JSON.stringify(meta))))
        },
        body: blob
      });
      if (res.ok) {
        const { asset } = await res.json();
        if (asset?.id) record.serverAssetId = asset.id;
      }
    } catch {
      // IndexedDB copy still succeeds offline / on read-only serverless
    }
  }

  await putToStore(STORE_CAPTURES, record);
  return record;
}

export async function updateCbctCaptureMeta(captureId, patch) {
  let rec = await getOneFromStore(STORE_CAPTURES, captureId);
  if (!rec) {
    const seed = BUILTIN_SEED_CAPTURES.find((s) => s.captureId === captureId);
    if (!seed) return null;
    rec = { ...seed };
  }
  if (patch.title !== undefined) rec.title = String(patch.title).slice(0, 140);
  if (patch.toothRegion !== undefined) rec.toothRegion = String(patch.toothRegion).slice(0, 100);
  if (patch.clinicalNote !== undefined || patch.note !== undefined) {
    const nextNote = String(patch.clinicalNote ?? patch.note ?? '').slice(0, 500);
    rec.clinicalNote = nextNote;
    rec.note = nextNote;
  }
  if (patch.encounterId !== undefined) rec.encounterId = String(patch.encounterId);
  rec.updatedAt = new Date().toISOString();
  const normalized = normalizeCaptureRecord(rec);
  await putToStore(STORE_CAPTURES, normalized);
  return normalized;
}

export async function deleteCbctCapture(captureId, apiFetchFn = null, canMutate = false) {
  const rec = await getOneFromStore(STORE_CAPTURES, captureId);
  if (rec?.serverAssetId && canMutate && apiFetchFn) {
    try {
      await apiFetchFn(`/api/mmcr/assets/${encodeURIComponent(rec.serverAssetId)}`, { method: 'DELETE' });
    } catch { /* ignore */ }
  }
  return deleteFromStore(STORE_CAPTURES, captureId);
}

export function openPrintableCbctReport(patient, captures) {
  const list = Array.isArray(captures) ? captures : [];
  if (!list.length) return false;

  const html = `<!doctype html>
<html lang="vi">
<head>
  <meta charset="utf-8" />
  <title>Phiếu Hình Ảnh CBCT — ${escapeHtml(patient?.caseBadge || '')} (${escapeHtml(patient?.patientId || '')})</title>
  <style>
    @page { size: A4; margin: 14mm; }
    * { box-sizing: border-box; }
    body { font-family: "Inter", "Segoe UI", system-ui, sans-serif; color: #0f172a; margin: 0; padding: 18px; background: #fff; }
    .hdr { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #0284c7; padding-bottom: 10px; margin-bottom: 14px; }
    .hdr h1 { margin: 0 0 4px; font-size: 18px; color: #0c4a6e; }
    .hdr p { margin: 0; font-size: 12px; color: #475569; }
    .meta { text-align: right; font-size: 12px; color: #334155; }
    .pat-box { background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 8px; padding: 10px 12px; margin-bottom: 14px; font-size: 12.5px; display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; }
    .grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 12px; }
    .card { border: 1px solid #cbd5e1; border-radius: 8px; overflow: hidden; break-inside: avoid; }
    .card.wide { grid-column: 1 / -1; }
    .card img { width: 100%; max-height: 290px; object-fit: contain; background: #020612; display: block; }
    .cap-body { padding: 8px 10px; font-size: 12px; }
    .cap-title { font-weight: 700; color: #0f172a; margin-bottom: 3px; }
    .cap-sub { color: #0369a1; font-size: 11px; margin-bottom: 4px; }
    .cap-note { color: #334155; line-height: 1.4; }
    .foot { margin-top: 16px; border-top: 1px solid #e2e8f0; padding-top: 8px; font-size: 11px; color: #64748b; display: flex; justify-content: space-between; }
    @media print { .no-print { display: none; } body { padding: 0; } }
  </style>
</head>
<body>
  <div class="no-print" style="margin-bottom:12px;display:flex;justify-content:flex-end;gap:8px;">
    <button onclick="window.print()" style="padding:8px 14px;background:#0284c7;color:#fff;border:none;border-radius:6px;font-weight:600;cursor:pointer;">🖨 In phiếu / Lưu PDF</button>
  </div>
  <header class="hdr">
    <div>
      <h1>PHIẾU CHẨN ĐOÁN HÌNH ẢNH CBCT ĐA MẶT PHẲNG</h1>
      <p>Multimodal Medical Case Record (MMCR) • Tài liệu ẩn danh phục vụ hội chẩn lâm sàng</p>
    </div>
    <div class="meta">
      <div><strong>Mã hồ sơ:</strong> ${escapeHtml(patient?.caseBadge || '-')} • ${escapeHtml(patient?.patientId || '-')}</div>
      <div><strong>Ngày xuất:</strong> ${new Date().toLocaleDateString('vi-VN')}</div>
    </div>
  </header>
  <section class="pat-box">
    <div><strong>Tuổi / Giới:</strong> ${escapeHtml(patient?.age || '-')} / ${escapeHtml(patient?.gender || '-')}</div>
    <div><strong>Trạng thái:</strong> ${escapeHtml(patient?.status || '-')}</div>
    <div><strong>Số lát cắt in:</strong> ${list.length} hình ảnh CBCT</div>
    <div style="grid-column:1/-1;"><strong>Chẩn đoán:</strong> ${escapeHtml(patient?.diagnosis || '-')}</div>
  </section>
  <section class="grid">
    ${list.map((c) => `
      <article class="card ${c.plane === 'pano' || c.plane === 'multislice' || c.plane === 'quad' ? 'wide' : ''}">
        <img src="${c.imageDataUrl}" alt="${escapeHtml(c.title)}" />
        <div class="cap-body">
          <div class="cap-title">${escapeHtml(c.title)}</div>
          <div class="cap-sub">${escapeHtml((c.plane || '').toUpperCase())} • ${escapeHtml(c.toothRegion || 'Chưa gắn vùng răng')} • WL ${c.wl ?? 550} / WW ${c.ww ?? 2300}</div>
          <div class="cap-note">${escapeHtml(c.clinicalNote || 'Không có ghi chú bổ sung.')}</div>
        </div>
      </article>
    `).join('')}
  </section>
  <footer class="foot">
    <span>De-identified CBCT Report • Visualization &amp; Case Documentation</span>
    <span>Bác sĩ đọc phim: ________________________</span>
  </footer>
</body>
</html>`;

  const w = window.open('', '_blank', 'width=980,height=820');
  if (!w) return false;
  w.document.open();
  w.document.write(html);
  w.document.close();
  return true;
}
