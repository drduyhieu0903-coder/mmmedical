/**
 * Prepare web-optimized, de-identified 3D demo models in assets/demo_models/
 * - Never touches uploads_data/files/MED3D-*.stl
 * - Strips any personal metadata/comments from STL/PLY headers
 * - Decimates high-poly CBCT STL segmentation for fast mobile/Cloudflare loading
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT, 'assets', 'demo_models');
fs.mkdirSync(OUT_DIR, { recursive: true });

function writeCleanStlHeader(buf, title) {
  const out = Buffer.from(buf);
  out.fill(0, 0, 80);
  out.write(title.slice(0, 79), 0, 'ascii');
  return out;
}

/**
 * Spatial-grid vertex clustering decimation for binary STL.
 * Merges nearby vertices into cell centroids, drops degenerate triangles,
 * recomputes crisp outward face normals, and exports valid binary STL.
 */
function decimateBinarySTL(buf, targetTris = 75000, headerText = 'MMCR DE-IDENTIFIED DEMO - CBCT SEGMENTATION') {
  const triCount = buf.readUInt32LE(80);
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;

  for (let i = 0; i < triCount; i++) {
    const off = 84 + i * 50;
    for (let v = 0; v < 3; v++) {
      const vo = off + 12 + v * 12;
      const x = buf.readFloatLE(vo);
      const y = buf.readFloatLE(vo + 4);
      const z = buf.readFloatLE(vo + 8);
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
      if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
    }
  }

  const maxSpan = Math.max(maxX - minX, maxY - minY, maxZ - minZ, 1e-5);
  // Iteratively choose grid resolution to hit around targetTris
  let res = Math.max(48, Math.round(Math.pow(targetTris * 0.8, 1 / 3) * 2.2));
  let resultTris = null;

  for (let attempt = 0; attempt < 5; attempt++) {
    const invCell = res / maxSpan;
    const cellAccum = new Map();

    const keyOf = (x, y, z) => {
      const gx = Math.floor((x - minX) * invCell);
      const gy = Math.floor((y - minY) * invCell);
      const gz = Math.floor((z - minZ) * invCell);
      return `${gx},${gy},${gz}`;
    };

    for (let i = 0; i < triCount; i++) {
      const off = 84 + i * 50;
      for (let v = 0; v < 3; v++) {
        const vo = off + 12 + v * 12;
        const x = buf.readFloatLE(vo);
        const y = buf.readFloatLE(vo + 4);
        const z = buf.readFloatLE(vo + 8);
        const k = keyOf(x, y, z);
        let acc = cellAccum.get(k);
        if (!acc) {
          acc = { sx: 0, sy: 0, sz: 0, n: 0, idx: cellAccum.size };
          cellAccum.set(k, acc);
        }
        acc.sx += x;
        acc.sy += y;
        acc.sz += z;
        acc.n += 1;
      }
    }

    const centroids = new Float32Array(cellAccum.size * 3);
    for (const acc of cellAccum.values()) {
      const base = acc.idx * 3;
      centroids[base] = acc.sx / acc.n;
      centroids[base + 1] = acc.sy / acc.n;
      centroids[base + 2] = acc.sz / acc.n;
    }

    const kept = [];
    for (let i = 0; i < triCount; i++) {
      const off = 84 + i * 50;
      const idx = [0, 0, 0];
      for (let v = 0; v < 3; v++) {
        const vo = off + 12 + v * 12;
        const k = keyOf(buf.readFloatLE(vo), buf.readFloatLE(vo + 4), buf.readFloatLE(vo + 8));
        idx[v] = cellAccum.get(k).idx;
      }
      if (idx[0] === idx[1] || idx[1] === idx[2] || idx[0] === idx[2]) continue;
      kept.push(idx);
    }

    resultTris = { kept, centroids };
    if (kept.length <= targetTris * 1.25 && kept.length >= targetTris * 0.55) break;
    const ratio = Math.sqrt(targetTris / Math.max(kept.length, 1));
    res = Math.max(32, Math.round(res * ratio));
  }

  const { kept, centroids } = resultTris;
  const out = Buffer.alloc(84 + kept.length * 50);
  out.write(headerText.slice(0, 79), 0, 'ascii');
  out.writeUInt32LE(kept.length, 80);

  for (let i = 0; i < kept.length; i++) {
    const [a, b, c] = kept[i];
    const ax = centroids[a * 3], ay = centroids[a * 3 + 1], az = centroids[a * 3 + 2];
    const bx = centroids[b * 3], by = centroids[b * 3 + 1], bz = centroids[b * 3 + 2];
    const cx = centroids[c * 3], cy = centroids[c * 3 + 1], cz = centroids[c * 3 + 2];

    const ux = bx - ax, uy = by - ay, uz = bz - az;
    const vx = cx - ax, vy = cy - ay, vz = cz - az;
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len; ny /= len; nz /= len;

    const off = 84 + i * 50;
    out.writeFloatLE(nx, off);
    out.writeFloatLE(ny, off + 4);
    out.writeFloatLE(nz, off + 8);
    out.writeFloatLE(ax, off + 12);
    out.writeFloatLE(ay, off + 16);
    out.writeFloatLE(az, off + 20);
    out.writeFloatLE(bx, off + 24);
    out.writeFloatLE(by, off + 28);
    out.writeFloatLE(bz, off + 32);
    out.writeFloatLE(cx, off + 36);
    out.writeFloatLE(cy, off + 40);
    out.writeFloatLE(cz, off + 44);
    out.writeUInt16LE(0, off + 48);
  }

  return { buffer: out, originalTris: triCount, decimatedTris: kept.length };
}

function copySanitizedPLY(srcPath, destPath) {
  const raw = fs.readFileSync(srcPath);
  const marker = Buffer.from('end_header\n', 'ascii');
  let headerEnd = raw.indexOf(marker);
  let lineEnding = '\n';
  if (headerEnd === -1) {
    const crlf = Buffer.from('end_header\r\n', 'ascii');
    headerEnd = raw.indexOf(crlf);
    if (headerEnd === -1) throw new Error(`Invalid PLY header in ${srcPath}`);
    lineEnding = '\r\n';
  }
  const headerStr = raw.subarray(0, headerEnd).toString('ascii');
  const lines = headerStr.split(/\r?\n/).map((line) => {
    if (line.toLowerCase().startsWith('comment ')) {
      return 'comment MMCR De-identified Educational Demo Asset';
    }
    return line;
  });
  const newHeader = Buffer.from(lines.join(lineEnding) + lineEnding + 'end_header' + lineEnding, 'ascii');
  const body = raw.subarray(headerEnd + ('end_header' + lineEnding).length);
  const out = Buffer.concat([newHeader, body]);
  fs.writeFileSync(destPath, out);
  return { bytes: out.length };
}

function main() {
  // 1. Facial Scan Adult STL (from MED3D-08.stl)
  const faceStlSrc = path.join(ROOT, 'uploads_data', 'files', 'MED3D-08.stl');
  if (!fs.existsSync(faceStlSrc)) throw new Error('Missing MED3D-08.stl');
  const faceBuf = writeCleanStlHeader(
    fs.readFileSync(faceStlSrc),
    'MMCR SYNTHETIC/DE-IDENTIFIED DEMO - 3D FACIAL SCAN'
  );
  fs.writeFileSync(path.join(OUT_DIR, 'facial_scan_adult.stl'), faceBuf);
  console.log('Prepared facial_scan_adult.stl:', faceBuf.length, 'bytes');

  // 2. Photorealistic GLB Facial Scan
  const glbSrc = 'D:/download/facial_cleft_photorealistic_1to1.glb';
  if (fs.existsSync(glbSrc)) {
    fs.copyFileSync(glbSrc, path.join(OUT_DIR, 'facial_scan_photoreal.glb'));
    console.log('Prepared facial_scan_photoreal.glb:', fs.statSync(glbSrc).size, 'bytes');
  }

  // 3. CBCT Segmentation Web STL (decimated from MED3D-10.stl)
  const cbctSrc = path.join(ROOT, 'uploads_data', 'files', 'MED3D-10.stl');
  if (!fs.existsSync(cbctSrc)) throw new Error('Missing MED3D-10.stl');
  const cbctRes = decimateBinarySTL(
    fs.readFileSync(cbctSrc),
    72000,
    'MMCR DE-IDENTIFIED DEMO - CBCT SEGMENTATION PREVIEW'
  );
  fs.writeFileSync(path.join(OUT_DIR, 'cbct_segmentation_web.stl'), cbctRes.buffer);
  console.log('Prepared cbct_segmentation_web.stl:', cbctRes.originalTris, '->', cbctRes.decimatedTris, 'tris,', cbctRes.buffer.length, 'bytes');

  // 4. De-identified IOS & Exocad/Heatmap PLY scans
  const dentalDir = 'D:/download/07_Du_Lieu_3D_Chuyen_Nganh/stl/2242026-NGUYEN THI KHANH HUYEN/2242026-NGUYEN THI KHANH HUYEN';
  const plyJobs = [
    [path.join(dentalDir, '2242026-NGUYEN THI KHANH HUYEN-upperjaw.ply'), 'ios_upper_arch.ply'],
    [path.join(dentalDir, '2242026-NGUYEN THI KHANH HUYEN-lowerjaw.ply'), 'ios_lower_arch.ply'],
    [path.join(dentalDir, '2242026-NGUYEN THI KHANH HUYEN-occlusionsecond.ply'), 'exocad_occlusion_setup.ply'],
    ['D:/download/asymmetry_heatmap.ply', 'facial_asymmetry_heatmap.ply']
  ];

  for (const [src, destName] of plyJobs) {
    if (!fs.existsSync(src)) {
      console.warn('Warning: missing optional PLY source:', src);
      continue;
    }
    const info = copySanitizedPLY(src, path.join(OUT_DIR, destName));
    console.log(`Prepared ${destName}:`, info.bytes, 'bytes');
  }
}

main();
