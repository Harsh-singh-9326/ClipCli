import { AlertIcon, CheckIcon, CloseIcon } from './Icons';

export interface ToastMessage {
  id: number;
  tone: 'success' | 'info' | 'warning';
  text: string;
}

interface ToastProps {
  toast: ToastMessage | null;
  onDismiss: () => void;
}

export function Toast({ toast, onDismiss }: ToastProps) {
  if (!toast) return null;

  return (
    <div
      className="pointer-events-none fixed inset-x-0 bottom-14 z-40 flex justify-center px-4 sm:justify-end sm:px-6"
      aria-live="polite"
    >
      <div
        role="status"
        className="animate-enter pointer-events-auto flex items-center gap-2.5 rounded border border-[var(--rule-strong)] bg-[var(--bg-surface)] px-3.5 py-2.5 text-xs font-medium text-[var(--ink-primary)] shadow-[var(--shadow-dialog)]"
      >
        {toast.tone === 'warning' ? (
          <AlertIcon className="h-4 w-4 shrink-0 text-[var(--warn-ink)]" />
        ) : (
          <CheckIcon className="h-4 w-4 shrink-0 text-[var(--accent-ink)]" />
        )}
        <span>{toast.text}</span>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss notification"
          className="btn-ghost ml-1 inline-flex h-5 w-5 items-center justify-center rounded"
        >
          <CloseIcon className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}
