import { useEffect, useState } from 'react';
import type { CheckStatus, ReportSummary } from '../types/seo';
import { scoreColor } from '../lib/score';
import { statusStyle } from '../lib/status';

/** 20px glyph circle. Always sits in a fixed left column so the icons stack. */
export function StatusDot({ status }: { status: CheckStatus }) {
  const s = statusStyle(status);
  return (
    <span
      className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full border text-[11px] font-bold leading-none"
      style={{ color: s.tone, backgroundColor: s.bg, borderColor: s.border }}
    >
      <span aria-hidden="true">{s.glyph}</span>
      <span className="sr-only">{s.label}</span>
    </span>
  );
}

/** The word, in a fixed width column so verdicts line up down the page. */
export function StatusWord({ status }: { status: CheckStatus }) {
  const s = statusStyle(status);
  return (
    <span className="w-[92px] shrink-0 text-caption font-semibold" style={{ color: s.tone }}>
      {s.label}
    </span>
  );
}

export function StatusBadge({ status }: { status: CheckStatus }) {
  const s = statusStyle(status);
  return (
    <span
      className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-2 py-0.5 text-caption font-semibold"
      style={{ color: s.tone, backgroundColor: s.bg, borderColor: s.border }}
    >
      <span aria-hidden="true">{s.glyph}</span>
      {s.label}
    </span>
  );
}

/**
 * Animate from a resting state to the real value on the frame after mount, so
 * the CSS transition has something to interpolate. Rendering the final value
 * immediately meant the transitions in this file never actually ran.
 */
function useMountedValue(value: number, initial = 0): number {
  const [shown, setShown] = useState(initial);
  useEffect(() => {
    const frame = requestAnimationFrame(() => setShown(value));
    return () => cancelAnimationFrame(frame);
  }, [value]);
  return shown;
}

interface ScoreRingProps {
  score: number;
  label?: string;
}

/** The verdict card's dial is the only ring in the product, so it has one size. */
const RING_SIZE = 148;
const RING_STROKE = 10;

export function ScoreRing({ score, label }: ScoreRingProps) {
  const size = RING_SIZE;
  const stroke = RING_STROKE;
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const clamped = Math.max(0, Math.min(100, score));
  const shown = useMountedValue(clamped);
  const offset = circumference - (shown / 100) * circumference;
  const color = scoreColor(score);

  return (
    <div
      className="relative inline-flex shrink-0 items-center justify-center"
      style={{ width: size, height: size }}
    >
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        role="img"
        aria-label={`Score ${score} out of 100`}
      >
        {/*
          The track has its own neutral, so the unfilled remainder of a low
          score is never drawn in the reassuring hue.
        */}
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="var(--gauge-track)"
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
          style={{ transition: 'stroke-dashoffset 700ms cubic-bezier(0.22, 1, 0.36, 1)' }}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span
          className="font-bold leading-none tracking-[-0.03em]"
          style={{ color, fontSize: Math.round(size * 0.325) }}
        >
          {score}
        </span>
        {label && <span className="mt-1 text-caption text-ink3">{label}</span>}
      </div>
    </div>
  );
}

/** Single value bar, used for a category score. */
export function ScoreBar({
  score,
  height = 6,
  delayMs = 0,
}: {
  score: number;
  height?: number;
  delayMs?: number;
}) {
  const shown = useMountedValue(Math.max(0, Math.min(100, score)));
  return (
    <div
      className="w-full overflow-hidden rounded-full"
      style={{ height, backgroundColor: 'var(--gauge-track)' }}
    >
      <div
        className="h-full rounded-full"
        style={{
          width: `${shown}%`,
          backgroundColor: scoreColor(score),
          transition: `width 700ms cubic-bezier(0.22, 1, 0.36, 1) ${delayMs}ms`,
        }}
      />
    </div>
  );
}

/**
 * Pass, warning and issue as one bar. Shows the shape of a report at a glance
 * in a way a single percentage cannot.
 */
export function StackedBar({
  summary,
  height = 8,
}: {
  summary: Pick<ReportSummary, 'passed' | 'warnings' | 'failed'>;
  height?: number;
}) {
  const total = summary.passed + summary.warnings + summary.failed;
  if (total === 0) {
    return (
      <div
        className="w-full rounded-full"
        style={{ height, backgroundColor: 'var(--gauge-track)' }}
      />
    );
  }

  const segments = [
    { key: 'fail', value: summary.failed, color: 'var(--fail)' },
    { key: 'warn', value: summary.warnings, color: 'var(--warn)' },
    { key: 'pass', value: summary.passed, color: 'var(--pass)' },
  ].filter((segment) => segment.value > 0);

  return (
    <div className="flex w-full overflow-hidden rounded-full" style={{ height }} aria-hidden="true">
      {segments.map((segment) => (
        <div
          key={segment.key}
          style={{ width: `${(segment.value / total) * 100}%`, backgroundColor: segment.color }}
        />
      ))}
    </div>
  );
}

const IMPACT = {
  high: {
    label: 'High impact',
    tone: 'var(--fail)',
    bg: 'var(--fail-bg)',
    border: 'var(--fail-border)',
  },
  medium: {
    label: 'Medium impact',
    tone: 'var(--warn)',
    bg: 'var(--warn-bg)',
    border: 'var(--warn-border)',
  },
  low: {
    label: 'Low impact',
    tone: 'var(--muted)',
    bg: 'var(--muted-bg)',
    border: 'var(--muted-border)',
  },
} as const;

export function ImpactPill({ impact }: { impact: 'high' | 'medium' | 'low' }) {
  const i = IMPACT[impact];
  return (
    <span
      className="rounded-full border px-2 py-0.5 text-caption font-semibold"
      style={{ color: i.tone, backgroundColor: i.bg, borderColor: i.border }}
    >
      {i.label}
    </span>
  );
}

export function Spinner({ className = '' }: { className?: string }) {
  return (
    <span
      className={`motion-safe-spin inline-block animate-spin rounded-full border-2 border-current border-t-transparent ${
        className || 'h-4 w-4'
      }`}
      aria-hidden="true"
    />
  );
}

/** Placeholder block used while a scan runs, so the wait has shape. */
export function Skeleton({ className = '' }: { className?: string }) {
  return (
    <div
      className={`relative overflow-hidden rounded-lg bg-sunken ${className}`}
      aria-hidden="true"
    >
      <div
        className="absolute inset-y-0 w-1/3 animate-sweep"
        style={{
          background: 'linear-gradient(90deg, transparent, var(--surface), transparent)',
          opacity: 0.7,
        }}
      />
    </div>
  );
}
