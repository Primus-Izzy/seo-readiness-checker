import { useState, type FormEvent } from 'react';
import { Spinner } from './ui';

interface ScanFormProps {
  onScan: (url: string) => void;
  loading: boolean;
  initialUrl?: string;
  compact?: boolean;
}

const EXAMPLES = ['wikipedia.org', 'github.com', 'stripe.com'];

export default function ScanForm({ onScan, loading, initialUrl = '', compact = false }: ScanFormProps) {
  const [url, setUrl] = useState(initialUrl);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const trimmed = url.trim();
    if (trimmed) onScan(trimmed);
  };

  return (
    <section className={compact ? '' : 'py-10 text-center sm:py-14'}>
      {!compact && (
        <>
          <h1 className="mx-auto max-w-2xl text-3xl font-bold leading-tight tracking-[-0.5px] text-ink sm:text-[44px]">
            Check your website's SEO health in seconds.
          </h1>
          <p className="mx-auto mt-4 max-w-xl text-ink2">
            Enter any URL for a full technical, content, and AI search readiness report with prioritised fixes.
          </p>
        </>
      )}

      <form onSubmit={submit} className={compact ? '' : 'mx-auto mt-8 max-w-2xl'}>
        <div className="flex flex-col gap-3 sm:flex-row">
          <div className="relative flex-1">
            <label htmlFor="url" className="sr-only">
              Website URL
            </label>
            <input
              id="url"
              name="url"
              type="text"
              inputMode="url"
              autoComplete="url"
              value={url}
              onChange={(event) => setUrl(event.target.value)}
              placeholder="yoursite.com"
              className="field"
              disabled={loading}
              required
            />
          </div>
          <button type="submit" className="btn-primary sm:w-40" disabled={loading || !url.trim()}>
            {loading ? (
              <>
                <Spinner /> Scanning
              </>
            ) : (
              'Check My Site'
            )}
          </button>
        </div>
      </form>

      {!compact && (
        <div className="mt-5 flex flex-wrap items-center justify-center gap-2 text-sm">
          <span className="text-ink3">Try:</span>
          {EXAMPLES.map((example) => (
            <button
              key={example}
              type="button"
              onClick={() => {
                setUrl(example);
                onScan(example);
              }}
              disabled={loading}
              className="rounded-full border border-line bg-surface px-3 py-1 text-ink2 transition-colors hover:border-primary hover:text-primary disabled:opacity-50"
            >
              {example}
            </button>
          ))}
        </div>
      )}
    </section>
  );
}
