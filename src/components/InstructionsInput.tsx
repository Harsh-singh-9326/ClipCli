import { useEffect, useRef } from 'react';
import { MAX_INSTRUCTIONS_LENGTH } from '../../shared/constants';

interface InstructionsInputProps {
  value: string;
  onChange: (next: string) => void;
  disabled?: boolean;
}

export function InstructionsInput({
  value,
  onChange,
  disabled = false,
}: InstructionsInputProps) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    const nextHeight = Math.min(200, Math.max(72, el.scrollHeight));
    el.style.height = `${nextHeight}px`;
  }, [value]);

  const showCount = value.length > MAX_INSTRUCTIONS_LENGTH * 0.75;

  return (
    <section
      aria-label="Optional AI instructions"
      className="border-b border-[var(--rule)] bg-[var(--bg-surface)] px-4 py-4 sm:px-6"
    >
      <div className="mb-2 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <label
            htmlFor="ai-instructions"
            className="font-mono text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--ink-primary)]"
          >
            Instructions for your AI agent
          </label>
          <span className="font-mono text-[10px] uppercase tracking-[0.06em] text-[var(--ink-muted)]">
            (Optional)
          </span>
        </div>

        {value.trim().length > 0 ? (
          <button
            type="button"
            onClick={() => onChange('')}
            disabled={disabled}
            className="font-mono text-[11px] text-[var(--ink-muted)] underline-offset-2 transition-colors hover:text-[var(--ink-primary)] hover:underline disabled:opacity-50"
          >
            Clear
          </button>
        ) : null}
      </div>

      <div className="relative border-l-2 border-[var(--rule-strong)] pl-3 transition-colors focus-within:border-[var(--accent-ink)]">
        <textarea
          ref={textareaRef}
          id="ai-instructions"
          rows={2}
          value={value}
          maxLength={MAX_INSTRUCTIONS_LENGTH}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
          placeholder="What would you like your AI agent to do with this image?"
          className="block min-h-[72px] w-full resize-none bg-transparent py-0.5 text-sm leading-relaxed text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none disabled:opacity-60"
        />
      </div>

      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--ink-muted)]">
        {value.trim().length > 0 ? (
          <span role="status" className="font-medium text-[var(--accent-ink)]">
            Press &ldquo;Copy AI prompt + instructions&rdquo; below to send this text with your
            image — the bare URL alone will not include it.
          </span>
        ) : (
          <span>Leave empty to let your AI inspect the image and wait for instructions.</span>
        )}
        <span className="shrink-0 font-mono text-[11px]">
          {showCount ? `${value.length}/${MAX_INSTRUCTIONS_LENGTH}` : 'Client-side only'}
        </span>
      </div>
    </section>
  );
}
