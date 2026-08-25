import type { RatingBand } from '../types/seo';

/**
 * Colour for a score.
 *
 * Three hues only, the same three the check statuses use. An earlier version
 * invented a fourth just for the Fair band, which is a token nobody can learn:
 * the word in `rating.label` carries that distinction perfectly well, so the
 * colour does not have to.
 */
export function scoreColor(score: number): string {
  if (score >= 85) return 'var(--pass)';
  if (score >= 50) return 'var(--warn)';
  return 'var(--fail)';
}

export function bandColor(band: RatingBand): string {
  return band === 'good' ? 'var(--pass)' : band === 'start-here' ? 'var(--fail)' : 'var(--warn)';
}
