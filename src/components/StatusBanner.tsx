import type { UploadErrorState, UploadStatus } from '../hooks/useUpload';
import { AlertIcon, CheckIcon, ClockIcon, CloseIcon, RefreshIcon } from './Icons';

interface StatusBannerProps {
  status: UploadStatus;
  error: UploadErrorState | null;
  onRetry: () => void;
  onReset: () => void;
  onDismissError: () => void;
}

export function StatusBanner({
  status,
  error,
  onRetry,
  onReset,
  onDismissError,
}: StatusBannerProps) {
  if (error) {
    return (
      <div
        role="alert"
        className="animate-enter flex flex-col gap-3 border-b border-[var(--danger-rule)] bg-[var(--danger-soft)] px-4 py-3 text-sm sm:flex-row sm:items-center sm:justify-between sm:px-6"
      >
        <div className="flex items-start gap-2.5">
          <AlertIcon className="mt-0.5 h-4 w-4 shrink-0 text-[var(--danger-ink)]" />
          <div className="space-y-0.5">
            <p className="font-medium leading-snug text-[var(--ink-primary)]">{error.message}</p>
            {error.retryAfterSeconds ? (
              <p className="font-mono text-xs text-[var(--ink-secondary)]">
                Try again in ~{error.retryAfterSeconds}s.
              </p>
            ) : null}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2 self-end sm:self-center">
          {error.canRetry ? (
            <button
              type="button"
              onClick={onRetry}
              className="btn-outline inline-flex h-8 items-center gap-1.5 rounded px-3 text-xs font-medium"
            >
              <RefreshIcon className="h-3.5 w-3.5" />
              Retry upload
            </button>
          ) : null}
          <button
            type="button"
            onClick={onDismissError}
            aria-label="Dismiss error"
            className="btn-ghost inline-flex h-7 w-7 items-center justify-center rounded"
          >
            <CloseIcon className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    );
  }

  if (status === 'deleted') {
    return (
      <div
        role="status"
        className="animate-enter flex flex-col gap-3 border-b border-[var(--rule)] bg-[var(--ok-soft)] px-4 py-3 text-sm sm:flex-row sm:items-center sm:justify-between sm:px-6"
      >
        <div className="flex items-center gap-2.5">
          <CheckIcon className="h-4 w-4 shrink-0 text-[var(--ok-ink)]" />
          <p className="font-medium text-[var(--ink-primary)]">
            Image permanently deleted. Its link is no longer accessible.
          </p>
        </div>
        <button
          type="button"
          onClick={onReset}
          className="btn-outline inline-flex h-8 shrink-0 items-center justify-center rounded px-3 text-xs font-medium"
        >
          Dismiss
        </button>
      </div>
    );
  }

  if (status === 'expired') {
    return (
      <div
        role="status"
        className="animate-enter flex flex-col gap-3 border-b border-[var(--warn-rule)] bg-[var(--warn-soft)] px-4 py-3 text-sm sm:flex-row sm:items-center sm:justify-between sm:px-6"
      >
        <div className="flex items-start gap-2.5">
          <ClockIcon className="mt-0.5 h-4 w-4 shrink-0 text-[var(--warn-ink)]" />
          <div>
            <p className="font-medium text-[var(--ink-primary)]">
              This temporary image has expired.
            </p>
            <p className="mt-0.5 text-xs text-[var(--ink-secondary)]">
              The direct URL is no longer accessible. Paste or select a new image to continue.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onReset}
          className="btn-accent inline-flex h-8 shrink-0 items-center justify-center rounded px-3.5 text-xs font-medium"
        >
          Upload new image
        </button>
      </div>
    );
  }

  return null;
}
