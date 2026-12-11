import * as THREE from 'three';

/**
 * Phân tích thông số hình học & hiệu năng của một đối tượng Three.js (Object3D / BufferGeometry)
 * @param {THREE.Object3D} object3D
 * @param {number} rawByteSize
 * @param {number} unitMultiplier - hệ số đổi từ đơn vị gốc sang mm (mm=1, cm=10, m=1000)
 */
export function analyzeObjectMetrics(object3D, rawByteSize = 0, unitMultiplier = 1) {
  let vertices = 0;
  let triangles = 0;
  let meshCount = 0;
  let hasVertexColors = false;
  let hasNormals = true;

  object3D.updateMatrixWorld(true);
  const box = new THREE.Box3();

  object3D.traverse((node) => {
    if (!node.isMesh || !node.geometry) return;
    const geo = node.geometry;
    meshCount++;
    const pos = geo.getAttribute('position');
    if (!pos) return;
    vertices += pos.count;
    if (geo.index) {
      triangles += Math.floor(geo.index.count / 3);
    } else {
      triangles += Math.floor(pos.count / 3);
    }
    if (geo.getAttribute('color')) hasVertexColors = true;
    if (!geo.getAttribute('normal')) hasNormals = false;

    geo.computeBoundingBox();
    if (geo.boundingBox) {
      const worldBox = geo.boundingBox.clone().applyMatrix4(node.matrixWorld);
      box.union(worldBox);
    }
  });

  const size = new THREE.Vector3();
  if (!box.isEmpty()) box.getSize(size);

  const estimatedStlBytes = 84 + triangles * 50;
  let performanceRating = 'Tối ưu Mobile / QR';
  let ratingLevel = 'optimal';
  if (triangles > 80000) {
    performanceRating = 'Rất nặng — Cần giảm đa giác';
    ratingLevel = 'heavy';
  } else if (triangles > 30000) {
    performanceRating = 'Trung bình — Khuyên tối ưu Web';
    ratingLevel = 'moderate';
  }

  return {
    vertices,
    triangles,
    meshCount,
    sizeMM: {
      x: Number((size.x * unitMultiplier).toFixed(1)),
      y: Number((size.y * unitMultiplier).toFixed(1)),
      z: Number((size.z * unitMultiplier).toFixed(1))
    },
    hasVertexColors,
    hasNormals,
    rawByteSize,
    estimatedStlBytes,
    performanceRating,
    ratingLevel
  };
}

/**
 * Hợp nhất nhiều Mesh trong một Object3D (từ OBJ / GLB / STL) thành một BufferGeometry duy nhất
 * để xử lý tối ưu lưới đồng nhất.
 */
export function extractUnifiedGeometry(object3D) {
  object3D.updateMatrixWorld(true);
  const posList = [];
  const colList = [];
  let anyColors = false;

  object3D.traverse((node) => {
    if (!node.isMesh || !node.geometry) return;
    const src = node.geometry;
    const pos = src.getAttribute('position');
    if (!pos) return;
    if (src.getAttribute('color')) anyColors = true;
  });

  object3D.traverse((node) => {
    if (!node.isMesh || !node.geometry) return;
    const src = node.geometry;
    const pos = src.getAttribute('position');
    if (!pos) return;
    const col = src.getAttribute('color');
    const idx = src.index;
    const mat = node.matrixWorld;
    const v = new THREE.Vector3();

    const pushVertex = (vi) => {
      v.fromBufferAttribute(pos, vi).applyMatrix4(mat);
      posList.push(v.x, v.y, v.z);
      if (anyColors) {
        if (col) {
          colList.push(col.getX(vi), col.getY(vi), col.getZ(vi));
        } else {
          colList.push(0.88, 0.88, 0.9);
        }
      }
    };

    if (idx) {
      for (let i = 0; i < idx.count; i++) pushVertex(idx.getX(i));
    } else {
      for (let i = 0; i < pos.count; i++) pushVertex(i);
    }
  });

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.Float32BufferAttribute(posList, 3));
  if (anyColors && colList.length === posList.length) {
    merged.setAttribute('color', new THREE.Float32BufferAttribute(colList, 3));
  }
  merged.computeVertexNormals();
  merged.computeBoundingBox();
  return merged;
}

/**
 * Hàn các đỉnh trùng vị trí (Weld vertices) để chuyển STL rời rạc sang lưới có chỉ mục (Indexed Mesh)
 */
export function weldVertices(geometry, precision = 1e4) {
  const pos = geometry.getAttribute('position');
  if (!pos) return geometry.clone();
  const col = geometry.getAttribute('color');
  const srcIndex = geometry.index;

  const vertMap = new Map();
  const newPos = [];
  const newCol = col ? [] : null;
  const newIndices = [];

  const getOrAdd = (vi) => {
    const x = pos.getX(vi);
    const y = pos.getY(vi);
    const z = pos.getZ(vi);
    const key = `${Math.round(x * precision)}_${Math.round(y * precision)}_${Math.round(z * precision)}`;
    let mapped = vertMap.get(key);
    if (mapped === undefined) {
      mapped = newPos.length / 3;
      vertMap.set(key, mapped);
      newPos.push(x, y, z);
      if (newCol) newCol.push(col.getX(vi), col.getY(vi), col.getZ(vi));
    }
    return mapped;
  };

  const count = srcIndex ? srcIndex.count : pos.count;
  for (let i = 0; i + 2 < count; i += 3) {
    const a = getOrAdd(srcIndex ? srcIndex.getX(i) : i);
    const b = getOrAdd(srcIndex ? srcIndex.getX(i + 1) : i + 1);
    const c = getOrAdd(srcIndex ? srcIndex.getX(i + 2) : i + 2);
    if (a !== b && b !== c && c !== a) {
      newIndices.push(a, b, c);
    }
  }

  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(newPos, 3));
  if (newCol) out.setAttribute('color', new THREE.Float32BufferAttribute(newCol, 3));
  out.setIndex(newIndices);
  out.computeVertexNormals();
  return out;
}

/**
 * Thuật toán Giảm đa giác (Spatial Grid Vertex Clustering) tốc độ cao cho WebGL & Mobile
 * Giữ nguyên tỷ lệ hình thái giải phẫu và màu đỉnh (nếu có).
 */
export function decimateGeometry(geometry, detailRatio = 0.6) {
  if (detailRatio >= 0.99) {
    return geometry.clone();
  }

  const ratio = Math.max(0.15, Math.min(1.0, detailRatio));
  const posAttr = geometry.getAttribute('position');
  if (!posAttr) return geometry.clone();

  const srcTriCount = geometry.index ? geometry.index.count / 3 : posAttr.count / 3;
  if (srcTriCount < 150) return geometry.clone();

  geometry.computeBoundingBox();
  const box = geometry.boundingBox;
  const size = new THREE.Vector3();
  box.getSize(size);
  const maxDim = Math.max(size.x, size.y, size.z) || 1;

  const targetTriangles = Math.max(80, Math.floor(srcTriCount * ratio));
  // Ước lượng độ phân giải lưới ban đầu theo số tam giác đích
  let gridRes = Math.max(10, Math.round(Math.sqrt(targetTriangles * 0.25)));

  let result = runClusteringPass(geometry, box.min, maxDim, gridRes);
  let outTris = result.index ? result.index.count / 3 : 0;

  // Hiệu chỉnh thêm 1 lần nếu chênh lệch > 20% so với mục tiêu
  if (outTris > 0 && Math.abs(outTris - targetTriangles) / targetTriangles > 0.22) {
    const scaleFactor = Math.sqrt(targetTriangles / outTris);
    const adjustedRes = Math.max(8, Math.round(gridRes * scaleFactor));
    if (adjustedRes !== gridRes) {
      result.dispose();
      result = runClusteringPass(geometry, box.min, maxDim, adjustedRes);
    }
  }

  result.computeVertexNormals();
  result.computeBoundingBox();
  return result;
}

function runClusteringPass(geometry, minBound, maxDim, gridRes) {
  const pos = geometry.getAttribute('position');
  const col = geometry.getAttribute('color');
  const idx = geometry.index;
  const cellSize = maxDim / gridRes;

  const cellMap = new Map();
  const accumPos = [];
  const accumCol = col ? [] : null;
  const accumCount = [];

  const totalVerts = pos.count;
  const vertToCell = new Int32Array(totalVerts);

  for (let i = 0; i < totalVerts; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const gx = Math.floor((x - minBound.x) / cellSize);
    const gy = Math.floor((y - minBound.y) / cellSize);
    const gz = Math.floor((z - minBound.z) / cellSize);
    const key = `${gx}_${gy}_${gz}`;

    let cid = cellMap.get(key);
    if (cid === undefined) {
      cid = accumCount.length;
      cellMap.set(key, cid);
      accumPos.push(x, y, z);
      if (accumCol) accumCol.push(col.getX(i), col.getY(i), col.getZ(i));
      accumCount.push(1);
    } else {
      const p3 = cid * 3;
      accumPos[p3] += x;
      accumPos[p3 + 1] += y;
      accumPos[p3 + 2] += z;
      if (accumCol) {
        accumCol[p3] += col.getX(i);
        accumCol[p3 + 1] += col.getY(i);
        accumCol[p3 + 2] += col.getZ(i);
      }
      accumCount[cid]++;
    }
    vertToCell[i] = cid;
  }

  const finalPos = new Float32Array(accumCount.length * 3);
  const finalCol = accumCol ? new Float32Array(accumCount.length * 3) : null;
  for (let cid = 0; cid < accumCount.length; cid++) {
    const cnt = accumCount[cid];
    const p3 = cid * 3;
    finalPos[p3] = accumPos[p3] / cnt;
    finalPos[p3 + 1] = accumPos[p3 + 1] / cnt;
    finalPos[p3 + 2] = accumPos[p3 + 2] / cnt;
    if (finalCol) {
      finalCol[p3] = accumCol[p3] / cnt;
      finalCol[p3 + 1] = accumCol[p3 + 1] / cnt;
      finalCol[p3 + 2] = accumCol[p3 + 2] / cnt;
    }
  }

  const count = idx ? idx.count : totalVerts;
  const newIndices = [];
  for (let i = 0; i + 2 < count; i += 3) {
    const ca = vertToCell[idx ? idx.getX(i) : i];
    const cb = vertToCell[idx ? idx.getX(i + 1) : i + 1];
    const cc = vertToCell[idx ? idx.getX(i + 2) : i + 2];
    if (ca !== cb && cb !== cc && cc !== ca) {
      newIndices.push(ca, cb, cc);
    }
  }

  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(finalPos, 3));
  if (finalCol) out.setAttribute('color', new THREE.BufferAttribute(finalCol, 3));
  out.setIndex(newIndices);
  return out;
}

/**
 * Làm mịn bề mặt không co ngót (Taubin Smoothing: lambda/mu pass)
 * Bảo toàn thể tích giải phẫu và giảm nhiễu lưới quét smartphone/photogrammetry.
 */
export function smoothGeometry(geometry, iterations = 1) {
  if (iterations <= 0) return geometry.clone();

  // Cần lưới có chỉ mục hợp nhất đỉnh để lan truyền độ mượt qua các cạnh
  const welded = geometry.index ? geometry.clone() : weldVertices(geometry, 1e3);
  const pos = welded.getAttribute('position');
  const idx = welded.index;
  if (!pos || !idx) return welded;

  const vCount = pos.count;
  const neighbors = Array.from({ length: vCount }, () => new Set());
  for (let i = 0; i + 2 < idx.count; i += 3) {
    const a = idx.getX(i);
    const b = idx.getX(i + 1);
    const c = idx.getX(i + 2);
    neighbors[a].add(b).add(c);
    neighbors[b].add(a).add(c);
    neighbors[c].add(a).add(b);
  }

  const arr = pos.array;
  const temp = new Float32Array(arr.length);

  const applyPass = (factor) => {
    temp.set(arr);
    for (let v = 0; v < vCount; v++) {
      const nb = neighbors[v];
      if (nb.size === 0) continue;
      let sx = 0, sy = 0, sz = 0;
      for (const u of nb) {
        const u3 = u * 3;
        sx += arr[u3];
        sy += arr[u3 + 1];
        sz += arr[u3 + 2];
      }
      const inv = 1 / nb.size;
      const v3 = v * 3;
      temp[v3] = arr[v3] + factor * (sx * inv - arr[v3]);
      temp[v3 + 1] = arr[v3 + 1] + factor * (sy * inv - arr[v3 + 1]);
      temp[v3 + 2] = arr[v3 + 2] + factor * (sz * inv - arr[v3 + 2]);
    }
    arr.set(temp);
  };

  const steps = Math.min(4, Math.max(1, Math.round(iterations)));
  for (let it = 0; it < steps; it++) {
    applyPass(0.45);
    applyPass(-0.42); // Pha chống co ngót Taubin
  }

  pos.needsUpdate = true;
  welded.computeVertexNormals();
  welded.computeBoundingBox();
  return welded;
}

/**
 * Đảo chiều mặt tam giác (Flip Winding Order) khi file 3D bị lộn mặt trong ra ngoài
 */
export function flipGeometryWinding(geometry) {
  const out = geometry.clone();
  const idx = out.index;
  if (idx) {
    const arr = idx.array;
    for (let i = 0; i + 2 < arr.length; i += 3) {
      const tmp = arr[i + 1];
      arr[i + 1] = arr[i + 2];
      arr[i + 2] = tmp;
    }
    idx.needsUpdate = true;
  } else {
    const pos = out.getAttribute('position');
    const arr = pos.array;
    for (let i = 0; i + 8 < arr.length; i += 9) {
      for (let k = 0; k < 3; k++) {
        const tmp = arr[i + 3 + k];
        arr[i + 3 + k] = arr[i + 6 + k];
        arr[i + 6 + k] = tmp;
      }
    }
    pos.needsUpdate = true;
  }
  out.computeVertexNormals();
  return out;
}

/**
 * Xuất đối tượng Three.js sang định dạng văn bản Wavefront .OBJ chuẩn
 */
export function exportObjectToOBJ(object3D) {
  object3D.updateMatrixWorld(true);
  const lines = ['# Exported by MMCR 3D Upload & Mesh Optimization Studio'];
  let vertexOffset = 1;
  const v = new THREE.Vector3();
  const n = new THREE.Vector3();
  const normalMat = new THREE.Matrix3();

  object3D.traverse((node) => {
    if (!node.isMesh || !node.geometry || !node.visible) return;
    const geo = node.geometry;
    const pos = geo.getAttribute('position');
    if (!pos) return;
    if (!geo.getAttribute('normal')) geo.computeVertexNormals();
    const norm = geo.getAttribute('normal');
    const idx = geo.index;

    lines.push(`o ${node.name || 'anatomical_layer'}`);
    normalMat.getNormalMatrix(node.matrixWorld);

    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(node.matrixWorld);
      lines.push(`v ${v.x.toFixed(4)} ${v.y.toFixed(4)} ${v.z.toFixed(4)}`);
    }
    for (let i = 0; i < norm.count; i++) {
      n.fromBufferAttribute(norm, i).applyMatrix3(normalMat).normalize();
      lines.push(`vn ${n.x.toFixed(4)} ${n.y.toFixed(4)} ${n.z.toFixed(4)}`);
    }

    const triCount = idx ? idx.count : pos.count;
    for (let i = 0; i + 2 < triCount; i += 3) {
      const a = (idx ? idx.getX(i) : i) + vertexOffset;
      const b = (idx ? idx.getX(i + 1) : i + 1) + vertexOffset;
      const c = (idx ? idx.getX(i + 2) : i + 2) + vertexOffset;
      lines.push(`f ${a}//${a} ${b}//${b} ${c}//${c}`);
    }

    vertexOffset += pos.count;
  });

  return lines.join('\n');
}

export function formatBytes(bytes) {
  if (!bytes || bytes <= 0) return '0 KB';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
