import * as THREE from 'three';
import { GraphicsQuality, PieceType } from '../chess/types';
import { mergeTransformedParts } from './geometryUtils';
import type { MergedPieceGeos } from './stauntonLowGeos';

interface LatheZone {
  points: ReadonlyArray<readonly [number, number, number?]>;
  smoothSubdivs?: number;
}

/**
 * Generates a crisp turned-wood BufferGeometry with split normals across sharp lathe creases
 * (collars, coves, undercuts, plinth steps) and gentle parabolic solid-wood block UVs so
 * natural cathedral grain arches appear without mechanical band distortion.
 */
function buildCrispLatheGeometry(
  zones: ReadonlyArray<LatheZone>,
  radialSegs: number,
  totalHeight: number
): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  let vertOffset = 0;

  const sampleSmoothZone = (
    pts: ReadonlyArray<readonly [number, number, number?]>,
    subdivs: number
  ): Array<[number, number, number]> => {
    if (subdivs <= 1 || pts.length < 3) {
      return pts.map(([r, y, ao]) => [r, y, ao ?? 1.0]);
    }
    const out: Array<[number, number, number]> = [];
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[Math.max(0, i - 1)];
      const p1 = pts[i];
      const p2 = pts[i + 1];
      const p3 = pts[Math.min(pts.length - 1, i + 2)];
      const ao1 = p1[2] ?? 1.0;
      const ao2 = p2[2] ?? 1.0;
      for (let s = 0; s < subdivs; s++) {
        const t = s / subdivs;
        const t2 = t * t;
        const t3 = t2 * t;
        const cr = (a: number, b: number, c: number, d: number) =>
          0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
        const r = Math.max(0, cr(p0[0], p1[0], p2[0], p3[0]));
        const y = cr(p0[1], p1[1], p2[1], p3[1]);
        out.push([r, y, ao1 + (ao2 - ao1) * t]);
      }
    }
    const last = pts[pts.length - 1];
    out.push([last[0], last[1], last[2] ?? 1.0]);
    return out;
  };

  for (const zone of zones) {
    const ringPts = sampleSmoothZone(zone.points, zone.smoothSubdivs ?? 1);
    const rows = ringPts.length;
    if (rows < 2) continue;

    const startIdx = vertOffset;
    const stride = radialSegs + 1;

    for (let j = 0; j < rows; j++) {
      const [r, y, ao] = ringPts[j];
      const vCoord = (y + r * 0.16) / totalHeight;
      for (let i = 0; i <= radialSegs; i++) {
        const u = i / radialSegs;
        const theta = u * Math.PI * 2;
        const px = r * Math.sin(theta);
        const pz = r * Math.cos(theta);
        positions.push(px, y, pz);
        uvs.push(u, vCoord);
        colors.push(ao, ao, ao);
        vertOffset++;
      }
    }

    for (let j = 0; j < rows - 1; j++) {
      for (let i = 0; i < radialSegs; i++) {
        const a = startIdx + j * stride + i;
        const b = a + 1;
        const c = a + stride;
        const d = c + 1;
        indices.push(a, b, c);
        indices.push(b, d, c);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();

  // Weld seam vertex normals across theta=0 and theta=2PI within each turned zone cleanly
  const normAttr = geo.getAttribute('normal');
  const posAttr = geo.getAttribute('position');
  const totalVerts = posAttr.count;
  const stride = radialSegs + 1;
  for (let base = 0; base + radialSegs < totalVerts; base += stride) {
    const nx = (normAttr.getX(base) + normAttr.getX(base + radialSegs)) * 0.5;
    const ny = (normAttr.getY(base) + normAttr.getY(base + radialSegs)) * 0.5;
    const nz = (normAttr.getZ(base) + normAttr.getZ(base + radialSegs)) * 0.5;
    const len = Math.hypot(nx, ny, nz) || 1;
    normAttr.setXYZ(base, nx / len, ny / len, nz / len);
    normAttr.setXYZ(base + radialSegs, nx / len, ny / len, nz / len);
  }
  normAttr.needsUpdate = true;

  return geo;
}

// ==================================================================================
// SHARED STAUNTON PEDESTAL GENERATOR (Zero-gap watertight junction endpoints)
// ==================================================================================
function stauntonPedestalZones(
  scaleR: number,
  scaleY: number
): { zones: LatheZone[]; endR: number; endY: number } {
  const s = (r: number, y: number, ao = 1.0): readonly [number, number, number] => [
    r * scaleR,
    y * scaleY,
    ao,
  ];
  const endR = 0.228 * scaleR;
  const endY = 0.492 * scaleY;
  return {
    endR,
    endY,
    zones: [
      // Crisp flat-sided vertical plinth rim
      {
        points: [
          s(0, 0, 0.9),
          s(0.370, 0, 0.94),
          s(0.380, 0.044, 1.0),
          s(0.375, 0.088, 1.0),
        ],
        smoothSubdivs: 1,
      },
      // Cove undercut shadow groove into prominent lower torus molding
      {
        points: [
          s(0.375, 0.088, 0.96),
          s(0.352, 0.130, 0.86),
          s(0.340, 0.162, 0.80),
        ],
        smoothSubdivs: 2,
      },
      // Sweeping lower torus bead curving into sharp stepped shoulder fillet
      {
        points: [
          s(0.340, 0.162, 0.84),
          s(0.374, 0.214, 1.0),
          s(0.370, 0.268, 1.0),
          s(0.326, 0.328, 0.96),
          s(0.268, 0.378, 0.88),
        ],
        smoothSubdivs: 2,
      },
      // Crisp waist fillet ring ending cleanly at exact [endR, endY]
      {
        points: [
          s(0.268, 0.378, 0.86),
          s(0.278, 0.415, 0.98),
          s(0.262, 0.452, 0.94),
          [endR, endY, 0.90],
        ],
        smoothSubdivs: 2,
      },
    ],
  };
}

// ==================================================================================
// 1. PHOTOREALISTIC PAWN (H = 1.165, Base R = 0.306)
// ==================================================================================
function buildPhotorealPawnGeo(radialSegs: number, curveSubdivs: number): THREE.BufferGeometry {
  const ped = stauntonPedestalZones(0.305 / 0.378, 0.39 / 0.492);
  const headPts: Array<readonly [number, number, number]> = [];
  const cy = 0.985;
  const r = 0.180;
  const aStart = -0.98;
  const joinR = r * Math.cos(aStart);
  const joinY = cy + r * Math.sin(aStart);
  const steps = curveSubdivs >= 3 ? 20 : 14;
  for (let i = 0; i <= steps; i++) {
    const a = aStart + (i / steps) * (Math.PI / 2 - aStart);
    headPts.push([Math.max(0, r * Math.cos(a)), cy + r * Math.sin(a), 1.0]);
  }
  headPts.push([0, cy + r, 1.0]);

  const zones: LatheZone[] = [
    ...ped.zones,
    {
      points: [
        [ped.endR, ped.endY, 0.92],
        [0.155, 0.468, 0.98],
        [0.132, 0.562, 1.0],
        [0.114, 0.650, 1.0],
        [0.104, 0.706, 0.88],
      ],
      smoothSubdivs: curveSubdivs,
    },
    {
      points: [
        [0.104, 0.706, 0.80],
        [0.190, 0.742, 0.98],
        [0.194, 0.764, 1.0],
        [0.168, 0.790, 0.96],
        [joinR, joinY, 0.78],
      ],
      smoothSubdivs: 1,
    },
    {
      points: headPts,
      smoothSubdivs: 1,
    },
  ];

  const lathe = buildCrispLatheGeometry(zones, radialSegs, 1.166);
  const merged = mergeTransformedParts([{ geo: lathe }]);
  lathe.dispose();
  return merged;
}

// ==================================================================================
// 2. PHOTOREALISTIC ROOK (H = 1.306, Base R = 0.348)
// ==================================================================================
function buildPhotorealRookGeo(radialSegs: number, curveSubdivs: number): THREE.BufferGeometry {
  const rSegs = Math.max(24, Math.round(radialSegs / 6) * 6);
  const ped = stauntonPedestalZones(0.348 / 0.378, 0.422 / 0.492);
  const zones: LatheZone[] = [
    ...ped.zones,
    {
      points: [
        [ped.endR, ped.endY, 0.88],
        [0.226, 0.448, 0.98],
        [0.204, 0.486, 0.94],
        [0.190, 0.590, 1.0],
        [0.175, 0.735, 1.0],
        [0.164, 0.895, 0.96],
      ],
      smoothSubdivs: curveSubdivs,
    },
    {
      points: [
        [0.164, 0.895, 0.86],
        [0.220, 0.955, 0.96],
        [0.242, 1.005, 1.0],
        [0.244, 1.035, 1.0],
        [0.216, 1.068, 0.84],
      ],
      smoothSubdivs: 2,
    },
    {
      points: [
        [0.216, 1.068, 0.84],
        [0.240, 1.105, 0.98],
        [0.242, 1.196, 1.0],
      ],
      smoothSubdivs: 1,
    },
    {
      points: [
        [0.242, 1.196, 0.96],
        [0.150, 1.196, 0.88],
        [0.146, 1.116, 0.58],
        [0, 1.114, 0.54],
      ],
      smoothSubdivs: 1,
    },
  ];

  const lathe = buildCrispLatheGeometry(zones, rSegs, 1.306);

  const innerR = 0.150;
  const outerR = 0.242;
  const arcHalf = (38 * Math.PI) / 180 / 2;
  const merlonShape = new THREE.Shape();
  merlonShape.absarc(0, 0, outerR, -arcHalf, arcHalf, false);
  merlonShape.absarc(0, 0, innerR, arcHalf, -arcHalf, true);
  merlonShape.closePath();

  const merlonGeo = new THREE.ExtrudeGeometry(merlonShape, {
    depth: 0.104,
    curveSegments: curveSubdivs >= 3 ? 8 : 6,
    bevelEnabled: true,
    bevelThickness: 0.005,
    bevelSize: 0.004,
    bevelSegments: 2,
  });
  merlonGeo.rotateX(-Math.PI / 2);
  merlonGeo.computeVertexNormals();

  const mPos = merlonGeo.getAttribute('position');
  const mUv = new Float32Array(mPos.count * 2);
  for (let i = 0; i < mPos.count; i++) {
    const x = mPos.getX(i);
    const y = mPos.getY(i);
    const z = mPos.getZ(i);
    const rad = Math.hypot(x, z);
    mUv[i * 2] = (Math.atan2(x, z) + Math.PI) / (Math.PI * 2);
    mUv[i * 2 + 1] = (1.194 + y + rad * 0.16) / 1.306;
  }
  merlonGeo.setAttribute('uv', new THREE.BufferAttribute(mUv, 2));

  const parts: Parameters<typeof mergeTransformedParts>[0] = [{ geo: lathe }];
  for (let i = 0; i < 6; i++) {
    const a = (i * Math.PI) / 3 + Math.PI / 2;
    parts.push({ geo: merlonGeo, pos: [0, 1.194, 0], rot: [0, a, 0], ao: 0.98 });
  }
  const merged = mergeTransformedParts(parts);
  lathe.dispose();
  merlonGeo.dispose();
  return merged;
}

// ==================================================================================
// 3. PHOTOREALISTIC BISHOP (H = 1.638, Sleek Teardrop Mitre + Refined Clean Cleft)
// ==================================================================================
function buildPhotorealBishopGeo(
  radialSegs: number,
  curveSubdivs: number,
  cleftSubdivs: number
): THREE.BufferGeometry {
  const ped = stauntonPedestalZones(0.346 / 0.378, 0.428 / 0.492);
  const baseZones: LatheZone[] = [
    ...ped.zones,
    {
      points: [
        [ped.endR, ped.endY, 0.92],
        [0.162, 0.540, 0.98],
        [0.138, 0.675, 1.0],
        [0.122, 0.800, 1.0],
        [0.118, 0.872, 0.86],
      ],
      smoothSubdivs: curveSubdivs,
    },
    {
      points: [
        [0.118, 0.872, 0.80],
        [0.196, 0.906, 0.98],
        [0.224, 0.938, 1.0],
        [0.204, 0.972, 0.98],
        [0.140, 1.004, 0.84],
      ],
      smoothSubdivs: 2,
    },
    {
      points: [
        [0.140, 1.004, 0.84],
        [0.156, 1.028, 0.98],
        [0.132, 1.062, 0.88],
        [0, 1.062, 0.88],
      ],
      smoothSubdivs: 1,
    },
  ];
  const baseLathe = buildCrispLatheGeometry(baseZones, radialSegs, 1.638);

  const uSegs = Math.max(36, radialSegs);
  const vSteps = cleftSubdivs;
  const ovoidPts: THREE.Vector2[] = [new THREE.Vector2(0, 1.060)];
  for (let vi = 0; vi <= vSteps; vi++) {
    const t = vi / vSteps;
    const y = 1.060 + t * 0.462;
    const r =
      t < 0.42
        ? 0.132 + 0.052 * Math.sin((t / 0.42) * (Math.PI / 2))
        : 0.184 * Math.cos(((t - 0.42) / 0.58) * (Math.PI * 0.425));
    ovoidPts.push(new THREE.Vector2(Math.max(0.044, r), y));
  }
  ovoidPts.push(new THREE.Vector2(0, 1.522));

  const rawMitre = new THREE.LatheGeometry(ovoidPts, uSegs);
  rawMitre.computeVertexNormals();
  const nonIdxMitre = rawMitre.index ? rawMitre.toNonIndexed() : rawMitre;

  const rPos = nonIdxMitre.getAttribute('position');
  const rNorm = nonIdxMitre.getAttribute('normal');
  const rUv = nonIdxMitre.getAttribute('uv');

  const pivotY = 1.335;
  const cleftYaw = 0.56;
  const cleftTilt = 0.92;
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
    return [x1, dy * cosTilt - z1 * sinTilt, dy * sinTilt + z1 * cosTilt];
  };
  const toCleftDir = (nx: number, ny: number, nz: number): [number, number, number] => {
    const x1 = nx * cosYaw + nz * sinYaw;
    const z1 = -nx * sinYaw + nz * cosYaw;
    return [x1, ny * cosTilt - z1 * sinTilt, ny * sinTilt + z1 * cosTilt];
  };
  const fromCleft = (px: number, py: number, pz: number): [number, number, number] => {
    const dy = py * cosTilt + pz * sinTilt;
    const z1 = -py * sinTilt + pz * cosTilt;
    return [px * cosYaw - z1 * sinYaw, dy + pivotY, px * sinYaw + z1 * cosYaw];
  };
  const fromCleftDir = (nx: number, ny: number, nz: number): [number, number, number] => {
    const dy = ny * cosTilt + nz * sinTilt;
    const z1 = -ny * sinTilt + nz * cosTilt;
    return [nx * cosYaw - z1 * sinYaw, dy, nx * sinYaw + z1 * cosYaw];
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

  const halfSlotW = 0.015;
  const zBack = 0.014;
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
    const tri: ClipV[] = [0, 1, 2].map((k) => {
      const wx = rPos.getX(i + k);
      const wy = rPos.getY(i + k);
      const wz = rPos.getZ(i + k);
      const rad = Math.hypot(wx, wz);
      return {
        p: toCleft(wx, wy, wz),
        n: toCleftDir(rNorm.getX(i + k), rNorm.getY(i + k), rNorm.getZ(i + k)),
        uv: [rUv.getX(i + k), (wy + rad * 0.16) / 1.638],
      };
    });

    const emitPoly = (poly: ClipV[]) => {
      for (let k = 1; k + 1 < poly.length; k++) {
        pushTri(
          poly[0].p,
          poly[k].p,
          poly[k + 1].p,
          poly[0].n,
          poly[k].n,
          poly[k + 1].n,
          poly[0].uv,
          poly[k].uv,
          poly[k + 1].uv,
          1.0
        );
      }
    };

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

  const roofCenter: [number, number, number] = [0, halfSlotW, zBack];
  for (const [a, b] of roofEdges) pushFlatCleftTri(roofCenter, a, b, [0, -1, 0], 0.58);
  const floorCenter: [number, number, number] = [0, -halfSlotW, zBack];
  for (const [a, b] of floorEdges) pushFlatCleftTri(floorCenter, a, b, [0, 1, 0], 0.62);
  const backCenter: [number, number, number] = [0, 0, zBack];
  for (const [a, b] of backEdges) pushFlatCleftTri(backCenter, a, b, [0, 0, 1], 0.52);

  const roofX = roofEdges.flatMap(([a, b]) => [a, b]).filter((p) => Math.abs(p[2] - zBack) < 1e-3);
  if (roofX.length >= 2) {
    roofX.sort((p, q) => p[0] - q[0]);
    pushFlatCleftTri(backCenter, roofX[0], roofX[roofX.length - 1], [0, 0, 1], 0.52);
  }
  const floorX = floorEdges.flatMap(([a, b]) => [a, b]).filter((p) => Math.abs(p[2] - zBack) < 1e-3);
  if (floorX.length >= 2) {
    floorX.sort((p, q) => p[0] - q[0]);
    pushFlatCleftTri(backCenter, floorX[floorX.length - 1], floorX[0], [0, 0, 1], 0.52);
  }

  const mitreGeo = new THREE.BufferGeometry();
  mitreGeo.setAttribute('position', new THREE.Float32BufferAttribute(outPos, 3));
  mitreGeo.setAttribute('normal', new THREE.Float32BufferAttribute(outNorm, 3));
  mitreGeo.setAttribute('uv', new THREE.Float32BufferAttribute(outUv, 2));
  mitreGeo.setAttribute('color', new THREE.Float32BufferAttribute(outCol, 3));
  rawMitre.dispose();
  if (nonIdxMitre !== rawMitre) nonIdxMitre.dispose();

  const fcy = 1.584;
  const fr = 0.056;
  const faStart = -0.82;
  const fJoinR = fr * Math.cos(faStart);
  const fJoinY = fcy + fr * Math.sin(faStart);
  const finialPts: Array<readonly [number, number, number]> = [
    [0, 1.518, 0.92],
    [0.058, 1.518, 0.96],
    [0.068, 1.534, 1.0],
    [fJoinR, fJoinY, 0.84],
  ];
  const fOrb: Array<readonly [number, number, number]> = [];
  for (let i = 0; i <= 12; i++) {
    const a = faStart + (i / 12) * (Math.PI / 2 - faStart);
    fOrb.push([Math.max(0, fr * Math.cos(a)), fcy + fr * Math.sin(a), 1.0]);
  }
  fOrb.push([0, fcy + fr, 1.0]);

  const finialLathe = buildCrispLatheGeometry(
    [{ points: finialPts }, { points: fOrb }],
    Math.max(20, Math.floor(radialSegs * 0.75)),
    1.638
  );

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

// ==================================================================================
// 4. PHOTOREALISTIC QUEEN (H = 1.923, Double Collar + 8-Arch Scalloped Coronet)
// ==================================================================================
function buildPhotorealQueenGeo(radialSegs: number, curveSubdivs: number): THREE.BufferGeometry {
  const ped = stauntonPedestalZones(0.376 / 0.378, 0.486 / 0.492);
  const baseZones: LatheZone[] = [
    ...ped.zones,
    {
      points: [
        [ped.endR, ped.endY, 0.92],
        [0.175, 0.640, 0.98],
        [0.150, 0.820, 1.0],
        [0.136, 1.000, 1.0],
        [0.134, 1.115, 0.88],
      ],
      smoothSubdivs: curveSubdivs,
    },
    {
      points: [
        [0.134, 1.115, 0.80],
        [0.220, 1.158, 0.98],
        [0.258, 1.196, 1.0],
        [0.236, 1.236, 0.98],
        [0.156, 1.272, 0.82],
      ],
      smoothSubdivs: 2,
    },
    {
      points: [
        [0.156, 1.272, 0.82],
        [0.178, 1.318, 0.98],
        [0.152, 1.365, 0.88],
        [0, 1.365, 0.88],
      ],
      smoothSubdivs: 1,
    },
  ];
  const baseLathe = buildCrispLatheGeometry(baseZones, radialSegs, 1.923);

  const qSegs = Math.max(48, Math.round(radialSegs / 8) * 8);
  const cupRows = 16;
  const cPos: number[] = [];
  const cUv: number[] = [];
  const cCol: number[] = [];
  const cIdx: number[] = [];

  for (let ri = 0; ri <= cupRows; ri++) {
    const t = ri / cupRows;
    for (let ui = 0; ui <= qSegs; ui++) {
      const u = ui / qSegs;
      const theta = u * Math.PI * 2;
      const archWave = Math.pow(0.5 + 0.5 * Math.cos(8 * theta), 0.78) * 2 - 1;
      let r: number;
      let yy: number;
      let ao = 1.0;

      if (t <= 0.62) {
        const k = t / 0.62;
        r = 0.152 + 0.098 * Math.pow(k, 0.72);
        const crestRise = k > 0.38 ? ((k - 0.38) / 0.62) * 0.032 * archWave : 0;
        yy = 1.364 + k * 0.312 + crestRise;
        ao = k > 0.75 && archWave < -0.2 ? 0.92 : 1.0;
      } else if (t <= 0.74) {
        const k = (t - 0.62) / 0.12;
        r = 0.250 - k * 0.022;
        yy = 1.676 + archWave * 0.032 * (1 - k * 0.25) + Math.sin(k * Math.PI) * 0.011;
        ao = 0.96;
      } else {
        const k = (t - 0.74) / 0.26;
        r = 0.228 - k * 0.072;
        yy = 1.676 - k * 0.042 + archWave * 0.024 * (1 - k);
        ao = 0.74 - k * 0.06;
      }

      cPos.push(Math.sin(theta) * r, yy, Math.cos(theta) * r);
      cUv.push(u, (yy + r * 0.16) / 1.923);
      cCol.push(ao, ao, ao);
    }
  }
  const stride = qSegs + 1;
  for (let ri = 0; ri < cupRows; ri++) {
    for (let ui = 0; ui < qSegs; ui++) {
      const a = ri * stride + ui;
      const b = a + stride;
      const c = a + 1;
      const d = b + 1;
      cIdx.push(a, c, b, c, d, b);
    }
  }
  const cupGeo = new THREE.BufferGeometry();
  cupGeo.setAttribute('position', new THREE.Float32BufferAttribute(cPos, 3));
  cupGeo.setAttribute('uv', new THREE.Float32BufferAttribute(cUv, 2));
  cupGeo.setAttribute('color', new THREE.Float32BufferAttribute(cCol, 3));
  cupGeo.setIndex(cIdx);
  cupGeo.computeVertexNormals();

  const fcy = 1.860;
  const fr = 0.063;
  const qStart = -0.80;
  const qJoinR = fr * Math.cos(qStart);
  const qJoinY = fcy + fr * Math.sin(qStart);
  const orbPts: Array<readonly [number, number, number]> = [];
  for (let i = 0; i <= 12; i++) {
    const a = qStart + (i / 12) * (Math.PI / 2 - qStart);
    orbPts.push([Math.max(0, fr * Math.cos(a)), fcy + fr * Math.sin(a), 1.0]);
  }
  orbPts.push([0, fcy + fr, 1.0]);

  const domeLathe = buildCrispLatheGeometry(
    [
      {
        points: [
          [0, 1.634, 0.76],
          [0.158, 1.634, 0.80],
          [0.148, 1.698, 0.96],
          [0.120, 1.754, 1.0],
          [0.072, 1.786, 0.94],
          [0.046, 1.798, 0.82],
        ],
        smoothSubdivs: 2,
      },
      {
        points: [
          [0.046, 1.798, 0.82],
          [0.062, 1.808, 0.98],
          [qJoinR, qJoinY, 0.84],
        ],
      },
      { points: orbPts },
    ],
    Math.max(24, Math.floor(radialSegs * 0.85)),
    1.923
  );

  const merged = mergeTransformedParts([{ geo: baseLathe }, { geo: cupGeo }, { geo: domeLathe }]);
  baseLathe.dispose();
  cupGeo.dispose();
  domeLathe.dispose();
  return merged;
}

// ==================================================================================
// 5. PHOTOREALISTIC KING (H = 2.187, Double Collar + Domed Crown + Crisp Cross Pattée)
// ==================================================================================
function buildPhotorealKingGeo(radialSegs: number, curveSubdivs: number): THREE.BufferGeometry {
  const ped = stauntonPedestalZones(1.0, 1.0);
  const zones: LatheZone[] = [
    ...ped.zones,
    {
      points: [
        [ped.endR, ped.endY, 0.92],
        [0.184, 0.650, 0.98],
        [0.158, 0.825, 1.0],
        [0.146, 1.010, 1.0],
        [0.150, 1.150, 0.88],
      ],
      smoothSubdivs: curveSubdivs,
    },
    {
      points: [
        [0.150, 1.150, 0.80],
        [0.236, 1.196, 0.98],
        [0.270, 1.236, 1.0],
        [0.244, 1.280, 0.98],
        [0.172, 1.322, 0.82],
      ],
      smoothSubdivs: 2,
    },
    {
      points: [
        [0.172, 1.322, 0.82],
        [0.194, 1.366, 0.98],
        [0.174, 1.410, 0.88],
      ],
      smoothSubdivs: 1,
    },
    {
      points: [
        [0.174, 1.410, 0.90],
        [0.214, 1.540, 0.98],
        [0.244, 1.668, 1.0],
        [0.252, 1.728, 1.0],
        [0.238, 1.758, 0.96],
      ],
      smoothSubdivs: curveSubdivs,
    },
    {
      points: [
        [0.238, 1.758, 0.88],
        [0.214, 1.772, 0.98],
        [0.175, 1.800, 1.0],
        [0.112, 1.825, 0.94],
        [0.082, 1.842, 0.84],
      ],
      smoothSubdivs: 2,
    },
    {
      points: [
        [0.082, 1.842, 0.84],
        [0.104, 1.860, 0.98],
        [0.080, 1.882, 0.92],
        [0, 1.882, 0.92],
      ],
    },
  ];
  const lathe = buildCrispLatheGeometry(zones, radialSegs, 2.187);

  const crossShape = new THREE.Shape();
  crossShape.moveTo(-0.044, -0.108);
  crossShape.quadraticCurveTo(-0.025, -0.024, -0.108, -0.046);
  crossShape.quadraticCurveTo(-0.116, 0.0, -0.108, 0.046);
  crossShape.quadraticCurveTo(-0.025, 0.024, -0.044, 0.108);
  crossShape.quadraticCurveTo(0.0, 0.116, 0.044, 0.108);
  crossShape.quadraticCurveTo(0.025, 0.024, 0.108, 0.046);
  crossShape.quadraticCurveTo(0.116, 0.0, 0.108, -0.046);
  crossShape.quadraticCurveTo(0.025, -0.024, 0.044, -0.108);
  crossShape.closePath();

  const crossGeo = new THREE.ExtrudeGeometry(crossShape, {
    depth: 0.048,
    curveSegments: curveSubdivs >= 3 ? 12 : 8,
    bevelEnabled: true,
    bevelThickness: 0.0045,
    bevelSize: 0.004,
    bevelSegments: 2,
  });
  crossGeo.translate(0, 0, -0.024);
  crossGeo.computeVertexNormals();

  const cPos = crossGeo.getAttribute('position');
  const cUv = new Float32Array(cPos.count * 2);
  for (let i = 0; i < cPos.count; i++) {
    const x = cPos.getX(i);
    const y = cPos.getY(i);
    const z = cPos.getZ(i);
    cUv[i * 2] = 0.5 + x * 1.45;
    cUv[i * 2 + 1] = (1.986 + y + Math.hypot(x, z) * 0.16) / 2.187;
  }
  crossGeo.setAttribute('uv', new THREE.BufferAttribute(cUv, 2));

  const orbGeo = new THREE.SphereGeometry(0.042, 16, 12);

  const merged = mergeTransformedParts([
    { geo: lathe },
    { geo: crossGeo, pos: [0, 1.986, 0] },
    { geo: orbGeo, pos: [0, 2.138, 0] },
  ]);
  lathe.dispose();
  crossGeo.dispose();
  orbGeo.dispose();
  return merged;
}

// ==================================================================================
// 6. HIGHEST-PRIORITY: SCULPTED WOODEN STAUNTON KNIGHT (H = 1.517)
// Proud arched stallion silhouette matching white/black studio references: high poll crest
// (y=1.40), steep 44-deg chiseled nasal slope, squared muzzle tip (z=+0.34), deep throat
// undercut + crisp V-notched mouth/chin, carved brow + incised almond eye, recessed nostrils,
// 3 curved dorsal mane V-flutes, and compact broad-rooted sculpted concave-pinna horse ears.
// ==================================================================================

function buildCarvedHorseEar(sideSign: 1 | -1, detailSteps: number): THREE.BufferGeometry {
  const rings = detailSteps >= 2 ? 14 : 10;
  const hSteps = detailSteps >= 2 ? 9 : 6;
  const pos: number[] = [];
  const uv: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];

  // Compact broad-rooted sculpted Staunton horse ear sinking deeply inside cranium poll (0 -> 0.21m)
  for (let hi = 0; hi <= hSteps; hi++) {
    const t = hi / hSteps;
    const taper = Math.pow(1 - t, 0.62);
    const y = t * 0.215;
    const rx = (0.048 * taper + 0.008 * (1 - t)) * (hi === hSteps ? 0 : 1);
    const rzF = (0.046 * taper) * (hi === hSteps ? 0 : 1);
    const rzB = (0.074 * taper) * (hi === hSteps ? 0 : 1);
    const swayZ = -0.014 * Math.sin(t * Math.PI * 0.75);
    const scoopDepth = t > 0.20 && t < 0.88 ? Math.sin(((t - 0.20) / 0.68) * Math.PI) * 0.025 : 0;

    for (let ri = 0; ri <= rings; ri++) {
      const u = ri / rings;
      const phi = u * Math.PI * 2;
      const sinP = Math.sin(phi);
      const cosP = Math.cos(phi);
      let lx = sinP * rx;
      let lz = cosP >= 0 ? cosP * rzF : cosP * rzB;
      let ao = 1.0;

      // Crisp hollowed concave front inner ear scoop
      if (cosP > 0.10 && hi < hSteps) {
        const frontFace = Math.pow(cosP, 1.25);
        lz -= scoopDepth * frontFace;
        ao = 1.0 - 0.42 * frontFace * Math.sin(t * Math.PI);
      }
      lx += sideSign * t * 0.012;
      pos.push(lx, y, lz + swayZ);
      uv.push(0.5 + lx * 1.45, (1.37 + y) / 1.52);
      col.push(ao, ao, ao);
    }
  }

  const stride = rings + 1;
  for (let hi = 0; hi < hSteps; hi++) {
    for (let ri = 0; ri < rings; ri++) {
      const a = hi * stride + ri;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;
      idx.push(a, b, c, b, d, c);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

function buildPhotorealKnightGeo(
  radialSegs: number,
  detailLevel: 1 | 2 | 3
): THREE.BufferGeometry {
  const ped = stauntonPedestalZones(0.356 / 0.378, 0.415 / 0.492);
  const baseLathe = buildCrispLatheGeometry(
    [
      ...ped.zones,
      {
        points: [
          [ped.endR, ped.endY, 0.90],
          [0.258, 0.428, 0.94],
          [0.244, 0.452, 0.96],
          [0, 0.452, 0.96],
        ],
        smoothSubdivs: 1,
      },
    ],
    radialSegs,
    1.517
  );

  interface SpineRow {
    y: number;
    z: number;
    fy: number;
    fz: number;
    rx: number;
    rF: number;
    rB: number;
    maneCrest: number;
    cheekFlat: number;
    mouthCut: number;
    browFlare: number;
    ringAO: number;
  }

  // Proud upright arched neck -> tall cranium poll (top y=1.39) -> steep ~44 deg downward snout slope!
  const rawControlPoints: Array<[number, number, number, number, number, number, number, number, number, number, number]> = [
    // [y, z, fAngleDeg, rx, rF, rB, maneCrest, cheekFlat, mouthCut, browFlare, ao]
    [0.448,  0.000,    0, 0.244, 0.244, 0.244, 0.00, 0.00, 0.00, 0.00, 0.90], // Sits cleanly on base deck
    [0.545,  0.005,   -5, 0.214, 0.278, 0.312, 0.45, 0.14, 0.00, 0.00, 0.98], // Bold breast + dorsal rear flare
    [0.690, -0.025,  -12, 0.178, 0.205, 0.308, 0.85, 0.26, 0.00, 0.00, 1.00], // Lower neck concavity
    [0.855, -0.032,  -20, 0.158, 0.160, 0.295, 0.96, 0.36, 0.00, 0.00, 1.00], // Mid throat arch
    [1.015,  0.002,  -46, 0.148, 0.118, 0.288, 0.94, 0.52, 0.00, 0.35, 0.98], // High proud neck crest + tight throat tuck
    [1.115,  0.032,  -84, 0.144, 0.088, 0.274, 0.24, 0.78, 0.00, 0.88, 1.00], // Broad masseter cheek & solid cranium poll (zero gap under ears!)
    [1.158,  0.092, -116, 0.128, 0.116, 0.218, 0.04, 0.90, 0.00, 1.00, 1.00], // Forehead + supraorbital brow ridge (y=1.35)
    [1.124,  0.155, -130, 0.104, 0.116, 0.154, 0.00, 0.95, 0.06, 0.60, 1.00], // Upper nasal bridge sloping ~44 deg down
    [1.076,  0.222, -134, 0.084, 0.122, 0.110, 0.00, 0.97, 0.20, 0.20, 1.00], // Chiseled jawbone chin edge!
    [1.040,  0.272, -135, 0.075, 0.030, 0.088, 0.00, 0.97, 1.00, 0.04, 0.86], // Deep crisp V-notched mouth cleft!
    [1.016,  0.312, -136, 0.074, 0.072, 0.070, 0.00, 0.98, 0.10, 0.00, 1.00], // Squared upper lip + flared nostril corner
    [0.996,  0.340, -136, 0.062, 0.056, 0.056, 0.00, 0.98, 0.00, 0.00, 0.98], // Crisp chamfered muzzle front bevel
    [0.986,  0.352, -136, 0.035, 0.031, 0.031, 0.00, 0.98, 0.00, 0.00, 0.96], // Flat squared nose face rim
    [0.982,  0.356, -136, 0.000, 0.000, 0.000, 0.00, 0.98, 0.00, 0.00, 0.96], // Closed muzzle tip center
  ];

  const sampleSpine = (s: number): SpineRow => {
    const n = rawControlPoints.length;
    const scaled = Math.max(0, Math.min(1, s)) * (n - 1);
    const i0 = Math.min(n - 2, Math.floor(scaled));
    const f = scaled - i0;
    const h = f * f * (3 - 2 * f);
    const A = rawControlPoints[i0];
    const B = rawControlPoints[i0 + 1];
    const lerp = (k: number) => A[k] + (B[k] - A[k]) * h;
    const ang = (lerp(2) * Math.PI) / 180;
    return {
      y: lerp(0),
      z: lerp(1),
      fy: Math.sin(ang),
      fz: Math.cos(ang),
      rx: lerp(3),
      rF: lerp(4),
      rB: lerp(5),
      maneCrest: lerp(6),
      cheekFlat: lerp(7),
      mouthCut: lerp(8),
      browFlare: lerp(9),
      ringAO: lerp(10),
    };
  };

  const spineSteps = detailLevel === 3 ? 72 : detailLevel === 2 ? 56 : 40;
  const ringSegs = detailLevel === 3 ? 60 : detailLevel === 2 ? 48 : 34;
  const pos: number[] = [];
  const uv: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];

  for (let si = 0; si <= spineSteps; si++) {
    const s = si / spineSteps;
    const row = sampleSpine(s);

    for (let ri = 0; ri <= ringSegs; ri++) {
      const u = ri / ringSegs;
      const phi = u * Math.PI * 2;
      const sinP = Math.sin(phi);
      const cosP = Math.cos(phi);

      let lx = sinP * row.rx;
      let radOut = cosP >= 0 ? cosP * row.rF : cosP * row.rB;
      let ao = row.ringAO;

      // A. Chiseled Planar Wood Facets on Head & Nasal Bridge
      if (row.cheekFlat > 0.05) {
        if (cosP < -0.55) {
          const bridgeT = Math.min(1, (-cosP - 0.55) / 0.45);
          radOut *= 1 - 0.14 * row.cheekFlat * Math.pow(bridgeT, 1.5);
          lx *= 1 - 0.14 * row.cheekFlat * bridgeT;
        }
        if (row.browFlare > 0.05 && Math.abs(sinP) > 0.42) {
          const cheekEnv = Math.pow(Math.abs(sinP), 1.35) * row.browFlare;
          if (cosP > -0.25 && cosP < 0.65) {
            lx *= 1 + 0.15 * cheekEnv * Math.max(0, 1 - Math.abs(cosP - 0.25) / 0.65);
          }
          if (cosP < 0.1 && cosP > -0.65) {
            lx *= 1 - 0.08 * row.cheekFlat;
          }
        }
      }

      // B. Sculpted Dorsal Mane Ridge & 3 Crisp Vertical Carved V-Flutes down Neck Flanks
      if (row.maneCrest > 0.02 && cosP < 0) {
        const backPow = Math.pow(-cosP, 1.45);
        lx *= 1 - 0.58 * row.maneCrest * backPow;
        if (cosP < -0.92) {
          radOut *= 1 - 0.03 * row.maneCrest;
        }
        const absAngFromBack = Math.abs(Math.abs(phi - Math.PI));
        if (absAngFromBack > 0.14 && absAngFromBack < 0.98) {
          const phase = ((absAngFromBack - 0.14) / 0.84) * Math.PI * 3;
          const groove = Math.pow(Math.max(0, Math.sin(phase)), 2.2);
          const env = Math.sin(((absAngFromBack - 0.14) / 0.84) * Math.PI) * row.maneCrest;
          const carve = groove * env;
          lx *= 1 - 0.23 * carve;
          radOut *= 1 - 0.06 * carve;
          ao -= 0.46 * carve;
        }
      }

      // C. Crisp V-Notched Open Mouth Cleft & Chin Separation
      if (row.mouthCut > 0.02 && cosP > 0.18) {
        const mouthBand = Math.pow((cosP - 0.18) / 0.82, 1.25) * row.mouthCut;
        radOut *= 1 - 0.68 * mouthBand;
        lx *= 1 - 0.18 * mouthBand;
        ao -= 0.50 * mouthBand;
      }

      // D. Crisp Sculpted Supraorbital Brow + Incised Almond Eye Groove (wide enough to span vertex rings!)
      if (s > 0.36 && s < 0.68 && cosP < 0.12 && Math.abs(sinP) > 0.35) {
        const dS = (s - 0.505) / 0.064;
        const absSide = Math.abs(Math.abs(phi - Math.PI));
        const dP = (absSide - 0.82) / 0.28;
        const uE = dS * 0.86 + dP * 0.51;
        const vE = -dS * 0.51 + dP * 0.86;
        const eyeDist = Math.hypot(uE * 0.88, vE * 1.42);

        if (eyeDist > 1.0 && eyeDist < 1.95 && absSide < 0.80) {
          const browW = Math.exp(-Math.pow((eyeDist - 1.35) / 0.38, 2));
          lx += Math.sign(sinP) * 0.011 * browW;
          radOut -= 0.005 * browW;
        }
        if (eyeDist >= 0.46 && eyeDist <= 1.24) {
          const ringW = Math.exp(-Math.pow((eyeDist - 0.85) / 0.28, 2));
          lx -= Math.sign(sinP) * 0.011 * ringW;
          ao -= 0.54 * ringW;
        } else if (eyeDist < 0.46) {
          lx -= Math.sign(sinP) * 0.002;
          ao = Math.min(ao, 0.94);
        }
        // Crisp diagonal eyebrow accent nick just behind/above the eye
        const dBrowS = (s - 0.445) / 0.042;
        const dBrowP = (absSide - 0.58) / 0.135;
        if (Math.abs(dBrowS) < 1.2 && Math.abs(dBrowP - dBrowS * 0.42) < 0.6) {
          const nickW = Math.max(0, 1 - Math.abs(dBrowS)) * Math.max(0, 1 - Math.abs(dBrowP - dBrowS * 0.42) * 1.6);
          lx -= Math.sign(sinP) * 0.008 * nickW;
          ao -= 0.48 * nickW;
        }
      }

      // E. Flared Nostril Wing & Recessed Nostril Cavities on Snout Corners
      if (s > 0.68 && s < 0.94 && cosP < 0.10 && Math.abs(sinP) > 0.30) {
        const dS = (s - 0.815) / 0.056;
        const absSide = Math.abs(Math.abs(phi - Math.PI));
        const dP = (absSide - 0.88) / 0.30;
        const nosDist = Math.hypot(dS, dP);
        if (nosDist < 1.25) {
          const pitW = Math.exp(-nosDist * nosDist * 2.0);
          lx -= Math.sign(sinP) * 0.012 * pitW;
          radOut += 0.006 * pitW;
          ao -= 0.52 * pitW;
        }
      }

      const wy = row.y + radOut * row.fy;
      const wz = row.z + radOut * row.fz;
      pos.push(lx, wy, wz);
      uv.push(0.5 + lx * 1.48 + (u - 0.5) * 0.28, (wy + Math.abs(wz) * 0.16) / 1.517);
      col.push(ao, ao, ao);
    }
  }

  const stride = ringSegs + 1;
  for (let si = 0; si < spineSteps; si++) {
    for (let ri = 0; ri < ringSegs; ri++) {
      const a = si * stride + ri;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;
      idx.push(a, b, c);
      idx.push(b, d, c);
    }
  }

  const bodyGeo = new THREE.BufferGeometry();
  bodyGeo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  bodyGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  bodyGeo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  bodyGeo.setIndex(idx);
  bodyGeo.computeVertexNormals();

  const normAttr = bodyGeo.getAttribute('normal');
  for (let si = 0; si <= spineSteps; si++) {
    const base = si * stride;
    const nx = (normAttr.getX(base) + normAttr.getX(base + ringSegs)) * 0.5;
    const ny = (normAttr.getY(base) + normAttr.getY(base + ringSegs)) * 0.5;
    const nz = (normAttr.getZ(base) + normAttr.getZ(base + ringSegs)) * 0.5;
    const len = Math.hypot(nx, ny, nz) || 1;
    normAttr.setXYZ(base, nx / len, ny / len, nz / len);
    normAttr.setXYZ(base + ringSegs, nx / len, ny / len, nz / len);
  }
  normAttr.needsUpdate = true;

  // 3. Broad-rooted compact sculpted concave-pinna ears rooted 6cm deep inside wide cranium poll (peaking ~1.505m, zero gap)
  const leftEar = buildCarvedHorseEar(-1, detailLevel);
  const rightEar = buildCarvedHorseEar(1, detailLevel);

  const merged = mergeTransformedParts([
    { geo: baseLathe },
    { geo: bodyGeo },
    { geo: leftEar, pos: [-0.042, 1.295, -0.004], rot: [0.16, 0.20, 0.08] },
    { geo: rightEar, pos: [0.042, 1.295, -0.004], rot: [0.16, -0.20, -0.08] },
  ]);

  baseLathe.dispose();
  bodyGeo.dispose();
  leftEar.dispose();
  rightEar.dispose();
  return merged;
}

/**
 * Generates level-of-detail photorealistic Staunton piece geometries for Medium, High, and Ultra tiers.
 */
export function buildPhotorealPieceGeos(
  quality: Exclude<GraphicsQuality, 'low'>
): Record<PieceType, MergedPieceGeos> {
  const isUltra = quality === 'ultra';
  const isHigh = quality === 'high';

  const radialSegs = isUltra ? 64 : isHigh ? 48 : 36;
  const feltSegs = isUltra ? 32 : isHigh ? 24 : 20;
  const curveSubdivs = isUltra ? 3 : 2;
  const cleftSubdivs = isUltra ? 26 : isHigh ? 22 : 16;
  const knightDetail: 1 | 2 | 3 = isUltra ? 3 : isHigh ? 2 : 1;

  const makeFelt = (r: number) => {
    const g = new THREE.CylinderGeometry(r, r, 0.008, feltSegs);
    g.translate(0, 0.004, 0);
    return g;
  };

  return {
    p: { wood: buildPhotorealPawnGeo(radialSegs, curveSubdivs), felt: makeFelt(0.300) },
    r: { wood: buildPhotorealRookGeo(radialSegs, curveSubdivs), felt: makeFelt(0.344) },
    n: { wood: buildPhotorealKnightGeo(radialSegs, knightDetail), felt: makeFelt(0.352) },
    b: { wood: buildPhotorealBishopGeo(radialSegs, curveSubdivs, cleftSubdivs), felt: makeFelt(0.340) },
    q: { wood: buildPhotorealQueenGeo(radialSegs, curveSubdivs), felt: makeFelt(0.370) },
    k: { wood: buildPhotorealKingGeo(radialSegs, curveSubdivs), felt: makeFelt(0.376) },
  };
}
