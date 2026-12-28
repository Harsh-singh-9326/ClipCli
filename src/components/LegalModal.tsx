import { useEffect, useState } from 'react';
import type { AbuseReportRequest } from '../../shared/types';
import { ApiClientError, submitAbuseReport } from '../lib/api';
import { CheckIcon, CloseIcon } from './Icons';

export type LegalTab = 'privacy' | 'terms' | 'abuse';

interface LegalModalProps {
  initialTab: LegalTab;
  onClose: () => void;
}

export default function LegalModal({ initialTab, onClose }: LegalModalProps) {
  const [tab, setTab] = useState<LegalTab>(initialTab);
  const [imageUrlOrId, setImageUrlOrId] = useState('');
  const [reason, setReason] = useState<AbuseReportRequest['reason']>('personal_data');
  const [details, setDetails] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [reportError, setReportError] = useState<string | null>(null);
  const [reportSuccess, setReportSuccess] = useState<string | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const handleReportSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setReportError(null);
    setReportSuccess(null);

    try {
      const res = await submitAbuseReport({
        imageUrlOrId,
        reason,
        details: details.trim() || undefined,
      });
      setReportSuccess(`${res.message} (Reference: ${res.reportId})`);
      setImageUrlOrId('');
      setDetails('');
    } catch (err) {
      const message =
        err instanceof ApiClientError
          ? err.message
          : 'Could not submit report. Please try again.';
      setReportError(message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="animate-fade fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="legal-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="animate-enter max-h-[90vh] w-full max-w-xl overflow-y-auto rounded border border-[var(--rule-strong)] bg-[var(--bg-surface)] shadow-[var(--shadow-dialog)]">
        <div className="flex items-center justify-between gap-4 border-b border-[var(--rule)] px-5 py-4 sm:px-6">
          <h2
            id="legal-modal-title"
            className="text-base font-semibold tracking-[-0.02em] text-[var(--ink-primary)]"
          >
            Privacy, Terms &amp; Safety
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="btn-ghost inline-flex h-8 w-8 items-center justify-center rounded"
          >
            <CloseIcon className="h-4 w-4" />
          </button>
        </div>

        <div
          role="tablist"
          className="flex border-b border-[var(--rule)] bg-[var(--bg-page)] px-5 sm:px-6"
        >
          {(['privacy', 'terms', 'abuse'] as const).map((item) => (
            <button
              key={item}
              type="button"
              role="tab"
              aria-selected={tab === item}
              onClick={() => setTab(item)}
              className={`-mb-px border-b-2 px-3.5 py-2.5 font-mono text-xs font-medium capitalize transition-colors ${
                tab === item
                  ? 'border-[var(--accent-ink)] text-[var(--ink-primary)]'
                  : 'border-transparent text-[var(--ink-muted)] hover:text-[var(--ink-primary)]'
              }`}
            >
              {item === 'abuse' ? 'Report abuse' : item}
            </button>
          ))}
        </div>

        <div className="p-5 sm:p-6">
          {tab === 'privacy' ? (
            <div className="space-y-3 text-sm leading-relaxed text-[var(--ink-secondary)]">
              <p>
                <strong className="font-semibold text-[var(--ink-primary)]">
                  Bearer-link access model (not end-to-end encrypted):
                </strong>{' '}
                Each upload receives a cryptographically random 192-bit URL. Anyone who possesses
                that URL can download the image until it is consumed, expires, or is deleted.
                ClipCLI is not end-to-end encrypted or account-private storage — images are stored
                unencrypted on the server while active, so the server operator can technically
                access them until deletion. Redact sensitive information locally before uploading,
                or self-host ClipCLI for confidential screenshots.
              </p>
              <p>
                <strong className="font-semibold text-[var(--ink-primary)]">
                  Automatic deletion:
                </strong>{' '}
                One-time links (default) are deleted immediately after the first successful download
                and auto-expire after 5 hours if unused. Custom expiry links expire after the chosen
                1–5 hour window. Background cleanup sweeps expired files from storage and metadata
                from PostgreSQL every 5 minutes, and manual deletion revokes access immediately.
              </p>
              <p>
                <strong className="font-semibold text-[var(--ink-primary)]">
                  Minimal data handling:
                </strong>{' '}
                Optional prompt instructions stay strictly inside your browser and are never
                transmitted to our backend. EXIF and non-rendering metadata are stripped on upload.
                We do not use cookies, third-party analytics, or AI training on uploaded images,
                and we do not log image bytes, full image URLs, or deletion tokens.
              </p>
              <p>
                <strong className="font-semibold text-[var(--ink-primary)]">
                  Sensitive data warning:
                </strong>{' '}
                Do not upload unredacted passwords, API keys, private tokens, or confidential
                personal records.
              </p>
            </div>
          ) : null}

          {tab === 'terms' ? (
            <div className="space-y-3 text-sm leading-relaxed text-[var(--ink-secondary)]">
              <p>
                ClipCLI is provided as a temporary developer utility for sharing visual context
                with terminal-based AI coding agents. It is not permanent hosting.
              </p>
              <ul className="list-disc space-y-1.5 pl-5">
                <li>Only upload PNG, JPEG, or WebP images you have the right to share.</li>
                <li>
                  Do not upload illegal content, malware, phishing material, or personally
                  identifiable data without authorization.
                </li>
                <li>
                  Automated mass uploads, scraping, or attempts to bypass rate limits are
                  prohibited.
                </li>
                <li>
                  ClipCLI is provided &ldquo;as is&rdquo; without warranties. Images may be
                  removed early during maintenance or abuse mitigation.
                </li>
              </ul>
            </div>
          ) : null}

          {tab === 'abuse' ? (
            <form onSubmit={handleReportSubmit} className="space-y-3.5 text-sm">
              <p className="text-xs leading-relaxed text-[var(--ink-secondary)]">
                Report an active ClipCLI image URL containing abusive, illegal, or accidentally
                exposed sensitive content. Images also expire automatically within 5 hours.
              </p>

              <div>
                <label
                  htmlFor="abuse-url"
                  className="mb-1 block font-mono text-[11px] font-semibold uppercase tracking-[0.05em] text-[var(--ink-primary)]"
                >
                  Image URL or ID
                </label>
                <input
                  id="abuse-url"
                  type="text"
                  required
                  value={imageUrlOrId}
                  onChange={(e) => setImageUrlOrId(e.target.value)}
                  placeholder="https://clipcli.pages.dev/i/..."
                  className="block w-full border border-[var(--rule-strong)] bg-[var(--bg-code)] px-3 py-2 font-mono text-xs text-[var(--ink-primary)] focus:border-[var(--accent-ink)] focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="abuse-reason"
                  className="mb-1 block font-mono text-[11px] font-semibold uppercase tracking-[0.05em] text-[var(--ink-primary)]"
                >
                  Reason
                </label>
                <select
                  id="abuse-reason"
                  value={reason}
                  onChange={(e) => setReason(e.target.value as AbuseReportRequest['reason'])}
                  className="block w-full border border-[var(--rule-strong)] bg-[var(--bg-code)] px-3 py-2 text-xs text-[var(--ink-primary)] focus:border-[var(--accent-ink)] focus:outline-none"
                >
                  <option value="personal_data">Exposed credentials or personal data</option>
                  <option value="malware">Malware or malicious payload</option>
                  <option value="illegal_content">Illegal content</option>
                  <option value="spam_abuse">Automated spam or storage abuse</option>
                  <option value="other">Other</option>
                </select>
              </div>

              <div>
                <label
                  htmlFor="abuse-details"
                  className="mb-1 block font-mono text-[11px] font-semibold uppercase tracking-[0.05em] text-[var(--ink-primary)]"
                >
                  Additional context (Optional)
                </label>
                <textarea
                  id="abuse-details"
                  rows={2}
                  maxLength={500}
                  value={details}
                  onChange={(e) => setDetails(e.target.value)}
                  placeholder="Brief details to help reviewers act quickly..."
                  className="block w-full border border-[var(--rule-strong)] bg-[var(--bg-code)] px-3 py-2 text-xs text-[var(--ink-primary)] focus:border-[var(--accent-ink)] focus:outline-none"
                />
              </div>

              {reportError ? (
                <p role="alert" className="text-xs text-[var(--danger-ink)]">
                  {reportError}
                </p>
              ) : null}

              {reportSuccess ? (
                <p
                  role="status"
                  className="flex items-start gap-1.5 border border-[var(--rule)] bg-[var(--ok-soft)] p-2.5 text-xs text-[var(--ink-primary)]"
                >
                  <CheckIcon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--ok-ink)]" />
                  <span>{reportSuccess}</span>
                </p>
              ) : null}

              <button
                type="submit"
                disabled={submitting}
                className="btn-accent inline-flex h-9 items-center justify-center rounded px-4 text-xs font-medium disabled:opacity-50"
              >
                {submitting ? 'Submitting…' : 'Submit abuse report'}
              </button>
            </form>
          ) : null}
        </div>
      </div>
    </div>
  );
}
