import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { buildAiPrompt } from '../shared/prompt';
import { Footer } from './components/Footer';
import { Header } from './components/Header';
import { ClockIcon, EyeOffIcon, RefreshIcon, TrashIcon } from './components/Icons';
import { InstructionsInput } from './components/InstructionsInput';
import type { LegalTab } from './components/LegalModal';
import { OutputPanel } from './components/OutputPanel';
import { StatusBanner } from './components/StatusBanner';
import { Toast, type ToastMessage } from './components/Toast';
import { UploadedCard } from './components/UploadedCard';
import { UploadZone } from './components/UploadZone';
import { useClipboardPaste } from './hooks/useClipboardPaste';
import { useCountdown } from './hooks/useCountdown';
import { useTheme } from './hooks/useTheme';
import { useUpload } from './hooks/useUpload';

const AgentGuideModal = lazy(() => import('./components/AgentGuideModal'));
const LegalModal = lazy(() => import('./components/LegalModal'));
const ImageEditor = lazy(() => import('./components/ImageEditor'));

export function App() {
  const { theme, toggleTheme } = useTheme();
  const {
    state,
    stageFile,
    commitUpload,
    cancelStaging,
    setOneTime,
    setTtlHours,
    selectHistoryItem,
    retryUpload,
    cancelUpload,
    deleteCurrentImage,
    markExpired,
    clearError,
    openNewUpload,
    reset,
    setValidationError,
  } = useUpload();

  const [instructions, setInstructions] = useState('');
  const [copyAnnouncement, setCopyAnnouncement] = useState('');
  const [guideOpen, setGuideOpen] = useState(false);
  const [legalTab, setLegalTab] = useState<LegalTab | null>(null);
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const replaceInputRef = useRef<HTMLInputElement>(null);

  const showToast = useCallback((tone: ToastMessage['tone'], text: string) => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    setToast({ id: Date.now(), tone, text });
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 2600);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  // Anonymous daily unique-visit ping (zero cookies, zero PII; deduplicated per browser tab session)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      if (window.sessionStorage.getItem('clipcli_visit_pinged') === '1') return;
      window.sessionStorage.setItem('clipcli_visit_pinged', '1');
    } catch {
      // Proceed if sessionStorage is unavailable in private contexts
    }
    fetch('/api/v1/visit', { method: 'POST', keepalive: true }).catch(() => {});
  }, []);

  const countdown = useCountdown(state.upload?.expiresAt ?? null);

  useEffect(() => {
    if (state.status === 'success' && countdown.expired) {
      markExpired();
    }
  }, [countdown.expired, markExpired, state.status]);

  const liveAnnouncement = copyAnnouncement || state.announcement;

  const handleImagePasted = useCallback(
    (file: File) => {
      void stageFile(file, 'paste');
    },
    [stageFile],
  );

  const handleNonImagePasted = useCallback(() => {
    setValidationError(
      'Pasted clipboard content is not a supported image. Copy a PNG, JPEG, or WebP screenshot and try again.',
    );
  }, [setValidationError]);

  useClipboardPaste({
    enabled: !guideOpen && legalTab === null,
    onImagePasted: handleImagePasted,
    onNonImagePasted: handleNonImagePasted,
  });

  const generatedPrompt = useMemo(() => {
    if (!state.upload) return '';
    try {
      const origin = typeof window !== 'undefined' ? window.location.origin : undefined;
      return buildAiPrompt(state.upload.url, instructions, origin, {
        oneTime: state.upload.oneTime,
      });
    } catch {
      return '';
    }
  }, [state.upload, instructions]);

  const isStaging =
    state.status === 'staging' &&
    state.stagedFile !== null &&
    state.stagedPreviewUrl !== null;

  const hasActiveUpload =
    !isStaging &&
    state.upload !== null &&
    (state.status === 'success' || state.status === 'deleting' || state.status === 'expired');

  const isExpired = state.status === 'expired' || countdown.expired;

  // Power-user keyboard shortcut: Ctrl+Enter / Cmd+Enter copies the AI prompt immediately
  useEffect(() => {
    if (!hasActiveUpload || isExpired || !generatedPrompt || guideOpen || legalTab !== null) {
      return;
    }

    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
        e.preventDefault();
        if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
          void navigator.clipboard
            .writeText(generatedPrompt)
            .then(() => {
              setCopyAnnouncement('AI prompt copied to clipboard.');
              showToast('success', 'AI prompt copied via keyboard shortcut.');
            })
            .catch(() => {
              showToast('warning', 'Clipboard blocked — use the Copy AI prompt button.');
            });
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [generatedPrompt, guideOpen, hasActiveUpload, isExpired, legalTab, showToast]);

  const ttlProgressPercent = useMemo(() => {
    if (!state.upload) return 0;
    const totalMs = Math.max(
      1,
      Date.parse(state.upload.expiresAt) - Date.parse(state.upload.createdAt),
    );
    return Math.max(0, Math.min(100, (countdown.remainingMs / totalMs) * 100));
  }, [countdown.remainingMs, state.upload]);

  const handleDelete = async () => {
    const deleted = await deleteCurrentImage();
    if (deleted) {
      showToast('info', 'Image permanently deleted.');
    }
  };

  return (
    <div className="flex min-h-screen flex-col bg-[var(--bg-page)] text-[var(--ink-primary)]">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-3 focus:z-50 focus:rounded focus:bg-[var(--accent)] focus:px-3 focus:py-2 text-xs font-medium text-white"
      >
        Skip to main content
      </a>

      <Header
        theme={theme}
        onToggleTheme={toggleTheme}
        onOpenGuide={() => setGuideOpen(true)}
        onLogoClick={() => {
          openNewUpload();
          setInstructions('');
        }}
      />

      {/* Screen reader status announcements */}
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {liveAnnouncement}
      </div>

      <main id="main-content" className="mx-auto flex w-full max-w-6xl flex-1 flex-col border-x border-[var(--rule)]">
        <StatusBanner
          status={state.status}
          error={state.error}
          onRetry={retryUpload}
          onReset={reset}
          onDismissError={clearError}
        />

        {isStaging && state.stagedFile && state.stagedPreviewUrl ? (
          <Suspense
            fallback={
              <div className="flex flex-1 items-center justify-center p-12 font-mono text-xs text-[var(--ink-secondary)]">
                Loading local editor…
              </div>
            }
          >
            <ImageEditor
              key={state.stagedPreviewUrl}
              file={state.stagedFile}
              previewUrl={state.stagedPreviewUrl}
              oneTime={state.oneTime}
              ttlHours={state.ttlHours}
              onOneTimeChange={setOneTime}
              onTtlHoursChange={setTtlHours}
              onUpload={(finalFile) => void commitUpload(finalFile)}
              onCancel={cancelStaging}
            />
          </Suspense>
        ) : !hasActiveUpload ? (
          /* Swiss Architectural Asymmetric Split Canvas (Empty / Uploading State) */
          <div className="grid flex-1 grid-cols-1 lg:grid-cols-12">
            {/* Left Editorial Rail */}
            <div className="flex flex-col justify-between border-b border-[var(--rule)] bg-[var(--bg-surface)] px-5 py-8 sm:px-8 sm:py-10 lg:col-span-5 lg:border-b-0 lg:border-r">
              <div>
                <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--accent-ink)]">
                  00 / Screenshot → Terminal
                </p>

                <h1 className="mt-4 text-3xl font-semibold leading-[1.08] tracking-[-0.035em] text-[var(--ink-primary)] sm:text-[38px]">
                  Give your terminal AI visual context.
                </h1>

                <p className="mt-4 text-sm leading-relaxed text-[var(--ink-secondary)] sm:text-[15px]">
                  Paste a screenshot, redact sensitive fields locally in your browser, get a
                  one-time direct URL, and copy a safe prompt for Codex, Claude Code, or Gemini CLI.
                </p>

                {/* Recent session switcher if user already uploaded in this tab */}
                {state.history.length > 0 ? (
                  <div className="mt-6 border-t border-[var(--rule)] pt-4">
                    <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-muted)]">
                      This session ({state.history.length})
                    </p>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {state.history.map((item, idx) => (
                        <button
                          key={item.upload.id}
                          type="button"
                          onClick={() => selectHistoryItem(item.upload.id)}
                          className="btn-outline inline-flex max-w-[180px] items-center gap-1.5 rounded px-2.5 py-1 font-mono text-[11px]"
                        >
                          <span className="text-[var(--accent-ink)]">#{idx + 1}</span>
                          <span className="truncate">{item.upload.filename}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                ) : null}
              </div>

              {/* Architectural specification ledger — pure typography & 1px hairlines */}
              <dl className="mt-8 divide-y divide-[var(--rule)] border-t border-[var(--rule)] font-mono text-xs lg:mt-10">
                <div className="flex items-baseline justify-between gap-4 py-2.5">
                  <dt className="text-[10px] uppercase tracking-[0.08em] text-[var(--ink-muted)]">
                    Workflow
                  </dt>
                  <dd className="text-right text-[var(--ink-primary)]">
                    Paste → Edit → URL → Agent
                  </dd>
                </div>
                <div className="flex items-baseline justify-between gap-4 py-2.5">
                  <dt className="text-[10px] uppercase tracking-[0.08em] text-[var(--ink-muted)]">
                    Access
                  </dt>
                  <dd className="text-right text-[var(--ink-secondary)]">
                    One-time default · 1–5h custom
                  </dd>
                </div>
                <div className="flex items-baseline justify-between gap-4 py-2.5">
                  <dt className="text-[10px] uppercase tracking-[0.08em] text-[var(--ink-muted)]">
                    Privacy
                  </dt>
                  <dd className="text-right text-[var(--ink-secondary)]">
                    Local redaction · EXIF stripped
                  </dd>
                </div>
                <div className="flex items-baseline justify-between gap-4 py-2.5">
                  <dt className="text-[10px] uppercase tracking-[0.08em] text-[var(--ink-muted)]">
                    Formats
                  </dt>
                  <dd className="text-right text-[var(--ink-secondary)]">
                    PNG · JPEG · WebP · 10 MB
                  </dd>
                </div>
              </dl>
            </div>

            {/* Right Interactive Capture Stage */}
            <div className="flex flex-col lg:col-span-7">
              <UploadZone
                status={state.status}
                progress={state.progress}
                previewUrl={state.previewUrl}
                pendingFile={state.pendingFile}
                onFileSelected={(file, source) => void stageFile(file, source)}
                onCancelUpload={cancelUpload}
                onValidationError={setValidationError}
              />
            </div>
          </div>
        ) : state.upload ? (
          /* Precision Two-Pane Workbench (Uploaded State) */
          <div className="flex flex-1 flex-col">
            {/* Unified Workbench Control Bar */}
            <div className="relative border-b border-[var(--rule)] bg-[var(--bg-surface)]">
              <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 sm:px-6">
                {/* Left: Status, countdown, and optional session tabs */}
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                  <div className="flex items-center gap-2 font-mono text-xs">
                    <span
                      className={`inline-block h-2 w-2 rounded-full ${
                        isExpired ? 'bg-[var(--warn-ink)]' : 'bg-[var(--ok-dot)]'
                      }`}
                      aria-hidden="true"
                    />
                    <span className="font-semibold uppercase tracking-[0.05em] text-[var(--ink-primary)]">
                      {isExpired ? 'Expired' : 'Live'}
                    </span>
                  </div>

                  {state.upload.oneTime ? (
                    <span className="inline-flex items-center gap-1 rounded border border-[var(--accent-rule)] bg-[var(--accent-soft)] px-2 py-0.5 font-mono text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--accent-ink)]">
                      <EyeOffIcon className="h-3 w-3" />
                      One-time
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 rounded border border-[var(--rule-strong)] bg-[var(--bg-recessed)] px-2 py-0.5 font-mono text-[11px] font-medium uppercase tracking-[0.04em] text-[var(--ink-secondary)]">
                      {state.upload.ttlHours}h timed
                    </span>
                  )}

                  <span
                    className={`inline-flex items-center gap-1.5 font-mono text-xs ${
                      isExpired || countdown.remainingMs < 15 * 60 * 1000
                        ? 'font-medium text-[var(--warn-ink)]'
                        : 'text-[var(--ink-secondary)]'
                    }`}
                    title={`Expires at ${new Date(state.upload.expiresAt).toLocaleTimeString()}`}
                  >
                    <ClockIcon className="h-3.5 w-3.5" />
                    {countdown.expired
                      ? 'Expired'
                      : state.upload.oneTime
                        ? `Unused expires in ${countdown.formatted}`
                        : `Expires in ${countdown.formatted}`}
                  </span>

                  {state.history.length > 1 ? (
                    <div
                      className="flex max-w-[260px] items-center gap-1 overflow-x-auto border-l border-[var(--rule)] pl-3 sm:max-w-[360px]"
                      aria-label="Recent session uploads"
                    >
                      {state.history.map((item, idx) => {
                        const active = item.upload.id === state.upload?.id;
                        return (
                          <button
                            key={item.upload.id}
                            type="button"
                            onClick={() => selectHistoryItem(item.upload.id)}
                            title={item.upload.filename}
                            aria-current={active ? 'true' : undefined}
                            className={`rounded px-2 py-0.5 font-mono text-[11px] font-medium transition-colors ${
                              active
                                ? 'bg-[var(--ink-primary)] text-[var(--bg-page)]'
                                : 'text-[var(--ink-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--ink-primary)]'
                            }`}
                          >
                            #{idx + 1}
                          </button>
                        );
                      })}
                    </div>
                  ) : null}
                </div>

                {/* Right: Quiet secondary workbench actions */}
                <div className="flex items-center gap-1.5">
                  <input
                    ref={replaceInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    className="sr-only"
                    aria-label="Upload a different image"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) void stageFile(file, 'file');
                      e.target.value = '';
                    }}
                  />

                  <button
                    type="button"
                    onClick={() => replaceInputRef.current?.click()}
                    disabled={state.status === 'deleting'}
                    className="btn-outline inline-flex h-8 items-center gap-1.5 rounded px-2.5 text-xs font-medium disabled:opacity-50"
                  >
                    <RefreshIcon className="h-3.5 w-3.5 text-[var(--ink-secondary)]" />
                    <span>Replace image</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => void handleDelete()}
                    disabled={state.status === 'deleting'}
                    className="inline-flex h-8 items-center gap-1.5 rounded border border-[var(--rule)] px-2.5 text-xs font-medium text-[var(--ink-secondary)] transition-colors hover:border-[var(--danger-rule)] hover:bg-[var(--danger-soft)] hover:text-[var(--danger-ink)] disabled:opacity-50"
                  >
                    <TrashIcon className="h-3.5 w-3.5" />
                    <span>{state.status === 'deleting' ? 'Deleting…' : 'Delete image'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      openNewUpload();
                      setInstructions('');
                    }}
                    className="btn-ghost hidden h-8 items-center rounded px-2.5 font-mono text-xs sm:inline-flex"
                  >
                    + New
                  </button>
                </div>
              </div>

              {/* Whisper-thin live expiration hairline indicator */}
              <div
                aria-hidden="true"
                className="h-[2px] w-full bg-[var(--rule)]"
              >
                <div
                  className="h-full bg-[var(--accent)] transition-[width] duration-500"
                  style={{ width: `${ttlProgressPercent}%` }}
                />
              </div>
            </div>

            {/* Two-Pane Architectural Split: Left Light-Table | Right Prompt Console */}
            <div className="grid flex-1 grid-cols-1 lg:grid-cols-12">
              <div className="border-b border-[var(--rule)] lg:col-span-5 lg:border-b-0 lg:border-r">
                <UploadedCard
                  upload={state.upload}
                  previewUrl={state.previewUrl}
                  isExpired={isExpired}
                  onReplaceFile={(file) => void stageFile(file, 'file')}
                />
              </div>

              <div className="flex flex-col lg:col-span-7">
                <InstructionsInput
                  value={instructions}
                  onChange={setInstructions}
                  disabled={isExpired || state.status === 'deleting'}
                />

                <OutputPanel
                  directUrl={state.upload.url}
                  promptText={generatedPrompt}
                  oneTime={state.upload.oneTime}
                  hasCustomInstructions={instructions.trim().length > 0}
                  disabled={isExpired || state.status === 'deleting' || !generatedPrompt}
                  onAnnounce={setCopyAnnouncement}
                  onNotify={(tone, text) => showToast(tone, text)}
                />
              </div>
            </div>
          </div>
        ) : null}
      </main>

      <Footer onOpenLegal={(tab) => setLegalTab(tab)} />

      <Toast toast={toast} onDismiss={() => setToast(null)} />

      <Suspense fallback={null}>
        {guideOpen ? <AgentGuideModal onClose={() => setGuideOpen(false)} /> : null}
        {legalTab ? (
          <LegalModal key={legalTab} initialTab={legalTab} onClose={() => setLegalTab(null)} />
        ) : null}
      </Suspense>
    </div>
  );
}

export default App;
