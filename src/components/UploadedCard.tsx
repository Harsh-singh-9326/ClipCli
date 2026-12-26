import { useEffect, useState } from 'react';
import { formatBytes } from '../../shared/constants';
import type { UploadResponse } from '../../shared/types';
import { CloseIcon, ExpandIcon, ShieldIcon } from './Icons';

interface UploadedCardProps {
  upload: UploadResponse;
  previewUrl: string | null;
  isExpired: boolean;
  onReplaceFile: (file: File) => void;
}

export function UploadedCard({
  upload,
  previewUrl,
  isExpired,
  onReplaceFile,
}: UploadedCardProps) {
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [isDraggingReplace, setIsDraggingReplace] = useState(false);

  useEffect(() => {
    if (!lightboxOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLightboxOpen(false);
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [lightboxOpen]);

  const imageSrc = previewUrl ?? upload.url;

  return (
    <>
      <section
        aria-label="Uploaded image preview"
        onDragOver={(e) => {
          e.preventDefault();
          setIsDraggingReplace(true);
        }}
        onDragLeave={() => setIsDraggingReplace(false)}
        onDrop={(e) => {
          e.preventDefault();
          setIsDraggingReplace(false);
          const file = e.dataTransfer.files?.[0];
          if (file) onReplaceFile(file);
        }}
        className={`animate-enter flex h-full flex-col transition-colors ${
          isDraggingReplace ? 'bg-[var(--accent-soft)]' : 'bg-[var(--bg-stage)]'
        }`}
      >
        {/* Full-bleed specimen light-table */}
        <div className="relative flex flex-1 items-center justify-center p-4 sm:p-6">
          <button
            type="button"
            onClick={() => setLightboxOpen(true)}
            disabled={isExpired}
            aria-label={`Inspect ${upload.filename} at full size`}
            className="specimen-mat group relative flex min-h-[220px] max-h-[420px] w-full items-center justify-center overflow-hidden border border-[var(--rule)] p-2.5 transition-colors hover:border-[var(--rule-strong)] disabled:cursor-default"
          >
            {/* Viewfinder corner ticks */}
            <span
              aria-hidden="true"
              className="pointer-events-none absolute left-1.5 top-1.5 h-3 w-3 border-l border-t border-[var(--rule-strong)] transition-colors group-hover:border-[var(--accent-ink)]"
            />
            <span
              aria-hidden="true"
              className="pointer-events-none absolute right-1.5 top-1.5 h-3 w-3 border-r border-t border-[var(--rule-strong)] transition-colors group-hover:border-[var(--accent-ink)]"
            />
            <span
              aria-hidden="true"
              className="pointer-events-none absolute bottom-1.5 left-1.5 h-3 w-3 border-b border-l border-[var(--rule-strong)] transition-colors group-hover:border-[var(--accent-ink)]"
            />
            <span
              aria-hidden="true"
              className="pointer-events-none absolute bottom-1.5 right-1.5 h-3 w-3 border-b border-r border-[var(--rule-strong)] transition-colors group-hover:border-[var(--accent-ink)]"
            />

            <img
              src={imageSrc}
              alt={`Preview of ${upload.filename}`}
              className={`max-h-[385px] w-full object-contain transition-transform duration-200 ${
                isExpired ? 'opacity-45 grayscale' : 'group-hover:scale-[1.01]'
              }`}
            />

            {!isExpired ? (
              <span className="pointer-events-none absolute bottom-3 right-3 inline-flex items-center gap-1.5 rounded border border-[var(--rule-strong)] bg-[var(--bg-surface)] px-2.5 py-1 font-mono text-[11px] font-medium text-[var(--ink-primary)] opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-visible:opacity-100">
                <ExpandIcon className="h-3 w-3 text-[var(--accent-ink)]" />
                Inspect
              </span>
            ) : null}

            {isDraggingReplace ? (
              <div className="absolute inset-0 flex items-center justify-center bg-[var(--accent-soft)] backdrop-blur-[1px]">
                <span className="border border-[var(--accent-ink)] bg-[var(--bg-surface)] px-3.5 py-1.5 font-mono text-xs font-semibold uppercase tracking-wide text-[var(--accent-ink)]">
                  Drop to replace
                </span>
              </div>
            ) : null}
          </button>
        </div>

        {/* Architectural specimen ledger (hairline top rule, zero card border) */}
        <dl className="grid grid-cols-2 gap-x-4 gap-y-2 border-t border-[var(--rule)] bg-[var(--bg-surface)] px-4 py-3 font-mono text-[11px] sm:grid-cols-2 sm:px-6">
          <div className="col-span-2 min-w-0">
            <dt className="sr-only">Filename</dt>
            <dd
              className="truncate text-xs font-semibold text-[var(--ink-primary)]"
              title={upload.filename}
            >
              {upload.filename}
            </dd>
          </div>
          <div>
            <dt className="text-[10px] uppercase tracking-[0.06em] text-[var(--ink-muted)]">
              Dimensions
            </dt>
            <dd className="text-[var(--ink-secondary)]">
              {upload.width} × {upload.height}px
            </dd>
          </div>
          <div>
            <dt className="text-[10px] uppercase tracking-[0.06em] text-[var(--ink-muted)]">
              Size / Type
            </dt>
            <dd className="text-[var(--ink-secondary)]">
              {formatBytes(upload.size)} · {upload.mimeType.replace('image/', '').toUpperCase()}
            </dd>
          </div>
          <div>
            <dt className="text-[10px] uppercase tracking-[0.06em] text-[var(--ink-muted)]">
              Access Policy
            </dt>
            <dd className="text-[var(--ink-secondary)]">
              {upload.oneTime
                ? `One-time · ${upload.ttlHours}h max`
                : `Timed link · ${upload.ttlHours}h`}
            </dd>
          </div>
          <div>
            <dt className="text-[10px] uppercase tracking-[0.06em] text-[var(--ink-muted)]">
              Sanitization
            </dt>
            <dd className="flex items-center gap-1 text-[var(--ink-secondary)]">
              <ShieldIcon className="h-3 w-3 text-[var(--accent-ink)]" />
              <span>{upload.metadataStripped ? 'EXIF stripped' : 'Verified clean'}</span>
            </dd>
          </div>
        </dl>
      </section>

      {/* Full-size lightbox inspection modal */}
      {lightboxOpen ? (
        <div
          className="animate-fade fixed inset-0 z-50 flex flex-col items-center justify-center bg-black/85 p-4 backdrop-blur-xs sm:p-8"
          role="dialog"
          aria-modal="true"
          aria-label={`Full-size preview of ${upload.filename}`}
          onClick={(e) => {
            if (e.target === e.currentTarget) setLightboxOpen(false);
          }}
        >
          <div className="mb-3 flex w-full max-w-5xl items-center justify-between gap-4 font-mono text-xs text-[#f2f0ea]">
            <div className="min-w-0">
              <span className="truncate font-semibold">{upload.filename}</span>
              <span className="ml-3 text-[#a8a49b]">
                {upload.width} × {upload.height}px · {formatBytes(upload.size)}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setLightboxOpen(false)}
              aria-label="Close full-size preview"
              className="inline-flex h-8 items-center gap-1.5 rounded border border-white/20 bg-white/10 px-3 text-xs font-medium text-white transition-colors hover:bg-white/20"
            >
              <CloseIcon className="h-3.5 w-3.5" />
              Close
            </button>
          </div>

          <div className="flex max-h-[82vh] w-full max-w-5xl items-center justify-center overflow-auto border border-white/15 bg-[#111110] p-2">
            <img
              src={imageSrc}
              alt={`Full-size preview of ${upload.filename}`}
              className="max-h-[78vh] w-auto max-w-full object-contain"
            />
          </div>
        </div>
      ) : null}
    </>
  );
}
