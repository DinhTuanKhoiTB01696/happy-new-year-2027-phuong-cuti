import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import gsap from 'gsap';
import { createButterflySystem } from '../webgl/butterflies';
import { createFireworks3DSystem } from '../webgl/fireworks3D';
import { createGarden3DSystem } from '../webgl/garden3D';
import { createInitialParticleBuffers, loadPortraitImage } from '../webgl/particleData';
import { createPetalsAndHorizon } from '../webgl/petalsAndHorizon';
import { createPortraitParticleSystem } from '../webgl/portraitParticles';

export type WebGLSceneStage = 'intro' | 'igniting' | 'sky2027' | 'reading' | 'finale';

export interface WebGLStageHandle {
  burstFireworkAtClient: (clientX: number, clientY: number) => void;
  launchGrandSalvo: (count?: number) => void;
  launchHeartSalvo: (count?: number) => void;
  plantGardenAtClient: (clientX: number, clientY: number) => boolean;
}

interface WebGLStageProps {
  stage: WebGLSceneStage;
  replayNonce: number;
}

const MAX_ORBIT_YAW = THREE.MathUtils.degToRad(25);
const MAX_ORBIT_PITCH = THREE.MathUtils.degToRad(14);

function detectMobileDevice(): boolean {
  return /iPhone|iPad|iPod|Android/i.test(navigator.userAgent) || window.innerWidth < 768;
}

/** Phông trời đêm toàn màn hình (#090410 đỉnh trời → #16071c chân trời), không bao giờ lộ mép khi xoay camera */
function createNightSkyBackdrop(isMobile: boolean) {
  const geo = new THREE.PlaneGeometry(2, 2);
  const mat = new THREE.ShaderMaterial({
    depthWrite: false,
    depthTest: false,
    uniforms: {
      uTopColor: { value: new THREE.Color('#090410') },
      uBottomColor: { value: new THREE.Color('#16071c') },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = vec4(position.xy, 0.9999, 1.0);
      }
    `,
    fragmentShader: isMobile
      ? /* glsl */ `
        uniform vec3 uTopColor;
        uniform vec3 uBottomColor;
        varying vec2 vUv;
        void main() {
          float h = smoothstep(0.05, 0.88, vUv.y);
          vec3 col = mix(uBottomColor, uTopColor, h);
          gl_FragColor = vec4(col, 1.0);
          #include <colorspace_fragment>
        }
      `
      : /* glsl */ `
        uniform vec3 uTopColor;
        uniform vec3 uBottomColor;
        varying vec2 vUv;
        void main() {
          float h = smoothstep(0.05, 0.88, vUv.y);
          vec3 col = mix(uBottomColor, uTopColor, h);
          gl_FragColor = vec4(col, 1.0);
        }
      `,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = -10;
  return {
    mesh,
    mat,
    dispose: () => {
      geo.dispose();
      mat.dispose();
    },
  };
}

/** Nền sao sâu trong cùng không gian Three.js */
function createStarfield(isMobile: boolean) {
  const count = isMobile ? 180 : 1000;
  const pos = new Float32Array(count * 3);
  const col = new Float32Array(count * 3);

  for (let i = 0; i < count; i++) {
    const i3 = i * 3;
    const r = 14 + Math.random() * 18;
    const theta = Math.random() * Math.PI * 2;
    const phi = Math.acos(2 * Math.random() - 1);
    pos[i3] = r * Math.sin(phi) * Math.cos(theta);
    pos[i3 + 1] = r * Math.cos(phi) * 0.72 + 1.5;
    pos[i3 + 2] = -Math.abs(r * Math.sin(phi) * Math.sin(theta)) - 4.2;

    const tint = Math.random();
    const bright = 0.28 + Math.random() * 0.42;
    col[i3] = bright;
    col[i3 + 1] = bright * (tint < 0.5 ? 0.92 : 0.82);
    col[i3 + 2] = bright * (tint < 0.5 ? 0.84 : 0.96);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const mat = new THREE.PointsMaterial({
    size: isMobile ? 0.065 : 0.052,
    vertexColors: true,
    transparent: true,
    opacity: 0.76,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const points = new THREE.Points(geo, mat);
  points.renderOrder = -5;
  return {
    points,
    dispose: () => {
      geo.dispose();
      mat.dispose();
    },
  };
}

export const WebGLStage = forwardRef<WebGLStageHandle, WebGLStageProps>(function WebGLStage(
  { stage, replayNonce },
  ref,
) {
  const hostRef = useRef<HTMLDivElement>(null);
  const [contextLost, setContextLost] = useState(false);

  const engineRef = useRef<{
    isMobile: boolean;
    readingPaused: boolean;
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    bloomPass: UnrealBloomPass | null;
    skyBackdrop: ReturnType<typeof createNightSkyBackdrop>;
    particles: ReturnType<typeof createPortraitParticleSystem>;
    butterflies: ReturnType<typeof createButterflySystem>;
    fireworks: ReturnType<typeof createFireworks3DSystem>;
    garden: ReturnType<typeof createGarden3DSystem>;
    currentStateIdx: number;
    portraitReady: boolean;
    stage: WebGLSceneStage;
    targetYaw: number;
    targetPitch: number;
    baseCamZ: number;
    bgColor: THREE.Color;
    waterGlow: number;
    raycaster: THREE.Raycaster;
    skyPlane: THREE.Plane;
    portraitPlane: THREE.Plane;
    gardenPlane: THREE.Plane;
    finaleTimer: number | null;
    morphTo: (nextStateIdx: number, duration: number, scatterPeak?: number) => void;
    runFinaleSequence: () => void;
    hidePortrait: (immediate?: boolean) => void;
    pauseForReading: () => void;
    resumeFromReading: () => void;
  } | null>(null);

  useImperativeHandle(ref, () => ({
    burstFireworkAtClient(clientX: number, clientY: number) {
      const eng = engineRef.current;
      if (!eng || eng.readingPaused) return;
      const ndc = new THREE.Vector2(
        (clientX / window.innerWidth) * 2 - 1,
        -(clientY / window.innerHeight) * 2 + 1,
      );
      eng.raycaster.setFromCamera(ndc, eng.camera);
      const hit = new THREE.Vector3();
      if (eng.raycaster.ray.intersectPlane(eng.skyPlane, hit)) {
        let bx = THREE.MathUtils.clamp(hit.x, -5.8, 5.8);
        let by = THREE.MathUtils.clamp(hit.y, 0.2, 4.1);
        // Ở màn Finale, tránh nổ che giữa mặt Phương nhưng vẫn bung pháo hoa rực rỡ ngay kế bên
        if (eng.stage === 'finale' && Math.abs(bx) < 1.85 && by < 2.3) {
          bx = bx >= 0 ? 2.65 : -2.65;
          by = Math.max(by, 1.35);
        }
        eng.fireworks.burstAt(bx, by, hit.z);
      }
    },
    launchGrandSalvo(count = 5) {
      const eng = engineRef.current;
      if (!eng || eng.readingPaused) return;
      eng.fireworks.launchGrandSalvo(count, eng.stage === 'finale');
    },
    launchHeartSalvo(count = 4) {
      const eng = engineRef.current;
      if (!eng || eng.readingPaused) return;
      eng.fireworks.launchHeartSalvo(count);
    },
    plantGardenAtClient(clientX: number, clientY: number) {
      const eng = engineRef.current;
      if (!eng || eng.readingPaused) return false;
      const ndc = new THREE.Vector2(
        (clientX / window.innerWidth) * 2 - 1,
        -(clientY / window.innerHeight) * 2 + 1,
      );
      eng.raycaster.setFromCamera(ndc, eng.camera);
      const hit = new THREE.Vector3();
      if (eng.raycaster.ray.intersectPlane(eng.gardenPlane, hit)) {
        const scaleX = Math.max(0.5, eng.garden.group.scale.x);
        return eng.garden.plantAtWorld(hit.x / scaleX, hit.z);
      }
      return false;
    },
  }));

  useEffect(() => {
    const container = hostRef.current;
    if (!container) return;

    // ───────── ADAPTIVE PERFORMANCE TIER: ULTRA-LITE MOBILE / iOS vs FULL DESKTOP ─────────
    const isMobile = detectMobileDevice();
    const particleCount = isMobile ? 3000 : 88000;
    const butterflyCount = isMobile ? 8 : 48;
    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

    const width = window.innerWidth;
    const height = window.innerHeight;
    const aspect = width / Math.max(1, height);
    // Mobile Ultra-Lite: khóa cứng DPR = 1 chống nghẽn fill-rate & overdraw trên màn Retina 3x của iPhone
    const pixelRatio = isMobile ? 1 : Math.min(window.devicePixelRatio || 1, 2);

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer(
        isMobile
          ? {
              antialias: false,
              alpha: false,
              powerPreference: 'default',
              depth: true,
              stencil: false,
            }
          : {
              antialias: true,
              alpha: false,
              powerPreference: 'high-performance',
            },
      );
    } catch {
      setContextLost(true);
      return;
    }

    const scene = new THREE.Scene();
    const bgColor = new THREE.Color('#090410');
    scene.background = bgColor;
    scene.fog = new THREE.FogExp2('#0e0516', 0.024);

    const camera = new THREE.PerspectiveCamera(46, aspect, 0.1, 70);
    const baseCamZ = isMobile ? 9.6 : 7.8;
    camera.position.set(0, 0.25, baseCamZ);

    renderer.setPixelRatio(pixelRatio);
    renderer.setSize(width, height);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.0;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    container.appendChild(renderer.domElement);

    // Desktop: giữ nguyên EffectComposer + UnrealBloomPass (threshold 1.05) + OutputPass
    // Mobile/iOS: KHÔNG khởi tạo EffectComposer/UnrealBloomPass (0MB RAM FBO), render thẳng bằng renderer.render()!
    let composer: EffectComposer | null = null;
    let bloomPass: UnrealBloomPass | null = null;
    if (!isMobile) {
      composer = new EffectComposer(renderer);
      composer.setPixelRatio(pixelRatio);
      composer.setSize(width, height);
      const renderPass = new RenderPass(scene, camera);
      bloomPass = new UnrealBloomPass(new THREE.Vector2(width, height), 0.62, 0.45, 1.05);
      const outputPass = new OutputPass();
      composer.addPass(renderPass);
      composer.addPass(bloomPass);
      composer.addPass(outputPass);
    }

    const skyBackdrop = createNightSkyBackdrop(isMobile);
    scene.add(skyBackdrop.mesh);

    const starfield = createStarfield(isMobile);
    scene.add(starfield.points);

    // Trạng thái hạt: 0 = 2026 | 1 = 2027 | 2 = Trái Tim 3D cổ điển | 3 = Vầng sao ngoài Finale
    const buffers = createInitialParticleBuffers(particleCount, isMobile);
    const particles = createPortraitParticleSystem(buffers, isMobile, pixelRatio);
    scene.add(particles.group);

    const butterflies = createButterflySystem(butterflyCount, isMobile);
    scene.add(butterflies.mesh);

    const fireworks = createFireworks3DSystem(isMobile, pixelRatio);
    fireworks.setViewportAspect(aspect);
    fireworks.setPixelRatio(pixelRatio);
    scene.add(fireworks.group);

    const petalsHorizon = createPetalsAndHorizon(isMobile);
    scene.add(petalsHorizon.group);

    // Vườn Hoa Cẩm Tú Cầu 3D (Mobile Ultra-Lite: 10 cụm × 14 bông, MeshBasicMaterial 0 đèn; Desktop: 34 cụm × 56 bông)
    const garden = createGarden3DSystem(isMobile, pixelRatio);
    garden.setViewportAspect(aspect);
    garden.setPixelRatio(pixelRatio);
    scene.add(garden.group);

    const raycaster = new THREE.Raycaster();
    const skyPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 2.1);
    const portraitPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
    const gardenPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), -0.45);

    let rafId = 0;
    let lastTime = performance.now();
    let elapsed = 0;
    let curYaw = 0;
    let curPitch = 0;
    let curHeartScale = 1;
    let isContextLost = false;
    let disposed = false;

    const lookCenter = new THREE.Vector3(0, 0.25, 0);

    const stopLoop = () => {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
    };

    const renderFrame = () => {
      if (composer) {
        composer.render();
      } else {
        renderer.render(scene, camera);
      }
    };

    const stateObj = {
      isMobile,
      readingPaused: false,
      scene,
      camera,
      bloomPass,
      skyBackdrop,
      particles,
      butterflies,
      fireworks,
      garden,
      currentStateIdx: 0,
      portraitReady: false,
      stage,
      targetYaw: 0,
      targetPitch: 0,
      baseCamZ,
      bgColor,
      waterGlow: 0.9,
      raycaster,
      skyPlane,
      portraitPlane,
      gardenPlane,
      finaleTimer: null as number | null,
      morphTo(nextStateIdx: number, duration: number, scatterPeak = 0.25) {
        const u = particles.material.uniforms;
        gsap.killTweensOf(u.uMorph);
        gsap.killTweensOf(u.uScatter);

        u.uFromState.value = stateObj.currentStateIdx;
        u.uToState.value = nextStateIdx;
        u.uMorph.value = 0;
        stateObj.currentStateIdx = nextStateIdx;

        gsap.to(u.uMorph, {
          value: 1,
          duration: reducedMotion ? 0.45 : duration,
          ease: 'power2.inOut',
        });

        if (!reducedMotion && scatterPeak > 0) {
          gsap.fromTo(
            u.uScatter,
            { value: 0 },
            {
              value: scatterPeak,
              duration: duration * 0.42,
              ease: 'power2.out',
              yoyo: true,
              repeat: 1,
            },
          );
        }
      },
      hidePortrait(immediate = false) {
        gsap.killTweensOf(particles.portraitMesh.material);
        gsap.killTweensOf(particles.portraitMesh.scale);
        gsap.killTweensOf(particles.auraMesh.material.uniforms.uOpacity);
        gsap.killTweensOf(particles.material.uniforms.uParticleFade);

        if (immediate) {
          particles.portraitMesh.material.opacity = 0;
          particles.portraitMesh.scale.setScalar(0.88);
          particles.auraMesh.material.uniforms.uOpacity.value = 0;
          particles.material.uniforms.uParticleFade.value = 1;
          return;
        }
        gsap.to(particles.portraitMesh.material, { opacity: 0, duration: 0.45, ease: 'power2.out' });
        gsap.to(particles.auraMesh.material.uniforms.uOpacity, { value: 0, duration: 0.45, ease: 'power2.out' });
        gsap.to(particles.material.uniforms.uParticleFade, { value: 1, duration: 0.6, ease: 'power2.out' });
      },
      /**
       * Mobile Ultra-Lite: Tạm dừng hẳn vòng lặp renderer.render() khi đang mở Bước 1 (Thư), Bước 2 (Lời Nguyện),
       * Bước 3 (Chốt Kèo) — giữ 1 khung hình nền tĩnh sạch (không có ảnh Finale đọng lại) để 100% GPU cho lật thư 360°!
       */
      pauseForReading() {
        if (!isMobile || isContextLost) return;
        stateObj.readingPaused = true;
        renderer.domElement.dataset.renderPaused = 'true';
        stopLoop();
        fireworks.clearPending();
        stateObj.hidePortrait(true);

        const u = particles.material.uniforms;
        gsap.killTweensOf(u.uMorph);
        gsap.killTweensOf(u.uScatter);
        gsap.killTweensOf(bgColor);
        gsap.killTweensOf(skyBackdrop.mat.uniforms.uTopColor.value);
        gsap.killTweensOf(skyBackdrop.mat.uniforms.uBottomColor.value);

        const top = new THREE.Color('#090410');
        const bot = new THREE.Color('#15061a');
        bgColor.copy(top);
        skyBackdrop.mat.uniforms.uTopColor.value.copy(top);
        skyBackdrop.mat.uniforms.uBottomColor.value.copy(bot);
        if (scene.fog instanceof THREE.FogExp2) scene.fog.color.copy(bot);

        // Chốt khung hình tĩnh sạch sẽ với Trái Tim 3D + Vườn Cẩm Tú Cầu ở đáy rồi dừng hẳn WebGL loop
        u.uFromState.value = 2;
        u.uToState.value = 2;
        u.uMorph.value = 1;
        u.uScatter.value = 0;
        u.uPointerStrength.value = 0;
        stateObj.currentStateIdx = 2;
        particles.group.rotation.y = 0;
        particles.group.scale.setScalar(1);

        curYaw = 0;
        curPitch = 0;
        stateObj.targetYaw = 0;
        stateObj.targetPitch = 0;
        const camRadius = stateObj.baseCamZ + 1.15;
        camera.position.set(0, 0.28, camRadius);
        camera.lookAt(lookCenter);

        renderFrame();
      },
      resumeFromReading() {
        if (!stateObj.readingPaused) return;
        stateObj.readingPaused = false;
        renderer.domElement.dataset.renderPaused = 'false';
        startLoop();
      },
      /**
       * Kịch bản Grand Finale 2 giai đoạn điện ảnh:
       * - Giây 0: Bắn ngay lập tức loạt 3 quả pháo hoa 3D lớn (trái, phải, trên) + đàn bướm xoáy tụ
       * - Sau 1.8s: Tản hạt bụi sao ra vòng ngoài (z <= -0.95, r >= 3.25), fade-in ảnh gốc Phương khóa màu <= 0.92
       *   + đại tiệc pháo hoa 5 giây (9 quả mượt mà trên mobile Ultra-Lite, 17 quả trên desktop)!
       */
      runFinaleSequence() {
        if (stateObj.finaleTimer !== null) {
          window.clearTimeout(stateObj.finaleTimer);
          stateObj.finaleTimer = null;
        }
        stateObj.hidePortrait(true);
        stateObj.targetYaw = 0;
        stateObj.targetPitch = 0;

        stateObj.butterflies.setMode('finaleConverge');
        stateObj.fireworks.setDensity('finale');
        stateObj.fireworks.launchImmediateTriple(true);
        stateObj.morphTo(2, 1.75, 0.5);

        stateObj.finaleTimer = window.setTimeout(() => {
          stateObj.butterflies.setMode('finaleFree');
          stateObj.morphTo(3, 1.85, 0.34);
          stateObj.fireworks.launchFinaleBarrage();

          gsap.to(particles.material.uniforms.uParticleFade, {
            value: 0.72,
            duration: 1.2,
            ease: 'power2.out',
          });
          gsap.to(particles.auraMesh.material.uniforms.uOpacity, {
            value: 1,
            duration: 1.35,
            ease: 'power2.out',
          });
          gsap.fromTo(
            particles.portraitMesh.scale,
            { x: 0.88, y: 0.88, z: 0.88 },
            { x: 1, y: 1, z: 1, duration: 1.4, ease: 'power3.out' },
          );
          gsap.to(particles.portraitMesh.material, {
            opacity: 1,
            duration: 1.35,
            ease: 'power2.out',
          });
        }, 1800);
      },
    };
    engineRef.current = stateObj;

    // Tải ảnh gốc sắc nét /art/phuong-particle-portrait.png
    void loadPortraitImage('/art/phuong-particle-portrait.png').then((img) => {
      if (disposed || !img) return;
      particles.setPortraitTexture(img);
      stateObj.portraitReady = true;
    });

    // ───────── TƯƠNG TÁC CHUỘT / NGÓN TAY & KÉO XOAY ±25° ─────────
    const pointerNdc = new THREE.Vector2();
    const pointerWorld = new THREE.Vector3(99, 99, 0);
    const prevPointerWorld = new THREE.Vector3(0, 0, 0);
    const pointerVel = new THREE.Vector3(0, 0, 0);
    let pointerActive = false;
    let pointerStrength = 0;
    let dragging = false;
    let lastDragX = 0;
    let lastDragY = 0;

    const updatePointerHit = (clientX: number, clientY: number) => {
      pointerNdc.set((clientX / window.innerWidth) * 2 - 1, -(clientY / window.innerHeight) * 2 + 1);
      raycaster.setFromCamera(pointerNdc, camera);
      const hit = new THREE.Vector3();
      if (raycaster.ray.intersectPlane(portraitPlane, hit)) {
        pointerVel.subVectors(hit, prevPointerWorld).multiplyScalar(0.35).clampLength(0, 0.9);
        prevPointerWorld.copy(hit);
        pointerWorld.copy(hit);
      }
    };

    const onPointerDown = (e: PointerEvent) => {
      if (stateObj.readingPaused) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest('[data-no-sky], button, a, input, textarea, label, select')) return;
      pointerActive = true;
      updatePointerHit(e.clientX, e.clientY);
      pointerVel.set(0, 0, 0);
      if (stateObj.stage === 'finale') {
        dragging = true;
        lastDragX = e.clientX;
        lastDragY = e.clientY;
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      if (stateObj.readingPaused || stateObj.stage === 'reading') {
        pointerActive = false;
        return;
      }
      if (e.pointerType === 'mouse' || pointerActive) {
        pointerActive = true;
        updatePointerHit(e.clientX, e.clientY);
      }
      if (dragging && stateObj.stage === 'finale') {
        const dx = e.clientX - lastDragX;
        const dy = e.clientY - lastDragY;
        lastDragX = e.clientX;
        lastDragY = e.clientY;
        stateObj.targetYaw = THREE.MathUtils.clamp(stateObj.targetYaw - dx * 0.0042, -MAX_ORBIT_YAW, MAX_ORBIT_YAW);
        stateObj.targetPitch = THREE.MathUtils.clamp(
          stateObj.targetPitch + dy * 0.003,
          -MAX_ORBIT_PITCH,
          MAX_ORBIT_PITCH,
        );
      } else if (e.pointerType === 'mouse' && stateObj.stage === 'finale') {
        const nx = (e.clientX / window.innerWidth - 0.5) * 2;
        const ny = (e.clientY / window.innerHeight - 0.5) * 2;
        stateObj.targetYaw = THREE.MathUtils.clamp(nx * THREE.MathUtils.degToRad(11), -MAX_ORBIT_YAW, MAX_ORBIT_YAW);
        stateObj.targetPitch = THREE.MathUtils.clamp(
          -ny * THREE.MathUtils.degToRad(6),
          -MAX_ORBIT_PITCH,
          MAX_ORBIT_PITCH,
        );
      }
    };

    const onPointerUp = () => {
      dragging = false;
      if (isMobile) pointerActive = false;
    };

    const onPointerLeave = () => {
      dragging = false;
      pointerActive = false;
    };

    window.addEventListener('pointerdown', onPointerDown, { passive: true });
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerup', onPointerUp, { passive: true });
    window.addEventListener('pointercancel', onPointerUp, { passive: true });
    document.addEventListener('pointerleave', onPointerLeave, { passive: true });

    const onResize = () => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      const asp = w / Math.max(1, h);
      const pr = isMobile ? 1 : Math.min(window.devicePixelRatio || 1, 2);
      const mobileNow = isMobile || w < 768;
      stateObj.baseCamZ = mobileNow ? 9.6 : 7.8;

      camera.aspect = asp;
      camera.updateProjectionMatrix();
      renderer.setPixelRatio(pr);
      renderer.setSize(w, h);
      if (composer && bloomPass) {
        composer.setPixelRatio(pr);
        composer.setSize(w, h);
        bloomPass.resolution.set(w, h);
      }

      particles.material.uniforms.uPixelRatio.value = pr;
      fireworks.setViewportAspect(asp);
      fireworks.setPixelRatio(pr);
      garden.setViewportAspect(asp);
      garden.setPixelRatio(pr);

      // Nếu đang tạm dừng ở chế độ đọc thư trên mobile, vẽ lại đúng 1 khung hình tĩnh để không bị đen canvas khi thanh địa chỉ Safari co giãn
      if (stateObj.readingPaused && !isContextLost) {
        renderFrame();
      }
    };
    window.addEventListener('resize', onResize);

    const animate = (now: number) => {
      if (disposed || isContextLost || stateObj.readingPaused || document.visibilityState === 'hidden') {
        rafId = 0;
        return;
      }
      rafId = requestAnimationFrame(animate);

      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;
      elapsed += dt;

      const desiredStrength = pointerActive && stateObj.stage !== 'reading' ? 1 : 0;
      pointerStrength += (desiredStrength - pointerStrength) * Math.min(1, dt * 6.5);
      pointerVel.multiplyScalar(Math.pow(0.86, dt * 60));

      const pu = particles.material.uniforms;
      pu.uTime.value = elapsed;
      pu.uPointer.value.copy(pointerWorld);
      pu.uPointerVel.value.copy(pointerVel);
      pu.uPointerStrength.value = pointerStrength;

      // Nhịp tim đập êm (lub-dub) + xoay 3D chậm khi hiển thị Trái Tim 3D cổ điển (reading trên Desktop)
      if (stateObj.stage === 'reading') {
        particles.group.rotation.y += dt * 0.34;
        if (!reducedMotion) {
          const beatPhase = (elapsed % 1.28) / 1.28;
          const lub = Math.exp(-Math.pow((beatPhase - 0.12) / 0.055, 2)) * 0.052;
          const dub = Math.exp(-Math.pow((beatPhase - 0.27) / 0.072, 2)) * 0.032;
          const desiredScale = 1 + lub + dub;
          curHeartScale += (desiredScale - curHeartScale) * Math.min(1, dt * 14);
          particles.group.scale.setScalar(curHeartScale);
        }
      } else {
        let ry = particles.group.rotation.y % (Math.PI * 2);
        if (ry > Math.PI) ry -= Math.PI * 2;
        if (ry < -Math.PI) ry += Math.PI * 2;
        particles.group.rotation.y = ry + (0 - ry) * Math.min(1, dt * 3.8);
        curHeartScale += (1 - curHeartScale) * Math.min(1, dt * 6.0);
        particles.group.scale.setScalar(curHeartScale);
      }

      // Nổi bồng bềnh cực nhẹ trên bức ảnh 3D ở Finale
      if (stateObj.stage === 'finale') {
        const floatY = 0.34 + Math.sin(elapsed * 1.1) * 0.04;
        particles.portraitMesh.position.y = floatY;
        particles.auraMesh.position.y = floatY;
      }

      const desiredYaw =
        stateObj.stage === 'finale'
          ? stateObj.targetYaw
          : Math.sin(elapsed * 0.22) * THREE.MathUtils.degToRad(5);
      const desiredPitch =
        stateObj.stage === 'finale'
          ? stateObj.targetPitch
          : Math.cos(elapsed * 0.18) * THREE.MathUtils.degToRad(2.5);

      curYaw += (desiredYaw - curYaw) * Math.min(1, dt * 4.2);
      curPitch += (desiredPitch - curPitch) * Math.min(1, dt * 4.2);

      const camRadius =
        stateObj.stage === 'reading'
          ? stateObj.baseCamZ + 1.15
          : stateObj.stage === 'finale'
            ? stateObj.baseCamZ - 0.1
            : stateObj.baseCamZ;

      camera.position.x = Math.sin(curYaw) * Math.cos(curPitch) * camRadius;
      camera.position.y = 0.28 + Math.sin(curPitch) * camRadius;
      camera.position.z = Math.cos(curYaw) * Math.cos(curPitch) * camRadius;
      camera.lookAt(lookCenter);

      butterflies.update(elapsed, dt);
      fireworks.update(elapsed, dt);
      petalsHorizon.update(elapsed, dt, stateObj.waterGlow, stateObj.stage === 'reading' ? 1 : 0);
      garden.update(elapsed, dt);
      starfield.points.rotation.y = elapsed * 0.008;

      renderFrame();
    };

    const startLoop = () => {
      if (rafId || disposed || isContextLost || stateObj.readingPaused || document.visibilityState === 'hidden') return;
      lastTime = performance.now();
      rafId = requestAnimationFrame(animate);
    };

    // Tạm dừng hoàn toàn requestAnimationFrame khi tab bị ẩn để tránh tốn pin & bị iOS WebKit kill ngầm
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        stopLoop();
      } else {
        startLoop();
      }
    };
    const onPageHide = () => stopLoop();
    const onPageShow = () => startLoop();

    // Bắt sự kiện webglcontextlost: chặn Safari crash trắng trang và chuyển sang nền trời sao CSS lung linh
    const onContextLost = (e: Event) => {
      e.preventDefault();
      isContextLost = true;
      stopLoop();
      if (stateObj.finaleTimer !== null) {
        window.clearTimeout(stateObj.finaleTimer);
        stateObj.finaleTimer = null;
      }
      renderer.domElement.style.display = 'none';
      engineRef.current = null;
      setContextLost(true);
    };

    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('pageshow', onPageShow);
    renderer.domElement.addEventListener('webglcontextlost', onContextLost, false);

    renderer.domElement.dataset.renderPaused = 'false';
    startLoop();

    return () => {
      disposed = true;
      stopLoop();
      if (stateObj.finaleTimer !== null) window.clearTimeout(stateObj.finaleTimer);

      gsap.killTweensOf(particles.material.uniforms.uMorph);
      gsap.killTweensOf(particles.material.uniforms.uScatter);
      gsap.killTweensOf(particles.material.uniforms.uParticleFade);
      gsap.killTweensOf(particles.portraitMesh.material);
      gsap.killTweensOf(particles.portraitMesh.scale);
      gsap.killTweensOf(particles.auraMesh.material.uniforms.uOpacity);
      if (bloomPass) gsap.killTweensOf(bloomPass);
      gsap.killTweensOf(bgColor);

      window.removeEventListener('resize', onResize);
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
      document.removeEventListener('pointerleave', onPointerLeave);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('pageshow', onPageShow);
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);

      skyBackdrop.dispose();
      starfield.dispose();
      particles.dispose();
      butterflies.dispose();
      fireworks.dispose();
      petalsHorizon.dispose();
      garden.dispose();

      bloomPass?.dispose();
      composer?.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
      engineRef.current = null;
    };
  }, []);

  // ───────── CHUYỂN CẢNH 3D THEO STAGE ─────────
  useEffect(() => {
    const eng = engineRef.current;
    if (!eng) return;
    eng.stage = stage;
    if (eng.finaleTimer !== null) {
      window.clearTimeout(eng.finaleTimer);
      eng.finaleTimer = null;
    }

    // Mobile Ultra-Lite: Tạm dừng hẳn WebGL khi mở Bước 1 (Thư), Bước 2 (Lời Nguyện), Bước 3 (Chốt Kèo)
    if (stage === 'reading' && eng.isMobile) {
      eng.pauseForReading();
      return;
    }
    eng.resumeFromReading();

    const setSkyTone = (topHex: string, bottomHex: string, bloomStrength: number, waterGlow: number) => {
      const top = new THREE.Color(topHex);
      const bot = new THREE.Color(bottomHex);
      gsap.killTweensOf(eng.bgColor);
      gsap.to(eng.bgColor, {
        r: top.r,
        g: top.g,
        b: top.b,
        duration: 1.2,
        ease: 'power2.out',
      });
      gsap.to(eng.skyBackdrop.mat.uniforms.uTopColor.value, {
        r: top.r,
        g: top.g,
        b: top.b,
        duration: 1.2,
        ease: 'power2.out',
      });
      gsap.to(eng.skyBackdrop.mat.uniforms.uBottomColor.value, {
        r: bot.r,
        g: bot.g,
        b: bot.b,
        duration: 1.2,
        ease: 'power2.out',
        onUpdate: () => {
          if (eng.scene.fog instanceof THREE.FogExp2) {
            eng.scene.fog.color.copy(eng.skyBackdrop.mat.uniforms.uBottomColor.value);
          }
        },
      });
      if (eng.bloomPass) {
        // Giữ threshold luôn cố định ở 1.05 để ảnh Phương tuyệt đối không bao giờ lóa trắng
        eng.bloomPass.threshold = 1.05;
        gsap.to(eng.bloomPass, { strength: bloomStrength, duration: 1.0, ease: 'power2.out' });
      }
      eng.waterGlow = waterGlow;
    };

    if (stage === 'intro') {
      eng.hidePortrait();
      eng.butterflies.setMode('free');
      eng.fireworks.setDensity('calm');
      setSkyTone('#090410', '#16071c', 0.62, 0.85);
      if (eng.currentStateIdx !== 0) eng.morphTo(0, 1.6, 0.25);
    } else if (stage === 'igniting') {
      // Biến hình 2026 → 2027 + sóng nở vườn hoa cẩm tú cầu 3D + bắn ngay loạt 3 quả pháo hoa vệt sáng đa sắc!
      eng.hidePortrait();
      eng.butterflies.setMode('free');
      eng.fireworks.setDensity('finale');
      eng.fireworks.launchImmediateTriple(false);
      eng.garden.triggerBloomWave();
      setSkyTone('#0a0412', '#190821', 0.66, 1.05);
      eng.morphTo(1, 1.8, 0.42);
    } else if (stage === 'sky2027') {
      eng.hidePortrait();
      eng.butterflies.setMode('free');
      eng.fireworks.setDensity('calm');
      setSkyTone('#090410', '#16071c', 0.62, 0.9);
      if (eng.currentStateIdx !== 1) eng.morphTo(1, 1.6, 0.28);
    } else if (stage === 'reading') {
      // Desktop: giữ nguyên 100% Trái Tim 3D đập êm & xoay mượt
      eng.hidePortrait();
      eng.butterflies.setMode('reading');
      eng.fireworks.setDensity('reading');
      setSkyTone('#090410', '#15061a', 0.58, 0.65);
      eng.targetYaw = 0;
      eng.targetPitch = 0;
      if (eng.currentStateIdx !== 2) eng.morphTo(2, 1.9, 0.32);
    } else if (stage === 'finale') {
      setSkyTone('#07030d', '#140619', 0.62, 1.0);
      eng.runFinaleSequence();
    }
  }, [stage]);

  // Phát lại toàn bộ màn hội tụ 2 giai đoạn
  useEffect(() => {
    if (replayNonce === 0) return;
    const eng = engineRef.current;
    if (!eng || eng.stage !== 'finale') return;
    eng.runFinaleSequence();
  }, [replayNonce]);

  return (
    <div
      ref={hostRef}
      className="fixed inset-0 z-0 h-[100dvh] w-full overflow-hidden touch-none"
      aria-hidden
    >
      {contextLost && (
        <div className="starry-fallback absolute inset-0 flex items-center justify-center overflow-hidden">
          <div className="starry-layer starry-layer-a" />
          <div className="starry-layer starry-layer-b" />
          <div className="starry-nebula" />
          {stage === 'finale' && (
            <img
              src="/art/phuong-particle-portrait.png"
              alt=""
              className="relative z-10 max-h-[62dvh] max-w-[78vw] object-contain drop-shadow-[0_0_32px_rgba(255,158,199,0.35)]"
            />
          )}
        </div>
      )}
    </div>
  );
});
