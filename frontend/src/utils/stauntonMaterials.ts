import * as THREE from 'three';
import { GraphicsQuality, PieceColor, PieceType } from '../chess/types';
import { buildLowTierPieceGeos, MergedPieceGeos } from './stauntonLowGeos';
import { buildPhotorealPieceGeos } from './stauntonPhotorealGeos';
import { detectDeviceCapabilities } from './deviceTier';

export interface TierPieceBundle {
  quality: GraphicsQuality;
  geos: Record<PieceType, MergedPieceGeos>;
  selectionRingGeo: THREE.RingGeometry;
  whiteWoodMat: THREE.Material;
  blackWoodMat: THREE.Material;
  emeraldFeltMat: THREE.MeshStandardMaterial;
  selectionRingMat: THREE.MeshBasicMaterial;
  disposables: Array<{ dispose: () => void }>;
}

function createPRNG(seedInit: number) {
  let s = seedInit >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function makePeriodicGrid(w: number, h: number, rand: () => number): Float32Array {
  const arr = new Float32Array(w * h);
  for (let i = 0; i < arr.length; i++) arr[i] = rand();
  return arr;
}

function samplePeriodicNoise(u: number, v: number, gw: number, gh: number, grid: Float32Array): number {
  const fx = ((u % 1) + 1) % 1 * gw;
  const fy = ((v % 1) + 1) % 1 * gh;
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const tx = fx - x0;
  const ty = fy - y0;
  const sx = tx * tx * (3 - 2 * tx);
  const sy = ty * ty * (3 - 2 * ty);
  const x1 = (x0 + 1) % gw;
  const y1 = (y0 + 1) % gh;
  const v00 = grid[y0 * gw + x0];
  const v10 = grid[y0 * gw + x1];
  const v01 = grid[y1 * gw + x0];
  const v11 = grid[y1 * gw + x1];
  const ix0 = v00 + (v10 - v00) * sx;
  const ix1 = v01 + (v11 - v01) * sx;
  return ix0 + (ix1 - ix0) * sy;
}

/**
 * Generates seamless periodic organic wood grain diffuse, roughness, and Sobel normal textures
 * using domain-warped periodic FBM noise calibrated to real boxwood/maple and walnut/rosewood.
 */
function generateWoodTextureBundle(
  isWhite: boolean,
  diffRes: number,
  detailRes: number,
  includeRoughness: boolean,
  includeNormal: boolean
): {
  map: THREE.CanvasTexture;
  roughnessMap?: THREE.CanvasTexture;
  normalMap?: THREE.CanvasTexture;
} {
  const rand = createPRNG(isWhite ? 104729 : 224737);

  // Periodic multi-scale FBM noise lattices (zero sine-wave striping, 100% seamless around u=0..1)
  const gLow = makePeriodicGrid(8, 4, rand);
  const gMid = makePeriodicGrid(20, 8, rand);
  const gFine = makePeriodicGrid(64, 16, rand);
  const gMicro = makePeriodicGrid(128, 24, rand);
  const shiftA = rand();
  const shiftB = rand();

  const evalWoodSignal = (u: number, v: number): { tone: number; relief: number } => {
    const nLow = samplePeriodicNoise(u, v, 8, 4, gLow);
    const nMid = samplePeriodicNoise(u + nLow * 0.14, v + nLow * 0.06, 20, 8, gMid);
    const nFine = samplePeriodicNoise(u + nMid * 0.06, v * 0.7, 64, 16, gFine);
    const nMicro = samplePeriodicNoise(u + 0.37, v * 0.5, 128, 24, gMicro);

    // Organic asymmetric growth rings warped smoothly around cylindrical/sculpted forms
    const plankDistort = (nLow - 0.5) * 0.75 + (nMid - 0.5) * 0.35;
    const radialAngle = Math.sin((u - shiftA) * Math.PI * 2) * 0.42 + Math.cos((u - shiftB) * Math.PI * 2) * 0.25;
    const growthPhase = (radialAngle + Math.sin(v * Math.PI * 2) * 0.22 + plankDistort) * (isWhite ? 4.4 : 5.6);

    // Soft smooth wood figure variation (not crisp dark stripes!)
    const ringWave = 0.5 + 0.5 * Math.sin(growthPhase * Math.PI * 2);
    const softCathedral = Math.pow(ringWave, isWhite ? 0.85 : 1.05);

    // Organic vertical vessel streaks + medullary pore flecks
    const fiber = nFine * 0.58 + nMicro * 0.42;
    const poreHash = Math.sin(u * 719.3 + Math.floor(v * 220) * 131.7) * 43758.5453;
    const frac = poreHash - Math.floor(poreHash);
    const pore = frac < (isWhite ? 0.025 : 0.042) ? 1.0 : 0.0;

    // Gentle natural tonal band range: subtle airy maple vs rich warm figured walnut
    const tone = Math.max(
      0,
      Math.min(
        1,
        isWhite
          ? softCathedral * 0.34 + nLow * 0.26 + fiber * 0.34 + 0.08 - pore * 0.16
          : softCathedral * 0.48 + nLow * 0.22 + fiber * 0.26 + 0.06 - pore * 0.22
      )
    );
    const relief = Math.max(0, Math.min(1, fiber * 0.65 + softCathedral * 0.35 - pore * 0.55));
    return { tone, relief };
  };

  const diffCanvas = document.createElement('canvas');
  diffCanvas.width = diffRes;
  diffCanvas.height = diffRes;
  const dCtx = diffCanvas.getContext('2d')!;
  const dImg = dCtx.createImageData(diffRes, diffRes);

  const sameRes = diffRes === detailRes;
  const heightField = includeRoughness || includeNormal ? new Float32Array(detailRes * detailRes) : null;

  for (let y = 0; y < diffRes; y++) {
    const v = (y + 0.5) / diffRes;
    for (let x = 0; x < diffRes; x++) {
      const u = (x + 0.5) / diffRes;
      const { tone, relief } = evalWoodSignal(u, v);

      let r: number;
      let g: number;
      let b: number;
      if (isWhite) {
        // Authentic blonde boxwood / golden maple matching white reference (#c9975a..#e3b97c..#efd2a4)
        r = Math.round(202 + tone * 40);
        g = Math.round(152 + tone * 61);
        b = Math.round(93 + tone * 72);
      } else {
        // Rich dark figured walnut / rosewood matching black reference (#3a1b0b..#6d3c1e..#88522d)
        r = Math.round(54 + tone * 86);
        g = Math.round(25 + tone * 58);
        b = Math.round(12 + tone * 35);
      }

      const idx = (y * diffRes + x) * 4;
      dImg.data[idx] = r;
      dImg.data[idx + 1] = g;
      dImg.data[idx + 2] = b;
      dImg.data[idx + 3] = 255;

      if (sameRes && heightField) {
        heightField[y * diffRes + x] = relief;
      }
    }
  }
  dCtx.putImageData(dImg, 0, 0);

  const map = new THREE.CanvasTexture(diffCanvas);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.colorSpace = THREE.SRGBColorSpace;
  map.generateMipmaps = true;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.magFilter = THREE.LinearFilter;
  map.anisotropy = diffRes >= 1024 ? 8 : diffRes >= 512 ? 4 : 1;
  map.needsUpdate = true;

  let roughnessMap: THREE.CanvasTexture | undefined;
  let normalMap: THREE.CanvasTexture | undefined;

  if (heightField) {
    if (!sameRes) {
      for (let y = 0; y < detailRes; y++) {
        const v = (y + 0.5) / detailRes;
        for (let x = 0; x < detailRes; x++) {
          const u = (x + 0.5) / detailRes;
          heightField[y * detailRes + x] = evalWoodSignal(u, v).relief;
        }
      }
    }

    if (includeRoughness) {
      const rCanvas = document.createElement('canvas');
      rCanvas.width = detailRes;
      rCanvas.height = detailRes;
      const rCtx = rCanvas.getContext('2d')!;
      const rImg = rCtx.createImageData(detailRes, detailRes);

      for (let i = 0; i < heightField.length; i++) {
        // Hand-rubbed wood satin: smooth ridge grain ~0.28..0.34, fine open pores ~0.48
        const rVal = Math.round((0.47 - heightField[i] * 0.18) * 255);
        const p = i * 4;
        rImg.data[p] = rVal;
        rImg.data[p + 1] = rVal;
        rImg.data[p + 2] = rVal;
        rImg.data[p + 3] = 255;
      }
      rCtx.putImageData(rImg, 0, 0);

      roughnessMap = new THREE.CanvasTexture(rCanvas);
      roughnessMap.wrapS = THREE.RepeatWrapping;
      roughnessMap.wrapT = THREE.RepeatWrapping;
      roughnessMap.colorSpace = THREE.NoColorSpace;
      roughnessMap.generateMipmaps = true;
      roughnessMap.minFilter = THREE.LinearMipmapLinearFilter;
      roughnessMap.anisotropy = detailRes >= 512 ? 4 : 2;
      roughnessMap.needsUpdate = true;
    }

    if (includeNormal) {
      const nCanvas = document.createElement('canvas');
      nCanvas.width = detailRes;
      nCanvas.height = detailRes;
      const nCtx = nCanvas.getContext('2d')!;
      const nImg = nCtx.createImageData(detailRes, detailRes);

      const strength = isWhite ? 1.15 : 1.35;
      const sampleH = (x: number, y: number) => {
        const wx = (x + detailRes) % detailRes;
        const wy = (y + detailRes) % detailRes;
        return heightField[wy * detailRes + wx];
      };

      for (let y = 0; y < detailRes; y++) {
        for (let x = 0; x < detailRes; x++) {
          const dx =
            sampleH(x + 1, y - 1) +
            2 * sampleH(x + 1, y) +
            sampleH(x + 1, y + 1) -
            (sampleH(x - 1, y - 1) + 2 * sampleH(x - 1, y) + sampleH(x - 1, y + 1));
          const dy =
            sampleH(x - 1, y + 1) +
            2 * sampleH(x, y + 1) +
            sampleH(x + 1, y + 1) -
            (sampleH(x - 1, y - 1) + 2 * sampleH(x, y - 1) + sampleH(x + 1, y - 1));

          const nx = -dx * strength;
          const ny = -dy * strength;
          const nz = 1.0;
          const invL = 1 / Math.hypot(nx, ny, nz);

          const p = (y * detailRes + x) * 4;
          nImg.data[p] = Math.round((nx * invL * 0.5 + 0.5) * 255);
          nImg.data[p + 1] = Math.round((ny * invL * 0.5 + 0.5) * 255);
          nImg.data[p + 2] = Math.round((nz * invL * 0.5 + 0.5) * 255);
          nImg.data[p + 3] = 255;
        }
      }
      nCtx.putImageData(nImg, 0, 0);

      normalMap = new THREE.CanvasTexture(nCanvas);
      normalMap.wrapS = THREE.RepeatWrapping;
      normalMap.wrapT = THREE.RepeatWrapping;
      normalMap.colorSpace = THREE.NoColorSpace;
      normalMap.generateMipmaps = true;
      normalMap.minFilter = THREE.LinearMipmapLinearFilter;
      normalMap.anisotropy = detailRes >= 512 ? 4 : 2;
      normalMap.needsUpdate = true;
    }
  }

  return { map, roughnessMap, normalMap };
}

function buildTierBundle(quality: GraphicsQuality): TierPieceBundle {
  const disposables: Array<{ dispose: () => void }> = [];
  const caps = detectDeviceCapabilities();
  const isTouchMobile = caps.isLowEndHardware || caps.isTouch || caps.isMobileViewport;

  const geos =
    quality === 'low' ? buildLowTierPieceGeos() : buildPhotorealPieceGeos(quality);

  for (const key of Object.keys(geos) as PieceType[]) {
    disposables.push(geos[key].wood, geos[key].felt);
  }

  const selectionRingGeo = new THREE.RingGeometry(0.40, 0.46, quality === 'low' ? 18 : 28);
  const emeraldFeltMat = new THREE.MeshStandardMaterial({
    color: '#143e18',
    roughness: 0.95,
    metalness: 0.0,
  });
  const selectionRingMat = new THREE.MeshBasicMaterial({
    color: '#d4af37',
    transparent: true,
    opacity: 0.88,
    depthWrite: false,
  });
  disposables.push(selectionRingGeo, emeraldFeltMat, selectionRingMat);

  let whiteWoodMat: THREE.Material;
  let blackWoodMat: THREE.Material;

  if (quality === 'low') {
    const wTex = generateWoodTextureBundle(true, 256, 256, false, false);
    const bTex = generateWoodTextureBundle(false, 256, 256, false, false);
    disposables.push(wTex.map, bTex.map);

    whiteWoodMat = new THREE.MeshStandardMaterial({
      color: '#ffffff',
      map: wTex.map,
      vertexColors: true,
      roughness: 0.38,
      metalness: 0.0,
    });
    blackWoodMat = new THREE.MeshStandardMaterial({
      color: '#ffffff',
      map: bTex.map,
      vertexColors: true,
      roughness: 0.35,
      metalness: 0.0,
    });
  } else if (quality === 'medium') {
    const diffRes = isTouchMobile ? 256 : 512;
    const detRes = 256;
    const wTex = generateWoodTextureBundle(true, diffRes, detRes, true, false);
    const bTex = generateWoodTextureBundle(false, diffRes, detRes, true, false);
    disposables.push(wTex.map, bTex.map);
    if (wTex.roughnessMap) disposables.push(wTex.roughnessMap);
    if (bTex.roughnessMap) disposables.push(bTex.roughnessMap);

    whiteWoodMat = new THREE.MeshStandardMaterial({
      color: '#ffffff',
      map: wTex.map,
      roughnessMap: wTex.roughnessMap,
      vertexColors: true,
      roughness: 0.88,
      metalness: 0.02,
      envMapIntensity: 0.80,
    });
    blackWoodMat = new THREE.MeshStandardMaterial({
      color: '#ffffff',
      map: bTex.map,
      roughnessMap: bTex.roughnessMap,
      vertexColors: true,
      roughness: 0.84,
      metalness: 0.02,
      envMapIntensity: 0.84,
    });
  } else if (quality === 'high') {
    const diffRes = isTouchMobile ? 512 : 1024;
    const detRes = 512;
    const wTex = generateWoodTextureBundle(true, diffRes, detRes, true, true);
    const bTex = generateWoodTextureBundle(false, diffRes, detRes, true, true);
    disposables.push(wTex.map, bTex.map);
    if (wTex.roughnessMap) disposables.push(wTex.roughnessMap);
    if (bTex.roughnessMap) disposables.push(bTex.roughnessMap);
    if (wTex.normalMap) disposables.push(wTex.normalMap);
    if (bTex.normalMap) disposables.push(bTex.normalMap);

    whiteWoodMat = new THREE.MeshStandardMaterial({
      color: '#ffffff',
      map: wTex.map,
      roughnessMap: wTex.roughnessMap,
      normalMap: wTex.normalMap,
      normalScale: new THREE.Vector2(0.22, 0.22),
      vertexColors: true,
      roughness: 0.86,
      metalness: 0.02,
      envMapIntensity: 0.86,
    });
    blackWoodMat = new THREE.MeshStandardMaterial({
      color: '#ffffff',
      map: bTex.map,
      roughnessMap: bTex.roughnessMap,
      normalMap: bTex.normalMap,
      normalScale: new THREE.Vector2(0.26, 0.26),
      vertexColors: true,
      roughness: 0.80,
      metalness: 0.02,
      envMapIntensity: 0.90,
    });
  } else {
    const diffRes = isTouchMobile ? 512 : 1024;
    const detRes = isTouchMobile ? 512 : 1024;
    const wTex = generateWoodTextureBundle(true, diffRes, detRes, true, true);
    const bTex = generateWoodTextureBundle(false, diffRes, detRes, true, true);
    disposables.push(wTex.map, bTex.map);
    if (wTex.roughnessMap) disposables.push(wTex.roughnessMap);
    if (bTex.roughnessMap) disposables.push(bTex.roughnessMap);
    if (wTex.normalMap) disposables.push(wTex.normalMap);
    if (bTex.normalMap) disposables.push(bTex.normalMap);

    whiteWoodMat = new THREE.MeshPhysicalMaterial({
      color: '#ffffff',
      map: wTex.map,
      roughnessMap: wTex.roughnessMap,
      normalMap: wTex.normalMap,
      normalScale: new THREE.Vector2(0.25, 0.25),
      vertexColors: true,
      roughness: 0.88,
      metalness: 0.02,
      clearcoat: 0.20,
      clearcoatRoughness: 0.36,
      reflectivity: 0.40,
      envMapIntensity: 0.90,
    });
    blackWoodMat = new THREE.MeshPhysicalMaterial({
      color: '#ffffff',
      map: bTex.map,
      roughnessMap: bTex.roughnessMap,
      normalMap: bTex.normalMap,
      normalScale: new THREE.Vector2(0.28, 0.28),
      vertexColors: true,
      roughness: 0.82,
      metalness: 0.02,
      clearcoat: 0.24,
      clearcoatRoughness: 0.34,
      reflectivity: 0.44,
      envMapIntensity: 0.94,
    });
  }

  disposables.push(whiteWoodMat, blackWoodMat);

  return {
    quality,
    geos,
    selectionRingGeo,
    whiteWoodMat,
    blackWoodMat,
    emeraldFeltMat,
    selectionRingMat,
    disposables,
  };
}

const tierBundleCache = new Map<GraphicsQuality, TierPieceBundle>();
let currentActiveTier: GraphicsQuality | null = null;
let cleanupTimer: ReturnType<typeof setTimeout> | null = null;

export function getPieceBundleForQuality(quality: GraphicsQuality): TierPieceBundle | null {
  if (typeof document === 'undefined') return null;

  let bundle = tierBundleCache.get(quality);
  if (!bundle) {
    bundle = buildTierBundle(quality);
    tierBundleCache.set(quality, bundle);
  }

  if (currentActiveTier !== quality) {
    currentActiveTier = quality;
    if (cleanupTimer) {
      clearTimeout(cleanupTimer);
      cleanupTimer = null;
    }
    if (tierBundleCache.size > 1) {
      const keepTier = quality;
      cleanupTimer = setTimeout(() => {
        for (const [k, cached] of tierBundleCache.entries()) {
          if (k !== keepTier) {
            for (const item of cached.disposables) {
              try {
                item.dispose();
              } catch {
                // Safe ignore on teardown
              }
            }
            tierBundleCache.delete(k);
          }
        }
        cleanupTimer = null;
      }, 350);
    }
  }

  return bundle;
}

export function getMaterialForPieceColor(bundle: TierPieceBundle, color: PieceColor): THREE.Material {
  return color === 'w' ? bundle.whiteWoodMat : bundle.blackWoodMat;
}

export function getLoadedPieceTierCountForDiagnostics(): number {
  return tierBundleCache.size;
}
