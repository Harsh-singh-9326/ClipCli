import { APP_NAME } from '../../shared/constants';
import type { Theme } from '../hooks/useTheme';
import { GitHubIcon, MoonIcon, SunIcon, TerminalIcon } from './Icons';
import { Logo } from './Logo';

interface HeaderProps {
  theme: Theme;
  onToggleTheme: () => void;
  onOpenGuide: () => void;
  onLogoClick: () => void;
}

export function Header({
  theme,
  onToggleTheme,
  onOpenGuide,
  onLogoClick,
}: HeaderProps) {
  return (
    <header className="sticky top-0 z-30 border-b border-[var(--rule)] bg-[var(--bg-page)]">
      <div className="mx-auto flex h-13 max-w-6xl items-center justify-between px-4 sm:px-6">
        <div className="flex items-center gap-4">
          <button
            type="button"
            onClick={onLogoClick}
            className="group flex items-center gap-2.5 py-1 text-left transition-opacity hover:opacity-85"
            aria-label={`${APP_NAME} home`}
          >
            <Logo className="h-6 w-6 shrink-0" />
            <span className="text-[15px] font-semibold tracking-[-0.025em] text-[var(--ink-primary)]">
              {APP_NAME}
            </span>
          </button>

          <span
            aria-hidden="true"
            className="hidden h-4 w-px bg-[var(--rule-strong)] sm:inline-block"
          />

          <span className="hidden font-mono text-[11px] uppercase tracking-[0.06em] text-[var(--ink-muted)] sm:inline-block">
            Clipboard → CLI Bridge
          </span>
        </div>

        <nav className="flex items-center gap-1" aria-label="Primary actions">
          <button
            type="button"
            onClick={onOpenGuide}
            className="btn-outline inline-flex h-8 items-center gap-1.5 rounded px-2.5 text-xs font-medium"
          >
            <TerminalIcon className="h-3.5 w-3.5 text-[var(--accent-ink)]" />
            <span>Agent setup</span>
          </button>

          <a
            href="https://github.com/Harsh-singh-9326/ClipCli"
            target="_blank"
            rel="noopener noreferrer"
            className="btn-ghost inline-flex h-8 w-8 items-center justify-center rounded"
            aria-label="ClipCLI on GitHub"
            title="GitHub repository"
          >
            <GitHubIcon className="h-4 w-4" />
          </a>

          <button
            type="button"
            onClick={onToggleTheme}
            className="btn-ghost inline-flex h-8 w-8 items-center justify-center rounded"
            aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
          >
            {theme === 'dark' ? (
              <SunIcon className="h-4 w-4" />
            ) : (
              <MoonIcon className="h-4 w-4" />
            )}
          </button>
        </nav>
      </div>
    </header>
  );
}
