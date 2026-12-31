import * as THREE from 'three';

const GOLDEN_ANGLE = 2.399963229728653; // 137.507764°
const MAX_CLUSTERS_DESKTOP = 44;
const MAX_CLUSTERS_MOBILE = 14;

interface FloretSpec {
  localPos: THREE.Vector3;
  localQuat: THREE.Quaternion;
  targetScale: number;
  waveDelay: number; // nở sóng từ dưới lên trên bên trong từng chùm cầu
  instanceIndex: number;
}

interface LeafSpec {
  localPos: THREE.Vector3;
  localQuat: THREE.Quaternion;
  targetScale: number;
  instanceIndex: number;
}

interface HydrangeaCluster {
  baseX: number;
  baseY: number;
  baseZ: number;
  radius: number;
  startDelay: number;
  bloomDuration: number;
  age: number;
  swaySpeed: number;
  swayAmp: number;
  swayPhase: number;
  florets: FloretSpec[];
  leaves: LeafSpec[];
}

interface FireflyAgent {
  baseX: number;
  baseY: number;
  baseZ: number;
  ampX: number;
  ampY: number;
  ampZ: number;
  speedX: number;
  speedY: number;
  speedZ: number;
  phase: number;
  size: number;
}

const FIREFLY_VERTEX = /* glsl */ `
  uniform float uPixelRatio;
  uniform float uTime;
  uniform float uMobileGlow;

  attribute float aSize;
  attribute float aPhase;

  varying float vGlow;

  void main() {
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mvPos;

    float pulse = 0.45 + 0.55 * sin(uTime * 2.3 + aPhase);
    vGlow = pulse;
    float boost = mix(1.0, 1.15, uMobileGlow);
    float maxPt = mix(20.0, 14.0, uMobileGlow);
    gl_PointSize = clamp(aSize * boost * uPixelRatio * (10.5 / max(1.8, -mvPos.z)) * (0.82 + pulse * 0.32), 2.0, maxPt);
  }
`;

const FIREFLY_FRAGMENT = /* glsl */ `
  uniform float uMobileGlow;
  varying float vGlow;

  void main() {
    vec2 uv = gl_PointCoord * 2.0 - 1.0;
    float d = length(uv);
    if (d > 1.0) discard;

    if (uMobileGlow > 0.5) {
      float core = 1.0 - smoothstep(0.0, 0.42, d);
      float halo = 1.0 - smoothstep(0.0, 1.0, d);
      vec3 warmGold = vec3(1.0, 0.88, 0.54);
      vec3 col = mix(warmGold * 1.12, vec3(1.0, 0.97, 0.86), core * 0.72);
      float alpha = (core * 0.85 + halo * halo * 0.45) * (0.58 + 0.42 * vGlow);
      gl_FragColor = vec4(col, alpha);
      return;
    }

    float core = exp(-d * d * 7.5);
    float halo = pow(1.0 - d, 2.2);
    // Đom đóm vàng champagne HDR (#ffe08a * 2.4) bắt sáng lung linh qua UnrealBloomPass (threshold 1.05)
    vec3 col = vec3(1.0, 0.878, 0.541) * (2.4 * (0.65 + 0.55 * vGlow));
    col = mix(col, vec3(2.8, 2.65, 2.1), core * 0.45);
    gl_FragColor = vec4(col, halo * (0.55 + 0.45 * vGlow));
  }
`;

/**
 * Tạo geometry 1 bông hoa cẩm tú cầu con 4 cánh tròn mềm (Bezier oval/giọt nước, KHÔNG tam giác nhọn)
 * + tích hợp sẵn hạt nhụy vàng kem ngọc trai ở chính giữa (KHÔNG có lỗ đen!) trong cùng 1 BufferGeometry.
 * Trên mobile giảm curveSegments xuống 3 (giảm 75% tam giác GPU nhưng vẫn tròn mịn).
 */
function createHydrangeaFloretGeometry(isMobile: boolean): THREE.BufferGeometry {
  // 1 cánh tròn oval/giọt nước mềm bằng đường cong Bezier
  const petalShape = new THREE.Shape();
  petalShape.moveTo(0, 0.008);
  petalShape.bezierCurveTo(0.056, 0.028, 0.072, 0.095, 0.036, 0.132);
  petalShape.bezierCurveTo(0.015, 0.15, -0.015, 0.15, -0.036, 0.132);
  petalShape.bezierCurveTo(-0.072, 0.095, -0.056, 0.028, 0, 0.008);

  const singlePetal = new THREE.ShapeGeometry(petalShape, isMobile ? 3 : 7);
  const spPos = singlePetal.getAttribute('position');
  const spIdx = singlePetal.getIndex();

  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  let vOffset = 0;

  // Ghép 4 cánh tròn đều quanh tâm (0°, 90°, 180°, 270°) có độ uốn khum nhẹ tự nhiên
  const petalAngles = [0, Math.PI * 0.5, Math.PI, Math.PI * 1.5];
  for (let p = 0; p < 4; p++) {
    const ang = petalAngles[p];
    const cs = Math.cos(ang);
    const sn = Math.sin(ang);
    const tiltZ = (p % 2 === 0 ? 1 : -1) * 0.004; // lệch nhẹ 2 cặp cánh không đè z-fighting

    for (let i = 0; i < spPos.count; i++) {
      const px = spPos.getX(i);
      const py = spPos.getY(i);
      // Độ uốn khum mềm hình đĩa hoa cẩm tú cầu thật (viền cong nhẹ lên trên +Z)
      const r = Math.hypot(px, py);
      const cupZ = r * r * 1.15 - px * px * 1.2 + tiltZ;

      const rx = px * cs - py * sn;
      const ry = px * sn + py * cs;
      positions.push(rx, ry, cupZ);

      // Chuyển sắc nhẹ ngay trên từng cánh: gốc hồng dịu hơn một chút → mép sáng trắng hồng trong trẻo
      const edgeBright = Math.min(1, r / 0.145);
      const shade = 0.86 + edgeBright * 0.14;
      colors.push(shade, shade * (0.94 + edgeBright * 0.06), shade * (0.96 + edgeBright * 0.04));
    }

    if (spIdx) {
      for (let i = 0; i < spIdx.count; i++) {
        indices.push(spIdx.getX(i) + vOffset);
      }
    }
    vOffset += spPos.count;
  }
  singlePetal.dispose();

  // Tâm bông hoa: hạt nhụy vàng kem ngọc trai (#fff5d6) nổi nhẹ lên +Z — TUYỆT ĐỐI không có lỗ đen!
  const pearlGeo = new THREE.SphereGeometry(
    0.024,
    isMobile ? 4 : 7,
    isMobile ? 3 : 5,
    0,
    Math.PI * 2,
    0,
    Math.PI * 0.65,
  );
  pearlGeo.rotateX(Math.PI * 0.5); // xoay đỉnh cầu hướng ra +Z
  pearlGeo.translate(0, 0, 0.006);
  const pPos = pearlGeo.getAttribute('position');
  const pIdx = pearlGeo.getIndex();
  const pearlCol = new THREE.Color('#fff5d6');

  for (let i = 0; i < pPos.count; i++) {
    positions.push(pPos.getX(i), pPos.getY(i), pPos.getZ(i));
    colors.push(pearlCol.r, pearlCol.g, pearlCol.b);
  }
  if (pIdx) {
    for (let i = 0; i < pIdx.count; i++) {
      indices.push(pIdx.getX(i) + vOffset);
    }
  }
  pearlGeo.dispose();

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  merged.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  merged.setIndex(indices);
  if (!isMobile) merged.computeVertexNormals();
  return merged;
}

/**
 * Lá cẩm tú cầu bo tròn mềm (dáng oval rộng, đặt thấp phía sau mỗi chùm),
 * màu xanh rêu đêm trầm (#14332a → #1f4d3d), tuyệt đối không xanh neon.
 */
function createHydrangeaLeafGeometry(isMobile: boolean): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(0, 0);
  shape.bezierCurveTo(0.18, 0.08, 0.24, 0.3, 0.12, 0.48);
  shape.bezierCurveTo(0.05, 0.56, -0.05, 0.56, -0.12, 0.48);
  shape.bezierCurveTo(-0.24, 0.3, -0.18, 0.08, 0, 0);

  const geo = new THREE.ShapeGeometry(shape, isMobile ? 3 : 8);
  const pos = geo.getAttribute('position');
  const colors: number[] = [];

  const cBase = new THREE.Color('#14332a');
  const cEdge = new THREE.Color('#1f4d3d');
  const tmp = new THREE.Color();

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const v = Math.min(1, y / 0.56);
    // Độ cong rủ mềm & hơi khum dọc gân lá
    const z = Math.abs(x) * 0.14 * Math.sin(v * Math.PI) - v * v * 0.12;
    pos.setZ(i, z);

    const mixT = Math.min(1, Math.abs(x) * 2.6 + v * 0.48);
    tmp.copy(cBase).lerp(cEdge, mixT);
    colors.push(tmp.r, tmp.g, tmp.b);
  }

  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  if (!isMobile) geo.computeVertexNormals();
  return geo;
}

const easeOutCubic = (t: number) => 1 - Math.pow(1 - t, 3);
const easeOutBack = (t: number) => {
  const c1 = 1.25;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
};

export interface Garden3DSystem {
  group: THREE.Group;
  plantAtWorld: (worldX: number, worldZ: number) => boolean;
  triggerBloomWave: () => void;
  setViewportAspect: (aspect: number) => void;
  setPixelRatio: (pr: number) => void;
  update: (time: number, dt: number) => void;
  dispose: () => void;
}

/**
 * Vườn Hoa Cẩm Tú Cầu Hồng Phấn 3D (Pink Hydrangea Garden) đồng bộ 100% với bó hoa trên tay Phương:
 * - Mobile Ultra-Lite: 10 chùm cầu (14 bông 4 cánh/chùm, MeshBasicMaterial 0 đèn chiếu sáng, shading độ cao sẵn)
 * - Desktop: 34 chùm cầu (56 bông 4 cánh/chùm, MeshStandardMaterial + 3 đèn mềm)
 * - Chuyển sắc tự nhiên: đỉnh trắng hồng kem (#fff1f6) & hồng pastel (#ffd1e6) → thân #ff9ec7 → đáy #e879a9
 */
export function createGarden3DSystem(
  isMobile: boolean,
  pixelRatio = isMobile ? 1 : Math.min(window.devicePixelRatio || 1, 2),
): Garden3DSystem {
  const group = new THREE.Group();
  const maxClusters = isMobile ? MAX_CLUSTERS_MOBILE : MAX_CLUSTERS_DESKTOP;
  const floretsPerCluster = isMobile ? 14 : 56;
  const leavesPerCluster = isMobile ? 2 : 4;
  const floretScaleBoost = isMobile ? 1.52 : 1.0;
  const clusterRadiusBoost = isMobile ? 1.18 : 1.0;

  // ───────── ÁNH SÁNG MỀM RIÊNG CHO DESKTOP (MOBILE DÙNG MeshBasicMaterial TẮT 100% ĐÈN) ─────────
  if (!isMobile) {
    const hemiLight = new THREE.HemisphereLight('#ffe6f2', '#1b0a24', 1.15);
    group.add(hemiLight);

    const warmDir = new THREE.DirectionalLight('#fff1dc', 1.35);
    warmDir.position.set(2.5, 5.8, 4.2);
    group.add(warmDir);

    const backRim = new THREE.DirectionalLight('#ffd1e6', 0.72);
    backRim.position.set(-3.2, 3.6, -4.8);
    group.add(backRim);
  }

  // ───────── INSTANCED MESHES (SIÊU MƯỢT 60FPS) ─────────
  const floretGeo = createHydrangeaFloretGeometry(isMobile);
  const floretMat = isMobile
    ? new THREE.MeshBasicMaterial({
        vertexColors: true,
        side: THREE.DoubleSide,
      })
    : new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.74, // bề mặt cánh hoa lì mịn mềm mại, tuyệt đối không bóng nhựa
        metalness: 0.0,
        side: THREE.DoubleSide,
      });
  const maxFlorets = maxClusters * floretsPerCluster;
  const floretMesh = new THREE.InstancedMesh(floretGeo, floretMat, maxFlorets);
  floretMesh.frustumCulled = false;
  floretMesh.renderOrder = 3;

  const leafGeo = createHydrangeaLeafGeometry(isMobile);
  const leafMat = isMobile
    ? new THREE.MeshBasicMaterial({
        vertexColors: true,
        side: THREE.DoubleSide,
      })
    : new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.78,
        metalness: 0.02,
        side: THREE.DoubleSide,
      });
  const maxLeaves = maxClusters * leavesPerCluster;
  const leafMesh = new THREE.InstancedMesh(leafGeo, leafMat, maxLeaves);
  leafMesh.frustumCulled = false;
  leafMesh.renderOrder = 2;

  const zeroMat = new THREE.Matrix4().makeScale(0, 0, 0);
  const initCol = new THREE.Color('#ffd1e6');
  for (let i = 0; i < maxFlorets; i++) {
    floretMesh.setMatrixAt(i, zeroMat);
    floretMesh.setColorAt(i, initCol);
  }
  for (let i = 0; i < maxLeaves; i++) {
    leafMesh.setMatrixAt(i, zeroMat);
  }
  floretMesh.instanceMatrix.needsUpdate = true;
  if (floretMesh.instanceColor) floretMesh.instanceColor.needsUpdate = true;
  leafMesh.instanceMatrix.needsUpdate = true;

  group.add(leafMesh, floretMesh);

  // ───────── BẢNG MÀU CẨM TÚ CẦU ĐỒNG BỘ 100% BÓ HOA TRÊN TAY PHƯƠNG ─────────
  const colCreamWhite = new THREE.Color('#fff1f6');
  const colPastelPink = new THREE.Color('#ffd1e6');
  const colHydrangea = new THREE.Color('#ff9ec7');
  const colDustyPeach = new THREE.Color('#e879a9');
  const tmpColor = new THREE.Color();

  const clusters: HydrangeaCluster[] = [];
  let nextFloretSlot = 0;
  let nextLeafSlot = 0;

  let seed = 20270214;
  const rng = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  const zAxis = new THREE.Vector3(0, 0, 1);
  const tmpNormal = new THREE.Vector3();
  const tmpRoll = new THREE.Quaternion();
  const tmpEuler = new THREE.Euler();

  const spawnCluster = (
    baseX: number,
    baseY: number,
    baseZ: number,
    radius: number,
    startDelay: number,
  ): boolean => {
    if (clusters.length >= maxClusters) return false;

    const rEff = radius * clusterRadiusBoost;
    const florets: FloretSpec[] = [];
    // Phân bố 14 (mobile Ultra-Lite) – 56 (desktop) bông 4 cánh theo lưới Fibonacci trên nửa cầu phồng xốp
    for (let i = 0; i < floretsPerCluster; i++) {
      const slot = nextFloretSlot++;
      const frac = (i + 0.5) / floretsPerCluster; // 0 = đỉnh chùm, 1 = rìa dưới chùm
      // Nửa cầu phồng ~118° để tạo khối cầu mây hoa tròn xốp đầy đặn
      const cosPhi = 1 - frac * 1.38;
      const clampedCos = Math.max(-0.38, Math.min(1, cosPhi));
      const sinPhi = Math.sqrt(Math.max(0, 1 - clampedCos * clampedCos));
      const theta = i * GOLDEN_ANGLE + (rng() - 0.5) * 0.22;

      // Xốp nhẹ bán kính ±9% cho dáng cầu hoa tự nhiên như bó thật
      const r = rEff * (0.91 + rng() * 0.18);
      const lx = Math.cos(theta) * sinPhi * r;
      const ly = clampedCos * r * 0.88; // hơi dẹt xốp kiểu chùm cẩm tú cầu tự nhiên
      const lz = Math.sin(theta) * sinPhi * r * 0.92 + 0.04 * rEff;

      // Hướng bông hoa xoay tự nhiên ra ngoài theo pháp tuyến cầu + hơi nghiêng dịu về phía người xem
      tmpNormal.set(lx, ly + 0.08 * rEff, lz + 0.22 * rEff).normalize();
      const quat = new THREE.Quaternion().setFromUnitVectors(zAxis, tmpNormal);
      tmpRoll.setFromAxisAngle(zAxis, rng() * Math.PI * 2);
      quat.multiply(tmpRoll);

      // Chuyển sắc mượt theo độ cao trong chùm: đỉnh #fff1f6 & #ffd1e6 → thân #ff9ec7 → đáy #e879a9
      const ny = (clampedCos + 0.38) / 1.38; // 0 ở đáy, 1 ở đỉnh
      const jitter = (rng() - 0.5) * 0.16;
      const shadeT = Math.max(0, Math.min(1, ny + jitter));
      if (shadeT > 0.72) {
        tmpColor.copy(colPastelPink).lerp(colCreamWhite, (shadeT - 0.72) / 0.28);
      } else if (shadeT > 0.34) {
        tmpColor.copy(colHydrangea).lerp(colPastelPink, (shadeT - 0.34) / 0.38);
      } else {
        tmpColor.copy(colDustyPeach).lerp(colHydrangea, shadeT / 0.34);
      }
      // Mobile (MeshBasicMaterial, 0 đèn): pha sẵn độ sáng tối 3D theo độ cao & hướng về camera để khối cầu vẫn nổi mềm
      const frontBoost = isMobile ? Math.max(0, tmpNormal.z) * 0.14 : 0;
      const heightShade = isMobile ? 0.54 + ny * 0.38 + frontBoost : 0.84 + ny * 0.08;
      tmpColor.multiplyScalar(heightShade);
      floretMesh.setColorAt(slot, tmpColor);

      // Sóng nở từ đáy (ny=0) lên đỉnh chùm (ny=1)
      const waveDelay = ny * 0.45 + rng() * 0.12;
      const targetScale = (0.78 + rng() * 0.34) * (0.75 + rEff * 0.65) * floretScaleBoost;

      florets.push({
        localPos: new THREE.Vector3(lx, ly, lz),
        localQuat: quat,
        targetScale,
        waveDelay,
        instanceIndex: slot,
      });
    }
    if (floretMesh.instanceColor) floretMesh.instanceColor.needsUpdate = true;

    // 2 (mobile) hoặc 4 (desktop) lá cẩm tú cầu bo tròn màu xanh rêu đêm trầm đặt thấp phía sau/dưới chân mỗi chùm
    const leaves: LeafSpec[] = [];
    for (let li = 0; li < leavesPerCluster; li++) {
      const slot = nextLeafSlot++;
      const angle = (li / leavesPerCluster) * Math.PI * 2 + (rng() - 0.5) * 0.55;
      const dist = rEff * (0.72 + rng() * 0.22);
      const lx = Math.cos(angle) * dist;
      const ly = -rEff * (0.28 + rng() * 0.16);
      const lz = Math.sin(angle) * dist * 0.55 - 0.16;

      tmpEuler.set(0.58 + rng() * 0.28, -angle + Math.PI * 0.5, (rng() - 0.5) * 0.32);
      const lq = new THREE.Quaternion().setFromEuler(tmpEuler);

      leaves.push({
        localPos: new THREE.Vector3(lx, ly, lz),
        localQuat: lq,
        targetScale: (0.72 + rng() * 0.34) * (0.72 + rEff * 0.72),
        instanceIndex: slot,
      });
    }

    clusters.push({
      baseX,
      baseY,
      baseZ,
      radius: rEff,
      startDelay,
      bloomDuration: 1.55 + rng() * 0.65,
      age: 0,
      swaySpeed: 0.68 + rng() * 0.42,
      swayAmp: 0.024 + rng() * 0.02,
      swayPhase: rng() * Math.PI * 2,
      florets,
      leaves,
    });

    return true;
  };

  // ───────── PHỦ TRÀN ĐẦY ĐẶN CHIỀU NGANG ĐÁY (Mobile: 10 cụm | Desktop: 34 cụm, CÂN XỨNG TRÁI = PHẢI!) ─────────
  const halfSpanX = isMobile ? 3.85 : 6.95;
  const frontPairs = isMobile ? 2 : 8; // Mobile: 2*2 + 1 = 5 cụm hàng trước | Desktop: 17 cụm
  const backPairs = isMobile ? 2 : 8;  // Mobile: 2*2 + 1 = 5 cụm hàng sau (tổng 10 cụm!) | Desktop: 17 cụm (tổng 34)

  const addSymmetricRow = (pairs: number, isBackRow: boolean) => {
    // Cụm chính giữa chồng mí kín nền đen sát đáy, thấp gọn không che chữ & nút bấm
    const midRadius = isBackRow ? 0.44 : 0.41;
    const midZ = isBackRow ? -0.42 : 0.68;
    const midY = isBackRow ? -2.66 : -2.86;
    spawnCluster((rng() - 0.5) * 0.14, midY, midZ, midRadius, 0.12 + rng() * 0.35);

    for (let k = 1; k <= pairs; k++) {
      // Hàng sau so le nhẹ ở giữa khe hàng trước để phủ kín bề ngang, 0 mảng đen trống!
      const rawFrac = isBackRow ? (k - 0.38) / pairs : k / pairs;
      const edgeFactor = Math.min(1, rawFrac);
      const xMag = edgeFactor * halfSpanX;

      // Hai góc trái/phải nâng cao đầy đặn ~20–22%, vùng giữa trũng thấp gọn ~8–10%
      const baseRadius = (isBackRow ? 0.45 : 0.41) + Math.pow(edgeFactor, 1.35) * (isBackRow ? 0.24 : 0.18);
      const archLift = Math.pow(edgeFactor, 1.75) * (isBackRow ? 1.16 : 0.92);
      const baseY = (isBackRow ? -2.66 : -2.88) + archLift;
      const baseZ = isBackRow ? -0.58 + (k % 2) * 0.28 : 0.52 + (k % 2) * 0.34;
      const baseDelay = (1 - edgeFactor) * 0.35 + (isBackRow ? 0.18 : 0.05);

      // Tạo cặp TRÁI (-x) và PHẢI (+x) đối xứng kích cỡ & độ cao (chỉ lệch hữu cơ siêu nhỏ ±5%)
      for (const side of [-1, 1] as const) {
        const jx = (rng() - 0.5) * 0.16;
        const jy = (rng() - 0.5) * 0.08;
        const jz = (rng() - 0.5) * 0.18;
        const jr = 0.95 + rng() * 0.1;
        spawnCluster(side * xMag + jx, baseY + jy, baseZ + jz, baseRadius * jr, baseDelay + rng() * 0.45);
      }
    }
  };

  addSymmetricRow(frontPairs, false);
  addSymmetricRow(backPairs, true);

  // ───────── 14 (mobile Ultra-Lite) – 68 (desktop) ĐOM ĐÓM VÀNG CHAMPAGNE BAY LỮNG LỜ TRÊN CỤM CẨM TÚ CẦU ─────────
  const fireflyCount = isMobile ? 14 : 68;
  const ffPositions = new Float32Array(fireflyCount * 3);
  const ffSizes = new Float32Array(fireflyCount);
  const ffPhases = new Float32Array(fireflyCount);
  const fireflies: FireflyAgent[] = [];

  for (let i = 0; i < fireflyCount; i++) {
    const bx = (rng() * 2 - 1) * (halfSpanX + 0.4);
    const edge = Math.min(1, Math.abs(bx) / (halfSpanX + 0.4));
    const by = -2.55 + Math.pow(edge, 1.5) * 0.95 + rng() * (0.75 + edge * 0.7);
    const bz = -1.4 + rng() * 2.8;
    const sz = 2.4 + rng() * 2.4;
    const ph = rng() * Math.PI * 2;
    ffSizes[i] = sz;
    ffPhases[i] = ph;
    ffPositions[i * 3] = bx;
    ffPositions[i * 3 + 1] = by;
    ffPositions[i * 3 + 2] = bz;
    fireflies.push({
      baseX: bx,
      baseY: by,
      baseZ: bz,
      ampX: 0.22 + rng() * 0.48,
      ampY: 0.16 + rng() * 0.38,
      ampZ: 0.18 + rng() * 0.42,
      speedX: 0.32 + rng() * 0.4,
      speedY: 0.42 + rng() * 0.5,
      speedZ: 0.28 + rng() * 0.36,
      phase: ph,
      size: sz,
    });
  }

  const ffGeo = new THREE.BufferGeometry();
  const ffPosAttr = new THREE.BufferAttribute(ffPositions, 3);
  ffPosAttr.setUsage(THREE.DynamicDrawUsage);
  ffGeo.setAttribute('position', ffPosAttr);
  ffGeo.setAttribute('aSize', new THREE.BufferAttribute(ffSizes, 1));
  ffGeo.setAttribute('aPhase', new THREE.BufferAttribute(ffPhases, 1));

  const ffMat = new THREE.ShaderMaterial({
    vertexShader: FIREFLY_VERTEX,
    fragmentShader: FIREFLY_FRAGMENT,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uPixelRatio: { value: pixelRatio },
      uTime: { value: 0 },
      uMobileGlow: { value: isMobile ? 1.0 : 0.0 },
    },
  });
  const fireflyPoints = new THREE.Points(ffGeo, ffMat);
  fireflyPoints.frustumCulled = false;
  fireflyPoints.renderOrder = 4;
  group.add(fireflyPoints);

  // ───────── SCRATCH MATH OBJECTS (ZERO GC ALLOCATIONS) ─────────
  const clusterPos = new THREE.Vector3();
  const clusterQuat = new THREE.Quaternion();
  const clusterEuler = new THREE.Euler();
  const clusterScale = new THREE.Vector3(1, 1, 1);
  const clusterMat = new THREE.Matrix4();
  const localMat = new THREE.Matrix4();
  const worldMat = new THREE.Matrix4();
  const partScale = new THREE.Vector3();

  /** Trồng thêm 1 chùm cẩm tú cầu hồng phấn nở bung ngay tại điểm chạm ở vùng đáy */
  const plantAtWorld = (worldX: number, worldZ: number): boolean => {
    if (clusters.length >= maxClusters) return false;
    const clampedX = THREE.MathUtils.clamp(worldX, -6.0, 6.0);
    const clampedZ = THREE.MathUtils.clamp(worldZ + (rng() - 0.5) * 0.9, -1.0, 1.35);
    const edge = Math.min(1, Math.abs(clampedX) / halfSpanX);
    const radius = 0.36 + edge * 0.22 + rng() * 0.08;
    const baseY = -2.76 + Math.pow(edge, 1.65) * 0.88 + (rng() - 0.5) * 0.12;
    return spawnCluster(clampedX, baseY, clampedZ, radius, 0);
  };

  /** Nhịp nở sóng nhẹ khi chuyển sang 2027 */
  const triggerBloomWave = () => {
    for (let i = 0; i < clusters.length; i++) {
      clusters[i].age = Math.min(clusters[i].age, clusters[i].startDelay + 0.15);
    }
  };

  const setViewportAspect = (aspect: number) => {
    const sx = aspect < 0.85 ? 0.72 : aspect < 1.25 ? 0.88 : 1.0;
    group.scale.x = sx;
    // Trên mobile dọc hạ nhẹ toàn bộ dải hoa bám sát mép đáy khung nhìn dài
    group.position.y = aspect < 0.85 ? -0.58 : 0.0;
  };

  const setPixelRatio = (pr: number) => {
    ffMat.uniforms.uPixelRatio.value = pr;
  };

  const update = (time: number, dt: number) => {
    ffMat.uniforms.uTime.value = time;

    // 1) Đom đóm bay lững lờ phía trên cụm cẩm tú cầu
    for (let i = 0; i < fireflyCount; i++) {
      const f = fireflies[i];
      const i3 = i * 3;
      ffPositions[i3] = f.baseX + Math.sin(time * f.speedX + f.phase) * f.ampX;
      ffPositions[i3 + 1] = f.baseY + Math.sin(time * f.speedY + f.phase * 1.3) * f.ampY;
      ffPositions[i3 + 2] = f.baseZ + Math.cos(time * f.speedZ + f.phase * 0.8) * f.ampZ;
    }
    ffPosAttr.needsUpdate = true;

    // 2) Cập nhật sóng nở hoa & đung đưa siêu nhẹ theo gió cho từng chùm cẩm tú cầu
    for (let i = 0; i < clusters.length; i++) {
      const c = clusters[i];
      c.age += dt;
      const elapsedCluster = c.age - c.startDelay;
      if (elapsedCluster <= 0) continue;

      const swayZ = Math.sin(time * c.swaySpeed + c.swayPhase + c.baseX * 0.35) * c.swayAmp;
      const swayX = Math.cos(time * c.swaySpeed * 0.78 + c.swayPhase) * c.swayAmp * 0.65;
      const bobY = Math.sin(time * c.swaySpeed * 1.15 + c.swayPhase) * 0.018;

      clusterPos.set(c.baseX, c.baseY + bobY, c.baseZ);
      clusterEuler.set(swayX, 0, swayZ);
      clusterQuat.setFromEuler(clusterEuler);
      clusterMat.compose(clusterPos, clusterQuat, clusterScale);

      // Lá cẩm tú cầu xòe ra trước làm nền đỡ chùm hoa
      const leafRaw = Math.min(1, elapsedCluster / 0.75);
      const leafEase = easeOutCubic(leafRaw);
      for (let li = 0; li < c.leaves.length; li++) {
        const lf = c.leaves[li];
        const s = lf.targetScale * leafEase;
        partScale.set(s, s, s);
        localMat.compose(lf.localPos, lf.localQuat, partScale);
        worldMat.multiplyMatrices(clusterMat, localMat);
        leafMesh.setMatrixAt(lf.instanceIndex, worldMat);
      }

      // Các bông 4 cánh nở mượt theo sóng từ dưới lên trên (scale 0 → 1)
      for (let fi = 0; fi < c.florets.length; fi++) {
        const fl = c.florets[fi];
        const fElapsed = elapsedCluster - fl.waveDelay;
        if (fElapsed <= 0) {
          floretMesh.setMatrixAt(fl.instanceIndex, zeroMat);
          continue;
        }
        const t = Math.min(1, fElapsed / (c.bloomDuration * 0.58));
        const breathe = 1 + Math.sin(time * 1.35 + c.swayPhase + fi * 0.4) * 0.025 * t;
        const s = fl.targetScale * easeOutBack(t) * breathe;

        partScale.set(s, s, s);
        localMat.compose(fl.localPos, fl.localQuat, partScale);
        worldMat.multiplyMatrices(clusterMat, localMat);
        floretMesh.setMatrixAt(fl.instanceIndex, worldMat);
      }
    }

    floretMesh.instanceMatrix.needsUpdate = true;
    leafMesh.instanceMatrix.needsUpdate = true;
  };

  const dispose = () => {
    floretGeo.dispose();
    floretMat.dispose();
    leafGeo.dispose();
    leafMat.dispose();
    ffGeo.dispose();
    ffMat.dispose();
  };

  return { group, plantAtWorld, triggerBloomWave, setViewportAspect, setPixelRatio, update, dispose };
}
