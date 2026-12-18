export interface MajarraMarkProps {
  size?: number;
  variant?: 'color' | 'mono';
  animated?: boolean;
  className?: string;
}

export function MajarraMark({ size = 24, variant = 'color', animated = false, className }: MajarraMarkProps) {
  const mono = variant === 'mono';
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      className={className ? `majarra-mark ${className}` : 'majarra-mark'}
      data-animated={animated || undefined}
      aria-hidden="true"
      focusable="false"
    >
      <path
        d="M8 53C14 45 15 38 17 28C20 15 31 8 43 10C52 11 57 18 56 27C55 36 48 42 40 43C33 44 27 40 25 34"
        fill="none"
        stroke={mono ? 'currentColor' : 'var(--mark-sweep)'}
        strokeWidth="7"
        strokeLinecap="round"
      />
      <circle cx="39" cy="26" r="6" fill={mono ? 'currentColor' : 'var(--mark-core)'} />
    </svg>
  );
}
