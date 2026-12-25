interface LogoProps {
  className?: string;
}

/**
 * Distinctive ClipCLI geometric emblem:
 * Screenshot viewfinder brackets enclosing a Signal Vermilion terminal prompt (>).
 */
export function Logo({ className = 'h-6 w-6' }: LogoProps) {
  return (
    <svg
      viewBox="0 0 28 28"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      {/* Viewfinder corner brackets */}
      <path
        d="M3 9V4.5C3 3.67157 3.67157 3 4.5 3H9"
        stroke="var(--ink-primary)"
        strokeWidth="2.1"
        strokeLinecap="square"
      />
      <path
        d="M19 3H23.5C24.3284 3 25 3.67157 25 4.5V9"
        stroke="var(--ink-primary)"
        strokeWidth="2.1"
        strokeLinecap="square"
      />
      <path
        d="M25 19V23.5C25 24.3284 24.3284 25 23.5 25H19"
        stroke="var(--ink-primary)"
        strokeWidth="2.1"
        strokeLinecap="square"
      />
      <path
        d="M9 25H4.5C3.67157 25 3 24.3284 3 23.5V19"
        stroke="var(--ink-primary)"
        strokeWidth="2.1"
        strokeLinecap="square"
      />
      {/* Terminal chevron + cursor */}
      <path
        d="M9.25 10.5L13.5 14L9.25 17.5"
        stroke="var(--accent-ink)"
        strokeWidth="2.2"
        strokeLinecap="square"
        strokeLinejoin="miter"
      />
      <line
        x1="15.25"
        y1="17.5"
        x2="19.5"
        y2="17.5"
        stroke="var(--accent-ink)"
        strokeWidth="2.2"
        strokeLinecap="square"
      />
    </svg>
  );
}
