import * as THREE from 'three';
import { PieceColor, PieceType } from './types';

export const ATLAS_WIDTH = 2752;
export const ATLAS_HEIGHT = 1536;

export const ATLAS_URLS: Record<PieceColor, string> = {
  w: '/assets/refs/white.png',
  b: '/assets/refs/black.png',
};

export interface SpriteCropRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface SpriteAtlasEntry extends SpriteCropRect {
  u0: number;
  v0: number;
  u1: number;
  v1: number;
  offsetX: number;
  offsetY: number;
  repeatX: number;
  repeatY: number;
  aspect: number;
  worldWidth: number;
  worldHeight: number;
}

export interface ColorAtlasMetadata {
  url: string;
  width: number;
  height: number;
  sprites: Record<PieceType, SpriteAtlasEntry>;
}

/**
 * Exact foreground crop rectangles detected from References/black.png and References/white.png
 * (2752 x 1536 RGBA, ordered left-to-right: K, Q, B, N, R, P, with 4px anti-aliasing margin).
 */
export const PIECE_SPRITE_CROPS: Record<PieceColor, Record<PieceType, SpriteCropRect>> = {
  b: {
    k: { x: 106, y: 115, w: 449, h: 1274 },
    q: { x: 580, y: 268, w: 436, h: 1121 },
    b: { x: 1040, y: 433, w: 396, h: 954 },
    n: { x: 1449, y: 504, w: 412, h: 884 },
    r: { x: 1891, y: 628, w: 402, h: 759 },
    p: { x: 2323, y: 709, w: 359, h: 677 },
  },
  w: {
    k: { x: 105, y: 114, w: 453, h: 1275 },
    q: { x: 580, y: 268, w: 439, h: 1121 },
    b: { x: 1036, y: 432, w: 403, h: 955 },
    n: { x: 1445, y: 503, w: 417, h: 884 },
    r: { x: 1888, y: 627, w: 407, h: 761 },
    p: { x: 2321, y: 707, w: 362, h: 679 },
  },
};

// Uniform world scale calibrated so King width (~0.82) sits comfortably on a 1.0 x 1.0 square
// while preserving exact relative heights across all six Staunton silhouettes.
const WORLD_UNITS_PER_PX = 0.82 / 449;

function buildSpriteEntry(rect: SpriteCropRect): SpriteAtlasEntry {
  const u0 = rect.x / ATLAS_WIDTH;
  const u1 = (rect.x + rect.w) / ATLAS_WIDTH;
  const v0 = 1 - (rect.y + rect.h) / ATLAS_HEIGHT;
  const v1 = 1 - rect.y / ATLAS_HEIGHT;

  return {
    ...rect,
    u0,
    v0,
    u1,
    v1,
    offsetX: u0,
    offsetY: v0,
    repeatX: rect.w / ATLAS_WIDTH,
    repeatY: rect.h / ATLAS_HEIGHT,
    aspect: rect.w / rect.h,
    worldWidth: rect.w * WORLD_UNITS_PER_PX,
    worldHeight: rect.h * WORLD_UNITS_PER_PX,
  };
}

function buildColorAtlasMetadata(color: PieceColor): ColorAtlasMetadata {
  const crops = PIECE_SPRITE_CROPS[color];
  return {
    url: ATLAS_URLS[color],
    width: ATLAS_WIDTH,
    height: ATLAS_HEIGHT,
    sprites: {
      k: buildSpriteEntry(crops.k),
      q: buildSpriteEntry(crops.q),
      b: buildSpriteEntry(crops.b),
      n: buildSpriteEntry(crops.n),
      r: buildSpriteEntry(crops.r),
      p: buildSpriteEntry(crops.p),
    },
  };
}

/**
 * JSON-serializable sprite atlas lookup keyed by color ('w' | 'b') and piece type ('k' | 'q' | 'b' | 'n' | 'r' | 'p').
 */
export const PIECE_SPRITE_ATLAS: Record<PieceColor, ColorAtlasMetadata> = {
  w: buildColorAtlasMetadata('w'),
  b: buildColorAtlasMetadata('b'),
};

export function getPieceAtlasEntry(color: PieceColor, type: PieceType): SpriteAtlasEntry {
  return PIECE_SPRITE_ATLAS[color].sprites[type];
}

/**
 * Removes the opaque white studio backdrop and floor contact shadow from each sprite crop cell
 * via an exterior perimeter flood-fill + anti-aliased edge color de-fringing.
 * Interior specular highlights on light wood pieces are never touched.
 */
function keyOutSpriteSheetBackground(
  canvas: HTMLCanvasElement,
  crops: Record<PieceType, SpriteCropRect>
): void {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return;

  const width = canvas.width;
  const height = canvas.height;
  const imageData = ctx.getImageData(0, 0, width, height);
  const data = imageData.data;

  // Clear entire sheet alpha first? No — keep each crop cell processed cleanly and zero pixels outside crops
  const inAnyCrop = new Uint8Array(width * height);
  const entries = Object.values(crops);

  for (let c = 0; c < entries.length; c++) {
    const { x: cx, y: cy, w: cw, h: ch } = entries[c];
    const xEnd = Math.min(width, cx + cw);
    const yEnd = Math.min(height, cy + ch);
    const cellW = xEnd - cx;
    const cellH = yEnd - cy;
    if (cellW <= 0 || cellH <= 0) continue;

    const total = cellW * cellH;
    const visited = new Uint8Array(total);
    const queue = new Int32Array(total);
    let head = 0;
    let tail = 0;

    const isBackgroundPixel = (lx: number, ly: number): boolean => {
      const idx = ((cy + ly) * width + (cx + lx)) * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      const maxC = r > g ? (r > b ? r : b) : g > b ? g : b;
      const minC = r < g ? (r < b ? r : b) : g < b ? g : b;
      const sat = maxC - minC;
      // Neutral white/gray floor shadow OR near-white studio backdrop
      return (sat <= 16 && minC >= 120) || (minC >= 236 && sat <= 20);
    };

    const enqueue = (lx: number, ly: number) => {
      const pos = ly * cellW + lx;
      if (visited[pos]) return;
      if (!isBackgroundPixel(lx, ly)) return;
      visited[pos] = 1;
      queue[tail++] = pos;
    };

    for (let lx = 0; lx < cellW; lx++) {
      enqueue(lx, 0);
      enqueue(lx, cellH - 1);
    }
    for (let ly = 1; ly < cellH - 1; ly++) {
      enqueue(0, ly);
      enqueue(cellW - 1, ly);
    }

    while (head < tail) {
      const pos = queue[head++];
      const lx = pos % cellW;
      const ly = (pos - lx) / cellW;

      if (lx > 0) enqueue(lx - 1, ly);
      if (lx + 1 < cellW) enqueue(lx + 1, ly);
      if (ly > 0) enqueue(lx, ly - 1);
      if (ly + 1 < cellH) enqueue(lx, ly + 1);
    }

    // Apply alpha = 0 to flooded exterior pixels, and de-fringe 1px anti-aliased boundary pixels
    for (let ly = 0; ly < cellH; ly++) {
      for (let lx = 0; lx < cellW; lx++) {
        const pos = ly * cellW + lx;
        const gIdx = (cy + ly) * width + (cx + lx);
        inAnyCrop[gIdx] = 1;
        const pxIdx = gIdx * 4;

        if (visited[pos]) {
          data[pxIdx + 3] = 0;
        } else {
          // Check 4-neighbors for boundary status
          const touchesBg =
            (lx > 0 && visited[pos - 1]) ||
            (lx + 1 < cellW && visited[pos + 1]) ||
            (ly > 0 && visited[pos - cellW]) ||
            (ly + 1 < cellH && visited[pos + cellW]);

          if (touchesBg) {
            const r = data[pxIdx];
            const g = data[pxIdx + 1];
            const b = data[pxIdx + 2];
            const maxC = r > g ? (r > b ? r : b) : g > b ? g : b;
            const minC = r < g ? (r < b ? r : b) : g < b ? g : b;
            const sat = maxC - minC;

            // Softly fade and un-premultiply neutral bright AA fringe against white
            if (minC > 165 && sat < 26) {
              const alphaF = Math.min(1, Math.max(0.12, (248 - minC) / 83));
              const inv = 1 / alphaF;
              data[pxIdx] = Math.min(255, Math.max(0, Math.round((r - (1 - alphaF) * 255) * inv)));
              data[pxIdx + 1] = Math.min(255, Math.max(0, Math.round((g - (1 - alphaF) * 255) * inv)));
              data[pxIdx + 2] = Math.min(255, Math.max(0, Math.round((b - (1 - alphaF) * 255) * inv)));
              data[pxIdx + 3] = Math.round(alphaF * 255);
            }
          }
        }
      }
    }
  }

  // Zero out pixels outside the 6 crop rectangles so mipmaps stay clean
  for (let i = 0; i < inAnyCrop.length; i++) {
    if (!inAnyCrop[i]) {
      data[i * 4 + 3] = 0;
    }
  }

  ctx.putImageData(imageData, 0, 0);
}

const atlasTextureCache: Partial<Record<PieceColor, THREE.Texture>> = {};
const atlasPromiseCache: Partial<Record<PieceColor, Promise<THREE.Texture>>> = {};

function loadImageElement(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = (err) => reject(err);
    img.src = url;
  });
}

/**
 * Synchronous accessor for an already-loaded color atlas texture.
 */
export function getCachedPieceAtlasTexture(color: PieceColor): THREE.Texture | null {
  return atlasTextureCache[color] ?? null;
}

/**
 * Loads (and caches) a single transparent-background THREE.Texture atlas for the requested piece color.
 * Configured with SRGBColorSpace, LinearMipmapLinearFilter, and mipmapping enabled.
 */
export function loadPieceAtlasTexture(color: PieceColor): Promise<THREE.Texture> {
  const existing = atlasTextureCache[color];
  if (existing) {
    return Promise.resolve(existing);
  }
  const inFlight = atlasPromiseCache[color];
  if (inFlight) {
    return inFlight;
  }

  const promise = (async () => {
    const img = await loadImageElement(ATLAS_URLS[color]);
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth || ATLAS_WIDTH;
    canvas.height = img.naturalHeight || ATLAS_HEIGHT;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.drawImage(img, 0, 0);
      keyOutSpriteSheetBackground(canvas, PIECE_SPRITE_CROPS[color]);
    }

    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.generateMipmaps = true;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.magFilter = THREE.LinearFilter;
    texture.wrapS = THREE.ClampToEdgeWrapping;
    texture.wrapT = THREE.ClampToEdgeWrapping;
    texture.anisotropy = 4;
    texture.needsUpdate = true;

    atlasTextureCache[color] = texture;
    return texture;
  })().catch((err) => {
    delete atlasPromiseCache[color];
    throw err;
  });

  atlasPromiseCache[color] = promise;
  return promise;
}

/**
 * Preloads both white and black piece sprite atlases in parallel.
 */
export async function preloadPieceAtlases(): Promise<Record<PieceColor, THREE.Texture>> {
  const [w, b] = await Promise.all([loadPieceAtlasTexture('w'), loadPieceAtlasTexture('b')]);
  return { w, b };
}

/**
 * Returns a texture view cropped via UV offset/repeat for a specific (color, type) sprite
 * sharing the underlying atlas source.
 */
export async function createPieceSpriteTexture(color: PieceColor, type: PieceType): Promise<THREE.Texture> {
  const baseAtlas = await loadPieceAtlasTexture(color);
  const entry = getPieceAtlasEntry(color, type);
  const view = baseAtlas.clone();
  view.offset.set(entry.offsetX, entry.offsetY);
  view.repeat.set(entry.repeatX, entry.repeatY);
  view.needsUpdate = true;
  return view;
}

const spriteGeoCache: Partial<Record<`${PieceColor}_${PieceType}`, THREE.PlaneGeometry>> = {};

/**
 * Returns a cached billboard PlaneGeometry sized to the piece's world dimensions,
 * pivoted at its bottom center (y = 0) with exact sprite UVs baked directly into the geometry
 * so all pieces of a color share a single GPU texture atlas.
 */
export function getPieceSpriteGeometry(color: PieceColor, type: PieceType): THREE.PlaneGeometry {
  const cacheKey = `${color}_${type}` as const;
  const cached = spriteGeoCache[cacheKey];
  if (cached) return cached;

  const entry = getPieceAtlasEntry(color, type);
  const geo = new THREE.PlaneGeometry(entry.worldWidth, entry.worldHeight);
  // Shift pivot to bottom center (base rests at y = 0)
  geo.translate(0, entry.worldHeight * 0.5, 0);

  const uvAttr = geo.getAttribute('uv') as THREE.BufferAttribute;
  const uSpan = entry.u1 - entry.u0;
  const vSpan = entry.v1 - entry.v0;
  for (let i = 0; i < uvAttr.count; i++) {
    const u = uvAttr.getX(i);
    const v = uvAttr.getY(i);
    uvAttr.setXY(i, entry.u0 + u * uSpan, entry.v0 + v * vSpan);
  }
  uvAttr.needsUpdate = true;
  geo.computeBoundingSphere();
  geo.computeBoundingBox();

  spriteGeoCache[cacheKey] = geo;
  return geo;
}
