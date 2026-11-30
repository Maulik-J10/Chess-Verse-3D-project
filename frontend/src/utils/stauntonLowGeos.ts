import * as THREE from 'three';
import { PieceType } from '../chess/types';
import { mergeTransformedParts } from './geometryUtils';

export interface MergedPieceGeos {
  wood: THREE.BufferGeometry;
  felt: THREE.BufferGeometry;
}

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

function buildLowPawnGeo(latheSegs: number): THREE.BufferGeometry {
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
    if (y > 0.12 && y < 0.15 && rad < 0.282) return 0.84;
    if (y > 0.80 && y < 0.84 && rad < 0.125) return 0.80;
    return 1.0;
  });
  const merged = mergeTransformedParts([{ geo: lathe }]);
  lathe.dispose();
  return merged;
}

function buildLowRookGeo(): THREE.BufferGeometry {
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
  const lathe = new THREE.LatheGeometry(pts, 24);
  lathe.computeVertexNormals();
  applyLatheVertexAO(lathe, (y, rad) => {
    if (y >= 1.125 && rad < 0.166) return 0.60;
    if (y > 0.14 && y < 0.17 && rad < 0.316) return 0.86;
    if (y > 1.07 && y < 1.11 && rad < 0.225) return 0.85;
    return 1.0;
  });

  const innerR = 0.158;
  const outerR = 0.237;
  const arcHalf = (36 * Math.PI) / 180 / 2;
  const merlonShape = new THREE.Shape();
  merlonShape.absarc(0, 0, outerR, -arcHalf, arcHalf, false);
  merlonShape.absarc(0, 0, innerR, arcHalf, -arcHalf, true);
  merlonShape.closePath();

  const merlonGeo = new THREE.ExtrudeGeometry(merlonShape, {
    depth: 0.106,
    curveSegments: 4,
    bevelEnabled: true,
    bevelThickness: 0.004,
    bevelSize: 0.003,
    bevelSegments: 1,
  });
  merlonGeo.rotateX(-Math.PI / 2);
  merlonGeo.computeVertexNormals();

  const mPos = merlonGeo.getAttribute('position');
  const mUv = new Float32Array(mPos.count * 2);
  for (let i = 0; i < mPos.count; i++) {
    mUv[i * 2] = (Math.atan2(mPos.getX(i), mPos.getZ(i)) + Math.PI) / (Math.PI * 2);
    mUv[i * 2 + 1] = (1.196 + mPos.getY(i)) / 1.31;
  }
  merlonGeo.setAttribute('uv', new THREE.BufferAttribute(mUv, 2));

  const parts: Parameters<typeof mergeTransformedParts>[0] = [{ geo: lathe }];
  for (let i = 0; i < 6; i++) {
    parts.push({ geo: merlonGeo, pos: [0, 1.196, 0], rot: [0, (i * Math.PI) / 3 + Math.PI / 2, 0], ao: 0.98 });
  }
  const merged = mergeTransformedParts(parts);
  lathe.dispose();
  merlonGeo.dispose();
  return merged;
}

function buildLowBishopGeo(latheSegs: number): THREE.BufferGeometry {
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

  const ovoidPts: THREE.Vector2[] = [new THREE.Vector2(0, 1.072)];
  for (let vi = 0; vi <= 16; vi++) {
    const t = vi / 16;
    const y = 1.072 + t * 0.450;
    const r =
      t < 0.48
        ? 0.130 + 0.055 * Math.sin((t / 0.48) * (Math.PI / 2))
        : 0.185 * Math.cos(((t - 0.48) / 0.52) * (Math.PI * 0.415));
    ovoidPts.push(new THREE.Vector2(Math.max(0.048, r), y));
  }
  ovoidPts.push(new THREE.Vector2(0, 1.522));
  const mitreLathe = new THREE.LatheGeometry(ovoidPts, 24);
  mitreLathe.computeVertexNormals();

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
  const finialLathe = new THREE.LatheGeometry(finialPts, 16);
  finialLathe.computeVertexNormals();

  const merged = mergeTransformedParts([{ geo: baseLathe, ao: 1.0 }, { geo: mitreLathe, ao: 1.0 }, { geo: finialLathe, ao: 1.0 }]);
  baseLathe.dispose();
  mitreLathe.dispose();
  finialLathe.dispose();
  return merged;
}

function buildLowQueenGeo(latheSegs: number): THREE.BufferGeometry {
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

  const qSegs = 32;
  const cupPts: Array<{ r: number; y: number; ampY: number; ampR: number; ao: number }> = [];
  for (let i = 0; i <= 7; i++) {
    const t = i / 7;
    const y = 1.402 + t * 0.305;
    const r = 0.156 + 0.090 * Math.pow(t, 0.78);
    cupPts.push({ r, y, ampY: t > 0.45 ? (t - 0.45) * 0.062 : 0, ampR: t > 0.55 ? (t - 0.55) * 0.016 : 0, ao: 1.0 });
  }
  cupPts.push({ r: 0.236, y: 1.712, ampY: 0.032, ampR: 0.008, ao: 0.98 });
  cupPts.push({ r: 0.214, y: 1.690, ampY: 0.022, ampR: 0.004, ao: 0.88 });
  cupPts.push({ r: 0.185, y: 1.655, ampY: 0.006, ampR: 0.0, ao: 0.72 });
  cupPts.push({ r: 0.155, y: 1.648, ampY: 0.0, ampR: 0.0, ao: 0.74 });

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
      cPos.push(Math.sin(theta) * (pt.r + wave * pt.ampR), pt.y + wave * pt.ampY, Math.cos(theta) * (pt.r + wave * pt.ampR));
      cUv.push(u, 0.72 + (ri / rowCount) * 0.18);
      cCol.push(pt.ao, pt.ao, pt.ao);
    }
  }
  const stride = qSegs + 1;
  for (let ri = 0; ri < rowCount - 1; ri++) {
    for (let ui = 0; ui < qSegs; ui++) {
      const a = ri * stride + ui;
      cIdx.push(a, a + 1, a + stride, a + 1, a + stride + 1, a + stride);
    }
  }
  const cupGeo = new THREE.BufferGeometry();
  cupGeo.setAttribute('position', new THREE.Float32BufferAttribute(cPos, 3));
  cupGeo.setAttribute('uv', new THREE.Float32BufferAttribute(cUv, 2));
  cupGeo.setAttribute('color', new THREE.Float32BufferAttribute(cCol, 3));
  cupGeo.setIndex(cIdx);
  cupGeo.computeVertexNormals();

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
  const domeLathe = new THREE.LatheGeometry(domePts, 18);
  domeLathe.computeVertexNormals();

  const merged = mergeTransformedParts([{ geo: baseLathe, ao: 1.0 }, { geo: cupGeo, ao: 1.0 }, { geo: domeLathe, ao: 1.0 }]);
  baseLathe.dispose();
  cupGeo.dispose();
  domeLathe.dispose();
  return merged;
}

function buildLowKingGeo(latheSegs: number): THREE.BufferGeometry {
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
    curveSegments: 5,
    bevelEnabled: true,
    bevelThickness: 0.008,
    bevelSize: 0.007,
    bevelSegments: 1,
  });
  crossGeo.translate(0, 0, -0.024);
  crossGeo.computeVertexNormals();
  const cPos = crossGeo.getAttribute('position');
  const cUv = new Float32Array(cPos.count * 2);
  for (let i = 0; i < cPos.count; i++) {
    cUv[i * 2] = 0.5 + cPos.getX(i) * 1.4;
    cUv[i * 2 + 1] = 0.88 + cPos.getY(i) * 0.45;
  }
  crossGeo.setAttribute('uv', new THREE.BufferAttribute(cUv, 2));

  const orbGeo = new THREE.SphereGeometry(0.042, 10, 8);
  const merged = mergeTransformedParts([
    { geo: lathe, ao: 1.0 },
    { geo: crossGeo, pos: [0, 1.992, 0], ao: 1.0 },
    { geo: orbGeo, pos: [0, 2.144, 0], ao: 1.0 },
  ]);
  lathe.dispose();
  crossGeo.dispose();
  orbGeo.dispose();
  return merged;
}

function buildLowKnightGeo(latheSegs: number): THREE.BufferGeometry {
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

  const sampleStations = <T extends number[]>(stations: T[], t: number): number[] => {
    const scaled = Math.max(0, Math.min(1, t)) * (stations.length - 1);
    const i0 = Math.min(stations.length - 2, Math.floor(scaled));
    const f = scaled - i0;
    const s = f * f * (3 - 2 * f);
    return stations[i0].map((v, k) => v + (stations[i0 + 1][k] - v) * s);
  };

  const uSegs = 24;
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
  const neckRows = 16;
  const nPos: number[] = [];
  const nUv: number[] = [];
  const nCol: number[] = [];
  const nIdx: number[] = [];
  for (let vi = 0; vi <= neckRows; vi++) {
    const [y, cz, rx, rzF, rzB, pinch, maneD] = sampleStations(neckStations, vi / neckRows);
    for (let ui = 0; ui <= uSegs; ui++) {
      const u = ui / uSegs;
      const theta = u * Math.PI * 2;
      const sinT = Math.sin(theta);
      const cosT = Math.cos(theta);
      let px = sinT * rx;
      let pzOff = cosT >= 0 ? cosT * rzF : cosT * rzB;
      let ao = 1.0;
      if (cosT < 0) {
        px *= 1 - pinch * Math.pow(-cosT, 1.45);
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
      nIdx.push(a, a + 1, a + nStride, a + 1, a + nStride + 1, a + nStride);
    }
  }
  const neckGeo = new THREE.BufferGeometry();
  neckGeo.setAttribute('position', new THREE.Float32BufferAttribute(nPos, 3));
  neckGeo.setAttribute('uv', new THREE.Float32BufferAttribute(nUv, 2));
  neckGeo.setAttribute('color', new THREE.Float32BufferAttribute(nCol, 3));
  neckGeo.setIndex(nIdx);
  neckGeo.computeVertexNormals();

  const buildTube = (stations: Array<[number, number, number, number, number, number]>, steps: number, rings: number) => {
    const pos: number[] = [];
    const uv: number[] = [];
    const idx: number[] = [];
    for (let si = 0; si <= steps; si++) {
      const [cy, cz, rx, ryT, ryB, tilt] = sampleStations(stations, si / steps);
      const cosA = Math.cos(tilt);
      const sinA = Math.sin(tilt);
      for (let ri = 0; ri <= rings; ri++) {
        const phi = (ri / rings) * Math.PI * 2;
        const cosP = Math.cos(phi);
        const sinP = Math.sin(phi);
        const lx = cosP * rx;
        const lyLocal = sinP >= 0 ? Math.pow(sinP, 0.88) * ryT : -Math.pow(-sinP, 0.92) * ryB;
        const wy = cy + lyLocal * cosA;
        const wz = cz + lyLocal * sinA;
        pos.push(lx, wy, wz);
        uv.push(0.5 + lx * 1.4, wy / 1.52);
      }
    }
    const stride = rings + 1;
    for (let si = 0; si < steps; si++) {
      for (let ri = 0; ri < rings; ri++) {
        const a = si * stride + ri;
        idx.push(a, a + 1, a + stride, a + 1, a + stride + 1, a + stride);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    return g;
  };

  const headGeo = buildTube([
    [1.265, -0.065, 0.000, 0.000, 0.000, 0.54],
    [1.260, -0.025, 0.122, 0.152, 0.138, 0.54],
    [1.230, 0.065, 0.128, 0.148, 0.130, 0.52],
    [1.175, 0.165, 0.098, 0.108, 0.082, 0.48],
    [1.108, 0.268, 0.076, 0.078, 0.052, 0.44],
    [1.066, 0.328, 0.066, 0.056, 0.038, 0.40],
    [1.046, 0.352, 0.038, 0.034, 0.024, 0.36],
    [1.040, 0.360, 0.000, 0.000, 0.000, 0.36],
  ], 12, 18);

  const jawGeo = buildTube([
    [1.065, -0.015, 0.000, 0.000, 0.000, 0.42],
    [1.048, 0.028, 0.114, 0.088, 0.080, 0.42],
    [0.985, 0.145, 0.086, 0.058, 0.054, 0.34],
    [0.982, 0.248, 0.056, 0.035, 0.036, 0.18],
    [0.996, 0.312, 0.044, 0.024, 0.026, 0.10],
    [1.004, 0.334, 0.000, 0.000, 0.000, 0.08],
  ], 10, 14);

  const earGeo = new THREE.ConeGeometry(0.036, 0.148, 8);
  earGeo.scale(0.68, 1.0, 1.15);
  earGeo.computeVertexNormals();
  const eyeRingGeo = new THREE.TorusGeometry(0.023, 0.005, 6, 12);
  const eyePupilGeo = new THREE.SphereGeometry(0.014, 6, 6);
  const nostrilGeo = new THREE.SphereGeometry(0.013, 6, 6);
  nostrilGeo.scale(0.45, 0.72, 1.35);

  const merged = mergeTransformedParts([
    { geo: baseLathe, ao: 1.0 },
    { geo: neckGeo },
    { geo: headGeo, ao: 1.0 },
    { geo: jawGeo, ao: 1.0 },
    { geo: earGeo, pos: [-0.052, 1.425, -0.042], rot: [0.22, 0.16, 0.14], ao: 0.94 },
    { geo: earGeo, pos: [0.052, 1.425, -0.042], rot: [0.22, -0.16, -0.14], ao: 0.94 },
    { geo: eyeRingGeo, pos: [-0.112, 1.278, 0.048], rot: [0.20, -Math.PI / 2 + 0.28, 0], ao: 0.45 },
    { geo: eyeRingGeo, pos: [0.112, 1.278, 0.048], rot: [0.20, Math.PI / 2 - 0.28, 0], ao: 0.45 },
    { geo: eyePupilGeo, pos: [-0.109, 1.278, 0.048], ao: 0.68 },
    { geo: eyePupilGeo, pos: [0.109, 1.278, 0.048], ao: 0.68 },
    { geo: nostrilGeo, pos: [-0.054, 1.088, 0.305], rot: [0.35, -0.25, 0], ao: 0.42 },
    { geo: nostrilGeo, pos: [0.054, 1.088, 0.305], rot: [0.35, 0.25, 0], ao: 0.42 },
  ]);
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

export function buildLowTierPieceGeos(): Record<PieceType, MergedPieceGeos> {
  const latheSegs = 20;
  const feltSegs = 16;

  const makeFelt = (r: number) => {
    const g = new THREE.CylinderGeometry(r, r, 0.008, feltSegs);
    g.translate(0, 0.004, 0);
    return g;
  };

  return {
    p: { wood: buildLowPawnGeo(latheSegs), felt: makeFelt(0.292) },
    r: { wood: buildLowRookGeo(), felt: makeFelt(0.338) },
    n: { wood: buildLowKnightGeo(latheSegs), felt: makeFelt(0.344) },
    b: { wood: buildLowBishopGeo(latheSegs), felt: makeFelt(0.334) },
    q: { wood: buildLowQueenGeo(latheSegs), felt: makeFelt(0.364) },
    k: { wood: buildLowKingGeo(latheSegs), felt: makeFelt(0.368) },
  };
}
