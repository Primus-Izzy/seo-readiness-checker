import type {
  CategoryId,
  CategoryScore,
  CheckResult,
  Rating,
  Recommendation,
  ReportSummary,
  SeoCheck,
} from '../types/seo.js';
import { CATEGORY_LABELS, CATEGORY_ORDER, CHECK_DEFS } from '../checks/catalog.js';

const FALLBACK_DEF = {
  label: 'Unknown Check',
  category: 'technical' as CategoryId,
  weight: 1,
  fix: 'No guidance available for this check.',
};

/**
 * Check values quote the scanned page, so their length is decided by whoever
 * controls that page. A page carrying thousands of JSON-LD types produced a
 * multi-megabyte report that was then cached, so every value is capped here,
 * once, on the way into the report.
 */
const MAX_VALUE_CHARS = 500;

export function truncateValue(value: string | number | undefined): string | number | undefined {
  if (typeof value !== 'string' || value.length <= MAX_VALUE_CHARS) return value;
  return `${value.slice(0, MAX_VALUE_CHARS)}... (truncated)`;
}

/**
 * Messages quote the page too, for example an unknown og:type or an expired
 * unavailable_after date, so they get the same ceiling as values.
 */
function truncateMessage(message: string): string {
  return message.length <= MAX_VALUE_CHARS
    ? message
    : `${message.slice(0, MAX_VALUE_CHARS)}... (truncated)`;
}

/** Merge raw check results with their catalog definitions. */
export function assembleChecks(results: CheckResult[]): SeoCheck[] {
  return results.map((result) => {
    const def = CHECK_DEFS[result.id] ?? FALLBACK_DEF;
    return {
      ...result,
      message: truncateMessage(result.message),
      value: truncateValue(result.value),
      label: def.label,
      category: def.category,
      weight: def.weight,
      fix: def.fix,
    };
  });
}

const POINTS: Record<string, number> = { pass: 1, warning: 0.5, fail: 0 };

/** Weighted percentage over the checks that apply. 'info' checks are excluded. */
function weightedScore(checks: SeoCheck[]): number {
  const scored = checks.filter((c) => c.status !== 'info');
  if (scored.length === 0) return 0;
  const earned = scored.reduce((sum, c) => sum + POINTS[c.status] * c.weight, 0);
  const possible = scored.reduce((sum, c) => sum + c.weight, 0);
  return Math.round((earned / possible) * 100);
}

/** Score bands and wording come from the product brand guidelines. */
export function ratingFor(score: number): Rating {
  if (score >= 85) {
    return { band: 'good', label: 'Good', summary: 'Minor improvements available.' };
  }
  if (score >= 70) {
    return { band: 'fair', label: 'Fair', summary: 'A few specific fixes will push you up.' };
  }
  if (score >= 50) {
    return { band: 'needs-work', label: 'Needs Work', summary: 'Most issues are straightforward.' };
  }
  return { band: 'start-here', label: 'Start Here', summary: 'Foundational items are missing.' };
}

export function summarize(checks: SeoCheck[]): ReportSummary {
  return {
    passed: checks.filter((c) => c.status === 'pass').length,
    warnings: checks.filter((c) => c.status === 'warning').length,
    failed: checks.filter((c) => c.status === 'fail').length,
    info: checks.filter((c) => c.status === 'info').length,
    total: checks.length,
  };
}

export function scoreByCategory(checks: SeoCheck[]): CategoryScore[] {
  const present = CATEGORY_ORDER.filter((id) => checks.some((c) => c.category === id));

  return present.map((id) => {
    const inCategory = checks.filter((c) => c.category === id);
    const scored = inCategory.filter((c) => c.status !== 'info');
    // No scored checks means every check here was informational, so there was
    // nothing to measure. That is not the same as scoring zero, so the API says
    // null and the UI renders "n/a" rather than a total failure.
    return {
      id,
      label: CATEGORY_LABELS[id],
      score: scored.length === 0 ? null : weightedScore(inCategory),
      passed: scored.filter((c) => c.status === 'pass').length,
      warnings: scored.filter((c) => c.status === 'warning').length,
      failed: scored.filter((c) => c.status === 'fail').length,
      total: scored.length,
    };
  });
}

export function overallScore(checks: SeoCheck[]): number {
  return weightedScore(checks);
}

function impactFor(weight: number): 'high' | 'medium' | 'low' {
  if (weight >= 4) return 'high';
  if (weight === 3) return 'medium';
  return 'low';
}

/** Score points this check would return if it were fixed. */
function recoverablePoints(check: SeoCheck): number {
  return check.weight * (1 - POINTS[check.status]);
}

/**
 * Everything that did not pass, ordered by how much the score actually moves
 * when it is fixed. That ranks a warning on a heavy check above a failure on a
 * trivial one, which is the order someone should work in. Failures break ties.
 */
export function buildRecommendations(checks: SeoCheck[]): Recommendation[] {
  return checks
    .filter(
      (c): c is SeoCheck & { status: 'fail' | 'warning' } =>
        c.status === 'fail' || c.status === 'warning'
    )
    .sort((a, b) => {
      const diff = recoverablePoints(b) - recoverablePoints(a);
      if (diff !== 0) return diff;
      if (a.status !== b.status) return a.status === 'fail' ? -1 : 1;
      return b.weight - a.weight;
    })
    .map((c) => ({
      id: c.id,
      label: c.label,
      category: c.category,
      status: c.status,
      impact: impactFor(c.weight),
      message: c.message,
      fix: c.fix,
    }));
}
