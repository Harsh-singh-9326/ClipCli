import { useCallback, useMemo, useRef, useState } from 'react';
import { formatBytes, SUPPORTED_MIME_TYPES } from '../../shared/constants';
import type { UploadStatus } from '../hooks/useUpload';
import { ClipboardIcon, ImageIcon, UploadIcon } from './Icons';

interface UploadZoneProps {
  status: UploadStatus;
  progress: number;
  previewUrl: string | null;
  pendingFile: { name: string; size: number } | null;
  onFileSelected: (file: File, source: 'paste' | 'drop' | 'file') => void;
  onCancelUpload: () => void;
  onValidationError: (message: string, code?: string) => void;
}

function isMacPlatform(): boolean {
  if (typeof navigator === 'undefined') return false;
  const platform =
    (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData
      ?.platform ??
    navigator.platform ??
    navigator.userAgent;
  return /mac|iphone|ipad|ipod/i.test(platform);
}

function isTouchDevice(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia?.('(pointer: coarse)').matches ||
    /android|iphone|ipad|ipod/i.test(navigator.userAgent)
  );
}

export function UploadZone({
  status,
  progress,
  previewUrl,
  pendingFile,
  onFileSelected,
  onCancelUpload,
  onValidationError,
}: UploadZoneProps) {
  const [isDragging, setIsDragging] = useState(false);
  const [pasteHint, setPasteHint] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const dragDepthRef = useRef(0);

  const isMac = useMemo(() => isMacPlatform(), []);
  const isTouch = useMemo(() => isTouchDevice(), []);

  const isBusy =
    status === 'detected' || status === 'validating' || status === 'uploading';

  const handleFiles = useCallback(
    (files: FileList | null, source: 'drop' | 'file') => {
      if (!files || files.length === 0) return;
      const first = files[0];
      if (!first) return;
      setPasteHint(null);
      onFileSelected(first, source);
    },
    [onFileSelected],
  );

  const handleDragEnter = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current += 1;
    setIsDragging(true);
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'copy';
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current -= 1;
    if (dragDepthRef.current <= 0) {
      dragDepthRef.current = 0;
      setIsDragging(false);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current = 0;
    setIsDragging(false);
    handleFiles(e.dataTransfer.files, 'drop');
  };

  const handleClipboardButton = async (e: React.MouseEvent) => {
    e.stopPropagation();
    setPasteHint(null);
    if (
      typeof navigator === 'undefined' ||
      !navigator.clipboard ||
      typeof navigator.clipboard.read !== 'function'
    ) {
      setPasteHint(
        isTouch
          ? 'Your browser blocks direct clipboard reads — tap "Select image" to choose a photo.'
          : `Press ${isMac ? '⌘ + V' : 'Ctrl + V'} anywhere on this page, or select a file.`,
      );
      return;
    }

    try {
      const items = await navigator.clipboard.read();
      for (const item of items) {
        const imageType =
          item.types.find((t) =>
            (SUPPORTED_MIME_TYPES as readonly string[]).includes(t),
          ) ?? item.types.find((t) => t.startsWith('image/'));
        if (imageType) {
          const blob = await item.getType(imageType);
          const ext =
            imageType === 'image/jpeg'
              ? 'jpg'
              : imageType === 'image/webp'
                ? 'webp'
                : 'png';
          const file = new File(
            [blob],
            `clipboard-${new Date().toISOString().slice(11, 19).replace(/:/g, '')}.${ext}`,
            { type: imageType },
          );
          onFileSelected(file, 'paste');
          return;
        }
      }
      onValidationError(
        'No image found in your clipboard. Copy a screenshot first, then paste again.',
      );
    } catch {
      setPasteHint(
        isTouch
          ? 'Clipboard access blocked — tap "Select image" to pick from your photo library.'
          : `Clipboard permission denied. Press ${isMac ? '⌘ + V' : 'Ctrl + V'} directly or choose a file.`,
      );
    }
  };

  const bracketColor = isDragging
    ? 'border-[var(--accent-ink)]'
    : 'border-[var(--rule-strong)] group-hover:border-[var(--accent-ink)]';

  const bracketInset = isDragging ? 'inset-3 sm:inset-4' : 'inset-5 sm:inset-7';

  return (
    <section aria-label="Upload image" className="flex h-full flex-col">
      <div
        onDragEnter={handleDragEnter}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        onClick={() => {
          if (!isBusy) fileInputRef.current?.click();
        }}
        className={`stage-grid group relative flex min-h-[340px] flex-1 flex-col items-center justify-center px-6 py-12 text-center transition-colors duration-150 sm:min-h-[440px] sm:px-10 ${
          isDragging ? 'bg-[var(--accent-soft)]' : ''
        } ${!isBusy ? 'cursor-pointer' : ''}`}
      >
        {/* Architectural viewfinder corner registration marks — ClipCLI signature motif */}
        <div
          aria-hidden="true"
          className={`pointer-events-none absolute transition-all duration-150 ${bracketInset}`}
        >
          <span
            className={`absolute left-0 top-0 h-5 w-5 border-l-2 border-t-2 transition-colors duration-150 ${bracketColor}`}
          />
          <span
            className={`absolute right-0 top-0 h-5 w-5 border-r-2 border-t-2 transition-colors duration-150 ${bracketColor}`}
          />
          <span
            className={`absolute bottom-0 left-0 h-5 w-5 border-b-2 border-l-2 transition-colors duration-150 ${bracketColor}`}
          />
          <span
            className={`absolute bottom-0 right-0 h-5 w-5 border-b-2 border-r-2 transition-colors duration-150 ${bracketColor}`}
          />
        </div>

        {/* Subtle corner coordinates cleanly inset from viewfinder brackets */}
        <span
          aria-hidden="true"
          className="pointer-events-none absolute left-11 top-10 hidden font-mono text-[10px] uppercase tracking-[0.1em] text-[var(--ink-muted)] sm:block"
        >
          {isDragging ? 'DROP TO CAPTURE' : 'CAPTURE STAGE'}
        </span>
        <span
          aria-hidden="true"
          className="pointer-events-none absolute right-11 top-10 hidden font-mono text-[10px] uppercase tracking-[0.1em] text-[var(--ink-muted)] sm:block"
        >
          MAX 10 MB
        </span>

        <input
          ref={fileInputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          className="sr-only"
          aria-label="Choose an image file to upload"
          onChange={(e) => {
            handleFiles(e.target.files, 'file');
            e.target.value = '';
          }}
        />

        {isBusy ? (
          <div
            className="animate-fade relative z-10 w-full max-w-sm"
            onClick={(e) => e.stopPropagation()}
          >
            {previewUrl ? (
              <div className="specimen-mat mx-auto mb-5 h-28 w-44 overflow-hidden border border-[var(--rule-strong)] p-1">
                <img
                  src={previewUrl}
                  alt="Uploading preview"
                  className="h-full w-full object-contain"
                />
              </div>
            ) : (
              <div className="mx-auto mb-5 flex h-12 w-12 items-center justify-center border border-[var(--accent-rule)] bg-[var(--accent-soft)] text-[var(--accent-ink)]">
                <ImageIcon className="h-5 w-5 animate-pulse" />
              </div>
            )}

            <div className="flex items-center justify-between gap-2 font-mono text-xs text-[var(--ink-primary)]">
              <span className="truncate">
                {status === 'detected' && 'CLIPBOARD DETECTED'}
                {status === 'validating' && 'VALIDATING & STRIPPING EXIF'}
                {status === 'uploading' && 'UPLOADING SCREENSHOT'}
              </span>
              <span className="shrink-0 font-semibold text-[var(--accent-ink)]">
                {status === 'uploading' ? `${progress}%` : '…'}
              </span>
            </div>

            <div
              className="mt-2.5 h-1.5 w-full overflow-hidden bg-[var(--rule)]"
              role="progressbar"
              aria-valuenow={progress}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label="Image upload progress"
            >
              <div
                className="h-full bg-[var(--accent)] transition-[width] duration-150 ease-out"
                style={{ width: `${Math.max(10, progress)}%` }}
              />
            </div>

            {pendingFile ? (
              <p className="mt-2.5 truncate font-mono text-[11px] text-[var(--ink-muted)]">
                {pendingFile.name} · {formatBytes(pendingFile.size)}
              </p>
            ) : null}

            <button
              type="button"
              onClick={onCancelUpload}
              className="btn-outline mt-5 inline-flex h-8 items-center rounded px-3.5 text-xs font-medium"
            >
              Cancel
            </button>
          </div>
        ) : (
          <div className="relative z-10 mx-auto flex max-w-md flex-col items-center">
            {!isTouch ? (
              <div className="mb-5 flex items-center gap-2">
                <kbd className="keycap font-mono">{isMac ? '⌘' : 'Ctrl'}</kbd>
                <span className="font-mono text-xs text-[var(--ink-muted)]">+</span>
                <kbd className="keycap font-mono">V</kbd>
              </div>
            ) : (
              <div className="mb-4 flex h-11 w-11 items-center justify-center rounded border border-[var(--rule-strong)] bg-[var(--bg-surface)] text-[var(--accent-ink)]">
                <UploadIcon className="h-5 w-5" />
              </div>
            )}

            <h2 className="text-lg font-semibold tracking-[-0.02em] text-[var(--ink-primary)] sm:text-xl">
              {isDragging
                ? 'Release to preview screenshot'
                : isTouch
                  ? 'Tap to select a screenshot'
                  : 'Paste anywhere or drop an image'}
            </h2>

            <p className="mt-1.5 text-sm text-[var(--ink-secondary)]">
              {isTouch
                ? 'Redact or crop locally in your browser before uploading.'
                : 'Preview, redact locally, or quick-upload with one click.'}
            </p>

            <div
              className="mt-6 flex w-full flex-col items-center justify-center gap-2.5 sm:w-auto sm:flex-row"
              onClick={(e) => e.stopPropagation()}
            >
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="btn-accent inline-flex h-10 w-full items-center justify-center gap-2 rounded px-5 text-sm font-medium sm:w-auto"
              >
                <UploadIcon className="h-4 w-4" />
                Select image
              </button>

              <button
                type="button"
                onClick={handleClipboardButton}
                className="btn-outline inline-flex h-10 w-full items-center justify-center gap-2 rounded px-4 text-sm font-medium sm:w-auto"
              >
                <ClipboardIcon className="h-4 w-4 text-[var(--ink-secondary)]" />
                Paste clipboard
              </button>
            </div>

            {pasteHint ? (
              <p
                className="mt-4 border border-[var(--rule-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs text-[var(--ink-secondary)]"
                role="status"
                onClick={(e) => e.stopPropagation()}
              >
                {pasteHint}
              </p>
            ) : null}
          </div>
        )}
      </div>
    </section>
  );
}
