import { SeoReport, SeoCheck, CheckStatus } from '../types/seo';

interface ReportViewProps {
  report: SeoReport;
}

const StatusBadge = ({ status }: { status: CheckStatus }) => {
  const styles = {
    pass: 'bg-green-100 text-green-800 border-green-200',
    warning: 'bg-yellow-100 text-yellow-800 border-yellow-200',
    fail: 'bg-red-100 text-red-800 border-red-200',
    info: 'bg-gray-100 text-gray-600 border-gray-200',
  };

  const icons = {
    pass: '✓',
    warning: '⚠',
    fail: '✗',
    info: 'ℹ',
  };

  return (
    <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium border ${styles[status]}`}>
      <span className="mr-1">{icons[status]}</span>
      {status.toUpperCase()}
    </span>
  );
};

const CheckItem = ({ check, label }: { check: SeoCheck; label: string }) => {
  return (
    <div className="border-b border-gray-100 last:border-0 py-3">
      <div className="flex items-start justify-between gap-4">
        <div className="flex-1">
          <h4 className="font-medium text-gray-900">{label}</h4>
          <p className="text-sm text-gray-600 mt-1">{check.message}</p>
          {check.value && (
            <p className="text-xs text-gray-500 mt-1 font-mono bg-gray-50 p-2 rounded overflow-x-auto">
              {typeof check.value === 'object' ? JSON.stringify(check.value, null, 2) : check.value}
            </p>
          )}
        </div>
        <StatusBadge status={check.status} />
      </div>
    </div>
  );
};

const ScoreCircle = ({ score }: { score: number }) => {
  const getColor = (score: number) => {
    if (score >= 80) return 'text-green-600';
    if (score >= 60) return 'text-yellow-600';
    return 'text-red-600';
  };

  const getGradient = (score: number) => {
    if (score >= 80) return 'from-green-500 to-emerald-500';
    if (score >= 60) return 'from-yellow-500 to-orange-500';
    return 'from-red-500 to-pink-500';
  };

  return (
    <div className="relative inline-flex items-center justify-center">
      <div className={`w-32 h-32 rounded-full bg-gradient-to-br ${getGradient(score)} p-1`}>
        <div className="w-full h-full rounded-full bg-white flex items-center justify-center">
          <div className="text-center">
            <div className={`text-4xl font-bold ${getColor(score)}`}>{score}</div>
            <div className="text-xs text-gray-500 font-medium">out of 100</div>
          </div>
        </div>
      </div>
    </div>
  );
};

const Section = ({ title, children }: { title: string; children: React.ReactNode }) => {
  return (
    <div className="bg-white rounded-lg shadow border border-gray-200 p-6">
      <h3 className="text-lg font-semibold text-gray-900 mb-4 flex items-center">
        <span className="w-1 h-6 bg-primary-600 mr-3 rounded"></span>
        {title}
      </h3>
      <div className="space-y-2">{children}</div>
    </div>
  );
};

const ReportView = ({ report }: ReportViewProps) => {
  const formatDate = (dateString: string) => {
    return new Date(dateString).toLocaleString();
  };

  return (
    <div className="mt-8 space-y-6">
      {/* Summary */}
      <div className="bg-gradient-to-r from-primary-600 to-purple-600 rounded-xl shadow-lg p-8 text-white">
        <div className="flex flex-col md:flex-row items-center justify-between gap-6">
          <div className="flex-1">
            <h2 className="text-2xl font-bold mb-2">SEO Report</h2>
            <p className="text-primary-100 mb-1">{report.url}</p>
            <p className="text-sm text-primary-200">Scanned: {formatDate(report.scannedAt)}</p>
          </div>
          <ScoreCircle score={report.score} />
        </div>
      </div>

      {/* Basic Meta Tags */}
      <Section title="Basic Meta Tags">
        <CheckItem check={report.title} label="Page Title" />
        <CheckItem check={report.description} label="Meta Description" />
        <CheckItem check={report.viewport} label="Viewport" />
        <CheckItem check={report.canonical} label="Canonical URL" />
        <CheckItem check={report.robots} label="Robots Meta Tag" />
        <CheckItem check={report.lang} label="Language Declaration" />
        <CheckItem check={report.charset} label="Character Encoding" />
      </Section>

      {/* Open Graph */}
      <Section title="Open Graph (Social Media)">
        <CheckItem check={report.openGraph.title} label="OG Title" />
        <CheckItem check={report.openGraph.description} label="OG Description" />
        <CheckItem check={report.openGraph.image} label="OG Image" />
        <CheckItem check={report.openGraph.url} label="OG URL" />
        <CheckItem check={report.openGraph.type} label="OG Type" />
      </Section>

      {/* Twitter Card */}
      <Section title="Twitter Card">
        <CheckItem check={report.twitterCard.card} label="Twitter Card Type" />
        <CheckItem check={report.twitterCard.title} label="Twitter Title" />
        <CheckItem check={report.twitterCard.description} label="Twitter Description" />
        <CheckItem check={report.twitterCard.image} label="Twitter Image" />
      </Section>

      {/* Content Structure */}
      <Section title="Content Structure">
        <CheckItem check={report.headings.h1} label="H1 Heading" />
        <CheckItem check={report.headings.structure} label="Heading Hierarchy" />
        <CheckItem check={report.content.wordCount} label="Content Length" />
        <CheckItem check={report.content.links} label="Internal Linking" />
      </Section>

      {/* Crawlability */}
      <Section title="Crawlability">
        <CheckItem check={report.robotsTxt} label="robots.txt" />
        <CheckItem check={report.sitemap} label="XML Sitemap" />
      </Section>

      {/* Technical SEO */}
      <Section title="Technical SEO">
        <CheckItem check={report.https} label="HTTPS Security" />
        <CheckItem check={report.mixedContent} label="Mixed Content" />
        <CheckItem check={report.favicon} label="Favicon" />
        <CheckItem check={report.structuredData} label="Structured Data (Schema)" />
        <div className="border-b border-gray-100 py-3">
          <div className="flex items-start justify-between gap-4">
            <div className="flex-1">
              <h4 className="font-medium text-gray-900">Image Alt Tags</h4>
              <p className="text-sm text-gray-600 mt-1">
                {report.images.withAlt} images with alt text, {report.images.withoutAlt} without
              </p>
            </div>
            <StatusBadge status={report.images.status} />
          </div>
        </div>
      </Section>

      {/* Performance */}
      <Section title="Performance">
        <CheckItem check={report.performance.loadTime} label="Page Load Time" />
        <CheckItem check={report.performance.pageSize} label="Page Size" />
      </Section>
    </div>
  );
};

export default ReportView;
