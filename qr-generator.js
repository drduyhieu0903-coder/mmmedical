/**
 * Offline ISO/IEC 18004 QR Code Generator (Byte Mode, ECC Level M, Versions 1-10)
 * Hỗ trợ tạo mã QR sắc nét dưới dạng SVG và Canvas, kèm tính năng xuất thẻ in QR Ca bệnh.
 */

const ECC_M_SPEC = {
  1:  { total: 26,  ecPerBlock: 10, blocks: [[1, 16]] },
  2:  { total: 44,  ecPerBlock: 16, blocks: [[1, 28]] },
  3:  { total: 70,  ecPerBlock: 26, blocks: [[1, 44]] },
  4:  { total: 100, ecPerBlock: 18, blocks: [[2, 32]] },
  5:  { total: 134, ecPerBlock: 24, blocks: [[2, 43]] },
  6:  { total: 172, ecPerBlock: 16, blocks: [[4, 27]] },
  7:  { total: 196, ecPerBlock: 18, blocks: [[4, 31]] },
  8:  { total: 242, ecPerBlock: 22, blocks: [[2, 38], [2, 39]] },
  9:  { total: 292, ecPerBlock: 22, blocks: [[3, 36], [2, 37]] },
  10: { total: 346, ecPerBlock: 26, blocks: [[4, 43], [1, 44]] }
};

const ALIGNMENT_POS = {
  1: [],
  2: [6, 18],
  3: [6, 22],
  4: [6, 26],
  5: [6, 30],
  6: [6, 34],
  7: [6, 22, 38],
  8: [6, 24, 42],
  9: [6, 26, 46],
  10: [6, 28, 50]
};

function gfMultiply(x, y) {
  let z = 0;
  for (let i = 7; i >= 0; i--) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d);
    z ^= ((y >>> i) & 1) * x;
  }
  return z;
}

function rsComputeDivisor(degree) {
  const result = new Uint8Array(degree);
  result[degree - 1] = 1;
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < degree; j++) {
      result[j] = gfMultiply(result[j], root);
      if (j + 1 < degree) result[j] ^= result[j + 1];
    }
    root = gfMultiply(root, 0x02);
  }
  return result;
}

function rsComputeRemainder(data, divisor) {
  const result = new Uint8Array(divisor.length);
  for (const b of data) {
    const factor = b ^ result[0];
    result.copyWithin(0, 1);
    result[result.length - 1] = 0;
    for (let i = 0; i < divisor.length; i++) {
      result[i] ^= gfMultiply(divisor[i], factor);
    }
  }
  return result;
}

function encodeBytes(text) {
  return new TextEncoder().encode(text);
}

function selectVersion(byteLen) {
  for (let v = 1; v <= 10; v++) {
    const spec = ECC_M_SPEC[v];
    const dataCodewords = spec.blocks.reduce((sum, [cnt, len]) => sum + cnt * len, 0);
    const headerBits = 4 + (v <= 9 ? 8 : 16);
    const capacityBytes = Math.floor((dataCodewords * 8 - headerBits) / 8);
    if (byteLen <= capacityBytes) return v;
  }
  return 10;
}

function buildDataCodewords(bytes, version) {
  const spec = ECC_M_SPEC[version];
  const dataCodewordsCount = spec.blocks.reduce((sum, [cnt, len]) => sum + cnt * len, 0);
  const bits = [];
  const pushBits = (val, len) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
  };

  // Mode: Byte (0100)
  pushBits(0b0100, 4);
  const ccLen = version <= 9 ? 8 : 16;
  const maxBytes = Math.floor((dataCodewordsCount * 8 - 4 - ccLen) / 8);
  const payload = bytes.slice(0, maxBytes);
  pushBits(payload.length, ccLen);
  for (const b of payload) pushBits(b, 8);

  // Terminator (up to 4 zero bits)
  const totalDataBits = dataCodewordsCount * 8;
  const termLen = Math.min(4, totalDataBits - bits.length);
  for (let i = 0; i < termLen; i++) bits.push(0);

  // Pad to byte boundary
  while (bits.length % 8 !== 0) bits.push(0);

  // Pad bytes 0xEC, 0x11
  let padIdx = 0;
  while (bits.length < totalDataBits) {
    pushBits(padIdx % 2 === 0 ? 0xec : 0x11, 8);
    padIdx++;
  }

  const out = new Uint8Array(dataCodewordsCount);
  for (let i = 0; i < dataCodewordsCount; i++) {
    let val = 0;
    for (let b = 0; b < 8; b++) val = (val << 1) | bits[i * 8 + b];
    out[i] = val;
  }
  return out;
}

function buildAllCodewords(dataCodewords, version) {
  const spec = ECC_M_SPEC[version];
  const divisor = rsComputeDivisor(spec.ecPerBlock);
  const dataBlocks = [];
  const ecBlocks = [];
  let offset = 0;
  let maxDataLen = 0;

  for (const [count, len] of spec.blocks) {
    maxDataLen = Math.max(maxDataLen, len);
    for (let i = 0; i < count; i++) {
      const dat = dataCodewords.slice(offset, offset + len);
      offset += len;
      dataBlocks.push(dat);
      ecBlocks.push(rsComputeRemainder(dat, divisor));
    }
  }

  const result = [];
  for (let i = 0; i < maxDataLen; i++) {
    for (const blk of dataBlocks) {
      if (i < blk.length) result.push(blk[i]);
    }
  }
  for (let i = 0; i < spec.ecPerBlock; i++) {
    for (const ec of ecBlocks) {
      result.push(ec[i]);
    }
  }
  return new Uint8Array(result);
}

function createMatrix(version) {
  const size = version * 4 + 17;
  const modules = Array.from({ length: size }, () => new Uint8Array(size));
  const isFunc = Array.from({ length: size }, () => new Uint8Array(size));

  const setFunc = (r, c, dark) => {
    if (r >= 0 && r < size && c >= 0 && c < size) {
      modules[r][c] = dark ? 1 : 0;
      isFunc[r][c] = 1;
    }
  };

  const drawFinder = (row, col) => {
    for (let dy = -1; dy <= 7; dy++) {
      for (let dx = -1; dx <= 7; dx++) {
        const r = row + dy;
        const c = col + dx;
        if (r < 0 || r >= size || c < 0 || c >= size) continue;
        const dist = Math.max(Math.abs(dx - 3), Math.abs(dy - 3));
        setFunc(r, c, dist !== 2 && dist !== 4);
      }
    }
  };

  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  // Timing patterns
  for (let i = 8; i < size - 8; i++) {
    setFunc(6, i, i % 2 === 0);
    setFunc(i, 6, i % 2 === 0);
  }

  // Alignment patterns
  const pos = ALIGNMENT_POS[version];
  for (let i = 0; i < pos.length; i++) {
    for (let j = 0; j < pos.length; j++) {
      if ((i === 0 && j === 0) || (i === 0 && j === pos.length - 1) || (i === pos.length - 1 && j === 0)) {
        continue;
      }
      const cr = pos[i];
      const cc = pos[j];
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          setFunc(cr + dy, cc + dx, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
        }
      }
    }
  }

  // Reserve format info & dark module
  for (let i = 0; i <= 8; i++) {
    if (i !== 6) {
      setFunc(8, i, 0);
      setFunc(i, 8, 0);
    }
  }
  for (let i = 0; i < 8; i++) setFunc(8, size - 1 - i, 0);
  for (let i = 0; i < 7; i++) setFunc(size - 1 - i, 8, 0);
  setFunc(size - 8, 8, 1);

  // Version info (V >= 7)
  if (version >= 7) {
    let rem = version;
    for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
    const bits = (version << 12) | rem;
    for (let i = 0; i < 18; i++) {
      const bit = (bits >>> i) & 1;
      const a = size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      setFunc(a, b, bit);
      setFunc(b, a, bit);
    }
  }

  return { size, modules, isFunc };
}

function drawCodewords(matrix, allCodewords) {
  const { size, modules, isFunc } = matrix;
  let bitIndex = 0;
  const totalBits = allCodewords.length * 8;

  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++) {
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const upward = ((right + 1) & 2) === 0;
        const y = upward ? size - 1 - vert : vert;
        if (!isFunc[y][x] && bitIndex < totalBits) {
          const byte = allCodewords[bitIndex >>> 3];
          const bit = (byte >>> (7 - (bitIndex & 7))) & 1;
          modules[y][x] = bit;
          bitIndex++;
        }
      }
    }
  }
}

function applyMask(modules, isFunc, size, mask) {
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (isFunc[r][c]) continue;
      let invert = false;
      switch (mask) {
        case 0: invert = (r + c) % 2 === 0; break;
        case 1: invert = r % 2 === 0; break;
        case 2: invert = c % 3 === 0; break;
        case 3: invert = (r + c) % 3 === 0; break;
        case 4: invert = (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0; break;
        case 5: invert = ((r * c) % 2 + (r * c) % 3) === 0; break;
        case 6: invert = ((r * c) % 2 + (r * c) % 3) % 2 === 0; break;
        case 7: invert = ((r + c) % 2 + (r * c) % 3) % 2 === 0; break;
      }
      if (invert) modules[r][c] ^= 1;
    }
  }
}

function drawFormatBits(modules, size, mask) {
  // ECC M = 00 (0)
  const data = (0b00 << 3) | mask;
  let rem = data;
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  const bits = ((data << 10) | rem) ^ 0x5412;

  // idx 0 = MSB (bit 14) .. idx 14 = LSB (bit 0) theo chuẩn ISO/IEC 18004
  const getBit = (idx) => (bits >>> (14 - idx)) & 1;

  // Bản sao 1 (quanh góc trên-trái)
  for (let i = 0; i <= 5; i++) modules[8][i] = getBit(i);
  modules[8][7] = getBit(6);
  modules[8][8] = getBit(7);
  modules[7][8] = getBit(8);
  for (let i = 9; i < 15; i++) modules[14 - i][8] = getBit(i);

  // Bản sao 2 (góc dưới-trái và góc trên-phải)
  for (let i = 0; i < 7; i++) modules[size - 1 - i][8] = getBit(i);
  for (let i = 7; i < 15; i++) modules[8][size - 15 + i] = getBit(i);
}

function computePenalty(modules, size) {
  let penalty = 0;
  // Rule 1: consecutive modules in row/col
  for (let r = 0; r < size; r++) {
    let runColor = modules[r][0], runLen = 1;
    for (let c = 1; c < size; c++) {
      if (modules[r][c] === runColor) {
        runLen++;
      } else {
        if (runLen >= 5) penalty += 3 + (runLen - 5);
        runColor = modules[r][c];
        runLen = 1;
      }
    }
    if (runLen >= 5) penalty += 3 + (runLen - 5);
  }
  for (let c = 0; c < size; c++) {
    let runColor = modules[0][c], runLen = 1;
    for (let r = 1; r < size; r++) {
      if (modules[r][c] === runColor) {
        runLen++;
      } else {
        if (runLen >= 5) penalty += 3 + (runLen - 5);
        runColor = modules[r][c];
        runLen = 1;
      }
    }
    if (runLen >= 5) penalty += 3 + (runLen - 5);
  }
  // Rule 2: 2x2 blocks
  for (let r = 0; r < size - 1; r++) {
    for (let c = 0; c < size - 1; c++) {
      const v = modules[r][c];
      if (modules[r][c + 1] === v && modules[r + 1][c] === v && modules[r + 1][c + 1] === v) {
        penalty += 3;
      }
    }
  }
  // Rule 4: dark ratio
  let dark = 0;
  for (let r = 0; r < size; r++) for (let c = 0; c < size; c++) dark += modules[r][c];
  const pct = (dark * 100) / (size * size);
  penalty += Math.floor(Math.abs(pct - 50) / 5) * 10;
  return penalty;
}

export function generateQRMatrix(text) {
  const bytes = encodeBytes(text);
  const version = selectVersion(bytes.length);
  const dataCW = buildDataCodewords(bytes, version);
  const allCW = buildAllCodewords(dataCW, version);

  let bestPenalty = Infinity;
  let bestModules = null;
  let bestSize = 0;

  for (let mask = 0; mask < 8; mask++) {
    const m = createMatrix(version);
    drawCodewords(m, allCW);
    applyMask(m.modules, m.isFunc, m.size, mask);
    drawFormatBits(m.modules, m.size, mask);
    const p = computePenalty(m.modules, m.size);
    if (p < bestPenalty) {
      bestPenalty = p;
      bestModules = m.modules;
      bestSize = m.size;
    }
  }

  return { size: bestSize, modules: bestModules, version };
}

export function renderQRToSVG(text, opts = {}) {
  const { size, modules } = generateQRMatrix(text);
  const quiet = opts.quiet ?? 3;
  const fg = opts.fg ?? '#0f172a';
  const bg = opts.bg ?? '#ffffff';
  const total = size + quiet * 2;
  let paths = [];

  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (modules[r][c]) {
        paths.push(`M${c + quiet},${r + quiet}h1v1h-1z`);
      }
    }
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" shape-rendering="crispEdges" role="img" aria-label="QR Code truy cập hồ sơ ca bệnh">
    <rect width="${total}" height="${total}" fill="${bg}" rx="1.5"/>
    <path d="${paths.join('')}" fill="${fg}"/>
  </svg>`;
}

export const ARTISTIC_QR_THEMES = [
  {
    id: 'opg-xray',
    label: 'Phim OPG CBCT',
    imageUrl: './assets/demo_cbct/cbct_sample_opg.png',
    accent: '#0369a1',
    darkColor: '#041226',
    lightAlpha: 0.84,
    tint: 'rgba(14, 165, 233, 0.14)',
    cardGrad: ['#061224', '#0e2948']
  },
  {
    id: 'digital-twin',
    label: 'Digital Twin',
    imageUrl: './assets/icons/png/patient-twin-vision.png',
    accent: '#1d4ed8',
    darkColor: '#05112a',
    lightAlpha: 0.82,
    tint: 'rgba(37, 99, 235, 0.12)',
    cardGrad: ['#07132b', '#142c58']
  },
  {
    id: 'bone-3d',
    label: 'Xương 3D CBCT',
    imageUrl: './assets/icons/png/anatomy-bone-avatar-3d.png',
    accent: '#0f766e',
    darkColor: '#041c1c',
    lightAlpha: 0.82,
    tint: 'rgba(20, 184, 166, 0.12)',
    cardGrad: ['#051c20', '#0d363b']
  },
  {
    id: 'dental-arch',
    label: 'Cung hàm IOS',
    imageUrl: './assets/icons/png/ios-model.png',
    accent: '#0284c7',
    darkColor: '#0a162c',
    lightAlpha: 0.84,
    tint: 'rgba(56, 189, 248, 0.10)',
    cardGrad: ['#0a1830', '#183254']
  },
  {
    id: 'classic',
    label: 'Chuẩn Y khoa',
    imageUrl: '',
    accent: '#1d4ed8',
    darkColor: '#091124',
    lightAlpha: 0.98,
    tint: '',
    cardGrad: ['#0a1428', '#15284a']
  }
];

const qrImageCache = new Map();

function loadQrArtImage(url) {
  if (!url) return Promise.resolve(null);
  if (qrImageCache.has(url)) return qrImageCache.get(url);
  const p = new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
  qrImageCache.set(url, p);
  return p;
}

function drawRoundedRectPath(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

function isInFinderZone(r, c, size) {
  if (r <= 7 && c <= 7) return true;
  if (r <= 7 && c >= size - 8) return true;
  if (r >= size - 8 && c <= 7) return true;
  return false;
}

function isInAlignmentZone(r, c, version) {
  const pos = ALIGNMENT_POS[version] || [];
  for (let i = 0; i < pos.length; i++) {
    for (let j = 0; j < pos.length; j++) {
      if ((i === 0 && j === 0) || (i === 0 && j === pos.length - 1) || (i === pos.length - 1 && j === 0)) continue;
      if (Math.abs(r - pos[i]) <= 2 && Math.abs(c - pos[j]) <= 2) return true;
    }
  }
  return false;
}

/**
 * Render Artistic Medical Record QR Art onto a Canvas / PNG Data URL.
 * Preserves high-contrast module centers + stylized finder eyes so iOS/Android cameras scan reliably
 * while showcasing medical record imagery (CBCT OPG, Digital Twin, 3D Bone, IOS Arch, or custom photo).
 */
export async function renderArtisticQRToDataURL(text, opts = {}) {
  const { size, modules, version } = generateQRMatrix(text);
  const theme = ARTISTIC_QR_THEMES.find((t) => t.id === opts.themeId) || ARTISTIC_QR_THEMES[0];
  const imgUrl = opts.customImageUrl || theme.imageUrl;
  const artImg = await loadQrArtImage(imgUrl);

  const quiet = opts.quiet ?? 2.5;
  const qrPx = opts.sizePx ?? 640;
  const withCardFrame = Boolean(opts.withCardFrame);
  const canvasW = withCardFrame ? 760 : qrPx;
  const canvasH = withCardFrame ? 910 : qrPx;

  const canvas = document.createElement('canvas');
  canvas.width = canvasW;
  canvas.height = canvasH;
  const ctx = canvas.getContext('2d');

  let ox = 0;
  let oy = 0;
  if (withCardFrame) {
    const grad = ctx.createLinearGradient(0, 0, canvasW, canvasH);
    grad.addColorStop(0, theme.cardGrad[0]);
    grad.addColorStop(1, theme.cardGrad[1]);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, canvasW, canvasH);

    // Header
    ctx.fillStyle = '#38bdf8';
    ctx.font = '700 18px Inter, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('MMCR • DIGITAL PATIENT TWIN QR ART', canvasW * 0.5, 44);

    ctx.fillStyle = '#f8fafc';
    ctx.font = '700 26px "Plus Jakarta Sans", Inter, sans-serif';
    ctx.fillText(`${opts.caseBadge || 'Case #001'} • ${opts.patientId || 'VH-2025-001'}`, canvasW * 0.5, 80);

    ox = Math.round((canvasW - qrPx) * 0.5);
    oy = 104;
  }

  // Crisp white quiet-zone container
  ctx.save();
  drawRoundedRectPath(ctx, ox, oy, qrPx, qrPx, 20);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.clip();

  const cell = qrPx / (size + quiet * 2);
  const gridX = ox + quiet * cell;
  const gridY = oy + quiet * cell;
  const gridW = size * cell;

  // 1. Background Medical Record Artwork (cover crop inside QR matrix)
  if (artImg) {
    ctx.save();
    drawRoundedRectPath(ctx, gridX, gridY, gridW, gridW, 10);
    ctx.clip();
    const scale = Math.max(gridW / artImg.width, gridW / artImg.height);
    const dw = artImg.width * scale;
    const dh = artImg.height * scale;
    ctx.filter = 'contrast(1.08) saturate(1.15)';
    ctx.drawImage(artImg, gridX + (gridW - dw) * 0.5, gridY + (gridW - dh) * 0.5, dw, dh);
    ctx.filter = 'none';
    if (theme.tint) {
      ctx.fillStyle = theme.tint;
      ctx.fillRect(gridX, gridY, gridW, gridW);
    }
    ctx.restore();
  }

  // 2. Stylized Finder Patterns (3 corners) with crisp white halo for instant camera lock
  const drawFinderEye = (row, col) => {
    const fx = gridX + col * cell;
    const fy = gridY + row * cell;
    // White separator halo
    ctx.fillStyle = 'rgba(255, 255, 255, 0.96)';
    drawRoundedRectPath(ctx, fx - cell * 0.85, fy - cell * 0.85, cell * 8.7, cell * 8.7, cell * 1.4);
    ctx.fill();
    // Outer 7x7 dark squircle
    ctx.fillStyle = theme.darkColor;
    drawRoundedRectPath(ctx, fx, fy, cell * 7, cell * 7, cell * 1.45);
    ctx.fill();
    // Inner 5x5 white squircle
    ctx.fillStyle = '#ffffff';
    drawRoundedRectPath(ctx, fx + cell, fy + cell, cell * 5, cell * 5, cell * 0.95);
    ctx.fill();
    // Center 3x3 medical accent core
    ctx.fillStyle = theme.accent;
    drawRoundedRectPath(ctx, fx + cell * 2, fy + cell * 2, cell * 3, cell * 3, cell * 0.72);
    ctx.fill();
  };

  drawFinderEye(0, 0);
  drawFinderEye(0, size - 7);
  drawFinderEye(size - 7, 0);

  // 3. Data & Alignment Modules (luminance-preserving halftone micro-dots)
  const isArt = Boolean(artImg);
  const darkDot = isArt ? 0.58 : 0.88;
  const lightDot = 0.52;

  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (isInFinderZone(r, c, size)) continue;
      const dark = modules[r][c] === 1;
      const isAlign = isInAlignmentZone(r, c, version);
      const cx = gridX + (c + 0.5) * cell;
      const cy = gridY + (r + 0.5) * cell;

      if (isAlign) {
        const s = cell * (isArt ? 0.82 : 0.92);
        ctx.fillStyle = dark ? theme.darkColor : 'rgba(255, 255, 255, 0.94)';
        drawRoundedRectPath(ctx, cx - s * 0.5, cy - s * 0.5, s, s, s * 0.25);
        ctx.fill();
        continue;
      }

      if (dark) {
        const s = cell * darkDot;
        ctx.fillStyle = theme.darkColor;
        drawRoundedRectPath(ctx, cx - s * 0.5, cy - s * 0.5, s, s, s * 0.36);
        ctx.fill();
      } else if (isArt) {
        const s = cell * lightDot;
        ctx.fillStyle = `rgba(255, 255, 255, ${theme.lightAlpha})`;
        drawRoundedRectPath(ctx, cx - s * 0.5, cy - s * 0.5, s, s, s * 0.42);
        ctx.fill();
      }
    }
  }

  // 4. Subtle Center Medical Cross Emblem (<= 8% of area, safe within ECC-M)
  const badgeR = gridW * 0.085;
  const midX = gridX + gridW * 0.5;
  const midY = gridY + gridW * 0.5;
  ctx.fillStyle = 'rgba(255, 255, 255, 0.96)';
  ctx.beginPath();
  ctx.arc(midX, midY, badgeR, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = theme.accent;
  ctx.lineWidth = Math.max(2, cell * 0.28);
  ctx.stroke();

  // Crisp medical cross inside center emblem
  const arm = badgeR * 0.52;
  const thick = badgeR * 0.24;
  ctx.fillStyle = theme.accent;
  drawRoundedRectPath(ctx, midX - arm, midY - thick * 0.5, arm * 2, thick, 3);
  ctx.fill();
  drawRoundedRectPath(ctx, midX - thick * 0.5, midY - arm, thick, arm * 2, 3);
  ctx.fill();

  ctx.restore();

  if (withCardFrame) {
    ctx.fillStyle = '#cbd5e1';
    ctx.font = '500 16px Inter, system-ui, sans-serif';
    ctx.textAlign = 'center';
    const diag = String(opts.diagnosis || 'Hồ sơ Số Đa phương thức (3D Facial • IOS • CBCT)').slice(0, 62);
    ctx.fillText(diag, canvasW * 0.5, oy + qrPx + 42);

    ctx.fillStyle = '#7dd3fc';
    ctx.font = '600 15px Inter, system-ui, sans-serif';
    ctx.fillText('Quét bằng Camera iPad / Điện thoại để mở hồ sơ 3D & CBCT Multislice', canvasW * 0.5, oy + qrPx + 74);

    ctx.fillStyle = '#64748b';
    ctx.font = '500 12px JetBrains Mono, monospace';
    ctx.fillText(`${theme.label} • De-identified Clinical QR Art`, canvasW * 0.5, oy + qrPx + 104);
  }

  return canvas.toDataURL('image/png');
}
