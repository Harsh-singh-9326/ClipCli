import { useEffect, useState } from 'react';

export interface CountdownState {
  remainingMs: number;
  expired: boolean;
  formatted: string;
}

function formatDuration(ms: number): string {
  const totalSeconds = Math.max(0, Math.ceil(ms / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  if (hours > 0) {
    return `${hours}h ${String(minutes).padStart(2, '0')}m`;
  }
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

/**
 * Local-only expiration countdown timer — zero network polling.
 */
export function useCountdown(expiresAtIso: string | null): CountdownState {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!expiresAtIso) return;
    const interval = window.setInterval(() => {
      setNow(Date.now());
    }, 1000);
    return () => window.clearInterval(interval);
  }, [expiresAtIso]);

  if (!expiresAtIso) {
    return { remainingMs: 0, expired: false, formatted: '--:--' };
  }

  const targetMs = Date.parse(expiresAtIso);
  if (!Number.isFinite(targetMs)) {
    return { remainingMs: 0, expired: true, formatted: '00:00' };
  }

  const remainingMs = Math.max(0, targetMs - now);
  return {
    remainingMs,
    expired: remainingMs === 0,
    formatted: formatDuration(remainingMs),
  };
}
