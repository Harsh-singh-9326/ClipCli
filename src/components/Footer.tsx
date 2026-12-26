import { APP_NAME, APP_TAGLINE } from '../../shared/constants';
import { ShieldIcon } from './Icons';
import type { LegalTab } from './LegalModal';

interface FooterProps {
  onOpenLegal: (tab: LegalTab) => void;
}

export function Footer({ onOpenLegal }: FooterProps) {
  return (
    <footer className="mt-auto border-t border-[var(--rule)] bg-[var(--bg-page)]">
      <div className="mx-auto flex max-w-6xl flex-col gap-2.5 px-4 py-3.5 text-xs text-[var(--ink-muted)] sm:flex-row sm:items-center sm:justify-between sm:px-6">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <ShieldIcon className="h-3.5 w-3.5 shrink-0 text-[var(--ink-muted)]" />
          <span>
            <strong className="font-medium text-[var(--ink-secondary)]">{APP_NAME}</strong> —{' '}
            {APP_TAGLINE} One-time links by default (or 1–5h custom); edit &amp; redact locally.
          </span>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 font-mono text-[11px]">
          <a href="/docs" className="inline-flex min-h-[24px] items-center px-1 transition-colors hover:text-[var(--ink-primary)]">
            Docs
          </a>
          <a href="/one-time-image-links" className="inline-flex min-h-[24px] items-center px-1 transition-colors hover:text-[var(--ink-primary)]">
            One-time
          </a>
          <a href="/faq" className="inline-flex min-h-[24px] items-center px-1 transition-colors hover:text-[var(--ink-primary)]">
            FAQ
          </a>
          <a href="/self-hosting" className="inline-flex min-h-[24px] items-center px-1 transition-colors hover:text-[var(--ink-primary)]">
            Self-host
          </a>
          <button
            type="button"
            onClick={() => onOpenLegal('privacy')}
            className="inline-flex min-h-[24px] items-center px-1 transition-colors hover:text-[var(--ink-primary)]"
          >
            Privacy
          </button>
          <button
            type="button"
            onClick={() => onOpenLegal('terms')}
            className="inline-flex min-h-[24px] items-center px-1 transition-colors hover:text-[var(--ink-primary)]"
          >
            Terms
          </button>
          <button
            type="button"
            onClick={() => onOpenLegal('abuse')}
            className="inline-flex min-h-[24px] items-center px-1 transition-colors hover:text-[var(--ink-primary)]"
          >
            Report abuse
          </button>
          <a
            href="https://github.com/Harsh-singh-9326/ClipCli"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-[24px] items-center px-1 transition-colors hover:text-[var(--ink-primary)]"
          >
            GitHub
          </a>
        </div>
      </div>
    </footer>
  );
}
