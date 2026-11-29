import React, { useRef, useMemo, useEffect, useState, useCallback } from 'react';
import { useThree, ThreeEvent } from '@react-three/fiber';
import * as THREE from 'three';
import { useGameStore } from '../store/gameStore';
import { ChessPiece3D } from './ChessPiece3D';
import { NO_RAYCAST } from '../utils/geometryUtils';
import { PieceColor, PieceData, PieceType } from '../chess/types';

// Files and Ranks
const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
const RANKS = ['1', '2', '3', '4', '5', '6', '7', '8'];

// Pre-baked 1024x1024 WebP rectified directly from References/chess board.png (~104 KB vs 6.35 MB raw PNG)
const BOARD_SURFACE_WEBP_URL = '/assets/board/chessboard-surface.webp';

function squareToXZ(square: string): [number, number] {
  if (!square || square.length < 2) return [0, 0];
  const fIdx = square.charCodeAt(0) - 97;
  const rIdx = parseInt(square[1], 10) - 1;
  return [fIdx - 3.5, 3.5 - rIdx];
}

function createFallbackBoardTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const size = 256;
  const sq = size / 8;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const isLight = (r + c) % 2 === 0;
      ctx.fillStyle = isLight ? '#ead1a8' : '#4f3221';
      ctx.fillRect(c * sq, r * sq, sq, sq);
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

let cachedRectifiedBoardTexture: THREE.Texture | null = null;
let boardTexturePromise: Promise<THREE.Texture> | null = null;

function loadRectifiedBoardTexture(): Promise<THREE.Texture> {
  if (cachedRectifiedBoardTexture) return Promise.resolve(cachedRectifiedBoardTexture);
  if (boardTexturePromise) return boardTexturePromise;

  boardTexturePromise = new Promise<THREE.Texture>((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const texture = new THREE.Texture(img);
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.generateMipmaps = true;
      texture.minFilter = THREE.LinearMipmapLinearFilter;
      texture.magFilter = THREE.LinearFilter;
      texture.wrapS = THREE.ClampToEdgeWrapping;
      texture.wrapT = THREE.ClampToEdgeWrapping;
      texture.anisotropy = 4;
      texture.needsUpdate = true;

      cachedRectifiedBoardTexture = texture;
      resolve(texture);
    };
    img.onerror = (err) => {
      boardTexturePromise = null;
      reject(err);
    };
    img.src = BOARD_SURFACE_WEBP_URL;
  });

  return boardTexturePromise;
}

if (typeof document !== 'undefined') {
  void loadRectifiedBoardTexture();
}

/**
 * Generates shared warm walnut diffuse, roughness, and subtle grain bump textures
 * sampled directly from chess board.png walnut molding palette.
 */
function createWalnutWoodTextures(): {
  map: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
} | null {
  if (typeof document === 'undefined') return null;

  const isCompactTier = typeof window !== 'undefined' && window.innerWidth <= 768;
  const w = isCompactTier ? 256 : 512;
  const h = isCompactTier ? 128 : 256;

  const diffCanvas = document.createElement('canvas');
  diffCanvas.width = w;
  diffCanvas.height = h;
  const dCtx = diffCanvas.getContext('2d');

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = w;
  roughCanvas.height = h;
  const rCtx = roughCanvas.getContext('2d');

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = w;
  bumpCanvas.height = h;
  const bCtx = bumpCanvas.getContext('2d');

  if (!dCtx || !rCtx || !bCtx) return null;

  const dImg = dCtx.createImageData(w, h);
  const rImg = rCtx.createImageData(w, h);
  const bImg = bCtx.createImageData(w, h);

  let seed = 48173;
  const nextRand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  const rowJitter = new Float32Array(h);
  for (let y = 0; y < h; y++) {
    rowJitter[y] = (nextRand() - 0.5) * 0.45;
  }

  for (let y = 0; y < h; y++) {
    const yn = y / h;
    for (let x = 0; x < w; x++) {
      const xn = x / w;
      const tau = Math.PI * 2;
      const warp =
        Math.sin(xn * tau * 1 + yn * tau * 2) * 0.085 +
        Math.sin(xn * tau * 2 - 0.7) * 0.045;
      const bandPos = (yn * 11.5 + warp * 8.0 + rowJitter[y]) * tau;
      const fiberWave = 0.5 + 0.5 * Math.sin(bandPos);
      const fineStreak = 0.5 + 0.5 * Math.sin(yn * tau * 37.0 + xn * tau * 2.0 + warp * 12.0);
      const pore = nextRand() < 0.045 ? -0.18 : (nextRand() - 0.5) * 0.05;

      // Natural medium-dark walnut (#3d2517 dark vein -> #623f2a mid -> #774e35 satin streak)
      const tone = Math.max(0, Math.min(1, fiberWave * 0.58 + fineStreak * 0.28 + 0.14 + pore));
      const r = Math.round(58 + tone * 58);
      const g = Math.round(34 + tone * 41);
      const b = Math.round(21 + tone * 29);

      const roughVal = Math.round((0.33 + (1 - tone) * 0.16) * 255);
      const bumpVal = Math.round(Math.max(0, Math.min(255, 118 + (tone - 0.5) * 90)));

      const idx = (y * w + x) * 4;
      dImg.data[idx] = r;
      dImg.data[idx + 1] = g;
      dImg.data[idx + 2] = b;
      dImg.data[idx + 3] = 255;

      rImg.data[idx] = roughVal;
      rImg.data[idx + 1] = roughVal;
      rImg.data[idx + 2] = roughVal;
      rImg.data[idx + 3] = 255;

      bImg.data[idx] = bumpVal;
      bImg.data[idx + 1] = bumpVal;
      bImg.data[idx + 2] = bumpVal;
      bImg.data[idx + 3] = 255;
    }
  }

  dCtx.putImageData(dImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);
  bCtx.putImageData(bImg, 0, 0);

  const configureTex = (canvas: HTMLCanvasElement, isSRGB: boolean) => {
    const tex = new THREE.CanvasTexture(canvas);
    if (isSRGB) tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.generateMipmaps = true;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.anisotropy = isCompactTier ? 2 : 4;
    tex.needsUpdate = true;
    return tex;
  };

  return {
    map: configureTex(diffCanvas, true),
    roughnessMap: configureTex(roughCanvas, false),
    bumpMap: configureTex(bumpCanvas, false),
  };
}

/**
 * Builds closed 3D walnut frame geometry with 4 symmetrical 45-degree diagonal corner cuts,
 * layered beveled rim profiles matching chess board.png, and recessed dark inner V-groove.
 */
function buildWalnutChessboardGeometries(): {
  frameMergedGeo: THREE.BufferGeometry;
  grooveGeo: THREE.BufferGeometry;
} {
  type RingPt = readonly [number, number];
  type Vec3 = readonly [number, number, number];

  const makeMeshAccumulator = () => {
    const positions: number[] = [];
    const normals: number[] = [];
    const uvs: number[] = [];

    const pushTri = (
      a: Vec3,
      b: Vec3,
      c: Vec3,
      n: Vec3,
      uvA: readonly [number, number],
      uvB: readonly [number, number],
      uvC: readonly [number, number]
    ) => {
      positions.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
      normals.push(n[0], n[1], n[2], n[0], n[1], n[2], n[0], n[1], n[2]);
      uvs.push(uvA[0], uvA[1], uvB[0], uvB[1], uvC[0], uvC[1]);
    };

    const computeNormal = (a: Vec3, b: Vec3, c: Vec3): Vec3 => {
      const ux = b[0] - a[0];
      const uy = b[1] - a[1];
      const uz = b[2] - a[2];
      const vx = c[0] - a[0];
      const vy = c[1] - a[1];
      const vz = c[2] - a[2];
      const nx = uy * vz - uz * vy;
      const ny = uz * vx - ux * vz;
      const nz = ux * vy - uy * vx;
      const len = Math.hypot(nx, ny, nz) || 1;
      return [nx / len, ny / len, nz / len];
    };

    const pushQuadWithGrain = (
      a: Vec3,
      b: Vec3,
      q1: Vec3,
      q0: Vec3,
      vA: number,
      vB: number
    ) => {
      const n = computeNormal(a, q0, q1);
      const ex = b[0] - a[0];
      const ez = b[2] - a[2];
      const elen = Math.hypot(ex, ez) || 1;
      const tx = ex / elen;
      const tz = ez / elen;
      const uScale = 0.24;
      const projU = (p: Vec3) => (p[0] * tx + p[2] * tz) * uScale;
      pushTri(a, q0, q1, n, [projU(a), vA], [projU(q0), vB], [projU(q1), vB]);
      pushTri(a, q1, b, n, [projU(a), vA], [projU(q1), vB], [projU(b), vA]);
    };

    const buildGeo = () => {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
      geo.computeBoundingSphere();
      return geo;
    };

    return { pushTri, pushQuadWithGrain, buildGeo };
  };

  const squareRing = (r: number): RingPt[] => [
    [-r, r],
    [r, r],
    [r, -r],
    [-r, -r],
  ];

  // Outer octagonal ring with 4 equal 45-degree corner chamfers starting at R0=4.66, c0=0.70
  const R0 = 4.66;
  const S0 = 3.96;
  const DIAG_DELTA = Math.SQRT2 - 1;
  const octagonRing = (t: number): RingPt[] => {
    const R = R0 + t;
    const S = S0 + t * DIAG_DELTA;
    return [
      [-S, R],
      [S, R],
      [R, S],
      [R, -S],
      [S, -R],
      [-S, -R],
      [-R, -S],
      [-R, S],
    ];
  };

  // 1. Dark recessed V-groove bordering the 8x8 playing field
  const grooveAcc = makeMeshAccumulator();
  const grooveStations: ReadonlyArray<readonly [number, number]> = [
    [4.0, 0.058],
    [4.034, 0.064],
    [4.058, 0.044],
    [4.084, 0.074],
  ];
  let gV = 0;
  for (let s = 0; s < grooveStations.length - 1; s++) {
    const [r0, y0] = grooveStations[s];
    const [r1, y1] = grooveStations[s + 1];
    const ring0 = squareRing(r0);
    const ring1 = squareRing(r1);
    const nextV = gV + Math.hypot(r1 - r0, y1 - y0) * 0.4;
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      grooveAcc.pushQuadWithGrain(
        [ring0[i][0], y0, ring0[i][1]],
        [ring0[j][0], y0, ring0[j][1]],
        [ring1[j][0], y1, ring1[j][1]],
        [ring1[i][0], y1, ring1[i][1]],
        gV,
        nextV
      );
    }
    gV = nextV;
  }

  // 2. Layered Chamfered Walnut Frame
  const frameAcc = makeMeshAccumulator();
  const INNER_DECK_R = 4.115;
  const DECK_Y = 0.104;

  const innerLipStations: ReadonlyArray<readonly [number, number]> = [
    [4.084, 0.074],
    [4.098, 0.101],
    [INNER_DECK_R, DECK_Y],
  ];
  let fV = 0;
  for (let s = 0; s < innerLipStations.length - 1; s++) {
    const [r0, y0] = innerLipStations[s];
    const [r1, y1] = innerLipStations[s + 1];
    const ring0 = squareRing(r0);
    const ring1 = squareRing(r1);
    const nextV = fV + Math.hypot(r1 - r0, y1 - y0) * 0.35;
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      frameAcc.pushQuadWithGrain(
        [ring0[i][0], y0, ring0[i][1]],
        [ring0[j][0], y0, ring0[j][1]],
        [ring1[j][0], y1, ring1[j][1]],
        [ring1[i][0], y1, ring1[i][1]],
        fV,
        nextV
      );
    }
    fV = nextV;
  }

  // Top flat walnut deck bridging inner square (±4.115) -> outer chamfered octagon
  const innerDeck = squareRing(INNER_DECK_R);
  const outerDeck = octagonRing(0);
  const deckNextV = fV + 0.16;
  for (let side = 0; side < 4; side++) {
    const i0 = innerDeck[side];
    const i1 = innerDeck[(side + 1) % 4];
    const o0 = outerDeck[side * 2];
    const o1 = outerDeck[side * 2 + 1];
    frameAcc.pushQuadWithGrain(
      [i0[0], DECK_Y, i0[1]],
      [i1[0], DECK_Y, i1[1]],
      [o1[0], DECK_Y, o1[1]],
      [o0[0], DECK_Y, o0[1]],
      fV,
      deckNextV
    );
    const cNext = outerDeck[(side * 2 + 2) % 8];
    const tx = cNext[0] - o1[0];
    const tz = cNext[1] - o1[1];
    const clen = Math.hypot(tx, tz) || 1;
    const ux = tx / clen;
    const uz = tz / clen;
    const triProjU = (pt: RingPt) => (pt[0] * ux + pt[1] * uz) * 0.24;
    frameAcc.pushTri(
      [i1[0], DECK_Y, i1[1]],
      [o1[0], DECK_Y, o1[1]],
      [cNext[0], DECK_Y, cNext[1]],
      [0, 1, 0],
      [triProjU(i1), fV],
      [triProjU(o1), deckNextV],
      [triProjU(cNext), deckNextV]
    );
  }
  fV = deckNextV;

  // Outer stepped beveled profiles around all 8 octagonal sides (including all 4 corner cuts)
  const outerProfileStations: ReadonlyArray<readonly [number, number]> = [
    [0.0, DECK_Y],     // Flat upper walnut rim outer edge
    [0.028, 0.096],    // Upper rim bevel shoulder
    [0.052, 0.072],    // Upper step drop
    [0.072, 0.035],    // Mid step inner recess
    [0.118, 0.029],    // Crisp horizontal step ledge
    [0.138, 0.012],    // Top crest of wide lower bevel
    [0.348, -0.145],   // Wide sloped walnut apron
    [0.372, -0.168],   // Lower skirt shoulder
    [0.375, -0.252],   // Vertical plinth base bottom (R = 5.035)
    [-0.45, -0.252],   // Inward underside foot return
  ];
  for (let s = 0; s < outerProfileStations.length - 1; s++) {
    const [t0, y0] = outerProfileStations[s];
    const [t1, y1] = outerProfileStations[s + 1];
    const ring0 = octagonRing(t0);
    const ring1 = octagonRing(t1);
    const nextV = fV + Math.hypot(t1 - t0, y1 - y0) * 0.34;
    for (let i = 0; i < 8; i++) {
      const j = (i + 1) % 8;
      frameAcc.pushQuadWithGrain(
        [ring0[i][0], y0, ring0[i][1]],
        [ring0[j][0], y0, ring0[j][1]],
        [ring1[j][0], y1, ring1[j][1]],
        [ring1[i][0], y1, ring1[i][1]],
        fV,
        nextV
      );
    }
    fV = nextV;
  }

  // Seal solid octagonal underside cap at y = -0.252
  const bottomRing = octagonRing(-0.45);
  for (let i = 0; i < 8; i++) {
    const j = (i + 1) % 8;
    const p0 = bottomRing[i];
    const p1 = bottomRing[j];
    frameAcc.pushTri(
      [0, -0.252, 0],
      [p1[0], -0.252, p1[1]],
      [p0[0], -0.252, p0[1]],
      [0, -1, 0],
      [0, 0],
      [p1[0] * 0.24, p1[1] * 0.24],
      [p0[0] * 0.24, p0[1] * 0.24]
    );
  }

  return {
    frameMergedGeo: frameAcc.buildGeo(),
    grooveGeo: grooveAcc.buildGeo(),
  };
}

// ==================================================================================
// CHAMFERED OCTAGONAL WALNUT CHESSBOARD ASSETS
// Pre-baked 8x8 maple/walnut inlaid playing surface paired with a 3D beveled octagonal
// walnut molding frame featuring 4 symmetrical diagonal corner cuts and wood-grain PBR.
// ==================================================================================
const boardAssets =
  typeof document !== 'undefined'
    ? (() => {
        const boardSurfaceGeo = new THREE.PlaneGeometry(8.0, 8.0);
        const boardUnderSlabGeo = new THREE.BoxGeometry(8.02, 0.06, 8.02);
        const highlightPlaneGeo = new THREE.PlaneGeometry(0.96, 0.96);
        const legalCircleGeo = new THREE.CircleGeometry(0.16, 18);
        const captureRingGeo = new THREE.RingGeometry(0.32, 0.42, 22);
        const hitGridPlaneGeo = new THREE.PlaneGeometry(8.0, 8.0);

        const { frameMergedGeo, grooveGeo } = buildWalnutChessboardGeometries();
        const walnutTex = createWalnutWoodTextures();

        const fallbackBoardTex = createFallbackBoardTexture();
        const boardSurfaceMat = new THREE.MeshStandardMaterial({
          color: '#ffffff',
          map: cachedRectifiedBoardTexture ?? fallbackBoardTex ?? undefined,
          roughness: 0.36,
          metalness: 0.03,
        });

        // Warm textured walnut satin finish matching chess board.png
        const frameMat = new THREE.MeshStandardMaterial({
          color: '#d8c5b4',
          map: walnutTex?.map ?? null,
          roughnessMap: walnutTex?.roughnessMap ?? null,
          bumpMap: walnutTex?.bumpMap ?? null,
          bumpScale: 0.005,
          roughness: 0.88,
          metalness: 0.03,
          envMapIntensity: 0.85,
        });

        // Crisp dark walnut inlaid V-groove bordering the 8x8 square grid
        const grooveMat = new THREE.MeshStandardMaterial({
          color: '#25130a',
          roughness: 0.62,
          metalness: 0.02,
        });

        const selectedMat = new THREE.MeshBasicMaterial({ color: '#e67e22', transparent: true, opacity: 0.52 });
        const lastMoveMat = new THREE.MeshBasicMaterial({ color: '#facc15', transparent: true, opacity: 0.52 });
        const hintMat = new THREE.MeshBasicMaterial({ color: '#10b981', transparent: true, opacity: 0.56 });
        const checkMat = new THREE.MeshBasicMaterial({ color: '#ef4444', transparent: true, opacity: 0.78 });
        const legalDotMat = new THREE.MeshBasicMaterial({ color: '#10b981', transparent: true, opacity: 0.88 });
        const captureRingMat = new THREE.MeshBasicMaterial({ color: '#ef4444', transparent: true, opacity: 0.9 });
        const hitPlaneMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false });

        return {
          boardSurfaceGeo,
          boardUnderSlabGeo,
          highlightPlaneGeo,
          legalCircleGeo,
          captureRingGeo,
          hitGridPlaneGeo,
          frameMergedGeo,
          grooveGeo,
          boardSurfaceMat,
          frameMat,
          grooveMat,
          selectedMat,
          lastMoveMat,
          hintMat,
          checkMat,
          legalDotMat,
          captureRingMat,
          hitPlaneMat,
        };
      })()
    : null;

const _localPoint = new THREE.Vector3();

interface StablePieceEntry extends PieceData {
  stableKey: string;
}

interface CapturingPieceEntry {
  stableKey: string;
  type: PieceType;
  color: PieceColor;
  square: string;
}

export const ChessBoard3D: React.FC = () => {
  const boardGroupRef = useRef<THREE.Group>(null);
  const pointerDownRef = useRef<{ x: number; y: number; time: number; square: string } | null>(null);
  const lastCursorRef = useRef<'auto' | 'pointer'>('auto');

  const pieces = useGameStore((s) => s.pieces);
  const selectedSquare = useGameStore((s) => s.selectedSquare);
  const legalMoves = useGameStore((s) => s.legalMoves);
  const lastMove = useGameStore((s) => s.lastMove);
  const hintMove = useGameStore((s) => s.hintMove);
  const kingInCheckSquare = useGameStore((s) => s.kingInCheckSquare);
  const showLegalMoves = useGameStore((s) => s.showLegalMoves);
  const selectSquare = useGameStore((s) => s.selectSquare);
  const graphicsQuality = useGameStore((s) => s.graphicsQuality);
  const isMobile = useGameStore((s) => s.isMobile);
  const { invalidate } = useThree();

  // Load rectified reference board texture and swap onto boardSurfaceMat
  useEffect(() => {
    if (!boardAssets) return;
    let active = true;
    if (cachedRectifiedBoardTexture) {
      if (boardAssets.boardSurfaceMat.map !== cachedRectifiedBoardTexture) {
        boardAssets.boardSurfaceMat.map = cachedRectifiedBoardTexture;
        boardAssets.boardSurfaceMat.needsUpdate = true;
      }
      invalidate();
      return;
    }

    loadRectifiedBoardTexture()
      .then((tex) => {
        if (!active || !boardAssets) return;
        boardAssets.boardSurfaceMat.map = tex;
        boardAssets.boardSurfaceMat.needsUpdate = true;
        invalidate();
      })
      .catch(() => {
        // Fallback checkerboard remains active if texture load fails
      });

    return () => {
      active = false;
    };
  }, [invalidate]);

  // Preserve stable React keys across moves despite ChessLogicController index renumbering,
  // and spawn short-lived capture-pop ghosts when a piece is captured.
  const prevStableRef = useRef<StablePieceEntry[]>([]);
  const prevLastMoveRef = useRef<{ from: string; to: string } | null>(null);
  const nextUidRef = useRef(1);
  const [capturingPieces, setCapturingPieces] = useState<CapturingPieceEntry[]>([]);

  const stablePieces = useMemo<StablePieceEntry[]>(() => {
    const prev = prevStableRef.current;
    if (prev.length === 0) {
      return pieces.map((p) => ({ ...p, stableKey: `sp_${nextUidRef.current++}` }));
    }

    const usedPrev = new Set<string>();
    const result: Array<StablePieceEntry | null> = new Array(pieces.length).fill(null);

    // 1. Match stationary pieces at identical square + color + type
    const prevBySquare = new Map<string, StablePieceEntry>();
    for (const p of prev) {
      prevBySquare.set(p.square, p);
    }

    for (let i = 0; i < pieces.length; i++) {
      const cur = pieces[i];
      const match = prevBySquare.get(cur.square);
      if (match && match.color === cur.color && match.type === cur.type && !usedPrev.has(match.stableKey)) {
        usedPrev.add(match.stableKey);
        result[i] = { ...cur, stableKey: match.stableKey };
      }
    }

    // 2. Match moved piece via lastMove (from -> to) so it glides smoothly instead of snapping
    if (lastMove) {
      const movedFromPrev = prevBySquare.get(lastMove.from);
      if (movedFromPrev && !usedPrev.has(movedFromPrev.stableKey)) {
        const destIdx = pieces.findIndex((p, idx) => !result[idx] && p.square === lastMove.to);
        if (destIdx !== -1 && pieces[destIdx].color === movedFromPrev.color) {
          usedPrev.add(movedFromPrev.stableKey);
          result[destIdx] = { ...pieces[destIdx], stableKey: movedFromPrev.stableKey };
        }
      }
    }

    // 3. Match any remaining unmatched piece of same color & type (e.g., castling rook)
    const remainingPrev = prev.filter((p) => !usedPrev.has(p.stableKey));
    for (let i = 0; i < pieces.length; i++) {
      if (result[i]) continue;
      const cur = pieces[i];
      const rIdx = remainingPrev.findIndex((p) => p.color === cur.color && p.type === cur.type);
      if (rIdx !== -1) {
        const [matched] = remainingPrev.splice(rIdx, 1);
        usedPrev.add(matched.stableKey);
        result[i] = { ...cur, stableKey: matched.stableKey };
      } else {
        result[i] = { ...cur, stableKey: `sp_${nextUidRef.current++}` };
      }
    }

    return result as StablePieceEntry[];
  }, [pieces, lastMove]);

  // Detect captured piece whenever lastMove advances and trigger brief capture pop-out
  useEffect(() => {
    const prev = prevStableRef.current;
    const prevLast = prevLastMoveRef.current;

    if (
      lastMove &&
      (!prevLast || prevLast.from !== lastMove.from || prevLast.to !== lastMove.to) &&
      prev.length > 0
    ) {
      const moverNow = pieces.find((p) => p.square === lastMove.to);
      const directCaptured = prev.find(
        (p) => p.square === lastMove.to && moverNow && p.color !== moverNow.color
      );
      // En-passant capture check: pawn moved diagonally to empty square, capturing pawn on [toFile, fromRank]
      const epSquare = `${lastMove.to[0]}${lastMove.from[1]}`;
      const epCaptured =
        !directCaptured && moverNow?.type === 'p' && lastMove.from[0] !== lastMove.to[0]
          ? prev.find(
              (p) =>
                p.square === epSquare &&
                p.color !== moverNow.color &&
                p.type === 'p' &&
                !pieces.some((cur) => cur.square === epSquare)
            )
          : undefined;

      const captured = directCaptured ?? epCaptured;
      if (captured) {
        const capKey = `cap_${captured.stableKey}_${Date.now()}`;
        setCapturingPieces((curr) => [
          ...curr.slice(-4),
          {
            stableKey: capKey,
            type: captured.type,
            color: captured.color,
            square: captured.square,
          },
        ]);
      }
    }

    prevStableRef.current = stablePieces;
    prevLastMoveRef.current = lastMove;
  }, [pieces, lastMove, stablePieces]);

  const handleCaptureComplete = useCallback((capKey: string) => {
    setCapturingPieces((curr) => curr.filter((c) => c.stableKey !== capKey));
  }, []);

  // Wake demand renderer immediately whenever board highlights or quality settings change
  useEffect(() => {
    invalidate();
  }, [pieces, selectedSquare, legalMoves, lastMove, hintMove, kingInCheckSquare, showLegalMoves, graphicsQuality, invalidate]);

  // Resolve exact chess square string from a single raycast hit on the 8x8 plane
  const resolveSquareFromHit = (e: ThreeEvent<PointerEvent>): string | null => {
    if (!boardGroupRef.current) return null;
    _localPoint.copy(e.point);
    boardGroupRef.current.worldToLocal(_localPoint);
    const fIdx = Math.floor(_localPoint.x + 4.0);
    const rIdx = Math.floor(4.0 - _localPoint.z);
    if (fIdx < 0 || fIdx > 7 || rIdx < 0 || rIdx > 7) return null;
    return `${FILES[fIdx]}${RANKS[rIdx]}`;
  };

  const selectedCoords = useMemo(() => (selectedSquare ? squareToXZ(selectedSquare) : null), [selectedSquare]);
  const lastMoveFromCoords = useMemo(() => (lastMove ? squareToXZ(lastMove.from) : null), [lastMove]);
  const lastMoveToCoords = useMemo(() => (lastMove ? squareToXZ(lastMove.to) : null), [lastMove]);
  const hintFromCoords = useMemo(() => (hintMove ? squareToXZ(hintMove.from) : null), [hintMove]);
  const hintToCoords = useMemo(() => (hintMove ? squareToXZ(hintMove.to) : null), [hintMove]);
  const checkCoords = useMemo(() => (kingInCheckSquare ? squareToXZ(kingInCheckSquare) : null), [kingInCheckSquare]);

  const legalMarkers = useMemo(() => {
    if (!showLegalMoves || legalMoves.length === 0) return [];
    return legalMoves.map((m) => {
      const [x, z] = squareToXZ(m.to);
      return {
        square: m.to,
        x,
        z,
        isCapture: Boolean(m.captured) || Boolean(m.isEnPassant),
      };
    });
  }, [legalMoves, showLegalMoves]);

  if (!boardAssets) return null;

  const shadowsEnabled = graphicsQuality !== 'low';

  return (
    <group ref={boardGroupRef} position={[0, 1.35, 0]}>
      {/* ==================== SINGLE REFERENCE-TEXTURED 8x8 BOARD SURFACE ==================== */}
      <mesh
        position={[0, 0.06, 0]}
        rotation={[-Math.PI / 2, 0, 0]}
        geometry={boardAssets.boardSurfaceGeo}
        material={boardAssets.boardSurfaceMat}
        receiveShadow={shadowsEnabled}
        raycast={NO_RAYCAST}
      />
      {/* Solid backing slab underneath the textured quad so low camera angles remain opaque */}
      <mesh
        position={[0, 0.025, 0]}
        geometry={boardAssets.boardUnderSlabGeo}
        material={boardAssets.frameMat}
        castShadow={shadowsEnabled}
        receiveShadow={shadowsEnabled}
        raycast={NO_RAYCAST}
      />

      {/* Single 8x8 Raycast Target Plane */}
      <mesh
        position={[0, 0.062, 0]}
        rotation={[-Math.PI / 2, 0, 0]}
        geometry={boardAssets.hitGridPlaneGeo}
        material={boardAssets.hitPlaneMat}
        onPointerDown={(e) => {
          if (
            typeof window !== 'undefined' &&
            window.__lastPinchEndTime &&
            performance.now() - window.__lastPinchEndTime < 350
          ) {
            return;
          }
          const sq = resolveSquareFromHit(e);
          if (sq) {
            pointerDownRef.current = { x: e.clientX, y: e.clientY, time: performance.now(), square: sq };
          }
        }}
        onPointerUp={(e) => {
          const start = pointerDownRef.current;
          pointerDownRef.current = null;
          if (!start) return;

          if (
            typeof window !== 'undefined' &&
            window.__lastPinchEndTime &&
            performance.now() - window.__lastPinchEndTime < 350
          ) {
            return;
          }

          const dx = e.clientX - start.x;
          const dy = e.clientY - start.y;
          const dt = performance.now() - start.time;
          if (Math.hypot(dx, dy) < 12 && dt < 400) {
            e.stopPropagation();
            selectSquare(start.square);
          }
        }}
        onPointerMove={
          isMobile || !showLegalMoves || legalMarkers.length === 0
            ? undefined
            : (e) => {
                const sq = resolveSquareFromHit(e);
                const isLegal = sq ? legalMarkers.some((m) => m.square === sq) : false;
                const next = isLegal ? 'pointer' : 'auto';
                if (lastCursorRef.current !== next) {
                  lastCursorRef.current = next;
                  document.body.style.cursor = next;
                }
              }
        }
        onPointerOut={
          isMobile
            ? undefined
            : () => {
                if (lastCursorRef.current !== 'auto') {
                  lastCursorRef.current = 'auto';
                  document.body.style.cursor = 'auto';
                }
              }
        }
      />

      {/* ==================== ACTIVE SQUARE HIGHLIGHTS & LEGAL MARKERS ==================== */}
      {lastMoveFromCoords && (
        <mesh
          position={[lastMoveFromCoords[0], 0.063, lastMoveFromCoords[1]]}
          rotation={[-Math.PI / 2, 0, 0]}
          geometry={boardAssets.highlightPlaneGeo}
          material={boardAssets.lastMoveMat}
          raycast={NO_RAYCAST}
        />
      )}
      {lastMoveToCoords && (
        <mesh
          position={[lastMoveToCoords[0], 0.063, lastMoveToCoords[1]]}
          rotation={[-Math.PI / 2, 0, 0]}
          geometry={boardAssets.highlightPlaneGeo}
          material={boardAssets.lastMoveMat}
          raycast={NO_RAYCAST}
        />
      )}
      {hintFromCoords && (
        <mesh
          position={[hintFromCoords[0], 0.064, hintFromCoords[1]]}
          rotation={[-Math.PI / 2, 0, 0]}
          geometry={boardAssets.highlightPlaneGeo}
          material={boardAssets.hintMat}
          raycast={NO_RAYCAST}
        />
      )}
      {hintToCoords && (
        <mesh
          position={[hintToCoords[0], 0.064, hintToCoords[1]]}
          rotation={[-Math.PI / 2, 0, 0]}
          geometry={boardAssets.highlightPlaneGeo}
          material={boardAssets.hintMat}
          raycast={NO_RAYCAST}
        />
      )}
      {selectedCoords && (
        <mesh
          position={[selectedCoords[0], 0.065, selectedCoords[1]]}
          rotation={[-Math.PI / 2, 0, 0]}
          geometry={boardAssets.highlightPlaneGeo}
          material={boardAssets.selectedMat}
          raycast={NO_RAYCAST}
        />
      )}
      {checkCoords && (
        <mesh
          position={[checkCoords[0], 0.067, checkCoords[1]]}
          rotation={[-Math.PI / 2, 0, 0]}
          geometry={boardAssets.highlightPlaneGeo}
          material={boardAssets.checkMat}
          raycast={NO_RAYCAST}
        />
      )}
      {legalMarkers.map((m) => (
        <mesh
          key={m.square}
          position={[m.x, 0.068, m.z]}
          rotation={[-Math.PI / 2, 0, 0]}
          geometry={m.isCapture ? boardAssets.captureRingGeo : boardAssets.legalCircleGeo}
          material={m.isCapture ? boardAssets.captureRingMat : boardAssets.legalDotMat}
          raycast={NO_RAYCAST}
        />
      ))}

      {/* ==================== CHAMFERED WALNUT FRAME & INNER INLAID GROOVE ==================== */}
      <mesh
        geometry={boardAssets.frameMergedGeo}
        material={boardAssets.frameMat}
        castShadow={shadowsEnabled}
        receiveShadow={shadowsEnabled}
        raycast={NO_RAYCAST}
      />
      <mesh
        geometry={boardAssets.grooveGeo}
        material={boardAssets.grooveMat}
        receiveShadow={shadowsEnabled}
        raycast={NO_RAYCAST}
      />

      {/* Subtle warm underglow (high/ultra only) */}
      {(graphicsQuality === 'high' || graphicsQuality === 'ultra') && (
        <pointLight position={[0, -0.35, 0]} color="#c6a45c" intensity={0.25} distance={3.0} />
      )}

      {/* ==================== BILLBOARD CHESS PIECES ==================== */}
      <group position={[0, 0.06, 0]}>
        {stablePieces.map((piece) => (
          <ChessPiece3D
            key={piece.stableKey}
            id={piece.id}
            type={piece.type}
            color={piece.color}
            square={piece.square}
          />
        ))}
        {capturingPieces.map((cap) => (
          <ChessPiece3D
            key={cap.stableKey}
            id={cap.stableKey}
            type={cap.type}
            color={cap.color}
            square={cap.square}
            isCaptured
            onCaptureComplete={() => handleCaptureComplete(cap.stableKey)}
          />
        ))}
      </group>
    </group>
  );
};
