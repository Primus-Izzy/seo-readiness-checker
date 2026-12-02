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

/**
 * The eight groups the 59 checks are filed under, in the order the report
 * lists them. Named here rather than fetched: the landing screen has to say
 * what the product does before any request has been made.
 */
const CATEGORIES = [
  'Meta & Indexing',
  'Content',
  'Crawlability',
  'Technical',
  'AI Search (GEO/AEO)',
  'Social Sharing',
  'Performance',
  'Accessibility',
];

const STEPS = [
  {
    title: 'Enter a URL',
    body: 'Any page that is publicly reachable. No plugin, no account, no tag to install.',
  },
  {
    title: 'The live page is fetched',
    body: 'The scanner reads the HTML that a crawler would see and runs all 59 checks against it.',
  },
  {
    title: 'Read the report',
    body: 'A score, the fixes worth doing first, then every check with the evidence behind its verdict.',
  },
];

export default function ScanForm({
  onScan,
  loading,
  value,
  onValueChange,
  compact = false,
}: ScanFormProps) {
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const trimmed = value.trim();
    if (trimmed && !loading) onScan(trimmed);
  };

  const form = (
    <form onSubmit={submit} className={compact ? '' : 'mx-auto mt-8 max-w-2xl text-left'}>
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
            // A field nobody can type into should not look like one that they can.
            className={loading ? 'field field-readonly' : 'field'}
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
          className="btn-primary tap sm:w-40"
          aria-busy={loading}
          disabled={!value.trim()}
        >
          {loading ? (
            <>
              <Spinner /> Scanning
            </>
          ) : (
            'Check my site'
          )}
        </button>
      </div>
    </form>
  );

  if (compact) {
    return <section className="no-print pt-6">{form}</section>;
  }

  return (
    <div className="space-y-12 py-12">
      <section className="text-center">
        <p className="eyebrow">59 checks · 8 categories</p>
        {/*
          The only h1 in the product. Once a report is on screen the compact
          path renders instead, and the report supplies the heading.
        */}
        <h1 className="mx-auto mt-4 max-w-prose text-display font-bold text-ink">
          Find the SEO problems on your page.
        </h1>
        <p className="mx-auto mt-4 max-w-prose text-base text-ink2">
          Enter a URL. Every check runs against the page as it is served right now, and the report
          says what to fix first.
        </p>

        {form}

        <p className="mx-auto mt-4 max-w-prose text-caption text-ink3">
          No sign-up. Your scan history stays in this browser. The server keeps each report in
          memory for five minutes, then forgets it, and writes nothing to disk.
        </p>

        <div className="mt-6 flex flex-wrap items-center justify-center gap-2 text-caption">
          <span className="text-ink3">Try one:</span>
          {EXAMPLES.map((example) => (
            <button
              key={example}
              type="button"
              onClick={() => {
                onValueChange(example);
                onScan(example);
              }}
              disabled={loading}
              className="tap rounded-full border border-line bg-surface px-3 py-1 font-semibold text-ink2 transition-colors hover:border-line-strong hover:text-ink disabled:opacity-55"
            >
              {example}
            </button>
          ))}
        </div>
      </section>

      <section aria-labelledby="how-heading">
        <h2 id="how-heading" className="text-section font-semibold text-ink">
          How it works
        </h2>
        <ol className="mt-6 grid gap-8 sm:grid-cols-3">
          {STEPS.map((step, index) => (
            <li key={step.title} className="card p-6">
              <span
                aria-hidden="true"
                className="flex h-8 w-8 items-center justify-center rounded-full bg-sunken text-caption font-bold text-ink"
              >
                {index + 1}
              </span>
              <h3 className="mt-4 text-base font-semibold text-ink">
                <span className="sr-only">Step {index + 1}. </span>
                {step.title}
              </h3>
              <p className="mt-2 max-w-prose text-caption text-ink2">{step.body}</p>
            </li>
          ))}
        </ol>
      </section>

      <section aria-labelledby="checks-heading">
        <h2 id="checks-heading" className="text-section font-semibold text-ink">
          What gets checked
        </h2>
        <p className="mt-2 max-w-prose text-base text-ink2">
          59 checks, filed under 8 categories. The guide lists every one of them, what it looks for,
          and what to do when it fails.
        </p>
        <ul className="mt-6 flex flex-wrap gap-2">
          {CATEGORIES.map((category) => (
            <li key={category}>
              <a
                href="/?view=guide"
                aria-label={`${category} checks, in the fix guide`}
                className="tap inline-flex items-center rounded-full border border-line bg-surface px-3 py-1 text-caption font-semibold text-ink2 transition-colors hover:border-line-strong hover:text-ink"
              >
                {category}
              </a>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
