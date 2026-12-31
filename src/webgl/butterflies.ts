import * as THREE from 'three';

export type ButterflyChoreography = 'free' | 'reading' | 'finaleConverge' | 'finaleFree';

interface ButterflyAgent {
  phase: number;
  ampX: number;
  ampY: number;
  ampZ: number;
  freqX: number;
  freqY: number;
  freqZ: number;
  phaseX: number;
  phaseY: number;
  phaseZ: number;
  centerX: number;
  centerY: number;
  centerZ: number;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  scale: number;
}

const VERTEX_SHADER = /* glsl */ `
  uniform float uTime;

  attribute float aPhase;
  attribute float aFlapSpeed;
  attribute float aColorMix;

  varying vec2 vUv;
  varying float vColorMix;
  varying float vPhase;

  void main() {
    vUv = uv;
    vColorMix = aColorMix;
    vPhase = aPhase;

    // Gập 2 bản cánh bướm quanh trục thân x = 0 kèm độ mềm đàn hồi đầu cánh
    float wingAngle = sin(uTime * aFlapSpeed + aPhase) * 1.12;
    float side = position.x >= 0.0 ? 1.0 : -1.0;
    float theta = wingAngle * side;

    float flex = abs(position.x) * 0.28 * cos(uTime * aFlapSpeed + aPhase);
    float cs = cos(theta + flex * side);
    float sn = sin(theta + flex * side);

    vec3 p = position;
    p.x = p.x * cs;
    p.z = p.z + abs(position.x) * sn;

    vec4 worldPos = instanceMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * modelViewMatrix * worldPos;
  }
`;

const FRAGMENT_SHADER = /* glsl */ `
  uniform float uTime;
  uniform sampler2D uWingMap;
  uniform float uMobileGlow;

  varying vec2 vUv;
  varying float vColorMix;
  varying float vPhase;

  void main() {
    vec4 tex = texture2D(uWingMap, vUv);

    // Pha sắc cá nhân giữa hồng phấn & vàng champagne, giữ thân cánh rõ nét (0.76–0.92),
    // CHỈ mép cánh vàng champagne (vUv.x gần 1) chạm 1.08 để lấp lánh dịu qua HDR Bloom!
    vec3 pastelTint = mix(vec3(1.0, 0.88, 0.96), vec3(1.0, 0.96, 0.84), vColorMix * 0.55);
    float rim = smoothstep(0.68, 0.98, vUv.x);
    float twinkle = 0.5 + 0.5 * sin(uTime * 4.2 + vPhase * 7.0 + vUv.y * 12.0);

    if (uMobileGlow > 0.5) {
      // Mobile (0MB Bloom): tăng sáng cánh + vầng hào quang mềm smoothstep + AdditiveBlending
      vec2 gUv = (vUv - vec2(0.46, 0.5)) * vec2(2.05, 2.05);
      float radialGlow = 1.0 - smoothstep(0.18, 1.0, length(gUv));
      float softHalo = radialGlow * radialGlow * (0.24 + 0.16 * twinkle);

      float alpha = max(tex.a * 0.94, softHalo);
      if (alpha < 0.015) discard;

      vec3 wingCol = tex.rgb * pastelTint * mix(1.06, 1.46, rim * (0.5 + 0.5 * twinkle));
      vec3 haloCol = mix(vec3(1.0, 0.62, 0.82), vec3(1.0, 0.89, 0.62), vColorMix * 0.55 + rim * 0.45);
      vec3 col = mix(haloCol * 0.85, wingCol, smoothstep(0.05, 0.45, tex.a));
      gl_FragColor = vec4(col, alpha);
      return;
    }

    if (tex.a < 0.06) discard;
    vec3 col = tex.rgb * pastelTint;
    float lift = mix(0.84, 1.08, rim * (0.55 + 0.45 * twinkle));
    col *= lift;

    gl_FragColor = vec4(col, tex.a * 0.95);
  }
`;

/**
 * Vẽ 1 bên cánh bướm bo cong duyên dáng bằng procedural Canvas Texture 256x256 nền trong suốt:
 * - Đường cong Bezier cánh trên & cánh dưới mềm mại như cánh bướm thật (xóa sạch dáng đa giác vuông thô!)
 * - Chuyển màu hồng phấn → vàng champagne lấp lánh + vân cánh mảnh & đốm sao nhỏ.
 */
function createButterflyWingTexture(isMobile: boolean): THREE.CanvasTexture {
  const size = isMobile ? 128 : 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);
  if (isMobile) ctx.scale(0.5, 0.5);

  // Tọa độ gốc thân bướm ở mép trái (x = 8, y = 128), cánh xòe mượt sang phải (x → 246)
  // 1) Cánh trên (Forewing) bo cong mềm thanh thoát
  const drawForewing = () => {
    ctx.beginPath();
    ctx.moveTo(8, 124);
    ctx.bezierCurveTo(22, 62, 108, 16, 198, 28);
    ctx.bezierCurveTo(244, 34, 248, 86, 212, 118);
    ctx.bezierCurveTo(176, 144, 86, 146, 8, 134);
    ctx.closePath();
  };

  // 2) Cánh dưới (Hindwing) tròn mềm có đuôi lượn dịu
  const drawHindwing = () => {
    ctx.beginPath();
    ctx.moveTo(8, 132);
    ctx.bezierCurveTo(72, 134, 166, 138, 184, 168);
    ctx.bezierCurveTo(196, 192, 162, 232, 116, 236);
    ctx.bezierCurveTo(76, 240, 42, 212, 24, 184);
    ctx.bezierCurveTo(12, 166, 8, 148, 8, 132);
    ctx.closePath();
  };

  const makeWingGrad = () => {
    const g = ctx.createRadialGradient(26, 128, 10, 126, 124, 210);
    g.addColorStop(0.0, '#ff64ab');   // tâm hồng cánh sen
    g.addColorStop(0.45, '#ff9fd0');  // thân cánh hồng phấn ngọt
    g.addColorStop(0.76, '#ffd2e9');  // viền trong hồng kem
    g.addColorStop(0.95, '#ffe59c');  // mép ngoài vàng champagne lấp lánh
    g.addColorStop(1.0, '#fff2c6');
    return g;
  };

  // Tô cánh dưới trước, cánh trên đè nhẹ phía trên
  drawHindwing();
  ctx.fillStyle = makeWingGrad();
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 240, 200, 0.72)';
  ctx.lineWidth = 3;
  ctx.stroke();

  drawForewing();
  ctx.fillStyle = makeWingGrad();
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 244, 212, 0.8)';
  ctx.lineWidth = 3.2;
  ctx.stroke();

  // Vân cánh mảnh tinh tế (vẽ trong clip của cánh)
  ctx.save();
  drawForewing();
  ctx.clip();
  ctx.strokeStyle = 'rgba(255, 250, 244, 0.36)';
  ctx.lineWidth = 1.6;
  const foreVeins: Array<[number, number, number, number]> = [
    [104, 52, 212, 46],
    [116, 76, 224, 78],
    [112, 102, 210, 108],
    [94, 122, 182, 130],
  ];
  for (const [cx, cy, ex, ey] of foreVeins) {
    ctx.beginPath();
    ctx.moveTo(10, 128);
    ctx.quadraticCurveTo(cx, cy, ex, ey);
    ctx.stroke();
  }
  // Đốm sao nhỏ óng ánh dọc rìa cánh trên
  ctx.fillStyle = 'rgba(255, 252, 236, 0.9)';
  for (const [sx, sy, sr] of [
    [194, 48, 3.2],
    [214, 66, 2.8],
    [212, 88, 2.4],
    [192, 108, 2.5],
    [154, 62, 2.0],
  ]) {
    ctx.beginPath();
    ctx.arc(sx, sy, sr, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

  ctx.save();
  drawHindwing();
  ctx.clip();
  ctx.strokeStyle = 'rgba(255, 250, 244, 0.34)';
  ctx.lineWidth = 1.4;
  for (const [cx, cy, ex, ey] of [
    [94, 152, 168, 174],
    [82, 172, 148, 206],
    [56, 186, 104, 226],
  ]) {
    ctx.beginPath();
    ctx.moveTo(10, 134);
    ctx.quadraticCurveTo(cx, cy, ex, ey);
    ctx.stroke();
  }
  ctx.fillStyle = 'rgba(255, 252, 236, 0.85)';
  for (const [sx, sy, sr] of [
    [160, 174, 2.4],
    [146, 200, 2.6],
    [118, 218, 2.2],
  ]) {
    ctx.beginPath();
    ctx.arc(sx, sy, sr, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

  // Thân mảnh hồng sẫm ở mép x = 8
  ctx.fillStyle = 'rgba(130, 38, 80, 0.85)';
  ctx.beginPath();
  ctx.ellipse(9, 132, 4.5, 26, 0, 0, Math.PI * 2);
  ctx.fill();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  if (isMobile) {
    // Tắt mipmaps trên mobile giảm 33% VRAM texture
    tex.generateMipmaps = false;
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
  } else {
    tex.generateMipmaps = true;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
  }
  tex.needsUpdate = true;
  return tex;
}

/** 2 mặt phẳng cánh trái & phải đối xứng gắn bản lề dọc trục x = 0, UV 0..1 map mượt vào CanvasTexture cánh cong */
function createWingQuadGeometry(): THREE.BufferGeometry {
  const w = 0.34;
  const h = 0.34;
  // Cánh phải: x ∈ [0, +w], u ∈ [0, 1] | Cánh trái: x ∈ [-w, 0], u ∈ [1, 0] (đối xứng hoàn hảo!)
  const positions = new Float32Array([
    // Cánh phải (2 tam giác)
    0, -h, 0,
    w, -h, 0,
    w, h, 0,
    0, -h, 0,
    w, h, 0,
    0, h, 0,
    // Cánh trái (2 tam giác)
    0, -h, 0,
    -w, h, 0,
    -w, -h, 0,
    0, -h, 0,
    0, h, 0,
    -w, h, 0,
  ]);

  const uvs = new Float32Array([
    // Cánh phải
    0, 0,
    1, 0,
    1, 1,
    0, 0,
    1, 1,
    0, 1,
    // Cánh trái (gốc u = 0 ở x = 0, đầu cánh u = 1 ở x = -w)
    0, 0,
    1, 1,
    1, 0,
    0, 0,
    0, 1,
    1, 1,
  ]);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  return geo;
}

export interface ButterflySystem {
  mesh: THREE.InstancedMesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  setMode: (mode: ButterflyChoreography) => void;
  update: (time: number, dt: number) => void;
  dispose: () => void;
}

/**
 * 18 (mobile) – 48 (desktop) chú bướm 3D cánh bo cong duyên dáng bằng Canvas Texture trong suốt,
 * bay tự do khắp không gian và tránh rộng vùng giữa khi hiện Trái Tim 3D.
 */
export function createButterflySystem(count: number, isMobile = false): ButterflySystem {
  const geo = createWingQuadGeometry();
  const wingTex = createButterflyWingTexture(isMobile);

  const phases = new Float32Array(count);
  const speeds = new Float32Array(count);
  const colorMixes = new Float32Array(count);

  const scaleBoost = isMobile ? 1.14 : 1.0;
  const agents: ButterflyAgent[] = [];
  for (let i = 0; i < count; i++) {
    const phase = Math.random() * Math.PI * 2;
    phases[i] = phase;
    speeds[i] = 7.4 + Math.random() * 4.2;
    colorMixes[i] = Math.random();

    const ampX = 2.8 + Math.random() * 4.2;
    const ampY = 1.45 + Math.random() * 2.1;
    const ampZ = 1.4 + Math.random() * 2.3;
    const baseFreq = 0.22 + Math.random() * 0.24;
    const cx = (Math.random() - 0.5) * 3.8;
    const cy = (Math.random() - 0.42) * 2.2;
    const cz = -1.2 + (Math.random() - 0.5) * 3.4;

    const px = Math.random() * Math.PI * 2;
    const py = Math.random() * Math.PI * 2;
    const pz = Math.random() * Math.PI * 2;

    agents.push({
      phase,
      ampX,
      ampY,
      ampZ,
      freqX: baseFreq,
      freqY: baseFreq * (1.35 + Math.random() * 0.75),
      freqZ: baseFreq * (0.7 + Math.random() * 0.6),
      phaseX: px,
      phaseY: py,
      phaseZ: pz,
      centerX: cx,
      centerY: cy,
      centerZ: cz,
      pos: new THREE.Vector3(cx + Math.sin(px) * ampX, cy + Math.sin(py) * ampY, cz + Math.cos(pz) * ampZ),
      vel: new THREE.Vector3(),
      // Gọn thanh thoát hơn ~20% so với bản cũ để không lấn át chủ thể
      scale: (0.35 + Math.random() * 0.34) * scaleBoost,
    });
  }

  geo.setAttribute('aPhase', new THREE.InstancedBufferAttribute(phases, 1));
  geo.setAttribute('aFlapSpeed', new THREE.InstancedBufferAttribute(speeds, 1));
  geo.setAttribute('aColorMix', new THREE.InstancedBufferAttribute(colorMixes, 1));

  const mat = new THREE.ShaderMaterial({
    vertexShader: VERTEX_SHADER,
    fragmentShader: FRAGMENT_SHADER,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: isMobile ? THREE.AdditiveBlending : THREE.NormalBlending,
    uniforms: {
      uTime: { value: 0 },
      uWingMap: { value: wingTex },
      uMobileGlow: { value: isMobile ? 1.0 : 0.0 },
    },
  });

  const mesh = new THREE.InstancedMesh(geo, mat, count);
  mesh.frustumCulled = false;
  mesh.renderOrder = 3;

  let mode: ButterflyChoreography = 'free';
  let modeElapsed = 0;

  const target = new THREE.Vector3();
  const dummy = new THREE.Object3D();
  const lookPos = new THREE.Vector3();

  const setMode = (next: ButterflyChoreography) => {
    if (mode === next) return;
    mode = next;
    modeElapsed = 0;
  };

  const update = (time: number, dt: number) => {
    mat.uniforms.uTime.value = time;
    modeElapsed += dt;
    const smooth = 1 - Math.exp(-dt * (mode === 'finaleConverge' ? 3.2 : 1.9));

    for (let i = 0; i < count; i++) {
      const a = agents[i];

      if (mode === 'finaleConverge') {
        const shrink = Math.max(1.3, 4.8 - modeElapsed * 1.9);
        const ang = a.phase + time * 1.9;
        target.set(
          Math.cos(ang) * shrink * 1.1,
          Math.sin(ang * 1.3 + a.phaseY) * shrink * 0.72 + 0.3,
          Math.sin(ang) * shrink * 0.55 - 0.2,
        );
      } else {
        let tx = a.centerX + Math.sin(time * a.freqX + a.phaseX) * a.ampX;
        let ty = a.centerY + Math.sin(time * a.freqY + a.phaseY) * a.ampY;
        let tz = a.centerZ + Math.cos(time * a.freqZ + a.phaseZ) * a.ampZ;

        // Ở màn đọc thư / Trái Tim 3D: đẩy quỹ đạo bướm bay vòng rộng ra rìa ngoài (r >= 4.15) để KHÔNG chắn mặt trái tim!
        if (mode === 'reading') {
          const minR = 4.15;
          const distXY = Math.hypot(tx, ty - 0.26);
          if (distXY < minR) {
            const push = minR / Math.max(0.25, distXY);
            tx *= push;
            ty = 0.26 + (ty - 0.26) * push;
            tz = Math.min(tz, -0.8);
          }
        } else if (mode === 'finaleFree') {
          const minR = 3.15;
          const distXY = Math.hypot(tx, ty - 0.34);
          if (distXY < minR && tz > -1.35) {
            const push = minR / Math.max(0.25, distXY);
            tx *= push;
            ty = 0.34 + (ty - 0.34) * push;
            tz -= 0.6;
          }
        }
        target.set(tx, ty, tz);
      }

      const prevX = a.pos.x;
      const prevY = a.pos.y;
      const prevZ = a.pos.z;
      a.pos.lerp(target, smooth);
      a.vel.set(a.pos.x - prevX, a.pos.y - prevY, a.pos.z - prevZ);

      dummy.position.copy(a.pos);
      if (a.vel.lengthSq() > 1e-6) {
        lookPos.copy(a.pos).add(a.vel);
        dummy.lookAt(lookPos);
        dummy.rotateX(Math.PI * 0.44);
      }
      dummy.scale.setScalar(a.scale * (mode === 'reading' ? 0.82 : 1.0));
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    }

    mesh.instanceMatrix.needsUpdate = true;
  };

  const dispose = () => {
    geo.dispose();
    wingTex.dispose();
    mat.dispose();
  };

  return { mesh, setMode, update, dispose };
}
