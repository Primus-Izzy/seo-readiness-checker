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

export type RatingBand = 'good' | 'fair' | 'needs-work' | 'start-here';

export interface Rating {
  band: RatingBand;
  label: string;
  summary: string;
}

export interface SeoCheck {
  id: string;
  status: CheckStatus;
  message: string;
  value?: string | number;
  label: string;
  category: CategoryId;
  weight: number;
  fix: string;
}

export interface CategoryScore {
  id: CategoryId;
  label: string;
  /** Null when every check in the category was informational: nothing to measure. */
  score: number | null;
  passed: number;
  warnings: number;
  failed: number;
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
  url: string;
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

export interface CheckCatalogEntry {
  id: string;
  label: string;
  category: CategoryId;
  weight: number;
  fix: string;
}

export interface CheckCatalog {
  categories: Record<CategoryId, string>;
  checks: CheckCatalogEntry[];
  total: number;
}
