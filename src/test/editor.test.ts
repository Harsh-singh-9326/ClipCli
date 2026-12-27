import { describe, expect, it } from 'vitest';
import { parseUploadAccessOptions } from '../../shared/constants';
import {
  applyBoxBlurToRgba,
  applyCropHandleDrag,
  applyPixelateToRgba,
  clampRect,
  createEditorHistory,
  cropHandleCursor,
  getActiveOperations,
  hitTestCropHandle,
  normalizeRect,
  pushEditorOperation,
  redoEditorHistory,
  resetEditorHistory,
  resolveToolScale,
  undoEditorHistory,
} from '../lib/image-editor';

describe('Local browser image editor utilities', () => {
  it('manages undo, redo, branching history, and reset accurately', () => {
    let state = createEditorHistory();
    expect(getActiveOperations(state)).toHaveLength(0);

    state = pushEditorOperation(state, {
      kind: 'redact',
      rect: { x: 10, y: 10, width: 40, height: 20 },
      color: '#111110',
    });
    state = pushEditorOperation(state, {
      kind: 'arrow',
      start: { x: 5, y: 5 },
      end: { x: 50, y: 50 },
      color: '#e04819',
      width: 4,
    });
    expect(getActiveOperations(state)).toHaveLength(2);

    state = undoEditorHistory(state);
    expect(getActiveOperations(state)).toHaveLength(1);
    expect(state.cursor).toBe(1);

    state = redoEditorHistory(state);
    expect(getActiveOperations(state)).toHaveLength(2);

    // Undo then push a new operation drops the old redo branch
    state = undoEditorHistory(state);
    state = pushEditorOperation(state, {
      kind: 'crop',
      rect: { x: 0, y: 0, width: 100, height: 100 },
    });
    expect(state.operations).toHaveLength(2);
    expect(getActiveOperations(state)[1]?.kind).toBe('crop');

    state = resetEditorHistory();
    expect(getActiveOperations(state)).toHaveLength(0);
    expect(state.operations).toHaveLength(0);
  });

  it('normalizes and clamps rectangles across reversed drags and out-of-bounds coordinates', () => {
    const r = normalizeRect({ x: 150, y: 90 }, { x: -20, y: 20 }, 120, 80);
    expect(r).toEqual({ x: 0, y: 20, width: 120, height: 60 });

    const clamped = clampRect({ x: 95, y: 70, width: 50, height: 50 }, 100, 80);
    expect(clamped).toEqual({ x: 95, y: 70, width: 5, height: 10 });
  });

  it('pixelates an RGBA buffer into uniform averaged blocks', () => {
    // 4x4 buffer: top-left 2x2 has alternating 0 and 200 red values -> average 100
    const width = 4;
    const height = 4;
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const idx = (y * width + x) * 4;
        data[idx] = (x + y) % 2 === 0 ? 0 : 200;
        data[idx + 1] = 50;
        data[idx + 2] = 100;
        data[idx + 3] = 255;
      }
    }

    applyPixelateToRgba(data, width, height, 2);

    // Every pixel in top-left 2x2 block must equal average (100, 50, 100, 255)
    for (let y = 0; y < 2; y += 1) {
      for (let x = 0; x < 2; x += 1) {
        const idx = (y * width + x) * 4;
        expect(data[idx]).toBe(100);
        expect(data[idx + 1]).toBe(50);
        expect(data[idx + 2]).toBe(100);
        expect(data[idx + 3]).toBe(255);
      }
    }
  });

  it('blurs sharp edges smoothly with separable RGBA box blur', () => {
    const width = 8;
    const height = 4;
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const idx = (y * width + x) * 4;
        const v = x < 4 ? 0 : 255;
        data[idx] = v;
        data[idx + 1] = v;
        data[idx + 2] = v;
        data[idx + 3] = 255;
      }
    }

    applyBoxBlurToRgba(data, width, height, 2);

    // Boundary pixels at x=3 and x=4 should now be blended between 0 and 255
    const leftEdge = data[(1 * width + 3) * 4]!;
    const rightEdge = data[(1 * width + 4) * 4]!;
    expect(leftEdge).toBeGreaterThan(20);
    expect(leftEdge).toBeLessThan(200);
    expect(rightEdge).toBeGreaterThan(55);
    expect(rightEdge).toBeLessThan(240);
  });

  it('scales stroke width, pixel blocks, and blur radius proportionally to image resolution', () => {
    const sm = resolveToolScale(1200, 800, 'sm');
    const md = resolveToolScale(1200, 800, 'md');
    const lg = resolveToolScale(1200, 800, 'lg');
    expect(sm.strokeWidth).toBeLessThan(md.strokeWidth);
    expect(md.strokeWidth).toBeLessThan(lg.strokeWidth);
    expect(sm.blockSize).toBeLessThan(lg.blockSize);
  });

  it('hit-tests all 8 crop resize handles plus interior move and resizes/clamps accurately', () => {
    const crop = { x: 100, y: 80, width: 200, height: 120 };
    expect(hitTestCropHandle({ x: 100, y: 80 }, crop, 14)).toBe('nw');
    expect(hitTestCropHandle({ x: 300, y: 80 }, crop, 14)).toBe('ne');
    expect(hitTestCropHandle({ x: 100, y: 200 }, crop, 14)).toBe('sw');
    expect(hitTestCropHandle({ x: 300, y: 200 }, crop, 14)).toBe('se');
    expect(hitTestCropHandle({ x: 200, y: 80 }, crop, 14)).toBe('n');
    expect(hitTestCropHandle({ x: 200, y: 200 }, crop, 14)).toBe('s');
    expect(hitTestCropHandle({ x: 100, y: 140 }, crop, 14)).toBe('w');
    expect(hitTestCropHandle({ x: 300, y: 140 }, crop, 14)).toBe('e');
    expect(hitTestCropHandle({ x: 200, y: 140 }, crop, 14)).toBe('move');
    expect(hitTestCropHandle({ x: 20, y: 20 }, crop, 14)).toBeNull();

    // Drag bottom-right corner outward
    expect(applyCropHandleDrag(crop, 'se', { x: 40, y: 30 }, 500, 400)).toEqual({
      x: 100,
      y: 80,
      width: 240,
      height: 150,
    });

    // Drag top-left corner inward and clamp to minimum size
    const shrunk = applyCropHandleDrag(crop, 'nw', { x: 500, y: 500 }, 500, 400, 20);
    expect(shrunk.width).toBe(20);
    expect(shrunk.height).toBe(20);
    expect(shrunk.x + shrunk.width).toBe(300);
    expect(shrunk.y + shrunk.height).toBe(200);

    // Move entire crop box clamped within image bounds
    expect(applyCropHandleDrag(crop, 'move', { x: 400, y: -200 }, 500, 400)).toEqual({
      x: 300,
      y: 0,
      width: 200,
      height: 120,
    });

    expect(cropHandleCursor('nw')).toBe('nwse-resize');
    expect(cropHandleCursor('ne')).toBe('nesw-resize');
    expect(cropHandleCursor('n')).toBe('ns-resize');
    expect(cropHandleCursor('e')).toBe('ew-resize');
    expect(cropHandleCursor('move')).toBe('move');
    expect(cropHandleCursor(null)).toBe('crosshair');
  });
});

describe('parseUploadAccessOptions validation', () => {
  it('defaults to one-time access with 5h max unused TTL', () => {
    expect(parseUploadAccessOptions(null, null)).toEqual({
      ok: true,
      oneTime: true,
      ttlHours: 5,
    });
  });

  it('accepts custom expiration periods 1-5 hours when one-time is disabled', () => {
    for (const h of [1, 2, 3, 4, 5] as const) {
      expect(parseUploadAccessOptions('false', String(h))).toEqual({
        ok: true,
        oneTime: false,
        ttlHours: h,
      });
    }
  });

  it('rejects out-of-range TTL hours and malformed flags', () => {
    expect(parseUploadAccessOptions('false', '0').ok).toBe(false);
    expect(parseUploadAccessOptions('false', '6').ok).toBe(false);
    expect(parseUploadAccessOptions('false', '2.5').ok).toBe(false);
    expect(parseUploadAccessOptions('false', 'abc').ok).toBe(false);
    expect(parseUploadAccessOptions('maybe', '3').ok).toBe(false);
  });
});
