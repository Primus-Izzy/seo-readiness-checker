import type { FormEvent } from 'react';
import { Spinner } from './ui';

interface ScanFormProps {
  onScan: (url: string) => void;
  loading: boolean;
  /** Controlled by App so a shared ?url= link shows the URL that was scanned. */
  value: string;
  onValueChange: (value: string) => void;
  compact?: boolean;
}

const EXAMPLES = ['wikipedia.org', 'github.com', 'stripe.com'];

export default function ScanForm({ onScan, loading, value, onValueChange, compact = false }: ScanFormProps) {
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const trimmed = value.trim();
    if (trimmed && !loading) onScan(trimmed);
  };

  return (
    <section className={compact ? 'no-print pt-6' : 'py-10 text-center sm:py-14'}>
      {!compact && (
        <>
          <h1 className="mx-auto max-w-2xl text-3xl font-bold leading-tight tracking-[-0.5px] text-ink sm:text-[44px]">
            Check your website SEO health in seconds.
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
              value={value}
              onChange={(event) => onValueChange(event.target.value)}
              placeholder="yoursite.com"
              className="field"
              readOnly={loading}
              required
            />
          </div>
          {/*
            The button stays enabled while a scan runs so the browser does not
            blur it to <body> and strand keyboard focus. aria-busy carries the
            state, and submit() ignores the event while loading.
          */}
          <button
            type="submit"
            className="btn-primary sm:w-40"
            aria-busy={loading}
            disabled={!value.trim()}
          >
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
                onValueChange(example);
                onScan(example);
              }}
              disabled={loading}
              className="rounded-full border border-line bg-surface px-3 py-1 text-ink2 transition-colors hover:border-primary hover:text-primary disabled:opacity-60"
            >
              {example}
            </button>
          ))}
        </div>
      )}
    </section>
  );
}
