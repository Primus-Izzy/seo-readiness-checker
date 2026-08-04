export interface SeoCheck {
  status: 'pass' | 'warning' | 'fail';
  message: string;
  value?: string | number;
}

export interface SeoReport {
  url: string;
  scannedAt: string;
  score: number;

  title: SeoCheck;
  description: SeoCheck;
  viewport: SeoCheck;
  canonical: SeoCheck;
  robots: SeoCheck;

  openGraph: {
    title: SeoCheck;
    description: SeoCheck;
    image: SeoCheck;
    url: SeoCheck;
    type: SeoCheck;
  };

  twitterCard: {
    card: SeoCheck;
    title: SeoCheck;
    description: SeoCheck;
    image: SeoCheck;
  };

  headings: {
    h1: SeoCheck;
    structure: SeoCheck;
  };

  https: SeoCheck;
  performance: {
    loadTime: SeoCheck;
    pageSize: SeoCheck;
  };

  images: {
    withAlt: number;
    withoutAlt: number;
    status: 'pass' | 'warning' | 'fail';
  };

  structuredData: SeoCheck;
  lang: SeoCheck;
  charset: SeoCheck;
}
