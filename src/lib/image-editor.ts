import { DEFAULT_MAX_FILE_BYTES } from '../../shared/constants';

export type EditorTool =
  | 'redact'
  | 'pixelate'
  | 'blur'
  | 'crop'
  | 'draw'
  | 'arrow'
  | 'highlight';

export type EditorStrokeSize = 'sm' | 'md' | 'lg';

export interface Point {
  x: number;
  y: number;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type EditorOperation =
  | { kind: 'crop'; rect: Rect }
  | { kind: 'redact'; rect: Rect; color: string }
  | { kind: 'pixelate'; rect: Rect; blockSize: number }
  | { kind: 'blur'; rect: Rect; radius: number }
  | { kind: 'draw'; points: Point[]; color: string; width: number }
  | { kind: 'highlight'; points: Point[]; color: string; width: number }
  | { kind: 'arrow'; start: Point; end: Point; color: string; width: number };

export interface EditorHistoryState {
  operations: EditorOperation[];
  cursor: number; // Number of active operations (0 .. operations.length)
}

export const EDITOR_COLORS = [
  { id: 'vermilion', label: 'Vermilion', value: '#e04819' },
  { id: 'amber', label: 'Amber', value: '#f59e0b' },
  { id: 'cyan', label: 'Cyan', value: '#06b6d4' },
  { id: 'ink', label: 'Carbon Black', value: '#111110' },
  { id: 'white', label: 'White', value: '#ffffff' },
] as const;

export function createEditorHistory(): EditorHistoryState {
  return { operations: [], cursor: 0 };
}

export function pushEditorOperation(
  state: EditorHistoryState,
  op: EditorOperation,
): EditorHistoryState {
  const truncated = state.operations.slice(0, state.cursor);
  const next = [...truncated, op];
  return { operations: next, cursor: next.length };
}

export function undoEditorHistory(state: EditorHistoryState): EditorHistoryState {
  if (state.cursor <= 0) return state;
  return { ...state, cursor: state.cursor - 1 };
}

export function redoEditorHistory(state: EditorHistoryState): EditorHistoryState {
  if (state.cursor >= state.operations.length) return state;
  return { ...state, cursor: state.cursor + 1 };
}

export function resetEditorHistory(): EditorHistoryState {
  return { operations: [], cursor: 0 };
}

export function getActiveOperations(state: EditorHistoryState): EditorOperation[] {
  return state.operations.slice(0, state.cursor);
}

export function normalizeRect(
  start: Point,
  end: Point,
  maxWidth: number,
  maxHeight: number,
): Rect {
  const x1 = Math.max(0, Math.min(maxWidth, Math.min(start.x, end.x)));
  const y1 = Math.max(0, Math.min(maxHeight, Math.min(start.y, end.y)));
  const x2 = Math.max(0, Math.min(maxWidth, Math.max(start.x, end.x)));
  const y2 = Math.max(0, Math.min(maxHeight, Math.max(start.y, end.y)));
  return {
    x: Math.round(x1),
    y: Math.round(y1),
    width: Math.round(x2 - x1),
    height: Math.round(y2 - y1),
  };
}

export function clampRect(rect: Rect, maxWidth: number, maxHeight: number): Rect {
  const x = Math.max(0, Math.min(maxWidth - 1, Math.round(rect.x)));
  const y = Math.max(0, Math.min(maxHeight - 1, Math.round(rect.y)));
  const width = Math.max(0, Math.min(maxWidth - x, Math.round(rect.width)));
  const height = Math.max(0, Math.min(maxHeight - y, Math.round(rect.height)));
  return { x, y, width, height };
}

export type CropHandle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w' | 'move';

/**
 * Hit-tests the 4 corner handles, 4 edge midpoint handles, and interior move area of a crop box.
 */
export function hitTestCropHandle(
  point: Point,
  crop: Rect,
  hitRadius: number,
): CropHandle | null {
  const left = crop.x;
  const right = crop.x + crop.width;
  const top = crop.y;
  const bottom = crop.y + crop.height;
  const midX = crop.x + crop.width / 2;
  const midY = crop.y + crop.height / 2;
  const r = Math.max(6, hitRadius);

  // Corner handles take highest priority
  const corners: Array<{ handle: CropHandle; x: number; y: number }> = [
    { handle: 'nw', x: left, y: top },
    { handle: 'ne', x: right, y: top },
    { handle: 'sw', x: left, y: bottom },
    { handle: 'se', x: right, y: bottom },
  ];
  for (const c of corners) {
    if (Math.hypot(point.x - c.x, point.y - c.y) <= r) {
      return c.handle;
    }
  }

  // Edge handles (midpoint OR anywhere along the edge border within hitRadius)
  const edges: Array<{ handle: CropHandle; x: number; y: number }> = [
    { handle: 'n', x: midX, y: top },
    { handle: 's', x: midX, y: bottom },
    { handle: 'w', x: left, y: midY },
    { handle: 'e', x: right, y: midY },
  ];
  for (const e of edges) {
    if (Math.hypot(point.x - e.x, point.y - e.y) <= r) {
      return e.handle;
    }
  }

  if (point.x >= left && point.x <= right && Math.abs(point.y - top) <= r * 0.75) return 'n';
  if (point.x >= left && point.x <= right && Math.abs(point.y - bottom) <= r * 0.75) return 's';
  if (point.y >= top && point.y <= bottom && Math.abs(point.x - left) <= r * 0.75) return 'w';
  if (point.y >= top && point.y <= bottom && Math.abs(point.x - right) <= r * 0.75) return 'e';

  // Interior drag moves the crop box without resizing
  if (point.x > left && point.x < right && point.y > top && point.y < bottom) {
    return 'move';
  }

  return null;
}

/**
 * Applies a resize or move delta to an existing crop rectangle while respecting image bounds
 * and minimum crop dimensions.
 */
export function applyCropHandleDrag(
  initial: Rect,
  handle: CropHandle,
  delta: Point,
  maxWidth: number,
  maxHeight: number,
  minSize = 16,
): Rect {
  const safeMinW = Math.min(minSize, maxWidth);
  const safeMinH = Math.min(minSize, maxHeight);

  if (handle === 'move') {
    const nextX = Math.max(0, Math.min(maxWidth - initial.width, Math.round(initial.x + delta.x)));
    const nextY = Math.max(
      0,
      Math.min(maxHeight - initial.height, Math.round(initial.y + delta.y)),
    );
    return { x: nextX, y: nextY, width: initial.width, height: initial.height };
  }

  let left = initial.x;
  let right = initial.x + initial.width;
  let top = initial.y;
  let bottom = initial.y + initial.height;

  if (handle === 'nw' || handle === 'w' || handle === 'sw') {
    left = Math.max(0, Math.min(right - safeMinW, Math.round(initial.x + delta.x)));
  }
  if (handle === 'ne' || handle === 'e' || handle === 'se') {
    right = Math.min(maxWidth, Math.max(left + safeMinW, Math.round(initial.x + initial.width + delta.x)));
  }
  if (handle === 'nw' || handle === 'n' || handle === 'ne') {
    top = Math.max(0, Math.min(bottom - safeMinH, Math.round(initial.y + delta.y)));
  }
  if (handle === 'sw' || handle === 's' || handle === 'se') {
    bottom = Math.min(
      maxHeight,
      Math.max(top + safeMinH, Math.round(initial.y + initial.height + delta.y)),
    );
  }

  return {
    x: left,
    y: top,
    width: Math.max(safeMinW, right - left),
    height: Math.max(safeMinH, bottom - top),
  };
}

export function cropHandleCursor(handle: CropHandle | null): string {
  switch (handle) {
    case 'nw':
    case 'se':
      return 'nwse-resize';
    case 'ne':
    case 'sw':
      return 'nesw-resize';
    case 'n':
    case 's':
      return 'ns-resize';
    case 'e':
    case 'w':
      return 'ew-resize';
    case 'move':
      return 'move';
    default:
      return 'crosshair';
  }
}

/**
 * Computes stroke width / blur radius / pixel block size scaled to the image's natural dimensions
 * so drawings and redactions look balanced on both small screenshots and 4K captures.
 */
export function resolveToolScale(
  imageWidth: number,
  imageHeight: number,
  size: EditorStrokeSize,
): { strokeWidth: number; highlightWidth: number; blockSize: number; blurRadius: number } {
  const base = Math.max(1, Math.min(imageWidth, imageHeight) / 600);
  const multiplier = size === 'sm' ? 0.7 : size === 'lg' ? 1.55 : 1.05;
  return {
    strokeWidth: Math.max(2, Math.round(4 * base * multiplier)),
    highlightWidth: Math.max(12, Math.round(22 * base * multiplier)),
    blockSize: Math.max(6, Math.round(14 * base * multiplier)),
    blurRadius: Math.max(4, Math.round(10 * base * multiplier)),
  };
}

/**
 * Pure mosaic pixelation operating directly on RGBA pixel buffers.
 * Deterministic and irreversible across all browsers (no reliance on ctx.filter).
 */
export function applyPixelateToRgba(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  blockSize: number,
): void {
  const step = Math.max(2, Math.round(blockSize));
  for (let by = 0; by < height; by += step) {
    const yEnd = Math.min(height, by + step);
    for (let bx = 0; bx < width; bx += step) {
      const xEnd = Math.min(width, bx + step);
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      let count = 0;

      for (let y = by; y < yEnd; y += 1) {
        const rowOffset = y * width * 4;
        for (let x = bx; x < xEnd; x += 1) {
          const idx = rowOffset + x * 4;
          r += data[idx]!;
          g += data[idx + 1]!;
          b += data[idx + 2]!;
          a += data[idx + 3]!;
          count += 1;
        }
      }

      if (count === 0) continue;
      const avgR = Math.round(r / count);
      const avgG = Math.round(g / count);
      const avgB = Math.round(b / count);
      const avgA = Math.round(a / count);

      for (let y = by; y < yEnd; y += 1) {
        const rowOffset = y * width * 4;
        for (let x = bx; x < xEnd; x += 1) {
          const idx = rowOffset + x * 4;
          data[idx] = avgR;
          data[idx + 1] = avgG;
          data[idx + 2] = avgB;
          data[idx + 3] = avgA;
        }
      }
    }
  }
}

/**
 * Fast separable 2-pass box blur (executed twice for smooth Gaussian-like redaction)
 * directly on RGBA buffers. Works identically on Safari, Firefox, Chrome, and mobile WebViews.
 */
export function applyBoxBlurToRgba(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  radius: number,
): void {
  const r = Math.max(1, Math.min(32, Math.round(radius)));
  if (width <= 1 || height <= 1) return;

  const temp = new Uint8ClampedArray(data.length);

  for (let pass = 0; pass < 2; pass += 1) {
    // Horizontal pass: data -> temp
    for (let y = 0; y < height; y += 1) {
      const rowOffset = y * width * 4;
      for (let x = 0; x < width; x += 1) {
        const xStart = Math.max(0, x - r);
        const xEnd = Math.min(width - 1, x + r);
        const count = xEnd - xStart + 1;
        let sumR = 0;
        let sumG = 0;
        let sumB = 0;
        let sumA = 0;

        for (let sx = xStart; sx <= xEnd; sx += 1) {
          const idx = rowOffset + sx * 4;
          sumR += data[idx]!;
          sumG += data[idx + 1]!;
          sumB += data[idx + 2]!;
          sumA += data[idx + 3]!;
        }

        const outIdx = rowOffset + x * 4;
        temp[outIdx] = Math.round(sumR / count);
        temp[outIdx + 1] = Math.round(sumG / count);
        temp[outIdx + 2] = Math.round(sumB / count);
        temp[outIdx + 3] = Math.round(sumA / count);
      }
    }

    // Vertical pass: temp -> data
    for (let x = 0; x < width; x += 1) {
      for (let y = 0; y < height; y += 1) {
        const yStart = Math.max(0, y - r);
        const yEnd = Math.min(height - 1, y + r);
        const count = yEnd - yStart + 1;
        let sumR = 0;
        let sumG = 0;
        let sumB = 0;
        let sumA = 0;

        for (let sy = yStart; sy <= yEnd; sy += 1) {
          const idx = (sy * width + x) * 4;
          sumR += temp[idx]!;
          sumG += temp[idx + 1]!;
          sumB += temp[idx + 2]!;
          sumA += temp[idx + 3]!;
        }

        const outIdx = (y * width + x) * 4;
        data[outIdx] = Math.round(sumR / count);
        data[outIdx + 1] = Math.round(sumG / count);
        data[outIdx + 2] = Math.round(sumB / count);
        data[outIdx + 3] = Math.round(sumA / count);
      }
    }
  }
}

export function drawArrow(
  ctx: CanvasRenderingContext2D,
  start: Point,
  end: Point,
  color: string,
  lineWidth: number,
): void {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const length = Math.hypot(dx, dy);
  if (length < 2) return;

  const angle = Math.atan2(dy, dx);
  const headLength = Math.max(lineWidth * 3.2, Math.min(length * 0.45, lineWidth * 4.5));
  const shaftEndX = end.x - Math.cos(angle) * (headLength * 0.7);
  const shaftEndY = end.y - Math.sin(angle) * (headLength * 0.7);

  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  ctx.beginPath();
  ctx.moveTo(start.x, start.y);
  ctx.lineTo(shaftEndX, shaftEndY);
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(end.x, end.y);
  ctx.lineTo(
    end.x - headLength * Math.cos(angle - Math.PI / 6),
    end.y - headLength * Math.sin(angle - Math.PI / 6),
  );
  ctx.lineTo(
    end.x - headLength * Math.cos(angle + Math.PI / 6),
    end.y - headLength * Math.sin(angle + Math.PI / 6),
  );
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

export function drawFreehandPath(
  ctx: CanvasRenderingContext2D,
  points: readonly Point[],
  color: string,
  lineWidth: number,
  alpha = 1,
): void {
  if (points.length === 0) return;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (points.length === 1) {
    const p = points[0]!;
    ctx.beginPath();
    ctx.arc(p.x, p.y, lineWidth / 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return;
  }

  ctx.beginPath();
  ctx.moveTo(points[0]!.x, points[0]!.y);
  for (let i = 1; i < points.length; i += 1) {
    ctx.lineTo(points[i]!.x, points[i]!.y);
  }
  ctx.stroke();
  ctx.restore();
}

/**
 * Replays the full active operation stack onto the target canvas from the original image.
 * Returns the resulting canvas dimensions.
 */
export function renderOperationsToCanvas(
  source: CanvasImageSource,
  sourceWidth: number,
  sourceHeight: number,
  canvas: HTMLCanvasElement,
  operations: readonly EditorOperation[],
): { width: number; height: number } {
  canvas.width = sourceWidth;
  canvas.height = sourceHeight;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return { width: sourceWidth, height: sourceHeight };

  ctx.clearRect(0, 0, sourceWidth, sourceHeight);
  ctx.drawImage(source, 0, 0, sourceWidth, sourceHeight);

  let currentW = sourceWidth;
  let currentH = sourceHeight;

  for (const op of operations) {
    if (op.kind === 'crop') {
      const safe = clampRect(op.rect, currentW, currentH);
      if (safe.width < 4 || safe.height < 4) continue;
      const scratch = document.createElement('canvas');
      scratch.width = safe.width;
      scratch.height = safe.height;
      const sCtx = scratch.getContext('2d');
      if (!sCtx) continue;
      sCtx.drawImage(
        canvas,
        safe.x,
        safe.y,
        safe.width,
        safe.height,
        0,
        0,
        safe.width,
        safe.height,
      );
      canvas.width = safe.width;
      canvas.height = safe.height;
      currentW = safe.width;
      currentH = safe.height;
      ctx.clearRect(0, 0, currentW, currentH);
      ctx.drawImage(scratch, 0, 0);
      continue;
    }

    if (op.kind === 'redact') {
      const safe = clampRect(op.rect, currentW, currentH);
      if (safe.width < 1 || safe.height < 1) continue;
      ctx.save();
      ctx.fillStyle = op.color;
      ctx.fillRect(safe.x, safe.y, safe.width, safe.height);
      ctx.restore();
      continue;
    }

    if (op.kind === 'pixelate') {
      const safe = clampRect(op.rect, currentW, currentH);
      if (safe.width < 2 || safe.height < 2) continue;
      const region = ctx.getImageData(safe.x, safe.y, safe.width, safe.height);
      applyPixelateToRgba(region.data, region.width, region.height, op.blockSize);
      ctx.putImageData(region, safe.x, safe.y);
      continue;
    }

    if (op.kind === 'blur') {
      const safe = clampRect(op.rect, currentW, currentH);
      if (safe.width < 2 || safe.height < 2) continue;
      const region = ctx.getImageData(safe.x, safe.y, safe.width, safe.height);
      applyBoxBlurToRgba(region.data, region.width, region.height, op.radius);
      ctx.putImageData(region, safe.x, safe.y);
      continue;
    }

    if (op.kind === 'draw') {
      drawFreehandPath(ctx, op.points, op.color, op.width, 1);
      continue;
    }

    if (op.kind === 'highlight') {
      drawFreehandPath(ctx, op.points, op.color, op.width, 0.36);
      continue;
    }

    if (op.kind === 'arrow') {
      drawArrow(ctx, op.start, op.end, op.color, op.width);
    }
  }

  return { width: currentW, height: currentH };
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  mimeType: string,
  quality?: number,
): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), mimeType, quality);
  });
}

function replaceExtension(filename: string, ext: string): string {
  const trimmed = filename.trim() || 'edited-screenshot';
  const dotIdx = trimmed.lastIndexOf('.');
  const stem = dotIdx > 0 ? trimmed.slice(0, dotIdx) : trimmed;
  return `${stem}.${ext}`;
}

/**
 * Exports the locally edited canvas into a validated PNG, WebP, or JPEG File <= maxBytes.
 * Never transmits unedited pixels.
 */
export async function exportCanvasToFile(
  canvas: HTMLCanvasElement,
  originalFile: File,
  maxBytes = DEFAULT_MAX_FILE_BYTES,
): Promise<File> {
  const preferredMime =
    originalFile.type === 'image/jpeg'
      ? 'image/jpeg'
      : originalFile.type === 'image/webp'
        ? 'image/webp'
        : 'image/png';

  const attempts: Array<{ mime: string; ext: string; quality?: number }> =
    preferredMime === 'image/jpeg'
      ? [
          { mime: 'image/jpeg', ext: 'jpg', quality: 0.92 },
          { mime: 'image/jpeg', ext: 'jpg', quality: 0.82 },
        ]
      : preferredMime === 'image/webp'
        ? [
            { mime: 'image/webp', ext: 'webp', quality: 0.92 },
            { mime: 'image/jpeg', ext: 'jpg', quality: 0.88 },
          ]
        : [
            { mime: 'image/png', ext: 'png' },
            { mime: 'image/webp', ext: 'webp', quality: 0.92 },
            { mime: 'image/jpeg', ext: 'jpg', quality: 0.88 },
          ];

  for (const attempt of attempts) {
    const blob = await canvasToBlob(canvas, attempt.mime, attempt.quality);
    if (blob && blob.size > 0 && blob.size <= maxBytes) {
      return new File([blob], replaceExtension(originalFile.name, attempt.ext), {
        type: blob.type || attempt.mime,
      });
    }
  }

  throw new Error('Edited image exceeds the 10 MB upload limit. Try cropping a smaller area.');
}
