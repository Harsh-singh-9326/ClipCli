import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ALLOWED_TTL_HOURS,
  formatBytes,
  type TtlHours,
} from '../../shared/constants';
import {
  applyCropHandleDrag,
  createEditorHistory,
  cropHandleCursor,
  drawArrow,
  drawFreehandPath,
  EDITOR_COLORS,
  exportCanvasToFile,
  getActiveOperations,
  hitTestCropHandle,
  normalizeRect,
  pushEditorOperation,
  redoEditorHistory,
  renderOperationsToCanvas,
  resetEditorHistory,
  resolveToolScale,
  undoEditorHistory,
  type CropHandle,
  type EditorHistoryState,
  type EditorStrokeSize,
  type EditorTool,
  type Point,
  type Rect,
} from '../lib/image-editor';
import {
  AlertIcon,
  ArrowUpRightIcon,
  BlurIcon,
  CheckIcon,
  ClockIcon,
  CloseIcon,
  CropIcon,
  EyeOffIcon,
  HighlightIcon,
  PenIcon,
  PixelateIcon,
  RedactIcon,
  RedoIcon,
  RefreshIcon,
  ShieldIcon,
  UndoIcon,
  UploadIcon,
} from './Icons';

interface ImageEditorProps {
  file: File;
  previewUrl: string;
  oneTime: boolean;
  ttlHours: TtlHours;
  onOneTimeChange: (oneTime: boolean) => void;
  onTtlHoursChange: (ttlHours: TtlHours) => void;
  onUpload: (finalFile: File, wasEdited: boolean) => void;
  onCancel: () => void;
}

const TOOL_ITEMS: Array<{
  id: EditorTool;
  label: string;
  hint: string;
  icon: typeof CropIcon;
}> = [
  { id: 'redact', label: 'Redact', hint: 'Solid bar to hide secrets', icon: RedactIcon },
  { id: 'pixelate', label: 'Pixelate', hint: 'Mosaic sensitive regions', icon: PixelateIcon },
  { id: 'blur', label: 'Blur', hint: 'Soft blur sensitive regions', icon: BlurIcon },
  { id: 'crop', label: 'Crop', hint: 'Drag area then apply crop', icon: CropIcon },
  { id: 'draw', label: 'Draw', hint: 'Freehand annotation', icon: PenIcon },
  { id: 'arrow', label: 'Arrow', hint: 'Point to an issue', icon: ArrowUpRightIcon },
  { id: 'highlight', label: 'Highlight', hint: 'Translucent marker', icon: HighlightIcon },
];

const SIZE_ITEMS: Array<{ id: EditorStrokeSize; label: string }> = [
  { id: 'sm', label: 'S' },
  { id: 'md', label: 'M' },
  { id: 'lg', label: 'L' },
];

function isMacPlatform(): boolean {
  if (typeof navigator === 'undefined') return false;
  const platform =
    (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData
      ?.platform ??
    navigator.platform ??
    navigator.userAgent;
  return /mac|iphone|ipad|ipod/i.test(platform);
}

export function ImageEditor({
  file,
  previewUrl,
  oneTime,
  ttlHours,
  onOneTimeChange,
  onTtlHoursChange,
  onUpload,
  onCancel,
}: ImageEditorProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const imageRef = useRef<HTMLImageElement | null>(null);

  const [imageLoaded, setImageLoaded] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [dimensions, setDimensions] = useState<{ width: number; height: number }>({
    width: 0,
    height: 0,
  });

  const [activeTool, setActiveTool] = useState<EditorTool>('redact');
  const [strokeColor, setStrokeColor] = useState<string>(EDITOR_COLORS[0].value);
  const [redactColor, setRedactColor] = useState<string>('#111110');
  const [strokeSize, setStrokeSize] = useState<EditorStrokeSize>('md');
  const [history, setHistory] = useState<EditorHistoryState>(() => createEditorHistory());
  const [pendingCrop, setPendingCrop] = useState<Rect | null>(null);
  const [cropCursor, setCropCursor] = useState<string>('crosshair');
  const [isExporting, setIsExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);

  // Active pointer interaction refs (avoids re-renders on every pointermove pixel)
  const isDrawingRef = useRef(false);
  const pointerStartRef = useRef<Point | null>(null);
  const pointerCurrentRef = useRef<Point | null>(null);
  const activeCropHandleRef = useRef<CropHandle | null>(null);
  const initialCropRef = useRef<Rect | null>(null);
  const liveCropRectRef = useRef<Rect | null>(null);
  const freehandPointsRef = useRef<Point[]>([]);

  const isMac = useMemo(() => isMacPlatform(), []);
  const activeOps = useMemo(() => getActiveOperations(history), [history]);
  const hasEdits = history.cursor > 0;
  const canUndo = history.cursor > 0;
  const canRedo = history.cursor < history.operations.length;

  const drawCanvas = useCallback(
    (overlay?: {
      draftRect?: Rect | null;
      cropRect?: Rect | null;
      freehand?: Point[];
      arrow?: { start: Point; end: Point } | null;
    }) => {
      const img = imageRef.current;
      const canvas = canvasRef.current;
      if (!img || !canvas || img.naturalWidth === 0 || img.naturalHeight === 0) return;

      const dims = renderOperationsToCanvas(
        img,
        img.naturalWidth,
        img.naturalHeight,
        canvas,
        activeOps,
      );

      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const scale = resolveToolScale(dims.width, dims.height, strokeSize);
      const cropRect = overlay?.cropRect ?? pendingCrop;

      // Render crop overlay mask + rule-of-thirds frame
      if (cropRect && cropRect.width >= 4 && cropRect.height >= 4) {
        ctx.save();
        ctx.fillStyle = 'rgba(17, 17, 16, 0.58)';
        ctx.fillRect(0, 0, dims.width, cropRect.y);
        ctx.fillRect(0, cropRect.y, cropRect.x, cropRect.height);
        ctx.fillRect(
          cropRect.x + cropRect.width,
          cropRect.y,
          dims.width - (cropRect.x + cropRect.width),
          cropRect.height,
        );
        ctx.fillRect(
          0,
          cropRect.y + cropRect.height,
          dims.width,
          dims.height - (cropRect.y + cropRect.height),
        );

        const borderWidth = Math.max(2, Math.round(Math.min(dims.width, dims.height) / 360));
        ctx.strokeStyle = '#f0764f';
        ctx.lineWidth = borderWidth;
        ctx.strokeRect(cropRect.x, cropRect.y, cropRect.width, cropRect.height);

        // Rule-of-thirds guides
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)';
        ctx.lineWidth = Math.max(1, borderWidth * 0.5);
        for (let i = 1; i <= 2; i += 1) {
          const gx = cropRect.x + (cropRect.width * i) / 3;
          const gy = cropRect.y + (cropRect.height * i) / 3;
          ctx.beginPath();
          ctx.moveTo(gx, cropRect.y);
          ctx.lineTo(gx, cropRect.y + cropRect.height);
          ctx.moveTo(cropRect.x, gy);
          ctx.lineTo(cropRect.x + cropRect.width, gy);
          ctx.stroke();
        }

        // Draw crisp 8-point resize handles (4 corners + 4 edge midpoints)
        const handleSize = Math.max(8, Math.round(Math.min(dims.width, dims.height) / 55));
        const half = handleSize / 2;
        const left = cropRect.x;
        const right = cropRect.x + cropRect.width;
        const top = cropRect.y;
        const bottom = cropRect.y + cropRect.height;
        const midX = cropRect.x + cropRect.width / 2;
        const midY = cropRect.y + cropRect.height / 2;

        const handlePoints: Point[] = [
          { x: left, y: top },
          { x: midX, y: top },
          { x: right, y: top },
          { x: right, y: midY },
          { x: right, y: bottom },
          { x: midX, y: bottom },
          { x: left, y: bottom },
          { x: left, y: midY },
        ];

        ctx.fillStyle = '#ffffff';
        ctx.strokeStyle = '#c43c14';
        ctx.lineWidth = Math.max(1.5, borderWidth * 0.9);
        for (const hp of handlePoints) {
          ctx.fillRect(hp.x - half, hp.y - half, handleSize, handleSize);
          ctx.strokeRect(hp.x - half, hp.y - half, handleSize, handleSize);
        }
        ctx.restore();
      }

      // Render live rectangle preview for redact / pixelate / blur
      if (overlay?.draftRect && overlay.draftRect.width >= 2 && overlay.draftRect.height >= 2) {
        const r = overlay.draftRect;
        ctx.save();
        if (activeTool === 'redact') {
          ctx.fillStyle = redactColor;
          ctx.globalAlpha = 0.85;
          ctx.fillRect(r.x, r.y, r.width, r.height);
        } else {
          ctx.fillStyle = 'rgba(240, 118, 79, 0.16)';
          ctx.fillRect(r.x, r.y, r.width, r.height);
        }
        ctx.globalAlpha = 1;
        ctx.strokeStyle = '#f0764f';
        ctx.lineWidth = Math.max(2, Math.round(scale.strokeWidth * 0.6));
        ctx.setLineDash([6, 4]);
        ctx.strokeRect(r.x, r.y, r.width, r.height);
        ctx.restore();
      }

      if (overlay?.freehand && overlay.freehand.length > 0) {
        if (activeTool === 'highlight') {
          drawFreehandPath(ctx, overlay.freehand, strokeColor, scale.highlightWidth, 0.36);
        } else {
          drawFreehandPath(ctx, overlay.freehand, strokeColor, scale.strokeWidth, 1);
        }
      }

      if (overlay?.arrow) {
        drawArrow(ctx, overlay.arrow.start, overlay.arrow.end, strokeColor, scale.strokeWidth);
      }

      setDimensions((prev) =>
        prev.width === dims.width && prev.height === dims.height ? prev : dims,
      );
    },
    [activeOps, activeTool, pendingCrop, redactColor, strokeColor, strokeSize],
  );

  // Load local image into HTMLImageElement strictly from local object URL
  useEffect(() => {
    let cancelled = false;
    const img = new Image();
    img.onload = () => {
      if (cancelled) return;
      imageRef.current = img;
      setDimensions({ width: img.naturalWidth, height: img.naturalHeight });
      setLoadFailed(false);
      setImageLoaded(true);
    };
    img.onerror = () => {
      if (cancelled) return;
      setLoadFailed(true);
      setImageLoaded(false);
    };
    img.src = previewUrl;
    return () => {
      cancelled = true;
    };
  }, [previewUrl]);

  // Re-render canvas whenever image loads, history changes, or pendingCrop changes
  useEffect(() => {
    if (!imageLoaded) return;
    drawCanvas();
  }, [drawCanvas, imageLoaded]);

  const toCanvasPoint = (e: React.PointerEvent<HTMLCanvasElement>): Point | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    return {
      x: Math.max(0, Math.min(canvas.width, (e.clientX - rect.left) * scaleX)),
      y: Math.max(0, Math.min(canvas.height, (e.clientY - rect.top) * scaleY)),
    };
  };

  const getCropHitRadius = (): number => {
    const canvas = canvasRef.current;
    if (!canvas) return 18;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0) return 18;
    // Keep ~18 CSS pixels of hit radius regardless of image resolution (comfortable on mouse & touch)
    return Math.max(12, Math.round((canvas.width / rect.width) * 18));
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!imageLoaded || isExporting) return;
    const pt = toCanvasPoint(e);
    if (!pt) return;

    e.currentTarget.setPointerCapture(e.pointerId);
    isDrawingRef.current = true;
    pointerStartRef.current = pt;
    pointerCurrentRef.current = pt;
    setExportError(null);

    if (activeTool === 'crop') {
      if (pendingCrop) {
        const hit = hitTestCropHandle(pt, pendingCrop, getCropHitRadius());
        if (hit) {
          activeCropHandleRef.current = hit;
          initialCropRef.current = pendingCrop;
          liveCropRectRef.current = pendingCrop;
          setCropCursor(cropHandleCursor(hit));
          return;
        }
      }
      activeCropHandleRef.current = null;
      initialCropRef.current = null;
      liveCropRectRef.current = null;
      setPendingCrop(null);
      setCropCursor('crosshair');
    } else if (activeTool === 'draw' || activeTool === 'highlight') {
      freehandPointsRef.current = [pt];
      drawCanvas({ freehand: freehandPointsRef.current });
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    const pt = toCanvasPoint(e);
    if (!canvas || !pt) return;

    // Hover cursor feedback for crop resize/move handles when not dragging
    if (!isDrawingRef.current) {
      if (activeTool === 'crop' && pendingCrop) {
        const hoverHandle = hitTestCropHandle(pt, pendingCrop, getCropHitRadius());
        const nextCursor = cropHandleCursor(hoverHandle);
        setCropCursor((prev) => (prev === nextCursor ? prev : nextCursor));
      } else {
        setCropCursor((prev) => (prev === 'crosshair' ? prev : 'crosshair'));
      }
      return;
    }

    if (!pointerStartRef.current) return;
    pointerCurrentRef.current = pt;

    if (activeTool === 'crop') {
      if (activeCropHandleRef.current && initialCropRef.current) {
        const resized = applyCropHandleDrag(
          initialCropRef.current,
          activeCropHandleRef.current,
          { x: pt.x - pointerStartRef.current.x, y: pt.y - pointerStartRef.current.y },
          canvas.width,
          canvas.height,
        );
        liveCropRectRef.current = resized;
        drawCanvas({ cropRect: resized });
      } else {
        const rect = normalizeRect(pointerStartRef.current, pt, canvas.width, canvas.height);
        liveCropRectRef.current = rect;
        drawCanvas({ cropRect: rect });
      }
    } else if (activeTool === 'redact' || activeTool === 'pixelate' || activeTool === 'blur') {
      const rect = normalizeRect(pointerStartRef.current, pt, canvas.width, canvas.height);
      drawCanvas({ draftRect: rect });
    } else if (activeTool === 'draw' || activeTool === 'highlight') {
      const last = freehandPointsRef.current[freehandPointsRef.current.length - 1];
      if (!last || Math.hypot(pt.x - last.x, pt.y - last.y) >= 1.5) {
        freehandPointsRef.current.push(pt);
        drawCanvas({ freehand: freehandPointsRef.current });
      }
    } else if (activeTool === 'arrow') {
      drawCanvas({ arrow: { start: pointerStartRef.current, end: pt } });
    }
  };

  const finishPointerInteraction = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawingRef.current) return;
    isDrawingRef.current = false;

    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }

    const canvas = canvasRef.current;
    const start = pointerStartRef.current;
    const end = pointerCurrentRef.current ?? start;
    const activeHandle = activeCropHandleRef.current;
    const liveCrop = liveCropRectRef.current;
    pointerStartRef.current = null;
    pointerCurrentRef.current = null;
    activeCropHandleRef.current = null;
    initialCropRef.current = null;
    liveCropRectRef.current = null;

    if (!canvas || !start || !end) return;

    const scale = resolveToolScale(canvas.width, canvas.height, strokeSize);

    if (activeTool === 'crop') {
      const rect =
        activeHandle && liveCrop
          ? liveCrop
          : normalizeRect(start, end, canvas.width, canvas.height);
      if (rect.width >= 12 && rect.height >= 12) {
        setPendingCrop(rect);
      } else {
        setPendingCrop(null);
        drawCanvas({ cropRect: null });
      }
      return;
    }

    if (activeTool === 'redact') {
      const rect = normalizeRect(start, end, canvas.width, canvas.height);
      if (rect.width >= 4 && rect.height >= 4) {
        setHistory((prev) =>
          pushEditorOperation(prev, { kind: 'redact', rect, color: redactColor }),
        );
      } else {
        drawCanvas();
      }
      return;
    }

    if (activeTool === 'pixelate') {
      const rect = normalizeRect(start, end, canvas.width, canvas.height);
      if (rect.width >= 6 && rect.height >= 6) {
        setHistory((prev) =>
          pushEditorOperation(prev, { kind: 'pixelate', rect, blockSize: scale.blockSize }),
        );
      } else {
        drawCanvas();
      }
      return;
    }

    if (activeTool === 'blur') {
      const rect = normalizeRect(start, end, canvas.width, canvas.height);
      if (rect.width >= 6 && rect.height >= 6) {
        setHistory((prev) =>
          pushEditorOperation(prev, { kind: 'blur', rect, radius: scale.blurRadius }),
        );
      } else {
        drawCanvas();
      }
      return;
    }

    if (activeTool === 'draw') {
      const points = [...freehandPointsRef.current];
      freehandPointsRef.current = [];
      if (points.length > 0) {
        setHistory((prev) =>
          pushEditorOperation(prev, {
            kind: 'draw',
            points,
            color: strokeColor,
            width: scale.strokeWidth,
          }),
        );
      }
      return;
    }

    if (activeTool === 'highlight') {
      const points = [...freehandPointsRef.current];
      freehandPointsRef.current = [];
      if (points.length > 0) {
        setHistory((prev) =>
          pushEditorOperation(prev, {
            kind: 'highlight',
            points,
            color: strokeColor,
            width: scale.highlightWidth,
          }),
        );
      }
      return;
    }

    if (activeTool === 'arrow') {
      if (Math.hypot(end.x - start.x, end.y - start.y) >= 8) {
        setHistory((prev) =>
          pushEditorOperation(prev, {
            kind: 'arrow',
            start,
            end,
            color: strokeColor,
            width: scale.strokeWidth,
          }),
        );
      } else {
        drawCanvas();
      }
    }
  };

  const applyPendingCrop = useCallback(() => {
    if (!pendingCrop || pendingCrop.width < 12 || pendingCrop.height < 12) return;
    const rect = pendingCrop;
    setPendingCrop(null);
    setHistory((prev) => pushEditorOperation(prev, { kind: 'crop', rect }));
  }, [pendingCrop]);

  const handleUndo = useCallback(() => {
    setPendingCrop(null);
    setHistory((prev) => undoEditorHistory(prev));
  }, []);

  const handleRedo = useCallback(() => {
    setPendingCrop(null);
    setHistory((prev) => redoEditorHistory(prev));
  }, []);

  const handleReset = useCallback(() => {
    setPendingCrop(null);
    setExportError(null);
    setHistory(resetEditorHistory());
  }, []);

  const handleUploadClick = useCallback(async () => {
    if (isExporting) return;
    setExportError(null);

    // Zero edits & no pending crop: upload original file directly for lossless speed
    if (!hasEdits && !pendingCrop) {
      onUpload(file, false);
      return;
    }

    const canvas = canvasRef.current;
    const img = imageRef.current;
    if (!canvas || !img) {
      onUpload(file, false);
      return;
    }

    setIsExporting(true);
    try {
      const finalOps = pendingCrop
        ? [...activeOps, { kind: 'crop' as const, rect: pendingCrop }]
        : activeOps;
      // Render clean canvas without crop/selection overlays before exporting
      renderOperationsToCanvas(img, img.naturalWidth, img.naturalHeight, canvas, finalOps);
      const editedFile = await exportCanvasToFile(canvas, file);
      onUpload(editedFile, true);
    } catch (err) {
      setExportError(
        err instanceof Error
          ? err.message
          : 'Could not export the edited image. Try resetting or cropping smaller.',
      );
      setIsExporting(false);
    }
  }, [activeOps, file, hasEdits, isExporting, onUpload, pendingCrop]);

  // Keyboard shortcuts while editing/staging: Undo, Redo, Upload (Ctrl/Cmd+Enter), Escape
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable)
      ) {
        return;
      }

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) {
          handleRedo();
        } else {
          handleUndo();
        }
        return;
      }

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        handleRedo();
        return;
      }

      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
        e.preventDefault();
        void handleUploadClick();
        return;
      }

      if (e.key === 'Enter' && pendingCrop && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        applyPendingCrop();
        return;
      }

      if (e.key === 'Escape') {
        if (pendingCrop) {
          e.preventDefault();
          setPendingCrop(null);
        } else {
          e.preventDefault();
          onCancel();
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [applyPendingCrop, handleRedo, handleUndo, handleUploadClick, onCancel, pendingCrop]);

  const showColorControls =
    activeTool === 'draw' ||
    activeTool === 'arrow' ||
    activeTool === 'highlight' ||
    activeTool === 'redact';

  const showSizeControls = activeTool !== 'crop' && activeTool !== 'redact';

  return (
    <section
      aria-label="Local image preview, editor, and privacy settings"
      className="animate-enter flex flex-1 flex-col"
    >
      {/* Top Privacy & Upload Action Bar */}
      <div className="border-b border-[var(--rule)] bg-[var(--bg-surface)] px-4 py-3 sm:px-6">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          {/* Privacy Access Policy Controls */}
          <div className="flex flex-wrap items-center gap-2.5">
            <div
              role="group"
              aria-label="Link access mode"
              className="inline-flex rounded border border-[var(--rule-strong)] bg-[var(--bg-recessed)] p-0.5"
            >
              <button
                type="button"
                aria-pressed={oneTime}
                onClick={() => onOneTimeChange(true)}
                className={`inline-flex h-8 items-center gap-1.5 rounded-xs px-2.5 font-mono text-xs font-medium transition-colors ${
                  oneTime
                    ? 'bg-[var(--ink-primary)] text-[var(--bg-page)]'
                    : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                }`}
              >
                <EyeOffIcon className="h-3.5 w-3.5" />
                <span>One-time</span>
              </button>
              <button
                type="button"
                aria-pressed={!oneTime}
                onClick={() => onOneTimeChange(false)}
                className={`inline-flex h-8 items-center gap-1.5 rounded-xs px-2.5 font-mono text-xs font-medium transition-colors ${
                  !oneTime
                    ? 'bg-[var(--ink-primary)] text-[var(--bg-page)]'
                    : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                }`}
              >
                <ClockIcon className="h-3.5 w-3.5" />
                <span>Custom expiry</span>
              </button>
            </div>

            {oneTime ? (
              <span className="font-mono text-[11px] text-[var(--ink-secondary)]">
                Deletes after 1st download · 5h max if unused
              </span>
            ) : (
              <div
                role="group"
                aria-label="Expiration period"
                className="inline-flex items-center gap-1"
              >
                <span className="mr-1 font-mono text-[11px] uppercase tracking-[0.05em] text-[var(--ink-muted)]">
                  TTL
                </span>
                {ALLOWED_TTL_HOURS.map((hours) => {
                  const selected = ttlHours === hours;
                  return (
                    <button
                      key={hours}
                      type="button"
                      aria-pressed={selected}
                      aria-label={`Expire after ${hours} ${hours === 1 ? 'hour' : 'hours'}`}
                      onClick={() => onTtlHoursChange(hours)}
                      className={`inline-flex h-8 min-w-[36px] items-center justify-center rounded border px-2 font-mono text-xs font-medium transition-colors ${
                        selected
                          ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-ink)]'
                          : 'border-[var(--rule)] bg-[var(--bg-surface)] text-[var(--ink-secondary)] hover:border-[var(--rule-strong)] hover:text-[var(--ink-primary)]'
                      }`}
                    >
                      {hours}h
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Primary Upload & Cancel Actions */}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onCancel}
              disabled={isExporting}
              className="btn-outline inline-flex h-9 items-center gap-1.5 rounded px-3 text-xs font-medium disabled:opacity-50"
            >
              <CloseIcon className="h-3.5 w-3.5" />
              <span>Cancel</span>
            </button>

            <button
              type="button"
              onClick={() => void handleUploadClick()}
              disabled={isExporting}
              className="btn-accent inline-flex h-9 flex-1 items-center justify-center gap-2 rounded px-4 text-xs font-medium disabled:opacity-50 sm:flex-none"
            >
              <UploadIcon className="h-3.5 w-3.5" />
              <span>
                {isExporting
                  ? 'Preparing image…'
                  : hasEdits || pendingCrop
                    ? 'Upload edited image'
                    : 'Quick upload'}
              </span>
              <kbd className="keycap-sm hidden font-mono sm:inline-flex">
                {isMac ? '⌘↵' : 'Ctrl↵'}
              </kbd>
            </button>
          </div>
        </div>

        {/* One-time link preview caution */}
        {oneTime ? (
          <div className="mt-2.5 flex items-start gap-2 border-t border-[var(--rule)] pt-2.5 text-xs text-[var(--ink-secondary)]">
            <AlertIcon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--accent-ink)]" />
            <p>
              <strong className="font-medium text-[var(--ink-primary)]">One-time access:</strong>{' '}
              The link becomes permanently invalid after its first successful download. Common chat
              preview bots (Slack, Discord, WhatsApp) are automatically blocked, though non-standard
              link previews can consume the link early.
            </p>
          </div>
        ) : (
          <div className="mt-2.5 flex items-start gap-2 border-t border-[var(--rule)] pt-2.5 text-xs text-[var(--ink-secondary)]">
            <ClockIcon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--ink-muted)]" />
            <p>
              <strong className="font-medium text-[var(--ink-primary)]">
                Timed link ({ttlHours} {ttlHours === 1 ? 'hour' : 'hours'}):
              </strong>{' '}
              Can be fetched multiple times until expiration, then permanently deleted from storage.
            </p>
          </div>
        )}
      </div>

      {/* Local Editor Toolbar */}
      <div className="border-b border-[var(--rule)] bg-[var(--bg-recessed)] px-4 py-2.5 sm:px-6">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          {/* Drawing / Redaction / Crop tools */}
          <div
            role="toolbar"
            aria-label="Local image editing tools"
            className="flex flex-wrap items-center gap-1"
          >
            {TOOL_ITEMS.map((item) => {
              const Icon = item.icon;
              const selected = activeTool === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={selected}
                  title={item.hint}
                  onClick={() => {
                    setActiveTool(item.id);
                    if (item.id !== 'crop') setPendingCrop(null);
                  }}
                  className={`inline-flex h-9 items-center gap-1.5 rounded border px-2.5 text-xs font-medium transition-colors ${
                    selected
                      ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-ink)]'
                      : 'border-transparent bg-transparent text-[var(--ink-secondary)] hover:border-[var(--rule-strong)] hover:bg-[var(--bg-surface)] hover:text-[var(--ink-primary)]'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5 shrink-0" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>

          {/* Color, Size & History controls */}
          <div className="flex flex-wrap items-center gap-2">
            {showColorControls ? (
              <div
                role="group"
                aria-label="Tool color"
                className="flex items-center gap-1.5 border-r border-[var(--rule)] pr-2.5"
              >
                {EDITOR_COLORS.map((c) => {
                  const currentVal = activeTool === 'redact' ? redactColor : strokeColor;
                  const active = currentVal === c.value;
                  return (
                    <button
                      key={c.id}
                      type="button"
                      aria-label={`${c.label} color`}
                      aria-pressed={active}
                      title={c.label}
                      onClick={() => {
                        if (activeTool === 'redact') {
                          setRedactColor(c.value);
                        } else {
                          setStrokeColor(c.value);
                        }
                      }}
                      className={`flex h-6 w-6 items-center justify-center rounded-full border transition-transform ${
                        active
                          ? 'scale-110 border-[var(--ink-primary)] ring-2 ring-[var(--accent-ink)] ring-offset-1 ring-offset-[var(--bg-recessed)]'
                          : 'border-[var(--rule-strong)] hover:scale-105'
                      }`}
                      style={{ backgroundColor: c.value }}
                    />
                  );
                })}
              </div>
            ) : null}

            {showSizeControls ? (
              <div
                role="group"
                aria-label="Stroke or redaction strength"
                className="flex items-center gap-1 border-r border-[var(--rule)] pr-2.5"
              >
                {SIZE_ITEMS.map((s) => {
                  const active = strokeSize === s.id;
                  return (
                    <button
                      key={s.id}
                      type="button"
                      aria-pressed={active}
                      aria-label={`Size ${s.label}`}
                      onClick={() => setStrokeSize(s.id)}
                      className={`inline-flex h-7 w-7 items-center justify-center rounded font-mono text-[11px] font-semibold transition-colors ${
                        active
                          ? 'bg-[var(--ink-primary)] text-[var(--bg-page)]'
                          : 'text-[var(--ink-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--ink-primary)]'
                      }`}
                    >
                      {s.label}
                    </button>
                  );
                })}
              </div>
            ) : null}

            {/* Undo / Redo / Reset */}
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={handleUndo}
                disabled={!canUndo}
                aria-label="Undo edit"
                title={`Undo (${isMac ? '⌘Z' : 'Ctrl+Z'})`}
                className="btn-outline inline-flex h-8 items-center gap-1 rounded px-2 text-xs font-medium disabled:opacity-40"
              >
                <UndoIcon className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Undo</span>
              </button>

              <button
                type="button"
                onClick={handleRedo}
                disabled={!canRedo}
                aria-label="Redo edit"
                title={`Redo (${isMac ? '⌘⇧Z' : 'Ctrl+Y'})`}
                className="btn-outline inline-flex h-8 items-center gap-1 rounded px-2 text-xs font-medium disabled:opacity-40"
              >
                <RedoIcon className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Redo</span>
              </button>

              <button
                type="button"
                onClick={handleReset}
                disabled={!hasEdits && !pendingCrop}
                aria-label="Reset all edits"
                title="Reset image to original"
                className="btn-outline inline-flex h-8 items-center gap-1 rounded px-2 text-xs font-medium disabled:opacity-40"
              >
                <RefreshIcon className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Reset</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Stable crop control bar (shown whenever Crop tool is active so canvas never jumps vertically) */}
      {activeTool === 'crop' || pendingCrop ? (
        <div className="flex min-h-[44px] flex-wrap items-center justify-between gap-2 border-b border-[var(--accent-rule)] bg-[var(--accent-soft)] px-4 py-2 text-xs sm:px-6">
          {pendingCrop ? (
            <>
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
                <span className="font-mono font-semibold text-[var(--ink-primary)]">
                  Crop: {pendingCrop.width} × {pendingCrop.height}px
                </span>
                <span className="text-[var(--ink-secondary)]">
                  Drag corners/edges to resize, or drag inside to move.
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={applyPendingCrop}
                  className="btn-accent inline-flex h-7 items-center gap-1 rounded px-3 text-xs font-medium"
                >
                  <CheckIcon className="h-3.5 w-3.5" />
                  Apply crop
                </button>
                <button
                  type="button"
                  onClick={() => setPendingCrop(null)}
                  className="btn-outline inline-flex h-7 items-center rounded px-2.5 text-xs font-medium"
                >
                  Clear
                </button>
              </div>
            </>
          ) : (
            <span className="text-[var(--ink-secondary)]">
              Drag on the image to draw a crop box — then drag any corner or edge handle to adjust
              its size before applying.
            </span>
          )}
        </div>
      ) : null}

      {exportError ? (
        <div
          role="alert"
          className="flex items-center gap-2 border-b border-[var(--danger-rule)] bg-[var(--danger-soft)] px-4 py-2 text-xs text-[var(--danger-ink)] sm:px-6"
        >
          <AlertIcon className="h-4 w-4 shrink-0" />
          <span>{exportError}</span>
        </div>
      ) : null}

      {/* Interactive Local Canvas Light-Table */}
      <div className="stage-grid flex flex-1 flex-col items-center justify-center p-4 sm:p-6">
        <div className="specimen-mat relative flex max-h-[58vh] w-full max-w-4xl items-center justify-center overflow-hidden border border-[var(--rule-strong)] p-2">
          {loadFailed ? (
            <div className="flex flex-col items-center gap-2 p-8 text-center">
              <img
                src={previewUrl}
                alt={`Preview of ${file.name}`}
                className="max-h-[46vh] w-auto max-w-full object-contain"
              />
              <p className="font-mono text-xs text-[var(--ink-secondary)]">
                Canvas editing unavailable in this browser — you can still upload directly.
              </p>
            </div>
          ) : (
            <canvas
              ref={canvasRef}
              aria-label={`Local image editor canvas for ${file.name}`}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={finishPointerInteraction}
              onPointerCancel={finishPointerInteraction}
              style={{ cursor: activeTool === 'crop' ? cropCursor : 'crosshair' }}
              className="max-h-[54vh] w-auto max-w-full select-none touch-none"
            />
          )}
        </div>
      </div>

      {/* Local-Only Privacy Footer Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--rule)] bg-[var(--bg-surface)] px-4 py-2.5 font-mono text-[11px] text-[var(--ink-secondary)] sm:px-6">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="truncate font-semibold text-[var(--ink-primary)]" title={file.name}>
            {file.name || 'clipboard-image.png'}
          </span>
          {dimensions.width > 0 ? (
            <span>
              {dimensions.width} × {dimensions.height}px
            </span>
          ) : null}
          <span>{formatBytes(file.size)}</span>
          {hasEdits ? (
            <span className="text-[var(--accent-ink)]">
              · {history.cursor} local {history.cursor === 1 ? 'edit' : 'edits'}
            </span>
          ) : null}
        </div>

        <div className="flex items-center gap-1.5 text-[var(--ink-muted)]">
          <ShieldIcon className="h-3.5 w-3.5 text-[var(--accent-ink)]" />
          <span>100% local in browser — only the final image is uploaded</span>
        </div>
      </div>
    </section>
  );
}

export default ImageEditor;
