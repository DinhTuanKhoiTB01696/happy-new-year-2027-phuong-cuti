import * as THREE from 'three';

type BurstKind = 'chrysanthemum' | 'willow' | 'doubleRing' | 'heart';

interface TrailRay {
  active: boolean;
  burstId: number;
  // Lịch sử vị trí 3D [0 = đầu tia hiện tại, trailLen-1 = đuôi xa nhất]
  hx: Float32Array;
  hy: Float32Array;
  hz: Float32Array;
  vx: number;
  vy: number;
  vz: number;
  r: number;
  g: number;
  b: number;
  hdr: number;
  age: number;
  life: number;
  size: number;
  drag: number;
  gravity: number;
  strobe: number;
}

interface FlashSpark {
  active: boolean;
  x: number;
  y: number;
  z: number;
  r: number;
  g: number;
  b: number;
  age: number;
  life: number;
  size: number;
}

interface Rocket {
  hx: Float32Array;
  hy: Float32Array;
  hz: Float32Array;
  vx: number;
  vy: number;
  vz: number;
  targetY: number;
  kind: BurstKind;
  paletteIdx: number;
}

// 5 bảng màu lễ hội rực rỡ, độ tương phản cao trên trời đêm (#090410 → #16071c)
const PALETTES: Array<{ primary: [number, number, number]; secondary: [number, number, number] }> = [
  // 1. Vàng Champagne #ffd166 + Trắng sáng #ffffff
  { primary: [1.0, 0.82, 0.4], secondary: [1.0, 1.0, 1.0] },
  // 2. Hồng Magenta #ff3d8b + Hồng phấn #ff99c8
  { primary: [1.0, 0.239, 0.545], secondary: [1.0, 0.6, 0.784] },
  // 3. Tím Oải Hương #c084fc + Vàng hồng #fbcfe8
  { primary: [0.753, 0.518, 0.988], secondary: [0.984, 0.812, 0.91] },
  // 4. Xanh Băng Ngọc #38bdf8 + Bạc sáng #e0f2fe
  { primary: [0.22, 0.741, 0.973], secondary: [0.878, 0.949, 0.996] },
  // 5. Cam San Hô #fb7185 + Vàng kim #fde047
  { primary: [0.984, 0.443, 0.522], secondary: [0.992, 0.878, 0.278] },
];

const TRAIL_VERTEX = /* glsl */ `
  attribute vec3 aColor;
  attribute float aAlpha;
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    vColor = aColor;
    vAlpha = aAlpha;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const TRAIL_FRAGMENT = /* glsl */ `
  uniform float uMobileGlow;
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    if (vAlpha <= 0.01) discard;
    if (uMobileGlow > 0.5) {
      // Bảo toàn nguyên sắc màu lễ hội (vàng, hồng, tím, xanh băng) thay vì nén trắng khi render trực tiếp
      float peak = max(0.001, max(vColor.r, max(vColor.g, vColor.b)));
      vec3 hue = vColor / peak;
      float energy = clamp(peak * 0.58, 0.35, 1.05);
      gl_FragColor = vec4(hue * energy, min(1.0, vAlpha * 1.18));
      return;
    }
    gl_FragColor = vec4(vColor, vAlpha);
  }
`;

const HEAD_VERTEX = /* glsl */ `
  uniform float uPixelRatio;
  uniform float uTime;
  uniform float uMobileGlow;

  attribute vec3 aColor;
  attribute float aSize;
  attribute float aAlpha;
  attribute float aStrobe;

  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mvPos;

    float flicker = aStrobe > 0.5
      ? (0.25 + 0.75 * step(0.35, fract(uTime * 16.0 + position.x * 7.3 + position.y * 5.9)))
      : 1.0;

    float mobileBoost = mix(1.0, 1.12, uMobileGlow);
    float maxPt = mix(56.0, 22.0, uMobileGlow);
    gl_PointSize = clamp(aSize * mobileBoost * uPixelRatio * (15.0 / max(1.8, -mvPos.z)), 0.0, maxPt);
    vColor = aColor;
    vAlpha = aAlpha * flicker;
  }
`;

const HEAD_FRAGMENT = /* glsl */ `
  uniform float uMobileGlow;
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    if (vAlpha <= 0.01) discard;
    vec2 uv = gl_PointCoord * 2.0 - 1.0;
    float d = length(uv);
    if (d > 1.0) discard;

    if (uMobileGlow > 0.5) {
      // Mobile Ultra-Lite (0MB Bloom, chống overdraw): hào quang gọn rực sắc màu lễ hội + lõi trắng sáng
      float core = 1.0 - smoothstep(0.0, 0.34, d);
      float outerHalo = 1.0 - smoothstep(0.05, 1.0, d);
      outerHalo = outerHalo * outerHalo;

      float peak = max(0.001, max(vColor.r, max(vColor.g, vColor.b)));
      vec3 hue = vColor / peak;
      vec3 col = mix(hue * 1.14, vec3(1.0, 0.98, 0.94), core * 0.56);
      float alpha = clamp(core * 0.92 + outerHalo * 0.62, 0.0, 1.0) * vAlpha;
      gl_FragColor = vec4(col, alpha);
      return;
    }

    float core = exp(-d * d * 8.0);
    float glow = pow(1.0 - d, 1.85);
    vec3 col = mix(vColor, vec3(3.2, 3.05, 2.95), core * 0.6);
    gl_FragColor = vec4(col, glow * vAlpha);
  }
`;

const rand = (a: number, b: number) => a + Math.random() * (b - a);
const pick = <T,>(arr: readonly T[]) => arr[(Math.random() * arr.length) | 0];

export type FireworkDensity = 'calm' | 'reading' | 'finale';

export interface Fireworks3DSystem {
  group: THREE.Group;
  setDensity: (d: FireworkDensity) => void;
  setViewportAspect: (aspect: number) => void;
  setPixelRatio: (pr: number) => void;
  burstAt: (x: number, y: number, z: number, kind?: BurstKind, paletteIdx?: number) => void;
  launchImmediateTriple: (frameCenter?: boolean) => void;
  launchFinaleBarrage: () => void;
  launchGrandSalvo: (count?: number, frameCenter?: boolean) => void;
  launchHeartSalvo: (count?: number) => void;
  clearPending: () => void;
  update: (time: number, dt: number) => void;
  dispose: () => void;
}

/**
 * Hệ thống Pháo Hoa Vệt Sáng 3D (Volumetric Trail Fireworks) hỗ trợ Adaptive Performance Tier:
 * - Mobile Ultra-Lite: tối đa 3 quả nổ đồng thời, 32 tia/quả, đuôi 4 điểm, giới hạn point size <= 22px chống overdraw
 * - Desktop: đầy đủ 90–140 tia/quả, đuôi 10 điểm, đầu tia HDR 2.4–3.2 qua UnrealBloomPass
 */
export function createFireworks3DSystem(
  isMobile: boolean,
  pixelRatio = isMobile ? 1 : Math.min(window.devicePixelRatio || 1, 2),
): Fireworks3DSystem {
  const group = new THREE.Group();
  const trailLen = isMobile ? 4 : 10;
  const maxSimultaneousBursts = isMobile ? 3 : 18;
  const maxRays = isMobile ? 96 : 2800; // Mobile Ultra-Lite: 3 quả × 32 tia = 96 tia
  const maxRockets = isMobile ? 3 : 24;
  const maxFlashes = isMobile ? 4 : 24;
  const headsPerRay = isMobile ? 1 : 4;
  const raySizeMul = isMobile ? 1.05 : 1.0;

  const segmentsPerRay = trailLen - 1;
  const totalTrailVerts = (maxRays + maxRockets) * segmentsPerRay * 2;
  const trailPositions = new Float32Array(totalTrailVerts * 3);
  const trailColors = new Float32Array(totalTrailVerts * 3);
  const trailAlphas = new Float32Array(totalTrailVerts);

  const totalHeadVerts = maxRays * headsPerRay + maxRockets + maxFlashes;
  const headPositions = new Float32Array(totalHeadVerts * 3);
  const headColors = new Float32Array(totalHeadVerts * 3);
  const headSizes = new Float32Array(totalHeadVerts);
  const headAlphas = new Float32Array(totalHeadVerts);
  const headStrobes = new Float32Array(totalHeadVerts);

  const pool: TrailRay[] = Array.from({ length: maxRays }, () => ({
    active: false,
    burstId: 0,
    hx: new Float32Array(trailLen),
    hy: new Float32Array(trailLen),
    hz: new Float32Array(trailLen),
    vx: 0,
    vy: 0,
    vz: 0,
    r: 1,
    g: 1,
    b: 1,
    hdr: 2.6,
    age: 0,
    life: 1,
    size: 0,
    drag: 0.96,
    gravity: 1.5,
    strobe: 0,
  }));

  const flashes: FlashSpark[] = Array.from({ length: maxFlashes }, () => ({
    active: false,
    x: 0,
    y: -999,
    z: 0,
    r: 1,
    g: 1,
    b: 1,
    age: 0,
    life: 0.2,
    size: 0,
  }));

  let rayCursor = 0;
  let flashCursor = 0;
  let nextBurstId = 1;
  const activeBurstIds: number[] = [];
  const rockets: Rocket[] = [];
  const pendingTimers: number[] = [];
  let density: FireworkDensity = 'calm';
  let nextAutoIn = 0.35;
  let trailAccum = 0;
  let viewportAspect = window.innerWidth / Math.max(1, window.innerHeight);

  const schedule = (fn: () => void, ms: number) => {
    const id = window.setTimeout(() => {
      const idx = pendingTimers.indexOf(id);
      if (idx >= 0) pendingTimers.splice(idx, 1);
      fn();
    }, ms);
    pendingTimers.push(id);
  };

  /** Đảm bảo trên mobile không vượt quá 4 quả pháo hoa nổ cùng lúc bằng cách giải phóng quả cũ nhất */
  const enforceBurstCap = () => {
    if (!isMobile) return;
    for (let b = activeBurstIds.length - 1; b >= 0; b--) {
      const bid = activeBurstIds[b];
      let hasAlive = false;
      for (let i = 0; i < maxRays; i++) {
        if (pool[i].active && pool[i].burstId === bid) {
          hasAlive = true;
          break;
        }
      }
      if (!hasAlive) activeBurstIds.splice(b, 1);
    }
    while (activeBurstIds.length >= maxSimultaneousBursts) {
      const oldestId = activeBurstIds.shift()!;
      for (let i = 0; i < maxRays; i++) {
        if (pool[i].active && pool[i].burstId === oldestId) {
          pool[i].active = false;
        }
      }
    }
  };

  const spawnRay = (
    burstId: number,
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    c: [number, number, number],
    hdr: number,
    life: number,
    size: number,
    drag: number,
    gravity: number,
    strobe = 0,
  ) => {
    const r = pool[rayCursor];
    rayCursor = (rayCursor + 1) % maxRays;
    r.active = true;
    r.burstId = burstId;
    for (let k = 0; k < trailLen; k++) {
      r.hx[k] = x;
      r.hy[k] = y;
      r.hz[k] = z;
    }
    r.vx = vx;
    r.vy = vy;
    r.vz = vz;
    r.r = c[0];
    r.g = c[1];
    r.b = c[2];
    r.hdr = hdr;
    r.age = 0;
    r.life = life;
    r.size = size * raySizeMul;
    r.drag = drag;
    r.gravity = gravity;
    r.strobe = strobe;
  };

  const spawnFlash = (x: number, y: number, z: number, c: [number, number, number]) => {
    const f = flashes[flashCursor];
    flashCursor = (flashCursor + 1) % maxFlashes;
    f.active = true;
    f.x = x;
    f.y = y;
    f.z = z;
    f.r = c[0];
    f.g = c[1];
    f.b = c[2];
    f.age = 0;
    f.life = 0.22;
    f.size = isMobile ? 26.0 : 24.0;
  };

  const burstAt = (x: number, y: number, z: number, forcedKind?: BurstKind, forcedPaletteIdx?: number) => {
    enforceBurstCap();
    const burstId = nextBurstId++;
    if (isMobile) activeBurstIds.push(burstId);

    const kind: BurstKind =
      forcedKind ??
      (() => {
        const roll = Math.random();
        if (roll < 0.36) return 'chrysanthemum';
        if (roll < 0.62) return 'willow';
        if (roll < 0.82) return 'doubleRing';
        return 'heart';
      })();

    const pal = PALETTES[forcedPaletteIdx ?? ((Math.random() * PALETTES.length) | 0)];
    const primary = pal.primary;
    const secondary = pal.secondary;

    spawnFlash(x, y, z, primary);

    if (kind === 'heart') {
      const n = isMobile ? 32 : 120;
      const heartCol: [number, number, number] = [1.0, 0.24, 0.55]; // hồng magenta rực
      const goldTrim: [number, number, number] = [1.0, 0.84, 0.44];
      for (let i = 0; i < n; i++) {
        const t = (i / n) * Math.PI * 2;
        const hx = 16 * Math.pow(Math.sin(t), 3);
        const hy = 13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t);
        const layerScale = i % 3 === 0 ? 0.19 : 0.255;
        spawnRay(
          burstId,
          x,
          y,
          z,
          hx * layerScale,
          hy * layerScale,
          rand(-0.45, 0.45),
          i % 4 === 0 ? goldTrim : heartCol,
          rand(2.7, 3.4),
          rand(1.45, 1.95),
          rand(5.6, 8.2),
          0.952,
          0.75,
          Math.random() < 0.45 ? 1 : 0,
        );
      }
      return;
    }

    if (kind === 'doubleRing') {
      const outerN = isMobile ? 20 : 82;
      const innerN = isMobile ? 12 : 52;
      const tiltX = rand(-0.55, 0.55);
      const tiltY = rand(-0.55, 0.55);
      const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(tiltX, tiltY, 0));
      const v = new THREE.Vector3();

      for (let i = 0; i < outerN; i++) {
        const a = (i / outerN) * Math.PI * 2;
        v.set(Math.cos(a) * 4.5, Math.sin(a) * 4.5, 0).applyQuaternion(q);
        spawnRay(
          burstId,
          x,
          y,
          z,
          v.x,
          v.y,
          v.z,
          primary,
          rand(2.7, 3.4),
          rand(1.35, 1.85),
          rand(5.8, 8.4),
          0.952,
          0.95,
          Math.random() < 0.4 ? 1 : 0,
        );
      }
      for (let i = 0; i < innerN; i++) {
        const a = (i / innerN) * Math.PI * 2;
        v.set(Math.cos(a) * 2.55, Math.sin(a) * 2.55, 0).applyQuaternion(q);
        spawnRay(
          burstId,
          x,
          y,
          z,
          v.x,
          v.y,
          v.z,
          secondary,
          rand(2.6, 3.3),
          rand(1.2, 1.65),
          rand(5.0, 7.2),
          0.95,
          0.88,
          Math.random() < 0.35 ? 1 : 0,
        );
      }
      return;
    }

    const isWillow = kind === 'willow';
    const n = isMobile ? 32 : isWillow ? 120 : 140;
    const willowGold: [number, number, number] = [1.0, 0.82, 0.4];
    const willowCream: [number, number, number] = [1.0, 0.94, 0.72];

    for (let i = 0; i < n; i++) {
      const phi = Math.acos(1 - (2 * (i + 0.5)) / n) + rand(-0.08, 0.08);
      const theta = Math.PI * (1 + Math.sqrt(5)) * i + rand(-0.16, 0.16);
      const isInner = !isWillow && i % 4 === 0;
      const speed = isWillow ? rand(2.2, 4.7) : isInner ? rand(1.5, 2.5) : rand(3.0, 5.4);

      const vx = Math.sin(phi) * Math.cos(theta) * speed;
      const vy = Math.cos(phi) * speed;
      const vz = Math.sin(phi) * Math.sin(theta) * speed;

      const c = isWillow
        ? Math.random() < 0.25
          ? willowCream
          : willowGold
        : isInner
          ? secondary
          : primary;

      spawnRay(
        burstId,
        x,
        y,
        z,
        vx,
        vy,
        vz,
        c,
        rand(2.65, 3.4),
        isWillow ? rand(1.95, 2.55) : rand(1.4, 1.95),
        isWillow ? rand(5.6, 8.2) : rand(5.4, 8.4),
        isWillow ? 0.966 : 0.954,
        isWillow ? 2.15 : 1.25,
        Math.random() < 0.42 ? 1 : 0,
      );
    }
  };

  /** Tính tọa độ nổ luôn nằm 100% TRONG khung camera ở cả Desktop ngang & Mobile dọc */
  const pickTargetCoords = (zone: 'left' | 'right' | 'top' | 'any', frameCenter: boolean) => {
    const z = rand(-3.1, -1.4);
    const camZ = viewportAspect < 0.85 ? 9.6 : 7.8;
    const dist = camZ - z;
    const halfH = dist * Math.tan(THREE.MathUtils.degToRad(23));
    const halfW = halfH * viewportAspect;
    const safeW = Math.min(5.6, Math.max(1.9, halfW * 0.82));

    let chosenZone = zone;
    if (zone === 'any') {
      if (frameCenter) {
        const r = Math.random();
        chosenZone = r < 0.38 ? 'left' : r < 0.76 ? 'right' : 'top';
      } else {
        return { x: rand(-safeW, safeW), y: rand(0.95, 3.25), z };
      }
    }

    if (chosenZone === 'left') {
      const inner = Math.min(safeW * 0.48, 2.35);
      return { x: rand(-safeW, -inner), y: rand(0.9, 3.05), z };
    }
    if (chosenZone === 'right') {
      const inner = Math.min(safeW * 0.48, 2.35);
      return { x: rand(inner, safeW), y: rand(0.9, 3.05), z };
    }
    return { x: rand(-safeW * 0.55, safeW * 0.55), y: rand(2.55, Math.min(3.75, halfH * 0.84)), z };
  };

  const launchRocket = (
    frameCenter = false,
    forcedZone: 'left' | 'right' | 'top' | 'any' = 'any',
    forcedKind?: BurstKind,
    forcedPaletteIdx?: number,
  ) => {
    if (rockets.length >= maxRockets) return;
    const { x, y: targetY, z } = pickTargetCoords(forcedZone, frameCenter);
    const startY = -3.15;
    const g = 5.4; // phóng nhanh gọn (~0.65–0.85s) thấy quả nổ ngay không phải chờ lâu!
    const vy = Math.sqrt(2 * g * Math.max(1.5, targetY - startY));
    const startX = x + rand(-0.45, 0.45);
    const vx = (x - startX) / (vy / g);

    const hx = new Float32Array(trailLen);
    const hy = new Float32Array(trailLen);
    const hz = new Float32Array(trailLen);
    hx.fill(startX);
    hy.fill(startY);
    hz.fill(z);

    rockets.push({
      hx,
      hy,
      hz,
      vx,
      vy,
      vz: 0,
      targetY,
      kind: forcedKind ?? pick(['chrysanthemum', 'willow', 'doubleRing', 'heart'] as const),
      paletteIdx: forcedPaletteIdx ?? ((Math.random() * PALETTES.length) | 0),
    });
  };

  /** Bắn ngay lập tức 3 quả pháo hoa lớn ở TRÁI, PHẢI, PHÍA TRÊN (tránh mặt Phương) để thấy rực rỡ ngay giây đầu! */
  const launchImmediateTriple = (frameCenter = true) => {
    const zones: Array<'left' | 'right' | 'top'> = ['left', 'right', 'top'];
    const kinds: BurstKind[] = ['chrysanthemum', 'willow', 'doubleRing'];
    const staggerMs = isMobile ? 280 : 180;
    zones.forEach((zone, idx) => {
      schedule(() => {
        const { x, y, z } = pickTargetCoords(zone, frameCenter);
        burstAt(x, y, z, kinds[idx], (idx * 2) % PALETTES.length);
      }, idx * staggerMs);
    });
  };

  /**
   * ĐẠI TIỆC PHÁO HOA 5 GIÂY LIÊN HOÀN NGAY KHI ẢNH PHƯƠNG HIỆN RA:
   * - Mobile Ultra-Lite: 9 quả xen kẽ mượt mà suốt 5.0 giây (~540ms/quả), giới hạn ≤ 3 quả nổ đồng thời → 60fps tuyệt đối!
   * - Desktop: 17 quả pháo hoa 3D lớn đa sắc trong trọn 5.0 giây (cách nhau 0.26–0.34s/quả)
   * - Luân phiên trái – phải – đỉnh đầu (tuyệt đối tránh vùng khuôn mặt & bó hoa Phương ở giữa)
   */
  const launchFinaleBarrage = () => {
    const mobilePlan: Array<{ zone: 'left' | 'right' | 'top'; kind: BurstKind; pal: number }> = [
      { zone: 'left', kind: 'heart', pal: 1 },
      { zone: 'right', kind: 'willow', pal: 0 },
      { zone: 'top', kind: 'doubleRing', pal: 2 },
      { zone: 'left', kind: 'chrysanthemum', pal: 3 },
      { zone: 'right', kind: 'heart', pal: 1 },
      { zone: 'top', kind: 'willow', pal: 0 },
      { zone: 'left', kind: 'doubleRing', pal: 4 },
      { zone: 'right', kind: 'chrysanthemum', pal: 3 },
      { zone: 'top', kind: 'heart', pal: 1 },
    ];

    const desktopPlan: Array<{ zone: 'left' | 'right' | 'top'; kind: BurstKind; pal: number }> = [
      { zone: 'left', kind: 'heart', pal: 1 },        // Trái Tim 3D Hồng Magenta
      { zone: 'right', kind: 'willow', pal: 0 },      // Liễu Rủ Vàng Champagne
      { zone: 'top', kind: 'doubleRing', pal: 2 },    // Vòng Kép Tím Oải Hương - Hồng
      { zone: 'left', kind: 'chrysanthemum', pal: 3 },// Cúc Tròn Xanh Băng Ngọc
      { zone: 'right', kind: 'heart', pal: 1 },       // Trái Tim 3D Hồng
      { zone: 'top', kind: 'willow', pal: 0 },        // Liễu Rủ Vàng Champagne
      { zone: 'left', kind: 'doubleRing', pal: 4 },   // Vòng Kép San Hô - Vàng Kim
      { zone: 'right', kind: 'chrysanthemum', pal: 3 },
      { zone: 'top', kind: 'heart', pal: 1 },
      { zone: 'left', kind: 'willow', pal: 0 },
      { zone: 'right', kind: 'doubleRing', pal: 2 },
      { zone: 'top', kind: 'chrysanthemum', pal: 4 },
      { zone: 'left', kind: 'heart', pal: 1 },
      { zone: 'right', kind: 'willow', pal: 0 },
      { zone: 'top', kind: 'doubleRing', pal: 2 },
      { zone: 'left', kind: 'chrysanthemum', pal: 3 },
      { zone: 'right', kind: 'heart', pal: 1 },
    ];

    const barragePlan = isMobile ? mobilePlan : desktopPlan;
    let offsetMs = 0;
    barragePlan.forEach((item, idx) => {
      const fireAt = offsetMs;
      offsetMs += isMobile ? 530 + ((idx * 29) % 50) : 265 + ((idx * 37) % 75);
      schedule(() => {
        if (idx < 3 || idx % 2 === 0) {
          const p = pickTargetCoords(item.zone, true);
          burstAt(p.x, p.y, p.z, item.kind, item.pal);
        } else {
          launchRocket(true, item.zone, item.kind, item.pal);
        }
      }, fireAt);
    });

    // Giữ nhịp tự động tiếp nối ngay sau 5 giây cao trào (không ngắt quãng)
    nextAutoIn = 5.3;
  };

  /** Bắn loạt đại tiệc pháo hoa đa sắc phủ khắp bầu trời phía sau Phương */
  const launchGrandSalvo = (count = 5, frameCenter = true) => {
    const effectiveCount = isMobile ? Math.min(count, 3) : count;
    const zones: Array<'left' | 'right' | 'top'> = ['left', 'right', 'top', 'left', 'right'];
    for (let i = 0; i < effectiveCount; i++) {
      const z = zones[i % zones.length];
      const palIdx = i % PALETTES.length;
      if (i < 2) {
        schedule(() => {
          const p = pickTargetCoords(z, frameCenter);
          burstAt(p.x, p.y, p.z, i === 0 ? 'chrysanthemum' : 'heart', palIdx);
        }, i * (isMobile ? 240 : 160));
      } else {
        schedule(() => launchRocket(frameCenter, z, undefined, palIdx), i * (isMobile ? 280 : 200));
      }
    }
  };

  const launchHeartSalvo = (count = 4) => {
    const effectiveCount = isMobile ? Math.min(count, 3) : count;
    for (let i = 0; i < effectiveCount; i++) {
      schedule(() => launchRocket(false, 'any', 'heart', 1), i * (isMobile ? 280 : 220));
    }
  };

  // ───────── MESH 1: LINE SEGMENTS KÉO VỆT ĐUÔI PHÁO HOA 3D ─────────
  const trailGeo = new THREE.BufferGeometry();
  const tPosAttr = new THREE.BufferAttribute(trailPositions, 3);
  const tColAttr = new THREE.BufferAttribute(trailColors, 3);
  const tAlphaAttr = new THREE.BufferAttribute(trailAlphas, 1);
  tPosAttr.setUsage(THREE.DynamicDrawUsage);
  tColAttr.setUsage(THREE.DynamicDrawUsage);
  tAlphaAttr.setUsage(THREE.DynamicDrawUsage);
  trailGeo.setAttribute('position', tPosAttr);
  trailGeo.setAttribute('aColor', tColAttr);
  trailGeo.setAttribute('aAlpha', tAlphaAttr);
  trailGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 20);

  const trailMat = new THREE.ShaderMaterial({
    vertexShader: TRAIL_VERTEX,
    fragmentShader: TRAIL_FRAGMENT,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uMobileGlow: { value: isMobile ? 1.0 : 0.0 },
    },
  });
  const trailLines = new THREE.LineSegments(trailGeo, trailMat);
  trailLines.frustumCulled = false;
  trailLines.renderOrder = 3;
  group.add(trailLines);

  // ───────── MESH 2: ĐẦU TIA SÁNG HDR & CHỚP TÂM VỤ NỔ ─────────
  const headGeo = new THREE.BufferGeometry();
  const hPosAttr = new THREE.BufferAttribute(headPositions, 3);
  const hColAttr = new THREE.BufferAttribute(headColors, 3);
  const hSizeAttr = new THREE.BufferAttribute(headSizes, 1);
  const hAlphaAttr = new THREE.BufferAttribute(headAlphas, 1);
  const hStrobeAttr = new THREE.BufferAttribute(headStrobes, 1);
  hPosAttr.setUsage(THREE.DynamicDrawUsage);
  hColAttr.setUsage(THREE.DynamicDrawUsage);
  hSizeAttr.setUsage(THREE.DynamicDrawUsage);
  hAlphaAttr.setUsage(THREE.DynamicDrawUsage);
  hStrobeAttr.setUsage(THREE.DynamicDrawUsage);
  headGeo.setAttribute('position', hPosAttr);
  headGeo.setAttribute('aColor', hColAttr);
  headGeo.setAttribute('aSize', hSizeAttr);
  headGeo.setAttribute('aAlpha', hAlphaAttr);
  headGeo.setAttribute('aStrobe', hStrobeAttr);
  headGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 20);

  const headMat = new THREE.ShaderMaterial({
    vertexShader: HEAD_VERTEX,
    fragmentShader: HEAD_FRAGMENT,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uPixelRatio: { value: pixelRatio },
      uTime: { value: 0 },
      uMobileGlow: { value: isMobile ? 1.0 : 0.0 },
    },
  });
  const headPoints = new THREE.Points(headGeo, headMat);
  headPoints.frustumCulled = false;
  headPoints.renderOrder = 4;
  group.add(headPoints);

  const setDensity = (d: FireworkDensity) => {
    density = d;
    if (d === 'finale') nextAutoIn = Math.min(nextAutoIn, 0.45);
  };

  const setViewportAspect = (aspect: number) => {
    viewportAspect = Math.max(0.4, aspect);
  };

  const setPixelRatio = (pr: number) => {
    headMat.uniforms.uPixelRatio.value = pr;
  };

  const clearPending = () => {
    for (const id of pendingTimers) window.clearTimeout(id);
    pendingTimers.length = 0;
  };

  const update = (time: number, dt: number) => {
    headMat.uniforms.uTime.value = time;

    // Dịch lịch sử theo nhịp cố định (~32ms trên mobile 4 điểm, ~19ms trên desktop 10 điểm) để đuôi cong mượt
    const trailStepSec = isMobile ? 0.032 : 0.019;
    trailAccum += dt;
    const shiftTrail = trailAccum >= trailStepSec;
    if (shiftTrail) trailAccum = trailAccum % trailStepSec;

    // Tự động bắn pháo hoa đều đặn (sau đợt 5s Finale, giữ nhịp đều không gây áp lực RAM)
    nextAutoIn -= dt;
    if (nextAutoIn <= 0) {
      launchRocket(density === 'finale');
      nextAutoIn = isMobile
        ? density === 'finale'
          ? rand(1.35, 1.75)
          : density === 'reading'
            ? rand(2.6, 3.6)
            : rand(1.5, 2.1)
        : density === 'finale'
          ? rand(0.9, 1.2)
          : density === 'reading'
            ? rand(2.0, 3.0)
            : rand(0.95, 1.55);
    }

    let tVert = 0;
    let hVert = 0;

    // 1) Cập nhật Rocket bay lên với vệt đuôi lửa vàng cam sáng rực
    for (let i = rockets.length - 1; i >= 0; i--) {
      const r = rockets[i];
      r.vy -= 5.4 * dt;

      if (shiftTrail) {
        for (let k = trailLen - 1; k > 0; k--) {
          r.hx[k] = r.hx[k - 1];
          r.hy[k] = r.hy[k - 1];
          r.hz[k] = r.hz[k - 1];
        }
      }
      r.hx[0] += r.vx * dt;
      r.hy[0] += r.vy * dt;
      r.hz[0] += r.vz * dt;

      if (r.vy <= 0.25 || r.hy[0] >= r.targetY) {
        const bx = r.hx[0];
        const by = r.hy[0];
        const bz = r.hz[0];
        const kind = r.kind;
        const palIdx = r.paletteIdx;
        rockets.splice(i, 1);
        burstAt(bx, by, bz, kind, palIdx);
        continue;
      }

      // Vẽ vệt đuôi lửa vàng cam của Rocket
      for (let s = 0; s < segmentsPerRay; s++) {
        const f0 = 1 - s / segmentsPerRay;
        const f1 = 1 - (s + 1) / segmentsPerRay;
        const v0 = tVert * 3;
        trailPositions[v0] = r.hx[s];
        trailPositions[v0 + 1] = r.hy[s];
        trailPositions[v0 + 2] = r.hz[s];
        trailColors[v0] = 2.9 * f0;
        trailColors[v0 + 1] = 1.85 * f0;
        trailColors[v0 + 2] = 0.65 * f0;
        trailAlphas[tVert] = f0;
        tVert++;

        const v1 = tVert * 3;
        trailPositions[v1] = r.hx[s + 1];
        trailPositions[v1 + 1] = r.hy[s + 1];
        trailPositions[v1 + 2] = r.hz[s + 1];
        trailColors[v1] = 2.5 * f1;
        trailColors[v1 + 1] = 1.35 * f1;
        trailColors[v1 + 2] = 0.35 * f1;
        trailAlphas[tVert] = f1 * 0.85;
        tVert++;
      }

      // Đầu lửa Rocket sáng chói
      const hv3 = hVert * 3;
      headPositions[hv3] = r.hx[0];
      headPositions[hv3 + 1] = r.hy[0];
      headPositions[hv3 + 2] = r.hz[0];
      headColors[hv3] = 3.2;
      headColors[hv3 + 1] = 2.35;
      headColors[hv3 + 2] = 1.1;
      headSizes[hVert] = 8.5 * raySizeMul;
      headAlphas[hVert] = 1.0;
      headStrobes[hVert] = 0;
      hVert++;
    }

    // 2) Cập nhật toàn bộ các tia sáng 3D kéo vệt đuôi cong theo trọng lực
    const frameFactor = dt * 60;
    for (let i = 0; i < maxRays; i++) {
      const r = pool[i];
      if (!r.active) continue;

      r.age += dt;
      if (r.age >= r.life) {
        r.active = false;
        continue;
      }

      const dragStep = Math.pow(r.drag, frameFactor);
      r.vx *= dragStep;
      r.vy = r.vy * dragStep - r.gravity * dt;
      r.vz *= dragStep;

      if (shiftTrail) {
        for (let k = trailLen - 1; k > 0; k--) {
          r.hx[k] = r.hx[k - 1];
          r.hy[k] = r.hy[k - 1];
          r.hz[k] = r.hz[k - 1];
        }
      }
      r.hx[0] += r.vx * dt;
      r.hy[0] += r.vy * dt;
      r.hz[0] += r.vz * dt;

      const t = r.age / r.life;
      const lifeAlpha = Math.pow(1.0 - t, 1.35);
      const hdrNow = r.hdr * (0.65 + 0.55 * (1.0 - t));

      for (let s = 0; s < segmentsPerRay; s++) {
        const w0 = Math.pow(1 - s / segmentsPerRay, 1.45);
        const w1 = Math.pow(1 - (s + 1) / segmentsPerRay, 1.45);

        const v0 = tVert * 3;
        trailPositions[v0] = r.hx[s];
        trailPositions[v0 + 1] = r.hy[s];
        trailPositions[v0 + 2] = r.hz[s];
        trailColors[v0] = r.r * hdrNow * w0;
        trailColors[v0 + 1] = r.g * hdrNow * w0;
        trailColors[v0 + 2] = r.b * hdrNow * w0;
        trailAlphas[tVert] = lifeAlpha * w0;
        tVert++;

        const v1 = tVert * 3;
        trailPositions[v1] = r.hx[s + 1];
        trailPositions[v1 + 1] = r.hy[s + 1];
        trailPositions[v1 + 2] = r.hz[s + 1];
        trailColors[v1] = r.r * hdrNow * w1;
        trailColors[v1 + 1] = r.g * hdrNow * w1;
        trailColors[v1 + 2] = r.b * hdrNow * w1;
        trailAlphas[tVert] = lifeAlpha * w1;
        tVert++;
      }

      // Đầu tia sáng lấp lánh (Mobile Ultra-Lite: 1 đầu tia duy nhất chống overdraw; Desktop: + 3 hạt lửa rải đuôi)
      const hv3 = hVert * 3;
      headPositions[hv3] = r.hx[0];
      headPositions[hv3 + 1] = r.hy[0];
      headPositions[hv3 + 2] = r.hz[0];
      headColors[hv3] = r.r * (hdrNow * 1.25);
      headColors[hv3 + 1] = r.g * (hdrNow * 1.25);
      headColors[hv3 + 2] = r.b * (hdrNow * 1.25);
      headSizes[hVert] = r.size * (1.0 - t * 0.36);
      headAlphas[hVert] = lifeAlpha;
      headStrobes[hVert] = t > 0.48 ? r.strobe : 0;
      hVert++;

      if (!isMobile) {
        // Desktop (đuôi 10 điểm): giữ nguyên 3 hạt lửa rải dọc đuôi (k = 2, 5, 8)
        const m3 = hVert * 3;
        headPositions[m3] = r.hx[2];
        headPositions[m3 + 1] = r.hy[2];
        headPositions[m3 + 2] = r.hz[2];
        headColors[m3] = r.r * (hdrNow * 0.92);
        headColors[m3 + 1] = r.g * (hdrNow * 0.92);
        headColors[m3 + 2] = r.b * (hdrNow * 0.92);
        headSizes[hVert] = r.size * 0.62 * (1.0 - t * 0.42);
        headAlphas[hVert] = lifeAlpha * 0.78;
        headStrobes[hVert] = 0;
        hVert++;

        const e3 = hVert * 3;
        headPositions[e3] = r.hx[5];
        headPositions[e3 + 1] = r.hy[5];
        headPositions[e3 + 2] = r.hz[5];
        headColors[e3] = r.r * (hdrNow * 0.66);
        headColors[e3 + 1] = r.g * (hdrNow * 0.66);
        headColors[e3 + 2] = r.b * (hdrNow * 0.66);
        headSizes[hVert] = r.size * 0.44 * (1.0 - t * 0.48);
        headAlphas[hVert] = lifeAlpha * 0.56;
        headStrobes[hVert] = 0;
        hVert++;

        const t3 = hVert * 3;
        headPositions[t3] = r.hx[8];
        headPositions[t3 + 1] = r.hy[8];
        headPositions[t3 + 2] = r.hz[8];
        headColors[t3] = r.r * (hdrNow * 0.42);
        headColors[t3 + 1] = r.g * (hdrNow * 0.42);
        headColors[t3 + 2] = r.b * (hdrNow * 0.42);
        headSizes[hVert] = r.size * 0.3 * (1.0 - t * 0.52);
        headAlphas[hVert] = lifeAlpha * 0.34;
        headStrobes[hVert] = 0;
        hVert++;
      }
    }

    // 3) Chớp sáng trung tâm ngay khoảnh khắc phát nổ
    for (let i = 0; i < maxFlashes; i++) {
      const f = flashes[i];
      if (!f.active) continue;
      f.age += dt;
      if (f.age >= f.life) {
        f.active = false;
        continue;
      }
      const ft = f.age / f.life;
      const hv3 = hVert * 3;
      headPositions[hv3] = f.x;
      headPositions[hv3 + 1] = f.y;
      headPositions[hv3 + 2] = f.z;
      headColors[hv3] = f.r * 2.8;
      headColors[hv3 + 1] = f.g * 2.8;
      headColors[hv3 + 2] = f.b * 2.8;
      headSizes[hVert] = f.size * (1.0 - ft * 0.55);
      headAlphas[hVert] = Math.pow(1.0 - ft, 1.8);
      headStrobes[hVert] = 0;
      hVert++;
    }

    trailGeo.setDrawRange(0, tVert);
    tPosAttr.needsUpdate = true;
    tColAttr.needsUpdate = true;
    tAlphaAttr.needsUpdate = true;

    headGeo.setDrawRange(0, hVert);
    hPosAttr.needsUpdate = true;
    hColAttr.needsUpdate = true;
    hSizeAttr.needsUpdate = true;
    hAlphaAttr.needsUpdate = true;
    hStrobeAttr.needsUpdate = true;
  };

  const dispose = () => {
    clearPending();
    trailGeo.dispose();
    trailMat.dispose();
    headGeo.dispose();
    headMat.dispose();
  };

  return {
    group,
    setDensity,
    setViewportAspect,
    setPixelRatio,
    burstAt,
    launchImmediateTriple,
    launchFinaleBarrage,
    launchGrandSalvo,
    launchHeartSalvo,
    clearPending,
    update,
    dispose,
  };
}
