import React, { useRef, useMemo, useEffect, useCallback } from 'react';
import { ThreeEvent, useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { PieceColor, PieceType } from '../chess/types';
import { useGameStore } from '../store/gameStore';
import { NO_RAYCAST } from '../utils/geometryUtils';
import { getMaterialForPieceColor, getPieceBundleForQuality } from '../utils/stauntonMaterials';

// ==================================================================================
// FAST O(1) BOUNDING-BOX RAYCAST PROXIES FOR ALL 6 STAUNTON PIECE SILHOUETTES
// ==================================================================================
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

// Rests flush atop board surface & square highlight planes (0.068 local) without clipping or floating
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

    const bundle = getPieceBundleForQuality(graphicsQuality);

    const [targetX, targetZ] = useMemo(() => squareToCoords(square), [square]);
    // Freeze initial JSX position so R3F updates don't snap position before useFrame damps moves
    const initialPosition = useMemo<[number, number, number]>(() => [targetX, BASE_REST_Y, targetZ], []);

    // Angle Knights ~55 deg forward-sideways toward opponent so BOTH b/g Knights show a rich 3/4 profile
    const pieceYaw = type === 'n' ? (color === 'w' ? Math.PI + 0.96 : 0.96) : 0;

    const sharedWoodMat = bundle ? getMaterialForPieceColor(bundle, color) : null;

    // Captured pieces clone shared material temporarily so opacity fades out independently
    const captureMats = useMemo(() => {
      if (!isCaptured || !bundle || !sharedWoodMat) return null;
      const wood = sharedWoodMat.clone();
      wood.transparent = true;
      wood.opacity = 1;
      const felt = bundle.emeraldFeltMat.clone();
      felt.transparent = true;
      felt.opacity = 1;
      return { wood, felt };
    }, [isCaptured, bundle, sharedWoodMat]);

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

    if (!bundle || !sharedWoodMat) return null;

    const pieceGeo = bundle.geos[type];
    const woodMat = captureMats ? captureMats.wood : sharedWoodMat;
    const feltMat = captureMats ? captureMats.felt : bundle.emeraldFeltMat;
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
        {isSelected && (
          <mesh
            position={[0, 0.003, 0]}
            rotation={[-Math.PI / 2, 0, 0]}
            geometry={bundle.selectionRingGeo}
            material={bundle.selectionRingMat}
            raycast={NO_RAYCAST}
          />
        )}
      </group>
    );
  }
);
