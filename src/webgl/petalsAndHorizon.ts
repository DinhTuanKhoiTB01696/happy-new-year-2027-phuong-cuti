import * as THREE from 'three';

interface PetalAgent {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  rx: number;
  ry: number;
  rz: number;
  vrx: number;
  vry: number;
  vrz: number;
  scale: number;
  phase: number;
}

const PETAL_VERTEX = /* glsl */ `
  attribute float aShade;
  varying float vShade;
  varying float vDepth;
  varying vec2 vUv;
  varying vec2 vWorldXY;

  void main() {
    vShade = aShade;
    vUv = uv;
    vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
    vWorldXY = wp.xy;
    vec4 mvPos = viewMatrix * wp;
    vDepth = -mvPos.z;
    gl_Position = projectionMatrix * mvPos;
  }
`;

const PETAL_FRAGMENT = /* glsl */ `
  uniform float uCenterClear;
  varying float vShade;
  varying float vDepth;
  varying vec2 vUv;
  varying vec2 vWorldXY;

  void main() {
    vec3 sakura = vec3(0.95, 0.7, 0.83);
    vec3 rose = vec3(0.9, 0.46, 0.66);
    vec3 cream = vec3(0.96, 0.9, 0.93);

    vec3 col = mix(sakura, rose, vShade * 0.65);
    col = mix(col, cream, smoothstep(0.5, 1.0, vUv.y) * 0.45);

    // Chiều sâu xa mờ gần rõ
    float depthFade = clamp(1.22 - (vDepth - 3.0) * 0.085, 0.25, 0.88);

    // Khi hiển thị Trái Tim 3D (reading): làm mờ hẳn cánh hoa rơi vùng trung tâm để KHÔNG làm rối mặt trái tim
    float distCenter = length(vWorldXY - vec2(0.0, 0.26));
    float centerMask = mix(1.0, smoothstep(2.2, 4.1, distCenter) * 0.75 + 0.05, uCenterClear);

    float alpha = depthFade * 0.82 * centerMask;
    if (alpha < 0.02) discard;
    gl_FragColor = vec4(col, alpha);
  }
`;

const WATER_VERTEX = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vWorldPos;
  void main() {
    vUv = uv;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const WATER_FRAGMENT = /* glsl */ `
  uniform float uTime;
  uniform float uGlowIntensity;
  varying vec2 vUv;
  varying vec3 vWorldPos;

  void main() {
    // Gợn sóng phản chiếu ánh sáng vàng hồng cực tinh tế trên mặt hồ tối
    float dist = length(vWorldPos.xz * vec2(0.16, 0.14));
    float ripple = sin(vWorldPos.x * 2.8 + uTime * 1.1) * cos(vWorldPos.z * 3.2 - uTime * 0.9);
    float shimmer = smoothstep(0.35, 0.98, ripple * 0.5 + 0.5);

    // Vệt ánh sáng vàng hồng phản chiếu ở giữa mặt hồ
    float centerReflect = exp(-pow(vWorldPos.x * 0.36, 2.0)) * smoothstep(1.0, 0.0, dist);
    vec3 deepWater = vec3(0.05, 0.02, 0.07);
    vec3 reflectCol = mix(vec3(0.95, 0.48, 0.72), vec3(1.0, 0.84, 0.56), shimmer);

    vec3 col = deepWater + reflectCol * centerReflect * (0.14 + shimmer * 0.22) * uGlowIntensity;
    float edgeFade = smoothstep(1.0, 0.12, dist);
    gl_FragColor = vec4(col, edgeFade * 0.72);
  }
`;

/** Hình cánh hoa anh đào / hoa hồng uốn cong tự nhiên 3D */
function createPetalGeometry(isMobile: boolean): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(0, -0.09);
  shape.bezierCurveTo(0.08, -0.04, 0.09, 0.06, 0.02, 0.1);
  shape.quadraticCurveTo(0, 0.075, -0.02, 0.1);
  shape.bezierCurveTo(-0.09, 0.06, -0.08, -0.04, 0, -0.09);

  const geo = new THREE.ShapeGeometry(shape, isMobile ? 2 : 5);
  const pos = geo.getAttribute('position');
  // Tạo độ cong nhẹ của cánh hoa thật
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    pos.setZ(i, (x * x + y * y) * 1.8);
  }
  geo.computeVertexNormals();
  return geo;
}

export interface PetalsAndHorizonSystem {
  group: THREE.Group;
  update: (time: number, dt: number, waterGlow: number, centerClear?: number) => void;
  dispose: () => void;
}

export function createPetalsAndHorizon(isMobile: boolean): PetalsAndHorizonSystem {
  const group = new THREE.Group();
  const count = isMobile ? 20 : 240;

  // 1) 20 (mobile Ultra-Lite) hoặc 240 (desktop) cánh hoa anh đào & hoa hồng 3D bay lượn trong không gian sâu
  const petalGeo = createPetalGeometry(isMobile);
  const shades = new Float32Array(count);
  const agents: PetalAgent[] = [];

  for (let i = 0; i < count; i++) {
    shades[i] = Math.random();
    agents.push({
      x: (Math.random() - 0.5) * 14,
      y: (Math.random() - 0.5) * 9,
      z: (Math.random() - 0.5) * 9 - 1.2,
      vx: -0.25 - Math.random() * 0.35,
      vy: -0.35 - Math.random() * 0.45,
      vz: (Math.random() - 0.5) * 0.18,
      rx: Math.random() * Math.PI * 2,
      ry: Math.random() * Math.PI * 2,
      rz: Math.random() * Math.PI * 2,
      vrx: (Math.random() - 0.5) * 1.4,
      vry: (Math.random() - 0.5) * 1.6,
      vrz: (Math.random() - 0.5) * 1.2,
      scale: 0.75 + Math.random() * 0.95,
      phase: Math.random() * Math.PI * 2,
    });
  }

  petalGeo.setAttribute('aShade', new THREE.InstancedBufferAttribute(shades, 1));
  const petalMat = new THREE.ShaderMaterial({
    vertexShader: PETAL_VERTEX,
    fragmentShader: PETAL_FRAGMENT,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uCenterClear: { value: 0 },
    },
  });

  const petals = new THREE.InstancedMesh(petalGeo, petalMat, count);
  petals.frustumCulled = false;
  petals.renderOrder = 1;
  group.add(petals);

  // 2) Mặt hồ phản chiếu ánh pháo hoa ở đáy khung cảnh
  const waterGeo = new THREE.PlaneGeometry(24, 14);
  const waterMat = new THREE.ShaderMaterial({
    vertexShader: WATER_VERTEX,
    fragmentShader: WATER_FRAGMENT,
    transparent: true,
    depthWrite: false,
    uniforms: {
      uTime: { value: 0 },
      uGlowIntensity: { value: 0.9 },
    },
  });
  const water = new THREE.Mesh(waterGeo, waterMat);
  water.rotation.x = -Math.PI / 2;
  water.position.set(0, -3.35, -1.8);
  group.add(water);

  const dummy = new THREE.Object3D();

  const update = (time: number, dt: number, waterGlow: number, centerClear = 0) => {
    waterMat.uniforms.uTime.value = time;
    waterMat.uniforms.uGlowIntensity.value = waterGlow;
    petalMat.uniforms.uCenterClear.value += (centerClear - petalMat.uniforms.uCenterClear.value) * Math.min(1, dt * 4.5);

    for (let i = 0; i < count; i++) {
      const p = agents[i];
      p.x += (p.vx + Math.sin(time * 0.75 + p.phase) * 0.25) * dt;
      p.y += p.vy * dt;
      p.z += (p.vz + Math.cos(time * 0.6 + p.phase) * 0.14) * dt;

      p.rx += p.vrx * dt;
      p.ry += p.vry * dt;
      p.rz += p.vrz * dt;

      if (p.y < -4.2) {
        p.y = 4.6 + Math.random() * 1.5;
        p.x = (Math.random() - 0.5) * 14 + 1.5;
      }
      if (p.x < -7.5) p.x = 7.5;

      dummy.position.set(p.x, p.y, p.z);
      dummy.rotation.set(p.rx, p.ry, p.rz);
      dummy.scale.setScalar(p.scale);
      dummy.updateMatrix();
      petals.setMatrixAt(i, dummy.matrix);
    }
    petals.instanceMatrix.needsUpdate = true;
  };

  const dispose = () => {
    petalGeo.dispose();
    petalMat.dispose();
    waterGeo.dispose();
    waterMat.dispose();
  };

  return { group, update, dispose };
}
