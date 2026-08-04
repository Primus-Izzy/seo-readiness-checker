import { useState } from 'react';
import { SeoReport } from './types/seo';
import ScanForm from './components/ScanForm';
import ReportView from './components/ReportView';
import Header from './components/Header';

function App() {
  const [report, setReport] = useState<SeoReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleScan = async (url: string) => {
    setLoading(true);
    setError(null);
    setReport(null);

    try {
      const response = await fetch('/api/scan', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ url }),
        signal: AbortSignal.timeout(60_000),
      });

      const data = await response.json().catch(() => null);

      if (!response.ok || !data) {
        throw new Error(data?.error || `Failed to scan URL (HTTP ${response.status})`);
      }

      if (data.success) {
        setReport(data.data);
      } else {
        throw new Error(data.error || 'Failed to scan URL');
      }
    } catch (err) {
      if (err instanceof DOMException && (err.name === 'TimeoutError' || err.name === 'AbortError')) {
        setError('The scan timed out. The target site may be slow — please try again.');
      } else {
        setError(err instanceof Error ? err.message : 'An error occurred');
      }
    } finally {
      setLoading(false);
    }
  };

  const handleReset = () => {
    setReport(null);
    setError(null);
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-blue-50 via-white to-purple-50">
      <Header />

      <main className="container mx-auto px-4 py-8 max-w-6xl">
        <ScanForm onScan={handleScan} loading={loading} onReset={handleReset} hasReport={!!report} />

        {error && (
          <div className="mt-6 p-4 bg-red-50 border border-red-200 rounded-lg">
            <p className="text-red-800 font-medium">Error: {error}</p>
          </div>
        )}

        {loading && (
          <div className="mt-8 flex flex-col items-center justify-center py-12">
            <div className="animate-spin rounded-full h-16 w-16 border-b-4 border-primary-600"></div>
            <p className="mt-4 text-gray-600 font-medium">Scanning website...</p>
          </div>
        )}

        {report && !loading && <ReportView report={report} />}
      </main>

      <footer className="mt-16 py-8 bg-gray-900 text-white">
        <div className="container mx-auto px-4 text-center">
          <p className="text-gray-400">
            SEO Readiness Checker - Built with React, TypeScript, and Express
          </p>
          <p className="text-sm text-gray-500 mt-2">
            Scan websites for SEO optimization opportunities
          </p>
        </div>
      </footer>
    </div>
  );
}

export default App;
