import type { ChangeEvent, FormEvent } from 'react';
import { MAX_PASTED_HTML_BYTES } from '../lib/api';
import { Spinner } from './ui';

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

export default function PasteScan({ state, onChange, onAnalyze, loading, compact = false }: PasteScanProps) {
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
      onChange({ ...state, fileError: `${file.name} is ${formatSize(file.size)}, over the ${MAX_MB} MB limit.` });
      return;
    }
    try {
      onChange({ ...state, html: await file.text(), fileError: null });
    } catch {
      onChange({ ...state, fileError: `Could not read ${file.name}.` });
    }
  };

  return (
    <section className={compact ? 'no-print pt-6' : 'py-10 sm:py-14'}>
      {!compact && (
        <>
          <h1 className="max-w-2xl text-3xl font-bold leading-tight tracking-[-0.5px] text-ink sm:text-[40px]">
            Check a page the scanner cannot reach.
          </h1>
          <p className="mt-4 max-w-2xl text-ink2">
            Paste the HTML and the address it was served from. Nothing is requested over the network, so this
            works for localhost, a staging host behind a VPN, a page that needs a login, and any site that turns
            scanners away.
          </p>
        </>
      )}

      <form onSubmit={submit} className={compact ? '' : 'mt-8 max-w-3xl'}>
        <label htmlFor="paste-url" className="block text-sm font-semibold text-ink">
          Page URL
        </label>
        <p id="paste-url-help" className="mt-1 text-sm text-ink3">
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
          className="field mt-2"
          readOnly={loading}
          required
        />

        <div className="mt-6 flex flex-wrap items-end justify-between gap-3">
          <label htmlFor="paste-html" className="text-sm font-semibold text-ink">
            Page HTML
          </label>
          <label className="cursor-pointer text-sm font-semibold text-accent hover:underline">
            Load an .html file
            <input
              type="file"
              accept=".html,.htm,text/html"
              className="sr-only"
              onChange={(event) => void loadFile(event)}
            />
          </label>
        </div>
        <p id="paste-html-help" className="mt-1 text-sm text-ink3">
          Use View Source, or Copy outer HTML from developer tools if the page is rendered by JavaScript.
        </p>
        <textarea
          id="paste-html"
          name="paste-html"
          value={state.html}
          onChange={(event) => onChange({ ...state, html: event.target.value, fileError: null })}
          placeholder="<!doctype html>&#10;<html lang=&quot;en&quot;>&#10;  ..."
          aria-describedby="paste-html-help"
          spellCheck={false}
          rows={compact ? 6 : 14}
          className="field mt-2 resize-y font-mono text-xs leading-relaxed"
          readOnly={loading}
          required
        />

        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-sm">
          <span className={tooBig ? 'font-semibold text-danger' : 'text-ink3'}>
            {bytes === 0 ? `Up to ${MAX_MB} MB` : `${formatSize(bytes)} of ${MAX_MB} MB`}
          </span>
          {state.fileError && (
            <span role="alert" className="font-semibold text-danger">
              {state.fileError}
            </span>
          )}
        </div>

        {/*
          The button stays enabled while a run is in flight so the browser does
          not blur it to <body> and strand keyboard focus. aria-busy carries the
          state, and submit() ignores the event while loading.
        */}
        <button type="submit" className="btn-primary mt-4 w-full sm:w-52" aria-busy={loading} disabled={!ready}>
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
        <div className="card mt-8 max-w-3xl p-5">
          <h2 className="text-sm font-bold uppercase tracking-wide text-ink3">What this mode cannot see</h2>
          <p className="mt-2 text-sm text-ink2">
            robots.txt, the sitemap, llms.txt, response time and compression are reported as not evaluated, because
            there is no request to measure. HSTS and the X-Robots-Tag header are read as absent, since no response
            headers were sent. Everything else is the same report a normal scan produces.
          </p>
        </div>
      )}
    </section>
  );
}
