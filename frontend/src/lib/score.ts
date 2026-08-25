/**
 * Score band colour, shared by every surface that renders a score.
 *
 * The bands come from the product brand guidelines: 85 and above is good, 70 is
 * fair, 50 needs work, and anything below that is a starting point.
 */
export function scoreColor(score: number): string {
  if (score >= 85) return 'var(--primary)';
  if (score >= 70) return 'var(--accent)';
  if (score >= 50) return 'var(--warning)';
  return 'var(--danger)';
}
