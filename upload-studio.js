import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { PLYLoader } from 'three/addons/loaders/PLYLoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { STLExporter } from 'three/addons/exporters/STLExporter.js';

import {
  analyzeObjectMetrics,
  decimateGeometry,
  exportObjectToOBJ,
  extractUnifiedGeometry,
  flipGeometryWinding,
  formatBytes,
  smoothGeometry
} from './mesh-optimizer.js';
import { saveCaseModelBinary } from './storage-db.js';

const MATERIAL_PRESETS = {
  original: { label: 'Màu gốc / Đỉnh', color: 0xe2e8f0, roughness: 0.56, metalness: 0.02, clearcoat: 0.04 },
  enamel:   { label: 'Men răng PBR', color: 0xfaf5e8, roughness: 0.22, metalness: 0.02, clearcoat: 0.65 },
  skin:     { label: 'Mô mềm khuôn mặt', color: 0xe6b89c, roughness: 0.48, metalness: 0.0, clearcoat: 0.12 },
  bone:     { label: 'Xương sọ mặt', color: 0xe9dec8, roughness: 0.62, metalness: 0.02, clearcoat: 0.0 },
  gingiva:  { label: 'Nướu giải phẫu', color: 0xd97383, roughness: 0.42, metalness: 0.0, clearcoat: 0.35 },
  titanium: { label: 'Titanium / Implant', color: 0xcbd5e1, roughness: 0.22, metalness: 0.88, clearcoat: 0.2 },
  xray:     { label: 'Bán trong suốt X-Ray', color: 0x38bdf8, roughness: 0.2, metalness: 0.05, clearcoat: 0.3 }
};

export class UploadStudioController {
  constructor(domIds, callbacks = {}) {
    this.domIds = domIds;
    this.callbacks = callbacks;

    this.stageEl = document.getElementById(domIds.canvasContainer);
    this.layers = [];
    this.selectedLayerId = null;
    this.unitMultiplier = 1; // 1=mm, 10=cm, 1000=m
    this.showWireframe = false;
    this.showGrid = true;
    this.showAxes = true;

    this.initScene();
    this.bindUI();
    this.renderLayersList();
    this.updateDiagnostics();
  }

  initScene() {
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#08101e');

    this.camera = new THREE.PerspectiveCamera(40, 1, 0.05, 200);
    this.camera.position.set(2.8, 1.4, 5.4);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.stageEl.appendChild(this.renderer.domElement);

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.envRT = pmrem.fromScene(new RoomEnvironment(), 0.04);
    this.scene.environment = this.envRT.texture;
    pmrem.dispose();

    const key = new THREE.DirectionalLight(0xfff6ec, 2.0);
    key.position.set(4, 6, 5);
    const rim = new THREE.DirectionalLight(0x38bdf8, 1.25);
    rim.position.set(-5, 3, -4);
    const fill = new THREE.HemisphereLight(0xdbeafe, 0x0f172a, 0.7);
    this.scene.add(key, rim, fill);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.07;

    this.modelRoot = new THREE.Group();
    this.scene.add(this.modelRoot);

    this.gridHelper = new THREE.GridHelper(6, 12, 0x0ea5e9, 0x1e293b);
    this.gridHelper.position.y = -1.6;
    this.scene.add(this.gridHelper);

    this.axesHelper = new THREE.AxesHelper(1.8);
    this.axesHelper.position.set(-2.2, -1.58, -2.2);
    this.scene.add(this.axesHelper);

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(this.stageEl);
    this.resize();
    this.animate();
  }

  resize() {
    if (!this.stageEl) return;
    const rect = this.stageEl.getBoundingClientRect();
    const w = Math.max(rect.width, 280);
    const h = Math.max(rect.height, 280);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
  }

  animate() {
    this._raf = requestAnimationFrame(() => this.animate());
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }

  bindUI() {
    const dropzone = document.getElementById(this.domIds.dropzone);
    const fileInput = document.getElementById(this.domIds.fileInput);
    const texInput = document.getElementById(this.domIds.textureInput);

    // Kéo-thả file 3D vào Dropzone hoặc Sân khấu 3D
    [dropzone, this.stageEl].forEach((zone) => {
      if (!zone) return;
      zone.addEventListener('dragover', (e) => {
        e.preventDefault();
        dropzone?.classList.add('dragover');
      });
      zone.addEventListener('dragleave', () => dropzone?.classList.remove('dragover'));
      zone.addEventListener('drop', (e) => {
        e.preventDefault();
        dropzone?.classList.remove('dragover');
        const files = Array.from(e.dataTransfer?.files || []);
        if (files.length) this.handleFiles(files);
      });
    });

    dropzone?.addEventListener('click', (e) => {
      if (e.target.closest('button')) return;
      fileInput?.click();
    });

    document.getElementById(this.domIds.btnBrowse)?.addEventListener('click', () => fileInput?.click());
    fileInput?.addEventListener('change', (e) => {
      const files = Array.from(e.target.files || []);
      if (files.length) this.handleFiles(files);
      e.target.value = '';
    });

    texInput?.addEventListener('change', async (e) => {
      const imgFile = e.target.files?.[0];
      const layer = this.getSelectedLayer();
      if (!imgFile || !layer) return;
      const url = URL.createObjectURL(imgFile);
      const tex = await new THREE.TextureLoader().loadAsync(url);
      tex.colorSpace = THREE.SRGBColorSpace;
      layer.customTexture = tex;
      this.applyLayerVisualMaterial(layer);
      this.callbacks.onNotify?.(`Đã gắn ảnh bề mặt ${imgFile.name} cho lớp ${layer.name}`);
      e.target.value = '';
    });

    // Mẫu 3D High-Poly thử nghiệm
    document.getElementById(this.domIds.btnLoadSample)?.addEventListener('click', () => {
      this.loadSampleHighPolyScan();
    });

    // Thanh công cụ góc nhìn & đối chiếu lưới
    document.querySelectorAll(`#${this.domIds.viewBar} [data-studio-cam]`).forEach((btn) => {
      btn.addEventListener('click', () => this.setCameraView(btn.dataset.studioCam));
    });

    document.getElementById(this.domIds.btnToggleWire)?.addEventListener('click', (e) => {
      this.showWireframe = !this.showWireframe;
      e.currentTarget.classList.toggle('active', this.showWireframe);
      this.layers.forEach((l) => this.applyLayerVisualMaterial(l));
    });

    document.getElementById(this.domIds.btnToggleGrid)?.addEventListener('click', (e) => {
      this.showGrid = !this.showGrid;
      this.gridHelper.visible = this.showGrid;
      e.currentTarget.classList.toggle('active', this.showGrid);
    });

    document.getElementById(this.domIds.btnToggleAxes)?.addEventListener('click', (e) => {
      this.showAxes = !this.showAxes;
      this.axesHelper.visible = this.showAxes;
      e.currentTarget.classList.toggle('active', this.showAxes);
    });

    // Thanh trượt tối ưu đa giác (Decimation)
    const decimateSlider = document.getElementById(this.domIds.decimateSlider);
    decimateSlider?.addEventListener('input', (e) => {
      const pct = Number(e.target.value);
      document.getElementById(this.domIds.decimateLabel).textContent = `${pct}%`;
      const layer = this.getSelectedLayer();
      if (!layer) return;
      layer.detailRatio = pct / 100;
      this.rebuildLayerGeometry(layer);
    });

    document.querySelectorAll('[data-decimate-preset]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const pct = Number(btn.dataset.decimatePreset);
        if (decimateSlider) decimateSlider.value = pct;
        document.getElementById(this.domIds.decimateLabel).textContent = `${pct}%`;
        const layer = this.getSelectedLayer();
        if (!layer) return;
        layer.detailRatio = pct / 100;
        this.rebuildLayerGeometry(layer);
      });
    });

    // Làm mịn bề mặt (Taubin Smoothing)
    const smoothSlider = document.getElementById(this.domIds.smoothSlider);
    smoothSlider?.addEventListener('input', (e) => {
      const steps = Number(e.target.value);
      document.getElementById(this.domIds.smoothLabel).textContent = `${steps} bước`;
      const layer = this.getSelectedLayer();
      if (!layer) return;
      layer.smoothSteps = steps;
      this.rebuildLayerGeometry(layer);
    });

    // Xoay trục ±90 độ, Căn tâm, Đảo mặt
    document.querySelectorAll('[data-rot-axis]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const layer = this.getSelectedLayer();
        if (!layer) return;
        const axis = btn.dataset.rotAxis;
        const deg = Number(btn.dataset.rotDeg);
        layer[`rot${axis}`] = (layer[`rot${axis}`] + deg) % 360;
        this.rebuildLayerGeometry(layer);
        this.fitCameraToModel();
      });
    });

    document.getElementById(this.domIds.btnFlipNormals)?.addEventListener('click', () => {
      const layer = this.getSelectedLayer();
      if (!layer) return;
      layer.flipWinding = !layer.flipWinding;
      this.rebuildLayerGeometry(layer);
      this.callbacks.onNotify?.('Đã đảo chiều pháp tuyến bề mặt (Flip Normals)');
    });

    document.getElementById(this.domIds.btnCenterModel)?.addEventListener('click', () => {
      this.normalizeSceneScaleAndCenter();
      this.fitCameraToModel();
      this.callbacks.onNotify?.('Đã căn giữa tâm tọa độ & vừa khung nhìn');
    });

    // Đơn vị gốc (mm / cm / m)
    document.getElementById(this.domIds.unitSelect)?.addEventListener('change', (e) => {
      this.unitMultiplier = Number(e.target.value) || 1;
      this.updateDiagnostics();
    });

    // Vật liệu & độ mờ đục
    document.getElementById(this.domIds.materialSelect)?.addEventListener('change', (e) => {
      const layer = this.getSelectedLayer();
      if (!layer) return;
      layer.materialKey = e.target.value;
      this.applyLayerVisualMaterial(layer);
    });

    document.getElementById(this.domIds.opacitySlider)?.addEventListener('input', (e) => {
      const val = Number(e.target.value);
      document.getElementById(this.domIds.opacityLabel).textContent = `${val}%`;
      const layer = this.getSelectedLayer();
      if (!layer) return;
      layer.opacity = val / 100;
      this.applyLayerVisualMaterial(layer);
    });

    // Xuất STL / OBJ & Gắn vào hồ sơ ca bệnh
    document.getElementById(this.domIds.btnExportStl)?.addEventListener('click', () => this.exportOptimizedSTL());
    document.getElementById(this.domIds.btnExportObj)?.addEventListener('click', () => this.exportOptimizedOBJ());
    document.getElementById(this.domIds.btnAttachCase)?.addEventListener('click', () => this.attachToSelectedCase());
  }

  async handleFiles(files) {
    for (const file of files) {
      const ext = file.name.split('.').pop().toLowerCase();
      if (!['stl', 'obj', 'ply', 'glb', 'gltf'].includes(ext)) {
        this.callbacks.onNotify?.(`Bỏ qua ${file.name}: chỉ hỗ trợ .STL, .OBJ, .PLY, .GLB, .GLTF`);
        continue;
      }
      try {
        await this.loadFileAsLayer(file, ext);
        this.callbacks.onNotify?.(`Đã nạp tệp 3D: ${file.name}`);
      } catch (err) {
        this.callbacks.onNotify?.(`Lỗi đọc tệp ${file.name}: ${err.message}`);
      }
    }
  }

  async loadFileAsLayer(file, ext) {
    let parsedObj = null;

    if (ext === 'stl') {
      const buf = await file.arrayBuffer();
      const geo = new STLLoader().parse(buf);
      parsedObj = new THREE.Mesh(geo);
    } else if (ext === 'obj') {
      const text = await file.text();
      parsedObj = new OBJLoader().parse(text);
    } else if (ext === 'ply') {
      const buf = await file.arrayBuffer();
      const geo = new PLYLoader().parse(buf);
      parsedObj = new THREE.Mesh(geo);
    } else if (ext === 'glb' || ext === 'gltf') {
      const buf = await file.arrayBuffer();
      const gltf = await new GLTFLoader().parseAsync(buf, '');
      parsedObj = gltf.scene;
    }

    const unifiedGeo = extractUnifiedGeometry(parsedObj);
    const defaultMat = ext === 'ply' && unifiedGeo.getAttribute('color') ? 'original' : 'bone';
    this.addGeometryLayer(file.name, ext.toUpperCase(), file.size, unifiedGeo, defaultMat);
  }

  loadSampleHighPolyScan() {
    // Tạo mô hình mẫu Quét 3D khuôn mặt mật độ cao (~34,800 tam giác) để test tối ưu lưới
    const segU = 132;
    const segV = 132;
    const positions = [];
    const colors = [];
    const indices = [];

    for (let iv = 0; iv <= segV; iv++) {
      const v = (iv / segV) * 2 - 1;
      for (let iu = 0; iu <= segU; iu++) {
        const u = (iu / segU) * 2 - 1;
        const angle = u * 1.25;
        const wProf = 58 * (1 - 0.16 * v * v) * (v < -0.35 ? (1 - (-0.35 - v) * 0.42) : 1);
        const x = Math.sin(angle) * wProf;
        const y = v * 68 + 4;
        let z = Math.cos(angle) * 56 - 6;

        // Gò mũi, hố mắt, gò má, môi và nhiễu quét nhẹ (high-frequency noise)
        const nose = Math.exp(-((u * u) / 0.045 + ((v - 0.05) ** 2) / 0.14));
        const eyeL = Math.exp(-(((u - 0.36) ** 2) / 0.03 + ((v - 0.26) ** 2) / 0.025));
        const eyeR = Math.exp(-(((u + 0.36) ** 2) / 0.03 + ((v - 0.26) ** 2) / 0.025));
        const lipU = Math.exp(-((u * u) / 0.08 + ((v + 0.28) ** 2) / 0.008));
        const lipL = Math.exp(-((u * u) / 0.07 + ((v + 0.42) ** 2) / 0.01));
        const chin = Math.exp(-((u * u) / 0.08 + ((v + 0.72) ** 2) / 0.035));
        const scanNoise = Math.sin(u * 48) * Math.cos(v * 48) * 0.45;

        z += nose * 18 - (eyeL + eyeR) * 7 + lipU * 8 + lipL * 7.5 + chin * 7 + scanNoise;
        positions.push(x, y, z);

        // Vertex colors gần giống scan mặt thực tế
        const isLip = lipU + lipL > 0.35;
        if (isLip) {
          colors.push(0.76, 0.38, 0.42);
        } else {
          colors.push(0.82, 0.62, 0.51);
        }
      }
    }

    for (let iv = 0; iv < segV; iv++) {
      for (let iu = 0; iu < segU; iu++) {
        const a = iv * (segU + 1) + iu;
        const b = a + 1;
        const c = a + (segU + 1);
        const d = c + 1;
        indices.push(a, b, d, a, d, c);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setIndex(indices);
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    geo.computeVertexNormals();
    geo.computeBoundingBox();

    const triCount = indices.length / 3;
    this.addGeometryLayer('Facial_Scan_HighPoly_Demo.ply', 'PLY', 84 + triCount * 50, geo, 'original');
    this.callbacks.onNotify?.('Đã nạp mẫu quét khuôn mặt High-Poly (~33,800 mặt) — hãy thử giảm đa giác hoặc làm mịn!');
  }

  addGeometryLayer(name, format, rawBytes, originalGeo, materialKey = 'bone') {
    const id = `layer-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const mesh = new THREE.Mesh(originalGeo.clone(), new THREE.MeshPhysicalMaterial());
    mesh.name = name;

    const layer = {
      id,
      name,
      format,
      rawBytes,
      originalGeo,
      workingGeo: originalGeo.clone(),
      mesh,
      visible: true,
      materialKey,
      opacity: 1,
      detailRatio: 1,
      smoothSteps: 0,
      flipWinding: false,
      rotX: 0,
      rotY: 0,
      rotZ: 0,
      customTexture: null
    };

    this.layers.push(layer);
    this.modelRoot.add(mesh);
    this.selectedLayerId = id;

    this.normalizeSceneScaleAndCenter();
    this.applyLayerVisualMaterial(layer);
    this.syncControlsToSelectedLayer();
    this.renderLayersList();
    this.updateDiagnostics();
    this.fitCameraToModel();
  }

  getSelectedLayer() {
    return this.layers.find((l) => l.id === this.selectedLayerId) || this.layers[0] || null;
  }

  rebuildLayerGeometry(layer) {
    if (!layer) return;
    let geo = layer.originalGeo.clone();

    if (layer.detailRatio < 0.99) {
      const decimated = decimateGeometry(geo, layer.detailRatio);
      geo.dispose();
      geo = decimated;
    }

    if (layer.smoothSteps > 0) {
      const smoothed = smoothGeometry(geo, layer.smoothSteps);
      geo.dispose();
      geo = smoothed;
    }

    if (layer.rotX || layer.rotY || layer.rotZ) {
      const euler = new THREE.Euler(
        THREE.MathUtils.degToRad(layer.rotX),
        THREE.MathUtils.degToRad(layer.rotY),
        THREE.MathUtils.degToRad(layer.rotZ)
      );
      geo.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(euler));
    }

    if (layer.flipWinding) {
      const flipped = flipGeometryWinding(geo);
      geo.dispose();
      geo = flipped;
    }

    geo.computeVertexNormals();
    geo.computeBoundingBox();

    layer.workingGeo?.dispose();
    layer.workingGeo = geo;
    layer.mesh.geometry = geo;

    this.normalizeSceneScaleAndCenter();
    this.updateDiagnostics();
  }

  normalizeSceneScaleAndCenter() {
    if (!this.layers.length) return;
    this.modelRoot.position.set(0, 0, 0);
    this.modelRoot.scale.setScalar(1);
    this.modelRoot.updateMatrixWorld(true);

    const box = new THREE.Box3();
    this.layers.forEach((l) => {
      if (l.visible) {
        l.mesh.geometry.computeBoundingBox();
        if (l.mesh.geometry.boundingBox) box.union(l.mesh.geometry.boundingBox);
      }
    });

    if (box.isEmpty()) return;
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    const maxDim = Math.max(size.x, size.y, size.z) || 1;
    const scale = 3.2 / maxDim;

    this.modelRoot.scale.setScalar(scale);
    this.modelRoot.position.copy(center).multiplyScalar(-scale);
  }

  applyLayerVisualMaterial(layer) {
    if (!layer) return;
    const preset = MATERIAL_PRESETS[layer.materialKey] || MATERIAL_PRESETS.bone;
    const hasColors = !!layer.workingGeo?.getAttribute('color');
    const useVColor = layer.materialKey === 'original' && hasColors;
    const isXray = layer.materialKey === 'xray';

    const mat = new THREE.MeshPhysicalMaterial({
      color: useVColor ? 0xffffff : preset.color,
      vertexColors: useVColor,
      map: layer.customTexture || null,
      roughness: preset.roughness,
      metalness: preset.metalness,
      clearcoat: preset.clearcoat,
      transparent: isXray || layer.opacity < 0.99,
      opacity: isXray ? Math.min(layer.opacity, 0.38) : layer.opacity,
      depthWrite: !(isXray || layer.opacity < 0.99),
      wireframe: this.showWireframe,
      side: THREE.DoubleSide
    });

    layer.mesh.material?.dispose();
    layer.mesh.material = mat;
    layer.mesh.visible = layer.visible;
  }

  syncControlsToSelectedLayer() {
    const layer = this.getSelectedLayer();
    const decimateSlider = document.getElementById(this.domIds.decimateSlider);
    const smoothSlider = document.getElementById(this.domIds.smoothSlider);
    const matSelect = document.getElementById(this.domIds.materialSelect);
    const opSlider = document.getElementById(this.domIds.opacitySlider);

    if (!layer) return;
    if (decimateSlider) decimateSlider.value = Math.round(layer.detailRatio * 100);
    document.getElementById(this.domIds.decimateLabel).textContent = `${Math.round(layer.detailRatio * 100)}%`;
    if (smoothSlider) smoothSlider.value = layer.smoothSteps;
    document.getElementById(this.domIds.smoothLabel).textContent = `${layer.smoothSteps} bước`;
    if (matSelect) matSelect.value = layer.materialKey;
    if (opSlider) opSlider.value = Math.round(layer.opacity * 100);
    document.getElementById(this.domIds.opacityLabel).textContent = `${Math.round(layer.opacity * 100)}%`;
  }

  renderLayersList() {
    const listEl = document.getElementById(this.domIds.layersList);
    if (!listEl) return;

    if (!this.layers.length) {
      listEl.innerHTML = `<div style="font-size:12.5px; color:var(--text-muted); padding:10px 0;">Chưa có tệp 3D nào được nạp. Hãy kéo-thả tệp .STL/.OBJ/.PLY/.GLB hoặc nạp mẫu thử nghiệm.</div>`;
      return;
    }

    listEl.innerHTML = this.layers.map((l) => {
      const active = l.id === this.selectedLayerId;
      const tris = l.workingGeo.index ? l.workingGeo.index.count / 3 : l.workingGeo.getAttribute('position').count / 3;
      return `
        <div class="studio-layer-item ${active ? 'active' : ''}" data-select-layer="${l.id}">
          <div style="min-width:0; flex:1;">
            <div style="display:flex; align-items:center; gap:6px;">
              <span class="badge badge-slate" style="font-size:10px;">${l.format}</span>
              <strong style="font-size:12.5px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${l.name}</strong>
            </div>
            <div style="font-size:11px; color:var(--text-secondary); margin-top:2px;">
              ${Math.round(tris).toLocaleString()} tam giác • Tỷ lệ ${Math.round(l.detailRatio * 100)}%
            </div>
          </div>
          <div style="display:flex; gap:4px;">
            <button type="button" class="btn-sm" data-toggle-vis="${l.id}" title="Ẩn/Hiện lớp">${l.visible ? '👁' : '🚫'}</button>
            <button type="button" class="btn-sm btn-danger" data-del-layer="${l.id}" title="Xóa lớp">✕</button>
          </div>
        </div>
      `;
    }).join('');

    listEl.querySelectorAll('[data-select-layer]').forEach((item) => {
      item.addEventListener('click', (e) => {
        if (e.target.closest('button')) return;
        this.selectedLayerId = item.dataset.selectLayer;
        this.syncControlsToSelectedLayer();
        this.renderLayersList();
        this.updateDiagnostics();
      });
    });

    listEl.querySelectorAll('[data-toggle-vis]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const layer = this.layers.find((x) => x.id === btn.dataset.toggleVis);
        if (!layer) return;
        layer.visible = !layer.visible;
        layer.mesh.visible = layer.visible;
        this.renderLayersList();
        this.updateDiagnostics();
      });
    });

    listEl.querySelectorAll('[data-del-layer]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = this.layers.findIndex((x) => x.id === btn.dataset.delLayer);
        if (idx === -1) return;
        const [removed] = this.layers.splice(idx, 1);
        this.modelRoot.remove(removed.mesh);
        removed.originalGeo?.dispose();
        removed.workingGeo?.dispose();
        removed.mesh.material?.dispose();
        if (this.selectedLayerId === removed.id) {
          this.selectedLayerId = this.layers[0]?.id || null;
        }
        this.syncControlsToSelectedLayer();
        this.renderLayersList();
        this.updateDiagnostics();
      });
    });
  }

  updateDiagnostics() {
    const box = document.getElementById(this.domIds.diagnosticsBox);
    if (!box) return;

    if (!this.layers.length) {
      box.innerHTML = `<div style="font-size:12.5px; color:var(--text-muted);">Chờ nạp tệp 3D để phân tích số đỉnh, tam giác, kích thước thực tế và đề xuất tối ưu.</div>`;
      return;
    }

    // Tính tổng các lớp hiển thị hiện tại & so sánh với gốc
    let origTris = 0;
    let origBytes = 0;
    const origGroup = new THREE.Group();
    const curGroup = new THREE.Group();

    this.layers.forEach((l) => {
      if (!l.visible) return;
      const ot = l.originalGeo.index ? l.originalGeo.index.count / 3 : l.originalGeo.getAttribute('position').count / 3;
      origTris += ot;
      origBytes += l.rawBytes || (84 + ot * 50);

      // Tạo node ảo không scale để đọc kích thước gốc chính xác
      const m = new THREE.Mesh(l.workingGeo);
      curGroup.add(m);
    });

    const curStats = analyzeObjectMetrics(curGroup, origBytes, this.unitMultiplier);
    const origStlEst = 84 + origTris * 50;
    const savedPct = origTris > 0 ? Math.max(0, Math.round((1 - curStats.triangles / origTris) * 100)) : 0;

    const badgeClass =
      curStats.ratingLevel === 'optimal' ? 'badge-teal' :
      curStats.ratingLevel === 'moderate' ? 'badge-amber' : 'badge-rose';

    box.innerHTML = `
      <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;">
        <strong style="font-size:12.5px; color:var(--accent);">Chẩn đoán Lưới Real-time</strong>
        <span class="badge ${badgeClass}">${curStats.performanceRating}</span>
      </div>
      <div class="diag-grid">
        <div class="diag-cell">
          <span>Số tam giác</span>
          <strong>${curStats.triangles.toLocaleString()}</strong>
          <small>${savedPct > 0 ? `Giảm ${savedPct}% từ ${origTris.toLocaleString()}` : 'Độ phân giải gốc'}</small>
        </div>
        <div class="diag-cell">
          <span>Số đỉnh (Vertices)</span>
          <strong>${curStats.vertices.toLocaleString()}</strong>
          <small>${curStats.hasVertexColors ? 'Có màu đỉnh RGB' : 'Bề mặt đơn sắc'}</small>
        </div>
        <div class="diag-cell">
          <span>Dung lượng STL tối ưu</span>
          <strong>${formatBytes(curStats.estimatedStlBytes)}</strong>
          <small>Gốc: ${formatBytes(origStlEst)}</small>
        </div>
        <div class="diag-cell">
          <span>Kích thước (${this.unitMultiplier === 1 ? 'mm' : this.unitMultiplier === 10 ? 'cm' : 'm'})</span>
          <strong>${curStats.sizeMM.x} × ${curStats.sizeMM.y}</strong>
          <small>Chiều sâu Z: ${curStats.sizeMM.z} mm</small>
        </div>
      </div>
    `;
    this.renderLayersList();
  }

  fitCameraToModel() {
    this.camera.position.set(2.8, 1.2, 5.2);
    this.controls.target.set(0, 0, 0);
    this.controls.update();
  }

  setCameraView(view) {
    const map = {
      'three-quarter': [2.8, 1.2, 5.2],
      'frontal': [0, 0.2, 5.6],
      'left': [5.6, 0.2, 0],
      'right': [-5.6, 0.2, 0],
      'top': [0, 5.6, 0.2]
    };
    const pos = map[view] || map['three-quarter'];
    this.camera.position.set(...pos);
    this.controls.target.set(0, 0, 0);
    this.controls.update();
  }

  buildExportGroup() {
    const exportGroup = new THREE.Group();
    this.layers.forEach((l) => {
      if (l.visible) {
        const m = new THREE.Mesh(l.workingGeo);
        m.name = l.name;
        exportGroup.add(m);
      }
    });
    return exportGroup;
  }

  exportOptimizedSTL() {
    if (!this.layers.length) {
      this.callbacks.onNotify?.('Chưa có mô hình 3D để xuất');
      return;
    }
    const exporter = new STLExporter();
    const buffer = exporter.parse(this.buildExportGroup(), { binary: true });
    const blob = new Blob([buffer], { type: 'application/octet-stream' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `MMCR_Optimized_${Date.now()}.stl`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    this.callbacks.onNotify?.(`Đã xuất tệp .STL tối ưu (${formatBytes(buffer.byteLength)})`);
  }

  exportOptimizedOBJ() {
    if (!this.layers.length) {
      this.callbacks.onNotify?.('Chưa có mô hình 3D để xuất');
      return;
    }
    const objText = exportObjectToOBJ(this.buildExportGroup());
    const blob = new Blob([objText], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `MMCR_Optimized_${Date.now()}.obj`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    this.callbacks.onNotify?.(`Đã xuất tệp .OBJ tối ưu (${formatBytes(blob.size)})`);
  }

  async attachToSelectedCase() {
    if (!this.layers.length) {
      this.callbacks.onNotify?.('Vui lòng nạp ít nhất một tệp 3D trước khi gắn vào hồ sơ');
      return;
    }
    const targetCaseId = document.getElementById(this.domIds.targetCaseSelect)?.value;
    if (!targetCaseId) return;

    const exporter = new STLExporter();
    const exportGroup = this.buildExportGroup();
    const parsed = exporter.parse(exportGroup, { binary: true });
    const stlBuffer = parsed instanceof ArrayBuffer
      ? parsed
      : parsed.buffer.slice(parsed.byteOffset, parsed.byteOffset + parsed.byteLength);
    const stats = analyzeObjectMetrics(exportGroup, stlBuffer.byteLength, this.unitMultiplier);

    const primaryLayer = this.getSelectedLayer();
    const meta = {
      fileNames: this.layers.filter((l) => l.visible).map((l) => l.name),
      triangles: stats.triangles,
      vertices: stats.vertices,
      byteLength: stlBuffer.byteLength,
      materialKey: primaryLayer?.materialKey || 'bone'
    };

    await saveCaseModelBinary(targetCaseId, { stlBuffer, meta });
    this.callbacks.onAttachToCase?.(targetCaseId, meta);
  }
}
