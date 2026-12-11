import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import { PLYLoader } from 'three/addons/loaders/PLYLoader.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

export class MMCRViewer3D {
  constructor(container, gizmoCanvas, callbacks = {}) {
    this.container = container;
    this.gizmoCanvas = gizmoCanvas;
    this.gizmoCtx = gizmoCanvas ? gizmoCanvas.getContext('2d') : null;
    this.callbacks = callbacks;

    this.scene = new THREE.Scene();
    this.scene.background = null; // blends cleanly with dark-navy radial stage CSS

    this.camera = new THREE.PerspectiveCamera(36, 1, 0.05, 120);
    this.camera.position.set(0.55, 0.25, 4.1);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      preserveDrawingBuffer: false,
      powerPreference: 'high-performance'
    });
    this._lastW = 0;
    this._lastH = 0;
    this._lastDpr = 0;
    this._contextLost = false;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.94;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.localClippingEnabled = true;
    this.container.appendChild(this.renderer.domElement);

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.envRT = pmrem.fromScene(new RoomEnvironment(), 0.04);
    this.scene.environment = this.envRT.texture;
    pmrem.dispose();

    this.setupLights();

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.rotateSpeed = 0.92;
    this.controls.zoomSpeed = 1.05;
    this.controls.panSpeed = 0.9;
    this.controls.screenSpacePanning = true;
    this.controls.minDistance = 1.2;
    this.controls.maxDistance = 12.0;
    this.controls.minPolarAngle = 0.04;
    this.controls.maxPolarAngle = Math.PI - 0.04;
    this.controls.autoRotate = true;
    this.controls.autoRotateSpeed = 0.85;

    // Groups
    this.primaryGroup = new THREE.Group();
    this.overlayGroup = new THREE.Group();
    this.ringsGroup = new THREE.Group();
    this.measureGroup = new THREE.Group();
    this.scene.add(this.ringsGroup, this.primaryGroup, this.overlayGroup, this.measureGroup);

    this.theme = document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
    this.ringMaterials = [];
    this.buildOrbitalRings();
    this.setTheme(this.theme);

    // State
    this.loadToken = 0;
    this.overlayToken = 0;
    this.userPausedRotate = false;
    this.modalityAutoRotate = true;
    this.paused = false;
    this._suppressSync = false;
    this.isInteracting = false;
    this.resumeTimer = null;
    this.shadingMode = 'realistic'; // realistic | clay | xray | wireframe
    this.interactionMode = 'orbit'; // orbit | pan | measure
    this.primaryOpacity = 1.0;
    this.overlayOpacity = 0.48;
    this.currentModality = 'facial';
    this.currentAsset = null;
    this.rawBoundsMm = null;
    this.unitScaleFactor = 1.0;

    // Clipping plane for Slice tool
    this.clipEnabled = false;
    this.clipAxis = 'y';
    this.clipOffset = 0;
    this.clipPlane = new THREE.Plane(new THREE.Vector3(0, -1, 0), 2.5);

    // Measure state
    this.raycaster = new THREE.Raycaster();
    this.pointerDown = new THREE.Vector2();
    this.measurePoints = [];

    // Loaders
    this.stlLoader = new STLLoader();
    this.plyLoader = new PLYLoader();
    this.objLoader = new OBJLoader();
    this.gltfLoader = new GLTFLoader();

    this.bindEvents();
    this.resize();
    this.animate();
  }

  setupLights() {
    const key = new THREE.DirectionalLight(0xfff4ea, 1.38);
    key.position.set(3.8, 4.2, 4.2);
    this.scene.add(key);

    const rim = new THREE.DirectionalLight(0x38bdf8, 1.15);
    rim.position.set(-4.5, 2.5, -3.5);
    this.scene.add(rim);

    const fill = new THREE.HemisphereLight(0xcbd5e1, 0x0b1224, 0.62);
    this.fillLight = fill;
    this.scene.add(fill);
  }

  buildOrbitalRings() {
    const makeRing = (radius, opacity, tiltX, tiltZ) => {
      const pts = [];
      const segs = 128;
      for (let i = 0; i < segs; i++) {
        const a = (i / segs) * Math.PI * 2;
        pts.push(new THREE.Vector3(Math.cos(a) * radius, 0, Math.sin(a) * radius));
      }
      const geo = new THREE.BufferGeometry().setFromPoints(pts);
      const mat = new THREE.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity });
      this.ringMaterials.push(mat);
      const loop = new THREE.LineLoop(geo, mat);
      loop.rotation.x = tiltX;
      loop.rotation.z = tiltZ;
      return loop;
    };
    this.ringsGroup.add(makeRing(1.55, 0.16, 0.08, -0.04));
    this.ringsGroup.add(makeRing(1.88, 0.09, -0.14, 0.06));
    this.ringsGroup.position.y = -0.35;
  }

  setTheme(theme) {
    this.theme = theme === 'light' ? 'light' : 'dark';
    const isLight = this.theme === 'light';
    if (this.ringMaterials.length) {
      const opacities = isLight ? [0.22, 0.13] : [0.16, 0.09];
      this.ringMaterials.forEach((mat, i) => {
        mat.color.setHex(isLight ? 0x0284c7 : 0x38bdf8);
        mat.opacity = opacities[i] ?? 0.14;
      });
    }
    if (this.fillLight) {
      this.fillLight.groundColor.setHex(isLight ? 0xdbeafe : 0x0b1224);
      this.fillLight.intensity = isLight ? 0.78 : 0.62;
    }
    this.renderFrameOnce();
  }

  setAuthToken(token) {
    const hdrs = token ? { Authorization: `Bearer ${token}` } : {};
    this.stlLoader?.setRequestHeader(hdrs);
    this.plyLoader?.setRequestHeader(hdrs);
    this.objLoader?.setRequestHeader(hdrs);
    this.gltfLoader?.setRequestHeader(hdrs);
  }

  renderFrameOnce() {
    if (this._contextLost || !this.renderer) return;
    this.controls?.update();
    this.renderer.render(this.scene, this.camera);
    this.drawGizmo();
  }

  bindEvents() {
    this._onResize = () => this.resize();
    window.addEventListener('resize', this._onResize);
    if (window.ResizeObserver) {
      this._ro = new ResizeObserver(() => this.resize());
      this._ro.observe(this.container);
    }

    this.controls.addEventListener('start', () => {
      this.isInteracting = true;
      clearTimeout(this.resumeTimer);
      this.controls.autoRotate = false;
    });

    this.controls.addEventListener('end', () => {
      this.isInteracting = false;
      this.syncAutoRotateWithIdle();
    });

    this.controls.addEventListener('change', () => {
      if (!this._suppressSync) {
        this.callbacks.onCameraChange?.(this.getCameraState(), this.isInteracting);
      }
    });

    const el = this.renderer.domElement;
    this._onContextLost = (e) => {
      e.preventDefault();
      this._contextLost = true;
    };
    this._onContextRestored = () => {
      this._contextLost = false;
      const pmrem = new THREE.PMREMGenerator(this.renderer);
      this.envRT?.dispose();
      this.envRT = pmrem.fromScene(new RoomEnvironment(), 0.04);
      this.scene.environment = this.envRT.texture;
      pmrem.dispose();
      this._lastW = 0;
      this.resize();
      if (this.currentAsset) this.loadAsset(this.currentAsset);
    };
    el.addEventListener('webglcontextlost', this._onContextLost, false);
    el.addEventListener('webglcontextrestored', this._onContextRestored, false);
    el.addEventListener('pointerdown', (e) => {
      this.pointerDown.set(e.clientX, e.clientY);
    });
    el.addEventListener('pointerup', (e) => {
      if (this.interactionMode !== 'measure') return;
      const moved = Math.hypot(e.clientX - this.pointerDown.x, e.clientY - this.pointerDown.y);
      if (moved > 5) return;
      this.handleMeasureClick(e);
    });
  }

  syncAutoRotateWithIdle() {
    clearTimeout(this.resumeTimer);
    if (!this.userPausedRotate && this.modalityAutoRotate && this.interactionMode === 'orbit') {
      this.resumeTimer = setTimeout(() => {
        if (!this.userPausedRotate && this.modalityAutoRotate) {
          this.controls.autoRotate = true;
        }
      }, 2200);
    }
  }

  resize() {
    const cw = this.container?.clientWidth || 0;
    const ch = this.container?.clientHeight || 0;
    const isVisible = cw >= 16 && ch >= 16;
    if (!isVisible && this._lastW > 0 && this._lastH > 0) {
      return;
    }
    const w = isVisible ? cw : 320;
    const h = isVisible ? ch : 240;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    if (w !== this._lastW || h !== this._lastH || dpr !== this._lastDpr) {
      this._lastW = w;
      this._lastH = h;
      this._lastDpr = dpr;
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
      this.renderer.setPixelRatio(dpr);
      this.renderer.setSize(w, h, false);
    }

    if (isVisible) {
      this.renderFrameOnce();
    }
  }

  disposeGroup(group) {
    while (group.children.length > 0) {
      const child = group.children[0];
      group.remove(child);
      child.traverse?.((obj) => {
        if (obj.geometry) obj.geometry.dispose();
        if (obj.material) {
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          for (const m of mats) {
            if (m.map) m.map.dispose();
            if (m.normalMap) m.normalMap.dispose();
            if (m.roughnessMap) m.roughnessMap.dispose();
            m.dispose();
          }
        }
      });
    }
  }

  async loadAsset(asset) {
    if (!asset?.url) return;
    const token = ++this.loadToken;
    this.currentAsset = asset;
    this.currentModality = asset.modality || 'facial';
    this.clearMeasure();

    // Respect PDF: Facial scan gently auto-rotates by default unless user paused
    this.modalityAutoRotate = this.currentModality === 'facial' || !this.userPausedRotate;
    this.controls.autoRotate = !this.userPausedRotate && this.currentModality === 'facial';

    this.callbacks.onLoadStart?.(asset);

    try {
      const { object, stats } = await this.fetchAndParse(asset.url, asset.previewFormat || asset.originalFormat, asset.modality, false);
      if (token !== this.loadToken) {
        // Stale load — dispose cleanly and abort
        const tmp = new THREE.Group();
        tmp.add(object);
        this.disposeGroup(tmp);
        return;
      }

      this.disposeGroup(this.primaryGroup);
      this.primaryGroup.add(object);
      this.rawBoundsMm = stats.rawSize;
      this.unitScaleFactor = stats.scaleFactor;

      this.applyShadingAndClipping();
      this.fitCameraForModality(this.currentModality);
      this.resize();
      this.renderFrameOnce();
      this.callbacks.onLoadEnd?.(asset, stats);
    } catch (err) {
      if (token === this.loadToken) {
        this.callbacks.onLoadError?.(asset, err);
      }
    }
  }

  async loadOverlayAsset(asset) {
    if (!asset?.url) {
      this.clearOverlay();
      return;
    }
    const token = ++this.overlayToken;
    try {
      const { object } = await this.fetchAndParse(asset.url, asset.previewFormat || asset.originalFormat, asset.modality, true);
      if (token !== this.overlayToken) {
        const tmp = new THREE.Group();
        tmp.add(object);
        this.disposeGroup(tmp);
        return;
      }
      this.disposeGroup(this.overlayGroup);
      this.overlayGroup.add(object);
      this.applyShadingAndClipping();
      this.renderFrameOnce();
      this.callbacks.onOverlayLoaded?.(asset);
    } catch (err) {
      this.callbacks.onLoadError?.(asset, err);
    }
  }

  clearOverlay() {
    this.overlayToken++;
    this.disposeGroup(this.overlayGroup);
  }

  clearModel() {
    this.loadToken++;
    this.currentAsset = null;
    this.disposeGroup(this.primaryGroup);
    this.clearMeasure();
  }

  setPaused(paused) {
    this.paused = Boolean(paused);
    if (this.paused) {
      if (this._raf) {
        cancelAnimationFrame(this._raf);
        this._raf = null;
      }
    } else {
      this.renderFrameOnce();
      if (!this._raf) {
        this.animate();
      }
    }
  }

  getCameraState() {
    const offset = this.camera.position.clone().sub(this.controls.target);
    const sph = new THREE.Spherical().setFromVector3(offset);
    return { radius: sph.radius, phi: sph.phi, theta: sph.theta };
  }

  applyCameraState(sph) {
    if (!sph) return;
    this._suppressSync = true;
    const prevDamping = this.controls.enableDamping;
    this.controls.enableDamping = false;
    const offset = new THREE.Vector3().setFromSphericalCoords(sph.radius, sph.phi, sph.theta);
    this.camera.position.copy(this.controls.target).add(offset);
    this.camera.lookAt(this.controls.target);
    this.controls.update();
    this.controls.enableDamping = prevDamping;
    this._suppressSync = false;
    this.renderFrameOnce();
  }

  setViewPreset(preset) {
    this.controls.target.set(0, 0.04, 0);
    const aspect = Math.max(this.camera?.aspect || 1, 0.48);
    const narrowFactor = aspect < 1.05 ? Math.min(1.85, 1.08 / aspect) : 1.0;
    const d = 4.05 * narrowFactor;
    if (preset === 'front') this.camera.position.set(0, 0.08, d);
    else if (preset === 'right') this.camera.position.set(d, 0.08, 0);
    else if (preset === 'left') this.camera.position.set(-d, 0.08, 0);
    else if (preset === 'top') this.camera.position.set(0, d, 0.25);
    else if (preset === 'bottom') this.camera.position.set(0, -d, 0.25);
    else this.camera.position.set(2.3 * narrowFactor, 0.95 * narrowFactor, 3.15 * narrowFactor); // 'iso'

    this._suppressSync = true;
    const prevDamping = this.controls.enableDamping;
    this.controls.enableDamping = false;
    this.camera.lookAt(this.controls.target);
    this.controls.update();
    this.controls.enableDamping = prevDamping;
    this._suppressSync = false;
    this.renderFrameOnce();
  }

  async fetchAndParse(url, formatHint = '', modality = 'facial', isOverlay = false) {
    const cleanUrl = url.split('?')[0].toLowerCase();
    const hint = String(formatHint).toLowerCase();
    let ext = 'stl';
    if (cleanUrl.endsWith('.glb') || cleanUrl.endsWith('.gltf') || hint.includes('glb')) ext = 'glb';
    else if (cleanUrl.endsWith('.ply') || hint.includes('ply')) ext = 'ply';
    else if (cleanUrl.endsWith('.obj') || hint.includes('obj')) ext = 'obj';

    let rootObj = null;
    let hasVertexColors = false;
    let hasTexture = false;

    if (ext === 'glb') {
      const gltf = await this.gltfLoader.loadAsync(url);
      rootObj = gltf.scene;
      rootObj.traverse((m) => {
        if (m.isMesh) {
          m.userData.isTextured = Boolean(m.material?.map);
          if (m.material) {
            m.material.side = THREE.DoubleSide;
            if (m.material.map) {
              hasTexture = true;
              m.material.map.colorSpace = THREE.SRGBColorSpace;
              if (typeof m.material.roughness === 'number') {
                m.material.roughness = Math.max(m.material.roughness, 0.58);
              }
              if (typeof m.material.metalness === 'number') {
                m.material.metalness = Math.min(m.material.metalness, 0.08);
              }
            }
          }
          m.userData.originalMaterial = m.material;
        }
      });
    } else if (ext === 'ply') {
      const geo = await this.plyLoader.loadAsync(url);
      let meshColorFlag = Boolean(geo.attributes.color);
      if (!isOverlay && modality === 'cbct') {
        this.normalizeCbctGeometry(geo);
        this.applyAnatomicalBoneShading(geo);
        meshColorFlag = true;
      } else if (!isOverlay && (modality === 'ios' || modality === 'exocad')) {
        this.applyDentalGingivaContrast(geo, meshColorFlag);
        meshColorFlag = true;
      } else {
        geo.computeVertexNormals();
      }
      hasVertexColors = meshColorFlag;
      const mat = this.createModalityMaterial(modality, hasVertexColors, isOverlay);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.userData.hasVertexColors = hasVertexColors;
      mesh.userData.originalMaterial = mat;
      rootObj = mesh;
    } else if (ext === 'obj') {
      rootObj = await this.objLoader.loadAsync(url);
      rootObj.traverse((m) => {
        if (m.isMesh) {
          let meshColorFlag = Boolean(m.geometry.attributes.color);
          if (!isOverlay && modality === 'cbct') {
            this.normalizeCbctGeometry(m.geometry);
            this.applyAnatomicalBoneShading(m.geometry);
            meshColorFlag = true;
          } else if (!isOverlay && (modality === 'ios' || modality === 'exocad')) {
            this.applyDentalGingivaContrast(m.geometry, meshColorFlag);
            meshColorFlag = true;
          } else {
            m.geometry.computeVertexNormals();
          }
          if (meshColorFlag) hasVertexColors = true;
          const mat = this.createModalityMaterial(modality, meshColorFlag, isOverlay);
          m.material = mat;
          m.userData.hasVertexColors = meshColorFlag;
          m.userData.originalMaterial = mat;
        }
      });
    } else {
      const geo = await this.stlLoader.loadAsync(url);
      let meshColorFlag = false;
      if (!isOverlay && modality === 'cbct') {
        this.normalizeCbctGeometry(geo);
        this.applyAnatomicalBoneShading(geo);
        meshColorFlag = true;
      } else if (!isOverlay && (modality === 'ios' || modality === 'exocad')) {
        this.applyDentalGingivaContrast(geo, false);
        meshColorFlag = true;
      } else {
        geo.computeVertexNormals();
      }
      hasVertexColors = meshColorFlag;
      const mat = this.createModalityMaterial(modality, hasVertexColors, isOverlay);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.userData.hasVertexColors = hasVertexColors;
      mesh.userData.originalMaterial = mat;
      rootObj = mesh;
    }

    // Orient anatomical scans cleanly upright facing +Z camera
    const wrapper = new THREE.Group();
    wrapper.add(rootObj);

    // Heuristic DICOM/Scanner Z-up to Three Y-up normalization for dental arches
    rootObj.updateMatrixWorld(true);
    let box = new THREE.Box3().setFromObject(wrapper);
    const sizeRaw = new THREE.Vector3();
    box.getSize(sizeRaw);

    if ((modality === 'ios' || modality === 'exocad') && sizeRaw.z < sizeRaw.y * 0.55) {
      // Dental arch exported flat in XY plane -> tilt slightly forward toward viewer
      rootObj.rotation.x = -Math.PI * 0.34;
      wrapper.updateMatrixWorld(true);
      box = new THREE.Box3().setFromObject(wrapper);
      box.getSize(sizeRaw);
    }

    const center = new THREE.Vector3();
    if (box.isEmpty() || !Number.isFinite(sizeRaw.x) || !Number.isFinite(sizeRaw.y) || !Number.isFinite(sizeRaw.z)) {
      sizeRaw.set(1, 1, 1);
      center.set(0, 0, 0);
    } else {
      box.getCenter(center);
    }
    rootObj.position.sub(center);
    wrapper.updateMatrixWorld(true);

    const maxDim = Math.max(sizeRaw.x, sizeRaw.y, sizeRaw.z, 1e-4);
    const targetSpan = 2.15;
    const scaleFactor = targetSpan / maxDim;
    wrapper.scale.setScalar(scaleFactor);
    wrapper.position.y = 0.05;

    // Count triangles & vertices
    let triangles = 0;
    let vertices = 0;
    wrapper.traverse((m) => {
      if (m.isMesh && m.geometry) {
        const g = m.geometry;
        vertices += g.attributes.position?.count || 0;
        triangles += g.index ? g.index.count / 3 : (g.attributes.position?.count || 0) / 3;
      }
    });

    return {
      object: wrapper,
      stats: {
        triangles: Math.round(triangles),
        vertices,
        rawSize: sizeRaw,
        scaleFactor,
        hasVertexColors,
        hasTexture
      }
    };
  }

  createModalityMaterial(modality, hasVertexColors, isOverlay) {
    const baseOpts = {
      vertexColors: hasVertexColors,
      side: THREE.DoubleSide,
      transparent: isOverlay,
      opacity: isOverlay ? this.overlayOpacity : 1.0,
      clipShadows: true
    };

    if (isOverlay) {
      return new THREE.MeshPhysicalMaterial({
        ...baseOpts,
        color: hasVertexColors ? 0xffffff : 0x38bdf8,
        roughness: 0.35,
        metalness: 0.05,
        depthWrite: false
      });
    }

    if (modality === 'facial') {
      return new THREE.MeshPhysicalMaterial({
        ...baseOpts,
        color: hasVertexColors ? 0xffffff : 0xd1a08a,
        roughness: 0.58,
        metalness: 0.02,
        sheen: 0.25,
        sheenColor: new THREE.Color(0xffdfd0),
        clearcoat: 0.03
      });
    }
    if (modality === 'ios' || modality === 'exocad') {
      return new THREE.MeshPhysicalMaterial({
        ...baseOpts,
        color: hasVertexColors ? 0xffffff : 0xf1f5f9,
        roughness: 0.26,
        metalness: 0.03,
        clearcoat: 0.55,
        clearcoatRoughness: 0.18
      });
    }
    if (modality === 'cbct') {
      return new THREE.MeshPhysicalMaterial({
        ...baseOpts,
        color: hasVertexColors ? 0xffffff : 0xe5dfd2,
        roughness: 0.62,
        metalness: 0.02,
        clearcoat: 0.05,
        clearcoatRoughness: 0.45
      });
    }
    return new THREE.MeshPhysicalMaterial({
      ...baseOpts,
      color: hasVertexColors ? 0xffffff : 0x93c5fd,
      roughness: 0.35
    });
  }

  /**
   * Welds coincident STL/PLY vertices via quantized spatial hash so smooth normals
   * and signed Laplacian concavity/curvature can be computed reliably across triangle soups.
   */
  computeWeldedNormalsAndCurvature(geometry) {
    const posAttr = geometry.attributes.position;
    if (!posAttr || posAttr.count < 3) {
      geometry.computeVertexNormals();
      return { curvatures: new Float32Array(posAttr ? posAttr.count : 0), bounds: new THREE.Box3() };
    }

    geometry.computeBoundingBox();
    const bounds = geometry.boundingBox.clone();
    const size = new THREE.Vector3();
    bounds.getSize(size);
    const center = new THREE.Vector3();
    bounds.getCenter(center);
    const maxDim = Math.max(size.x, size.y, size.z, 1e-4);
    const invStep = 1800 / maxDim;

    const posCount = posAttr.count;
    const vertToWeld = new Int32Array(posCount);
    const keyMap = new Map();
    const weldPos = [];
    let weldCount = 0;

    for (let i = 0; i < posCount; i++) {
      const x = posAttr.getX(i);
      const y = posAttr.getY(i);
      const z = posAttr.getZ(i);
      const ix = Math.max(-2000, Math.min(2000, Math.round((x - center.x) * invStep)));
      const iy = Math.max(-2000, Math.min(2000, Math.round((y - center.y) * invStep)));
      const iz = Math.max(-2000, Math.min(2000, Math.round((z - center.z) * invStep)));
      const key = (ix + 2048) * 16777216 + (iy + 2048) * 4096 + (iz + 2048);

      let wid = keyMap.get(key);
      if (wid === undefined) {
        wid = weldCount++;
        keyMap.set(key, wid);
        weldPos.push(x, y, z);
      }
      vertToWeld[i] = wid;
    }

    const weldNorm = new Float32Array(weldCount * 3);
    const lapSum = new Float32Array(weldCount * 3);
    const lapWeight = new Float32Array(weldCount);

    const idxAttr = geometry.index;
    const triCount = idxAttr ? Math.floor(idxAttr.count / 3) : Math.floor(posCount / 3);

    for (let t = 0; t < triCount; t++) {
      const i0 = idxAttr ? idxAttr.getX(t * 3) : t * 3;
      const i1 = idxAttr ? idxAttr.getX(t * 3 + 1) : t * 3 + 1;
      const i2 = idxAttr ? idxAttr.getX(t * 3 + 2) : t * 3 + 2;
      const w0 = vertToWeld[i0];
      const w1 = vertToWeld[i1];
      const w2 = vertToWeld[i2];

      const x0 = weldPos[w0 * 3];
      const y0 = weldPos[w0 * 3 + 1];
      const z0 = weldPos[w0 * 3 + 2];
      const x1 = weldPos[w1 * 3];
      const y1 = weldPos[w1 * 3 + 1];
      const z1 = weldPos[w1 * 3 + 2];
      const x2 = weldPos[w2 * 3];
      const y2 = weldPos[w2 * 3 + 1];
      const z2 = weldPos[w2 * 3 + 2];

      const ux = x1 - x0;
      const uy = y1 - y0;
      const uz = z1 - z0;
      const vx = x2 - x0;
      const vy = y2 - y0;
      const vz = z2 - z0;

      const fnx = uy * vz - uz * vy;
      const fny = uz * vx - ux * vz;
      const fnz = ux * vy - uy * vx;

      weldNorm[w0 * 3] += fnx;
      weldNorm[w0 * 3 + 1] += fny;
      weldNorm[w0 * 3 + 2] += fnz;
      weldNorm[w1 * 3] += fnx;
      weldNorm[w1 * 3 + 1] += fny;
      weldNorm[w1 * 3 + 2] += fnz;
      weldNorm[w2 * 3] += fnx;
      weldNorm[w2 * 3 + 1] += fny;
      weldNorm[w2 * 3 + 2] += fnz;

      lapSum[w0 * 3] += x1 + x2;
      lapSum[w0 * 3 + 1] += y1 + y2;
      lapSum[w0 * 3 + 2] += z1 + z2;
      lapWeight[w0] += 2;

      lapSum[w1 * 3] += x0 + x2;
      lapSum[w1 * 3 + 1] += y0 + y2;
      lapSum[w1 * 3 + 2] += z0 + z2;
      lapWeight[w1] += 2;

      lapSum[w2 * 3] += x0 + x1;
      lapSum[w2 * 3 + 1] += y0 + y1;
      lapSum[w2 * 3 + 2] += z0 + z1;
      lapWeight[w2] += 2;
    }

    const weldCurv = new Float32Array(weldCount);
    const invNormScale = 1 / Math.max(maxDim * 0.012, 1e-5);

    for (let w = 0; w < weldCount; w++) {
      let nx = weldNorm[w * 3];
      let ny = weldNorm[w * 3 + 1];
      let nz = weldNorm[w * 3 + 2];
      const len = Math.hypot(nx, ny, nz) || 1;
      nx /= len;
      ny /= len;
      nz /= len;
      weldNorm[w * 3] = nx;
      weldNorm[w * 3 + 1] = ny;
      weldNorm[w * 3 + 2] = nz;

      const lw = lapWeight[w];
      if (lw > 0) {
        const dx = weldPos[w * 3] - lapSum[w * 3] / lw;
        const dy = weldPos[w * 3 + 1] - lapSum[w * 3 + 1] / lw;
        const dz = weldPos[w * 3 + 2] - lapSum[w * 3 + 2] / lw;
        weldCurv[w] = (dx * nx + dy * ny + dz * nz) * invNormScale;
      }
    }

    const smoothNormals = new Float32Array(posCount * 3);
    const curvatures = new Float32Array(posCount);
    for (let i = 0; i < posCount; i++) {
      const w = vertToWeld[i];
      smoothNormals[i * 3] = weldNorm[w * 3];
      smoothNormals[i * 3 + 1] = weldNorm[w * 3 + 1];
      smoothNormals[i * 3 + 2] = weldNorm[w * 3 + 2];
      curvatures[i] = weldCurv[w];
    }

    geometry.setAttribute('normal', new THREE.BufferAttribute(smoothNormals, 3));
    return { curvatures, bounds };
  }

  /**
   * Normalizes DICOM/CT bone STL orientation so cranial-caudal aligns with +Y
   * and anterior chin/incisors face +Z camera, centered on (0,0,0) for natural orbit rotation.
   */
  normalizeCbctGeometry(geometry) {
    const pos = geometry.attributes.position;
    if (!pos || pos.count < 3) return;

    geometry.computeBoundingBox();
    let box = geometry.boundingBox;
    const size = new THREE.Vector3();
    box.getSize(size);

    const spanXAtExtreme = (axisIdx, minV, maxV) => {
      const band = (maxV - minV) * 0.18;
      let lowMinX = Infinity;
      let lowMaxX = -Infinity;
      let highMinX = Infinity;
      let highMaxX = -Infinity;
      for (let i = 0; i < pos.count; i++) {
        const v = axisIdx === 1 ? pos.getY(i) : pos.getZ(i);
        const x = pos.getX(i);
        if (v <= minV + band) {
          if (x < lowMinX) lowMinX = x;
          if (x > lowMaxX) lowMaxX = x;
        }
        if (v >= maxV - band) {
          if (x < highMinX) highMinX = x;
          if (x > highMaxX) highMaxX = x;
        }
      }
      return {
        lowSpan: lowMaxX > lowMinX ? lowMaxX - lowMinX : 0,
        highSpan: highMaxX > highMinX ? highMaxX - highMinX : 0
      };
    };

    const yExt = spanXAtExtreme(1, box.min.y, box.max.y);
    const yTaper = yExt.lowSpan > 0 && yExt.highSpan > 0
      ? Math.max(yExt.lowSpan, yExt.highSpan) / Math.min(yExt.lowSpan, yExt.highSpan)
      : 1;

    // DICOM CT/CBCT scans lie with Superior-Inferior along Z and Anterior-Posterior along Y
    if (yTaper > 1.28 || size.z > size.y * 1.12 || size.x > size.y * 1.12) {
      geometry.rotateX(-Math.PI / 2);
    }

    geometry.computeBoundingBox();
    box = geometry.boundingBox;
    const zExt = spanXAtExtreme(2, box.min.z, box.max.z);
    // Anterior chin / incisal arch is narrower in X than posterior rami/condyles
    if (zExt.highSpan > zExt.lowSpan * 1.12 && zExt.lowSpan > 0) {
      geometry.rotateY(Math.PI);
    }

    geometry.center();
  }

  /**
   * Applies cortical bone ridge + trabecular crevice vertex colors (linear RGB for MeshPhysicalMaterial)
   * so segmented CBCT bone shows anatomical depth, root eminences, and sutures instead of flat white.
   */
  applyAnatomicalBoneShading(geometry) {
    const pos = geometry.attributes.position;
    if (!pos || pos.count < 3) return;

    const { curvatures, bounds } = this.computeWeldedNormalsAndCurvature(geometry);
    const norm = geometry.attributes.normal;
    const yMin = bounds.min.y;
    const ySpan = Math.max(bounds.max.y - yMin, 1e-4);
    const colors = new Float32Array(pos.count * 3);

    const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
    const mix = (a, b, t) => a + (b - a) * t;

    for (let i = 0; i < pos.count; i++) {
      const ny = norm.getY(i);
      const yNorm = clamp01((pos.getY(i) - yMin) / ySpan);
      const curv = curvatures[i];

      // Smooth S-curve separation: concavities/septa (<0) -> crevices, convex eminences (>0) -> bright bone
      const cavityFactor = clamp01(0.5 + curv * 3.1 + ny * 0.14);
      const ridgeBoost = Math.pow(cavityFactor, 0.85);

      let r;
      let g;
      let b;
      if (ridgeBoost < 0.5) {
        const t = ridgeBoost * 2.0;
        r = mix(0.24, 0.64, t);
        g = mix(0.13, 0.45, t);
        b = mix(0.05, 0.25, t);
      } else {
        const t = (ridgeBoost - 0.5) * 2.0;
        r = mix(0.64, 0.88, t);
        g = mix(0.45, 0.77, t);
        b = mix(0.25, 0.57, t);
      }

      // Coronal crowns / alveolar crest highlights carry lighter pearly dentin-bone tone
      const crownHint = clamp01((yNorm - 0.34) * 1.4) * clamp01(0.55 + curv * 2.2);
      r = mix(r, 0.93, crownHint * 0.35);
      g = mix(g, 0.88, crownHint * 0.35);
      b = mix(b, 0.78, crownHint * 0.35);

      // Subtle superior/anterior ambient lift vs inferior lingual depth
      const verticalAO = 0.86 + 0.14 * yNorm;
      colors[i * 3] = clamp01(r * verticalAO);
      colors[i * 3 + 1] = clamp01(g * verticalAO);
      colors[i * 3 + 2] = clamp01(b * verticalAO);
    }

    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  }

  /**
   * Preserves original IOS scan vertex colors/hue while increasing saturation for PLY/OBJ scans,
   * or synthesizes coral gingiva + pearly enamel shading on monochrome dental STL/OBJ scans.
   */
  applyDentalGingivaContrast(geometry, hasExistingColors) {
    const pos = geometry.attributes.position;
    if (!pos || pos.count < 3) return;

    const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
    const mix = (a, b, t) => a + (b - a) * t;

    if (hasExistingColors && geometry.attributes.color) {
      geometry.computeVertexNormals();
      const colAttr = geometry.attributes.color;
      const scale = colAttr.normalized ? 1 / 255 : 1;
      const out = new Float32Array(pos.count * 3);
      const sat = 1.55;

      const toSrgb = (c) => (c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055);
      const toLinear = (c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));

      for (let i = 0; i < pos.count; i++) {
        const lr = clamp01(colAttr.getX(i) * scale);
        const lg = clamp01(colAttr.getY(i) * scale);
        const lb = clamp01(colAttr.getZ(i) * scale);

        const sr = toSrgb(lr);
        const sg = toSrgb(lg);
        const sb = toSrgb(lb);

        const luma = 0.2126 * sr + 0.7152 * sg + 0.0722 * sb;
        const br = clamp01(luma + (sr - luma) * sat);
        const bg = clamp01(luma + (sg - luma) * sat);
        const bb = clamp01(luma + (sb - luma) * sat);

        out[i * 3] = toLinear(br);
        out[i * 3 + 1] = toLinear(bg);
        out[i * 3 + 2] = toLinear(bb);
      }

      geometry.setAttribute('color', new THREE.BufferAttribute(out, 3));
      return;
    }

    const { curvatures, bounds } = this.computeWeldedNormalsAndCurvature(geometry);
    const norm = geometry.attributes.normal;

    // Monochrome STL/OBJ dental scan: determine occlusal vs gingival pole by curvature complexity
    const yMin = bounds.min.y;
    const ySpan = Math.max(bounds.max.y - yMin, 1e-4);
    let lowEnergy = 0;
    let lowCount = 0;
    let highEnergy = 0;
    let highCount = 0;

    for (let i = 0; i < pos.count; i++) {
      const yN = (pos.getY(i) - yMin) / ySpan;
      const e = Math.abs(curvatures[i]);
      if (yN < 0.35) {
        lowEnergy += e;
        lowCount++;
      } else if (yN > 0.65) {
        highEnergy += e;
        highCount++;
      }
    }

    const lowAvg = lowCount ? lowEnergy / lowCount : 0;
    const highAvg = highCount ? highEnergy / highCount : 0;
    const teethAtBottom = lowAvg >= highAvg;

    const colors = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      const yN = clamp01((pos.getY(i) - yMin) / ySpan);
      const ny = norm.getY(i);
      const curv = curvatures[i];

      const rawOcclusal = teethAtBottom ? 1 - yN : yN;
      const occlusalFaceHint = teethAtBottom ? clamp01(-ny * 0.45) : clamp01(ny * 0.45);
      const toothMask = clamp01((rawOcclusal + occlusalFaceHint * 0.35 + curv * 0.9 - 0.46) * 5.2);

      const crevice = clamp01(0.76 + curv * 2.1);
      // Coral-rose attached gingiva vs darker papillary crevice
      const gingR = clamp01(mix(0.45, 0.78, crevice));
      const gingG = clamp01(mix(0.09, 0.21, crevice));
      const gingB = clamp01(mix(0.13, 0.27, crevice));

      // Natural pearly enamel vs recessed interdental/occlusal fissure shadow
      const fissure = clamp01(0.86 + curv * 1.4);
      const toothR = clamp01(0.92 * fissure);
      const toothG = clamp01(0.89 * fissure);
      const toothB = clamp01(0.79 * fissure);

      colors[i * 3] = mix(gingR, toothR, toothMask);
      colors[i * 3 + 1] = mix(gingG, toothG, toothMask);
      colors[i * 3 + 2] = mix(gingB, toothB, toothMask);
    }

    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  }

  applyShadingAndClipping() {
    this.updateClipPlane();
    const applyToGroup = (group, isOverlay) => {
      group.traverse((obj) => {
        if (!obj.isMesh) return;
        const opacity = isOverlay ? this.overlayOpacity : this.primaryOpacity;

        if (!isOverlay && this.shadingMode === 'xray') {
          obj.material = new THREE.MeshPhysicalMaterial({
            color: 0x38bdf8,
            emissive: 0x0369a1,
            emissiveIntensity: 0.28,
            transparent: true,
            opacity: Math.min(opacity, 0.42),
            roughness: 0.2,
            depthWrite: false,
            side: THREE.DoubleSide,
            clippingPlanes: this.clipEnabled ? [this.clipPlane] : []
          });
          return;
        }

        if (!isOverlay && this.shadingMode === 'wireframe') {
          obj.material = new THREE.MeshStandardMaterial({
            color: 0x60a5fa,
            wireframe: true,
            transparent: opacity < 1,
            opacity,
            clippingPlanes: this.clipEnabled ? [this.clipPlane] : []
          });
          return;
        }

        if (!isOverlay && this.shadingMode === 'clay') {
          obj.material = new THREE.MeshStandardMaterial({
            color: 0xcbd5e1,
            roughness: 0.52,
            metalness: 0.05,
            transparent: opacity < 1,
            opacity,
            side: THREE.DoubleSide,
            clippingPlanes: this.clipEnabled ? [this.clipPlane] : []
          });
          return;
        }

        if (obj.userData.originalMaterial) {
          obj.material = obj.userData.originalMaterial;
          obj.material.transparent = isOverlay || opacity < 0.99;
          obj.material.opacity = opacity;
          obj.material.depthWrite = !isOverlay && opacity >= 0.99;
          obj.material.clippingPlanes = this.clipEnabled ? [this.clipPlane] : [];
          obj.material.needsUpdate = true;
        }
      });
    };

    applyToGroup(this.primaryGroup, false);
    applyToGroup(this.overlayGroup, true);
    this.renderFrameOnce();
  }

  updateClipPlane() {
    const dir = new THREE.Vector3(0, -1, 0);
    if (this.clipAxis === 'x') dir.set(-1, 0, 0);
    else if (this.clipAxis === 'z') dir.set(0, 0, -1);
    this.clipPlane.normal.copy(dir);
    this.clipPlane.constant = this.clipOffset * 1.35;
  }

  setClipping(enabled, axis = 'y', offset = 0) {
    this.clipEnabled = enabled;
    this.clipAxis = axis;
    this.clipOffset = offset;
    this.applyShadingAndClipping();
  }

  setShadingMode(mode) {
    this.shadingMode = mode;
    this.applyShadingAndClipping();
  }

  setOpacities(primaryOpacity, overlayOpacity) {
    this.primaryOpacity = primaryOpacity;
    this.overlayOpacity = overlayOpacity;
    this.applyShadingAndClipping();
  }

  setAutoRotate(enabled) {
    this.userPausedRotate = !enabled;
    this.controls.autoRotate = Boolean(enabled);
  }

  toggleAutoRotate() {
    const next = !this.controls.autoRotate;
    this.setAutoRotate(next);
    return next;
  }

  setInteractionMode(mode) {
    this.interactionMode = mode;
    if (mode === 'pan') {
      this.controls.mouseButtons.LEFT = THREE.MOUSE.PAN;
      this.controls.touches.ONE = THREE.TOUCH.PAN;
      this.renderer.domElement.style.cursor = 'grab';
    } else if (mode === 'measure') {
      this.controls.mouseButtons.LEFT = THREE.MOUSE.ROTATE;
      this.controls.touches.ONE = THREE.TOUCH.ROTATE;
      this.renderer.domElement.style.cursor = 'crosshair';
      this.controls.autoRotate = false;
    } else {
      this.controls.mouseButtons.LEFT = THREE.MOUSE.ROTATE;
      this.controls.touches.ONE = THREE.TOUCH.ROTATE;
      this.renderer.domElement.style.cursor = 'default';
    }
  }

  zoomStep(factor) {
    const dir = new THREE.Vector3().subVectors(this.camera.position, this.controls.target);
    const nextLen = THREE.MathUtils.clamp(dir.length() * factor, this.controls.minDistance, this.controls.maxDistance);
    dir.setLength(nextLen);
    this.camera.position.copy(this.controls.target).add(dir);
    this.controls.update();
  }

  fitCameraForModality(modality) {
    this.controls.target.set(0, 0.04, 0);
    // Keep the 2.15-span mesh cleanly framed inside narrow 3-column or mobile viewports
    const aspect = Math.max(this.camera?.aspect || 1, 0.48);
    const narrowFactor = aspect < 1.05 ? Math.min(1.85, 1.08 / aspect) : 1.0;

    if (modality === 'ios' || modality === 'exocad') {
      this.camera.position.set(0.35 * narrowFactor, 1.45 * narrowFactor, 3.45 * narrowFactor);
    } else if (modality === 'cbct') {
      this.camera.position.set(0.68 * narrowFactor, 0.28 * narrowFactor, 3.85 * narrowFactor);
    } else {
      this.camera.position.set(0.55 * narrowFactor, 0.16 * narrowFactor, 4.15 * narrowFactor);
    }
    this.controls.update();
  }

  resetView() {
    this.fitCameraForModality(this.currentModality);
    this.clearMeasure();
  }

  handleMeasureClick(e) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1
    );
    this.raycaster.setFromCamera(ndc, this.camera);
    const hits = this.raycaster.intersectObjects(this.primaryGroup.children, true);
    if (!hits.length) return;

    if (this.measurePoints.length >= 2) {
      this.clearMeasure();
    }
    const p = hits[0].point.clone();
    this.measurePoints.push(p);

    const sphere = new THREE.Mesh(
      new THREE.SphereGeometry(0.032, 16, 16),
      new THREE.MeshBasicMaterial({ color: 0x38bdf8 })
    );
    sphere.position.copy(p);
    this.measureGroup.add(sphere);

    if (this.measurePoints.length === 2) {
      const [p1, p2] = this.measurePoints;
      const lineGeo = new THREE.BufferGeometry().setFromPoints([p1, p2]);
      const lineMat = new THREE.LineBasicMaterial({ color: 0x22d3ee });
      this.measureGroup.add(new THREE.Line(lineGeo, lineMat));

      const sceneDist = p1.distanceTo(p2);
      const rawApprox = this.unitScaleFactor > 0 ? sceneDist / this.unitScaleFactor : sceneDist;
      this.callbacks.onMeasureResult?.({
        sceneUnits: sceneDist,
        rawApprox,
        disclaimer: 'Visualization only – uncalibrated scale'
      });
    } else {
      this.callbacks.onMeasureResult?.({ pending: true });
    }
  }

  clearMeasure() {
    this.measurePoints = [];
    this.disposeGroup(this.measureGroup);
    this.callbacks.onMeasureResult?.(null);
  }

  drawGizmo() {
    if (!this.gizmoCtx || !this.gizmoCanvas) return;
    const ctx = this.gizmoCtx;
    const w = this.gizmoCanvas.width;
    const h = this.gizmoCanvas.height;
    ctx.clearRect(0, 0, w, h);

    const cx = w / 2;
    const cy = h / 2;
    const len = 24;
    const invQuat = this.camera.quaternion.clone().invert();

    const zColor = this.theme === 'light' ? '#0284c7' : '#38bdf8';
    const axes = [
      { vec: new THREE.Vector3(1, 0, 0), label: 'X', color: '#ef4444' },
      { vec: new THREE.Vector3(0, 1, 0), label: 'Z', color: zColor },
      { vec: new THREE.Vector3(0, 0, 1), label: 'Y', color: '#16a34a' }
    ].map((a) => {
      const v = a.vec.clone().applyQuaternion(invQuat);
      return { ...a, x: v.x, y: -v.y, z: v.z };
    });

    axes.sort((a, b) => a.z - b.z);

    for (const a of axes) {
      const ex = cx + a.x * len;
      const ey = cy + a.y * len;
      ctx.strokeStyle = a.color;
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(ex, ey);
      ctx.stroke();

      ctx.fillStyle = a.color;
      ctx.beginPath();
      ctx.arc(ex, ey, 3.2, 0, Math.PI * 2);
      ctx.fill();

      ctx.font = '700 10px Inter, sans-serif';
      ctx.fillText(a.label, ex + (a.x >= 0 ? 5 : -11), ey + (a.y >= 0 ? 4 : -4));
    }
  }

  animate = () => {
    if (this.paused) {
      this._raf = null;
      return;
    }
    this._raf = requestAnimationFrame(this.animate);
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
    this.drawGizmo();
  };

  dispose() {
    cancelAnimationFrame(this._raf);
    clearTimeout(this.resumeTimer);
    window.removeEventListener('resize', this._onResize);
    this._ro?.disconnect();
    const el = this.renderer?.domElement;
    if (el) {
      el.removeEventListener('webglcontextlost', this._onContextLost);
      el.removeEventListener('webglcontextrestored', this._onContextRestored);
    }
    this.disposeGroup(this.primaryGroup);
    this.disposeGroup(this.overlayGroup);
    this.disposeGroup(this.ringsGroup);
    this.disposeGroup(this.measureGroup);
    this.envRT?.dispose();
    this.renderer.forceContextLoss?.();
    this.renderer.dispose();
  }
}
