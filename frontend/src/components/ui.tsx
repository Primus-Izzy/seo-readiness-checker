import type { CheckStatus, RatingBand } from '../types/seo';

export const STATUS_STYLES: Record<CheckStatus, { label: string; icon: string; className: string }> = {
  pass: {
    label: 'Pass',
    icon: '✓',
    className: 'bg-[var(--status-pass-bg)] border-[var(--status-pass-border)] text-primary-dark',
  },
  warning: {
    label: 'Warning',
    icon: '!',
    className: 'bg-[var(--status-warn-bg)] border-[var(--status-warn-border)] text-warning',
  },
  fail: {
    label: 'Issue',
    icon: '✕',
    className: 'bg-[var(--status-fail-bg)] border-[var(--status-fail-border)] text-danger',
  },
  info: {
    label: 'N/A',
    icon: 'i',
    className: 'bg-[var(--status-info-bg)] border-[var(--status-info-border)] text-ink3',
  },
};

export function StatusBadge({ status }: { status: CheckStatus }) {
  const style = STATUS_STYLES[status];
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-bold ${style.className}`}
    >
      <span aria-hidden="true">{style.icon}</span>
      {style.label}
    </span>
  );
}

export function bandColor(band: RatingBand): string {
  switch (band) {
    case 'good':
      return 'var(--primary)';
    case 'fair':
      return 'var(--accent)';
    case 'needs-work':
      return 'var(--warning)';
    default:
      return 'var(--danger)';
  }
}

/** Score band colour applied to an arbitrary numeric score. */
export function scoreColor(score: number): string {
  if (score >= 85) return 'var(--primary)';
  if (score >= 70) return 'var(--accent)';
  if (score >= 50) return 'var(--warning)';
  return 'var(--danger)';
}

interface ScoreRingProps {
  score: number;
  size?: number;
  label?: string;
}

export function ScoreRing({ score, size = 148, label }: ScoreRingProps) {
  const stroke = size >= 120 ? 12 : 8;
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const clamped = Math.max(0, Math.min(100, score));
  const offset = circumference - (clamped / 100) * circumference;
  const color = scoreColor(score);

  return (
    <div className="relative inline-flex items-center justify-center" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={`Score ${score} out of 100`}>
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="var(--border)"
          strokeWidth={stroke}
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={color}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
          style={{ transition: 'stroke-dashoffset 700ms ease-out' }}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span
          className="font-bold leading-none tracking-tight"
          style={{ color, fontSize: size >= 120 ? 48 : 24 }}
        >
          {score}
        </span>
        {label && <span className="mt-1 text-xs font-medium text-ink3">{label}</span>}
      </div>
    </div>
  );
}

export function ScoreBar({ score }: { score: number }) {
  return (
    <div className="h-2 w-full overflow-hidden rounded-full bg-line">
      <div
        className="h-full rounded-full transition-[width] duration-700 ease-out"
        style={{ width: `${Math.max(2, Math.min(100, score))}%`, backgroundColor: scoreColor(score) }}
      />
    </div>
  );
}

export function ImpactPill({ impact }: { impact: 'high' | 'medium' | 'low' }) {
  const styles = {
    high: 'bg-[var(--status-fail-bg)] border-[var(--status-fail-border)] text-danger',
    medium: 'bg-[var(--status-warn-bg)] border-[var(--status-warn-border)] text-warning',
    low: 'bg-[var(--status-info-bg)] border-[var(--status-info-border)] text-ink3',
  } as const;
  return (
    <span className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold uppercase ${styles[impact]}`}>
      {impact} impact
    </span>
  );
}

export function Spinner({ className = '' }: { className?: string }) {
  return (
    <span
      className={`inline-block h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent ${className}`}
      aria-hidden="true"
    />
  );
}
