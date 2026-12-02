import type { CSSProperties } from 'react';
import type { CheckStatus } from '../types/seo';

/**
 * Status is carried by four signals, applied in this order of priority:
 * position (a left rail), shape (a glyph), word, and only then colour. Colour
 * is never sufficient on its own, which matters for an audience that includes
 * plenty of people who cannot separate red from green.
 */
const STATUS: Record<
  CheckStatus,
  { label: string; glyph: string; tone: string; bg: string; border: string }
> = {
  fail: {
    label: 'Issue',
    glyph: '✕',
    tone: 'var(--fail)',
    bg: 'var(--fail-bg)',
    border: 'var(--fail-border)',
  },
  warning: {
    label: 'Warning',
    glyph: '!',
    tone: 'var(--warn)',
    bg: 'var(--warn-bg)',
    border: 'var(--warn-border)',
  },
  pass: {
    label: 'Pass',
    glyph: '✓',
    tone: 'var(--pass)',
    bg: 'var(--pass-bg)',
    border: 'var(--pass-border)',
  },
  info: {
    label: 'Not applicable',
    glyph: '–',
    tone: 'var(--muted)',
    bg: 'var(--muted-bg)',
    border: 'var(--muted-border)',
  },
};

/** The full token set for a status, for components that need every part. */
export function statusStyle(status: CheckStatus) {
  return STATUS[status];
}

export function statusTone(status: CheckStatus): string {
  return STATUS[status].tone;
}

export function statusLabel(status: CheckStatus): string {
  return STATUS[status].label;
}

/** The 3px status rail that makes a long list skimmable down a single channel. */
export function statusRail(status: CheckStatus): CSSProperties {
  return { boxShadow: `inset 3px 0 0 0 ${STATUS[status].tone}` };
}
