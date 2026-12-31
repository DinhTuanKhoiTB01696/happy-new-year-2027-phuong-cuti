/**
 * Tạo dữ liệu các bộ BufferAttribute cho tập hạt GPU trong không gian 3D:
 * - aPos2026 / aColor2026: Chữ "2 0 2 6" (màn Intro) + dải ngân hà xoáy 3D
 * - aPos2027 / aColor2027: Chữ "2 0 2 7" (biến hình 3D từ 2026, số 6 xoáy thành 7)
 * - aPosHeart / aColorHeart / aHeartNormal: TRÁI TIM CỔ ĐIỂN BƠM PHỒNG 3D (Classic Parametric Inflated Heart)
 *   với 2 thùy trên tròn căng, khe rãnh chữ V sâu sắc nét ở đỉnh & chóp nhọn cân đối ở đáy,
 *   lấy mẫu đều theo độ dài cung (arc-length uniform) để không bị dồn cụm hay tạo đường kẻ gắt!
 * - aPosPortrait / aColorPortrait: Vầng sao ngoài xa (r >= 3.25, z <= -0.95) ở Finale
 * - aRandom: Vector nhiễu 3D + pha cá nhân
 */

export interface ParticleBuffers {
  count: number;
  pos2026: Float32Array;
  color2026: Float32Array;
  pos2027: Float32Array;
  color2027: Float32Array;
  posHeart: Float32Array;
  colorHeart: Float32Array;
  heartNormal: Float32Array;
  posPortrait: Float32Array;
  colorPortrait: Float32Array;
  random: Float32Array;
}

const INTRO_PALETTE: [number, number, number][] = [
  [0.98, 0.82, 0.54], // champagne gold
  [0.98, 0.52, 0.74], // lotus pink
  [0.98, 0.92, 0.95], // soft pearl
  [0.82, 0.66, 0.98], // lavender
];

function seededRng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** Mẫu hóa 1 ký tự hoặc chuỗi trên offscreen canvas (512×256 gọn nhẹ trên mobile, giải phóng ngay sau khi đọc) */
function sampleGlyphPoints(
  chars: Array<{ ch: string; xFrac: number }>,
  isMobile: boolean,
): Array<[number, number, number]> {
  const cw = isMobile ? 512 : 1100;
  const ch = isMobile ? 256 : 360;
  const fontSize = isMobile ? 110 : 236;
  const yBaselineOffset = isMobile ? 6 : 12;
  // Trên mobile dọc thu gọn nhẹ bề rộng chữ (5.1 thay vì 7.2) để cả 4 số 2026/2027 nằm trọn trong màn hình iPhone và dày đặc gấp đôi
  const worldWidth = isMobile ? 5.1 : 7.2;
  const worldHeight = isMobile ? 2.55 : 2.38;
  const step = isMobile ? 1 : 2;

  const canvas = document.createElement('canvas');
  canvas.width = cw;
  canvas.height = ch;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const pts: Array<[number, number, number]> = [];
  if (!ctx) {
    canvas.width = 0;
    canvas.height = 0;
    return pts;
  }

  ctx.clearRect(0, 0, cw, ch);
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `700 ${fontSize}px "Cormorant Garamond", Georgia, serif`;
  for (const item of chars) {
    ctx.fillText(item.ch, cw * item.xFrac, ch / 2 + yBaselineOffset);
  }
  const data = ctx.getImageData(0, 0, cw, ch).data;
  // Giải phóng ngay backing store của offscreen canvas để tránh chiếm RAM trên iOS WebKit
  canvas.width = 0;
  canvas.height = 0;

  for (let y = 0; y < ch; y += step) {
    for (let x = 0; x < cw; x += step) {
      const a = data[(y * cw + x) * 4 + 3];
      if (a > 105) {
        pts.push([(x / cw - 0.5) * worldWidth, (0.5 - y / ch) * worldHeight + 0.32, a / 255]);
      }
    }
  }
  return pts;
}

/** Tạo đồng bộ cặp `2026` & `2027` */
function buildYearPairTargets(count: number, rng: () => number, isMobile: boolean) {
  const pos2026 = new Float32Array(count * 3);
  const col2026 = new Float32Array(count * 3);
  const pos2027 = new Float32Array(count * 3);
  const col2027 = new Float32Array(count * 3);

  const prefixPts = sampleGlyphPoints(
    [
      { ch: '2', xFrac: 0.23 },
      { ch: '0', xFrac: 0.41 },
      { ch: '2', xFrac: 0.59 },
    ],
    isMobile,
  );
  const digit6Pts = sampleGlyphPoints([{ ch: '6', xFrac: 0.77 }], isMobile);
  const digit7Pts = sampleGlyphPoints([{ ch: '7', xFrac: 0.77 }], isMobile);

  // Mobile (3.000 hạt): ưu tiên 68% hạt cho 4 chữ số 2026/2027 để nét chữ vẫn rõ ràng sắc nét; Desktop giữ nguyên 58%
  const prefixCount = Math.floor(count * (isMobile ? 0.5 : 0.42));
  const lastDigitCount = Math.floor(count * (isMobile ? 0.18 : 0.16));
  const textEnd = prefixCount + lastDigitCount;

  const writeYearColor = (
    arr: Float32Array,
    i3: number,
    y: number,
    brightBoost: number,
    isSparkle: boolean,
  ) => {
    const ny = Math.min(1, Math.max(0, (y + 0.7) / 2.0));
    const sp = isSparkle ? 1.18 : 0.86 * brightBoost;
    arr[i3] = (0.95 * (1 - ny) + 1.0 * ny) * sp;
    arr[i3 + 1] = (0.52 * (1 - ny) + 0.83 * ny) * sp;
    arr[i3 + 2] = (0.74 * (1 - ny) + 0.56 * ny) * sp;
  };

  for (let i = 0; i < count; i++) {
    const i3 = i * 3;
    const isSparkle = rng() < 0.05;

    if (i < prefixCount && prefixPts.length > 0) {
      const s = prefixPts[Math.floor(rng() * prefixPts.length)];
      const jx = (rng() - 0.5) * 0.02;
      const jy = (rng() - 0.5) * 0.02;
      const jz = (rng() - 0.5) * 0.18 * s[2];

      pos2026[i3] = s[0] + jx;
      pos2026[i3 + 1] = s[1] + jy;
      pos2026[i3 + 2] = jz;

      pos2027[i3] = s[0] + jx;
      pos2027[i3 + 1] = s[1] + jy;
      pos2027[i3 + 2] = jz;

      writeYearColor(col2026, i3, s[1], 0.92, isSparkle);
      writeYearColor(col2027, i3, s[1], 1.06, isSparkle);
    } else if (i < textEnd && digit6Pts.length > 0 && digit7Pts.length > 0) {
      const s6 = digit6Pts[Math.floor(rng() * digit6Pts.length)];
      const s7 = digit7Pts[Math.floor(rng() * digit7Pts.length)];

      pos2026[i3] = s6[0] + (rng() - 0.5) * 0.02;
      pos2026[i3 + 1] = s6[1] + (rng() - 0.5) * 0.02;
      pos2026[i3 + 2] = (rng() - 0.5) * 0.18 * s6[2];

      pos2027[i3] = s7[0] + (rng() - 0.5) * 0.02;
      pos2027[i3 + 1] = s7[1] + (rng() - 0.5) * 0.02;
      pos2027[i3 + 2] = (rng() - 0.5) * 0.2 * s7[2];

      writeYearColor(col2026, i3, s6[1], 0.9, isSparkle);
      writeYearColor(col2027, i3, s7[1], 1.14, isSparkle || rng() < 0.08);
    } else {
      const arm = i % 3;
      const t = Math.pow(rng(), 0.76);
      const radius = 2.0 + t * 6.4;
      const angle = arm * ((Math.PI * 2) / 3) + radius * 0.62 + (rng() - 0.5) * 0.9;
      const spread = (rng() - 0.5) * (0.4 + radius * 0.22);

      const gx = Math.cos(angle) * radius;
      const gy = Math.sin(angle) * radius * 0.44 + spread * 0.65;
      const gz = Math.sin(angle * 0.5) * 1.3 + (rng() - 0.5) * 2.2 - 1.3;

      pos2026[i3] = gx;
      pos2026[i3 + 1] = gy;
      pos2026[i3 + 2] = gz;

      const rot = 0.28;
      pos2027[i3] = gx * Math.cos(rot) - gy * Math.sin(rot);
      pos2027[i3 + 1] = gx * Math.sin(rot) + gy * Math.cos(rot);
      pos2027[i3 + 2] = gz;

      const c = INTRO_PALETTE[Math.floor(rng() * INTRO_PALETTE.length)];
      const dim = 0.42 + rng() * 0.36;
      col2026[i3] = c[0] * dim;
      col2026[i3 + 1] = c[1] * dim;
      col2026[i3 + 2] = c[2] * dim;

      col2027[i3] = c[0] * dim * 1.12;
      col2027[i3 + 1] = c[1] * dim * 1.12;
      col2027[i3 + 2] = c[2] * dim * 1.12;
    }
  }

  return { pos2026, col2026, pos2027, col2027 };
}

/**
 * TRÁI TIM CỔ ĐIỂN BƠM PHỒNG 3D (Classic Parametric Inflated Heart):
 * - Đường bao chuẩn: hx(t) = 16*sin³(t), hy(t) = 13*cos(t) - 5*cos(2t) - 2*cos(3t) - cos(4t)
 *   → 2 thùy trên tròn căng rõ rệt, khe rãnh chữ V sâu sắc nét ở đỉnh, chóp nhọn cân đối ở đáy!
 * - Lấy mẫu đều theo độ dài cung (arc-length LUT 512 điểm) để phân bố hạt mịn mượt không bị vón cục.
 * - Khối phồng 3D (pillow-inflated): z = ± thickness * sqrt(max(0, 1 - u²)) * scaleZ
 *   (80% hạt nằm trên vỏ phồng & viền ngoài cực rõ nét + 20% phủ đều bên trong lõi)
 * - Xuất pháp tuyến 3D chuẩn cho hiệu ứng Fresnel rim glow hồng-vàng champagne!
 */
function buildClassicInflatedHeartTargets(count: number, rng: () => number, isMobile: boolean) {
  const pos = new Float32Array(count * 3);
  const col = new Float32Array(count * 3);
  const normal = new Float32Array(count * 3);

  const heartX = (t: number) => 16 * Math.pow(Math.sin(t), 3);
  const heartY = (t: number) =>
    13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t);

  // Bảng tra cứu độ dài cung (512 điểm) cho phân bố hạt cực đều quanh toàn bộ đường tim
  const LUT_N = 512;
  const lutT = new Float32Array(LUT_N + 1);
  const lutLen = new Float32Array(LUT_N + 1);
  let totalLen = 0;
  let prevX = heartX(0);
  let prevY = heartY(0);
  lutT[0] = 0;
  lutLen[0] = 0;
  for (let i = 1; i <= LUT_N; i++) {
    const t = (i / LUT_N) * Math.PI * 2;
    const cx = heartX(t);
    const cy = heartY(t);
    totalLen += Math.hypot(cx - prevX, cy - prevY);
    lutT[i] = t;
    lutLen[i] = totalLen;
    prevX = cx;
    prevY = cy;
  }

  const sampleUniformT = () => {
    const target = rng() * totalLen;
    let lo = 0;
    let hi = LUT_N;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (lutLen[mid] < target) lo = mid + 1;
      else hi = mid;
    }
    const idx = Math.max(1, lo);
    const segLen = lutLen[idx] - lutLen[idx - 1];
    const frac = segLen > 1e-6 ? (target - lutLen[idx - 1]) / segLen : 0;
    return lutT[idx - 1] + (lutT[idx] - lutT[idx - 1]) * frac;
  };

  // Tỷ lệ vừa đẹp giữa khung hình (trên mobile dọc thu gọn nhẹ 0.112 để 2 thùy tim nằm trọn trong màn iPhone và căng đặc)
  const scaleXY = isMobile ? 0.112 : 0.148;
  const scaleZ = isMobile ? 0.94 : 1.18;
  const centerYOffset = 0.42; // dịch tâm lên nhẹ, đáy nhọn vẫn trên vườn cẩm tú cầu & đỉnh dưới StepBadge

  // 80% trên vỏ phồng 3D (48% tập trung sát viền 0.78..1.0 cho đường nét cực rõ + 32% mặt vỏ phồng trước/sau),
  // 20% phủ đều bên trong lõi khối
  const rimEnd = Math.floor(count * 0.48);
  const surfaceEnd = Math.floor(count * 0.8);

  for (let i = 0; i < count; i++) {
    const i3 = i * 3;
    const t = sampleUniformT();
    const bx = heartX(t);
    const by = heartY(t);

    // Đạo hàm đường bao → vector pháp tuyến 2D hướng ra ngoài
    const dx = 48 * Math.sin(t) * Math.sin(t) * Math.cos(t);
    const dy = -13 * Math.sin(t) + 10 * Math.sin(2 * t) + 6 * Math.sin(3 * t) + 4 * Math.sin(4 * t);
    const dLen = Math.hypot(dx, dy) || 1;
    // Do đường bao đi theo chiều kim đồng hồ quanh tâm: (dy, -dx) hướng ra ngoài
    let outX = dy / dLen;
    let outY = -dx / dLen;
    // Đảm bảo hướng ra ngoài tại vùng khe chữ V
    if (outX * bx + outY * by < 0 && Math.abs(bx) > 1.5) {
      outX = -outX;
      outY = -outY;
    }

    let u: number;
    let z: number;
    let isShell = true;
    const signZ = rng() < 0.5 ? 1 : -1;

    if (i < rimEnd) {
      // Sát viền ngoài u ∈ [0.78, 1.0]: vẽ rõ đường nét 2 thùy trên, khe V sâu & mũi nhọn đáy
      u = 0.78 + Math.pow(rng(), 0.65) * 0.22;
      const dome = Math.sqrt(Math.max(0, 1 - u * u));
      // Độ phồng dày nhẹ hơn một chút gần mũi nhọn để dáng tim thanh thoát
      const lobeFullness = 0.78 + 0.26 * Math.max(0, Math.min(1, (by + 12) / 24));
      z = signZ * dome * lobeFullness * scaleZ + (rng() - 0.5) * 0.04;
    } else if (i < surfaceEnd) {
      // Vỏ phồng mặt trước & sau u ∈ [0.06, 0.84] với trọng số diện tích sqrt(rng)
      u = 0.06 + Math.sqrt(rng()) * 0.78;
      const dome = Math.sqrt(Math.max(0, 1 - u * u));
      const lobeFullness = 0.82 + 0.24 * Math.max(0, Math.min(1, (by + 12) / 24));
      z = signZ * dome * lobeFullness * scaleZ + (rng() - 0.5) * 0.055;
    } else {
      // 20% phủ đều bên trong lõi thể tích 3D
      isShell = false;
      u = Math.sqrt(rng()) * 0.92;
      const maxZ = Math.sqrt(Math.max(0, 1 - u * u)) * scaleZ * 0.88;
      z = (rng() * 2 - 1) * maxZ;
    }

    // Nhiễu vi mô cực nhỏ xóa hoàn toàn mọi vệt tia xuyên tâm
    const jitterX = (rng() - 0.5) * 0.036;
    const jitterY = (rng() - 0.5) * 0.036;
    const wx = u * bx * scaleXY + jitterX;
    const wy = u * by * scaleXY + centerYOffset + jitterY;
    const wz = z - 0.35;

    pos[i3] = wx;
    pos[i3 + 1] = wy;
    pos[i3 + 2] = wz;

    if (isShell) {
      // Pháp tuyến 3D mượt trên bề mặt khối phồng → Fresnel rim glow rực quanh viền tim!
      const nz = signZ * Math.sqrt(Math.max(0.05, 1 - u * u * 0.92));
      const nLen = Math.hypot(outX * u, outY * u, nz) || 1;
      normal[i3] = (outX * u) / nLen;
      normal[i3 + 1] = (outY * u) / nLen;
      normal[i3 + 2] = nz / nLen;

      // Gradient 3D rực rỡ: lõi/mép sâu hồng cánh sen #ff3b8d → mặt phồng hồng pastel #ff99cc → đỉnh 2 thùy ánh vàng hồng #ffd6e8
      const lobeHeight = Math.max(0, Math.min(1, (by + 8) / 20));
      const rimFactor = Math.max(0, Math.min(1, (u - 0.5) / 0.5));
      const bodyMix = 0.28 + (1 - rimFactor * 0.45) * 0.55;

      let r = 1.0;
      let g = 0.231 * (1 - bodyMix) + 0.6 * bodyMix;
      let b = 0.553 * (1 - bodyMix) + 0.8 * bodyMix;

      const crest = Math.min(0.85, lobeHeight * (0.35 + rimFactor * 0.55));
      g = g * (1 - crest) + 0.839 * crest;
      b = b * (1 - crest) + 0.91 * crest;

      col[i3] = r;
      col[i3 + 1] = g;
      col[i3 + 2] = b;
    } else {
      // Hạt lõi hồng cánh sen rực
      normal[i3] = 0;
      normal[i3 + 1] = 0;
      normal[i3 + 2] = 0;

      const coreGlow = 0.88 + rng() * 0.24;
      col[i3] = 1.0 * coreGlow;
      col[i3 + 1] = 0.231 * coreGlow;
      col[i3 + 2] = 0.553 * coreGlow;
    }
  }

  return { pos, col, normal };
}

/** Giai đoạn 2 của Grand Finale: vầng hào quang & dải sao lung linh vây quanh viền ngoài chân dung */
function buildFinaleOuterHalo(count: number, rng: () => number) {
  const pos = new Float32Array(count * 3);
  const col = new Float32Array(count * 3);

  for (let i = 0; i < count; i++) {
    const i3 = i * 3;
    const band = i % 10;

    if (band < 4) {
      const a = rng() * Math.PI * 2;
      const r = 3.25 + Math.pow(rng(), 1.35) * 1.15;
      pos[i3] = Math.cos(a) * r * 1.08;
      pos[i3 + 1] = Math.sin(a) * r * 0.96 + 0.34;
      pos[i3 + 2] = -0.95 - rng() * 0.9;
    } else {
      const arm = i % 3;
      const t = Math.pow(rng(), 0.72);
      const r = 3.6 + t * 5.2;
      const a = arm * ((Math.PI * 2) / 3) + r * 0.48 + (rng() - 0.5) * 1.1;
      pos[i3] = Math.cos(a) * r * 1.2;
      pos[i3 + 1] = Math.sin(a) * r * 0.72 + 0.25 + (rng() - 0.5) * 0.9;
      pos[i3 + 2] = -1.25 - rng() * 3.2;
    }

    const c = INTRO_PALETTE[Math.floor(rng() * INTRO_PALETTE.length)];
    const dim = 0.44 + rng() * 0.44;
    col[i3] = c[0] * dim;
    col[i3 + 1] = c[1] * dim;
    col[i3 + 2] = c[2] * dim;
  }

  return { pos, col };
}

export function createInitialParticleBuffers(count: number, isMobile = false): ParticleBuffers {
  const rng = seededRng(20270101);
  const years = buildYearPairTargets(count, rng, isMobile);
  const heart = buildClassicInflatedHeartTargets(count, rng, isMobile);
  const finaleHalo = buildFinaleOuterHalo(count, rng);

  const random = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    const i4 = i * 4;
    const u = rng();
    const v = rng();
    const theta = 2 * Math.PI * u;
    const phi = Math.acos(2 * v - 1);
    random[i4] = Math.sin(phi) * Math.cos(theta);
    random[i4 + 1] = Math.sin(phi) * Math.sin(theta);
    random[i4 + 2] = Math.cos(phi);
    random[i4 + 3] = rng();
  }

  return {
    count,
    pos2026: years.pos2026,
    color2026: years.col2026,
    pos2027: years.pos2027,
    color2027: years.col2027,
    posHeart: heart.pos,
    colorHeart: heart.col,
    heartNormal: heart.normal,
    posPortrait: finaleHalo.pos,
    colorPortrait: finaleHalo.col,
    random,
  };
}

/** Tải ảnh gốc sắc nét `/art/phuong-particle-portrait.png` làm texture 3D cho Grand Finale */
export async function loadPortraitImage(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}
