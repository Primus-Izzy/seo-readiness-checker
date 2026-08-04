export interface MetaTag {
  name?: string;
  property?: string;
  content: string;
}

export interface SeoCheck {
  status: 'pass' | 'warning' | 'fail';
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

  // Technical
  https: SeoCheck;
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
