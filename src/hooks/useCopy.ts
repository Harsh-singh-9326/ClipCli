import { useCallback, useEffect, useRef, useState } from 'react';

export type CopyStatus = 'idle' | 'copied' | 'failed';

export function useCopy(resetDelayMs = 2200) {
  const [status, setStatus] = useState<CopyStatus>('idle');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const timerRef = useRef<number | null>(null);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  useEffect(() => clearTimer, [clearTimer]);

  const copy = useCallback(
    async (text: string): Promise<boolean> => {
      clearTimer();
      setErrorMessage(null);

      // 1. Modern Clipboard API
      try {
        if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
          await navigator.clipboard.writeText(text);
          setStatus('copied');
          timerRef.current = window.setTimeout(() => setStatus('idle'), resetDelayMs);
          return true;
        }
      } catch {
        // Fall through to legacy textarea fallback
      }

      // 2. Fallback via offscreen textarea + execCommand('copy')
      try {
        const textarea = document.createElement('textarea');
        textarea.value = text;
        textarea.setAttribute('readonly', '');
        textarea.style.position = 'fixed';
        textarea.style.top = '-9999px';
        textarea.style.left = '-9999px';
        document.body.appendChild(textarea);
        textarea.focus();
        textarea.select();
        const ok = document.execCommand('copy');
        document.body.removeChild(textarea);

        if (ok) {
          setStatus('copied');
          timerRef.current = window.setTimeout(() => setStatus('idle'), resetDelayMs);
          return true;
        }
      } catch {
        // Both clipboard mechanisms failed
      }

      setStatus('failed');
      setErrorMessage(
        'Clipboard access was blocked by your browser. Select the text below and press Ctrl+C / ⌘C.',
      );
      timerRef.current = window.setTimeout(() => setStatus('idle'), 5000);
      return false;
    },
    [clearTimer, resetDelayMs],
  );

  return { status, errorMessage, copy };
}
