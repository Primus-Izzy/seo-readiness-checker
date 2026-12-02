export type CheckStatus = 'pass' | 'warning' | 'fail' | 'info';

export type CategoryId =
  | 'meta'
  | 'social'
  | 'content'
  | 'crawlability'
  | 'technical'
  | 'performance'
  | 'geo'
  | 'accessibility';

/** Static definition of a check: what it is called, where it belongs, how much it counts. */
export interface CheckDefinition {
  label: string;
  category: CategoryId;
  /** Relative importance from 1 (minor) to 5 (critical). Drives the weighted score. */
  weight: number;
  /** What to do when the check does not pass. */
  fix: string;
}

/** What an individual check function returns. */
export interface CheckResult {
  id: string;
  status: CheckStatus;
  message: string;
  value?: string | number;
}

/** A check result merged with its definition, as sent to clients. */
export interface SeoCheck extends CheckResult {
  label: string;
  category: CategoryId;
  weight: number;
  fix: string;
}

export interface CategoryScore {
  id: CategoryId;
  label: string;
  /**
   * Weighted score out of 100, or null when every check in the category was
   * informational, so there was nothing to measure. Null is not zero.
   */
  score: number | null;
  passed: number;
  warnings: number;
  failed: number;
  /** Checks that counted toward the score (excludes 'info'). */
  total: number;
}

export interface Recommendation {
  id: string;
  label: string;
  category: CategoryId;
  status: 'fail' | 'warning';
  impact: 'high' | 'medium' | 'low';
  message: string;
  fix: string;
}

export type RatingBand = 'good' | 'fair' | 'needs-work' | 'start-here';

export interface Rating {
  band: RatingBand;
  label: string;
  summary: string;
}

export interface ReportSummary {
  passed: number;
  warnings: number;
  failed: number;
  info: number;
  total: number;
}

export interface ReportDetails {
  statusCode: number;
  redirectChain: string[];
  loadTimeMs: number;
  htmlBytes: number;
  contentType: string;
  server?: string;
  wordCount: number;
  headings: { h1: number; h2: number; h3: number; h4: number; h5: number; h6: number };
  images: {
    total: number;
    withAlt: number;
    withoutAlt: number;
    withDimensions: number;
    lazy: number;
  };
  links: { internal: number; external: number; nofollow: number; empty: number };
  schemaTypes: string[];
  blockedAiCrawlers: string[];
}

export interface SeoReport {
  /** URL as requested by the user. */
  url: string;
  /** URL actually analyzed, after normalization and redirects. */
  finalUrl: string;
  scannedAt: string;
  cached: boolean;
  score: number;
  rating: Rating;
  summary: ReportSummary;
  categories: CategoryScore[];
  checks: SeoCheck[];
  recommendations: Recommendation[];
  details: ReportDetails;
}

export interface BatchScanItem {
  url: string;
  ok: boolean;
  report?: SeoReport;
  error?: string;
}
