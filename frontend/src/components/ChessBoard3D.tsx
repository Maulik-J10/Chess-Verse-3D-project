import React, { useRef, useMemo, useEffect, useState, useCallback } from 'react';
import { useThree, ThreeEvent } from '@react-three/fiber';
import * as THREE from 'three';
import { useGameStore } from '../store/gameStore';
import { ChessPiece3D } from './ChessPiece3D';
import { mergeTransformedParts, NO_RAYCAST } from '../utils/geometryUtils';
import { PieceColor, PieceData, PieceType } from '../chess/types';

// Files and Ranks
const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
const RANKS = ['1', '2', '3', '4', '5', '6', '7', '8'];

const BOARD_REF_URL = '/assets/refs/chess board.png';

// Exact 8x8 playing-grid corners measured in References/chess board.png (2400 x 1792),
// inset ~2px inside the dark border groove: [TL(a8), TR(h8), BR(h1), BL(a1)].
const BOARD_GRID_CORNERS: ReadonlyArray<readonly [number, number]> = [
  [530.5, 267.5],
  [1869.5, 267.5],
  [2074.5, 1260.0],
  [324.5, 1260.0],
];

function squareToXZ(square: string): [number, number] {
  if (!square || square.length < 2) return [0, 0];
  const fIdx = square.charCodeAt(0) - 97;
  const rIdx = parseInt(square[1], 10) - 1;
  return [fIdx - 3.5, 3.5 - rIdx];
}

/**
 * Solves 8-parameter projective homography mapping normalized [0..1]^2 -> source pixel (x, y).
 */
function solveHomography(
  dstPts: ReadonlyArray<readonly [number, number]>,
  srcPts: ReadonlyArray<readonly [number, number]>
): number[] {
  const mat: number[][] = [];
  for (let i = 0; i < 4; i++) {
    const [u, v] = dstPts[i];
    const [x, y] = srcPts[i];
    mat.push([u, v, 1, 0, 0, 0, -u * x, -v * x, x]);
    mat.push([0, 0, 0, u, v, 1, -u * y, -v * y, y]);
  }

  // Gaussian elimination with partial pivoting
  const n = 8;
  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    let maxAbs = Math.abs(mat[col][col]);
    for (let row = col + 1; row < n; row++) {
      const val = Math.abs(mat[row][col]);
      if (val > maxAbs) {
        maxAbs = val;
        pivotRow = row;
      }
    }
    if (pivotRow !== col) {
      const tmp = mat[col];
      mat[col] = mat[pivotRow];
      mat[pivotRow] = tmp;
    }

    const pivot = mat[col][col] || 1e-12;
    for (let k = col; k <= n; k++) {
      mat[col][k] /= pivot;
    }
    for (let row = 0; row < n; row++) {
      if (row === col) continue;
      const factor = mat[row][col];
      if (factor === 0) continue;
      for (let k = col; k <= n; k++) {
        mat[row][k] -= factor * mat[col][k];
      }
    }
  }

  return mat.map((row) => row[n]);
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
      const srcW = img.naturalWidth || 2400;
      const srcH = img.naturalHeight || 1792;
      const srcCanvas = document.createElement('canvas');
      srcCanvas.width = srcW;
      srcCanvas.height = srcH;
      const srcCtx = srcCanvas.getContext('2d');
      if (!srcCtx) {
        reject(new Error('Failed to create 2D context for board texture'));
        return;
      }
      srcCtx.drawImage(img, 0, 0, srcW, srcH);
      const srcData = srcCtx.getImageData(0, 0, srcW, srcH).data;

      const outSize = 1024;
      const outCanvas = document.createElement('canvas');
      outCanvas.width = outSize;
      outCanvas.height = outSize;
      const outCtx = outCanvas.getContext('2d');
      if (!outCtx) {
        reject(new Error('Failed to create output 2D context for board texture'));
        return;
      }
      const outImg = outCtx.createImageData(outSize, outSize);
      const dstData = outImg.data;

      const scaleX = srcW / 2400;
      const scaleY = srcH / 1792;
      const scaledCorners = BOARD_GRID_CORNERS.map(
        ([x, y]) => [x * scaleX, y * scaleY] as const
      );
      const [h0, h1, h2, h3, h4, h5, h6, h7] = solveHomography(
        [
          [0, 0],
          [1, 0],
          [1, 1],
          [0, 1],
        ],
        scaledCorners
      );

      const maxSrcX = srcW - 2;
      const maxSrcY = srcH - 2;

      for (let py = 0; py < outSize; py++) {
        const v = (py + 0.5) / outSize;
        const rowOffset = py * outSize;
        for (let px = 0; px < outSize; px++) {
          const u = (px + 0.5) / outSize;
          const denom = h6 * u + h7 * v + 1;
          const sx = (h0 * u + h1 * v + h2) / denom;
          const sy = (h3 * u + h4 * v + h5) / denom;

          const x0 = Math.max(0, Math.min(maxSrcX, sx | 0));
          const y0 = Math.max(0, Math.min(maxSrcY, sy | 0));
          const fx = Math.max(0, Math.min(1, sx - x0));
          const fy = Math.max(0, Math.min(1, sy - y0));
          const invFx = 1 - fx;
          const invFy = 1 - fy;

          const i00 = (y0 * srcW + x0) * 4;
          const i10 = i00 + 4;
          const i01 = i00 + srcW * 4;
          const i11 = i01 + 4;

          const w00 = invFx * invFy;
          const w10 = fx * invFy;
          const w01 = invFx * fy;
          const w11 = fx * fy;

          const outIdx = (rowOffset + px) * 4;
          dstData[outIdx] =
            srcData[i00] * w00 + srcData[i10] * w10 + srcData[i01] * w01 + srcData[i11] * w11;
          dstData[outIdx + 1] =
            srcData[i00 + 1] * w00 +
            srcData[i10 + 1] * w10 +
            srcData[i01 + 1] * w01 +
            srcData[i11 + 1] * w11;
          dstData[outIdx + 2] =
            srcData[i00 + 2] * w00 +
            srcData[i10 + 2] * w10 +
            srcData[i01 + 2] * w01 +
            srcData[i11 + 2] * w11;
          dstData[outIdx + 3] = 255;
        }
      }

      outCtx.putImageData(outImg, 0, 0);

      const texture = new THREE.CanvasTexture(outCanvas);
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
    img.src = BOARD_REF_URL;
  });

  return boardTexturePromise;
}

if (typeof document !== 'undefined') {
  void loadRectifiedBoardTexture();
}

// ==================================================================================
// REFERENCE-TEXTURED CHESSBOARD ASSETS
// Single 8x8 playing-surface plane mapped from rectified References/chess board.png,
// framed with warm dark walnut bevels & subtle champagne-gold beading.
// ==================================================================================
const boardAssets =
  typeof document !== 'undefined'
    ? (() => {
        const boardSurfaceGeo = new THREE.PlaneGeometry(8.0, 8.0);
        const boardUnderSlabGeo = new THREE.BoxGeometry(8.04, 0.12, 8.04);
        const highlightPlaneGeo = new THREE.PlaneGeometry(0.96, 0.96);
        const legalCircleGeo = new THREE.CircleGeometry(0.16, 18);
        const captureRingGeo = new THREE.RingGeometry(0.32, 0.42, 22);
        const hitGridPlaneGeo = new THREE.PlaneGeometry(8.0, 8.0);

        // Flush-mitered walnut frame & undercarriage surrounding the 8x8 playing area
        const nsBorder = new THREE.BoxGeometry(9.6, 0.15, 0.72);
        const ewBorder = new THREE.BoxGeometry(0.72, 0.15, 8.16);
        const underBase = new THREE.BoxGeometry(9.16, 0.16, 9.16);
        const underBevel = new THREE.BoxGeometry(8.4, 0.12, 8.4);
        const frameMergedGeo = mergeTransformedParts([
          { geo: nsBorder, pos: [0, 0.035, -4.44] },
          { geo: nsBorder, pos: [0, 0.035, 4.44] },
          { geo: ewBorder, pos: [-4.44, 0.035, 0] },
          { geo: ewBorder, pos: [4.44, 0.035, 0] },
          { geo: underBase, pos: [0, -0.09, 0] },
          { geo: underBevel, pos: [0, -0.22, 0] },
        ]);
        nsBorder.dispose();
        ewBorder.dispose();
        underBase.dispose();
        underBevel.dispose();

        // Inner & outer subtle champagne-gold accent trim
        const nsInnerGold = new THREE.BoxGeometry(8.16, 0.025, 0.07);
        const ewInnerGold = new THREE.BoxGeometry(0.07, 0.025, 8.0);
        const nsOuterGold = new THREE.BoxGeometry(9.68, 0.15, 0.04);
        const ewOuterGold = new THREE.BoxGeometry(0.04, 0.15, 9.6);
        const goldMergedGeo = mergeTransformedParts([
          { geo: nsInnerGold, pos: [0, 0.055, -4.04] },
          { geo: nsInnerGold, pos: [0, 0.055, 4.04] },
          { geo: ewInnerGold, pos: [-4.04, 0.055, 0] },
          { geo: ewInnerGold, pos: [4.04, 0.055, 0] },
          { geo: nsOuterGold, pos: [0, 0.035, -4.82] },
          { geo: nsOuterGold, pos: [0, 0.035, 4.82] },
          { geo: ewOuterGold, pos: [-4.82, 0.035, 0] },
          { geo: ewOuterGold, pos: [4.82, 0.035, 0] },
        ]);
        nsInnerGold.dispose();
        ewInnerGold.dispose();
        nsOuterGold.dispose();
        ewOuterGold.dispose();

        const fallbackBoardTex = createFallbackBoardTexture();
        const boardSurfaceMat = new THREE.MeshStandardMaterial({
          color: '#ffffff',
          map: cachedRectifiedBoardTexture ?? fallbackBoardTex ?? undefined,
          roughness: 0.28,
          metalness: 0.04,
        });

        // Warm walnut frame matching chess board.png
        const frameMat = new THREE.MeshStandardMaterial({
          color: '#462b1b',
          roughness: 0.38,
          metalness: 0.06,
        });
        const goldTrimMat = new THREE.MeshStandardMaterial({
          color: '#b8944f',
          metalness: 0.85,
          roughness: 0.24,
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
          goldMergedGeo,
          boardSurfaceMat,
          frameMat,
          goldTrimMat,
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
        position={[0, -0.001, 0]}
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

      {/* ==================== WALNUT BOARD FRAME & GOLD BEADING ==================== */}
      <mesh
        geometry={boardAssets.frameMergedGeo}
        material={boardAssets.frameMat}
        castShadow={shadowsEnabled}
        receiveShadow={shadowsEnabled}
        raycast={NO_RAYCAST}
      />
      <mesh
        geometry={boardAssets.goldMergedGeo}
        material={boardAssets.goldTrimMat}
        castShadow={shadowsEnabled}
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
