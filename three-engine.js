import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { PLYLoader } from 'three/addons/loaders/PLYLoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { STLExporter } from 'three/addons/exporters/STLExporter.js';

const UNIT_TO_MM = 18.0; // 1 đơn vị Three.js ≈ 18 mm giải phẫu (cung răng ~60mm ≈ 3.3 units)

export class Medical3DEngine {
  constructor(container, overlayContainer, callbacks = {}) {
    this.container = container;
    this.overlayContainer = overlayContainer;
    this.callbacks = callbacks;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#09111f');

    this.camera = new THREE.PerspectiveCamera(38, 1, 0.1, 100);
    this.camera.position.set(0.3, 0.6, 6.2);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.container.appendChild(this.renderer.domElement);

    // Môi trường HDRI PBR giúp men răng, titanium và mô mềm có độ bóng chân thực
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.envRT = pmrem.fromScene(new RoomEnvironment(), 0.04);
    this.scene.environment = this.envRT.texture;
    pmrem.dispose();

    // Hệ thống đèn 3 điểm chuẩn y khoa
    this.setupLights();

    // OrbitControls mượt mà
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.07;
    this.controls.minDistance = 2.0;
    this.controls.maxDistance = 14.0;
    this.controls.target.set(0, -0.1, 0.2);

    // Nhóm đối tượng chính
    this.rootGroup = new THREE.Group();
    this.softTissueGroup = new THREE.Group();
    this.maxillaGroup = new THREE.Group();
    this.mandibleGroup = new THREE.Group();
    this.referenceGroup = new THREE.Group();
    this.customModelGroup = new THREE.Group();
    this.annotationGroup = new THREE.Group();
    this.measurementGroup = new THREE.Group();

    this.rootGroup.add(
      this.softTissueGroup,
      this.maxillaGroup,
      this.mandibleGroup,
      this.referenceGroup,
      this.customModelGroup,
      this.annotationGroup,
      this.measurementGroup
    );
    this.scene.add(this.rootGroup);

    // Trạng thái tương tác
    this.currentCase = null;
    this.morphValue = 0;
    this.displayMode = 'shaded'; // shaded | xray | wireframe | heatmap
    this.interactionMode = 'orbit'; // orbit | measure | annotate
    this.autoRotate = false;
    this.showAnnotations = true;
    this.layersVisible = {
      softTissue: true,
      maxilla: true,
      mandible: true,
      reference: true
    };

    this.raycaster = new THREE.Raycaster();
    this.pointerDownPos = new THREE.Vector2();
    this.measurePoints = [];
    this.annotationsData = [];
    this.annotationDomItems = [];
    this.measurementDomBadge = null;

    // Camera animation state
    this.camAnim = null;

    // Vật liệu dùng chung (cập nhật theo mode)
    this.materials = this.createMaterials();

    // Lưu các hàm cập nhật morph theo ca bệnh
    this.morphUpdater = null;

    this.bindEvents();
    this.resize();
    this.animate();
  }

  setupLights() {
    const keyLight = new THREE.DirectionalLight(0xfff5eb, 2.1);
    keyLight.position.set(4.5, 6.0, 5.5);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.bias = -0.0005;
    this.scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x38bdf8, 1.35);
    rimLight.position.set(-5.0, 3.0, -4.0);
    this.scene.add(rimLight);

    const fillLight = new THREE.HemisphereLight(0xdbeafe, 0x1e293b, 0.75);
    this.scene.add(fillLight);
  }

  createMaterials() {
    return {
      enamel: new THREE.MeshPhysicalMaterial({
        color: 0xfaf5e8,
        roughness: 0.22,
        metalness: 0.02,
        clearcoat: 0.65,
        clearcoatRoughness: 0.18
      }),
      gingiva: new THREE.MeshPhysicalMaterial({
        color: 0xd97383,
        roughness: 0.42,
        metalness: 0.0,
        clearcoat: 0.35,
        clearcoatRoughness: 0.3
      }),
      bone: new THREE.MeshPhysicalMaterial({
        color: 0xe9dec8,
        roughness: 0.62,
        metalness: 0.02
      }),
      boneHighlight: new THREE.MeshPhysicalMaterial({
        color: 0xf97316,
        roughness: 0.5,
        metalness: 0.05
      }),
      nerve: new THREE.MeshStandardMaterial({
        color: 0xfacc15,
        emissive: 0xca8a04,
        emissiveIntensity: 0.45,
        roughness: 0.35
      }),
      titanium: new THREE.MeshStandardMaterial({
        color: 0xcbd5e1,
        roughness: 0.22,
        metalness: 0.88
      }),
      skin: new THREE.MeshPhysicalMaterial({
        color: 0xe6b89c,
        roughness: 0.48,
        metalness: 0.0,
        transparent: true,
        opacity: 0.82,
        side: THREE.DoubleSide
      }),
      impactedTooth: new THREE.MeshPhysicalMaterial({
        color: 0xfca5a5,
        roughness: 0.28,
        clearcoat: 0.5
      }),
      heatmapSkin: new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.42,
        metalness: 0.05,
        side: THREE.DoubleSide
      }),
      xrayBone: new THREE.MeshPhysicalMaterial({
        color: 0x7dd3fc,
        roughness: 0.25,
        transparent: true,
        opacity: 0.22,
        depthWrite: false,
        side: THREE.DoubleSide
      }),
      xrayTooth: new THREE.MeshPhysicalMaterial({
        color: 0xe0f2fe,
        roughness: 0.2,
        transparent: true,
        opacity: 0.42,
        depthWrite: false
      }),
      wireframe: new THREE.MeshStandardMaterial({
        color: 0x38bdf8,
        wireframe: true
      })
    };
  }

  bindEvents() {
    this._onResize = () => this.resize();
    window.addEventListener('resize', this._onResize);

    const dom = this.renderer.domElement;
    this._onPointerDown = (e) => {
      this.pointerDownPos.set(e.clientX, e.clientY);
    };
    this._onPointerUp = (e) => {
      const dx = e.clientX - this.pointerDownPos.x;
      const dy = e.clientY - this.pointerDownPos.y;
      if (Math.hypot(dx, dy) > 5) return; // Kéo xoay camera, không tính là click

      if (this.interactionMode === 'measure') {
        this.handleMeasureClick(e);
      } else if (this.interactionMode === 'annotate') {
        this.handleAnnotateClick(e);
      }
    };
    dom.addEventListener('pointerdown', this._onPointerDown);
    dom.addEventListener('pointerup', this._onPointerUp);
  }

  resize() {
    if (!this.container) return;
    const rect = this.container.getBoundingClientRect();
    const w = Math.max(rect.width, 320);
    const h = Math.max(rect.height, 320);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
  }

  clearGroup(group) {
    while (group.children.length > 0) {
      const child = group.children[0];
      group.remove(child);
      child.traverse?.((node) => {
        if (node.geometry) node.geometry.dispose();
      });
    }
  }

  loadCase(caseObj) {
    this.currentCase = caseObj;
    this.morphValue = 0;
    this.clearMeasurements();
    this.clearGroup(this.softTissueGroup);
    this.clearGroup(this.maxillaGroup);
    this.clearGroup(this.mandibleGroup);
    this.clearGroup(this.referenceGroup);
    this.clearGroup(this.customModelGroup);

    const preset = caseObj.modelPreset || 'class3';

    // Thiết lập hiển thị lớp giải phẫu tối ưu mặc định theo từng loại ca bệnh
    if (preset === 'cleft' || preset === 'asymmetry') {
      this.layersVisible = { softTissue: true, maxilla: true, mandible: true, reference: true };
      this.materials.skin.opacity = 0.88;
    } else if (preset === 'trauma') {
      this.layersVisible = { softTissue: false, maxilla: true, mandible: true, reference: true };
      this.materials.skin.opacity = 0.32;
    } else {
      this.layersVisible = { softTissue: false, maxilla: true, mandible: true, reference: true };
      this.materials.skin.opacity = 0.35;
    }

    if (preset === 'asymmetry') {
      this.displayMode = 'heatmap';
    } else {
      this.displayMode = 'shaded';
    }

    this.buildReferencePlanes(preset);
    this.buildCaseGeometry(preset);

    // Nếu người dùng từng tải file STL/OBJ/PLY cho ca tự tạo
    if (caseObj.customGeometryData) {
      this.loadParsedCustomGeometry(caseObj.customGeometryData);
    }

    this.setAnnotations(caseObj.annotations || []);
    this.applyLayerVisibility();
    this.applyDisplayMode();
    this.setCameraView(preset === 'trauma' ? 'frontal' : 'three-quarter', false);

    return {
      layersVisible: { ...this.layersVisible },
      displayMode: this.displayMode
    };
  }

  buildReferencePlanes(preset) {
    // Mặt phẳng đối xứng giữa (Mid-sagittal plane)
    const sagGeo = new THREE.PlaneGeometry(4.2, 4.4);
    const sagMat = new THREE.MeshBasicMaterial({
      color: 0x22c55e,
      transparent: true,
      opacity: preset === 'asymmetry' ? 0.16 : 0.08,
      side: THREE.DoubleSide,
      depthWrite: false
    });
    const sagPlane = new THREE.Mesh(sagGeo, sagMat);
    sagPlane.rotation.y = Math.PI / 2;
    sagPlane.position.set(0, -0.1, 0.2);

    const sagEdges = new THREE.LineSegments(
      new THREE.EdgesGeometry(sagGeo),
      new THREE.LineBasicMaterial({ color: 0x22c55e, transparent: true, opacity: 0.45 })
    );
    sagPlane.add(sagEdges);
    this.referenceGroup.add(sagPlane);

    // Mặt phẳng nhai / Mặt phẳng ngang Frankfurt
    const grid = new THREE.GridHelper(5.6, 14, 0x0ea5e9, 0x1e293b);
    grid.position.set(0, -2.0, 0.2);
    this.referenceGroup.add(grid);
  }

  buildCaseGeometry(preset) {
    // Luôn dựng hệ cung răng trên/dưới giải phẫu chi tiết cho các ca RHM
    const dentalCfg = {
      missingLowerLeft6: preset === 'implant',
      impactedLowerRight8: preset === 'wisdom',
      hasImplant36: preset === 'implant',
      cleftPalateGap: preset === 'cleft',
      asymmetrySkew: preset === 'asymmetry' ? -0.22 : 0
    };

    this.buildDentalArch(this.maxillaGroup, true, dentalCfg);
    this.buildDentalArch(this.mandibleGroup, false, dentalCfg);

    // Dựng mô mềm khuôn mặt 3D (Facial Scan Mesh)
    this.facialMeshData = this.buildFacialScanMesh(preset);
    if (this.facialMeshData) {
      this.softTissueGroup.add(this.facialMeshData.mesh);
      if (preset === 'cleft') {
        this.softTissueGroup.add(this.buildArucoMarkerPatch());
      }
    }

    // Dựng cấu trúc đặc thù theo từng ca bệnh
    if (preset === 'class3') {
      // Vị trí ban đầu trước điều trị: hàm dưới nhô ra trước (+0.26), hàm trên lùi (-0.18)
      this.mandibleGroup.position.set(0, 0, 0.26);
      this.maxillaGroup.position.set(0, 0, -0.16);
      this.morphUpdater = (t) => {
        this.mandibleGroup.position.z = THREE.MathUtils.lerp(0.26, -0.06, t);
        this.maxillaGroup.position.z = THREE.MathUtils.lerp(-0.16, 0.08, t);
        if (this.facialMeshData) {
          this.updateFacialVertices(this.facialMeshData, preset, t);
        }
      };
    } else if (preset === 'cleft') {
      this.morphUpdater = (t) => {
        if (this.facialMeshData) {
          this.updateFacialVertices(this.facialMeshData, preset, t);
        }
      };
    } else if (preset === 'implant') {
      const implantAssembly = this.buildImplantAssembly();
      this.mandibleGroup.add(implantAssembly.group);
      this.morphUpdater = (t) => {
        // t=0: mất răng 36 hiện tại; t=1: trụ Implant & mão sứ Zirconia vào vị trí hoàn chỉnh
        implantAssembly.implant.position.y = THREE.MathUtils.lerp(0.55, -0.42, Math.min(t * 1.5, 1));
        implantAssembly.implant.visible = t > 0.05;
        implantAssembly.crown.visible = t > 0.5;
        implantAssembly.crown.position.y = THREE.MathUtils.lerp(0.55, -0.05, Math.max((t - 0.5) * 2, 0));
      };
      this.morphUpdater(0.45); // Mặc định ban đầu hé lộ vị trí quy hoạch Implant
    } else if (preset === 'trauma') {
      const traumaRig = this.buildZMCFractureRig();
      this.maxillaGroup.add(traumaRig.group);
      this.morphUpdater = (t) => {
        traumaRig.zygoma.position.x = THREE.MathUtils.lerp(1.01, 1.25, t);
        traumaRig.zygoma.position.y = THREE.MathUtils.lerp(0.36, 0.52, t);
        traumaRig.zygoma.position.z = THREE.MathUtils.lerp(0.93, 1.15, t);
        traumaRig.zygoma.rotation.z = THREE.MathUtils.lerp(0.14, 0.0, t);
        traumaRig.plates.visible = t > 0.65;
        traumaRig.plates.scale.setScalar(THREE.MathUtils.lerp(0.5, 1, Math.max((t - 0.65) / 0.35, 0)));
      };
      this.morphUpdater(0);
    } else {
      this.morphUpdater = null;
    }
  }

  buildDentalArch(targetGroup, isUpper, cfg) {
    const signY = isUpper ? 1 : -1;
    const baseY = isUpper ? 0.16 : -0.20;

    // Đường cong cung răng hình chữ U chuẩn parabolic
    const archPoints = [];
    const numPts = 28;
    for (let i = 0; i <= numPts; i++) {
      const u = (i / numPts) * 2 - 1; // -1 .. +1
      const x = Math.sin(u * 1.32) * 1.58 + (isUpper ? 0 : cfg.asymmetrySkew * 0.45);
      const z = Math.cos(u * 1.32) * 2.18 - 0.38;
      archPoints.push(new THREE.Vector3(x, baseY + signY * 0.24, z));
    }
    const archCurve = new THREE.CatmullRomCurve3(archPoints);

    // Nền nướu (Gingiva)
    const gingivaGeo = new THREE.TubeGeometry(archCurve, 44, 0.23, 12, false);
    const gingivaMesh = new THREE.Mesh(gingivaGeo, this.materials.gingiva);
    gingivaMesh.userData = { role: 'gingiva' };
    gingivaMesh.castShadow = true;
    gingivaMesh.receiveShadow = true;
    targetGroup.add(gingivaMesh);

    // Xương hàm nền (Maxilla / Mandible basal bone)
    if (!isUpper) {
      const boneCurvePts = [
        new THREE.Vector3(-1.72, 0.55, -1.55), // Lồi cầu phải
        new THREE.Vector3(-1.68, -0.78, -1.25), // Góc hàm phải
        new THREE.Vector3(-1.35 + cfg.asymmetrySkew * 0.3, -1.05, 0.2),
        new THREE.Vector3(cfg.asymmetrySkew, -1.18, 1.75), // Cằm (Pogonion/Menton)
        new THREE.Vector3(1.35 + cfg.asymmetrySkew * 0.3, -1.05, 0.2),
        new THREE.Vector3(1.68, -0.78, -1.25), // Góc hàm trái
        new THREE.Vector3(1.72, 0.55, -1.55)  // Lồi cầu trái
      ];
      const mandCurve = new THREE.CatmullRomCurve3(boneCurvePts);
      const mandGeo = new THREE.TubeGeometry(mandCurve, 56, 0.34, 14, false);
      const mandMesh = new THREE.Mesh(mandGeo, this.materials.bone);
      mandMesh.userData = { role: 'bone' };
      mandMesh.castShadow = true;
      mandMesh.receiveShadow = true;
      targetGroup.add(mandMesh);

      // Ống thần kinh răng dưới (IAN) hai bên
      [-1, 1].forEach((side) => {
        const nervePts = [
          new THREE.Vector3(side * 1.66, 0.12, -1.3),
          new THREE.Vector3(side * 1.56, -0.82, -0.95),
          new THREE.Vector3(side * 1.42, -0.92, 0.25),
          new THREE.Vector3(side * 0.95, -0.88, 1.18)
        ];
        const nerveGeo = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(nervePts), 24, 0.055, 8, false);
        const nerveMesh = new THREE.Mesh(nerveGeo, this.materials.nerve);
        nerveMesh.userData = { role: 'nerve' };
        targetGroup.add(nerveMesh);
      });
    } else {
      // Khối nền xương hàm trên & vòm miệng
      const maxPts = [
        new THREE.Vector3(-1.55, 0.72, -1.1),
        new THREE.Vector3(-1.38, 0.68, 0.55),
        new THREE.Vector3(0, 0.66, 1.68),
        new THREE.Vector3(1.38, 0.68, 0.55),
        new THREE.Vector3(1.55, 0.72, -1.1)
      ];
      const maxGeo = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(maxPts), 36, 0.3, 12, false);
      const maxMesh = new THREE.Mesh(maxGeo, this.materials.bone);
      maxMesh.userData = { role: 'bone' };
      maxMesh.castShadow = true;
      targetGroup.add(maxMesh);
    }

    // Tạo 14 răng trên mỗi cung hàm (từ răng 7 phải đến răng 7 trái)
    const toothCount = 14;
    for (let i = 0; i < toothCount; i++) {
      const tNorm = (i + 0.5) / toothCount; // 0..1
      const pos = archCurve.getPointAt(tNorm);
      const tangent = archCurve.getTangentAt(tNorm);

      // Chỉ số giải phẫu từ đường giữa (0 = trung tâm, 6 = răng cối lớn)
      const distFromMid = Math.abs(i - 6.5);
      const isRightSide = i < 6.5;

      // Bỏ qua R36 (hàm dưới bên trái, i === 12) nếu là ca Implant
      if (!isUpper && cfg.missingLowerLeft6 && i === 12) {
        continue;
      }
      // Bỏ qua R22 (bên khe hở) nếu là ca khe hở cung hàm
      if (isUpper && cfg.cleftPalateGap && i === 8) {
        continue;
      }

      const toothGroup = this.createAnatomicalTooth(distFromMid, isUpper);
      toothGroup.position.copy(pos);
      toothGroup.position.y -= signY * 0.24;

      // Xoay răng bám theo tiếp tuyến cung răng
      const angleY = Math.atan2(tangent.x, tangent.z) + Math.PI / 2;
      toothGroup.rotation.y = angleY;

      targetGroup.add(toothGroup);
    }

    // Răng khôn 48 mọc lệch ngầm gần 45° (bên phải hàm dưới = -X)
    if (!isUpper && cfg.impactedLowerRight8) {
      const wTooth = this.createAnatomicalTooth(6.0, false, true);
      wTooth.position.set(-1.62, -0.42, -0.35);
      wTooth.rotation.set(0.75, 0.15, -0.25); // Nghiêng gần 45 độ
      targetGroup.add(wTooth);
    }
  }

  createAnatomicalTooth(distFromMid, isUpper, isImpacted = false) {
    const group = new THREE.Group();
    const signY = isUpper ? -1 : 1; // thân răng hướng vào mặt nhai
    const mat = isImpacted ? this.materials.impactedTooth : this.materials.enamel;

    let width = 0.23;
    let height = 0.40;
    let depth = 0.17;

    if (distFromMid < 1.0) { // Răng cửa giữa
      width = 0.25; height = 0.43; depth = 0.14;
    } else if (distFromMid < 2.0) { // Răng cửa bên
      width = 0.21; height = 0.39; depth = 0.14;
    } else if (distFromMid < 3.0) { // Răng nanh
      width = 0.23; height = 0.44; depth = 0.18;
    } else if (distFromMid < 5.0) { // Răng cối nhỏ
      width = 0.24; height = 0.36; depth = 0.23;
    } else { // Răng cối lớn
      width = 0.32; height = 0.35; depth = 0.29;
    }

    // Thân răng điêu khắc mịn
    const crownGeo = new THREE.SphereGeometry(0.5, 16, 14);
    crownGeo.scale(width, height, depth);
    const crown = new THREE.Mesh(crownGeo, mat);
    crown.position.y = signY * (height * 0.4);
    crown.userData = { role: isImpacted ? 'impacted' : 'tooth' };
    crown.castShadow = true;
    crown.receiveShadow = true;
    group.add(crown);

    // Chân răng chìm trong xương ổ (hiển thị đẹp ở chế độ X-Ray)
    const rootGeo = new THREE.ConeGeometry(width * 0.38, height * 0.9, 10);
    const root = new THREE.Mesh(rootGeo, mat);
    root.position.y = -signY * (height * 0.45);
    if (!isUpper) root.rotation.x = Math.PI;
    root.userData = { role: isImpacted ? 'impacted' : 'tooth' };
    group.add(root);

    return group;
  }

  buildImplantAssembly() {
    const group = new THREE.Group();

    // Trụ Implant Titanium có ren xoắn vùng R36 (bên trái = +X, khớp vị trí i === 12)
    const implantGroup = new THREE.Group();
    implantGroup.position.set(1.36, -0.42, 0.72);

    const bodyGeo = new THREE.CylinderGeometry(0.11, 0.085, 0.62, 18);
    const body = new THREE.Mesh(bodyGeo, this.materials.titanium);
    body.userData = { role: 'implant' };
    implantGroup.add(body);

    // Các vòng ren Titanium
    for (let i = -2; i <= 2; i++) {
      const ringGeo = new THREE.TorusGeometry(0.112, 0.014, 8, 20);
      const ring = new THREE.Mesh(ringGeo, this.materials.titanium);
      ring.rotation.x = Math.PI / 2;
      ring.position.y = i * 0.095;
      ring.userData = { role: 'implant' };
      implantGroup.add(ring);
    }

    // Mão sứ Zirconia phục hình
    const crownGroup = new THREE.Group();
    crownGroup.position.set(1.36, -0.05, 0.72);
    const crownGeo = new THREE.BoxGeometry(0.32, 0.28, 0.30);
    const crownMesh = new THREE.Mesh(crownGeo, this.materials.enamel);
    crownMesh.userData = { role: 'tooth' };
    crownGroup.add(crownMesh);

    group.add(implantGroup, crownGroup);
    return { group, implant: implantGroup, crown: crownGroup };
  }

  buildZMCFractureRig() {
    const group = new THREE.Group();

    // Khối xương gò má bên trái (tọa độ x > 0 theo quy ước bệnh nhân)
    const zygGeo = new THREE.BoxGeometry(0.65, 0.55, 0.58);
    const zygoma = new THREE.Mesh(zygGeo, this.materials.boneHighlight);
    zygoma.position.set(1.25, 0.52, 1.15);
    zygoma.userData = { role: 'bone' };

    // 2 nẹp chữ L Titanium + Vít cố định
    const plates = new THREE.Group();
    const plateBar1 = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.06, 0.04), this.materials.titanium);
    plateBar1.position.set(1.12, 0.32, 1.48);
    const plateBar2 = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.38, 0.04), this.materials.titanium);
    plateBar2.position.set(1.32, 0.16, 1.48);
    plates.add(plateBar1, plateBar2);
    plates.visible = false;

    group.add(zygoma, plates);
    return { group, zygoma, plates };
  }

  buildFacialScanMesh(preset) {
    // Tạo bề mặt lưới khuôn mặt giải phẫu tham số hóa (44×44 lưới mịn)
    const segU = 46;
    const segV = 46;
    const geo = new THREE.BufferGeometry();
    const positions = [];
    const colors = [];
    const basePositions = [];
    const uvs = [];
    const indices = [];

    for (let iv = 0; iv <= segV; iv++) {
      const v = (iv / segV) * 2 - 1; // -1 (cằm) .. +1 (trán)
      for (let iu = 0; iu <= segU; iu++) {
        const u = (iu / segU) * 2 - 1; // -1 (phải) .. +1 (trái)
        const p = this.evalFaceSurfacePoint(u, v, preset, 0);
        positions.push(p.x, p.y, p.z);
        basePositions.push(p.x, p.y, p.z);
        uvs.push(iu / segU, iv / segV);

        const col = this.computeHeatmapColor(u, v, preset);
        colors.push(col.r, col.g, col.b);
      }
    }

    for (let iv = 0; iv < segV; iv++) {
      for (let iu = 0; iu < segU; iu++) {
        const a = iv * (segU + 1) + iu;
        const b = a + 1;
        const c = a + (segU + 1);
        const d = c + 1;
        indices.push(a, b, d);
        indices.push(a, d, c);
      }
    }

    geo.setIndex(indices);
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.computeVertexNormals();

    const mesh = new THREE.Mesh(geo, this.materials.skin);
    mesh.userData = { role: 'skin' };
    mesh.castShadow = true;
    mesh.receiveShadow = true;

    return { mesh, geo, segU, segV, basePositions };
  }

  evalFaceSurfacePoint(u, v, preset, morphT) {
    // Hình khối bán trụ elip khuôn mặt người
    const angle = u * 1.25;
    const widthProfile = 1.92 * (1 - 0.16 * v * v) * (v < -0.35 ? (1 - (-0.35 - v) * 0.42) : 1);
    let x = Math.sin(angle) * widthProfile;
    const y = v * 2.15 + 0.15;
    let z = Math.cos(angle) * 1.85 - 0.15;

    // Gò mũi nổi (Nasal bridge & tip)
    const noseMask = Math.exp(-((u * u) / 0.045 + ((v - 0.05) * (v - 0.05)) / 0.14));
    z += noseMask * 0.56;

    // Hai hố mắt lõm nhẹ
    const eyeL = Math.exp(-(((u - 0.36) ** 2) / 0.03 + ((v - 0.26) ** 2) / 0.025));
    const eyeR = Math.exp(-(((u + 0.36) ** 2) / 0.03 + ((v - 0.26) ** 2) / 0.025));
    z -= (eyeL + eyeR) * 0.22;

    // Gò má hai bên
    const cheekL = Math.exp(-(((u - 0.46) ** 2) / 0.08 + ((v - 0.02) ** 2) / 0.06));
    const cheekR = Math.exp(-(((u + 0.46) ** 2) / 0.08 + ((v - 0.02) ** 2) / 0.06));
    z += (cheekL + cheekR) * 0.2;

    // Môi trên & Môi dưới
    const upperLip = Math.exp(-((u * u) / 0.08 + ((v + 0.28) ** 2) / 0.008));
    const lowerLip = Math.exp(-((u * u) / 0.07 + ((v + 0.42) ** 2) / 0.01));
    z += upperLip * 0.26 + lowerLip * 0.24;

    // Cằm (Pogonion)
    const chin = Math.exp(-((u * u) / 0.08 + ((v + 0.72) ** 2) / 0.035));
    z += chin * 0.24;

    // Biến dạng bệnh lý theo từng ca bệnh & tham số Morph Trước–Sau
    if (preset === 'class3') {
      const lowerThird = THREE.MathUtils.smoothstep(-v, 0.25, 0.85);
      z += lowerThird * THREE.MathUtils.lerp(0.32, -0.05, morphT);
    } else if (preset === 'cleft') {
      // Khe hở môi trên bên trái (u ≈ +0.16..+0.28, v ≈ -0.35..-0.14)
      const cleftMask = Math.exp(-(((u - 0.18) ** 2) / 0.018 + ((v + 0.24) ** 2) / 0.018));
      const openFactor = 1 - morphT;
      z -= cleftMask * 0.42 * openFactor;
      x += Math.sign(u - 0.18) * cleftMask * 0.14 * openFactor;
      // Xẹp nhẹ cánh mũi trái khi chưa mổ
      const alaLeft = Math.exp(-(((u - 0.28) ** 2) / 0.02 + ((v + 0.08) ** 2) / 0.015));
      z -= alaLeft * 0.16 * openFactor;
    } else if (preset === 'asymmetry') {
      const lowerHalf = THREE.MathUtils.smoothstep(-v, 0.1, 0.9);
      x -= lowerHalf * 0.34; // Lệch cằm về bên phải bệnh nhân (x < 0)
      z += cheekL * 0.14 - cheekR * 0.08;
    } else if (preset === 'trauma') {
      z -= cheekL * THREE.MathUtils.lerp(0.35, 0.0, morphT);
    }

    return new THREE.Vector3(x, y, z);
  }

  computeHeatmapColor(u, v, preset) {
    // Bản đồ độ lệch đối xứng (Xanh dương = 0 mm, Xanh lá = 1.5 mm, Vàng = 3.0 mm, Đỏ = >4.5 mm)
    let dev = 0.05;
    if (preset === 'asymmetry') {
      const lower = THREE.MathUtils.smoothstep(-v, 0.1, 0.9);
      const side = Math.abs(u);
      dev = Math.min(1, lower * (0.55 + side * 0.45));
    } else if (preset === 'cleft') {
      dev = Math.exp(-(((u - 0.2) ** 2) / 0.04 + ((v + 0.2) ** 2) / 0.05));
    } else if (preset === 'trauma') {
      dev = Math.exp(-(((u - 0.46) ** 2) / 0.08 + ((v - 0.02) ** 2) / 0.07));
    } else if (preset === 'class3') {
      dev = THREE.MathUtils.smoothstep(-v, 0.3, 0.9) * 0.85;
    }

    const c = new THREE.Color();
    if (dev < 0.35) {
      c.lerpColors(new THREE.Color('#2563eb'), new THREE.Color('#22c55e'), dev / 0.35);
    } else if (dev < 0.7) {
      c.lerpColors(new THREE.Color('#22c55e'), new THREE.Color('#facc15'), (dev - 0.35) / 0.35);
    } else {
      c.lerpColors(new THREE.Color('#facc15'), new THREE.Color('#ef4444'), (dev - 0.7) / 0.3);
    }
    return c;
  }

  updateFacialVertices(facialData, preset, morphT) {
    const posAttr = facialData.geo.getAttribute('position');
    let idx = 0;
    for (let iv = 0; iv <= facialData.segV; iv++) {
      const v = (iv / facialData.segV) * 2 - 1;
      for (let iu = 0; iu <= facialData.segU; iu++) {
        const u = (iu / facialData.segU) * 2 - 1;
        const p = this.evalFaceSurfacePoint(u, v, preset, morphT);
        posAttr.setXYZ(idx, p.x, p.y, p.z);
        idx++;
      }
    }
    posAttr.needsUpdate = true;
    facialData.geo.computeVertexNormals();
  }

  buildArucoMarkerPatch() {
    // Vẽ ArUco Marker 4x4 lên CanvasTexture gắn trên trán bệnh nhi
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 128;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, 128, 128);
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(14, 14, 100, 100);
    const grid = [
      [1, 0, 1, 0],
      [0, 1, 1, 0],
      [1, 1, 0, 1],
      [0, 0, 1, 1]
    ];
    ctx.fillStyle = '#ffffff';
    for (let r = 0; r < 4; r++) {
      for (let c = 0; c < 4; c++) {
        if (grid[r][c]) ctx.fillRect(28 + c * 18, 28 + r * 18, 18, 18);
      }
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.MeshBasicMaterial({ map: tex });
    const patch = new THREE.Mesh(new THREE.PlaneGeometry(0.42, 0.42), mat);
    patch.position.set(0, 1.55, 1.68);
    patch.rotation.x = -0.18;
    patch.userData = { role: 'aruco' };
    return patch;
  }

  setMorphProgress(t) {
    this.morphValue = THREE.MathUtils.clamp(t, 0, 1);
    if (this.morphUpdater) {
      this.morphUpdater(this.morphValue);
    }
  }

  setLayerVisibility(layerKey, visible) {
    this.layersVisible[layerKey] = visible;
    this.applyLayerVisibility();
  }

  applyLayerVisibility() {
    this.softTissueGroup.visible = !!this.layersVisible.softTissue;
    this.maxillaGroup.visible = !!this.layersVisible.maxilla;
    this.mandibleGroup.visible = !!this.layersVisible.mandible;
    this.referenceGroup.visible = !!this.layersVisible.reference;
  }

  setDisplayMode(mode) {
    this.displayMode = mode;
    this.applyDisplayMode();
  }

  applyDisplayMode() {
    const applyToGroup = (group) => {
      group.traverse((obj) => {
        if (!obj.isMesh) return;
        const role = obj.userData?.role;
        if (!role || role === 'aruco') return;

        if (this.displayMode === 'wireframe') {
          obj.material = this.materials.wireframe;
        } else if (this.displayMode === 'xray') {
          if (role === 'nerve' || role === 'implant' || role === 'impacted') {
            obj.material = role === 'nerve' ? this.materials.nerve : role === 'implant' ? this.materials.titanium : this.materials.impactedTooth;
          } else if (role === 'tooth') {
            obj.material = this.materials.xrayTooth;
          } else {
            obj.material = this.materials.xrayBone;
          }
        } else if (this.displayMode === 'heatmap' && role === 'skin') {
          obj.material = this.materials.heatmapSkin;
        } else {
          // shaded
          if (role === 'tooth') obj.material = this.materials.enamel;
          else if (role === 'gingiva') obj.material = this.materials.gingiva;
          else if (role === 'bone') obj.material = obj.parent?.parent === this.maxillaGroup && this.currentCase?.modelPreset === 'trauma' && obj.geometry?.type === 'BoxGeometry' ? this.materials.boneHighlight : this.materials.bone;
          else if (role === 'nerve') obj.material = this.materials.nerve;
          else if (role === 'implant') obj.material = this.materials.titanium;
          else if (role === 'impacted') obj.material = this.materials.impactedTooth;
          else if (role === 'skin') obj.material = this.materials.skin;
        }
      });
    };

    applyToGroup(this.softTissueGroup);
    applyToGroup(this.maxillaGroup);
    applyToGroup(this.mandibleGroup);
    applyToGroup(this.customModelGroup);
  }

  setCameraView(viewName, animate = true) {
    const views = {
      'three-quarter': { pos: [2.75, 0.95, 6.2], target: [0, -0.15, 0.2] },
      'frontal':       { pos: [0.0, 0.1, 6.4],   target: [0, -0.15, 0.2] },
      'right':         { pos: [-6.2, 0.1, 0.2],  target: [0, -0.15, 0.2] },
      'left':          { pos: [6.2, 0.1, 0.2],   target: [0, -0.15, 0.2] },
      'upper':         { pos: [0.0, -5.5, 1.4],  target: [0, 0.2, 0.2] },
      'lower':         { pos: [0.0, 5.5, 1.4],   target: [0, -0.3, 0.2] },
      'submento':      { pos: [0.0, -5.8, 0.4],  target: [0, 0.1, 0.3] }
    };
    const cfg = views[viewName] || views['three-quarter'];
    const targetPos = new THREE.Vector3(...cfg.pos);
    const targetLook = new THREE.Vector3(...cfg.target);

    if (!animate) {
      this.camera.position.copy(targetPos);
      this.controls.target.copy(targetLook);
      this.controls.update();
      return;
    }

    this.camAnim = {
      startPos: this.camera.position.clone(),
      endPos: targetPos,
      startTarget: this.controls.target.clone(),
      endTarget: targetLook,
      startTime: performance.now(),
      duration: 520
    };
  }

  focusOnPoint(posArray) {
    const pt = new THREE.Vector3(...posArray);
    const dir = pt.clone().sub(new THREE.Vector3(0, 0, 0)).normalize();
    if (dir.lengthSq() < 0.01) dir.set(0, 0, 1);
    const endPos = pt.clone().add(dir.multiplyScalar(3.2));
    this.camAnim = {
      startPos: this.camera.position.clone(),
      endPos,
      startTarget: this.controls.target.clone(),
      endTarget: pt,
      startTime: performance.now(),
      duration: 540
    };
  }

  setAnnotations(list) {
    this.annotationsData = list || [];
    this.clearGroup(this.annotationGroup);
    if (this.overlayContainer) {
      this.overlayContainer.querySelectorAll('.pin-3d-badge').forEach((el) => el.remove());
    }
    this.annotationDomItems = [];

    this.annotationsData.forEach((ann, idx) => {
      const sphere = new THREE.Mesh(
        new THREE.SphereGeometry(0.065, 16, 16),
        new THREE.MeshBasicMaterial({ color: 0x38bdf8 })
      );
      sphere.position.set(...ann.position);
      this.annotationGroup.add(sphere);

      if (this.overlayContainer) {
        const badge = document.createElement('button');
        badge.type = 'button';
        badge.className = 'pin-3d-badge';
        badge.innerHTML = `<span class="pin-num">${idx + 1}</span><span class="pin-text">${ann.title}</span>`;
        badge.addEventListener('click', (e) => {
          e.stopPropagation();
          this.focusOnPoint(ann.position);
          this.callbacks.onAnnotationSelect?.(ann, idx);
        });
        this.overlayContainer.appendChild(badge);
        this.annotationDomItems.push({ el: badge, pos: new THREE.Vector3(...ann.position) });
      }
    });
  }

  setAnnotationsVisible(visible) {
    this.showAnnotations = visible;
    this.annotationGroup.visible = visible;
    this.annotationDomItems.forEach((item) => {
      item.el.style.display = visible ? 'inline-flex' : 'none';
    });
  }

  setInteractionMode(mode) {
    this.interactionMode = mode;
    this.renderer.domElement.style.cursor =
      mode === 'measure' ? 'crosshair' : mode === 'annotate' ? 'cell' : 'grab';
  }

  raycastSurface(event) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const mouse = new THREE.Vector2(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      -((event.clientY - rect.top) / rect.height) * 2 + 1
    );
    this.raycaster.setFromCamera(mouse, this.camera);
    const targets = [];
    [this.softTissueGroup, this.maxillaGroup, this.mandibleGroup, this.customModelGroup].forEach((g) => {
      if (g.visible) targets.push(g);
    });
    const hits = this.raycaster.intersectObjects(targets, true);
    return hits.length > 0 ? hits[0] : null;
  }

  handleMeasureClick(event) {
    const hit = this.raycastSurface(event);
    if (!hit) return;

    if (this.measurePoints.length >= 2) {
      this.clearMeasurements();
    }

    const pt = hit.point.clone();
    this.measurePoints.push(pt);

    const marker = new THREE.Mesh(
      new THREE.SphereGeometry(0.055, 14, 14),
      new THREE.MeshBasicMaterial({ color: 0xf43f5e })
    );
    marker.position.copy(pt);
    this.measurementGroup.add(marker);

    if (this.measurePoints.length === 2) {
      const [p1, p2] = this.measurePoints;
      const lineGeo = new THREE.BufferGeometry().setFromPoints([p1, p2]);
      const lineMat = new THREE.LineBasicMaterial({ color: 0xf43f5e, depthTest: false });
      const line = new THREE.Line(lineGeo, lineMat);
      line.renderOrder = 999;
      this.measurementGroup.add(line);

      const distMm = (p1.distanceTo(p2) * UNIT_TO_MM).toFixed(1);
      const mid = p1.clone().add(p2).multiplyScalar(0.5);

      if (this.overlayContainer) {
        const badge = document.createElement('div');
        badge.className = 'measure-3d-badge';
        badge.textContent = `${distMm} mm`;
        this.overlayContainer.appendChild(badge);
        this.measurementDomBadge = { el: badge, pos: mid };
      }
      this.callbacks.onMeasured?.(distMm);
    }
  }

  handleAnnotateClick(event) {
    const hit = this.raycastSurface(event);
    if (!hit) return;
    const p = hit.point;
    this.callbacks.onRequestNewAnnotation?.([
      Number(p.x.toFixed(2)),
      Number(p.y.toFixed(2)),
      Number(p.z.toFixed(2))
    ]);
  }

  clearMeasurements() {
    this.measurePoints = [];
    this.clearGroup(this.measurementGroup);
    if (this.measurementDomBadge) {
      this.measurementDomBadge.el.remove();
      this.measurementDomBadge = null;
    }
  }

  async loadCustomModelFile(file) {
    const ext = file.name.split('.').pop().toLowerCase();
    let object3D = null;

    if (ext === 'stl') {
      const buf = await file.arrayBuffer();
      const geo = new STLLoader().parse(buf);
      geo.computeVertexNormals();
      object3D = new THREE.Mesh(geo, this.materials.bone);
      object3D.userData = { role: 'bone' };
    } else if (ext === 'obj') {
      const text = await file.text();
      object3D = new OBJLoader().parse(text);
      object3D.traverse((c) => {
        if (c.isMesh) {
          c.material = this.materials.enamel;
          c.userData = { role: 'tooth' };
        }
      });
    } else if (ext === 'ply') {
      const buf = await file.arrayBuffer();
      const geo = new PLYLoader().parse(buf);
      geo.computeVertexNormals();
      const hasColor = !!geo.getAttribute('color');
      const mat = hasColor
        ? new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.45 })
        : this.materials.skin;
      object3D = new THREE.Mesh(geo, mat);
      if (!hasColor) object3D.userData = { role: 'skin' };
    } else if (ext === 'glb' || ext === 'gltf') {
      const buf = await file.arrayBuffer();
      const gltf = await new GLTFLoader().parseAsync(buf, '');
      object3D = gltf.scene;
      object3D.traverse((c) => {
        if (c.isMesh) {
          c.userData = { role: 'skin' };
        }
      });
    } else {
      throw new Error('Định dạng không hỗ trợ. Vui lòng chọn tệp .STL, .OBJ, .PLY, .GLB hoặc .GLTF.');
    }

    this.displayUploadedObject(object3D);
    return { fileName: file.name, format: ext.toUpperCase() };
  }

  loadCustomSTLBuffer(stlBuffer, meta = {}) {
    const rawBuffer = stlBuffer instanceof ArrayBuffer
      ? stlBuffer
      : stlBuffer.buffer.slice(stlBuffer.byteOffset, stlBuffer.byteOffset + stlBuffer.byteLength);
    const geo = new STLLoader().parse(rawBuffer);
    geo.computeVertexNormals();
    const matMap = {
      enamel: this.materials.enamel,
      skin: this.materials.skin,
      bone: this.materials.bone,
      gingiva: this.materials.gingiva,
      titanium: this.materials.titanium,
      xray: this.materials.xrayBone
    };
    const mat = matMap[meta.materialKey] || this.materials.bone;
    const roleMap = {
      enamel: 'tooth',
      skin: 'skin',
      bone: 'bone',
      gingiva: 'gingiva',
      titanium: 'implant',
      xray: 'bone'
    };
    const mesh = new THREE.Mesh(geo, mat);
    mesh.userData = { role: roleMap[meta.materialKey] || 'bone' };
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.displayUploadedObject(mesh);
  }

  displayUploadedObject(object3D) {
    // Ẩn mô hình mẫu quy trình để hiển thị rõ tệp 3D thật của người dùng
    this.clearGroup(this.softTissueGroup);
    this.clearGroup(this.maxillaGroup);
    this.clearGroup(this.mandibleGroup);
    this.clearGroup(this.customModelGroup);

    // Chuẩn hóa kích thước & đưa về tâm (0, 0, 0)
    object3D.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(object3D);
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    const maxDim = Math.max(size.x, size.y, size.z) || 1;
    const scale = 3.6 / maxDim;

    const wrapper = new THREE.Group();
    wrapper.add(object3D);
    wrapper.scale.setScalar(scale);
    wrapper.position.copy(center).multiplyScalar(-scale);

    this.customModelGroup.add(wrapper);
    this.setCameraView('three-quarter', true);
  }

  loadParsedCustomGeometry(data) {
    // Placeholder cho trường hợp ca mới có lưu thông tin mô hình tùy chỉnh
    if (data?.preset) {
      this.buildCaseGeometry(data.preset);
    }
  }

  exportCurrentSTL(filename = 'case_model_3d.stl') {
    const exporter = new STLExporter();
    const exportGroup = new THREE.Group();
    [this.maxillaGroup, this.mandibleGroup, this.softTissueGroup, this.customModelGroup].forEach((g) => {
      if (g.visible && g.children.length > 0) {
        exportGroup.add(g.clone());
      }
    });
    const buffer = exporter.parse(exportGroup, { binary: true });
    const blob = new Blob([buffer], { type: 'application/octet-stream' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  updateOverlayPositions() {
    if (!this.overlayContainer) return;
    const w = this.renderer.domElement.clientWidth;
    const h = this.renderer.domElement.clientHeight;
    if (!w || !h) return;

    const projectToScreen = (vec3) => {
      const v = vec3.clone().project(this.camera);
      return {
        x: (v.x * 0.5 + 0.5) * w,
        y: (-v.y * 0.5 + 0.5) * h,
        visible: v.z >= -1 && v.z <= 1
      };
    };

    if (this.showAnnotations) {
      this.annotationDomItems.forEach((item) => {
        const p = projectToScreen(item.pos);
        if (!p.visible) {
          item.el.style.opacity = '0';
          item.el.style.pointerEvents = 'none';
        } else {
          item.el.style.opacity = '1';
          item.el.style.pointerEvents = 'auto';
          item.el.style.transform = `translate3d(${p.x}px, ${p.y}px, 0) translate(-50%, -125%)`;
        }
      });
    }

    if (this.measurementDomBadge) {
      const p = projectToScreen(this.measurementDomBadge.pos);
      this.measurementDomBadge.el.style.display = p.visible ? 'block' : 'none';
      this.measurementDomBadge.el.style.transform = `translate3d(${p.x}px, ${p.y}px, 0) translate(-50%, -135%)`;
    }
  }

  animate() {
    this._raf = requestAnimationFrame(() => this.animate());

    if (this.camAnim) {
      const elapsed = performance.now() - this.camAnim.startTime;
      const t = Math.min(elapsed / this.camAnim.duration, 1);
      // Cubic-bezier easeOutCubic
      const ease = 1 - Math.pow(1 - t, 3);
      this.camera.position.lerpVectors(this.camAnim.startPos, this.camAnim.endPos, ease);
      this.controls.target.lerpVectors(this.camAnim.startTarget, this.camAnim.endTarget, ease);
      if (t >= 1) this.camAnim = null;
    }

    if (this.autoRotate) {
      this.controls.autoRotate = true;
      this.controls.autoRotateSpeed = 1.6;
    } else {
      this.controls.autoRotate = false;
    }

    this.controls.update();
    this.renderer.render(this.scene, this.camera);
    this.updateOverlayPositions();
  }

  dispose() {
    cancelAnimationFrame(this._raf);
    window.removeEventListener('resize', this._onResize);
    this.renderer.domElement.removeEventListener('pointerdown', this._onPointerDown);
    this.renderer.domElement.removeEventListener('pointerup', this._onPointerUp);
    this.controls.dispose();
    this.envRT?.dispose();
    this.renderer.dispose();
  }
}
