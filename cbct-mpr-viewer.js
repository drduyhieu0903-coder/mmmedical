/**
 * MMCR Volumetric CBCT Multi-Planar Reconstruction (MPR) Workstation
 * Real 3D radiological slice reslicing (Axial, Coronal/Transaxial, Sagittal, Curved OPG Panoramic)
 * with HU Window/Level presets, Slab MIP/Avg/MinIP, Oblique rotation, Calibrated mm Rulers,
 * Angle measurement, 3D IAN Nerve tracing, Cine playback, PNG snapshot & local DICOM/ZIP import.
 */

import {
  BUILTIN_CBCT_STUDY_ID,
  listCbctStudies,
  loadCustomCbctStudyVolume,
  saveCustomCbctStudy,
  saveCbctCapture
} from './cbct-study-manager.js';

const DEFAULT_META_URL = './assets/demo_cbct/cbct_sample_meta.json';
const DEFAULT_VOL_URL = './assets/demo_cbct/cbct_sample_vol.vxl';

const LUT_MIN_HU = -1500;
const LUT_MAX_HU = 4500;
const LUT_LEN = LUT_MAX_HU - LUT_MIN_HU + 1;
const PANO_Z_MIN = 0.02;
const PANO_Z_MAX = 0.88;
const MULTISLICE_COUNTS = [1, 3, 5, 7];

export const CBCT_PRESETS = [
  { id: 'bone', label: 'Xương chuẩn', wl: 550, ww: 2300, mode: 'mpr', slabMm: 0.7, sharpen: false },
  { id: 'endo', label: 'Nội nha / Răng', wl: 1050, ww: 2600, mode: 'mpr', slabMm: 0.7, sharpen: true },
  { id: 'soft', label: 'Mô mềm', wl: 80, ww: 520, mode: 'avg', slabMm: 1.4, sharpen: false },
  { id: 'airway', label: 'Xoang & Đường thở', wl: -420, ww: 1150, mode: 'minip', slabMm: 3.0, sharpen: false },
  { id: 'mip', label: 'X-Quang MIP', wl: 760, ww: 2400, mode: 'mip', slabMm: 10.0, sharpen: false }
];

let cachedDefaultVolumePromise = null;

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function gunzipBuffer(arrayBuffer) {
  const bytes = new Uint8Array(arrayBuffer);
  const isGzip = bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
  if (!isGzip) return arrayBuffer;
  if (typeof DecompressionStream !== 'function') {
    throw new Error('Trình duyệt không hỗ trợ DecompressionStream(gzip). Vui lòng dùng Chrome/Safari/Edge mới.');
  }
  const ds = new DecompressionStream('gzip');
  const stream = new Blob([arrayBuffer]).stream().pipeThrough(ds);
  return await new Response(stream).arrayBuffer();
}

async function inflateRawBuffer(uint8Bytes) {
  if (typeof DecompressionStream !== 'function') {
    throw new Error('Trình duyệt không hỗ trợ giải nén deflate-raw.');
  }
  const ds = new DecompressionStream('deflate-raw');
  const stream = new Blob([uint8Bytes]).stream().pipeThrough(ds);
  return await new Response(stream).arrayBuffer();
}

export async function loadDefaultCBCTVolume(onProgress = null) {
  if (cachedDefaultVolumePromise) {
    return cachedDefaultVolumePromise;
  }

  cachedDefaultVolumePromise = (async () => {
    onProgress?.(5, 'Đang tải thông số khối CBCT...');
    const metaRes = await fetch(DEFAULT_META_URL, { cache: 'no-cache' });
    if (!metaRes.ok) throw new Error(`Không tải được metadata CBCT (${metaRes.status})`);
    const meta = await metaRes.json();

    const volCacheKey = `${meta.encoding || 'v1'}_${(meta.dims || []).join('x')}_${meta.huMax || 0}`;
    const volFetchUrl = `${DEFAULT_VOL_URL}?v=${encodeURIComponent(volCacheKey)}`;
    onProgress?.(12, 'Đang tải khối 3D CBCT (7.5 MB)...');
    const volRes = await fetch(volFetchUrl, { cache: 'default' });
    if (!volRes.ok) throw new Error(`Không tải được khối dữ liệu CBCT (${volRes.status})`);

    let compressedBuf;
    const totalBytes = Number(volRes.headers.get('content-length') || 7845332);
    if (volRes.body && typeof volRes.body.getReader === 'function') {
      const reader = volRes.body.getReader();
      const chunks = [];
      let received = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          chunks.push(value);
          received += value.length;
          const pct = Math.min(82, 12 + Math.round((received / Math.max(1, totalBytes)) * 70));
          onProgress?.(pct, `Đang tải khối CBCT ${(received / (1024 * 1024)).toFixed(1)} MB...`);
        }
      }
      const joined = new Uint8Array(received);
      let off = 0;
      for (const c of chunks) {
        joined.set(c, off);
        off += c.length;
      }
      compressedBuf = joined.buffer;
    } else {
      compressedBuf = await volRes.arrayBuffer();
    }

    onProgress?.(88, 'Đang giải nén voxel 3D...');
    const rawBuf = await gunzipBuffer(compressedBuf);
    const [nx, ny, nz] = meta.dims;
    const nVox = nx * ny * nz;
    let data;
    if (meta.encoding === 'int16_planar_gzip') {
      const src = new Uint8Array(rawBuf);
      if (src.length !== nVox * 2) {
        throw new Error(`Kích thước khối CBCT planar không khớp (${src.length} != ${nVox * 2})`);
      }
      const outBytes = new Uint8Array(nVox * 2);
      for (let i = 0, j = 0; i < nVox; i++, j += 2) {
        outBytes[j] = src[i];
        outBytes[j + 1] = src[nVox + i];
      }
      data = new Int16Array(outBytes.buffer);
    } else {
      data = new Int16Array(rawBuf);
    }
    if (data.length !== nVox) {
      throw new Error(`Kích thước khối CBCT không khớp (${data.length} != ${nVox})`);
    }
    onProgress?.(100, 'Sẵn sàng');
    return { meta, data, nx, ny, nz };
  })();

  try {
    return await cachedDefaultVolumePromise;
  } catch (err) {
    cachedDefaultVolumePromise = null;
    throw err;
  }
}

/* ==================== PURE-JS DE-IDENTIFIED DICOM & ZIP PARSER ==================== */
const EXPLICIT_LONG_VR = new Set(['OB', 'OD', 'OF', 'OL', 'OW', 'SQ', 'UC', 'UN', 'UR', 'UT']);
const ASCII_VR = new Set(['AE', 'AS', 'CS', 'DA', 'DS', 'DT', 'IS', 'LO', 'LT', 'PN', 'SH', 'ST', 'TM', 'UC', 'UI', 'UR', 'UT']);

function readAscii(u8, start, len) {
  let s = '';
  const end = Math.min(u8.length, start + len);
  for (let i = start; i < end; i++) {
    const c = u8[i];
    if (c === 0) break;
    s += String.fromCharCode(c);
  }
  return s.trim();
}

function parseDicomSlice(arrayBuffer) {
  const u8 = new Uint8Array(arrayBuffer);
  const dv = new DataView(arrayBuffer);
  if (u8.length < 132) return null;

  let pos = 0;
  let explicit = true;
  if (u8[128] === 68 && u8[129] === 73 && u8[130] === 67 && u8[131] === 77) {
    pos = 132;
  } else {
    // Check if preamble-less DICOM starts cleanly with a valid low group tag
    const g0 = dv.getUint16(0, true);
    if (g0 !== 0x0002 && g0 !== 0x0008) return null;
  }

  let seriesNumber = 1;
  let instanceNumber = 0;
  let ipp = null;
  let iop = [1, 0, 0, 0, 1, 0];
  let rows = 0;
  let cols = 0;
  let samplesPerPixel = 1;
  let bitsAllocated = 16;
  let pixelRep = 0;
  let pixelSpacing = [0.4, 0.4];
  let sliceThickness = 0.4;
  let rescaleIntercept = -1000;
  let rescaleSlope = 1;
  let windowCenter = null;
  let windowWidth = null;
  let pixelOffset = -1;
  let pixelLength = 0;
  let transferSyntax = '';
  let seriesDesc = '';

  const lenLimit = u8.length;
  while (pos + 8 <= lenLimit) {
    const group = dv.getUint16(pos, true);
    const elem = dv.getUint16(pos + 2, true);
    pos += 4;

    if (group === 0xfffe) {
      // Item / Delimiter tag (always implicit 4-byte length)
      const itemLen = dv.getUint32(pos, true);
      pos += 4;
      if (itemLen !== 0xffffffff && elem === 0xe000) {
        pos += itemLen;
      }
      continue;
    }

    const isMetaGroup = group === 0x0002;
    let vr = '';
    let valLen = 0;

    if (isMetaGroup || explicit) {
      if (pos + 4 > lenLimit) break;
      const c0 = u8[pos];
      const c1 = u8[pos + 1];
      const isAlphaVR = c0 >= 65 && c0 <= 90 && c1 >= 65 && c1 <= 90;
      if (isAlphaVR) {
        vr = String.fromCharCode(c0, c1);
        pos += 2;
        if (EXPLICIT_LONG_VR.has(vr)) {
          pos += 2; // reserved 2 bytes
          if (pos + 4 > lenLimit) break;
          valLen = dv.getUint32(pos, true);
          pos += 4;
        } else {
          valLen = dv.getUint16(pos, true);
          pos += 2;
        }
      } else {
        // Fallback to Implicit VR Little Endian
        explicit = false;
        valLen = dv.getUint32(pos, true);
        pos += 4;
      }
    } else {
      valLen = dv.getUint32(pos, true);
      pos += 4;
    }

    const tagKey = (group << 16) | elem;
    if (tagKey === 0x7fe00010) {
      if (valLen === 0xffffffff) {
        throw new Error('DICOM nén (JPEG/JPEG2000) chưa hỗ trợ giải mã trực tiếp trên trình duyệt. Hãy xuất DICOM không nén (Explicit/Implicit Little Endian).');
      }
      pixelOffset = pos;
      pixelLength = valLen;
      break;
    }

    if (valLen === 0xffffffff) {
      // Undefined-length sequence: continue parsing nested items or skip until Sequence Delimitation Item
      if (vr === 'SQ' || tagKey === 0x00081115) {
        continue;
      }
      break;
    }

    if (pos + valLen > lenLimit) break;

    // Never extract (0010,xxxx) Patient PHI tags
    if (group !== 0x0010) {
      if (tagKey === 0x00020010) {
        transferSyntax = readAscii(u8, pos, valLen);
      } else if (tagKey === 0x0008103e) {
        seriesDesc = readAscii(u8, pos, valLen);
      } else if (tagKey === 0x00200011) {
        seriesNumber = parseInt(readAscii(u8, pos, valLen), 10) || 1;
      } else if (tagKey === 0x00200013) {
        instanceNumber = parseInt(readAscii(u8, pos, valLen), 10) || 0;
      } else if (tagKey === 0x00200032) {
        const parts = readAscii(u8, pos, valLen).split('\\').map(Number);
        if (parts.length >= 3 && parts.every(Number.isFinite)) ipp = parts;
      } else if (tagKey === 0x00200037) {
        const parts = readAscii(u8, pos, valLen).split('\\').map(Number);
        if (parts.length >= 6 && parts.every(Number.isFinite)) iop = parts;
      } else if (tagKey === 0x00280002) {
        samplesPerPixel = dv.getUint16(pos, true);
      } else if (tagKey === 0x00280010) {
        rows = dv.getUint16(pos, true);
      } else if (tagKey === 0x00280011) {
        cols = dv.getUint16(pos, true);
      } else if (tagKey === 0x00280100) {
        bitsAllocated = dv.getUint16(pos, true);
      } else if (tagKey === 0x00280103) {
        pixelRep = dv.getUint16(pos, true);
      } else if (tagKey === 0x00280030) {
        const parts = readAscii(u8, pos, valLen).split('\\').map(Number);
        if (parts.length >= 2 && parts[0] > 0 && parts[1] > 0) pixelSpacing = parts;
      } else if (tagKey === 0x00180050) {
        const v = Number(readAscii(u8, pos, valLen));
        if (v > 0 && Number.isFinite(v)) sliceThickness = v;
      } else if (tagKey === 0x00281052) {
        const v = Number(readAscii(u8, pos, valLen));
        if (Number.isFinite(v)) rescaleIntercept = v;
      } else if (tagKey === 0x00281053) {
        const v = Number(readAscii(u8, pos, valLen));
        if (Number.isFinite(v) && v !== 0) rescaleSlope = v;
      } else if (tagKey === 0x00281050) {
        const v = Number(readAscii(u8, pos, valLen).split('\\')[0]);
        if (Number.isFinite(v)) windowCenter = v;
      } else if (tagKey === 0x00281051) {
        const v = Number(readAscii(u8, pos, valLen).split('\\')[0]);
        if (Number.isFinite(v)) windowWidth = v;
      }
    }

    if (vr === 'SQ' && valLen > 0) {
      // Skip explicit-length sequence cleanly
      pos += valLen;
    } else {
      pos += valLen;
    }

    if (group === 0x0002 && tagKey === 0x00020010 && transferSyntax === '1.2.840.10008.1.2') {
      explicit = false;
    }
  }

  if (!rows || !cols || pixelOffset < 0 || samplesPerPixel !== 1) return null;
  return {
    seriesNumber,
    seriesDesc,
    instanceNumber,
    ipp,
    iop,
    rows,
    cols,
    bitsAllocated,
    pixelRep,
    pixelSpacing,
    sliceThickness,
    rescaleIntercept,
    rescaleSlope,
    windowCenter,
    windowWidth,
    pixelOffset,
    pixelLength,
    buffer: arrayBuffer
  };
}

async function extractDicomBuffersFromZip(zipFile, onProgress = null) {
  const buf = await zipFile.arrayBuffer();
  const u8 = new Uint8Array(buf);
  const dv = new DataView(buf);

  // Locate End of Central Directory (0x06054b50)
  let eocd = -1;
  const minScan = Math.max(0, u8.length - 65560);
  for (let i = u8.length - 22; i >= minScan; i--) {
    if (dv.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd === -1) throw new Error('File ZIP không hợp lệ.');

  const totalEntries = dv.getUint16(eocd + 10, true);
  const cdOffset = dv.getUint32(eocd + 16, true);
  const results = [];

  let p = cdOffset;
  for (let i = 0; i < totalEntries && p + 46 <= u8.length; i++) {
    if (dv.getUint32(p, true) !== 0x02014b50) break;
    const method = dv.getUint16(p + 10, true);
    const compSize = dv.getUint32(p + 20, true);
    const nameLen = dv.getUint16(p + 28, true);
    const extraLen = dv.getUint16(p + 30, true);
    const commentLen = dv.getUint16(p + 32, true);
    const localOff = dv.getUint32(p + 42, true);
    const name = readAscii(u8, p + 46, nameLen);
    p += 46 + nameLen + extraLen + commentLen;

    if (!name.toLowerCase().endsWith('.dcm') && name.includes('.')) continue;
    if (localOff + 30 > u8.length || dv.getUint32(localOff, true) !== 0x04034b50) continue;

    const lNameLen = dv.getUint16(localOff + 26, true);
    const lExtraLen = dv.getUint16(localOff + 28, true);
    const dataStart = localOff + 30 + lNameLen + lExtraLen;
    if (dataStart + compSize > u8.length || compSize < 132) continue;

    const sliceBytes = u8.subarray(dataStart, dataStart + compSize);
    if (method === 0) {
      results.push(sliceBytes.slice().buffer);
    } else if (method === 8) {
      results.push(await inflateRawBuffer(sliceBytes));
    }

    if (i % 40 === 0) {
      onProgress?.(Math.min(55, Math.round((i / Math.max(1, totalEntries)) * 55)), `Đang giải nén DICOM trong ZIP (${i}/${totalEntries})...`);
    }
  }
  return results;
}

function autoFitArchAndCenter(vol, nx, ny, nz, sp) {
  const z0 = Math.floor(nz * 0.24);
  const z1 = Math.floor(nz * 0.48);
  let bestZ = Math.floor(nz * 0.36);
  let bestScore = -1;
  const sliceLen = nx * ny;
  for (let z = z0; z < z1; z++) {
    const base = z * sliceLen;
    let cnt = 0;
    for (let i = 0; i < sliceLen; i += 2) {
      if (vol[base + i] > 1550) cnt++;
    }
    if (cnt > bestScore) {
      bestScore = cnt;
      bestZ = z;
    }
  }
  const archCurve = [
    [0.140, 0.710],
    [0.188, 0.605],
    [0.258, 0.485],
    [0.335, 0.335],
    [0.478, 0.192],
    [0.618, 0.335],
    [0.682, 0.485],
    [0.748, 0.605],
    [0.796, 0.710]
  ];
  return {
    center: [0.478, 0.195, Number((bestZ / Math.max(1, nz)).toFixed(4))],
    archCurve
  };
}

export async function loadDicomFilesFromInput(fileList, onProgress = null) {
  const files = Array.from(fileList || []);
  if (!files.length) throw new Error('Chưa chọn file DICOM nào.');

  const buffers = [];
  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    const low = f.name.toLowerCase();
    if (low.endsWith('.zip')) {
      const zipBufs = await extractDicomBuffersFromZip(f, onProgress);
      buffers.push(...zipBufs);
    } else if (low.endsWith('.dcm') || !low.includes('.')) {
      buffers.push(await f.arrayBuffer());
      if (i % 50 === 0) {
        onProgress?.(Math.min(55, Math.round((i / files.length) * 55)), `Đang đọc file DICOM (${i}/${files.length})...`);
      }
    }
  }

  if (buffers.length < 10) {
    throw new Error(`Tìm thấy ${buffers.length} lát cắt DICOM hợp lệ — cần ít nhất 10 lát cắt 3D để tái tạo đa mặt phẳng (MPR).`);
  }

  const parsed = [];
  for (let i = 0; i < buffers.length; i++) {
    const item = parseDicomSlice(buffers[i]);
    if (item && Math.abs(item.iop[0]) > 0.85 && Math.abs(item.iop[4]) > 0.85) {
      parsed.push(item);
    }
  }

  if (parsed.length < 10) {
    throw new Error('Không tìm thấy chuỗi lát cắt Axial 3D không nén phù hợp trong thư mục/ZIP này.');
  }

  // Pick dominant (SeriesNumber, Rows, Columns) group
  const groups = new Map();
  for (const sl of parsed) {
    const k = `${sl.seriesNumber}_${sl.rows}_${sl.cols}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(sl);
  }
  let bestGroup = [];
  for (const g of groups.values()) {
    if (g.length > bestGroup.length) bestGroup = g;
  }

  bestGroup.sort((a, b) => {
    const az = a.ipp ? a.ipp[2] : a.instanceNumber;
    const bz = b.ipp ? b.ipp[2] : b.instanceNumber;
    if (az !== bz) return az - bz;
    return a.instanceNumber - b.instanceNumber;
  });

  onProgress?.(72, `Đang dựng khối 3D (${bestGroup.length} lát cắt)...`);
  const ref = bestGroup[0];
  let nx = ref.cols;
  let ny = ref.rows;
  let nz = bestGroup.length;
  const downsample2 = nx * ny * nz > 26_000_000;
  const step = downsample2 ? 2 : 1;
  const outNx = Math.floor(nx / step);
  const outNy = Math.floor(ny / step);
  const outNz = Math.floor(nz / step);

  const vol = new Int16Array(outNx * outNy * outNz);
  for (let z = 0; z < outNz; z++) {
    const sl = bestGroup[z * step];
    const dv = new DataView(sl.buffer);
    const slope = sl.rescaleSlope || 1;
    const inter = sl.rescaleIntercept ?? -1000;
    const signed = sl.pixelRep === 1;
    const is8 = sl.bitsAllocated === 8;
    const dstBase = z * outNx * outNy;

    for (let y = 0; y < outNy; y++) {
      const sy = y * step;
      const rowOff = dstBase + y * outNx;
      for (let x = 0; x < outNx; x++) {
        const sx = x * step;
        const pIdx = sy * nx + sx;
        let rawVal;
        if (is8) {
          rawVal = signed ? dv.getInt8(sl.pixelOffset + pIdx) : dv.getUint8(sl.pixelOffset + pIdx);
        } else {
          const bytePos = sl.pixelOffset + pIdx * 2;
          rawVal = signed ? dv.getInt16(bytePos, true) : dv.getUint16(bytePos, true);
        }
        vol[rowOff + x] = clamp(Math.round(rawVal * slope + inter), LUT_MIN_HU, LUT_MAX_HU);
      }
    }
  }

  const spXy = ref.pixelSpacing || [0.3, 0.3];
  const spZRaw = bestGroup.length > 1 && bestGroup[1].ipp && ref.ipp
    ? Math.abs(bestGroup[1].ipp[2] - ref.ipp[2])
    : (ref.sliceThickness || 0.3);
  const spZ = spZRaw > 0.02 ? spZRaw : (ref.sliceThickness || 0.3);
  const spacingMm = [
    Number((spXy[1] * step).toFixed(3)),
    Number((spXy[0] * step).toFixed(3)),
    Number((spZ * step).toFixed(3))
  ];
  const fit = autoFitArchAndCenter(vol, outNx, outNy, outNz, spacingMm);
  onProgress?.(100, 'Hoàn tất dựng khối DICOM');

  return {
    nx: outNx,
    ny: outNy,
    nz: outNz,
    data: vol,
    meta: {
      schema: 'mmcr-cbct-user-dicom',
      studyId: `DICOM-LOCAL-${Date.now().toString(36).toUpperCase()}`,
      title: `DICOM Đã Nạp (${bestGroup.length} lát • ${spacingMm[0]}mm)`,
      scanner: ref.seriesDesc || 'Local De-identified DICOM Series',
      dims: [outNx, outNy, outNz],
      spacingMm,
      sourceDims: [nx, ny, nz],
      fovMm: [
        Number((outNx * spacingMm[0]).toFixed(1)),
        Number((outNy * spacingMm[1]).toFixed(1)),
        Number((outNz * spacingMm[2]).toFixed(1))
      ],
      defaultCenter: fit.center,
      defaultWindow: {
        wl: Number.isFinite(ref.windowCenter) && ref.windowWidth < 5000 ? Math.round(ref.windowCenter) : 550,
        ww: Number.isFinite(ref.windowWidth) && ref.windowWidth > 50 && ref.windowWidth < 5000 ? Math.round(ref.windowWidth) : 2300
      },
      archCurve: fit.archCurve
    }
  };
}

/* ==================== CURVED PANORAMIC SPLINE HELPERS ==================== */
function sampleArchSpline(ctrlPts, nx, ny, numSamples = 260) {
  if (!ctrlPts || ctrlPts.length < 2) {
    ctrlPts = [[0.2, 0.48], [0.5, 0.2], [0.8, 0.48]];
  }
  const pts = ctrlPts.map(([px, py]) => ({ x: px * nx, y: py * ny }));
  const dense = [];
  const segCount = pts.length - 1;
  const subPerSeg = 24;

  for (let i = 0; i < segCount; i++) {
    const p0 = pts[Math.max(0, i - 1)];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[Math.min(pts.length - 1, i + 2)];
    for (let j = 0; j < (i === segCount - 1 ? subPerSeg + 1 : subPerSeg); j++) {
      const t = j / subPerSeg;
      const t2 = t * t;
      const t3 = t2 * t;
      const x = 0.5 * (
        2 * p1.x +
        (-p0.x + p2.x) * t +
        (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 +
        (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3
      );
      const y = 0.5 * (
        2 * p1.y +
        (-p0.y + p2.y) * t +
        (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 +
        (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3
      );
      dense.push({ x, y });
    }
  }

  // Arc-length reparameterization so horizontal pixels on OPG represent uniform millimeters
  const cumLen = [0];
  for (let i = 1; i < dense.length; i++) {
    const dx = dense[i].x - dense[i - 1].x;
    const dy = dense[i].y - dense[i - 1].y;
    cumLen.push(cumLen[i - 1] + Math.hypot(dx, dy));
  }
  const totalLen = cumLen[cumLen.length - 1] || 1;
  const out = [];
  let cursor = 0;
  for (let k = 0; k < numSamples; k++) {
    const target = (k / (numSamples - 1)) * totalLen;
    while (cursor < cumLen.length - 2 && cumLen[cursor + 1] < target) cursor++;
    const segLen = cumLen[cursor + 1] - cumLen[cursor] || 1;
    const frac = (target - cumLen[cursor]) / segLen;
    const x = dense[cursor].x + (dense[cursor + 1].x - dense[cursor].x) * frac;
    const y = dense[cursor].y + (dense[cursor + 1].y - dense[cursor].y) * frac;
    out.push({ x, y, s: target });
  }

  for (let k = 0; k < out.length; k++) {
    const prev = out[Math.max(0, k - 1)];
    const next = out[Math.min(out.length - 1, k + 1)];
    let tx = next.x - prev.x;
    let ty = next.y - prev.y;
    const mag = Math.hypot(tx, ty) || 1;
    tx /= mag;
    ty /= mag;
    out[k].tx = tx;
    out[k].ty = ty;
    out[k].nx = -ty; // outward/buccal-lingual normal
    out[k].ny = tx;
  }

  return { samples: out, totalLen };
}

function computeFocalTroughOffsets(samples, halfThickVox) {
  const n = samples.length;
  const outer = new Array(n);
  const inner = new Array(n);

  for (let i = 0; i < n; i++) {
    const p = samples[i];
    outer[i] = { x: p.x + p.nx * halfThickVox, y: p.y + p.ny * halfThickVox };
    inner[i] = { x: p.x - p.nx * halfThickVox, y: p.y - p.ny * halfThickVox };
  }

  // Clamp self-intersections on tight anterior concave side + 2-pass smoothing
  const minDist = halfThickVox * 0.85;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j += 3) {
      if (Math.abs(j - i) < 16) continue;
      const dx = inner[i].x - samples[j].x;
      const dy = inner[i].y - samples[j].y;
      if (dx * dx + dy * dy < minDist * minDist) {
        // Pull halfway back toward centerline normal to prevent loop bow-ties
        inner[i].x = samples[i].x - samples[i].nx * (halfThickVox * 0.55);
        inner[i].y = samples[i].y - samples[i].ny * (halfThickVox * 0.55);
        break;
      }
    }
  }

  const smoothPass = (arr) => {
    const tmp = arr.map((pt) => ({ ...pt }));
    for (let i = 2; i < n - 2; i++) {
      tmp[i].x = (arr[i - 2].x + 2 * arr[i - 1].x + 3 * arr[i].x + 2 * arr[i + 1].x + arr[i + 2].x) / 9;
      tmp[i].y = (arr[i - 2].y + 2 * arr[i - 1].y + 3 * arr[i].y + 2 * arr[i + 1].y + arr[i + 2].y) / 9;
    }
    return tmp;
  };

  return {
    outer: smoothPass(outer),
    inner: smoothPass(smoothPass(inner))
  };
}

/* ==================== WORKSTATION CLASS ==================== */
export class CBCTMprWorkstation {
  constructor(rootEl, options = {}) {
    this.rootEl = rootEl;
    this.options = options;
    this.compact = Boolean(options.compact);
    this.caseLabel = options.caseLabel || 'MMCR CBCT';

    this.volume = null; // { meta, data, nx, ny, nz }
    this.lut = new Uint8Array(LUT_LEN);
    this.panoCache = null; // { width, height, hu: Int16Array, samples, totalLen }
    this.offCanvases = {};

    this.state = {
      cx: 0.48,
      cy: 0.45,
      cz: 0.35,
      thetaDeg: 0,
      wl: 550,
      ww: 2300,
      slabMode: 'mpr', // 'mpr' | 'avg' | 'mip' | 'minip'
      slabMm: 0.7,
      panoThicknessMm: 18,
      invert: false,
      sharpen: false,
      showCrosshairs: true,
      showArch: true,
      autoArchAngle: true,
      drawingNewArch: false,
      draftArchPts: [],
      tool: 'crosshair', // 'crosshair' | 'scroll' | 'wl' | 'panzoom' | 'ruler' | 'angle' | 'nerve' | 'arch'
      layout: options.initialLayout || 'nnt', // 'nnt' | 'five' | 'opg-multi' | 'quad'
      nntOrthoPlane: 'sagittal', // 'sagittal' | 'coronal'
      multisliceCount: 3, // 1 | 3 | 5 | 7
      multisliceStepMm: 2, // 1 | 2 | 3 | 5
      soloPane: null,
      cinePlaying: false,
      advOpen: false,
      presetId: 'bone',
      archCurve: [
        [0.140, 0.710],
        [0.188, 0.605],
        [0.258, 0.485],
        [0.335, 0.335],
        [0.478, 0.192],
        [0.618, 0.335],
        [0.682, 0.485],
        [0.748, 0.605],
        [0.796, 0.710]
      ],
      panes: {
        axial: { zoom: 1.08, panX: 0, panY: 0 },
        multislice: { zoom: 1.0, panX: 0, panY: 0 },
        coronal: { zoom: 1.08, panX: 0, panY: 0 },
        sagittal: { zoom: 1.08, panX: 0, panY: 0 },
        pano: { zoom: 1.08, panX: 0, panY: 0 }
      },
      rulers: { axial: [], multislice: [], coronal: [], sagittal: [], pano: [] },
      angles: { axial: [], multislice: [], coronal: [], sagittal: [], pano: [] },
      pendingPts: null, // { plane, type, pts: [{u,v}] }
      nervePoints: [], // [{ xMm, yMm, zMm }]
      hoverInfo: null
    };
    this.multisliceSlots = []; // per-strip screen boxes & arch metadata

    this.cineTimer = null;
    this.dragState = null;
    this.isInteracting = false;
    this.rafPending = false;
    this.viewGeometry = {}; // per-plane transform box for exact pointer <-> volume mapping
    this.hoveredArchNode = -1;
    this.disposed = false;

    this.buildDOM();
    this.rebuildLUT();
    this.bindEvents();
    this.refreshStudyDropdown();
    this.initVolume();
  }

  async refreshStudyDropdown() {
    const sel = document.getElementById(`${this.uid}-study-select`);
    if (!sel) return;
    const studies = await listCbctStudies(this.options.patientId || null);
    const curId = this.volume?.meta?.studyId || this.options.initialStudyId || BUILTIN_CBCT_STUDY_ID;
    sel.innerHTML = studies
      .map((s) => `<option value="${escapeHtml(s.studyId)}" ${s.studyId === curId ? 'selected' : ''}>${escapeHtml(s.title)}</option>`)
      .join('');
  }

  async loadStudyById(studyId) {
    this.setLoading(true, 10, 'Đang mở khối phim CBCT...');
    try {
      let vol = null;
      if (!studyId || studyId === BUILTIN_CBCT_STUDY_ID) {
        vol = await loadDefaultCBCTVolume((pct, msg) => {
          if (!this.disposed) this.setLoading(true, pct, msg);
        });
      } else {
        vol = await loadCustomCbctStudyVolume(studyId);
        if (!vol) {
          vol = await loadDefaultCBCTVolume((pct, msg) => {
            if (!this.disposed) this.setLoading(true, pct, msg);
          });
        }
      }
      if (this.disposed) return;
      this.setVolume(vol);
      if (this.options.initialBookmark) {
        this.applyBookmarkState(this.options.initialBookmark);
        this.options.initialBookmark = null;
      }
      this.refreshStudyDropdown();
      this.setLoading(false);
    } catch (err) {
      if (!this.disposed) {
        this.setLoading(true, 100, `Lỗi tải CBCT: ${err.message}`);
      }
    }
  }

  async initVolume() {
    return this.loadStudyById(this.options.initialStudyId || BUILTIN_CBCT_STUDY_ID);
  }

  setVolume(vol) {
    this.volume = vol;
    const m = vol.meta || {};
    if (Array.isArray(m.defaultCenter) && m.defaultCenter.length === 3) {
      this.state.cx = m.defaultCenter[0];
      this.state.cy = m.defaultCenter[1];
      this.state.cz = m.defaultCenter[2];
    }
    if (Array.isArray(m.archCurve) && m.archCurve.length >= 3) {
      this.state.archCurve = m.archCurve.map((p) => [p[0], p[1]]);
    }
    if (m.defaultWindow) {
      this.state.wl = m.defaultWindow.wl;
      this.state.ww = m.defaultWindow.ww;
    }
    this.state.thetaDeg = 0;
    this.state.rulers = { axial: [], multislice: [], coronal: [], sagittal: [], pano: [] };
    this.state.angles = { axial: [], multislice: [], coronal: [], sagittal: [], pano: [] };
    this.state.nervePoints = [];
    this.state.pendingPts = null;
    this.resetPanZoom();
    this.rebuildLUT();
    this.rebuildPanoCache();
    this.syncControlsUI();
    this.scheduleRender();
  }

  setCaseLabel(label) {
    this.caseLabel = label || 'MMCR CBCT';
  }

  setLoading(show, pct = 0, msg = '') {
    if (!this.loadingEl) return;
    this.loadingEl.hidden = !show;
    if (this.loadingBarEl) this.loadingBarEl.style.width = `${clamp(pct, 0, 100)}%`;
    if (this.loadingTxtEl && msg) this.loadingTxtEl.textContent = msg;
  }

  buildDOM() {
    const uid = `cbct_${Math.random().toString(36).slice(2, 8)}`;
    this.uid = uid;
    const shortPresets = [
      ['bone', 'Xương'],
      ['endo', 'Răng'],
      ['soft', 'Mô mềm'],
      ['airway', 'Xoang'],
      ['mip', 'MIP']
    ];
    this.rootEl.innerHTML = `
      <div class="cbct-ws-shell ${this.compact ? 'is-compact' : ''}">
        <div class="cbct-ws-toolbar cbct-ws-mainbar">
          <div class="cbct-tb-group" role="group" aria-label="Công cụ tương tác">
            <button type="button" class="cbct-btn active" data-cbct-tool="crosshair" title="Định vị 3 chiều & Xoay trục">┼ Định vị</button>
            <button type="button" class="cbct-btn" data-cbct-tool="scroll" title="Kéo để cuộn lát cắt">☰ Cuộn</button>
            <button type="button" class="cbct-btn" data-cbct-tool="wl" title="Kéo đổi sáng/tương phản W/L">◐ Sáng</button>
            <button type="button" class="cbct-btn" data-cbct-tool="panzoom" title="Kéo di chuyển & cuộn để Zoom">🔍 Zoom</button>
            <button type="button" class="cbct-btn" data-cbct-tool="ruler" title="Đo khoảng cách chuẩn mm (2 điểm)">📏 Đo mm</button>
            <button type="button" class="cbct-btn" data-cbct-tool="angle" title="Đo góc giải phẫu (3 điểm)">📐 Góc</button>
            <button type="button" class="cbct-btn" data-cbct-tool="nerve" title="Chấm đường đi ống thần kinh răng dưới (IAN)">🟠 Ống TK</button>
          </div>

          <div class="cbct-tb-group" aria-label="Cửa sổ đọc phim">
            ${shortPresets.map(([id, lbl]) => `<button type="button" class="cbct-chip ${id === 'bone' ? 'active' : ''}" data-cbct-preset="${id}">${lbl}</button>`).join('')}
          </div>

          <div class="cbct-tb-group">
            <select id="${uid}-study-select" class="cbct-study-sel" title="Chọn khối phim CBCT 3D"></select>
            <button type="button" class="cbct-chip active" data-cbct-layout="nnt" title="Axial • Multislice • Sagittal/Coronal • Panoramic (Kiểu NNT)">NNT</button>
            <button type="button" class="cbct-chip" data-cbct-layout="five" title="Tất cả 5 khung cùng lúc">5 Khung</button>
            <button type="button" class="cbct-chip" data-cbct-layout="opg-multi" title="OPG + Multislice toàn hàm">OPG+MS</button>
            <button type="button" class="cbct-chip" data-cbct-layout="quad" title="4 khung MPR cổ điển">MPR 4</button>
            <button type="button" class="cbct-btn" id="${uid}-draw-arch" title="Vẽ mới đường cung hàm OPG nhiều điểm trên mặt cắt Axial">〰 Vẽ cung</button>
            <button type="button" class="cbct-btn" id="${uid}-adv-toggle" title="Mở thanh tinh chỉnh WL/WW, Slab, Cung OPG, Cine">⚙ Tinh chỉnh</button>
            <button type="button" class="cbct-btn" id="${uid}-save-quad-cap" title="Chụp lưu tổng hợp vào Kho Quản lý CTCB">💾 Lưu ảnh</button>
            <button type="button" class="cbct-btn" id="${uid}-export-png" title="Tải về ảnh PNG">📷 PNG</button>
            <button type="button" class="cbct-btn cbct-btn-accent" id="${uid}-open-dicom" title="Nạp chuỗi .DCM hoặc file .ZIP DICOM từ máy">📂 DICOM</button>
            <button type="button" class="cbct-btn" id="${uid}-reset" title="Khôi phục góc nhìn & độ tương phản mặc định">↺</button>
          </div>
        </div>

        <div class="cbct-ws-advbar" id="${uid}-adv-bar" hidden>
          <div class="cbct-tb-group">
            <label class="cbct-wl-field">
              <span>WL <strong class="mono" id="${uid}-wl-val">550</strong></span>
              <input type="range" id="${uid}-wl" min="-800" max="2400" step="10" value="550" />
            </label>
            <label class="cbct-wl-field">
              <span>WW <strong class="mono" id="${uid}-ww-val">2300</strong></span>
              <input type="range" id="${uid}-ww" min="200" max="4200" step="20" value="2300" />
            </label>
          </div>

          <div class="cbct-tb-group">
            <label class="cbct-inline-ctl">
              <span>Lát:</span>
              <select id="${uid}-slab-mode">
                <option value="mpr">MPR</option>
                <option value="avg">AVG</option>
                <option value="mip">MIP</option>
                <option value="minip">MinIP</option>
              </select>
            </label>
            <label class="cbct-inline-ctl">
              <span>Dày:</span>
              <select id="${uid}-slab-mm">
                <option value="0.7">0.7 mm</option>
                <option value="2.4">2.4 mm</option>
                <option value="5">5 mm</option>
                <option value="10">10 mm</option>
                <option value="20">20 mm</option>
              </select>
            </label>
            <label class="cbct-inline-ctl" title="Độ dày lớp tái tạo toàn cảnh cong OPG">
              <span>OPG:</span>
              <select id="${uid}-pano-mm">
                <option value="4">4 mm</option>
                <option value="10">10 mm</option>
                <option value="18" selected>18 mm</option>
                <option value="26">26 mm</option>
                <option value="34">34 mm</option>
              </select>
            </label>
            <label class="cbct-inline-ctl" title="Xoay trục theo cung răng">
              <span>Trục:</span>
              <input type="range" id="${uid}-theta" min="-90" max="90" step="1" value="0" style="width:68px;" />
              <span class="mono" id="${uid}-theta-val" style="min-width:30px;">0°</span>
            </label>
            <button type="button" class="cbct-chip" id="${uid}-reset-arch" title="Khôi phục đường cung OPG chuẩn lồi cầu–lồi cầu">↺ Cung chuẩn</button>
            <button type="button" class="cbct-chip" id="${uid}-cine" title="Tự động chạy lát cắt">▶ Cine</button>
            <button type="button" class="cbct-chip active" id="${uid}-cross-toggle" title="Hiện/Ẩn tâm trục">┼ Trục</button>
            <button type="button" class="cbct-chip active" id="${uid}-auto-arch" title="Khi chạm trên OPG tự xoay mặt cắt vuông góc cung răng">⟂ Theo cung</button>
            <button type="button" class="cbct-chip" id="${uid}-sharpen" title="Tăng độ sắc nét chân răng">✨ Nét</button>
            <button type="button" class="cbct-chip" id="${uid}-invert" title="Đảo màu âm bản X-Quang">◑ Âm bản</button>
            <button type="button" class="cbct-chip" id="${uid}-clear-meas" title="Xóa các đường đo & đánh dấu">🗑 Xóa đo</button>
          </div>
        </div>

        <div class="cbct-ws-stage">
          <div class="cbct-loading-overlay" id="${uid}-loading">
            <div class="spinner"></div>
            <div class="cbct-load-msg" id="${uid}-load-txt">Đang nạp dữ liệu khối CBCT...</div>
            <div class="cbct-load-track"><div class="cbct-load-fill" id="${uid}-load-bar"></div></div>
          </div>

          <div class="cbct-ws-grid" id="${uid}-grid" data-layout="nnt">
            ${this.renderPaneShell('axial', 'Axial • Mặt cắt Ngang', '#22c55e')}
            ${this.renderPaneShell('multislice', 'Multislice • Thiết diện Vuông góc', '#facc15')}
            ${this.renderPaneShell('coronal', 'Coronal • Đứng ngang', '#38bdf8', true)}
            ${this.renderPaneShell('sagittal', 'Sagittal • Đứng dọc', '#f59e0b', true)}
            ${this.renderPaneShell('pano', 'Panoramic • Toàn cảnh OPG', '#a78bfa')}
          </div>
        </div>

        <div class="cbct-ws-statusbar">
          <span id="${uid}-cursor-readout" class="mono">Rê chuột trên lát cắt để xem tọa độ (mm) &amp; độ đậm đặc xương (HU)</span>
          <span class="cbct-meta-pill mono" id="${uid}-study-badge">NNT CBCT • 0.68mm isotropic</span>
        </div>

        <input type="file" id="${uid}-dicom-file" accept=".dcm,.zip" multiple hidden />
        <input type="file" id="${uid}-dicom-dir" webkitdirectory directory multiple hidden />
      </div>
    `;

    this.shellEl = this.rootEl.querySelector('.cbct-ws-shell');
    this.gridEl = document.getElementById(`${uid}-grid`);
    this.loadingEl = document.getElementById(`${uid}-loading`);
    this.loadingBarEl = document.getElementById(`${uid}-load-bar`);
    this.loadingTxtEl = document.getElementById(`${uid}-load-txt`);
    this.canvases = {
      axial: this.rootEl.querySelector('canvas[data-pane="axial"]'),
      multislice: this.rootEl.querySelector('canvas[data-pane="multislice"]'),
      coronal: this.rootEl.querySelector('canvas[data-pane="coronal"]'),
      sagittal: this.rootEl.querySelector('canvas[data-pane="sagittal"]'),
      pano: this.rootEl.querySelector('canvas[data-pane="pano"]')
    };
  }

  renderPaneShell(plane, title, accent, withOrthoToggle = false) {
    const isMs = plane === 'multislice';
    return `
      <section class="cbct-pane" data-cbct-pane="${plane}">
        <header class="cbct-pane-head">
          <div style="display:flex;align-items:center;gap:6px;min-width:0;">
            <span class="cbct-pane-title" style="color:${accent};" id="${this.uid}-hdr-${plane}">${escapeHtml(title)}</span>
            ${withOrthoToggle ? `<button type="button" class="cbct-mini-pill" data-swap-ortho title="Chuyển Sagittal ⇄ Coronal">⇄ Đổi mặt</button>` : ''}
          </div>
          <div class="cbct-pane-btns">
            ${!isMs ? `<button type="button" class="cbct-mini-btn" data-step-plane="${plane}" data-step="-1" title="Lát trước">−</button>
            <button type="button" class="cbct-mini-btn" data-step-plane="${plane}" data-step="1" title="Lát sau">+</button>` : ''}
            <button type="button" class="cbct-mini-btn" data-capture-plane="${plane}" title="Chụp &amp; lưu vào Quản lý hình ảnh CTCB">📷</button>
            <button type="button" class="cbct-mini-btn" data-fit-plane="${plane}" title="Khớp vừa khung">□</button>
            <button type="button" class="cbct-mini-btn" data-solo-plane="${plane}" title="Phóng to toàn khung ô này">⛶</button>
          </div>
        </header>
        <div class="cbct-canvas-box" data-canvas-box="${plane}">
          <canvas data-pane="${plane}"></canvas>
        </div>
        <footer class="cbct-pane-foot ${isMs ? 'cbct-ms-foot' : ''}">
          ${isMs ? `
            <div class="cbct-ms-stepper">
              <button type="button" class="cbct-mini-btn" data-ms-count-delta="-1" title="Giảm số lát thiết diện">&lt;</button>
              <strong class="mono cbct-ms-count-badge" id="${this.uid}-ms-count">3</strong>
              <button type="button" class="cbct-mini-btn" data-ms-count-delta="1" title="Tăng số lát thiết diện">&gt;</button>
            </div>
            <select id="${this.uid}-ms-step" class="cbct-ms-step-sel" title="Khoảng cách giữa các lát thiết diện (mm)">
              <option value="1">1 mm</option>
              <option value="2" selected>2 mm</option>
              <option value="3">3 mm</option>
              <option value="5">5 mm</option>
            </select>
            <span class="mono cbct-slice-label" id="${this.uid}-lbl-${plane}" style="min-width:96px;">0.0 mm</span>
            <input type="range" class="cbct-slice-slider cbct-ms-slider" data-slice-slider="multislice" min="0" max="1" step="0.002" value="0.5" />
          ` : `
            <span class="mono cbct-slice-label" id="${this.uid}-lbl-${plane}">--</span>
            <input type="range" class="cbct-slice-slider" data-slice-slider="${plane}" min="0" max="1" step="0.002" value="0.5" />
          `}
        </footer>
      </section>
    `;
  }

  rebuildLUT() {
    const halfW = Math.max(1, this.state.ww * 0.5);
    const lo = this.state.wl - halfW;
    const invW = 255 / Math.max(2, this.state.ww);
    const inv = this.state.invert;
    const lut = this.lut;
    for (let i = 0; i < LUT_LEN; i++) {
      const hu = i + LUT_MIN_HU;
      let v = (hu - lo) * invW;
      if (v < 0) v = 0;
      else if (v > 255) v = 255;
      else v = v | 0;
      lut[i] = inv ? 255 - v : v;
    }
  }

  huToGray(hu) {
    const idx = (hu | 0) - LUT_MIN_HU;
    if (idx <= 0) return this.lut[0];
    if (idx >= LUT_LEN) return this.lut[LUT_LEN - 1];
    return this.lut[idx];
  }

  sampleVoxel(x, y, z) {
    const { data, nx, ny, nz } = this.volume;
    const ix = clamp(Math.round(x), 0, nx - 1);
    const iy = clamp(Math.round(y), 0, ny - 1);
    const iz = clamp(Math.round(z), 0, nz - 1);
    return data[iz * nx * ny + iy * nx + ix];
  }

  sampleVoxelBilinearXY(x, y, z) {
    const { data, nx, ny, nz } = this.volume;
    const iz = clamp(Math.round(z), 0, nz - 1);
    const fx = clamp(x, 0, nx - 1.001);
    const fy = clamp(y, 0, ny - 1.001);
    const x0 = fx | 0;
    const y0 = fy | 0;
    const tx = fx - x0;
    const ty = fy - y0;
    const base = iz * nx * ny + y0 * nx + x0;
    const v00 = data[base];
    const v10 = data[base + 1];
    const v01 = data[base + nx];
    const v11 = data[base + nx + 1];
    const a = v00 + (v10 - v00) * tx;
    const b = v01 + (v11 - v01) * tx;
    return a + (b - a) * ty;
  }

  rebuildPanoCache(fastPreview = false) {
    if (!this.volume) return;
    const { nx, ny, nz, meta } = this.volume;
    const sp = meta.spacingMm || [0.675, 0.675, 0.675];
    const panoW = 420;
    const zMinVox = Math.max(0, Math.floor(PANO_Z_MIN * (nz - 1)));
    const zMaxVox = Math.min(nz - 1, Math.ceil(PANO_Z_MAX * (nz - 1)));
    const panoH = Math.max(16, zMaxVox - zMinVox + 1);
    const { samples, totalLen } = sampleArchSpline(this.state.archCurve, nx, ny, panoW);
    const huBuf = new Int16Array(panoW * panoH);

    const avgXySp = (sp[0] + sp[1]) * 0.5;
    const halfThickVox = Math.max(1, (this.state.panoThicknessMm * 0.5) / avgXySp);
    const stepCount = fastPreview
      ? 7
      : Math.max(5, Math.min(27, Math.round(halfThickVox * 2)));

    for (let row = 0; row < panoH; row++) {
      const zVox = zMaxVox - row;
      const zBase = row * panoW;
      for (let col = 0; col < panoW; col++) {
        const pt = samples[col];
        let maxHu = -1000;
        let sumHu = 0;
        let cnt = 0;
        for (let k = 0; k < stepCount; k++) {
          const offset = stepCount === 1 ? 0 : (-halfThickVox + (2 * halfThickVox * k) / (stepCount - 1));
          const sx = pt.x + pt.nx * offset;
          const sy = pt.y + pt.ny * offset;
          if (sx < 0 || sx >= nx - 1 || sy < 0 || sy >= ny - 1) continue;
          const v = this.sampleVoxelBilinearXY(sx, sy, zVox);
          if (v > maxHu) maxHu = v;
          sumHu += v;
          cnt++;
        }
        const avgHu = cnt ? sumHu / cnt : -1000;
        const composite = Math.round(0.42 * maxHu + 0.58 * avgHu);
        huBuf[zBase + col] = clamp(composite, LUT_MIN_HU, LUT_MAX_HU);
      }
    }

    const troughs = computeFocalTroughOffsets(samples, halfThickVox);
    this.panoCache = {
      width: panoW,
      height: panoH,
      zMinVox,
      zMaxVox,
      hu: huBuf,
      samples,
      totalLen,
      halfThickVox,
      outerTrough: troughs.outer,
      innerTrough: troughs.inner
    };
  }

  findClosestArchSample(vx, vy) {
    if (!this.panoCache) return { col: 140, frac: 0.5, dist: 999 };
    const samples = this.panoCache.samples;
    let bestIdx = 0;
    let bestD2 = Infinity;
    for (let i = 0; i < samples.length; i++) {
      const dx = samples[i].x - vx;
      const dy = samples[i].y - vy;
      const d2 = dx * dx + dy * dy;
      if (d2 < bestD2) {
        bestD2 = d2;
        bestIdx = i;
      }
    }
    return {
      col: bestIdx,
      frac: bestIdx / Math.max(1, samples.length - 1),
      dist: Math.sqrt(bestD2)
    };
  }

  getSlabLoopParams(spAxis) {
    const mode = this.state.slabMode;
    if (mode === 'mpr' || this.state.slabMm <= spAxis * 1.15) {
      return { mode: 'mpr', count: 1, halfVox: 0 };
    }
    let steps = Math.max(3, Math.round(this.state.slabMm / spAxis));
    if (this.isInteracting && steps > 7) steps = 7;
    else if (steps > 19) steps = 19;
    return {
      mode,
      count: steps,
      halfVox: (this.state.slabMm * 0.5) / spAxis
    };
  }

  renderSlicePixels(plane, imgW, imgH) {
    const { data, nx, ny, nz, meta } = this.volume;
    const sp = meta.spacingMm || [0.675, 0.675, 0.675];
    const cx = this.state.cx * (nx - 1);
    const cy = this.state.cy * (ny - 1);
    const cz = this.state.cz * (nz - 1);
    const rad = (this.state.thetaDeg * Math.PI) / 180;
    const cosT = Math.cos(rad);
    const sinT = Math.sin(rad);

    const gray = new Uint8Array(imgW * imgH);
    const nxny = nx * ny;

    if (plane === 'axial') {
      const slab = this.getSlabLoopParams(sp[2]);
      const izCenter = clamp(Math.round(cz), 0, nz - 1);
      for (let py = 0; py < imgH; py++) {
        const yIdx = Math.min(ny - 1, Math.floor((py / imgH) * ny));
        const rowOut = py * imgW;
        const rowVol = yIdx * nx;
        for (let px = 0; px < imgW; px++) {
          const xIdx = Math.min(nx - 1, Math.floor((px / imgW) * nx));
          let hu;
          if (slab.count === 1) {
            hu = data[izCenter * nxny + rowVol + xIdx];
          } else {
            let acc = slab.mode === 'mip' ? -1500 : slab.mode === 'minip' ? 4500 : 0;
            let cnt = 0;
            for (let s = 0; s < slab.count; s++) {
              const kz = Math.round(cz - slab.halfVox + (2 * slab.halfVox * s) / (slab.count - 1));
              if (kz < 0 || kz >= nz) continue;
              const v = data[kz * nxny + rowVol + xIdx];
              if (slab.mode === 'mip') { if (v > acc) acc = v; }
              else if (slab.mode === 'minip') { if (v < acc) acc = v; }
              else acc += v;
              cnt++;
            }
            hu = cnt ? (slab.mode === 'avg' ? acc / cnt : acc) : -1000;
          }
          gray[rowOut + px] = this.huToGray(hu);
        }
      }
    } else if (plane === 'coronal') {
      const span = Math.max(nx, ny);
      const slab = this.getSlabLoopParams(sp[1]);
      for (let py = 0; py < imgH; py++) {
        const z = clamp(((imgH - 1 - py) / Math.max(1, imgH - 1)) * (nz - 1), 0, nz - 1);
        const iz = Math.round(z);
        const zOff = iz * nxny;
        const rowOut = py * imgW;
        for (let px = 0; px < imgW; px++) {
          const u = ((px / Math.max(1, imgW - 1)) - 0.5) * span;
          const x0 = cx + u * cosT;
          const y0 = cy + u * sinT;
          let hu = -1000;
          if (slab.count === 1) {
            if (x0 >= 0 && x0 < nx - 1 && y0 >= 0 && y0 < ny - 1) {
              const ix = x0 | 0;
              const iy = y0 | 0;
              const tx = x0 - ix;
              const ty = y0 - iy;
              const base = zOff + iy * nx + ix;
              const a = data[base] + (data[base + 1] - data[base]) * tx;
              const b = data[base + nx] + (data[base + nx + 1] - data[base + nx]) * tx;
              hu = a + (b - a) * ty;
            }
          } else {
            let acc = slab.mode === 'mip' ? -1500 : slab.mode === 'minip' ? 4500 : 0;
            let cnt = 0;
            for (let s = 0; s < slab.count; s++) {
              const dv = -slab.halfVox + (2 * slab.halfVox * s) / (slab.count - 1);
              const sx = Math.round(x0 - dv * sinT);
              const sy = Math.round(y0 + dv * cosT);
              if (sx < 0 || sx >= nx || sy < 0 || sy >= ny) continue;
              const v = data[zOff + sy * nx + sx];
              if (slab.mode === 'mip') { if (v > acc) acc = v; }
              else if (slab.mode === 'minip') { if (v < acc) acc = v; }
              else acc += v;
              cnt++;
            }
            hu = cnt ? (slab.mode === 'avg' ? acc / cnt : acc) : -1000;
          }
          gray[rowOut + px] = this.huToGray(hu);
        }
      }
    } else if (plane === 'sagittal') {
      const span = Math.max(nx, ny);
      const slab = this.getSlabLoopParams(sp[0]);
      for (let py = 0; py < imgH; py++) {
        const z = clamp(((imgH - 1 - py) / Math.max(1, imgH - 1)) * (nz - 1), 0, nz - 1);
        const iz = Math.round(z);
        const zOff = iz * nxny;
        const rowOut = py * imgW;
        for (let px = 0; px < imgW; px++) {
          const vOff = ((px / Math.max(1, imgW - 1)) - 0.5) * span;
          const x0 = cx - vOff * sinT;
          const y0 = cy + vOff * cosT;
          let hu = -1000;
          if (slab.count === 1) {
            if (x0 >= 0 && x0 < nx - 1 && y0 >= 0 && y0 < ny - 1) {
              const ix = x0 | 0;
              const iy = y0 | 0;
              const tx = x0 - ix;
              const ty = y0 - iy;
              const base = zOff + iy * nx + ix;
              const a = data[base] + (data[base + 1] - data[base]) * tx;
              const b = data[base + nx] + (data[base + nx + 1] - data[base + nx]) * tx;
              hu = a + (b - a) * ty;
            }
          } else {
            let acc = slab.mode === 'mip' ? -1500 : slab.mode === 'minip' ? 4500 : 0;
            let cnt = 0;
            for (let s = 0; s < slab.count; s++) {
              const du = -slab.halfVox + (2 * slab.halfVox * s) / (slab.count - 1);
              const sx = Math.round(x0 + du * cosT);
              const sy = Math.round(y0 + du * sinT);
              if (sx < 0 || sx >= nx || sy < 0 || sy >= ny) continue;
              const v = data[zOff + sy * nx + sx];
              if (slab.mode === 'mip') { if (v > acc) acc = v; }
              else if (slab.mode === 'minip') { if (v < acc) acc = v; }
              else acc += v;
              cnt++;
            }
            hu = cnt ? (slab.mode === 'avg' ? acc / cnt : acc) : -1000;
          }
          gray[rowOut + px] = this.huToGray(hu);
        }
      }
    } else if (plane === 'pano' && this.panoCache) {
      const pc = this.panoCache;
      for (let py = 0; py < imgH; py++) {
        const sy = Math.min(pc.height - 1, Math.floor((py / imgH) * pc.height));
        const srcRow = sy * pc.width;
        const dstRow = py * imgW;
        for (let px = 0; px < imgW; px++) {
          const sx = Math.min(pc.width - 1, Math.floor((px / imgW) * pc.width));
          gray[dstRow + px] = this.huToGray(pc.hu[srcRow + sx]);
        }
      }
    }

    if (this.state.sharpen && !this.isInteracting) {
      const sharp = new Uint8Array(gray.length);
      sharp.set(gray);
      for (let y = 1; y < imgH - 1; y++) {
        const r = y * imgW;
        for (let x = 1; x < imgW - 1; x++) {
          const i = r + x;
          const center = gray[i];
          const blur4 = (gray[i - 1] + gray[i + 1] + gray[i - imgW] + gray[i + imgW]) * 0.25;
          const val = center + (center - blur4) * 0.85;
          sharp[i] = val < 0 ? 0 : val > 255 ? 255 : val | 0;
        }
      }
      return sharp;
    }

    return gray;
  }

  getPlaneAspect(plane) {
    if (!this.volume) return { imgW: 256, imgH: 256, physW: 160, physH: 160 };
    const { nx, ny, nz, meta } = this.volume;
    const sp = meta.spacingMm || [0.675, 0.675, 0.675];
    if (plane === 'axial') {
      return { imgW: nx, imgH: ny, physW: nx * sp[0], physH: ny * sp[1] };
    }
    if (plane === 'coronal') {
      const span = Math.max(nx, ny);
      return { imgW: span, imgH: nz, physW: span * sp[0], physH: nz * sp[2] };
    }
    if (plane === 'sagittal') {
      const span = Math.max(nx, ny);
      return { imgW: span, imgH: nz, physW: span * sp[1], physH: nz * sp[2] };
    }
    const lenMm = (this.panoCache?.totalLen || nx * 1.35) * sp[0];
    const panoH = this.panoCache?.height || Math.max(16, Math.round((PANO_Z_MAX - PANO_Z_MIN) * nz));
    return { imgW: 420, imgH: panoH, physW: lenMm, physH: panoH * sp[2] };
  }

  drawPane(plane) {
    const canvas = this.canvases[plane];
    if (!canvas || !this.volume) return;
    const box = canvas.parentElement;
    if (!box || box.clientWidth < 16 || box.clientHeight < 16) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cssW = box.clientWidth;
    const cssH = box.clientHeight;
    const targetW = Math.round(cssW * dpr);
    const targetH = Math.round(cssH * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#020612';
    ctx.fillRect(0, 0, cssW, cssH);

    const { imgW, imgH, physW, physH } = this.getPlaneAspect(plane);
    const paneView = this.state.panes[plane];
    const baseScale = Math.min((cssW - 16) / physW, (cssH - 16) / physH);
    const drawW = physW * baseScale * paneView.zoom;
    const drawH = physH * baseScale * paneView.zoom;
    const drawX = (cssW - drawW) * 0.5 + paneView.panX;
    const drawY = (cssH - drawH) * 0.5 + paneView.panY;

    this.viewGeometry[plane] = { cssW, cssH, drawX, drawY, drawW, drawH, physW, physH, imgW, imgH };

    // Rasterize volume slice using reusable offscreen canvas per plane (60 FPS drag without GC churn)
    let off = this.offCanvases[plane];
    if (!off) {
      off = document.createElement('canvas');
      this.offCanvases[plane] = off;
    }
    if (off.width !== imgW || off.height !== imgH) {
      off.width = imgW;
      off.height = imgH;
    }
    const offCtx = off.getContext('2d');
    const imgData = offCtx.createImageData(imgW, imgH);
    const gray = this.renderSlicePixels(plane, imgW, imgH);
    const buf32 = new Uint32Array(imgData.data.buffer);
    for (let i = 0; i < gray.length; i++) {
      const g = gray[i];
      buf32[i] = (255 << 24) | (g << 16) | (g << 8) | g;
    }
    offCtx.putImageData(imgData, 0, 0);

    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(off, drawX, drawY, drawW, drawH);
    ctx.restore();

    this.drawPaneOverlays(ctx, plane, this.viewGeometry[plane]);
    this.updatePaneLabels(plane);
  }

  normToScreen(plane, u, v, geom) {
    return {
      sx: geom.drawX + u * geom.drawW,
      sy: geom.drawY + v * geom.drawH
    };
  }

  screenToNorm(plane, sx, sy) {
    const geom = this.viewGeometry[plane];
    if (!geom || !geom.drawW || !geom.drawH) return { u: 0.5, v: 0.5 };
    return {
      u: clamp((sx - geom.drawX) / geom.drawW, 0, 1),
      v: clamp((sy - geom.drawY) / geom.drawH, 0, 1)
    };
  }

  projectVoxelToPlaneNorm(plane, vx, vy, vz) {
    const { nx, ny, nz } = this.volume;
    const cx = this.state.cx * (nx - 1);
    const cy = this.state.cy * (ny - 1);
    const rad = (this.state.thetaDeg * Math.PI) / 180;
    const cosT = Math.cos(rad);
    const sinT = Math.sin(rad);
    const span = Math.max(nx, ny);

    if (plane === 'axial') {
      return { u: vx / Math.max(1, nx - 1), v: vy / Math.max(1, ny - 1), distVox: Math.abs(vz - this.state.cz * (nz - 1)) };
    }
    if (plane === 'coronal') {
      const dx = vx - cx;
      const dy = vy - cy;
      const uRot = dx * cosT + dy * sinT;
      const dRot = Math.abs(-dx * sinT + dy * cosT);
      return {
        u: clamp(uRot / span + 0.5, 0, 1),
        v: clamp(1 - vz / Math.max(1, nz - 1), 0, 1),
        distVox: dRot
      };
    }
    if (plane === 'sagittal') {
      const dx = vx - cx;
      const dy = vy - cy;
      const vRot = -dx * sinT + dy * cosT;
      const dRot = Math.abs(dx * cosT + dy * sinT);
      return {
        u: clamp(vRot / span + 0.5, 0, 1),
        v: clamp(1 - vz / Math.max(1, nz - 1), 0, 1),
        distVox: dRot
      };
    }
    const match = this.findClosestArchSample(vx, vy);
    const zMinVox = this.panoCache?.zMinVox ?? 0;
    const zMaxVox = this.panoCache?.zMaxVox ?? (nz - 1);
    return {
      u: match.frac,
      v: clamp((zMaxVox - vz) / Math.max(1, zMaxVox - zMinVox), 0, 1),
      distVox: match.dist
    };
  }

  drawPaneOverlays(ctx, plane, geom) {
    const { nx, ny, nz, meta } = this.volume;
    const sp = meta.spacingMm || [0.675, 0.675, 0.675];
    const cxVox = this.state.cx * (nx - 1);
    const cyVox = this.state.cy * (ny - 1);
    const czVox = this.state.cz * (nz - 1);
    const rad = (this.state.thetaDeg * Math.PI) / 180;
    const cosT = Math.cos(rad);
    const sinT = Math.sin(rad);

    // 1. NNT-Style Dental Arch Curve, Twin Orange Focal-Trough Corridor & Draggable Square Nodes on Axial
    if (plane === 'axial' && (this.state.showArch || this.state.drawingNewArch) && this.panoCache) {
      ctx.save();
      const samples = this.panoCache.samples;
      const drawPoly = (pts, stroke, lw, dash = []) => {
        if (!pts || pts.length < 2) return;
        ctx.strokeStyle = stroke;
        ctx.lineWidth = lw;
        ctx.setLineDash(dash);
        ctx.beginPath();
        pts.forEach((pt, idx) => {
          const sx = geom.drawX + (pt.x / Math.max(1, nx - 1)) * geom.drawW;
          const sy = geom.drawY + (pt.y / Math.max(1, ny - 1)) * geom.drawH;
          if (idx === 0) ctx.moveTo(sx, sy);
          else ctx.lineTo(sx, sy);
        });
        ctx.stroke();
        ctx.setLineDash([]);
      };

      // Outer & inner focal-trough boundaries (± panoThicknessMm / 2)
      drawPoly(this.panoCache.outerTrough, 'rgba(245, 158, 11, 0.80)', 1.2);
      drawPoly(this.panoCache.innerTrough, 'rgba(245, 158, 11, 0.72)', 1.2);

      // End-caps + thickness drag diamonds at the two posterior ends
      for (const endIdx of [0, samples.length - 1]) {
        const oPt = this.panoCache.outerTrough[endIdx];
        const iPt = this.panoCache.innerTrough[endIdx];
        if (!oPt || !iPt) continue;
        const ox = geom.drawX + (oPt.x / Math.max(1, nx - 1)) * geom.drawW;
        const oy = geom.drawY + (oPt.y / Math.max(1, ny - 1)) * geom.drawH;
        const ix = geom.drawX + (iPt.x / Math.max(1, nx - 1)) * geom.drawW;
        const iy = geom.drawY + (iPt.y / Math.max(1, ny - 1)) * geom.drawH;
        ctx.strokeStyle = 'rgba(245, 158, 11, 0.55)';
        ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(ix, iy); ctx.lineTo(ox, oy); ctx.stroke();
        // Diamond thickness handle on outer boundary end
        ctx.fillStyle = '#f59e0b';
        ctx.beginPath();
        ctx.moveTo(ox, oy - 4); ctx.lineTo(ox + 4, oy);
        ctx.lineTo(ox, oy + 4); ctx.lineTo(ox - 4, oy);
        ctx.closePath();
        ctx.fill();
      }

      // Bright green centerline spline
      drawPoly(samples, '#22c55e', 1.9);

      // Multislice perpendicular ticks synced along arch (center = RED, flanking = YELLOW)
      const msDescs = this.getMultisliceDescriptors();
      const halfT = this.panoCache.halfThickVox || 12;
      for (const d of msDescs) {
        const pt = d.sample;
        if (!pt) continue;
        const x1 = geom.drawX + ((pt.x - pt.nx * halfT) / Math.max(1, nx - 1)) * geom.drawW;
        const y1 = geom.drawY + ((pt.y - pt.ny * halfT) / Math.max(1, ny - 1)) * geom.drawH;
        const x2 = geom.drawX + ((pt.x + pt.nx * halfT) / Math.max(1, nx - 1)) * geom.drawW;
        const y2 = geom.drawY + ((pt.y + pt.ny * halfT) / Math.max(1, ny - 1)) * geom.drawH;
        ctx.strokeStyle = d.isCenter ? '#ef4444' : 'rgba(234, 179, 8, 0.86)';
        ctx.lineWidth = d.isCenter ? 2.1 : 1.3;
        ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
      }

      // Always-visible draggable orange square control nodes
      const ptsToDraw = this.state.drawingNewArch ? this.state.draftArchPts : this.state.archCurve;
      if (this.state.drawingNewArch && ptsToDraw.length >= 2) {
        ctx.strokeStyle = '#fbbf24';
        ctx.lineWidth = 1.6;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ptsToDraw.forEach(([ax, ay], i) => {
          const hp = this.normToScreen('axial', ax, ay, geom);
          if (i === 0) ctx.moveTo(hp.sx, hp.sy);
          else ctx.lineTo(hp.sx, hp.sy);
        });
        ctx.stroke();
        ctx.setLineDash([]);
      }
      ptsToDraw.forEach(([ax, ay], idx) => {
        const hs = this.normToScreen('axial', ax, ay, geom);
        const isHot = idx === this.hoveredArchNode || (this.dragState?.mode === 'arch' && this.dragState.archIdx === idx);
        const size = isHot ? 9 : 7;
        ctx.fillStyle = isHot ? '#fbbf24' : '#f59e0b';
        ctx.strokeStyle = isHot ? '#ffffff' : '#020617';
        ctx.lineWidth = 1.4;
        ctx.fillRect(hs.sx - size * 0.5, hs.sy - size * 0.5, size, size);
        ctx.strokeRect(hs.sx - size * 0.5, hs.sy - size * 0.5, size, size);
      });
      ctx.restore();
    }

    // 2. Synchronized Crosshairs
    if (this.state.showCrosshairs) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, geom.cssW, geom.cssH);
      ctx.clip();

      if (plane === 'axial') {
        const cPt = this.normToScreen('axial', this.state.cx, this.state.cy, geom);
        const len = Math.max(geom.cssW, geom.cssH) * 1.5;
        // Coronal plane line (Green) along rotated X
        ctx.strokeStyle = 'rgba(34, 197, 94, 0.86)';
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        ctx.moveTo(cPt.sx - cosT * len, cPt.sy - sinT * len);
        ctx.lineTo(cPt.sx + cosT * len, cPt.sy + sinT * len);
        ctx.stroke();

        // Sagittal plane line (Amber) along rotated Y
        ctx.strokeStyle = 'rgba(245, 158, 11, 0.88)';
        ctx.beginPath();
        ctx.moveTo(cPt.sx + sinT * len, cPt.sy - cosT * len);
        ctx.lineTo(cPt.sx - sinT * len, cPt.sy + cosT * len);
        ctx.stroke();

        // Central clear circle + rotation handle
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.72)';
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        ctx.arc(cPt.sx, cPt.sy, 14, 0, Math.PI * 2);
        ctx.stroke();

        const handleDist = Math.min(geom.drawW, geom.drawH) * 0.24;
        const hx = cPt.sx + cosT * handleDist;
        const hy = cPt.sy + sinT * handleDist;
        ctx.fillStyle = '#22c55e';
        ctx.beginPath();
        ctx.arc(hx, hy, 4.5, 0, Math.PI * 2);
        ctx.fill();
      } else if (plane === 'coronal') {
        const yZ = geom.drawY + (1 - this.state.cz) * geom.drawH;
        const xMid = geom.drawX + 0.5 * geom.drawW;
        // Axial line (Cyan)
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.86)';
        ctx.lineWidth = 1.25;
        ctx.beginPath(); ctx.moveTo(0, yZ); ctx.lineTo(geom.cssW, yZ); ctx.stroke();
        // Sagittal line (Amber)
        ctx.strokeStyle = 'rgba(245, 158, 11, 0.88)';
        ctx.beginPath(); ctx.moveTo(xMid, 0); ctx.lineTo(xMid, geom.cssH); ctx.stroke();
      } else if (plane === 'sagittal') {
        const yZ = geom.drawY + (1 - this.state.cz) * geom.drawH;
        const xMid = geom.drawX + 0.5 * geom.drawW;
        // Axial line (Cyan)
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.86)';
        ctx.lineWidth = 1.25;
        ctx.beginPath(); ctx.moveTo(0, yZ); ctx.lineTo(geom.cssW, yZ); ctx.stroke();
        // Coronal line (Green)
        ctx.strokeStyle = 'rgba(34, 197, 94, 0.86)';
        ctx.beginPath(); ctx.moveTo(xMid, 0); ctx.lineTo(xMid, geom.cssH); ctx.stroke();
      } else if (plane === 'pano' && this.panoCache) {
        const match = this.findClosestArchSample(cxVox, cyVox);
        const zMinVox = this.panoCache.zMinVox;
        const zMaxVox = this.panoCache.zMaxVox;
        const xP = geom.drawX + match.frac * geom.drawW;
        const yZ = geom.drawY + clamp((zMaxVox - czVox) / Math.max(1, zMaxVox - zMinVox), 0, 1) * geom.drawH;
        ctx.strokeStyle = 'rgba(34, 197, 94, 0.85)';
        ctx.lineWidth = 1.25;
        ctx.beginPath(); ctx.moveTo(0, yZ); ctx.lineTo(geom.cssW, yZ); ctx.stroke();

        // Multislice guide lines: yellow neighbors + red center
        const msDescs = this.getMultisliceDescriptors();
        const tLen = Math.max(1e-5, this.panoCache.totalLen);
        for (const d of msDescs) {
          if (d.outOfRange) continue;
          const xm = geom.drawX + clamp(d.s / tLen, 0, 1) * geom.drawW;
          ctx.strokeStyle = d.isCenter ? 'rgba(239, 68, 68, 0.94)' : 'rgba(234, 179, 8, 0.72)';
          ctx.lineWidth = d.isCenter ? 1.55 : 1.05;
          ctx.beginPath(); ctx.moveTo(xm, 0); ctx.lineTo(xm, geom.cssH); ctx.stroke();
        }

        const arcOffsetMm = ((this.panoCache.samples[match.col]?.s || 0) - this.panoCache.totalLen * 0.5) * sp[0];
        ctx.font = '700 11px JetBrains Mono, monospace';
        ctx.fillStyle = '#ef4444';
        ctx.textAlign = 'left';
        ctx.fillText(`${arcOffsetMm.toFixed(1)} mm`, Math.min(geom.cssW - 60, xP + 5), 14);
      }
      ctx.restore();
    }

    // 3. 3D IAN Nerve Canal Markers (projected with 2mm proximity halo)
    if (this.state.nervePoints.length) {
      ctx.save();
      const proj = this.state.nervePoints.map((np) => {
        const vx = np.xMm / sp[0];
        const vy = np.yMm / sp[1];
        const vz = np.zMm / sp[2];
        const pNorm = this.projectVoxelToPlaneNorm(plane, vx, vy, vz);
        const sPt = this.normToScreen(plane, pNorm.u, pNorm.v, geom);
        return { ...sPt, distMm: pNorm.distVox * sp[0] };
      });
      ctx.strokeStyle = 'rgba(249, 115, 22, 0.72)';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      proj.forEach((p, idx) => (idx === 0 ? ctx.moveTo(p.sx, p.sy) : ctx.lineTo(p.sx, p.sy)));
      ctx.stroke();

      for (const p of proj) {
        const near = p.distMm <= 4.5 || plane === 'pano';
        ctx.fillStyle = near ? '#fb923c' : 'rgba(251, 146, 60, 0.35)';
        ctx.beginPath();
        ctx.arc(p.sx, p.sy, near ? 4.2 : 2.5, 0, Math.PI * 2);
        ctx.fill();
        if (near) {
          ctx.strokeStyle = 'rgba(251, 146, 60, 0.45)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.arc(p.sx, p.sy, (2.0 / geom.physW) * geom.drawW + 4, 0, Math.PI * 2);
          ctx.stroke();
        }
      }
      ctx.restore();
    }

    // 4. Calibrated mm Rulers & Angle Measurements
    ctx.save();
    ctx.font = '700 11px JetBrains Mono, monospace';
    for (const r of this.state.rulers[plane] || []) {
      const a = this.normToScreen(plane, r.u1, r.v1, geom);
      const b = this.normToScreen(plane, r.u2, r.v2, geom);
      const distMm = Math.hypot((r.u2 - r.u1) * geom.physW, (r.v2 - r.v1) * geom.physH);
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 1.8;
      ctx.beginPath(); ctx.moveTo(a.sx, a.sy); ctx.lineTo(b.sx, b.sy); ctx.stroke();
      for (const end of [a, b]) {
        ctx.fillStyle = '#38bdf8';
        ctx.beginPath(); ctx.arc(end.sx, end.sy, 3.5, 0, Math.PI * 2); ctx.fill();
      }
      const mx = (a.sx + b.sx) * 0.5 + 6;
      const my = (a.sy + b.sy) * 0.5 - 6;
      const txt = `${distMm.toFixed(1)} mm`;
      const tw = ctx.measureText(txt).width + 8;
      ctx.fillStyle = 'rgba(2, 6, 23, 0.82)';
      ctx.fillRect(mx - 4, my - 11, tw, 15);
      ctx.fillStyle = '#7dd3fc';
      ctx.fillText(txt, mx, my);
    }

    for (const ang of this.state.angles[plane] || []) {
      const p0 = this.normToScreen(plane, ang.pts[0].u, ang.pts[0].v, geom);
      const p1 = this.normToScreen(plane, ang.pts[1].u, ang.pts[1].v, geom);
      const p2 = this.normToScreen(plane, ang.pts[2].u, ang.pts[2].v, geom);
      ctx.strokeStyle = '#facc15';
      ctx.lineWidth = 1.8;
      ctx.beginPath(); ctx.moveTo(p0.sx, p0.sy); ctx.lineTo(p1.sx, p1.sy); ctx.lineTo(p2.sx, p2.sy); ctx.stroke();
      const v1x = (ang.pts[0].u - ang.pts[1].u) * geom.physW;
      const v1y = (ang.pts[0].v - ang.pts[1].v) * geom.physH;
      const v2x = (ang.pts[2].u - ang.pts[1].u) * geom.physW;
      const v2y = (ang.pts[2].v - ang.pts[1].v) * geom.physH;
      const cosA = clamp((v1x * v2x + v1y * v2y) / Math.max(1e-6, Math.hypot(v1x, v1y) * Math.hypot(v2x, v2y)), -1, 1);
      const deg = (Math.acos(cosA) * 180) / Math.PI;
      const txt = `${deg.toFixed(1)}°`;
      ctx.fillStyle = 'rgba(2, 6, 23, 0.85)';
      ctx.fillRect(p1.sx + 6, p1.sy - 13, 50, 15);
      ctx.fillStyle = '#fde047';
      ctx.fillText(txt, p1.sx + 9, p1.sy - 2);
    }

    if (this.state.pendingPts && this.state.pendingPts.plane === plane) {
      const pts = this.state.pendingPts.pts.map((pt) => this.normToScreen(plane, pt.u, pt.v, geom));
      ctx.strokeStyle = '#facc15';
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      pts.forEach((p, idx) => (idx === 0 ? ctx.moveTo(p.sx, p.sy) : ctx.lineTo(p.sx, p.sy)));
      ctx.stroke();
      ctx.setLineDash([]);
      for (const p of pts) {
        ctx.fillStyle = '#facc15';
        ctx.beginPath(); ctx.arc(p.sx, p.sy, 4, 0, Math.PI * 2); ctx.fill();
      }
    }
    ctx.restore();

    // 5. Anatomical Orientation Markers (R/L/A/P/S/I)
    ctx.save();
    ctx.font = '700 11px Inter, system-ui, sans-serif';
    ctx.fillStyle = 'rgba(226, 232, 240, 0.88)';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const labels = plane === 'axial'
      ? { top: 'A', bottom: 'P', left: 'R', right: 'L' }
      : plane === 'coronal'
        ? { top: 'S', bottom: 'I', left: 'R', right: 'L' }
        : plane === 'sagittal'
          ? { top: 'S', bottom: 'I', left: 'A', right: 'P' }
          : { top: 'S', bottom: 'I', left: 'R (Phải)', right: 'L (Trái)' };
    ctx.fillText(labels.top, geom.cssW * 0.5, 11);
    ctx.fillText(labels.bottom, geom.cssW * 0.5, geom.cssH - 11);
    ctx.textAlign = 'left';
    ctx.fillText(labels.left, 8, geom.cssH * 0.5);
    ctx.textAlign = 'right';
    ctx.fillText(labels.right, geom.cssW - 8, geom.cssH * 0.5);

    // 6. Calibrated Physical Scale Bar (10mm / 20mm)
    const pxPerMm = geom.drawW / Math.max(1, geom.physW);
    const barMm = pxPerMm * 20 <= 86 ? 20 : 10;
    const barPx = barMm * pxPerMm;
    const bx = geom.cssW - barPx - 12;
    const by = geom.cssH - 14;
    ctx.strokeStyle = 'rgba(248, 250, 252, 0.85)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(bx, by - 4); ctx.lineTo(bx, by);
    ctx.lineTo(bx + barPx, by);
    ctx.lineTo(bx + barPx, by - 4);
    ctx.stroke();
    ctx.font = '600 10px JetBrains Mono, monospace';
    ctx.fillStyle = 'rgba(226, 232, 240, 0.88)';
    ctx.textAlign = 'center';
    ctx.fillText(`${barMm} mm`, bx + barPx * 0.5, by - 8);
    ctx.restore();
  }

  updatePaneLabels(plane) {
    if (!this.volume) return;
    const { nx, ny, nz, meta } = this.volume;
    const sp = meta.spacingMm || [0.675, 0.675, 0.675];
    const lbl = document.getElementById(`${this.uid}-lbl-${plane}`);
    const slider = this.rootEl.querySelector(`input[data-slice-slider="${plane}"]`);
    const modeTag = this.state.slabMode === 'mpr' ? `MPR` : `${this.state.slabMode.toUpperCase()} ${this.state.slabMm}mm`;

    if (plane === 'axial') {
      const idx = Math.round(this.state.cz * (nz - 1)) + 1;
      const mm = ((this.state.cz - 0.5) * nz * sp[2]).toFixed(1);
      if (lbl) lbl.textContent = `Z: ${mm > 0 ? '+' : ''}${mm} mm (${idx}/${nz}) • ${modeTag}`;
      if (slider && document.activeElement !== slider) slider.value = String(this.state.cz);
    } else if (plane === 'coronal') {
      const idx = Math.round(this.state.cy * (ny - 1)) + 1;
      const mm = ((this.state.cy - 0.5) * ny * sp[1]).toFixed(1);
      if (lbl) lbl.textContent = `Y: ${mm > 0 ? '+' : ''}${mm} mm (${idx}/${ny}) • ${modeTag}`;
      if (slider && document.activeElement !== slider) slider.value = String(this.state.cy);
    } else if (plane === 'sagittal') {
      const idx = Math.round(this.state.cx * (nx - 1)) + 1;
      const mm = ((this.state.cx - 0.5) * nx * sp[0]).toFixed(1);
      if (lbl) lbl.textContent = `X: ${mm > 0 ? '+' : ''}${mm} mm (${idx}/${nx}) • ${modeTag}`;
      if (slider && document.activeElement !== slider) slider.value = String(this.state.cx);
    } else if (plane === 'pano') {
      if (lbl) lbl.textContent = `Dày lớp ${this.state.panoThicknessMm} mm • Đường cung ${Math.round((this.panoCache?.totalLen || 0) * sp[0])} mm`;
      if (slider && document.activeElement !== slider) slider.value = String(clamp((this.state.panoThicknessMm - 2) / 34, 0, 1));
    } else if (plane === 'multislice') {
      const cxVox = this.state.cx * (nx - 1);
      const cyVox = this.state.cy * (ny - 1);
      const match = this.findClosestArchSample(cxVox, cyVox);
      const arcOffsetMm = ((this.panoCache?.samples[match.col]?.s || 0) - (this.panoCache?.totalLen || 0) * 0.5) * sp[0];
      if (lbl) lbl.textContent = `${arcOffsetMm >= 0 ? '+' : ''}${arcOffsetMm.toFixed(1)} mm • ${this.state.multisliceCount}×${this.state.multisliceStepMm}mm`;
      if (slider && document.activeElement !== slider) slider.value = String(clamp(match.frac, 0, 1));
    }
  }

  sampleArchAtArcLen(targetS) {
    const cache = this.panoCache;
    if (!cache?.samples?.length) return null;
    const samples = cache.samples;
    const totalLen = cache.totalLen || 1;
    const s = clamp(targetS, 0, totalLen);
    let lo = 0;
    let hi = samples.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (samples[mid].s <= s) lo = mid;
      else hi = mid;
    }
    const a = samples[lo];
    const b = samples[hi];
    const span = Math.max(1e-6, b.s - a.s);
    const t = clamp((s - a.s) / span, 0, 1);
    let nx = a.nx + (b.nx - a.nx) * t;
    let ny = a.ny + (b.ny - a.ny) * t;
    const mag = Math.hypot(nx, ny) || 1;
    nx /= mag;
    ny /= mag;
    let tx = a.tx + (b.tx - a.tx) * t;
    let ty = a.ty + (b.ty - a.ty) * t;
    const tMag = Math.hypot(tx, ty) || 1;
    tx /= tMag;
    ty /= tMag;
    return {
      x: a.x + (b.x - a.x) * t,
      y: a.y + (b.y - a.y) * t,
      nx,
      ny,
      tx,
      ty,
      s
    };
  }

  getMultisliceDescriptors() {
    const cache = this.panoCache;
    if (!this.volume || !cache?.samples?.length) return [];
    const { nx, ny, meta } = this.volume;
    const spXY = (meta.spacingMm || [0.675])[0] || 0.675;
    const cxVox = this.state.cx * (nx - 1);
    const cyVox = this.state.cy * (ny - 1);
    const match = this.findClosestArchSample(cxVox, cyVox);
    const centerS = cache.samples[match.col]?.s ?? cache.totalLen * 0.5;
    const count = clamp(Number(this.state.multisliceCount) || 3, 1, 7);
    const half = Math.floor(count / 2);
    const stepMm = Number(this.state.multisliceStepMm) || 2;
    const stepVox = stepMm / spXY;
    const out = [];
    for (let k = 0; k < count; k++) {
      const m = k - half;
      const offsetMm = m * stepMm;
      const targetS = centerS + m * stepVox;
      const outOfRange = targetS < 0 || targetS > cache.totalLen;
      out.push({
        slotIdx: k,
        m,
        isCenter: m === 0,
        offsetMm,
        s: targetS,
        outOfRange,
        sample: this.sampleArchAtArcLen(targetS)
      });
    }
    return out;
  }

  drawMultislicePane() {
    const canvas = this.canvases.multislice;
    if (!canvas || !this.volume) return;
    const box = canvas.parentElement;
    if (!box || box.clientWidth < 16 || box.clientHeight < 16) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cssW = box.clientWidth;
    const cssH = box.clientHeight;
    const targetW = Math.round(cssW * dpr);
    const targetH = Math.round(cssH * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#020612';
    ctx.fillRect(0, 0, cssW, cssH);

    const { nz, meta } = this.volume;
    const sp = meta.spacingMm || [0.675, 0.675, 0.675];
    const spXY = sp[0] || 0.675;
    const spZ = sp[2] || 0.675;
    const zMinVox = this.panoCache?.zMinVox ?? Math.round(nz * 0.06);
    const zMaxVox = this.panoCache?.zMaxVox ?? Math.round(nz * 0.88);
    const zSpanVox = Math.max(8, zMaxVox - zMinVox);
    const physW = Math.max(24, Math.min(44, this.state.panoThicknessMm + 8));
    const physH = zSpanVox * spZ;
    const halfWidthVox = (physW * 0.5) / spXY;

    const descs = this.getMultisliceDescriptors();
    const count = Math.max(1, descs.length);
    const paneView = this.state.panes.multislice || { zoom: 1, panX: 0, panY: 0 };
    const padX = 8;
    const topPad = 18;
    const botPad = 16;
    const gap = count >= 5 ? 4 : 6;
    const availW = Math.max(60, cssW - padX * 2 - gap * (count - 1));
    const availH = Math.max(40, cssH - topPad - botPad);
    const baseScale = Math.min(availH / physH, (availW / count) / physW);
    const stripW = physW * baseScale * paneView.zoom;
    const stripH = physH * baseScale * paneView.zoom;
    const slotStride = Math.max(stripW + gap, availW / count + gap * 0.5);
    const groupW = stripW + (count - 1) * slotStride;
    const startX = (cssW - groupW) * 0.5 + paneView.panX;
    const startY = topPad + (availH - stripH) * 0.5 + paneView.panY;

    const imgW = 72;
    const imgH = clamp(Math.round(zSpanVox), 48, 260);
    if (!this.msOffCanvas) this.msOffCanvas = document.createElement('canvas');
    const off = this.msOffCanvas;
    if (off.width !== imgW || off.height !== imgH) {
      off.width = imgW;
      off.height = imgH;
    }
    const offCtx = off.getContext('2d');
    const imgData = offCtx.createImageData(imgW, imgH);
    const buf32 = new Uint32Array(imgData.data.buffer);
    const gray = new Uint8Array(imgW * imgH);
    const slab = this.getSlabLoopParams(spXY);

    this.multisliceSlots = [];
    this.viewGeometry.multislice = {
      cssW, cssH, physW, physH, zMinVox, zMaxVox, halfWidthVox,
      drawX: startX, drawY: startY, drawW: groupW, drawH: stripH
    };

    const czVox = this.state.cz * (nz - 1);
    const zFrac = clamp((zMaxVox - czVox) / Math.max(1, zMaxVox - zMinVox), 0, 1);

    descs.forEach((d, idx) => {
      const sx = startX + idx * slotStride;
      const sy = startY;
      this.multisliceSlots.push({
        slotIdx: idx,
        x: sx,
        y: sy,
        w: stripW,
        h: stripH,
        physW,
        physH,
        zMinVox,
        zMaxVox,
        halfWidthVox,
        desc: d
      });

      if (!d.sample) return;
      const pt = d.sample;

      for (let py = 0; py < imgH; py++) {
        const vz = zMaxVox - (py / Math.max(1, imgH - 1)) * zSpanVox;
        const rowOff = py * imgW;
        for (let px = 0; px < imgW; px++) {
          const tB = (px / Math.max(1, imgW - 1)) * 2 - 1; // -1 (Buccal/Outer) -> +1 (Lingual/Inner)
          const offN = -tB * halfWidthVox;
          const bx = pt.x + offN * pt.nx;
          const by = pt.y + offN * pt.ny;
          let hu;
          if (slab.count === 1) {
            hu = this.sampleVoxel(bx, by, vz);
          } else {
            let acc = slab.mode === 'mip' ? -1500 : slab.mode === 'minip' ? 4500 : 0;
            let cnt = 0;
            for (let s = 0; s < slab.count; s++) {
              const ds = -slab.halfVox + (2 * slab.halfVox * s) / (slab.count - 1);
              const v = this.sampleVoxel(bx + ds * pt.tx, by + ds * pt.ty, vz);
              if (slab.mode === 'mip') { if (v > acc) acc = v; }
              else if (slab.mode === 'minip') { if (v < acc) acc = v; }
              else acc += v;
              cnt++;
            }
            hu = cnt ? (slab.mode === 'avg' ? acc / cnt : acc) : -1000;
          }
          gray[rowOff + px] = this.huToGray(hu);
        }
      }

      if (this.state.sharpen) {
        const sharp = new Uint8Array(gray);
        for (let py = 1; py < imgH - 1; py++) {
          for (let px = 1; px < imgW - 1; px++) {
            const i = py * imgW + px;
            const blur4 = (gray[i - 1] + gray[i + 1] + gray[i - imgW] + gray[i + imgW]) * 0.25;
            const val = gray[i] + (gray[i] - blur4) * 0.85;
            sharp[i] = val < 0 ? 0 : val > 255 ? 255 : val | 0;
          }
        }
        gray.set(sharp);
      }

      for (let i = 0; i < gray.length; i++) {
        const g = gray[i];
        buf32[i] = (255 << 24) | (g << 16) | (g << 8) | g;
      }
      offCtx.putImageData(imgData, 0, 0);

      ctx.save();
      ctx.beginPath();
      ctx.rect(sx, sy, stripW, stripH);
      ctx.clip();
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(off, sx, sy, stripW, stripH);

      if (this.state.showCrosshairs) {
        // Horizontal GREEN Axial slice indicator
        const yZ = sy + zFrac * stripH;
        ctx.strokeStyle = 'rgba(34, 197, 94, 0.9)';
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        ctx.moveTo(sx, yZ);
        ctx.lineTo(sx + stripW, yZ);
        ctx.stroke();

        // Vertical Centerline (RED for center slice, YELLOW dashed for adjacent slices)
        const xMid = sx + stripW * 0.5;
        ctx.strokeStyle = d.isCenter ? 'rgba(239, 68, 68, 0.95)' : 'rgba(234, 179, 8, 0.82)';
        ctx.lineWidth = d.isCenter ? 1.4 : 1.05;
        if (!d.isCenter) ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.moveTo(xMid, sy);
        ctx.lineTo(xMid, sy + stripH);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      // Project IAN nerve markers intersecting this strip
      for (const np of this.state.nervePoints) {
        const vx = np.xMm / spXY;
        const vy = np.yMm / spXY;
        const vz = np.zMm / spZ;
        const dx = vx - pt.x;
        const dy = vy - pt.y;
        const distT = Math.abs(dx * pt.tx + dy * pt.ty) * spXY;
        if (distT <= 3.0) {
          const distN = dx * pt.nx + dy * pt.ny;
          const uN = clamp((-distN / halfWidthVox + 1) * 0.5, 0, 1);
          const vZ = clamp((zMaxVox - vz) / Math.max(1, zSpanVox), 0, 1);
          const nxPt = sx + uN * stripW;
          const nyPt = sy + vZ * stripH;
          ctx.fillStyle = '#fb923c';
          ctx.beginPath();
          ctx.arc(nxPt, nyPt, 3.8, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.restore();

      // Strip border + Offset header + B/L markers
      ctx.strokeStyle = d.isCenter ? 'rgba(239, 68, 68, 0.78)' : 'rgba(234, 179, 8, 0.36)';
      ctx.lineWidth = d.isCenter ? 1.5 : 1;
      ctx.strokeRect(sx, sy, stripW, stripH);

      ctx.font = d.isCenter ? '700 10.5px JetBrains Mono, monospace' : '600 10px JetBrains Mono, monospace';
      ctx.fillStyle = d.outOfRange ? '#64748b' : d.isCenter ? '#ef4444' : '#facc15';
      ctx.textAlign = 'center';
      ctx.fillText(`${d.offsetMm > 0 ? '+' : ''}${d.offsetMm.toFixed(1)}`, sx + stripW * 0.5, Math.max(12, sy - 5));

      ctx.font = '700 9px Inter, sans-serif';
      ctx.fillStyle = 'rgba(148, 163, 184, 0.85)';
      if (stripW >= 30) {
        ctx.textAlign = 'left';
        ctx.fillText('B', sx + 2, sy + stripH + 11);
        ctx.textAlign = 'right';
        ctx.fillText('L', sx + stripW - 2, sy + stripH + 11);
      } else {
        ctx.textAlign = 'center';
        ctx.fillText('B·L', sx + stripW * 0.5, sy + stripH + 11);
      }
    });

    // Rulers & angles attached to multislice slots
    ctx.save();
    ctx.font = '700 11px JetBrains Mono, monospace';
    for (const r of this.state.rulers.multislice || []) {
      const slot = this.multisliceSlots[clamp(r.slotIdx ?? 0, 0, this.multisliceSlots.length - 1)];
      if (!slot) continue;
      const ax = slot.x + r.u1 * slot.w;
      const ay = slot.y + r.v1 * slot.h;
      const bx = slot.x + r.u2 * slot.w;
      const by = slot.y + r.v2 * slot.h;
      const distMm = Math.hypot((r.u2 - r.u1) * slot.physW, (r.v2 - r.v1) * slot.physH);
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 1.8;
      ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke();
      for (const [ex, ey] of [[ax, ay], [bx, by]]) {
        ctx.fillStyle = '#38bdf8';
        ctx.beginPath(); ctx.arc(ex, ey, 3.2, 0, Math.PI * 2); ctx.fill();
      }
      const txt = `${distMm.toFixed(1)} mm`;
      const mx = (ax + bx) * 0.5 + 4;
      const my = (ay + by) * 0.5 - 4;
      const tw = ctx.measureText(txt).width + 6;
      ctx.fillStyle = 'rgba(2, 6, 23, 0.86)';
      ctx.fillRect(mx - 3, my - 10, tw, 13);
      ctx.fillStyle = '#7dd3fc';
      ctx.textAlign = 'left';
      ctx.fillText(txt, mx, my);
    }

    for (const ang of this.state.angles.multislice || []) {
      const slot = this.multisliceSlots[clamp(ang.slotIdx ?? 0, 0, this.multisliceSlots.length - 1)];
      if (!slot) continue;
      const pts = ang.pts.map((p) => ({ x: slot.x + p.u * slot.w, y: slot.y + p.v * slot.h }));
      ctx.strokeStyle = '#facc15';
      ctx.lineWidth = 1.8;
      ctx.beginPath(); ctx.moveTo(pts[0].x, pts[0].y); ctx.lineTo(pts[1].x, pts[1].y); ctx.lineTo(pts[2].x, pts[2].y); ctx.stroke();
      const v1x = (ang.pts[0].u - ang.pts[1].u) * slot.physW;
      const v1y = (ang.pts[0].v - ang.pts[1].v) * slot.physH;
      const v2x = (ang.pts[2].u - ang.pts[1].u) * slot.physW;
      const v2y = (ang.pts[2].v - ang.pts[1].v) * slot.physH;
      const cosA = clamp((v1x * v2x + v1y * v2y) / Math.max(1e-6, Math.hypot(v1x, v1y) * Math.hypot(v2x, v2y)), -1, 1);
      const deg = (Math.acos(cosA) * 180) / Math.PI;
      ctx.fillStyle = 'rgba(2, 6, 23, 0.85)';
      ctx.fillRect(pts[1].x + 5, pts[1].y - 12, 46, 14);
      ctx.fillStyle = '#fde047';
      ctx.textAlign = 'left';
      ctx.fillText(`${deg.toFixed(1)}°`, pts[1].x + 8, pts[1].y - 2);
    }

    if (this.state.pendingPts && this.state.pendingPts.plane === 'multislice') {
      const slot = this.multisliceSlots[clamp(this.state.pendingPts.slotIdx ?? 0, 0, this.multisliceSlots.length - 1)];
      if (slot) {
        const pts = this.state.pendingPts.pts.map((p) => ({ x: slot.x + p.u * slot.w, y: slot.y + p.v * slot.h }));
        ctx.strokeStyle = '#facc15';
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        pts.forEach((p, idx) => (idx === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
        ctx.stroke();
        ctx.setLineDash([]);
        pts.forEach((p) => {
          ctx.fillStyle = '#facc15';
          ctx.beginPath(); ctx.arc(p.x, p.y, 3.6, 0, Math.PI * 2); ctx.fill();
        });
      }
    }
    ctx.restore();

    // 10 mm calibration scale bar (bottom-right)
    const barPx = 10 * baseScale * paneView.zoom;
    if (barPx >= 8 && barPx <= cssW * 0.45) {
      const bx2 = cssW - 10;
      const bx1 = bx2 - barPx;
      const by = cssH - 8;
      ctx.save();
      ctx.strokeStyle = 'rgba(226, 232, 240, 0.86)';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(bx1, by - 4); ctx.lineTo(bx1, by);
      ctx.lineTo(bx2, by); ctx.lineTo(bx2, by - 4);
      ctx.stroke();
      ctx.font = '600 9.5px JetBrains Mono, monospace';
      ctx.fillStyle = 'rgba(226, 232, 240, 0.86)';
      ctx.textAlign = 'right';
      ctx.fillText('10 mm', bx2, by - 7);
      ctx.restore();
    }

    this.updatePaneLabels('multislice');
  }

  screenToMultislice(sx, sy) {
    if (!this.multisliceSlots.length) return { slotIdx: 0, slot: null, u: 0.5, v: 0.5 };
    let bestSlot = this.multisliceSlots[0];
    let bestDist = Infinity;
    for (const sl of this.multisliceSlots) {
      if (sx >= sl.x && sx <= sl.x + sl.w) {
        bestSlot = sl;
        bestDist = 0;
        break;
      }
      const dx = sx < sl.x ? sl.x - sx : sx - (sl.x + sl.w);
      if (dx < bestDist) {
        bestDist = dx;
        bestSlot = sl;
      }
    }
    return {
      slotIdx: bestSlot.slotIdx,
      slot: bestSlot,
      u: clamp((sx - bestSlot.x) / Math.max(1, bestSlot.w), 0, 1),
      v: clamp((sy - bestSlot.y) / Math.max(1, bestSlot.h), 0, 1)
    };
  }

  stepArchPosition(deltaMm) {
    if (!this.volume || !this.panoCache?.samples?.length) return;
    const { nx, ny, meta } = this.volume;
    const spXY = (meta.spacingMm || [0.675])[0] || 0.675;
    const match = this.findClosestArchSample(this.state.cx * (nx - 1), this.state.cy * (ny - 1));
    const curS = this.panoCache.samples[match.col]?.s ?? this.panoCache.totalLen * 0.5;
    const nextPt = this.sampleArchAtArcLen(curS + deltaMm / spXY);
    if (!nextPt) return;
    this.state.cx = clamp(nextPt.x / Math.max(1, nx - 1), 0, 1);
    this.state.cy = clamp(nextPt.y / Math.max(1, ny - 1), 0, 1);
    if (this.state.autoArchAngle) {
      const deg = clamp(Math.round((Math.atan2(nextPt.ty, nextPt.tx) * 180) / Math.PI), -90, 90);
      this.state.thetaDeg = deg;
      const thInp = document.getElementById(`${this.uid}-theta`);
      const thVal = document.getElementById(`${this.uid}-theta-val`);
      if (thInp) thInp.value = String(deg);
      if (thVal) thVal.textContent = `${deg}°`;
    }
    this.scheduleRender();
  }

  scheduleRender() {
    if (this.rafPending || this.disposed) return;
    this.rafPending = true;
    requestAnimationFrame(() => {
      this.rafPending = false;
      if (this.disposed || !this.volume) return;
      for (const plane of ['axial', 'multislice', 'coronal', 'sagittal', 'pano']) {
        const paneEl = this.rootEl.querySelector(`[data-cbct-pane="${plane}"]`);
        if (paneEl && !paneEl.hidden && getComputedStyle(paneEl).display !== 'none') {
          if (plane === 'multislice') this.drawMultislicePane();
          else this.drawPane(plane);
        }
      }
    });
  }

  applyCrosshairClick(plane, normU, normV, allowHandleDrag = false, slotIdx = null) {
    if (!this.volume) return;
    const { nx, ny, nz } = this.volume;

    if (plane === 'multislice') {
      const slot = this.multisliceSlots[clamp(slotIdx ?? Math.floor(this.multisliceSlots.length / 2), 0, Math.max(0, this.multisliceSlots.length - 1))];
      if (slot?.desc?.sample) {
        const pt = slot.desc.sample;
        const offN = -(normU * 2 - 1) * slot.halfWidthVox;
        const vx = pt.x + offN * pt.nx;
        const vy = pt.y + offN * pt.ny;
        const vz = clamp(slot.zMaxVox - normV * (slot.zMaxVox - slot.zMinVox), 0, nz - 1);
        this.state.cx = clamp(vx / Math.max(1, nx - 1), 0, 1);
        this.state.cy = clamp(vy / Math.max(1, ny - 1), 0, 1);
        this.state.cz = clamp(vz / Math.max(1, nz - 1), 0, 1);
        if (this.state.autoArchAngle) {
          const deg = clamp(Math.round((Math.atan2(pt.ty, pt.tx) * 180) / Math.PI), -90, 90);
          this.state.thetaDeg = deg;
          const thInp = document.getElementById(`${this.uid}-theta`);
          const thVal = document.getElementById(`${this.uid}-theta-val`);
          if (thInp) thInp.value = String(deg);
          if (thVal) thVal.textContent = `${deg}°`;
        }
      }
      this.scheduleRender();
      return;
    }

    if (plane === 'axial') {
      this.state.cx = clamp(normU, 0, 1);
      this.state.cy = clamp(normV, 0, 1);
    } else if (plane === 'coronal') {
      const rad = (this.state.thetaDeg * Math.PI) / 180;
      const span = Math.max(nx, ny);
      const uRot = (normU - 0.5) * span;
      const curX = this.state.cx * (nx - 1);
      const curY = this.state.cy * (ny - 1);
      this.state.cx = clamp((curX + uRot * Math.cos(rad)) / (nx - 1), 0, 1);
      this.state.cy = clamp((curY + uRot * Math.sin(rad)) / (ny - 1), 0, 1);
      this.state.cz = clamp(1 - normV, 0, 1);
    } else if (plane === 'sagittal') {
      const rad = (this.state.thetaDeg * Math.PI) / 180;
      const span = Math.max(nx, ny);
      const vRot = (normU - 0.5) * span;
      const curX = this.state.cx * (nx - 1);
      const curY = this.state.cy * (ny - 1);
      this.state.cx = clamp((curX - vRot * Math.sin(rad)) / (nx - 1), 0, 1);
      this.state.cy = clamp((curY + vRot * Math.cos(rad)) / (ny - 1), 0, 1);
      this.state.cz = clamp(1 - normV, 0, 1);
    } else if (plane === 'pano' && this.panoCache) {
      const samples = this.panoCache.samples;
      const idx = clamp(Math.round(normU * (samples.length - 1)), 0, samples.length - 1);
      const pt = samples[idx];
      const zMinVox = this.panoCache.zMinVox;
      const zMaxVox = this.panoCache.zMaxVox;
      const zVox = clamp(zMaxVox - normV * (zMaxVox - zMinVox), 0, nz - 1);
      this.state.cx = clamp(pt.x / Math.max(1, nx - 1), 0, 1);
      this.state.cy = clamp(pt.y / Math.max(1, ny - 1), 0, 1);
      this.state.cz = clamp(zVox / Math.max(1, nz - 1), 0, 1);
      if (this.state.autoArchAngle) {
        // Orient coronal/sagittal perpendicular/tangent to arch at this tooth position
        const deg = clamp(Math.round((Math.atan2(pt.ty, pt.tx) * 180) / Math.PI), -90, 90);
        this.state.thetaDeg = deg;
        const thInp = document.getElementById(`${this.uid}-theta`);
        const thVal = document.getElementById(`${this.uid}-theta-val`);
        if (thInp) thInp.value = String(deg);
        if (thVal) thVal.textContent = `${deg}°`;
      }
    }
    this.scheduleRender();
  }

  get3DCoordsAtPlaneNorm(plane, u, v, slotIdx = null) {
    const { nx, ny, nz, meta } = this.volume;
    const sp = meta.spacingMm || [0.675, 0.675, 0.675];
    let vx = this.state.cx * (nx - 1);
    let vy = this.state.cy * (ny - 1);
    let vz = this.state.cz * (nz - 1);
    const rad = (this.state.thetaDeg * Math.PI) / 180;
    const span = Math.max(nx, ny);

    if (plane === 'multislice') {
      const slot = this.multisliceSlots[clamp(slotIdx ?? Math.floor(this.multisliceSlots.length / 2), 0, Math.max(0, this.multisliceSlots.length - 1))];
      if (slot?.desc?.sample) {
        const pt = slot.desc.sample;
        const offN = -(u * 2 - 1) * slot.halfWidthVox;
        vx = pt.x + offN * pt.nx;
        vy = pt.y + offN * pt.ny;
        vz = clamp(slot.zMaxVox - v * (slot.zMaxVox - slot.zMinVox), 0, nz - 1);
      }
    } else if (plane === 'axial') {
      vx = u * (nx - 1);
      vy = v * (ny - 1);
    } else if (plane === 'coronal') {
      const uRot = (u - 0.5) * span;
      vx += uRot * Math.cos(rad);
      vy += uRot * Math.sin(rad);
      vz = (1 - v) * (nz - 1);
    } else if (plane === 'sagittal') {
      const vRot = (u - 0.5) * span;
      vx -= vRot * Math.sin(rad);
      vy += vRot * Math.cos(rad);
      vz = (1 - v) * (nz - 1);
    } else if (plane === 'pano' && this.panoCache) {
      const samples = this.panoCache.samples;
      const idx = clamp(Math.round(u * (samples.length - 1)), 0, samples.length - 1);
      vx = samples[idx].x;
      vy = samples[idx].y;
      vz = clamp(this.panoCache.zMaxVox - v * (this.panoCache.zMaxVox - this.panoCache.zMinVox), 0, nz - 1);
    }

    const hu = this.sampleVoxel(vx, vy, vz);
    return {
      vx, vy, vz,
      xMm: vx * sp[0],
      yMm: vy * sp[1],
      zMm: vz * sp[2],
      hu
    };
  }

  updateCursorReadout(plane, sx, sy) {
    if (!this.volume) return;
    const el = document.getElementById(`${this.uid}-cursor-readout`);
    if (!el) return;
    let info;
    if (plane === 'multislice') {
      const ms = this.screenToMultislice(sx, sy);
      info = this.get3DCoordsAtPlaneNorm('multislice', ms.u, ms.v, ms.slotIdx);
    } else {
      const { u, v } = this.screenToNorm(plane, sx, sy);
      info = this.get3DCoordsAtPlaneNorm(plane, u, v);
    }
    const { nx, ny, nz, meta } = this.volume;
    const sp = meta.spacingMm || [0.675, 0.675, 0.675];
    const relX = (info.xMm - nx * sp[0] * 0.5).toFixed(1);
    const relY = (info.yMm - ny * sp[1] * 0.5).toFixed(1);
    const relZ = (info.zMm - nz * sp[2] * 0.5).toFixed(1);
    const tissue = info.hu > 1650 ? 'Men răng / Kim loại'
      : info.hu > 700 ? 'Xương vỏ'
      : info.hu > 180 ? 'Xương xốp / Ngà'
      : info.hu > -150 ? 'Mô mềm'
      : 'Khí / Xoang';
    el.textContent = `X: ${relX}  Y: ${relY}  Z: ${relZ} mm  •  ${info.hu} HU (${tissue})  •  WL ${this.state.wl} / WW ${this.state.ww}`;
  }

  stepPlane(plane, deltaSlices) {
    if (!this.volume) return;
    const { nx, ny, nz } = this.volume;
    if (plane === 'axial') this.state.cz = clamp(this.state.cz + deltaSlices / nz, 0, 1);
    else if (plane === 'coronal') this.state.cy = clamp(this.state.cy + deltaSlices / ny, 0, 1);
    else if (plane === 'sagittal') this.state.cx = clamp(this.state.cx + deltaSlices / nx, 0, 1);
    else if (plane === 'multislice') {
      this.stepArchPosition(deltaSlices * (this.state.multisliceStepMm || 2));
      return;
    } else if (plane === 'pano') {
      this.state.panoThicknessMm = clamp(this.state.panoThicknessMm + deltaSlices * 2, 2, 36);
      const pSel = document.getElementById(`${this.uid}-pano-mm`);
      if (pSel) pSel.value = String(this.state.panoThicknessMm);
      this.rebuildPanoCache();
    }
    this.scheduleRender();
  }

  applyPreset(presetId) {
    const pr = CBCT_PRESETS.find((x) => x.id === presetId);
    if (!pr) return;
    this.state.presetId = pr.id;
    this.state.wl = pr.wl;
    this.state.ww = pr.ww;
    this.state.slabMode = pr.mode;
    this.state.slabMm = pr.slabMm;
    this.state.sharpen = pr.sharpen;
    this.rebuildLUT();
    this.syncControlsUI();
    this.scheduleRender();
  }

  resetPanZoom(onlyPlane = null) {
    const keys = onlyPlane ? [onlyPlane] : ['axial', 'multislice', 'coronal', 'sagittal', 'pano'];
    for (const k of keys) {
      this.state.panes[k] = { zoom: k === 'multislice' ? 1.0 : 1.08, panX: 0, panY: 0 };
    }
  }

  resetAll() {
    const m = this.volume?.meta || {};
    if (Array.isArray(m.defaultCenter)) {
      [this.state.cx, this.state.cy, this.state.cz] = m.defaultCenter;
    } else {
      this.state.cx = 0.48;
      this.state.cy = 0.195;
      this.state.cz = 0.355;
    }
    if (Array.isArray(m.archCurve)) {
      this.state.archCurve = m.archCurve.map((p) => [p[0], p[1]]);
    }
    this.state.thetaDeg = 0;
    this.state.invert = false;
    this.state.soloPane = null;
    this.state.drawingNewArch = false;
    this.state.draftArchPts = [];
    this.state.panoThicknessMm = 18;
    this.state.multisliceCount = 3;
    this.state.multisliceStepMm = 2;
    this.resetPanZoom();
    this.applyPreset('bone');
    this.rebuildPanoCache();
    this.syncControlsUI();
    this.scheduleRender();
  }

  resetDefaultArchOnly() {
    const m = this.volume?.meta || {};
    if (Array.isArray(m.archCurve) && m.archCurve.length >= 3) {
      this.state.archCurve = m.archCurve.map((p) => [p[0], p[1]]);
    } else {
      this.state.archCurve = [
        [0.140, 0.710], [0.188, 0.605], [0.258, 0.485], [0.335, 0.335],
        [0.478, 0.192], [0.618, 0.335], [0.682, 0.485], [0.748, 0.605], [0.796, 0.710]
      ];
    }
    this.state.drawingNewArch = false;
    this.state.draftArchPts = [];
    this.state.panoThicknessMm = 18;
    this.rebuildPanoCache(false);
    this.syncControlsUI();
    this.scheduleRender();
  }

  hitTestAxialArch(sx, sy) {
    const geom = this.viewGeometry.axial;
    if (!geom || !this.volume) return null;
    const { nx, ny } = this.volume;

    // 1. Control square nodes (highest hit priority)
    let bestIdx = -1;
    let bestDist = 14;
    this.state.archCurve.forEach(([ax, ay], idx) => {
      const hp = this.normToScreen('axial', ax, ay, geom);
      const d = Math.hypot(hp.sx - sx, hp.sy - sy);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = idx;
      }
    });
    if (bestIdx !== -1) return { kind: 'node', index: bestIdx };

    if (!this.panoCache) return null;
    const samples = this.panoCache.samples;

    // 2. End thickness diamonds
    for (const endIdx of [0, samples.length - 1]) {
      const oPt = this.panoCache.outerTrough[endIdx];
      if (!oPt) continue;
      const ox = geom.drawX + (oPt.x / Math.max(1, nx - 1)) * geom.drawW;
      const oy = geom.drawY + (oPt.y / Math.max(1, ny - 1)) * geom.drawH;
      if (Math.hypot(sx - ox, sy - oy) <= 12) {
        return { kind: 'trough', isHandle: true };
      }
    }

    // 3. Green centerline spline (for inserting new point on dblclick)
    let minLineD = 9;
    let bestS = -1;
    for (let i = 0; i < samples.length; i += 2) {
      const lx = geom.drawX + (samples[i].x / Math.max(1, nx - 1)) * geom.drawW;
      const ly = geom.drawY + (samples[i].y / Math.max(1, ny - 1)) * geom.drawH;
      const d = Math.hypot(sx - lx, sy - ly);
      if (d < minLineD) {
        minLineD = d;
        bestS = i;
      }
    }
    if (bestS !== -1) {
      const { u, v } = this.screenToNorm('axial', sx, sy);
      return { kind: 'centerline', sampleIdx: bestS, u, v };
    }

    // 4. Outer / inner focal-trough orange boundaries
    for (const arr of [this.panoCache.outerTrough, this.panoCache.innerTrough]) {
      for (let i = 0; i < arr.length; i += 4) {
        const tx = geom.drawX + (arr[i].x / Math.max(1, nx - 1)) * geom.drawW;
        const ty = geom.drawY + (arr[i].y / Math.max(1, ny - 1)) * geom.drawH;
        if (Math.hypot(sx - tx, sy - ty) <= 8) {
          return { kind: 'trough', isHandle: false };
        }
      }
    }
    return null;
  }

  insertArchPointAt(u, v) {
    if (this.state.archCurve.length >= 17) return false;
    const pts = this.state.archCurve;
    let bestSeg = 0;
    let bestDist = Infinity;
    for (let i = 0; i < pts.length - 1; i++) {
      const ax = pts[i][0], ay = pts[i][1];
      const bx = pts[i + 1][0], by = pts[i + 1][1];
      const abx = bx - ax, aby = by - ay;
      const ab2 = abx * abx + aby * aby || 1e-6;
      const t = clamp(((u - ax) * abx + (v - ay) * aby) / ab2, 0, 1);
      const px = ax + abx * t;
      const py = ay + aby * t;
      const d = Math.hypot(u - px, v - py);
      if (d < bestDist) {
        bestDist = d;
        bestSeg = i + 1;
      }
    }
    this.state.archCurve.splice(bestSeg, 0, [Number(clamp(u, 0.04, 0.96).toFixed(4)), Number(clamp(v, 0.04, 0.96).toFixed(4))]);
    this.rebuildPanoCache(false);
    this.scheduleRender();
    return true;
  }

  finishDrawingNewArch() {
    if (!this.state.drawingNewArch) return;
    if (this.state.draftArchPts.length >= 3) {
      this.state.archCurve = this.state.draftArchPts.map((p) => [p[0], p[1]]);
      this.rebuildPanoCache(false);
    }
    this.state.drawingNewArch = false;
    this.state.draftArchPts = [];
    this.syncControlsUI();
    this.scheduleRender();
  }

  toggleCine(forceOff = false) {
    if (this.cineTimer || forceOff) {
      clearInterval(this.cineTimer);
      this.cineTimer = null;
      this.state.cinePlaying = false;
    } else {
      this.state.cinePlaying = true;
      this.cineTimer = setInterval(() => {
        if (this.disposed || !this.volume) return;
        this.state.cz += 0.008;
        if (this.state.cz > 0.92) this.state.cz = 0.12;
        this.scheduleRender();
      }, 65);
    }
    const btn = document.getElementById(`${this.uid}-cine`);
    if (btn) {
      btn.classList.toggle('active', this.state.cinePlaying);
      btn.textContent = this.state.cinePlaying ? '⏸ Dừng Cine' : '▶ Cine';
    }
  }

  getBookmarkState() {
    return {
      studyId: this.volume?.meta?.studyId || BUILTIN_CBCT_STUDY_ID,
      cx: Number(this.state.cx.toFixed(4)),
      cy: Number(this.state.cy.toFixed(4)),
      cz: Number(this.state.cz.toFixed(4)),
      thetaDeg: this.state.thetaDeg,
      wl: this.state.wl,
      ww: this.state.ww,
      slabMode: this.state.slabMode,
      slabMm: this.state.slabMm,
      panoThicknessMm: this.state.panoThicknessMm,
      invert: Boolean(this.state.invert),
      sharpen: Boolean(this.state.sharpen),
      layout: this.state.layout,
      nntOrthoPlane: this.state.nntOrthoPlane,
      multisliceCount: this.state.multisliceCount,
      multisliceStepMm: this.state.multisliceStepMm,
      presetId: this.state.presetId || '',
      archCurve: (this.state.archCurve || []).map((p) => [p[0], p[1]])
    };
  }

  applyBookmarkState(bm) {
    if (!bm) return;
    if (typeof bm.cx === 'number') this.state.cx = clamp(bm.cx, 0, 1);
    if (typeof bm.cy === 'number') this.state.cy = clamp(bm.cy, 0, 1);
    if (typeof bm.cz === 'number') this.state.cz = clamp(bm.cz, 0, 1);
    if (typeof bm.thetaDeg === 'number') this.state.thetaDeg = clamp(bm.thetaDeg, -90, 90);
    if (typeof bm.wl === 'number') this.state.wl = bm.wl;
    if (typeof bm.ww === 'number') this.state.ww = bm.ww;
    if (bm.slabMode) this.state.slabMode = bm.slabMode;
    if (typeof bm.slabMm === 'number') this.state.slabMm = bm.slabMm;
    if (typeof bm.panoThicknessMm === 'number') this.state.panoThicknessMm = bm.panoThicknessMm;
    if (typeof bm.invert === 'boolean') this.state.invert = bm.invert;
    if (typeof bm.sharpen === 'boolean') this.state.sharpen = bm.sharpen;
    if (bm.layout) this.state.layout = bm.layout;
    if (bm.nntOrthoPlane) this.state.nntOrthoPlane = bm.nntOrthoPlane;
    if (typeof bm.multisliceCount === 'number') this.state.multisliceCount = clamp(bm.multisliceCount, 1, 7);
    if (typeof bm.multisliceStepMm === 'number') this.state.multisliceStepMm = bm.multisliceStepMm;
    if (typeof bm.presetId === 'string') this.state.presetId = bm.presetId;
    if (Array.isArray(bm.archCurve) && bm.archCurve.length >= 3) {
      this.state.archCurve = bm.archCurve.map((p) => [p[0], p[1]]);
    }
    this.rebuildLUT();
    this.rebuildPanoCache(false);
    this.syncControlsUI();
    this.scheduleRender();
  }

  showCaptureNotice(text) {
    const hint = document.getElementById(`${this.uid}-tool-hint`);
    if (hint) {
      hint.textContent = text;
      hint.style.color = '#34d399';
      clearTimeout(this.captureNoticeTimer);
      this.captureNoticeTimer = setTimeout(() => {
        if (!this.disposed && hint) {
          hint.style.color = '';
          hint.textContent = 'Mẹo: Cuộn lăn chuột đổi lát/chạy cung • Nhấp phải kéo Đậm/Nhạt • Kéo ô vuông cam để chỉnh cung OPG';
        }
      }, 3600);
    }
  }

  async capturePane(plane) {
    if (!this.volume) return null;
    const src = this.canvases[plane];
    if (!src || !src.width || !src.height) return null;

    const out = document.createElement('canvas');
    out.width = Math.max(760, src.width);
    out.height = Math.max(520, src.height + 54);
    const ctx = out.getContext('2d');
    ctx.fillStyle = '#020612';
    ctx.fillRect(0, 0, out.width, out.height);

    const planeTitles = {
      axial: 'Axial',
      multislice: 'Multislice',
      coronal: 'Coronal',
      sagittal: 'Sagittal',
      pano: 'Panoramic'
    };
    const planeType = planeTitles[plane] || 'CBCT';
    const sp = this.volume.meta?.spacingMm || [0.675];
    const match = this.findClosestArchSample(this.state.cx * (this.volume.nx - 1), this.state.cy * (this.volume.ny - 1));
    const arcMm = ((this.panoCache?.samples[match.col]?.s || 0) - (this.panoCache?.totalLen || 0) * 0.5) * sp[0];

    ctx.fillStyle = '#071226';
    ctx.fillRect(0, 0, out.width, 46);
    ctx.fillStyle = '#38bdf8';
    ctx.font = '700 15px Inter, system-ui, sans-serif';
    ctx.fillText(`MMCR CBCT • ${planeType.toUpperCase()} • ${this.volume.meta?.title || this.caseLabel}`, 14, 21);
    ctx.fillStyle = '#94a3b8';
    ctx.font = '12px JetBrains Mono, monospace';
    ctx.fillText(`WL ${this.state.wl} / WW ${this.state.ww} • Cung ${arcMm >= 0 ? '+' : ''}${arcMm.toFixed(1)} mm • ${this.state.slabMode.toUpperCase()} (${this.state.slabMm}mm)`, 14, 39);

    const availH = out.height - 54;
    const s = Math.min((out.width - 16) / src.width, availH / src.height);
    const dw = src.width * s;
    const dh = src.height * s;
    ctx.drawImage(src, (out.width - dw) * 0.5, 50 + (availH - dh) * 0.5, dw, dh);

    const dataUrl = out.toDataURL('image/png');
    const saved = await saveCbctCapture({
      patientId: this.options.patientId || this.volume.meta?.patientId || 'VH-2025-001',
      encounterId: this.options.encounterId || '',
      studyId: this.volume.meta?.studyId || BUILTIN_CBCT_STUDY_ID,
      studyTitle: this.volume.meta?.title || 'CBCT Study',
      planeType,
      toothRegion: `Vị trí cung ${arcMm >= 0 ? '+' : ''}${arcMm.toFixed(1)} mm`,
      note: `${planeType} (${this.state.slabMode.toUpperCase()} ${this.state.slabMm}mm, WL ${this.state.wl}/WW ${this.state.ww})`,
      dataUrl,
      bookmark: this.getBookmarkState()
    }, this.options.apiFetch || null, Boolean(this.options.canMutateServer));

    this.options.onCapture?.(saved);
    this.showCaptureNotice(`✓ Đã lưu ảnh ${planeType} vào CBCT Studio & Thư viện!`);
    return saved;
  }

  async exportSnapshotPNG(shouldDownload = true, saveToManager = true) {
    if (!this.volume) return null;
    const out = document.createElement('canvas');
    out.width = 1360;
    out.height = 900;
    const ctx = out.getContext('2d');
    ctx.fillStyle = '#030816';
    ctx.fillRect(0, 0, out.width, out.height);

    ctx.fillStyle = '#38bdf8';
    ctx.font = '700 18px Inter, system-ui, sans-serif';
    ctx.fillText(`MMCR CBCT MULTI-PLANAR SNAPSHOT • ${this.caseLabel}`, 24, 32);
    ctx.fillStyle = '#94a3b8';
    ctx.font = '13px JetBrains Mono, monospace';
    ctx.fillText(`WL ${this.state.wl} / WW ${this.state.ww} • Mode ${this.state.slabMode.toUpperCase()} (${this.state.slabMm}mm) • Multislice ${this.state.multisliceCount}×${this.state.multisliceStepMm}mm`, 24, 54);

    const ortho = this.state.nntOrthoPlane === 'coronal' ? 'coronal' : 'sagittal';
    const slots = this.state.layout === 'quad'
      ? [
          ['axial', 24, 72, 648, 390, 'AXIAL'],
          ['coronal', 688, 72, 648, 390, 'CORONAL'],
          ['sagittal', 24, 480, 648, 390, 'SAGITTAL'],
          ['pano', 688, 480, 648, 390, 'PANORAMIC OPG']
        ]
      : [
          ['axial', 24, 72, 648, 390, 'AXIAL'],
          ['multislice', 688, 72, 648, 390, `MULTISLICE (${this.state.multisliceCount}×${this.state.multisliceStepMm}mm)`],
          [ortho, 24, 480, 648, 390, ortho.toUpperCase()],
          ['pano', 688, 480, 648, 390, 'PANORAMIC OPG']
        ];

    for (const [plane, x, y, w, h, lbl] of slots) {
      ctx.fillStyle = '#020612';
      ctx.fillRect(x, y, w, h);
      const src = this.canvases[plane];
      if (src && src.width && src.height) {
        const s = Math.min(w / src.width, h / src.height);
        const dw = src.width * s;
        const dh = src.height * s;
        ctx.drawImage(src, x + (w - dw) * 0.5, y + (h - dh) * 0.5, dw, dh);
      }
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.35)';
      ctx.strokeRect(x, y, w, h);
      ctx.fillStyle = '#e2e8f0';
      ctx.font = '700 12px Inter, sans-serif';
      ctx.fillText(lbl, x + 10, y + 20);
    }

    const dataUrl = out.toDataURL('image/png');
    if (shouldDownload) {
      const a = document.createElement('a');
      a.href = dataUrl;
      a.download = `CBCT_NNT_${Date.now()}.png`;
      a.click();
    }
    if (saveToManager) {
      const saved = await saveCbctCapture({
        patientId: this.options.patientId || this.volume.meta?.patientId || 'VH-2025-001',
        encounterId: this.options.encounterId || '',
        studyId: this.volume.meta?.studyId || BUILTIN_CBCT_STUDY_ID,
        studyTitle: this.volume.meta?.title || 'CBCT Study',
        planeType: '4-Khung',
        toothRegion: 'Tổng hợp 4 khung NNT',
        note: `4-Khung NNT (Multislice ${this.state.multisliceCount}×${this.state.multisliceStepMm}mm, WL ${this.state.wl}/WW ${this.state.ww})`,
        dataUrl,
        bookmark: this.getBookmarkState()
      }, this.options.apiFetch || null, Boolean(this.options.canMutateServer));
      this.options.onCapture?.(saved);
      this.showCaptureNotice('✓ Đã lưu ảnh 4-Khung NNT vào CBCT Studio!');
      return saved;
    }
    return dataUrl;
  }

  syncControlsUI() {
    const uid = this.uid;
    this.rootEl.querySelectorAll('[data-cbct-tool]').forEach((b) => {
      b.classList.toggle('active', b.dataset.cbctTool === this.state.tool);
    });
    this.rootEl.querySelectorAll('[data-cbct-preset]').forEach((b) => {
      b.classList.toggle('active', b.dataset.cbctPreset === this.state.presetId);
    });
    this.rootEl.querySelectorAll('[data-cbct-layout]').forEach((b) => {
      b.classList.toggle('active', b.dataset.cbctLayout === this.state.layout);
    });
    if (this.gridEl) {
      this.gridEl.dataset.layout = this.state.layout;
      this.gridEl.dataset.solo = this.state.soloPane || '';
    }
    this.rootEl.querySelectorAll('[data-cbct-pane]').forEach((p) => {
      const key = p.dataset.cbctPane;
      let hideByLayout = false;
      if (this.state.layout === 'nnt') {
        hideByLayout = (key === 'coronal' && this.state.nntOrthoPlane !== 'coronal')
          || (key === 'sagittal' && this.state.nntOrthoPlane !== 'sagittal');
      } else if (this.state.layout === 'opg-multi') {
        hideByLayout = key !== 'pano' && key !== 'multislice';
      } else if (this.state.layout === 'quad') {
        hideByLayout = key === 'multislice';
      } else if (this.state.layout === 'tri') {
        hideByLayout = key === 'pano' || key === 'multislice';
      }
      const hideForSolo = Boolean(this.state.soloPane && this.state.soloPane !== key);
      p.hidden = hideByLayout || hideForSolo;
      const soloBtn = p.querySelector('[data-solo-plane]');
      if (soloBtn) soloBtn.classList.toggle('active', this.state.soloPane === key);
    });

    const setVal = (id, v) => { const el = document.getElementById(id); if (el) el.value = String(v); };
    const setTxt = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = String(v); };

    setVal(`${uid}-wl`, this.state.wl);
    setTxt(`${uid}-wl-val`, this.state.wl);
    setVal(`${uid}-ww`, this.state.ww);
    setTxt(`${uid}-ww-val`, this.state.ww);
    setVal(`${uid}-slab-mode`, this.state.slabMode);
    setVal(`${uid}-slab-mm`, this.state.slabMm);
    setVal(`${uid}-pano-mm`, this.state.panoThicknessMm);
    setVal(`${uid}-theta`, this.state.thetaDeg);
    setTxt(`${uid}-theta-val`, `${this.state.thetaDeg}°`);
    setTxt(`${uid}-ms-count`, this.state.multisliceCount);
    setVal(`${uid}-ms-step`, this.state.multisliceStepMm);
    if (this.volume?.meta?.studyId) {
      setVal(`${uid}-study-select`, this.volume.meta.studyId);
    }

    document.getElementById(`${uid}-cross-toggle`)?.classList.toggle('active', this.state.showCrosshairs);
    document.getElementById(`${uid}-auto-arch`)?.classList.toggle('active', this.state.autoArchAngle);
    document.getElementById(`${uid}-sharpen`)?.classList.toggle('active', this.state.sharpen);
    document.getElementById(`${uid}-invert`)?.classList.toggle('active', this.state.invert);

    const advBar = document.getElementById(`${uid}-adv-bar`);
    const advBtn = document.getElementById(`${uid}-adv-toggle`);
    if (advBar) advBar.hidden = !this.state.advOpen;
    if (advBtn) advBtn.classList.toggle('active', this.state.advOpen);

    const drawBtn = document.getElementById(`${uid}-draw-arch`);
    if (drawBtn) {
      drawBtn.classList.toggle('active', this.state.drawingNewArch);
      drawBtn.textContent = this.state.drawingNewArch
        ? `✓ Xong cung (${this.state.draftArchPts.length})`
        : '〰 Vẽ cung';
    }

    if (this.volume?.meta) {
      const m = this.volume.meta;
      setTxt(`${uid}-study-badge`, `${m.dims?.join('×')} • ${m.spacingMm?.[0]}mm • FOV ${m.fovMm?.[0]}mm`);
    }
  }

  promptOpenLocalDicom() {
    document.getElementById(`${this.uid}-dicom-file`)?.click();
  }

  async handleDicomUpload(files) {
    if (!files?.length) return;
    this.setLoading(true, 10, 'Đang đọc chuỗi DICOM / ZIP...');
    try {
      const vol = await loadDicomFilesFromInput(files, (pct, msg) => {
        if (!this.disposed) this.setLoading(true, pct, msg);
      });
      if (!this.disposed) {
        try {
          const savedStudy = await saveCustomCbctStudy(vol, {
            patientId: this.options.patientId || 'VH-2025-001',
            title: vol.meta?.title || `CBCT DICOM (${vol.dims?.join('×')})`
          });
          vol.meta.studyId = savedStudy.studyId;
          vol.meta.title = savedStudy.title;
          this.options.onVolumeImported?.(savedStudy);
        } catch {
          // Ignore IDB storage quota fallback cleanly
        }
        this.setVolume(vol);
        await this.refreshStudyDropdown();
        this.setLoading(false);
        this.showCaptureNotice('✓ Đã nạp & lưu khối DICOM vào CBCT Studio!');
      }
    } catch (err) {
      if (!this.disposed) {
        this.setLoading(false);
        const hint = document.getElementById(`${this.uid}-tool-hint`);
        if (hint) hint.textContent = `⚠ ${err.message}`;
        alert(err.message);
      }
    }
  }

  bindEvents() {
    const uid = this.uid;

    this.rootEl.addEventListener('click', (e) => {
      const toolBtn = e.target.closest('[data-cbct-tool]');
      if (toolBtn) {
        this.state.tool = toolBtn.dataset.cbctTool;
        this.state.pendingPts = null;
        this.syncControlsUI();
        this.scheduleRender();
        return;
      }
      const presetBtn = e.target.closest('[data-cbct-preset]');
      if (presetBtn) {
        this.applyPreset(presetBtn.dataset.cbctPreset);
        return;
      }
      const layoutBtn = e.target.closest('[data-cbct-layout]');
      if (layoutBtn) {
        this.state.layout = layoutBtn.dataset.cbctLayout;
        this.state.soloPane = null;
        this.syncControlsUI();
        this.scheduleRender();
        return;
      }
      const soloBtn = e.target.closest('[data-solo-plane]');
      if (soloBtn) {
        const pl = soloBtn.dataset.soloPlane;
        this.state.soloPane = this.state.soloPane === pl ? null : pl;
        this.syncControlsUI();
        setTimeout(() => this.scheduleRender(), 30);
        return;
      }
      const stepBtn = e.target.closest('[data-step-plane]');
      if (stepBtn) {
        this.stepPlane(stepBtn.dataset.stepPlane, Number(stepBtn.dataset.step));
        return;
      }
      const msDeltaBtn = e.target.closest('[data-ms-count-delta]');
      if (msDeltaBtn) {
        const idx = MULTISLICE_COUNTS.indexOf(this.state.multisliceCount);
        const nextIdx = clamp((idx === -1 ? 1 : idx) + Number(msDeltaBtn.dataset.msCountDelta), 0, MULTISLICE_COUNTS.length - 1);
        this.state.multisliceCount = MULTISLICE_COUNTS[nextIdx];
        this.syncControlsUI();
        this.scheduleRender();
        return;
      }
      if (e.target.closest('[data-swap-ortho]')) {
        this.state.nntOrthoPlane = this.state.nntOrthoPlane === 'sagittal' ? 'coronal' : 'sagittal';
        this.syncControlsUI();
        setTimeout(() => this.scheduleRender(), 30);
        return;
      }
      const fitBtn = e.target.closest('[data-fit-plane]');
      if (fitBtn) {
        this.resetPanZoom(fitBtn.dataset.fitPlane);
        this.scheduleRender();
        return;
      }
      const capBtn = e.target.closest('[data-capture-plane]');
      if (capBtn) {
        this.capturePane(capBtn.dataset.capturePlane);
        return;
      }
    });

    document.getElementById(`${uid}-draw-arch`)?.addEventListener('click', () => {
      if (this.state.drawingNewArch) {
        this.finishDrawingNewArch();
      } else {
        this.state.drawingNewArch = true;
        this.state.draftArchPts = [];
        this.syncControlsUI();
        this.scheduleRender();
      }
    });
    document.getElementById(`${uid}-reset-arch`)?.addEventListener('click', () => this.resetDefaultArchOnly());
    document.getElementById(`${uid}-adv-toggle`)?.addEventListener('click', () => {
      this.state.advOpen = !this.state.advOpen;
      this.syncControlsUI();
      setTimeout(() => this.scheduleRender(), 30);
    });
    document.getElementById(`${uid}-cine`)?.addEventListener('click', () => this.toggleCine());
    document.getElementById(`${uid}-reset`)?.addEventListener('click', () => this.resetAll());
    document.getElementById(`${uid}-export-png`)?.addEventListener('click', () => this.exportSnapshotPNG(true, true));
    document.getElementById(`${uid}-save-quad-cap`)?.addEventListener('click', () => this.exportSnapshotPNG(false, true));
    document.getElementById(`${uid}-open-dicom`)?.addEventListener('click', () => this.promptOpenLocalDicom());
    document.getElementById(`${uid}-clear-meas`)?.addEventListener('click', () => {
      this.state.rulers = { axial: [], multislice: [], coronal: [], sagittal: [], pano: [] };
      this.state.angles = { axial: [], multislice: [], coronal: [], sagittal: [], pano: [] };
      this.state.nervePoints = [];
      this.state.pendingPts = null;
      this.scheduleRender();
    });
    document.getElementById(`${uid}-ms-step`)?.addEventListener('change', (e) => {
      this.state.multisliceStepMm = Number(e.target.value) || 2;
      this.syncControlsUI();
      this.scheduleRender();
    });
    document.getElementById(`${uid}-study-select`)?.addEventListener('change', (e) => {
      if (e.target.value) this.loadStudyById(e.target.value);
    });

    document.getElementById(`${uid}-cross-toggle`)?.addEventListener('click', () => {
      this.state.showCrosshairs = !this.state.showCrosshairs;
      this.syncControlsUI();
      this.scheduleRender();
    });
    document.getElementById(`${uid}-auto-arch`)?.addEventListener('click', () => {
      this.state.autoArchAngle = !this.state.autoArchAngle;
      this.syncControlsUI();
    });
    document.getElementById(`${uid}-sharpen`)?.addEventListener('click', () => {
      this.state.sharpen = !this.state.sharpen;
      this.syncControlsUI();
      this.scheduleRender();
    });
    document.getElementById(`${uid}-invert`)?.addEventListener('click', () => {
      this.state.invert = !this.state.invert;
      this.rebuildLUT();
      this.syncControlsUI();
      this.scheduleRender();
    });

    document.getElementById(`${uid}-slab-mode`)?.addEventListener('change', (e) => {
      this.state.slabMode = e.target.value;
      if (this.state.slabMode !== 'mpr' && this.state.slabMm < 1.5) {
        this.state.slabMm = 5;
      }
      this.syncControlsUI();
      this.scheduleRender();
    });
    document.getElementById(`${uid}-slab-mm`)?.addEventListener('change', (e) => {
      this.state.slabMm = Number(e.target.value);
      if (this.state.slabMm > 1 && this.state.slabMode === 'mpr') {
        this.state.slabMode = 'avg';
      }
      this.syncControlsUI();
      this.scheduleRender();
    });
    document.getElementById(`${uid}-pano-mm`)?.addEventListener('change', (e) => {
      this.state.panoThicknessMm = Number(e.target.value);
      this.rebuildPanoCache();
      this.scheduleRender();
    });

    document.getElementById(`${uid}-theta`)?.addEventListener('input', (e) => {
      this.state.thetaDeg = Number(e.target.value);
      const tv = document.getElementById(`${uid}-theta-val`);
      if (tv) tv.textContent = `${this.state.thetaDeg}°`;
      this.scheduleRender();
    });

    document.getElementById(`${uid}-wl`)?.addEventListener('input', (e) => {
      this.state.wl = Number(e.target.value);
      this.state.presetId = '';
      this.rebuildLUT();
      this.syncControlsUI();
      this.scheduleRender();
    });
    document.getElementById(`${uid}-ww`)?.addEventListener('input', (e) => {
      this.state.ww = Number(e.target.value);
      this.state.presetId = '';
      this.rebuildLUT();
      this.syncControlsUI();
      this.scheduleRender();
    });

    this.rootEl.querySelectorAll('input[data-slice-slider]').forEach((sl) => {
      sl.addEventListener('input', (e) => {
        const plane = sl.dataset.sliceSlider;
        const val = Number(e.target.value);
        if (plane === 'axial') this.state.cz = val;
        else if (plane === 'coronal') this.state.cy = val;
        else if (plane === 'sagittal') this.state.cx = val;
        else if (plane === 'multislice' && this.panoCache?.samples?.length) {
          const samples = this.panoCache.samples;
          const pt = samples[clamp(Math.round(val * (samples.length - 1)), 0, samples.length - 1)];
          if (pt && this.volume) {
            this.state.cx = clamp(pt.x / Math.max(1, this.volume.nx - 1), 0, 1);
            this.state.cy = clamp(pt.y / Math.max(1, this.volume.ny - 1), 0, 1);
          }
        } else if (plane === 'pano') {
          this.state.panoThicknessMm = Math.round(2 + val * 34);
          this.rebuildPanoCache(false);
        }
        this.scheduleRender();
      });
    });

    document.getElementById(`${uid}-dicom-file`)?.addEventListener('change', (e) => {
      this.handleDicomUpload(e.target.files);
      e.target.value = '';
    });
    document.getElementById(`${uid}-dicom-dir`)?.addEventListener('change', (e) => {
      this.handleDicomUpload(e.target.files);
      e.target.value = '';
    });

    // Pointer + Wheel interaction on each canvas
    for (const plane of ['axial', 'multislice', 'coronal', 'sagittal', 'pano']) {
      const canvas = this.canvases[plane];
      if (!canvas) continue;

      canvas.addEventListener('contextmenu', (e) => e.preventDefault());

      canvas.addEventListener('dblclick', (e) => {
        if (plane === 'axial') {
          if (this.state.drawingNewArch) {
            this.finishDrawingNewArch();
            return;
          }
          const rect = canvas.getBoundingClientRect();
          const hit = this.hitTestAxialArch(e.clientX - rect.left, e.clientY - rect.top);
          if (hit?.kind === 'centerline') {
            this.insertArchPointAt(hit.u, hit.v);
            return;
          }
          if (hit?.kind === 'node') return;
        }
        this.state.soloPane = this.state.soloPane === plane ? null : plane;
        this.syncControlsUI();
        setTimeout(() => this.scheduleRender(), 30);
      });

      canvas.addEventListener('wheel', (e) => {
        e.preventDefault();
        if (e.ctrlKey || e.metaKey || this.state.tool === 'panzoom') {
          const pv = this.state.panes[plane];
          const factor = e.deltaY < 0 ? 1.12 : 0.89;
          pv.zoom = clamp(pv.zoom * factor, 0.8, 6);
          this.scheduleRender();
        } else {
          this.stepPlane(plane, e.deltaY > 0 ? 1 : -1);
        }
      }, { passive: false });

      canvas.addEventListener('pointerdown', (e) => {
        if (!this.volume) return;
        const rect = canvas.getBoundingClientRect();
        const sx = e.clientX - rect.left;
        const sy = e.clientY - rect.top;
        const msPos = plane === 'multislice' ? this.screenToMultislice(sx, sy) : null;
        const { u, v } = msPos ? { u: msPos.u, v: msPos.v } : this.screenToNorm(plane, sx, sy);

        // Right-click: delete arch point on Axial if hit, else standard W/L drag
        if (e.button === 2) {
          if (plane === 'axial' && this.state.showArch && !this.state.drawingNewArch) {
            const hit = this.hitTestAxialArch(sx, sy);
            if (hit?.kind === 'node' && this.state.archCurve.length > 3) {
              this.state.archCurve.splice(hit.index, 1);
              this.hoveredArchNode = -1;
              this.rebuildPanoCache(false);
              this.scheduleRender();
              return;
            }
          }
          this.isInteracting = true;
          this.dragState = { plane, mode: 'wl', startX: sx, startY: sy, origWl: this.state.wl, origWw: this.state.ww };
          canvas.setPointerCapture(e.pointerId);
          return;
        }
        if (e.button === 1) {
          this.isInteracting = true;
          const pv = this.state.panes[plane];
          this.dragState = { plane, mode: 'pan', startX: sx, startY: sy, origPanX: pv.panX, origPanY: pv.panY };
          canvas.setPointerCapture(e.pointerId);
          return;
        }

        // Custom draw-new-arch point placement on Axial
        if (plane === 'axial' && this.state.drawingNewArch) {
          this.state.draftArchPts.push([Number(clamp(u, 0.04, 0.96).toFixed(4)), Number(clamp(v, 0.04, 0.96).toFixed(4))]);
          if (this.state.draftArchPts.length >= 3) {
            this.state.archCurve = this.state.draftArchPts.map((p) => [p[0], p[1]]);
            this.rebuildPanoCache(true);
          }
          this.syncControlsUI();
          this.scheduleRender();
          return;
        }

        const tool = this.state.tool;
        if (tool === 'ruler') {
          if (!this.state.pendingPts || this.state.pendingPts.plane !== plane || this.state.pendingPts.type !== 'ruler') {
            this.state.pendingPts = { plane, type: 'ruler', slotIdx: msPos?.slotIdx ?? 0, pts: [{ u, v }] };
          } else {
            const p0 = this.state.pendingPts.pts[0];
            this.state.rulers[plane].push({ slotIdx: this.state.pendingPts.slotIdx ?? 0, u1: p0.u, v1: p0.v, u2: u, v2: v });
            this.state.pendingPts = null;
          }
          this.scheduleRender();
          return;
        }

        if (tool === 'angle') {
          if (!this.state.pendingPts || this.state.pendingPts.plane !== plane || this.state.pendingPts.type !== 'angle') {
            this.state.pendingPts = { plane, type: 'angle', slotIdx: msPos?.slotIdx ?? 0, pts: [{ u, v }] };
          } else {
            this.state.pendingPts.pts.push({ u, v });
            if (this.state.pendingPts.pts.length >= 3) {
              this.state.angles[plane].push({ slotIdx: this.state.pendingPts.slotIdx ?? 0, pts: [...this.state.pendingPts.pts] });
              this.state.pendingPts = null;
            }
          }
          this.scheduleRender();
          return;
        }

        if (tool === 'nerve') {
          const coords = this.get3DCoordsAtPlaneNorm(plane, u, v, msPos?.slotIdx ?? null);
          this.state.nervePoints.push({ xMm: coords.xMm, yMm: coords.yMm, zMm: coords.zMm });
          this.scheduleRender();
          return;
        }

        // Direct Axial Arch node & focal-trough dragging (active in Crosshair & Arch modes)
        if (plane === 'axial' && this.state.showArch && (tool === 'crosshair' || tool === 'arch')) {
          const hit = this.hitTestAxialArch(sx, sy);
          if (hit?.kind === 'node') {
            this.isInteracting = true;
            this.dragState = { plane, mode: 'arch', archIdx: hit.index };
            canvas.style.cursor = 'grabbing';
            canvas.setPointerCapture(e.pointerId);
            return;
          }
          if (hit?.kind === 'trough' && (hit.isHandle || tool === 'arch' || e.shiftKey)) {
            this.isInteracting = true;
            this.dragState = { plane, mode: 'trough', startX: sx, origThick: this.state.panoThicknessMm };
            canvas.style.cursor = 'ew-resize';
            canvas.setPointerCapture(e.pointerId);
            return;
          }
        }

        // Crosshair / Rotate handle check on Axial
        if (tool === 'crosshair' && plane === 'axial') {
          const geom = this.viewGeometry.axial;
          const cPt = this.normToScreen('axial', this.state.cx, this.state.cy, geom);
          const rad = (this.state.thetaDeg * Math.PI) / 180;
          const handleDist = Math.min(geom.drawW, geom.drawH) * 0.24;
          const hx = cPt.sx + Math.cos(rad) * handleDist;
          const hy = cPt.sy + Math.sin(rad) * handleDist;
          if (Math.hypot(sx - hx, sy - hy) <= 16) {
            this.isInteracting = true;
            this.dragState = { plane, mode: 'rotate', cx: cPt.sx, cy: cPt.sy };
            canvas.setPointerCapture(e.pointerId);
            return;
          }
        }

        this.isInteracting = true;
        if (tool === 'scroll') {
          this.dragState = { plane, mode: 'scroll', lastY: sy };
        } else if (tool === 'wl') {
          this.dragState = { plane, mode: 'wl', startX: sx, startY: sy, origWl: this.state.wl, origWw: this.state.ww };
        } else if (tool === 'panzoom') {
          const pv = this.state.panes[plane];
          this.dragState = { plane, mode: 'pan', startX: sx, startY: sy, origPanX: pv.panX, origPanY: pv.panY };
        } else {
          this.dragState = { plane, mode: 'crosshair', slotIdx: msPos?.slotIdx ?? null };
          this.applyCrosshairClick(plane, u, v, true, msPos?.slotIdx ?? null);
        }
        canvas.setPointerCapture(e.pointerId);
      });

      canvas.addEventListener('pointermove', (e) => {
        if (!this.volume) return;
        const rect = canvas.getBoundingClientRect();
        const sx = e.clientX - rect.left;
        const sy = e.clientY - rect.top;
        this.updateCursorReadout(plane, sx, sy);

        if (!this.dragState && plane === 'axial' && this.state.showArch) {
          const hit = this.hitTestAxialArch(sx, sy);
          const nextHover = hit?.kind === 'node' ? hit.index : -1;
          canvas.style.cursor = hit?.kind === 'node' ? 'grab' : (hit?.kind === 'trough' && hit.isHandle ? 'ew-resize' : 'crosshair');
          if (nextHover !== this.hoveredArchNode) {
            this.hoveredArchNode = nextHover;
            this.scheduleRender();
          }
        }

        if (!this.dragState || this.dragState.plane !== plane) return;
        const ds = this.dragState;

        if (ds.mode === 'crosshair') {
          if (plane === 'multislice') {
            const msMove = this.screenToMultislice(sx, sy);
            this.applyCrosshairClick(plane, msMove.u, msMove.v, false, ds.slotIdx ?? msMove.slotIdx);
          } else {
            const { u, v } = this.screenToNorm(plane, sx, sy);
            this.applyCrosshairClick(plane, u, v);
          }
        } else if (ds.mode === 'rotate') {
          const deg = clamp(Math.round((Math.atan2(sy - ds.cy, sx - ds.cx) * 180) / Math.PI), -90, 90);
          this.state.thetaDeg = deg;
          const thInp = document.getElementById(`${this.uid}-theta`);
          const thVal = document.getElementById(`${this.uid}-theta-val`);
          if (thInp) thInp.value = String(deg);
          if (thVal) thVal.textContent = `${deg}°`;
          this.scheduleRender();
        } else if (ds.mode === 'arch') {
          const { u, v } = this.screenToNorm('axial', sx, sy);
          this.state.archCurve[ds.archIdx] = [Number(clamp(u, 0.04, 0.96).toFixed(4)), Number(clamp(v, 0.04, 0.96).toFixed(4))];
          this.rebuildPanoCache(true);
          this.scheduleRender();
        } else if (ds.mode === 'trough') {
          this.state.panoThicknessMm = clamp(Math.round(ds.origThick + (sx - ds.startX) * 0.2), 2, 36);
          const pSel = document.getElementById(`${this.uid}-pano-mm`);
          if (pSel) pSel.value = String(this.state.panoThicknessMm);
          this.rebuildPanoCache(true);
          this.scheduleRender();
        } else if (ds.mode === 'scroll') {
          const dy = sy - ds.lastY;
          if (Math.abs(dy) >= 4) {
            this.stepPlane(plane, Math.round(dy / 4));
            ds.lastY = sy;
          }
        } else if (ds.mode === 'wl') {
          this.state.ww = clamp(Math.round(ds.origWw + (sx - ds.startX) * 8), 150, 4500);
          this.state.wl = clamp(Math.round(ds.origWl - (sy - ds.startY) * 6), -800, 2600);
          this.state.presetId = '';
          this.rebuildLUT();
          this.syncControlsUI();
          this.scheduleRender();
        } else if (ds.mode === 'pan') {
          const pv = this.state.panes[plane];
          pv.panX = ds.origPanX + (sx - ds.startX);
          pv.panY = ds.origPanY + (sy - ds.startY);
          this.scheduleRender();
        }
      });

      const endDrag = () => {
        if (!this.dragState) return;
        const finishedMode = this.dragState.mode;
        this.dragState = null;
        this.isInteracting = false;
        canvas.style.cursor = 'crosshair';
        if (finishedMode === 'arch' || finishedMode === 'trough') {
          this.rebuildPanoCache(false);
        }
        this.scheduleRender();
      };
      canvas.addEventListener('pointerup', endDrag);
      canvas.addEventListener('pointercancel', endDrag);
    }

    this.resizeObserver = new ResizeObserver(() => this.scheduleRender());
    this.resizeObserver.observe(this.rootEl);
  }

  dispose() {
    this.disposed = true;
    this.toggleCine(true);
    this.resizeObserver?.disconnect();
  }
}

export function mountCBCTWorkstation(rootEl, options = {}) {
  return new CBCTMprWorkstation(rootEl, options);
}
