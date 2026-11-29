import React, { useRef, useMemo, useEffect, useCallback } from 'react';
import { ThreeEvent, useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { PieceColor, PieceType } from '../chess/types';
import { useGameStore } from '../store/gameStore';
import { mergeTransformedParts, NO_RAYCAST } from '../utils/geometryUtils';
import { detectDeviceCapabilities } from '../utils/deviceTier';

// ==================================================================================
// TRUE 3D STAUNTON WOODEN CHESS SET
// Proportions, silhouettes, collars, crowns, battlements, mitre cleft, Knight head,
// and maple/walnut satin wood PBR textures calibrated to References/white.png & black.png.
// Shared singleton geometries & materials: max 2 draw calls per active piece (wood + felt)
// with zero runtime image downloads and zero 2D billboards.
// ==================================================================================

function createWoodPRNG(seedInit: number) {
  let s = seedInit;
  return () => {
    s = (s * 9301 + 49297) % 233280;
    return s / 233280;
  };
}

function createWoodDiffuseMap(isWhite: boolean, res: number): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = res;
  canvas.height = res;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const scale = res / 1024;
  ctx.scale(scale, scale);
  const rand = createWoodPRNG(isWhite ? 313 : 719);

  // Seamless periodic base gradient across u=[0..1024] so turned Lathe seams never show
  const bgGrad = ctx.createLinearGradient(0, 0, 1024, 0);
  if (isWhite) {
    // Light natural blonde maple / boxwood matching References/white.png
    bgGrad.addColorStop(0.0, '#eac892');
    bgGrad.addColorStop(0.25, '#f0d2a0');
    bgGrad.addColorStop(0.5, '#e0ba82');
    bgGrad.addColorStop(0.75, '#ecd09b');
    bgGrad.addColorStop(1.0, '#eac892');
  } else {
    // Rich warm chestnut walnut matching References/black.png (#572d17..#713e21 + warm figure)
    bgGrad.addColorStop(0.0, '#724123');
    bgGrad.addColorStop(0.25, '#7e4928');
    bgGrad.addColorStop(0.5, '#62361b');
    bgGrad.addColorStop(0.75, '#784525');
    bgGrad.addColorStop(1.0, '#724123');
  }
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, 1024, 1024);

  // Soft vertical wood plank / figure tone variations wrapped across seam
  const bandCount = isWhite ? 9 : 16;
  for (let b = 0; b < bandCount; b++) {
    const bx = (b / bandCount) * 1024 + (rand() - 0.5) * 30;
    const bw = 38 + rand() * 75;
    const dx1 = (rand() - 0.5) * 42;
    const dx2 = (rand() - 0.5) * 42;
    const isLight = rand() > 0.45;
    if (isWhite) {
      const a = (0.06 + rand() * 0.08).toFixed(2);
      ctx.strokeStyle = isLight ? `rgba(248, 226, 188, ${a})` : `rgba(192, 136, 74, ${a})`;
    } else {
      const a = (0.18 + rand() * 0.22).toFixed(2);
      ctx.strokeStyle = isLight ? `rgba(150, 92, 52, ${a})` : `rgba(52, 24, 10, ${a})`;
    }
    ctx.lineWidth = bw;
    ctx.beginPath();
    for (const wrap of [0, -1024, 1024]) {
      const wx = bx + wrap;
      if (wx > -120 && wx < 1144) {
        ctx.moveTo(wx, 0);
        ctx.bezierCurveTo(wx + dx1, 340, wx + dx2, 680, wx, 1024);
      }
    }
    ctx.stroke();
  }

  // Flowing longitudinal grain fibers
  const darkFibers = new Path2D();
  const warmFibers = new Path2D();
  const fiberCount = isWhite ? 240 : 300;
  for (let i = 0; i < fiberCount; i++) {
    const x = rand() * 1024;
    const dx1 = (rand() - 0.5) * 36;
    const dx2 = (rand() - 0.5) * 36;
    const target = rand() > 0.34 ? darkFibers : warmFibers;
    for (const wrap of [0, -1024, 1024]) {
      const wx = x + wrap;
      if (wx > -50 && wx < 1074) {
        target.moveTo(wx, 0);
        target.bezierCurveTo(wx + dx1, 340, wx + dx2, 680, wx, 1024);
      }
    }
  }
  ctx.strokeStyle = isWhite ? 'rgba(184, 126, 66, 0.22)' : 'rgba(42, 18, 6, 0.48)';
  ctx.lineWidth = isWhite ? 1.5 : 1.9;
  ctx.stroke(darkFibers);

  ctx.strokeStyle = isWhite ? 'rgba(250, 230, 196, 0.22)' : 'rgba(156, 98, 56, 0.28)';
  ctx.lineWidth = 1.4;
  ctx.stroke(warmFibers);

  // Prominent cathedral growth figure ellipses matching turned walnut & maple figure
  ctx.strokeStyle = isWhite ? 'rgba(180, 124, 62, 0.14)' : 'rgba(38, 16, 5, 0.38)';
  ctx.lineWidth = isWhite ? 1.4 : 2.4;
  for (let c = 0; c < 6; c++) {
    const cx = 90 + rand() * 844;
    const cy = 120 + c * 155;
    const tilt = (rand() - 0.5) * 0.1;
    for (let r = 12; r <= 54; r += 10) {
      ctx.beginPath();
      ctx.ellipse(cx, cy, r * 0.62, r * 2.9, tilt, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  // Fine medullary wood pores
  const pores = new Path2D();
  for (let p = 0; p < 160; p++) {
    pores.rect(rand() * 1024, rand() * 1024, 1.3, 4.0);
  }
  ctx.fillStyle = isWhite ? 'rgba(162, 106, 50, 0.16)' : 'rgba(32, 14, 4, 0.38)';
  ctx.fill(pores);

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1, 1);
  tex.anisotropy = res >= 512 ? 4 : 2;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createWoodRoughnessMap(res: number): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const size = Math.min(256, res);
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const rand = createWoodPRNG(509);
  ctx.fillStyle = 'rgb(208, 208, 208)';
  ctx.fillRect(0, 0, size, size);

  const grain = new Path2D();
  for (let i = 0; i < 120; i++) {
    const x = rand() * size;
    const dx = (rand() - 0.5) * 14;
    for (const wrap of [0, -size, size]) {
      const wx = x + wrap;
      if (wx > -20 && wx < size + 20) {
        grain.moveTo(wx, 0);
        grain.quadraticCurveTo(wx + dx, size * 0.5, wx, size);
      }
    }
  }
  ctx.strokeStyle = 'rgba(245, 245, 245, 0.35)';
  ctx.lineWidth = 1.6;
  ctx.stroke(grain);

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createWoodBumpMap(res: number): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const size = Math.min(256, res);
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const rand = createWoodPRNG(821);
  ctx.fillStyle = '#808080';
  ctx.fillRect(0, 0, size, size);

  const dark = new Path2D();
  const light = new Path2D();
  for (let i = 0; i < 130; i++) {
    const x = rand() * size;
    const dx = (rand() - 0.5) * 12;
    const target = i % 2 === 0 ? dark : light;
    for (const wrap of [0, -size, size]) {
      const wx = x + wrap;
      if (wx > -20 && wx < size + 20) {
        target.moveTo(wx, 0);
        target.quadraticCurveTo(wx + dx, size * 0.5, wx, size);
      }
    }
  }
  ctx.strokeStyle = 'rgba(55, 55, 55, 0.30)';
  ctx.lineWidth = 1.1;
  ctx.stroke(dark);
  ctx.strokeStyle = 'rgba(195, 195, 195, 0.24)';
  ctx.lineWidth = 1.0;
  ctx.stroke(light);

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

// ==================================================================================
// SHARED PIECE MATERIALS (ONLY 2 active wood materials + 1 felt base material total)
// ==================================================================================
interface PieceMaterials {
  texRes: number;
  whiteMap: THREE.CanvasTexture | null;
  blackMap: THREE.CanvasTexture | null;
  roughMap: THREE.CanvasTexture | null;
  bumpMap: THREE.CanvasTexture | null;
  whiteLow: THREE.MeshStandardMaterial;
  blackLow: THREE.MeshStandardMaterial;
  whiteMed: THREE.MeshStandardMaterial | null;
  blackMed: THREE.MeshStandardMaterial | null;
  whiteHigh: THREE.MeshStandardMaterial | null;
  blackHigh: THREE.MeshStandardMaterial | null;
  emeraldFelt: THREE.MeshStandardMaterial;
  selectionRing: THREE.MeshBasicMaterial;
}

let cachedPieceMaterials: PieceMaterials | null = null;

function getPieceMaterials(): PieceMaterials | null {
  if (typeof document === 'undefined') return null;
  if (cachedPieceMaterials) return cachedPieceMaterials;

  const caps = detectDeviceCapabilities();
  const texRes = caps.isLowEndHardware || caps.isTouch || caps.isMobileViewport ? 256 : 512;

  const whiteMap = createWoodDiffuseMap(true, texRes);
  const blackMap = createWoodDiffuseMap(false, texRes);

  const whiteLow = new THREE.MeshStandardMaterial({
    color: '#ffffff',
    map: whiteMap || undefined,
    vertexColors: true,
    roughness: 0.36,
    metalness: 0.0,
  });

  const blackLow = new THREE.MeshStandardMaterial({
    color: '#ffffff',
    map: blackMap || undefined,
    vertexColors: true,
    roughness: 0.33,
    metalness: 0.0,
  });

  const emeraldFelt = new THREE.MeshStandardMaterial({
    color: '#143e18',
    roughness: 0.95,
    metalness: 0.0,
  });

  const selectionRing = new THREE.MeshBasicMaterial({
    color: '#d4af37',
    transparent: true,
    opacity: 0.88,
    depthWrite: false,
  });

  cachedPieceMaterials = {
    texRes,
    whiteMap,
    blackMap,
    roughMap: null,
    bumpMap: null,
    whiteLow,
    blackLow,
    whiteMed: null,
    blackMed: null,
    whiteHigh: null,
    blackHigh: null,
    emeraldFelt,
    selectionRing,
  };
  return cachedPieceMaterials;
}

function getPieceWoodMaterial(
  mats: PieceMaterials,
  color: PieceColor,
  quality: string
): THREE.MeshStandardMaterial {
  if (quality === 'low') {
    return color === 'w' ? mats.whiteLow : mats.blackLow;
  }
  if (!mats.roughMap) {
    mats.roughMap = createWoodRoughnessMap(mats.texRes);
  }
  if (quality === 'medium') {
    if (!mats.whiteMed || !mats.blackMed) {
      mats.whiteMed = new THREE.MeshStandardMaterial({
        color: '#ffffff',
        map: mats.whiteMap || undefined,
        vertexColors: true,
        roughnessMap: mats.roughMap || undefined,
        roughness: 0.42,
        metalness: 0.0,
      });
      mats.blackMed = new THREE.MeshStandardMaterial({
        color: '#ffffff',
        map: mats.blackMap || undefined,
        vertexColors: true,
        roughnessMap: mats.roughMap || undefined,
        roughness: 0.38,
        metalness: 0.0,
      });
    }
    return color === 'w' ? mats.whiteMed : mats.blackMed;
  }
  if (!mats.whiteHigh || !mats.blackHigh) {
    if (!mats.bumpMap) {
      mats.bumpMap = createWoodBumpMap(mats.texRes);
    }
    mats.whiteHigh = new THREE.MeshStandardMaterial({
      color: '#ffffff',
      map: mats.whiteMap || undefined,
      vertexColors: true,
      roughnessMap: mats.roughMap || undefined,
      bumpMap: mats.bumpMap || undefined,
      bumpScale: 0.0035,
      roughness: 0.42,
      metalness: 0.0,
    });
    mats.blackHigh = new THREE.MeshStandardMaterial({
      color: '#ffffff',
      map: mats.blackMap || undefined,
      vertexColors: true,
      roughnessMap: mats.roughMap || undefined,
      bumpMap: mats.bumpMap || undefined,
      bumpScale: 0.0045,
      roughness: 0.38,
      metalness: 0.0,
    });
  }
  return color === 'w' ? mats.whiteHigh : mats.blackHigh;
}

// ==================================================================================
// REFERENCE-CALIBRATED 3D STAUNTON PROFILE BUILDERS
// Scale calibrated cleanly to References/white.png (King D = 0.76 on 1.00 sq, H = 2.19)
// ==================================================================================

function applyLatheVertexAO(geo: THREE.BufferGeometry, aoCurve: (y: number, r: number) => number) {
  const pos = geo.getAttribute('position');
  const colors = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const r = Math.hypot(x, z);
    const ao = Math.min(1, Math.max(0.32, aoCurve(y, r)));
    colors[i * 3] = ao;
    colors[i * 3 + 1] = ao;
    colors[i * 3 + 2] = ao;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
}

function buildPawnGeo(latheSegs: number): THREE.BufferGeometry {
  const pts: THREE.Vector2[] = [
    new THREE.Vector2(0, 0),
    new THREE.Vector2(0.295, 0),
    new THREE.Vector2(0.306, 0.024),
    new THREE.Vector2(0.305, 0.058),
    new THREE.Vector2(0.296, 0.095),
    new THREE.Vector2(0.273, 0.132),
    new THREE.Vector2(0.289, 0.156),
    new THREE.Vector2(0.298, 0.188),
    new THREE.Vector2(0.295, 0.222),
    new THREE.Vector2(0.276, 0.260),
    new THREE.Vector2(0.232, 0.296),
    new THREE.Vector2(0.198, 0.334),
    new THREE.Vector2(0.194, 0.366),
    new THREE.Vector2(0.172, 0.402),
    new THREE.Vector2(0.148, 0.460),
    new THREE.Vector2(0.128, 0.540),
    new THREE.Vector2(0.112, 0.625),
    new THREE.Vector2(0.104, 0.695),
    new THREE.Vector2(0.148, 0.725),
    new THREE.Vector2(0.194, 0.752),
    new THREE.Vector2(0.185, 0.778),
    new THREE.Vector2(0.100, 0.816),
  ];
  // Smooth spherical head centered at y=0.986, radius=0.180 (top y=1.166)
  const cy = 0.986;
  const r = 0.180;
  for (let i = 0; i <= 16; i++) {
    const a = -0.98 + (i / 16) * (Math.PI / 2 + 0.98);
    pts.push(new THREE.Vector2(Math.max(0, r * Math.cos(a)), cy + r * Math.sin(a)));
  }
  pts.push(new THREE.Vector2(0, cy + r));

  const lathe = new THREE.LatheGeometry(pts, latheSegs);
  lathe.computeVertexNormals();
  applyLatheVertexAO(lathe, (y, rad) => {
    // Soft underside crease darkening at cove groove & collar neck
    if (y > 0.12 && y < 0.15 && rad < 0.282) return 0.84;
    if (y > 0.80 && y < 0.84 && rad < 0.125) return 0.80;
    return 1.0;
  });
  const merged = mergeTransformedParts([{ geo: lathe }]);
  lathe.dispose();
  return merged;
}

function buildRookGeo(isCompact: boolean): THREE.BufferGeometry {
  // Smooth lathed Rook tower + hollow inner parapet cup (no masonry brick lines per reference)
  const pts: THREE.Vector2[] = [
    new THREE.Vector2(0, 0),
    new THREE.Vector2(0.340, 0),
    new THREE.Vector2(0.349, 0.032),
    new THREE.Vector2(0.345, 0.072),
    new THREE.Vector2(0.335, 0.114),
    new THREE.Vector2(0.310, 0.154),
    new THREE.Vector2(0.330, 0.194),
    new THREE.Vector2(0.334, 0.236),
    new THREE.Vector2(0.312, 0.282),
    new THREE.Vector2(0.270, 0.328),
    new THREE.Vector2(0.244, 0.368),
    new THREE.Vector2(0.238, 0.402),
    new THREE.Vector2(0.224, 0.432),
    new THREE.Vector2(0.240, 0.456),
    new THREE.Vector2(0.214, 0.488),
    new THREE.Vector2(0.200, 0.560),
    new THREE.Vector2(0.186, 0.665),
    new THREE.Vector2(0.172, 0.785),
    new THREE.Vector2(0.162, 0.905),
    new THREE.Vector2(0.178, 0.968),
    new THREE.Vector2(0.215, 1.028),
    new THREE.Vector2(0.231, 1.064),
    new THREE.Vector2(0.220, 1.092),
    new THREE.Vector2(0.237, 1.135),
    new THREE.Vector2(0.237, 1.198),
    new THREE.Vector2(0.158, 1.198),
    new THREE.Vector2(0.154, 1.132),
    new THREE.Vector2(0, 1.130),
  ];

  // Radial count divisible by 6 ensures clean 6-merlon crenellation alignment
  const rookSegs = isCompact ? 24 : 36;
  const lathe = new THREE.LatheGeometry(pts, rookSegs);
  lathe.computeVertexNormals();
  applyLatheVertexAO(lathe, (y, rad) => {
    if (y >= 1.125 && rad < 0.166) return 0.60; // Recessed turret well shadow
    if (y > 0.14 && y < 0.17 && rad < 0.316) return 0.86;
    if (y > 1.07 && y < 1.11 && rad < 0.225) return 0.85;
    return 1.0;
  });

  // 6 curved radial rectangular merlons extruded cleanly around turret lip (y=1.196..1.306)
  const innerR = 0.158;
  const outerR = 0.237;
  const arcHalf = (36 * Math.PI) / 180 / 2;
  const merlonShape = new THREE.Shape();
  merlonShape.absarc(0, 0, outerR, -arcHalf, arcHalf, false);
  merlonShape.absarc(0, 0, innerR, arcHalf, -arcHalf, true);
  merlonShape.closePath();

  const merlonGeo = new THREE.ExtrudeGeometry(merlonShape, {
    depth: 0.106,
    curveSegments: isCompact ? 4 : 6,
    bevelEnabled: true,
    bevelThickness: 0.004,
    bevelSize: 0.003,
    bevelSegments: 1,
  });
  // Rotate from XY+Z extrude to stand along +Y and align radially
  merlonGeo.rotateX(-Math.PI / 2);
  merlonGeo.computeVertexNormals();

  // Assign cylindrical-like UV across merlons so wood grain wraps uniformly vertically
  const mPos = merlonGeo.getAttribute('position');
  const mUv = new Float32Array(mPos.count * 2);
  for (let i = 0; i < mPos.count; i++) {
    const x = mPos.getX(i);
    const y = mPos.getY(i);
    const z = mPos.getZ(i);
    mUv[i * 2] = (Math.atan2(x, z) + Math.PI) / (Math.PI * 2);
    mUv[i * 2 + 1] = (1.196 + y) / 1.31;
  }
  merlonGeo.setAttribute('uv', new THREE.BufferAttribute(mUv, 2));

  const parts: Parameters<typeof mergeTransformedParts>[0] = [{ geo: lathe }];
  for (let i = 0; i < 6; i++) {
    // 0° centered merlon puts 3 merlons + 2 crisp cutouts clearly visible from front view
    const a = (i * Math.PI) / 3 + Math.PI / 2;
    parts.push({ geo: merlonGeo, pos: [0, 1.196, 0], rot: [0, a, 0], ao: 0.98 });
  }

  const merged = mergeTransformedParts(parts);
  lathe.dispose();
  merlonGeo.dispose();
  return merged;
}

function buildBishopGeo(latheSegs: number, isCompact: boolean): THREE.BufferGeometry {
  // Lower turned base + slender waist + projecting collar up to y=1.072
  const basePts: THREE.Vector2[] = [
    new THREE.Vector2(0, 0),
    new THREE.Vector2(0.338, 0),
    new THREE.Vector2(0.346, 0.036),
    new THREE.Vector2(0.338, 0.075),
    new THREE.Vector2(0.326, 0.115),
    new THREE.Vector2(0.298, 0.155),
    new THREE.Vector2(0.322, 0.195),
    new THREE.Vector2(0.320, 0.245),
    new THREE.Vector2(0.285, 0.292),
    new THREE.Vector2(0.232, 0.340),
    new THREE.Vector2(0.218, 0.375),
    new THREE.Vector2(0.218, 0.425),
    new THREE.Vector2(0.180, 0.480),
    new THREE.Vector2(0.154, 0.560),
    new THREE.Vector2(0.136, 0.660),
    new THREE.Vector2(0.122, 0.770),
    new THREE.Vector2(0.120, 0.865),
    new THREE.Vector2(0.185, 0.905),
    new THREE.Vector2(0.223, 0.945),
    new THREE.Vector2(0.195, 0.988),
    new THREE.Vector2(0.145, 1.032),
    new THREE.Vector2(0.130, 1.072),
    new THREE.Vector2(0, 1.072),
  ];
  const baseLathe = new THREE.LatheGeometry(basePts, latheSegs);
  baseLathe.computeVertexNormals();
  applyLatheVertexAO(baseLathe, (y, rad) => {
    if (y > 0.14 && y < 0.17 && rad < 0.305) return 0.86;
    if (y > 0.86 && y < 0.90 && rad < 0.14) return 0.82;
    return 1.0;
  });

  // Smooth closed ovoid Mitre Dome (y=1.072..1.522), then sliced cleanly along diagonal plane
  // to create a razor-crisp, sawtooth-free 3D physical V/slot cleft into real wood!
  const uSegs = isCompact ? 28 : 40;
  const vSteps = isCompact ? 16 : 22;
  const ovoidPts: THREE.Vector2[] = [new THREE.Vector2(0, 1.072)];
  for (let vi = 0; vi <= vSteps; vi++) {
    const t = vi / vSteps;
    const y = 1.072 + t * 0.450;
    const r =
      t < 0.48
        ? 0.130 + 0.055 * Math.sin((t / 0.48) * (Math.PI / 2))
        : 0.185 * Math.cos(((t - 0.48) / 0.52) * (Math.PI * 0.415));
    ovoidPts.push(new THREE.Vector2(Math.max(0.048, r), y));
  }
  ovoidPts.push(new THREE.Vector2(0, 1.522));

  const rawMitre = new THREE.LatheGeometry(ovoidPts, uSegs);
  rawMitre.computeVertexNormals();
  const nonIdxMitre = rawMitre.index ? rawMitre.toNonIndexed() : rawMitre;

  const rPos = nonIdxMitre.getAttribute('position');
  const rNorm = nonIdxMitre.getAttribute('normal');
  const rUv = nonIdxMitre.getAttribute('uv');

  // Transform ovoid triangles into tilted cleft space (py = perp to slot, pz = outward depth of slot)
  const pivotY = 1.32;
  const cleftYaw = 0.62; // Face front-right (+35 deg) so cleft reads clearly from White, Black, & 3/4 angles
  const cleftTilt = 0.84; // ~48 deg diagonal mitre cut angle
  const cosYaw = Math.cos(-cleftYaw);
  const sinYaw = Math.sin(-cleftYaw);
  const cosTilt = Math.cos(cleftTilt);
  const sinTilt = Math.sin(cleftTilt);

  interface ClipV {
    p: [number, number, number];
    n: [number, number, number];
    uv: [number, number];
  }

  const toCleft = (vx: number, vy: number, vz: number): [number, number, number] => {
    const dy = vy - pivotY;
    const x1 = vx * cosYaw + vz * sinYaw;
    const z1 = -vx * sinYaw + vz * cosYaw;
    const py = dy * cosTilt - z1 * sinTilt;
    const pz = dy * sinTilt + z1 * cosTilt;
    return [x1, py, pz];
  };
  const toCleftDir = (nx: number, ny: number, nz: number): [number, number, number] => {
    const x1 = nx * cosYaw + nz * sinYaw;
    const z1 = -nx * sinYaw + nz * cosYaw;
    const py = ny * cosTilt - z1 * sinTilt;
    const pz = ny * sinTilt + z1 * cosTilt;
    return [x1, py, pz];
  };
  const fromCleft = (px: number, py: number, pz: number): [number, number, number] => {
    const dy = py * cosTilt + pz * sinTilt;
    const z1 = -py * sinTilt + pz * cosTilt;
    const vx = px * cosYaw - z1 * sinYaw;
    const vz = px * sinYaw + z1 * cosYaw;
    return [vx, dy + pivotY, vz];
  };
  const fromCleftDir = (nx: number, ny: number, nz: number): [number, number, number] => {
    const dy = ny * cosTilt + nz * sinTilt;
    const z1 = -ny * sinTilt + nz * cosTilt;
    const vx = nx * cosYaw - z1 * sinYaw;
    const vz = nx * sinYaw + z1 * cosYaw;
    return [vx, dy, vz];
  };

  const clipPolyPlane = (poly: ClipV[], fnDist: (v: ClipV) => number): ClipV[] => {
    if (poly.length < 3) return [];
    const out: ClipV[] = [];
    for (let i = 0; i < poly.length; i++) {
      const cur = poly[i];
      const nxt = poly[(i + 1) % poly.length];
      const d0 = fnDist(cur);
      const d1 = fnDist(nxt);
      const in0 = d0 >= -1e-6;
      const in1 = d1 >= -1e-6;
      if (in0) out.push(cur);
      if ((in0 && !in1) || (!in0 && in1)) {
        const denom = d0 - d1;
        const t = Math.abs(denom) < 1e-12 ? 0.5 : Math.max(0, Math.min(1, d0 / denom));
        const lerp = (a: number, b: number) => a + (b - a) * t;
        const nx = lerp(cur.n[0], nxt.n[0]);
        const ny = lerp(cur.n[1], nxt.n[1]);
        const nz = lerp(cur.n[2], nxt.n[2]);
        const nl = Math.hypot(nx, ny, nz) || 1;
        out.push({
          p: [lerp(cur.p[0], nxt.p[0]), lerp(cur.p[1], nxt.p[1]), lerp(cur.p[2], nxt.p[2])],
          n: [nx / nl, ny / nl, nz / nl],
          uv: [lerp(cur.uv[0], nxt.uv[0]), lerp(cur.uv[1], nxt.uv[1])],
        });
      }
    }
    return out;
  };

  const halfSlotW = 0.022;
  const zBack = -0.022;
  const outPos: number[] = [];
  const outNorm: number[] = [];
  const outUv: number[] = [];
  const outCol: number[] = [];

  const pushTri = (
    a: [number, number, number],
    b: [number, number, number],
    c: [number, number, number],
    na: [number, number, number],
    nb: [number, number, number],
    nc: [number, number, number],
    uva: [number, number],
    uvb: [number, number],
    uvc: [number, number],
    ao: number
  ) => {
    const worldA = fromCleft(a[0], a[1], a[2]);
    const worldB = fromCleft(b[0], b[1], b[2]);
    const worldC = fromCleft(c[0], c[1], c[2]);
    const wNA = fromCleftDir(na[0], na[1], na[2]);
    const wNB = fromCleftDir(nb[0], nb[1], nb[2]);
    const wNC = fromCleftDir(nc[0], nc[1], nc[2]);
    outPos.push(...worldA, ...worldB, ...worldC);
    outNorm.push(...wNA, ...wNB, ...wNC);
    outUv.push(...uva, ...uvb, ...uvc);
    outCol.push(ao, ao, ao, ao, ao, ao, ao, ao, ao);
  };

  const pushFlatCleftTri = (
    a: [number, number, number],
    b: [number, number, number],
    c: [number, number, number],
    targetN: [number, number, number],
    ao: number
  ) => {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    const cx = uy * vz - uz * vy;
    const cy = uz * vx - ux * vz;
    const cz = ux * vy - uy * vx;
    if (Math.hypot(cx, cy, cz) < 1e-10) return;
    const dot = cx * targetN[0] + cy * targetN[1] + cz * targetN[2];
    const p1 = dot >= 0 ? b : c;
    const p2 = dot >= 0 ? c : b;
    pushTri(a, p1, p2, targetN, targetN, targetN, [0.5, 0.8], [0.52, 0.8], [0.5, 0.82], ao);
  };

  const roofEdges: Array<[[number, number, number], [number, number, number]]> = [];
  const floorEdges: Array<[[number, number, number], [number, number, number]]> = [];
  const backEdges: Array<[[number, number, number], [number, number, number]]> = [];

  for (let i = 0; i < rPos.count; i += 3) {
    const tri: ClipV[] = [0, 1, 2].map((k) => ({
      p: toCleft(rPos.getX(i + k), rPos.getY(i + k), rPos.getZ(i + k)),
      n: toCleftDir(rNorm.getX(i + k), rNorm.getY(i + k), rNorm.getZ(i + k)),
      uv: [rUv.getX(i + k), rUv.getY(i + k)],
    }));

    const emitPoly = (poly: ClipV[]) => {
      for (let k = 1; k + 1 < poly.length; k++) {
        pushTri(poly[0].p, poly[k].p, poly[k + 1].p, poly[0].n, poly[k].n, poly[k + 1].n, poly[0].uv, poly[k].uv, poly[k + 1].uv, 1.0);
      }
    };

    // 1. Upper lobe (py >= +halfSlotW)
    const upper = clipPolyPlane(tri, (v) => v.p[1] - halfSlotW);
    emitPoly(upper);
    for (let k = 0; k < upper.length; k++) {
      const a = upper[k].p;
      const b = upper[(k + 1) % upper.length].p;
      if (Math.abs(a[1] - halfSlotW) < 1e-4 && Math.abs(b[1] - halfSlotW) < 1e-4 && (a[2] > zBack || b[2] > zBack)) {
        const seg = clipPolyPlane(
          [{ p: a, n: [0, -1, 0], uv: [0, 0] }, { p: b, n: [0, -1, 0], uv: [0, 0] }, { p: [0, halfSlotW, zBack], n: [0, -1, 0], uv: [0, 0] }],
          (v) => v.p[2] - zBack
        );
        for (let s = 0; s < seg.length; s++) {
          const sa = seg[s].p, sb = seg[(s + 1) % seg.length].p;
          if (Math.abs(sa[2] - zBack) > 1e-5 || Math.abs(sb[2] - zBack) > 1e-5) {
            roofEdges.push([sa, sb]);
          }
        }
      }
    }

    // 2. Lower lobe (py <= -halfSlotW)
    const lower = clipPolyPlane(tri, (v) => -halfSlotW - v.p[1]);
    emitPoly(lower);
    for (let k = 0; k < lower.length; k++) {
      const a = lower[k].p;
      const b = lower[(k + 1) % lower.length].p;
      if (Math.abs(a[1] + halfSlotW) < 1e-4 && Math.abs(b[1] + halfSlotW) < 1e-4 && (a[2] > zBack || b[2] > zBack)) {
        const seg = clipPolyPlane(
          [{ p: a, n: [0, 1, 0], uv: [0, 0] }, { p: b, n: [0, 1, 0], uv: [0, 0] }, { p: [0, -halfSlotW, zBack], n: [0, 1, 0], uv: [0, 0] }],
          (v) => v.p[2] - zBack
        );
        for (let s = 0; s < seg.length; s++) {
          const sa = seg[s].p, sb = seg[(s + 1) % seg.length].p;
          if (Math.abs(sa[2] - zBack) > 1e-5 || Math.abs(sb[2] - zBack) > 1e-5) {
            floorEdges.push([sa, sb]);
          }
        }
      }
    }

    // 3. Back spine behind zBack inside [-halfSlotW..+halfSlotW]
    let mid = clipPolyPlane(tri, (v) => halfSlotW - v.p[1]);
    mid = clipPolyPlane(mid, (v) => v.p[1] + halfSlotW);
    mid = clipPolyPlane(mid, (v) => zBack - v.p[2]);
    emitPoly(mid);
    for (let k = 0; k < mid.length; k++) {
      const a = mid[k].p;
      const b = mid[(k + 1) % mid.length].p;
      if (Math.abs(a[2] - zBack) < 1e-4 && Math.abs(b[2] - zBack) < 1e-4) {
        backEdges.push([a, b]);
      }
    }
  }

  // Cap crisp planar inner walls of the Bishop mitre cleft with recessed dark wood AO
  const roofCenter: [number, number, number] = [0, halfSlotW, zBack];
  for (const [a, b] of roofEdges) {
    pushFlatCleftTri(roofCenter, a, b, [0, -1, 0], 0.44);
  }
  const floorCenter: [number, number, number] = [0, -halfSlotW, zBack];
  for (const [a, b] of floorEdges) {
    pushFlatCleftTri(floorCenter, a, b, [0, 1, 0], 0.46);
  }
  const backCenter: [number, number, number] = [0, 0, zBack];
  for (const [a, b] of backEdges) {
    pushFlatCleftTri(backCenter, a, b, [0, 0, 1], 0.36);
  }
  // Close top/bottom spans on back inner wall between left & right roof/floor intercepts
  const roofX = roofEdges.flatMap(([a, b]) => [a, b]).filter((p) => Math.abs(p[2] - zBack) < 1e-3);
  if (roofX.length >= 2) {
    roofX.sort((p, q) => p[0] - q[0]);
    pushFlatCleftTri(backCenter, roofX[0], roofX[roofX.length - 1], [0, 0, 1], 0.36);
  }
  const floorX = floorEdges.flatMap(([a, b]) => [a, b]).filter((p) => Math.abs(p[2] - zBack) < 1e-3);
  if (floorX.length >= 2) {
    floorX.sort((p, q) => p[0] - q[0]);
    pushFlatCleftTri(backCenter, floorX[floorX.length - 1], floorX[0], [0, 0, 1], 0.36);
  }

  const mitreGeo = new THREE.BufferGeometry();
  mitreGeo.setAttribute('position', new THREE.Float32BufferAttribute(outPos, 3));
  mitreGeo.setAttribute('normal', new THREE.Float32BufferAttribute(outNorm, 3));
  mitreGeo.setAttribute('uv', new THREE.Float32BufferAttribute(outUv, 2));
  mitreGeo.setAttribute('color', new THREE.Float32BufferAttribute(outCol, 3));

  rawMitre.dispose();
  if (nonIdxMitre !== rawMitre) nonIdxMitre.dispose();

  // Finial collar & orb knob (top at y=1.638)
  const finialPts: THREE.Vector2[] = [
    new THREE.Vector2(0, 1.516),
    new THREE.Vector2(0.056, 1.516),
    new THREE.Vector2(0.068, 1.535),
    new THREE.Vector2(0.046, 1.546),
  ];
  const fcy = 1.584;
  const fr = 0.056;
  for (let i = 0; i <= 10; i++) {
    const a = -0.82 + (i / 10) * (Math.PI / 2 + 0.82);
    finialPts.push(new THREE.Vector2(Math.max(0, fr * Math.cos(a)), fcy + fr * Math.sin(a)));
  }
  finialPts.push(new THREE.Vector2(0, fcy + fr));
  const finialLathe = new THREE.LatheGeometry(finialPts, Math.max(14, Math.floor(latheSegs * 0.75)));
  finialLathe.computeVertexNormals();

  const merged = mergeTransformedParts([
    { geo: baseLathe },
    { geo: mitreGeo },
    { geo: finialLathe },
  ]);
  baseLathe.dispose();
  mitreGeo.dispose();
  finialLathe.dispose();
  return merged;
}

function buildQueenGeo(latheSegs: number, isCompact: boolean): THREE.BufferGeometry {
  // Stepped base + sleek stem + cushion collar up to y=1.410
  const basePts: THREE.Vector2[] = [
    new THREE.Vector2(0, 0),
    new THREE.Vector2(0.368, 0),
    new THREE.Vector2(0.376, 0.044),
    new THREE.Vector2(0.366, 0.095),
    new THREE.Vector2(0.336, 0.155),
    new THREE.Vector2(0.362, 0.212),
    new THREE.Vector2(0.358, 0.270),
    new THREE.Vector2(0.312, 0.326),
    new THREE.Vector2(0.256, 0.392),
    new THREE.Vector2(0.244, 0.435),
    new THREE.Vector2(0.246, 0.485),
    new THREE.Vector2(0.205, 0.560),
    new THREE.Vector2(0.175, 0.675),
    new THREE.Vector2(0.154, 0.820),
    new THREE.Vector2(0.140, 0.960),
    new THREE.Vector2(0.136, 1.075),
    new THREE.Vector2(0.175, 1.125),
    new THREE.Vector2(0.257, 1.188),
    new THREE.Vector2(0.242, 1.246),
    new THREE.Vector2(0.156, 1.305),
    new THREE.Vector2(0.171, 1.365),
    new THREE.Vector2(0.156, 1.405),
    new THREE.Vector2(0, 1.405),
  ];
  const baseLathe = new THREE.LatheGeometry(basePts, latheSegs);
  baseLathe.computeVertexNormals();
  applyLatheVertexAO(baseLathe, (y, rad) => {
    if (y > 0.14 && y < 0.17 && rad < 0.344) return 0.86;
    if (y > 1.28 && y < 1.33 && rad < 0.172) return 0.82;
    return 1.0;
  });

  // Seamless 8-point scalloped wooden coronet cup (no spikes or helical ribbons)
  const qSegs = isCompact ? 32 : 48; // 8 * 4 or 8 * 6 -> vertices align cleanly with all 8 scallops
  const vRows = isCompact ? 12 : 16;
  const cupPts: Array<{ r: number; y: number; ampY: number; ampR: number; ao: number }> = [];
  for (let i = 0; i <= 7; i++) {
    const t = i / 7;
    const y = 1.402 + t * 0.305;
    const r = 0.156 + 0.090 * Math.pow(t, 0.78);
    cupPts.push({ r, y, ampY: t > 0.45 ? (t - 0.45) * 0.062 : 0, ampR: t > 0.55 ? (t - 0.55) * 0.016 : 0, ao: 1.0 });
  }
  // Curved lip down into recessed interior dome seat
  cupPts.push({ r: 0.236, y: 1.712, ampY: 0.032, ampR: 0.008, ao: 0.98 });
  cupPts.push({ r: 0.214, y: 1.690, ampY: 0.022, ampR: 0.004, ao: 0.88 });
  cupPts.push({ r: 0.185, y: 1.655, ampY: 0.006, ampR: 0.0, ao: 0.72 });
  cupPts.push({ r: 0.155, y: 1.648, ampY: 0.0, ampR: 0.0, ao: 0.74 });
  // Ensure array length >= vRows? Use cupPts directly cleanly!
  const rowCount = cupPts.length;
  const cPos: number[] = [];
  const cUv: number[] = [];
  const cCol: number[] = [];
  const cIdx: number[] = [];

  for (let ri = 0; ri < rowCount; ri++) {
    const pt = cupPts[ri];
    for (let ui = 0; ui <= qSegs; ui++) {
      const u = ui / qSegs;
      const theta = u * Math.PI * 2;
      const wave = Math.cos(8 * theta);
      const rad = pt.r + wave * pt.ampR;
      const yy = pt.y + wave * pt.ampY;
      cPos.push(Math.sin(theta) * rad, yy, Math.cos(theta) * rad);
      cUv.push(u, 0.72 + (ri / rowCount) * 0.18);
      const ao = Math.min(1, pt.ao - (wave < 0 && pt.ampY > 0.015 ? 0.05 : 0));
      cCol.push(ao, ao, ao);
    }
  }
  const stride = qSegs + 1;
  for (let ri = 0; ri < rowCount - 1; ri++) {
    for (let ui = 0; ui < qSegs; ui++) {
      const a = ri * stride + ui;
      const b = a + stride;
      const c = a + 1;
      const d = b + 1;
      cIdx.push(a, c, b);
      cIdx.push(c, d, b);
    }
  }
  const cupGeo = new THREE.BufferGeometry();
  cupGeo.setAttribute('position', new THREE.Float32BufferAttribute(cPos, 3));
  cupGeo.setAttribute('uv', new THREE.Float32BufferAttribute(cUv, 2));
  cupGeo.setAttribute('color', new THREE.Float32BufferAttribute(cCol, 3));
  cupGeo.setIndex(cIdx);
  cupGeo.computeVertexNormals();
  void vRows;

  // Inner rounded dome + small neck ring + smooth orb finial (top y=1.923)
  const domePts: THREE.Vector2[] = [
    new THREE.Vector2(0, 1.648),
    new THREE.Vector2(0.156, 1.648),
    new THREE.Vector2(0.146, 1.715),
    new THREE.Vector2(0.116, 1.768),
    new THREE.Vector2(0.068, 1.798),
    new THREE.Vector2(0.056, 1.812),
  ];
  const fcy = 1.864;
  const fr = 0.060;
  for (let i = 0; i <= 10; i++) {
    const a = -0.80 + (i / 10) * (Math.PI / 2 + 0.80);
    domePts.push(new THREE.Vector2(Math.max(0, fr * Math.cos(a)), fcy + fr * Math.sin(a)));
  }
  domePts.push(new THREE.Vector2(0, fcy + fr));
  const domeLathe = new THREE.LatheGeometry(domePts, Math.max(18, Math.floor(latheSegs * 0.85)));
  domeLathe.computeVertexNormals();

  const merged = mergeTransformedParts([
    { geo: baseLathe },
    { geo: cupGeo },
    { geo: domeLathe },
  ]);
  baseLathe.dispose();
  cupGeo.dispose();
  domeLathe.dispose();
  return merged;
}

function buildKingGeo(latheSegs: number, isCompact: boolean): THREE.BufferGeometry {
  // Complete turned King column, wide collar, conical crown, dome, and finial seat (y=0..1.855)
  const pts: THREE.Vector2[] = [
    new THREE.Vector2(0, 0),
    new THREE.Vector2(0.370, 0),
    new THREE.Vector2(0.380, 0.048),
    new THREE.Vector2(0.374, 0.105),
    new THREE.Vector2(0.345, 0.172),
    new THREE.Vector2(0.375, 0.232),
    new THREE.Vector2(0.369, 0.296),
    new THREE.Vector2(0.314, 0.365),
    new THREE.Vector2(0.258, 0.432),
    new THREE.Vector2(0.264, 0.482),
    new THREE.Vector2(0.220, 0.545),
    new THREE.Vector2(0.184, 0.660),
    new THREE.Vector2(0.160, 0.800),
    new THREE.Vector2(0.146, 0.960),
    new THREE.Vector2(0.150, 1.130),
    new THREE.Vector2(0.205, 1.185),
    new THREE.Vector2(0.268, 1.238),
    new THREE.Vector2(0.242, 1.298),
    new THREE.Vector2(0.174, 1.355),
    new THREE.Vector2(0.192, 1.402),
    new THREE.Vector2(0.178, 1.448),
    new THREE.Vector2(0.214, 1.560),
    new THREE.Vector2(0.238, 1.662),
    new THREE.Vector2(0.250, 1.735),
    new THREE.Vector2(0.242, 1.772),
    new THREE.Vector2(0.196, 1.805),
    new THREE.Vector2(0.112, 1.832),
    new THREE.Vector2(0.088, 1.855),
    new THREE.Vector2(0.100, 1.874),
    new THREE.Vector2(0.068, 1.894),
    new THREE.Vector2(0, 1.894),
  ];

  const lathe = new THREE.LatheGeometry(pts, latheSegs);
  lathe.computeVertexNormals();
  applyLatheVertexAO(lathe, (y, rad) => {
    if (y > 0.15 && y < 0.185 && rad < 0.352) return 0.86;
    if (y > 1.33 && y < 1.38 && rad < 0.185) return 0.82;
    return 1.0;
  });

  // Authentic Cross Pattée (curved flaring cross arms matching References/white.png & black.png)
  // Centered around (0, 0) cleanly so bottom merges into collar at y=1.886 and top ends at y=2.125
  const crossShape = new THREE.Shape();
  crossShape.moveTo(-0.042, -0.105);
  crossShape.quadraticCurveTo(-0.028, -0.028, -0.108, -0.046);
  crossShape.quadraticCurveTo(-0.118, 0.0, -0.108, 0.046);
  crossShape.quadraticCurveTo(-0.028, 0.028, -0.042, 0.105);
  crossShape.quadraticCurveTo(0.0, 0.114, 0.042, 0.105);
  crossShape.quadraticCurveTo(0.028, 0.028, 0.108, 0.046);
  crossShape.quadraticCurveTo(0.118, 0.0, 0.108, -0.046);
  crossShape.quadraticCurveTo(0.028, -0.028, 0.042, -0.105);
  crossShape.closePath();

  const crossGeo = new THREE.ExtrudeGeometry(crossShape, {
    depth: 0.048,
    curveSegments: isCompact ? 5 : 8,
    bevelEnabled: true,
    bevelThickness: 0.008,
    bevelSize: 0.007,
    bevelSegments: isCompact ? 1 : 2,
  });
  crossGeo.translate(0, 0, -0.024);
  crossGeo.computeVertexNormals();

  // Planar-cylindrical UVs for cross so grain flows cleanly upward
  const cPos = crossGeo.getAttribute('position');
  const cUv = new Float32Array(cPos.count * 2);
  for (let i = 0; i < cPos.count; i++) {
    cUv[i * 2] = 0.5 + cPos.getX(i) * 1.4;
    cUv[i * 2 + 1] = 0.88 + cPos.getY(i) * 0.45;
  }
  crossGeo.setAttribute('uv', new THREE.BufferAttribute(cUv, 2));

  // Small finial ball atop Cross Pattée (matching white.png & black.png top sphere at y=2.15..2.19)
  const orbGeo = new THREE.SphereGeometry(0.042, isCompact ? 10 : 14, isCompact ? 8 : 10);

  const merged = mergeTransformedParts([
    { geo: lathe },
    { geo: crossGeo, pos: [0, 1.992, 0] },
    { geo: orbGeo, pos: [0, 2.144, 0] },
  ]);
  lathe.dispose();
  crossGeo.dispose();
  orbGeo.dispose();
  return merged;
}

function buildKnightGeo(latheSegs: number, isCompact: boolean): THREE.BufferGeometry {
  // Turned Staunton turntable pedestal base (y=0..0.368) matching all other pieces
  const basePts: THREE.Vector2[] = [
    new THREE.Vector2(0, 0),
    new THREE.Vector2(0.348, 0),
    new THREE.Vector2(0.357, 0.042),
    new THREE.Vector2(0.342, 0.104),
    new THREE.Vector2(0.308, 0.162),
    new THREE.Vector2(0.338, 0.215),
    new THREE.Vector2(0.324, 0.270),
    new THREE.Vector2(0.285, 0.312),
    new THREE.Vector2(0.248, 0.348),
    new THREE.Vector2(0.232, 0.368),
    new THREE.Vector2(0, 0.368),
  ];
  const baseLathe = new THREE.LatheGeometry(basePts, latheSegs);
  baseLathe.computeVertexNormals();
  applyLatheVertexAO(baseLathe, (y, rad) => {
    if (y > 0.14 && y < 0.175 && rad < 0.316) return 0.85;
    return 1.0;
  });

  // Helper: smooth piecewise-linear Catmull interpolation across anatomical cross-section stations
  const sampleStations = <T extends number[]>(stations: T[], t: number): number[] => {
    const scaled = Math.max(0, Math.min(1, t)) * (stations.length - 1);
    const i0 = Math.min(stations.length - 2, Math.floor(scaled));
    const f = scaled - i0;
    const s = f * f * (3 - 2 * f); // Hermite smoothstep for seamless organic curvature
    return stations[i0].map((v, k) => v + (stations[i0 + 1][k] - v) * s);
  };

  const uSegs = isCompact ? 24 : 32;

  // 1. Arched Sculpted Neck & Chest Loft (y=0.362..1.410) with deep front throat hollow & carved dorsal mane grooves
  // Columns: [y, cz, rx, rzFront, rzBack, dorsalPinch, maneDepth]
  const neckStations: Array<[number, number, number, number, number, number, number]> = [
    [0.362, 0.000, 0.232, 0.232, 0.232, 0.00, 0.000],
    [0.520, 0.022, 0.200, 0.272, 0.240, 0.16, 0.005],
    [0.700, -0.045, 0.168, 0.180, 0.275, 0.34, 0.010],
    [0.880, -0.095, 0.150, 0.145, 0.260, 0.46, 0.012],
    [1.060, -0.075, 0.144, 0.180, 0.240, 0.48, 0.012],
    [1.240, -0.050, 0.132, 0.182, 0.185, 0.40, 0.009],
    [1.360, -0.045, 0.085, 0.115, 0.110, 0.28, 0.004],
    [1.400, -0.045, 0.036, 0.045, 0.045, 0.10, 0.000],
    [1.412, -0.045, 0.000, 0.000, 0.000, 0.00, 0.000],
  ];
  const neckRows = isCompact ? 16 : 22;
  const nPos: number[] = [];
  const nUv: number[] = [];
  const nCol: number[] = [];
  const nIdx: number[] = [];

  for (let vi = 0; vi <= neckRows; vi++) {
    const v = vi / neckRows;
    const [y, cz, rx, rzF, rzB, pinch, maneD] = sampleStations(neckStations, v);
    for (let ui = 0; ui <= uSegs; ui++) {
      const u = ui / uSegs;
      const theta = u * Math.PI * 2;
      const sinT = Math.sin(theta);
      const cosT = Math.cos(theta);

      let px = sinT * rx;
      let pzOff = cosT >= 0 ? cosT * rzF : cosT * rzB;
      let ao = 1.0;

      if (cosT < 0) {
        // Taper back neck smoothly toward sculpted dorsal horse mane crest
        const backAmt = -cosT;
        px *= 1 - pinch * Math.pow(backAmt, 1.45);
        // Carve 3 sleek vertical curved mane flutes directly into neck flank vertices
        const absAngleFromBack = Math.abs(Math.abs(theta - Math.PI));
        if (absAngleFromBack > 0.12 && absAngleFromBack < 1.05 && maneD > 0) {
          const fluteWave = Math.pow(Math.max(0, Math.sin(((absAngleFromBack - 0.12) / 0.93) * Math.PI * 3)), 1.8);
          const env = Math.sin(((absAngleFromBack - 0.12) / 0.93) * Math.PI);
          const cut = maneD * fluteWave * env;
          px *= 1 - cut * 2.2;
          pzOff *= 1 - cut * 1.4;
          ao -= 0.42 * fluteWave * env;
        }
      }

      nPos.push(px, y, cz + pzOff);
      nUv.push(u, y / 1.52);
      nCol.push(ao, ao, ao);
    }
  }
  const nStride = uSegs + 1;
  for (let vi = 0; vi < neckRows; vi++) {
    for (let ui = 0; ui < uSegs; ui++) {
      const a = vi * nStride + ui;
      const b = a + nStride;
      const c = a + 1;
      const d = b + 1;
      nIdx.push(a, c, b);
      nIdx.push(c, d, b);
    }
  }
  const neckGeo = new THREE.BufferGeometry();
  neckGeo.setAttribute('position', new THREE.Float32BufferAttribute(nPos, 3));
  neckGeo.setAttribute('uv', new THREE.Float32BufferAttribute(nUv, 2));
  neckGeo.setAttribute('color', new THREE.Float32BufferAttribute(nCol, 3));
  neckGeo.setIndex(nIdx);
  neckGeo.computeVertexNormals();

  // 2. Sculpted Cranium, Cheek, Brow, Bridge & Upper Muzzle Loft angling ~32 deg downward to z=+0.355
  // Columns: [cy, cz, rx, ryTop, ryBot, rotX]
  const headStations: Array<[number, number, number, number, number, number]> = [
    [1.265, -0.065, 0.000, 0.000, 0.000, 0.54],
    [1.260, -0.025, 0.122, 0.152, 0.138, 0.54],
    [1.230, 0.065, 0.128, 0.148, 0.130, 0.52],
    [1.175, 0.165, 0.098, 0.108, 0.082, 0.48],
    [1.108, 0.268, 0.076, 0.078, 0.052, 0.44],
    [1.066, 0.328, 0.066, 0.056, 0.038, 0.40],
    [1.046, 0.352, 0.038, 0.034, 0.024, 0.36],
    [1.040, 0.360, 0.000, 0.000, 0.000, 0.36],
  ];
  const headCols = isCompact ? 14 : 18;
  const headRings = isCompact ? 20 : 26;

  const buildOrientedTubeLoft = (
    stations: Array<[number, number, number, number, number, number]>,
    steps: number,
    rings: number,
    aoFn?: (s: number, sinP: number, cosP: number) => number
  ) => {
    const pos: number[] = [];
    const uv: number[] = [];
    const col: number[] = [];
    const idx: number[] = [];
    for (let si = 0; si <= steps; si++) {
      const s = si / steps;
      const [cy, cz, rx, ryT, ryB, tilt] = sampleStations(stations, s);
      const cosA = Math.cos(tilt);
      const sinA = Math.sin(tilt);
      for (let ri = 0; ri <= rings; ri++) {
        const u = ri / rings;
        const phi = u * Math.PI * 2;
        const cosP = Math.cos(phi);
        const sinP = Math.sin(phi);
        // Slightly fuller squared-oval horse nasal bridge on top, sleek rounded cheeks
        const lx = cosP * rx;
        const lyLocal = sinP >= 0 ? Math.pow(sinP, 0.88) * ryT : -Math.pow(-sinP, 0.92) * ryB;
        const wy = cy + lyLocal * cosA;
        const wz = cz + lyLocal * sinA;
        pos.push(lx, wy, wz);
        uv.push(0.5 + lx * 1.4, wy / 1.52);
        const ao = aoFn ? aoFn(s, sinP, cosP) : 1.0;
        col.push(ao, ao, ao);
      }
    }
    const stride = rings + 1;
    for (let si = 0; si < steps; si++) {
      for (let ri = 0; ri < rings; ri++) {
        const a = si * stride + ri;
        const b = a + stride;
        const c = a + 1;
        const d = b + 1;
        idx.push(a, c, b);
        idx.push(c, d, b);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    return g;
  };

  const headGeo = buildOrientedTubeLoft(headStations, headCols, headRings, (s, sinP) => {
    if (s > 0.65 && sinP < -0.35) return 0.72; // Upper palate shadow above open mouth cleft
    return 1.0;
  });

  // 3. Sculpted Lower Jawbone & Chin Lip (creates real 3D open-mouth V-cleft & sharp jawbone corner!)
  const jawStations: Array<[number, number, number, number, number, number]> = [
    [1.065, -0.015, 0.000, 0.000, 0.000, 0.42],
    [1.048, 0.028, 0.114, 0.088, 0.080, 0.42],
    [0.985, 0.145, 0.086, 0.058, 0.054, 0.34],
    [0.982, 0.248, 0.056, 0.035, 0.036, 0.18],
    [0.996, 0.312, 0.044, 0.024, 0.026, 0.10],
    [1.004, 0.334, 0.000, 0.000, 0.000, 0.08],
  ];
  const jawGeo = buildOrientedTubeLoft(
    jawStations,
    isCompact ? 10 : 12,
    isCompact ? 16 : 20,
    (s, sinP) => (s > 0.6 && sinP > 0.3 ? 0.65 : sinP < -0.5 ? 0.85 : 1.0)
  );

  // 4. Sculpted Pointed Twin Horse Ears at top crown (peaking cleanly around y=1.515)
  const earGeo = new THREE.ConeGeometry(0.036, 0.148, isCompact ? 8 : 10);
  earGeo.scale(0.68, 1.0, 1.15);
  earGeo.computeVertexNormals();

  // 5. Incised Staunton Eye Ring & Pupil Boss positioned cleanly onto left/right cheek contour
  const eyeRingGeo = new THREE.TorusGeometry(0.023, 0.005, 6, 14);
  const eyePupilGeo = new THREE.SphereGeometry(0.014, 8, 6);

  // 6. Sculpted Nostril Indentations
  const nostrilGeo = new THREE.SphereGeometry(0.013, 8, 6);
  nostrilGeo.scale(0.45, 0.72, 1.35);

  const knightParts: Parameters<typeof mergeTransformedParts>[0] = [
    { geo: baseLathe },
    { geo: neckGeo },
    { geo: headGeo },
    { geo: jawGeo },
    // Left & Right pointed ears
    { geo: earGeo, pos: [-0.052, 1.425, -0.042], rot: [0.22, 0.16, 0.14], ao: 0.94 },
    { geo: earGeo, pos: [0.052, 1.425, -0.042], rot: [0.22, -0.16, -0.14], ao: 0.94 },
    // Left & Right carved Staunton eye rings positioned cleanly beneath brow ridge
    { geo: eyeRingGeo, pos: [-0.112, 1.278, 0.048], rot: [0.20, -Math.PI / 2 + 0.28, 0], ao: 0.45 },
    { geo: eyeRingGeo, pos: [0.112, 1.278, 0.048], rot: [0.20, Math.PI / 2 - 0.28, 0], ao: 0.45 },
    { geo: eyePupilGeo, pos: [-0.109, 1.278, 0.048], ao: 0.68 },
    { geo: eyePupilGeo, pos: [0.109, 1.278, 0.048], ao: 0.68 },
    // Subtle dark nostrils near upper snout tip
    { geo: nostrilGeo, pos: [-0.054, 1.088, 0.305], rot: [0.35, -0.25, 0], ao: 0.42 },
    { geo: nostrilGeo, pos: [0.054, 1.088, 0.305], rot: [0.35, 0.25, 0], ao: 0.42 },
  ];

  const merged = mergeTransformedParts(knightParts);
  baseLathe.dispose();
  neckGeo.dispose();
  headGeo.dispose();
  jawGeo.dispose();
  earGeo.dispose();
  eyeRingGeo.dispose();
  eyePupilGeo.dispose();
  nostrilGeo.dispose();
  return merged;
}

// ==================================================================================
// SINGLETON MERGED GEOMETRY CACHE (Max 2 draw calls per piece: wood + emerald felt)
// ==================================================================================
interface MergedPieceGeos {
  wood: THREE.BufferGeometry;
  felt: THREE.BufferGeometry;
}

let cachedMergedGeos: Record<PieceType, MergedPieceGeos> | null = null;
let cachedSelectionRingGeo: THREE.RingGeometry | null = null;

// Fast O(1) Box3 raycast proxy matching each Staunton piece silhouette height & base radius
const _hitMatrix = new THREE.Matrix4();
const _hitRay = new THREE.Ray();
const _hitPoint = new THREE.Vector3();

function createFastPieceRaycast(radius: number, height: number): THREE.Object3D['raycast'] {
  const box = new THREE.Box3(
    new THREE.Vector3(-radius, 0, -radius),
    new THREE.Vector3(radius, height, radius)
  );
  return function fastPieceRaycast(
    this: THREE.Object3D,
    raycaster: THREE.Raycaster,
    intersects: THREE.Intersection[]
  ) {
    _hitMatrix.copy(this.matrixWorld).invert();
    _hitRay.copy(raycaster.ray).applyMatrix4(_hitMatrix);
    if (!_hitRay.intersectBox(box, _hitPoint)) return;
    _hitPoint.applyMatrix4(this.matrixWorld);
    const distance = raycaster.ray.origin.distanceTo(_hitPoint);
    if (distance < raycaster.near || distance > raycaster.far) return;
    intersects.push({
      distance,
      point: _hitPoint.clone(),
      object: this,
    });
  };
}

const PIECE_RAYCAST: Record<PieceType, THREE.Object3D['raycast']> = {
  p: createFastPieceRaycast(0.32, 1.18),
  r: createFastPieceRaycast(0.36, 1.32),
  n: createFastPieceRaycast(0.37, 1.54),
  b: createFastPieceRaycast(0.36, 1.65),
  q: createFastPieceRaycast(0.39, 1.94),
  k: createFastPieceRaycast(0.40, 2.20),
};

function getPieceMergedGeos(): Record<PieceType, MergedPieceGeos> | null {
  if (typeof document === 'undefined') return null;
  if (cachedMergedGeos) return cachedMergedGeos;

  const caps = detectDeviceCapabilities();
  const isCompact = caps.isLowEndHardware || caps.isTouch || caps.isMobileViewport;
  const latheSegs = isCompact ? 20 : 28;
  const feltSegs = isCompact ? 16 : 22;

  const pawnFelt = new THREE.CylinderGeometry(0.292, 0.292, 0.008, feltSegs);
  const bishopFelt = new THREE.CylinderGeometry(0.334, 0.334, 0.008, feltSegs);
  const rookFelt = new THREE.CylinderGeometry(0.338, 0.338, 0.008, feltSegs);
  const knightFelt = new THREE.CylinderGeometry(0.344, 0.344, 0.008, feltSegs);
  const queenFelt = new THREE.CylinderGeometry(0.364, 0.364, 0.008, feltSegs);
  const kingFelt = new THREE.CylinderGeometry(0.368, 0.368, 0.008, feltSegs);

  pawnFelt.translate(0, 0.004, 0);
  bishopFelt.translate(0, 0.004, 0);
  rookFelt.translate(0, 0.004, 0);
  knightFelt.translate(0, 0.004, 0);
  queenFelt.translate(0, 0.004, 0);
  kingFelt.translate(0, 0.004, 0);

  cachedSelectionRingGeo = new THREE.RingGeometry(0.40, 0.46, 24);

  cachedMergedGeos = {
    p: { wood: buildPawnGeo(latheSegs), felt: pawnFelt },
    r: { wood: buildRookGeo(isCompact), felt: rookFelt },
    n: { wood: buildKnightGeo(latheSegs, isCompact), felt: knightFelt },
    b: { wood: buildBishopGeo(latheSegs, isCompact), felt: bishopFelt },
    q: { wood: buildQueenGeo(latheSegs, isCompact), felt: queenFelt },
    k: { wood: buildKingGeo(latheSegs, isCompact), felt: kingFelt },
  };

  return cachedMergedGeos;
}

// ==================================================================================
// COORDINATE & INPUT HELPERS
// ==================================================================================
function squareToCoords(square: string): [number, number] {
  if (!square || square.length < 2) return [0, 0];
  const file = square.charCodeAt(0) - 97;
  const rank = parseInt(square[1], 10) - 1;
  return [file - 3.5, 3.5 - rank];
}

function isPinchGuarded(): boolean {
  return (
    typeof window !== 'undefined' &&
    Boolean(window.__lastPinchEndTime) &&
    performance.now() - (window.__lastPinchEndTime ?? 0) < 350
  );
}

// Rests flush atop board surface & square highlight planes (0.068 local) without clipping or visible hovering
const BASE_REST_Y = 0.0085;

export interface ChessPiece3DProps {
  id: string;
  type: PieceType;
  color: PieceColor;
  square: string;
  isCaptured?: boolean;
  onCaptureComplete?: () => void;
}

export const ChessPiece3D: React.FC<ChessPiece3DProps> = React.memo(
  ({ type, color, square, isCaptured = false, onCaptureComplete }) => {
    const groupRef = useRef<THREE.Group>(null);
    const clickStartRef = useRef<{ x: number; y: number; time: number } | null>(null);
    const captureAnimRef = useRef({
      progress: 0,
      finished: false,
    });

    const invalidate = useThree((s) => s.invalidate);

    const isSelected = useGameStore((s) => !isCaptured && s.selectedSquare === square);
    const selectSquare = useGameStore((s) => s.selectSquare);
    const graphicsQuality = useGameStore((s) => s.graphicsQuality);
    const isMobile = useGameStore((s) => s.isMobile);

    const mats = getPieceMaterials();
    const geos = getPieceMergedGeos();

    const [targetX, targetZ] = useMemo(() => squareToCoords(square), [square]);
    // Freeze initial JSX position so R3F updates don't snap position before useFrame damps moves
    const initialPosition = useMemo<[number, number, number]>(() => [targetX, BASE_REST_Y, targetZ], []);

    // Angle Knights ~55 deg forward-sideways toward opponent so BOTH b/g Knights show a rich 3/4 profile
    const pieceYaw = type === 'n' ? (color === 'w' ? Math.PI + 0.96 : 0.96) : 0;

    const sharedWoodMat = mats ? getPieceWoodMaterial(mats, color, graphicsQuality) : null;

    // Captured pieces clone shared materials temporarily so opacity fades out independently
    const captureMats = useMemo(() => {
      if (!isCaptured || !mats || !sharedWoodMat) return null;
      const wood = sharedWoodMat.clone();
      wood.transparent = true;
      wood.opacity = 1;
      const felt = mats.emeraldFelt.clone();
      felt.transparent = true;
      felt.opacity = 1;
      return { wood, felt };
    }, [isCaptured, mats, sharedWoodMat]);

    useEffect(() => {
      if (!captureMats) return;
      return () => {
        captureMats.wood.dispose();
        captureMats.felt.dispose();
      };
    }, [captureMats]);

    useEffect(() => {
      invalidate();
    }, [invalidate, targetX, targetZ, isSelected, isCaptured, graphicsQuality]);

    const handlePointerDown = useCallback(
      (e: ThreeEvent<PointerEvent>) => {
        if (isCaptured) return;
        if (e.button !== 0 && e.pointerType === 'mouse') return;
        if (isPinchGuarded()) return;

        e.stopPropagation();

        clickStartRef.current = {
          x: e.clientX,
          y: e.clientY,
          time: performance.now(),
        };
      },
      [isCaptured]
    );

    const handlePointerUp = useCallback(
      (e: ThreeEvent<PointerEvent>) => {
        if (isCaptured) return;
        e.stopPropagation();

        const start = clickStartRef.current;
        clickStartRef.current = null;
        if (!start) return;
        if (e.button !== 0 && e.pointerType === 'mouse') return;
        if (isPinchGuarded()) return;

        const dx = e.clientX - start.x;
        const dy = e.clientY - start.y;
        const dt = performance.now() - start.time;
        if (Math.hypot(dx, dy) < 12 && dt < 400) {
          selectSquare(square);
        }
      },
      [isCaptured, selectSquare, square]
    );

    useFrame((_, delta) => {
      const grp = groupRef.current;
      if (!grp) return;

      grp.position.y = BASE_REST_Y;
      grp.rotation.set(0, pieceYaw, 0);

      const dt = Math.min(delta, 0.05);
      let animating = false;

      if (isCaptured) {
        const anim = captureAnimRef.current;
        if (!anim.finished) {
          anim.progress = Math.min(1, anim.progress + dt / 0.24);
          const p = anim.progress;
          const opacity = Math.max(0, 1 - p * p);

          if (captureMats) {
            captureMats.wood.opacity = opacity;
            captureMats.felt.opacity = opacity;
          }

          if (p >= 1) {
            anim.finished = true;
            onCaptureComplete?.();
          } else {
            animating = true;
          }
        }
        if (animating) invalidate();
        return;
      }

      const dx = Math.abs(grp.position.x - targetX);
      const dz = Math.abs(grp.position.z - targetZ);

      if (dx > 0.0008) {
        grp.position.x = THREE.MathUtils.damp(grp.position.x, targetX, 14, delta);
        animating = true;
      } else if (dx > 0) {
        grp.position.x = targetX;
        animating = true;
      }

      if (dz > 0.0008) {
        grp.position.z = THREE.MathUtils.damp(grp.position.z, targetZ, 14, delta);
        animating = true;
      } else if (dz > 0) {
        grp.position.z = targetZ;
        animating = true;
      }

      if (animating) {
        invalidate();
      }
    });

    if (!mats || !geos || !sharedWoodMat) return null;

    const pieceGeo = geos[type];
    const woodMat = captureMats ? captureMats.wood : sharedWoodMat;
    const feltMat = captureMats ? captureMats.felt : mats.emeraldFelt;
    const castShadow = graphicsQuality !== 'low' && !isCaptured;
    const receiveShadow = graphicsQuality !== 'low' && !isCaptured;

    return (
      <group
        ref={groupRef}
        position={initialPosition}
        rotation={[0, pieceYaw, 0]}
      >
        {/* Solid Sculpted 3D Staunton Wood Mesh with O(1) Box3 raycast proxy */}
        <mesh
          geometry={pieceGeo.wood}
          material={woodMat}
          castShadow={castShadow}
          receiveShadow={receiveShadow}
          raycast={isCaptured ? NO_RAYCAST : PIECE_RAYCAST[type]}
          onPointerDown={isCaptured ? undefined : handlePointerDown}
          onPointerUp={isCaptured ? undefined : handlePointerUp}
          onPointerOver={
            isMobile || isCaptured
              ? undefined
              : (e) => {
                e.stopPropagation();
                document.body.style.cursor = 'pointer';
              }
          }
          onPointerOut={
            isMobile || isCaptured
              ? undefined
              : () => {
                document.body.style.cursor = 'auto';
              }
          }
        />

        {/* Tournament Emerald Baize Felt Base Pad */}
        <mesh geometry={pieceGeo.felt} material={feltMat} raycast={NO_RAYCAST} />

        {/* Golden Selection Aura Ring */}
        {isSelected && cachedSelectionRingGeo && (
          <mesh
            position={[0, 0.003, 0]}
            rotation={[-Math.PI / 2, 0, 0]}
            geometry={cachedSelectionRingGeo}
            material={mats.selectionRing}
            raycast={NO_RAYCAST}
          />
        )}
      </group>
    );
  }
);
