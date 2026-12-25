import { useEffect, useMemo, useState } from 'react';
import {
  getAgentConfigGuides,
  GITIGNORE_SNIPPET,
  type AgentConfigTarget,
} from '../../shared/prompt';
import { useCopy } from '../hooks/useCopy';
import { CheckIcon, CloseIcon, CopyIcon, TerminalIcon } from './Icons';

interface AgentGuideModalProps {
  onClose: () => void;
}

export default function AgentGuideModal({ onClose }: AgentGuideModalProps) {
  const origin =
    typeof window !== 'undefined' ? window.location.origin : 'https://clipcli.pages.dev';
  const guides = useMemo(() => getAgentConfigGuides(origin), [origin]);
  const [activeTab, setActiveTab] = useState<AgentConfigTarget>('agents-md');
  const snippetCopy = useCopy();
  const gitignoreCopy = useCopy();

  const currentGuide = guides.find((g) => g.id === activeTab) ?? guides[0]!;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  return (
    <div
      className="animate-fade fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="agent-guide-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="animate-enter max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded border border-[var(--rule-strong)] bg-[var(--bg-surface)] shadow-[var(--shadow-dialog)]">
        <div className="flex items-start justify-between gap-4 border-b border-[var(--rule)] px-5 py-4 sm:px-6">
          <div>
            <div className="flex items-center gap-2">
              <TerminalIcon className="h-4 w-4 text-[var(--accent-ink)]" />
              <h2
                id="agent-guide-title"
                className="text-base font-semibold tracking-[-0.02em] text-[var(--ink-primary)]"
              >
                Persistent AI agent setup
              </h2>
              <span className="font-mono text-[10px] uppercase tracking-[0.06em] text-[var(--ink-muted)]">
                Optional
              </span>
            </div>
            <p className="mt-1.5 text-sm leading-relaxed text-[var(--ink-secondary)]">
              Add this block once to your instruction file so you can paste raw ClipCLI URLs
              directly into your terminal without copying the full prompt each time.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close agent setup guide"
            className="btn-ghost inline-flex h-8 w-8 shrink-0 items-center justify-center rounded"
          >
            <CloseIcon className="h-4 w-4" />
          </button>
        </div>

        {/* Architectural tab bar */}
        <div
          role="tablist"
          aria-label="Agent configuration files"
          className="flex border-b border-[var(--rule)] bg-[var(--bg-page)] px-5 sm:px-6"
        >
          {guides.map((guide) => {
            const selected = guide.id === activeTab;
            return (
              <button
                key={guide.id}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => setActiveTab(guide.id)}
                className={`-mb-px border-b-2 px-3.5 py-2.5 font-mono text-xs font-medium transition-colors ${
                  selected
                    ? 'border-[var(--accent-ink)] text-[var(--ink-primary)]'
                    : 'border-transparent text-[var(--ink-muted)] hover:text-[var(--ink-primary)]'
                }`}
              >
                {guide.filename}
              </button>
            );
          })}
        </div>

        <div className="space-y-4 p-5 sm:p-6">
          <p className="text-xs leading-relaxed text-[var(--ink-secondary)]">
            <strong className="font-semibold text-[var(--ink-primary)]">
              {currentGuide.label}:
            </strong>{' '}
            {currentGuide.compatibilityNote}
          </p>

          <div className="border border-[var(--rule)] bg-[var(--bg-code)]">
            <div className="flex items-center justify-between border-b border-[var(--rule)] px-3.5 py-2">
              <span className="font-mono text-xs font-medium text-[var(--ink-secondary)]">
                {currentGuide.filename}
              </span>
              <button
                type="button"
                onClick={() => void snippetCopy.copy(currentGuide.snippet)}
                className="btn-outline inline-flex h-7 items-center gap-1.5 rounded px-2.5 text-xs font-medium"
              >
                {snippetCopy.status === 'copied' ? (
                  <>
                    <CheckIcon className="h-3.5 w-3.5 text-[var(--accent-ink)]" />
                    Copied
                  </>
                ) : (
                  <>
                    <CopyIcon className="h-3.5 w-3.5" />
                    Copy snippet
                  </>
                )}
              </button>
            </div>

            <pre
              tabIndex={0}
              aria-label={`${currentGuide.filename} configuration snippet`}
              className="max-h-56 overflow-auto whitespace-pre-wrap p-3.5 font-mono text-xs leading-relaxed text-[var(--ink-primary)]"
            >
              {currentGuide.snippet}
            </pre>
          </div>

          <div className="space-y-2 border-t border-[var(--rule)] pt-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-[var(--ink-primary)]">
                Recommended: add <code className="font-mono">.ai-images/</code> to{' '}
                <code className="font-mono">.gitignore</code>
              </span>
              <button
                type="button"
                onClick={() => void gitignoreCopy.copy(GITIGNORE_SNIPPET)}
                className="btn-outline inline-flex h-7 items-center gap-1.5 rounded px-2.5 text-xs font-medium"
              >
                {gitignoreCopy.status === 'copied' ? (
                  <>
                    <CheckIcon className="h-3.5 w-3.5 text-[var(--accent-ink)]" />
                    Copied
                  </>
                ) : (
                  <>
                    <CopyIcon className="h-3.5 w-3.5" />
                    Copy
                  </>
                )}
              </button>
            </div>
            <pre className="border border-[var(--rule)] bg-[var(--bg-code)] p-3 font-mono text-xs text-[var(--ink-primary)]">
              {GITIGNORE_SNIPPET}
            </pre>
            <p className="text-[11px] text-[var(--ink-muted)]">
              ClipCLI is an independent utility and is not officially affiliated with OpenAI,
              Anthropic, or Google.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
