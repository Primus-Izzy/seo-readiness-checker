import type { ChangeEvent, FormEvent } from 'react';
import { MAX_PASTED_HTML_BYTES } from '../lib/api';
import { Spinner } from './ui';
import { statusRail } from '../lib/status';

export interface PasteState {
  url: string;
  html: string;
  /** Set when a picked file is unreadable or too big to send. */
  fileError: string | null;
}

interface PasteScanProps {
  state: PasteState;
  onChange: (next: PasteState) => void;
  onAnalyze: (url: string, html: string) => void;
  loading: boolean;
  /** Collapses the explanation once a report is on screen. */
  compact?: boolean;
}

const MAX_MB = MAX_PASTED_HTML_BYTES / (1024 * 1024);

/** UTF-8 length, because that is what the server measures against the cap. */
function byteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}

function formatSize(bytes: number): string {
  const kb = bytes / 1024;
  return kb < 1024 ? `${Math.round(kb)} KB` : `${(kb / 1024).toFixed(1)} MB`;
}

export default function PasteScan({
  state,
  onChange,
  onAnalyze,
  loading,
  compact = false,
}: PasteScanProps) {
  const bytes = byteLength(state.html);
  const tooBig = bytes > MAX_PASTED_HTML_BYTES;
  const ready = state.url.trim().length > 0 && state.html.trim().length > 0 && !tooBig;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (ready && !loading) onAnalyze(state.url.trim(), state.html);
  };

  const loadFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    // Clear the picker so choosing the same file twice fires again.
    event.target.value = '';
    if (!file) return;
    if (file.size > MAX_PASTED_HTML_BYTES) {
      onChange({
        ...state,
        fileError: `${file.name} is ${formatSize(file.size)}, over the ${MAX_MB} MB limit.`,
      });
      return;
    }
    try {
      onChange({ ...state, html: await file.text(), fileError: null });
    } catch {
      onChange({ ...state, fileError: `Could not read ${file.name}.` });
    }
  };

  return (
    <section className={compact ? 'no-print pt-6' : 'py-12'}>
      {!compact && (
        <header className="mb-12">
          <p className="eyebrow">Paste mode</p>
          <h1 className="mt-2 max-w-prose text-title font-bold text-ink">
            Check a page the scanner cannot reach.
          </h1>
          <p className="mt-3 max-w-prose text-base text-ink2">
            Paste the HTML and the address it was served from. Nothing is requested over the
            network, so this works for localhost, a staging host behind a VPN, a page that needs a
            login, and any site that turns scanners away.
          </p>
        </header>
      )}

      <form onSubmit={submit} className={compact ? '' : 'max-w-3xl'}>
        <label htmlFor="paste-url" className="block text-base font-semibold text-ink">
          Page URL
        </label>
        <p id="paste-url-help" className="mt-1 max-w-prose text-caption text-ink3">
          Used for canonical, link and HTTPS checks. It is never requested.
        </p>
        <input
          id="paste-url"
          name="paste-url"
          type="text"
          inputMode="url"
          value={state.url}
          onChange={(event) => onChange({ ...state, url: event.target.value })}
          placeholder="http://localhost:3000/pricing"
          aria-describedby="paste-url-help"
          className={`field mt-2 ${loading ? 'field-readonly' : ''}`}
          readOnly={loading}
          required
        />

        <div className="mt-6 flex flex-wrap items-end justify-between gap-3">
          <label htmlFor="paste-html" className="text-base font-semibold text-ink">
            Page HTML
          </label>
          <label className="tap inline-flex cursor-pointer items-center text-sm font-semibold text-primary hover:underline">
            Load an .html file
            <input
              type="file"
              accept=".html,.htm,text/html"
              className="sr-only"
              onChange={(event) => void loadFile(event)}
            />
          </label>
        </div>
        <p id="paste-html-help" className="mt-1 max-w-prose text-caption text-ink3">
          Use View Source, or Copy outer HTML from developer tools if the page is rendered by
          JavaScript.
        </p>
        <textarea
          id="paste-html"
          name="paste-html"
          value={state.html}
          onChange={(event) => onChange({ ...state, html: event.target.value, fileError: null })}
          placeholder='<!doctype html>&#10;<html lang="en">&#10;  ...'
          aria-describedby="paste-html-help"
          spellCheck={false}
          rows={compact ? 6 : 14}
          className={`field mt-2 resize-y font-mono text-sm leading-relaxed ${loading ? 'field-readonly' : ''}`}
          readOnly={loading}
          required
        />

        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
          <span className={`text-caption ${tooBig ? 'font-semibold text-fail' : 'text-ink3'}`}>
            {bytes === 0 ? `Up to ${MAX_MB} MB` : `${formatSize(bytes)} of ${MAX_MB} MB`}
          </span>
          {state.fileError && (
            <span role="alert" className="text-caption font-semibold text-fail">
              {state.fileError}
            </span>
          )}
        </div>

        {/*
          The button stays enabled while a run is in flight so the browser does
          not blur it to <body> and strand keyboard focus. aria-busy carries the
          state, and submit() ignores the event while loading.
        */}
        <button
          type="submit"
          className="btn-primary tap mt-6 w-full sm:w-52"
          aria-busy={loading}
          disabled={!ready}
        >
          {loading ? (
            <>
              <Spinner /> Running checks
            </>
          ) : (
            'Run the checks'
          )}
        </button>
      </form>

      {!compact && (
        // A limitation the reader has to know about before they read the report
        // is not a footnote. It gets the same rail the "not applicable" status
        // carries in the report itself, because that is exactly what these
        // checks come back as.
        <aside
          className="mt-12 max-w-prose rounded-lg border border-line bg-sunken p-6"
          style={statusRail('info')}
          aria-labelledby="paste-limits"
        >
          <h2 id="paste-limits" className="text-section font-semibold text-ink">
            What this mode cannot see
          </h2>
          <p className="mt-2 max-w-prose text-sm text-ink2">
            robots.txt, the sitemap, llms.txt, AI crawler access, response time and the /favicon.ico
            fallback are reported as not evaluated, because there is no request to measure. So is
            every check that reads a response header: compression, HSTS, X-Content-Type-Options and
            X-Robots-Tag. Everything else is the same report a normal scan produces.
          </p>
        </aside>
      )}
    </section>
  );
}
