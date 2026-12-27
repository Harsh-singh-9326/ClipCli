import { useMemo, useState } from 'react';
import { useCopy } from '../hooks/useCopy';
import { AlertIcon, CheckIcon, ChevronDownIcon, CopyIcon, LinkIcon, TerminalIcon } from './Icons';

interface OutputPanelProps {
  directUrl: string;
  promptText: string;
  oneTime: boolean;
  hasCustomInstructions: boolean;
  disabled?: boolean;
  onAnnounce: (message: string) => void;
  onNotify: (tone: 'success' | 'warning', message: string) => void;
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

export function OutputPanel({
  directUrl,
  promptText,
  oneTime,
  hasCustomInstructions,
  disabled = false,
  onAnnounce,
  onNotify,
}: OutputPanelProps) {
  const promptCopy = useCopy();
  const urlCopy = useCopy();
  const [expanded, setExpanded] = useState(false);
  const isMac = useMemo(() => isMacPlatform(), []);

  const handleCopyPrompt = async () => {
    const ok = await promptCopy.copy(promptText);
    if (ok) {
      onAnnounce('AI prompt copied to clipboard.');
      onNotify('success', 'AI prompt copied — paste into your terminal agent.');
    } else {
      onAnnounce('Clipboard copy failed. Select the prompt text manually and press Ctrl+C.');
      onNotify('warning', 'Clipboard blocked — select the prompt below and copy manually.');
    }
  };

  const handleCopyUrl = async () => {
    const ok = await urlCopy.copy(directUrl);
    if (ok) {
      onAnnounce('Direct image URL copied to clipboard.');
      onNotify(
        'success',
        hasCustomInstructions
          ? 'URL only copied — click "Copy AI prompt + instructions" to include your typed instructions.'
          : 'Direct image URL copied to clipboard.',
      );
    } else {
      onAnnounce('Clipboard copy failed. Select the image URL manually and press Ctrl+C.');
      onNotify('warning', 'Clipboard blocked — select the URL below and copy manually.');
    }
  };

  const copyError = promptCopy.errorMessage ?? urlCopy.errorMessage;
  const lineCount = promptText ? promptText.split('\n').length : 0;

  return (
    <section aria-label="Generated URL and AI-ready prompt" className="flex flex-1 flex-col">
      {/* Primary & secondary action strip */}
      <div className="border-b border-[var(--rule)] bg-[var(--bg-surface)] px-4 py-4 sm:px-6">
        <div className="flex flex-col gap-2.5 sm:flex-row">
          <button
            type="button"
            onClick={handleCopyPrompt}
            disabled={disabled}
            className="btn-accent inline-flex h-11 w-full items-center justify-center gap-2 rounded px-5 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto sm:flex-1"
          >
            {promptCopy.status === 'copied' ? (
              <>
                <CheckIcon className="h-4 w-4" />
                <span>Prompt copied</span>
              </>
            ) : (
              <>
                <CopyIcon className="h-4 w-4" />
                <span>{hasCustomInstructions ? 'Copy AI prompt + instructions' : 'Copy AI prompt'}</span>
                <kbd className="keycap-sm ml-1 hidden font-mono sm:inline-flex">
                  {isMac ? '⌘↵' : 'Ctrl↵'}
                </kbd>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={handleCopyUrl}
            disabled={disabled}
            title={
              hasCustomInstructions
                ? 'Copies only the raw image URL (excludes typed instructions)'
                : 'Copy direct image URL'
            }
            className="btn-outline inline-flex h-11 w-full items-center justify-center gap-2 rounded px-4 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto"
          >
            {urlCopy.status === 'copied' ? (
              <>
                <CheckIcon className="h-4 w-4 text-[var(--accent-ink)]" />
                <span>URL copied</span>
              </>
            ) : (
              <>
                <LinkIcon className="h-4 w-4 text-[var(--ink-secondary)]" />
                <span>{hasCustomInstructions ? 'Copy URL only' : 'Copy image URL'}</span>
              </>
            )}
          </button>
        </div>

        {copyError ? (
          <p
            role="alert"
            className="mt-3 border border-[var(--warn-rule)] bg-[var(--warn-soft)] px-3 py-2 text-xs text-[var(--ink-primary)]"
          >
            {copyError}
          </p>
        ) : null}

        {/* Inline Direct Image URL ledger row */}
        <div className="mt-3 flex items-center border border-[var(--rule)] bg-[var(--bg-code)] transition-colors focus-within:border-[var(--accent-ink)]">
          <label
            htmlFor="direct-image-url"
            className="shrink-0 border-r border-[var(--rule)] px-2.5 py-2 font-mono text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--ink-muted)]"
          >
            URL
          </label>
          <input
            id="direct-image-url"
            type="text"
            readOnly
            value={directUrl}
            onFocus={(e) => e.currentTarget.select()}
            className="min-w-0 flex-1 truncate bg-transparent px-3 py-2 font-mono text-xs text-[var(--ink-primary)] select-all focus:outline-none"
          />
          <button
            type="button"
            onClick={handleCopyUrl}
            disabled={disabled}
            aria-label="Quick copy image URL"
            title="Copy image URL"
            className="inline-flex h-8.5 w-9 shrink-0 items-center justify-center border-l border-[var(--rule)] text-[var(--ink-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--ink-primary)] disabled:opacity-40"
          >
            {urlCopy.status === 'copied' ? (
              <CheckIcon className="h-3.5 w-3.5 text-[var(--accent-ink)]" />
            ) : (
              <CopyIcon className="h-3.5 w-3.5" />
            )}
          </button>
        </div>

        {oneTime ? (
          <p className="mt-2.5 flex items-start gap-2 text-xs text-[var(--ink-secondary)]">
            <AlertIcon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--accent-ink)]" />
            <span>
              <strong className="font-medium text-[var(--ink-primary)]">One-time link:</strong>{' '}
              Deletes permanently after its first download. Common chat preview bots (Slack,
              Discord, WhatsApp) are blocked automatically; avoid opening the link yourself before
              your AI agent fetches it.
            </span>
          </p>
        ) : null}
      </div>

      {/* Borderless full-bleed Prompt Output Console */}
      <div className="flex flex-1 flex-col bg-[var(--bg-code)]">
        <div className="flex items-center justify-between gap-2 border-b border-[var(--rule)] px-4 py-2 sm:px-6">
          <div className="flex min-w-0 items-center gap-2 font-mono text-[11px]">
            <TerminalIcon className="h-3.5 w-3.5 shrink-0 text-[var(--accent-ink)]" />
            <span className="whitespace-nowrap font-semibold uppercase tracking-[0.05em] text-[var(--ink-primary)]">
              Prompt output
            </span>
            <span className="hidden whitespace-nowrap text-[var(--ink-muted)] sm:inline">
              · {hasCustomInstructions ? 'Custom request' : 'Neutral inspect'} · {lineCount} lines
            </span>
          </div>

          <button
            type="button"
            onClick={() => setExpanded((prev) => !prev)}
            aria-expanded={expanded}
            className="btn-ghost inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded px-2 py-1 font-mono text-[11px]"
          >
            <span>{expanded ? 'Collapse' : 'Expand'}</span>
            <ChevronDownIcon
              className={`h-3.5 w-3.5 transition-transform duration-150 ${
                expanded ? 'rotate-180' : ''
              }`}
            />
          </button>
        </div>

        <div className="relative flex-1">
          <pre
            tabIndex={0}
            aria-label="Generated AI-ready prompt"
            className={`overflow-auto whitespace-pre-wrap break-words px-4 py-3.5 font-mono text-[12px] leading-[1.65] text-[var(--ink-primary)] select-all transition-[max-height] duration-200 sm:px-6 ${
              expanded ? 'max-h-[540px]' : 'max-h-[240px] lg:max-h-[300px]'
            }`}
          >
            {promptText}
          </pre>

          {!expanded ? (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 bottom-0 h-8 bg-gradient-to-t from-[var(--bg-code)] to-transparent"
            />
          ) : null}
        </div>
      </div>
    </section>
  );
}
