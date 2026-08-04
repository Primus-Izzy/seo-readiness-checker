import { useState, FormEvent } from 'react';

interface ScanFormProps {
  onScan: (url: string) => void;
  loading: boolean;
  onReset: () => void;
  hasReport: boolean;
}

const ScanForm = ({ onScan, loading, onReset, hasReport }: ScanFormProps) => {
  const [url, setUrl] = useState('');

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (url.trim()) {
      onScan(url.trim());
    }
  };

  const handleNewScan = () => {
    setUrl('');
    onReset();
  };

  return (
    <div className="bg-white rounded-xl shadow-lg p-6 border border-gray-200">
      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label htmlFor="url" className="block text-sm font-medium text-gray-700 mb-2">
            Website URL
          </label>
          <div className="flex gap-3">
            <input
              type="text"
              id="url"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://example.com"
              className="flex-1 px-4 py-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-primary-500 focus:border-transparent outline-none transition"
              disabled={loading}
              required
            />
            <button
              type="submit"
              disabled={loading || !url.trim()}
              className="px-8 py-3 bg-primary-600 text-white font-medium rounded-lg hover:bg-primary-700 focus:ring-4 focus:ring-primary-200 disabled:bg-gray-300 disabled:cursor-not-allowed transition"
            >
              {loading ? 'Scanning...' : 'Scan'}
            </button>
            {hasReport && (
              <button
                type="button"
                onClick={handleNewScan}
                className="px-6 py-3 bg-gray-600 text-white font-medium rounded-lg hover:bg-gray-700 focus:ring-4 focus:ring-gray-200 transition"
              >
                New Scan
              </button>
            )}
          </div>
        </div>
        <p className="text-sm text-gray-500">
          Enter a website URL to analyze its SEO readiness, meta tags, Open Graph data, and more.
        </p>
      </form>
    </div>
  );
};

export default ScanForm;
