import * as THREE from 'three';
import type { ParticleBuffers } from './particleData';

const VERTEX_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uPixelRatio;
  uniform float uBaseSize;
  uniform float uPointSize;
  uniform float uMobileGlow;
  uniform float uFromState;
  uniform float uToState;
  uniform float uMorph;
  uniform float uScatter;
  uniform float uParticleFade;
  uniform vec3 uPointer;
  uniform vec3 uPointerVel;
  uniform float uPointerStrength;

  attribute vec3 aPos2026;
  attribute vec3 aColor2026;
  attribute vec3 aPos2027;
  attribute vec3 aColor2027;
  attribute vec3 aPosHeart;
  attribute vec3 aColorHeart;
  attribute vec3 aHeartNormal;
  attribute vec3 aPosPortrait;
  attribute vec3 aColorPortrait;
  attribute vec4 aRandom;

  varying vec3 vColor;
  varying float vAlpha;
  varying float vSparkle;

  vec3 curlOffset(vec3 p, float t, vec4 rnd) {
    float a = p.y * 0.95 + t * 0.9 + rnd.w * 6.2831;
    float b = p.z * 0.95 - t * 0.75 + rnd.x * 4.0;
    float c = p.x * 0.95 + t * 0.8 + rnd.y * 4.0;
    return vec3(
      sin(a) * cos(b) + rnd.x * 0.55,
      cos(c) * sin(a) + rnd.y * 0.55,
      sin(b) * cos(c) + rnd.z * 0.55
    );
  }

  vec3 getPos(float idx) {
    if (idx < 0.5) return aPos2026;
    if (idx < 1.5) return aPos2027;
    if (idx < 2.5) return aPosHeart;
    return aPosPortrait;
  }

  vec3 getColor(float idx) {
    if (idx < 0.5) return aColor2026;
    if (idx < 1.5) return aColor2027;
    if (idx < 2.5) return aColorHeart;
    return aColorPortrait;
  }

  float isHeartState(float idx) {
    return (idx > 1.5 && idx < 2.5) ? 1.0 : 0.0;
  }

  float easeInOutCubic(float t) {
    return t < 0.5 ? 4.0 * t * t * t : 1.0 - pow(-2.0 * t + 2.0, 3.0) / 2.0;
  }

  void main() {
    vec3 fromP = getPos(uFromState);
    vec3 toP = getPos(uToState);
    vec3 fromC = getColor(uFromState);
    vec3 toC = getColor(uToState);

    float radialDelay = clamp(length(toP.xy) * 0.05 + aRandom.w * 0.2, 0.0, 0.35);
    float localT = clamp((uMorph - radialDelay) / max(0.001, 1.0 - radialDelay), 0.0, 1.0);
    float eased = easeInOutCubic(localT);

    float heartWeight = mix(isHeartState(uFromState), isHeartState(uToState), eased);

    float travel = clamp(length(toP - fromP) * 0.55, 0.15, 1.0);
    vec3 pos = mix(fromP, toP, eased);
    float burst = sin(localT * 3.14159265);
    float swirlIntensity = max(burst * travel, uScatter * (0.35 + 0.65 * travel));

    if (swirlIntensity > 0.001) {
      float spin = swirlIntensity * (2.2 + aRandom.w * 1.2);
      float cs = cos(spin);
      float sn = sin(spin);
      vec2 spun = mat2(cs, -sn, sn, cs) * pos.xy;
      pos.xy = mix(pos.xy, spun, swirlIntensity * 0.45);
      pos += curlOffset(pos, uTime, aRandom) * (swirlIntensity * 1.05);
    }

    // Khi ở trạng thái Trái Tim, giảm biên độ rung để bề mặt vỏ tim cực kỳ sắc nét căng khối
    float driftAmp = mix(0.02, 0.007, heartWeight);
    pos.x += sin(uTime * 1.05 + aRandom.w * 6.2831) * driftAmp;
    pos.y += cos(uTime * 0.95 + aRandom.x * 6.2831) * driftAmp;
    pos.z += sin(uTime * 0.85 + aRandom.y * 6.2831) * (driftAmp * 1.2);

    if (uPointerStrength > 0.001) {
      vec3 toParticle = pos - uPointer;
      float dist = length(toParticle.xy);
      float radius = 1.2;
      if (dist < radius) {
        float force = pow(1.0 - dist / radius, 2.0) * uPointerStrength;
        vec2 dir = dist > 0.001 ? normalize(toParticle.xy) : normalize(aRandom.xy + 0.001);
        vec2 tangent = vec2(-dir.y, dir.x);
        pos.xy += dir * force * 0.72 + tangent * force * 0.45 + uPointerVel.xy * force * 0.55;
        pos.z += force * (0.6 + aRandom.z * 0.4);
      }
    }

    vec4 mvPos = modelViewMatrix * vec4(pos, 1.0);
    gl_Position = projectionMatrix * mvPos;

    // Riêng trạng thái Trái Tim 3D: tăng nhẹ kích thước hạt để khối đặc dày, rõ nét nổi bật!
    // Mobile (3.000 hạt, DPR=1): giữ uPointSize vừa phải & giới hạn maxPt=9px để tránh overdraw chồng đè điểm ảnh
    float randSize = mix(0.7, 1.18, aRandom.w);
    float heartSizeBoost = mix(1.0, mix(1.46, 1.32, uMobileGlow), heartWeight);
    float size = uBaseSize * uPointSize * randSize * heartSizeBoost * uPixelRatio * (1.0 + swirlIntensity * 0.22);
    float maxPt = mix(18.0, 9.0, uMobileGlow);
    gl_PointSize = clamp(size * (6.9 / max(1.8, -mvPos.z)), 1.4, maxPt);

    vec3 mixedColor = mix(fromC, toC, eased);
    float glint = smoothstep(0.92, 1.0, sin(uTime * 2.4 + aRandom.w * 42.0) * 0.5 + 0.5);
    vSparkle = glint * 0.34;

    // Hiệu ứng Fresnel Rim Glow 3D cho bề mặt vỏ Trái Tim cổ điển:
    // Mép viền & đỉnh cong ánh vàng hồng champagne (#ffd6e8) phát sáng rực rỡ
    float isShell = step(0.1, length(aHeartNormal));
    float fresnel = 0.0;
    if (heartWeight > 0.01 && isShell > 0.5) {
      vec3 viewNormal = normalize(normalMatrix * aHeartNormal);
      vec3 viewDir = normalize(-mvPos.xyz);
      fresnel = pow(1.0 - abs(dot(viewNormal, viewDir)), 2.0);
    }

    vec3 champagneRim = vec3(1.0, 0.839, 0.91); // #ffd6e8
    vec3 heartCol = mix(mixedColor, champagneRim, fresnel * 0.72 * heartWeight);

    float normalLift = 0.86 + vSparkle * 0.34 + swirlIntensity * 0.16;
    // Thân tim sáng căng 1.02–1.12, viền Fresnel đạt 1.22–1.38 HDR tạo hào quang lung linh KHÔNG cháy trắng!
    float heartLift = mix(0.98, 1.36, fresnel * isShell) + vSparkle * 0.16;
    vColor = heartCol * mix(normalLift, heartLift, heartWeight);

    vAlpha = uParticleFade * mix(0.82, 0.98, heartWeight);
  }
`;

const FRAGMENT_SHADER = /* glsl */ `
  uniform float uMobileGlow;

  varying vec3 vColor;
  varying float vAlpha;
  varying float vSparkle;

  void main() {
    vec2 uv = gl_PointCoord * 2.0 - 1.0;

    if (uMobileGlow > 0.5) {
      // Mobile Ultra-Lite (0MB Bloom, DPR=1): hạt tròn mềm gọn chống overdraw + bù gamma sRGB sáng rõ
      float d = length(uv);
      if (d > 1.0) discard;

      float core = 1.0 - smoothstep(0.0, 0.55, d);
      float halo = 1.0 - smoothstep(0.15, 1.0, d);

      vec3 lifted = pow(max(vColor, vec3(0.0)), vec3(0.58)) * 1.22;
      vec3 col = mix(lifted, lifted * 1.2 + vec3(0.22, 0.15, 0.17), core * (0.4 + vSparkle * 0.55));
      float alpha = clamp(core * 0.92 + halo * 0.36, 0.0, 1.0) * vAlpha;
      if (alpha < 0.02) discard;
      gl_FragColor = vec4(col, alpha);
      return;
    }

    float diamond = abs(uv.x) + abs(uv.y);
    float square = max(abs(uv.x), abs(uv.y));
    float shapeDist = mix(diamond, square, 0.36);

    if (shapeDist > 1.0) discard;

    float edge = 1.0 - smoothstep(0.55, 1.0, shapeDist);
    float core = 1.0 - smoothstep(0.0, 0.4, diamond);

    vec3 col = mix(vColor, vColor * 1.12 + vec3(0.08, 0.06, 0.08), core * (0.14 + vSparkle * 0.35));
    gl_FragColor = vec4(col, edge * vAlpha);
  }
`;

const AURA_FRAGMENT = /* glsl */ `
  uniform float uOpacity;
  varying vec2 vUv;
  void main() {
    // Vầng hào quang hồng tím tối cực dịu PHÍA SAU ảnh để tách nhẹ tóc Phương khỏi nền đêm (tuyến tính <= 0.36, ZERO bloom)
    float d = length(vUv - 0.5) * 2.0;
    float glow = exp(-d * d * 2.9) * (1.0 - smoothstep(0.68, 1.0, d));
    vec3 col = mix(vec3(0.32, 0.09, 0.26), vec3(0.42, 0.16, 0.34), smoothstep(0.15, 0.85, vUv.y));
    gl_FragColor = vec4(col, glow * uOpacity * 0.52);
  }
`;

export interface PortraitParticleSystem {
  group: THREE.Group;
  points: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>;
  material: THREE.ShaderMaterial;
  portraitMesh: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  auraMesh: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  setPortraitTexture: (img: HTMLImageElement) => void;
  dispose: () => void;
}

export function createPortraitParticleSystem(
  buffers: ParticleBuffers,
  isMobile: boolean,
  pixelRatio = isMobile ? 1 : Math.min(window.devicePixelRatio || 1, 2),
): PortraitParticleSystem {
  const group = new THREE.Group();

  const geometry = new THREE.BufferGeometry();
  // Dùng chung 1 BufferAttribute cho position & aPos2026 để tiết kiệm thêm 1 VBO trên GPU
  const pos2026Attr = new THREE.BufferAttribute(buffers.pos2026, 3);
  geometry.setAttribute('position', pos2026Attr);
  geometry.setAttribute('aPos2026', pos2026Attr);
  geometry.setAttribute('aColor2026', new THREE.BufferAttribute(buffers.color2026, 3));
  geometry.setAttribute('aPos2027', new THREE.BufferAttribute(buffers.pos2027, 3));
  geometry.setAttribute('aColor2027', new THREE.BufferAttribute(buffers.color2027, 3));
  geometry.setAttribute('aPosHeart', new THREE.BufferAttribute(buffers.posHeart, 3));
  geometry.setAttribute('aColorHeart', new THREE.BufferAttribute(buffers.colorHeart, 3));
  geometry.setAttribute('aHeartNormal', new THREE.BufferAttribute(buffers.heartNormal, 3));
  geometry.setAttribute('aPosPortrait', new THREE.BufferAttribute(buffers.posPortrait, 3));
  geometry.setAttribute('aColorPortrait', new THREE.BufferAttribute(buffers.colorPortrait, 3));
  geometry.setAttribute('aRandom', new THREE.BufferAttribute(buffers.random, 4));
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 12);

  const material = new THREE.ShaderMaterial({
    vertexShader: VERTEX_SHADER,
    fragmentShader: FRAGMENT_SHADER,
    transparent: true,
    depthWrite: false,
    // Mobile dùng AdditiveBlending + radial glow gọn bù lại độ lung linh của Bloom với 0MB VRAM
    blending: isMobile ? THREE.AdditiveBlending : THREE.NormalBlending,
    uniforms: {
      uTime: { value: 0 },
      uPixelRatio: { value: pixelRatio },
      uBaseSize: { value: isMobile ? 2.55 : 1.56 },
      uPointSize: { value: isMobile ? 1.2 : 1.0 },
      uMobileGlow: { value: isMobile ? 1.0 : 0.0 },
      uFromState: { value: 0 },
      uToState: { value: 0 },
      uMorph: { value: 1 },
      uScatter: { value: 0 },
      uParticleFade: { value: 1 },
      uPointer: { value: new THREE.Vector3(99, 99, 0) },
      uPointerVel: { value: new THREE.Vector3(0, 0, 0) },
      uPointerStrength: { value: 0 },
    },
  });

  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  points.renderOrder = 2;
  group.add(points);

  const auraGeo = new THREE.PlaneGeometry(6.6, 6.6);
  const auraMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
    uniforms: { uOpacity: { value: 0 } },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: AURA_FRAGMENT,
  });
  const auraMesh = new THREE.Mesh(auraGeo, auraMat);
  auraMesh.position.set(0, 0.34, -0.35);
  auraMesh.renderOrder = 4;
  group.add(auraMesh);

  // Khóa màu ảnh Phương <= 0.92 tuyến tính (THẤP HƠN ngưỡng UnrealBloomPass 1.05) → 100% sắc nét, ZERO cháy trắng!
  const planeGeo = new THREE.PlaneGeometry(4.75, 4.75);
  const planeMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(0.92, 0.92, 0.92),
    transparent: true,
    opacity: 0,
    depthWrite: false,
    toneMapped: true,
  });
  const portraitMesh = new THREE.Mesh(planeGeo, planeMat);
  portraitMesh.position.set(0, 0.34, 0.35);
  portraitMesh.visible = false;
  portraitMesh.renderOrder = 6;
  group.add(portraitMesh);

  let portraitTexture: THREE.Texture | null = null;

  const setPortraitTexture = (img: HTMLImageElement) => {
    portraitTexture?.dispose();

    // Trên mobile: nếu ảnh vượt 1024px tự thu gọn về max 768px; tắt mipmaps + dùng LinearFilter để giảm 33% VRAM
    let source: HTMLImageElement | HTMLCanvasElement = img;
    let tempCanvas: HTMLCanvasElement | null = null;
    if (isMobile && Math.max(img.naturalWidth || img.width, img.naturalHeight || img.height) > 1024) {
      const maxDim = 768;
      const scale = maxDim / Math.max(img.naturalWidth || img.width, img.naturalHeight || img.height);
      const cw = Math.max(1, Math.round((img.naturalWidth || img.width) * scale));
      const ch = Math.max(1, Math.round((img.naturalHeight || img.height) * scale));
      tempCanvas = document.createElement('canvas');
      tempCanvas.width = cw;
      tempCanvas.height = ch;
      const ctx = tempCanvas.getContext('2d');
      if (ctx) {
        ctx.drawImage(img, 0, 0, cw, ch);
        source = tempCanvas;
      }
    }

    const tex = new THREE.Texture(source);
    tex.colorSpace = THREE.SRGBColorSpace;
    if (isMobile) {
      tex.generateMipmaps = false;
      tex.minFilter = THREE.LinearFilter;
      tex.magFilter = THREE.LinearFilter;
      tex.anisotropy = 1;
    } else {
      tex.generateMipmaps = true;
      tex.minFilter = THREE.LinearMipmapLinearFilter;
      tex.magFilter = THREE.LinearFilter;
      tex.anisotropy = 4;
    }
    tex.needsUpdate = true;
    portraitTexture = tex;

    planeMat.map = tex;
    planeMat.needsUpdate = true;
    portraitMesh.visible = true;

    if (tempCanvas) {
      // Giải phóng buffer tạm ngay sau khi upload GPU (khi frame đầu tiên bind texture xong)
      const canvasRef = tempCanvas;
      tex.onUpdate = () => {
        canvasRef.width = 0;
        canvasRef.height = 0;
        tex.onUpdate = null;
      };
    }
  };

  const dispose = () => {
    geometry.dispose();
    material.dispose();
    auraGeo.dispose();
    auraMat.dispose();
    planeGeo.dispose();
    planeMat.dispose();
    portraitTexture?.dispose();
  };

  return { group, points, material, portraitMesh, auraMesh, setPortraitTexture, dispose };
}
