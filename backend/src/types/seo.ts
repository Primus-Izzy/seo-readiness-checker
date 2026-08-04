export interface MetaTag {
  name?: string;
  property?: string;
  content: string;
}

export type CheckStatus = 'pass' | 'warning' | 'fail' | 'info';

export interface SeoCheck {
  status: CheckStatus;
  message: string;
  value?: string | number;
}

export interface SeoReport {
  url: string;
  scannedAt: string;
  score: number;

  // Basic Meta Tags
  title: SeoCheck;
  description: SeoCheck;
  viewport: SeoCheck;
  canonical: SeoCheck;
  robots: SeoCheck;

  // Open Graph
  openGraph: {
    title: SeoCheck;
    description: SeoCheck;
    image: SeoCheck;
    url: SeoCheck;
    type: SeoCheck;
  };

  // Twitter Card
  twitterCard: {
    card: SeoCheck;
    title: SeoCheck;
    description: SeoCheck;
    image: SeoCheck;
  };

  // Content Analysis
  headings: {
    h1: SeoCheck;
    structure: SeoCheck;
  };
  content: {
    wordCount: SeoCheck;
    links: SeoCheck;
    internalLinks: number;
    externalLinks: number;
  };

  // Technical
  https: SeoCheck;
  mixedContent: SeoCheck;
  favicon: SeoCheck;
  robotsTxt: SeoCheck;
  sitemap: SeoCheck;
  performance: {
    loadTime: SeoCheck;
    pageSize: SeoCheck;
  };

  // Accessibility
  images: {
    withAlt: number;
    withoutAlt: number;
    status: 'pass' | 'warning' | 'fail';
  };

  // Schema/Structured Data
  structuredData: SeoCheck;

  // Additional Info
  lang: SeoCheck;
  charset: SeoCheck;
}
