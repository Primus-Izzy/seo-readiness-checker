import { useEffect, useRef, useState } from 'react';
import type { HistoryEntry } from '../lib/history';
import { shortLabel } from '../lib/history';
import { scoreColor } from '../lib/score';

interface HistoryPanelProps {
  entries: HistoryEntry[];
  onSelect: (url: string) => void;
  onClear: () => void;
}

const VISIBLE = 8;
/** How long Undo stays available before the clear is written through. */
const UNDO_MS = 6000;

type FocusTarget = 'clear' | 'remove' | 'undo' | 'heading';

/**
 * Recent scans. The panel is always on screen, because an empty list still has
 * something worth saying: this is where scans go, and they never leave the
 * browser. Clearing takes a confirm and then stays undoable for a few seconds,
 * so a single mis-click cannot throw the list away.
 */
export default function HistoryPanel({ entries, onSelect, onClear }: HistoryPanelProps) {
  const [confirming, setConfirming] = useState(false);
  const [pendingClear, setPendingClear] = useState(false);

  const headingRef = useRef<HTMLHeadingElement>(null);
  const clearRef = useRef<HTMLButtonElement>(null);
  const removeRef = useRef<HTMLButtonElement>(null);
  const undoRef = useRef<HTMLButtonElement>(null);
  const timerRef = useRef<number | null>(null);
  const focusRef = useRef<FocusTarget | null>(null);
  const clearHandlerRef = useRef(onClear);

  useEffect(() => {
    clearHandlerRef.current = onClear;
  }, [onClear]);

  // The control that disappeared must hand focus to the one that replaced it.
  useEffect(() => {
    const target = focusRef.current;
    if (!target) return;
    focusRef.current = null;
    if (target === 'clear') clearRef.current?.focus();
    else if (target === 'remove') removeRef.current?.focus();
    else if (target === 'undo') undoRef.current?.focus();
    else headingRef.current?.focus();
  });

  useEffect(
    () => () => {
      // Leaving the page mid-window commits the clear. The alternative is a
      // button that silently did nothing, which is worse than doing what was
      // asked for.
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
        clearHandlerRef.current();
      }
    },
    []
  );

  const startClear = () => {
    setConfirming(false);
    setPendingClear(true);
    focusRef.current = 'undo';
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      clearHandlerRef.current();
      setPendingClear(false);
      focusRef.current = 'heading';
    }, UNDO_MS);
  };

  const undoClear = () => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    setPendingClear(false);
    focusRef.current = 'clear';
  };

  const shown = pendingClear ? [] : entries.slice(0, VISIBLE);
  const hidden = pendingClear ? 0 : Math.max(0, entries.length - VISIBLE);

  return (
    <section className="card-raised no-print p-6" aria-labelledby="history-heading">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2
          id="history-heading"
          ref={headingRef}
          tabIndex={-1}
          className="text-section font-semibold text-ink"
        >
          Recent scans
        </h2>

        {entries.length > 0 && !pendingClear && !confirming && (
          <button
            type="button"
            ref={clearRef}
            onClick={() => {
              setConfirming(true);
              focusRef.current = 'remove';
            }}
            className="btn-muted btn-sm tap"
          >
            Clear
          </button>
        )}

        {confirming && (
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-caption text-ink2">
              Remove all {entries.length} {entries.length === 1 ? 'scan' : 'scans'}?
            </span>
            <button
              type="button"
              onClick={() => {
                setConfirming(false);
                focusRef.current = 'clear';
              }}
              className="btn-muted btn-sm tap"
            >
              Keep
            </button>
            <button
              type="button"
              ref={removeRef}
              onClick={startClear}
              className="btn-muted btn-sm tap text-fail hover:text-fail"
            >
              Remove
            </button>
          </div>
        )}
      </div>

      {pendingClear ? (
        <div
          role="status"
          className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line bg-sunken p-4"
        >
          <p className="max-w-prose text-base text-ink2">
            Recent scans removed from this browser. You have a few seconds to change your mind.
          </p>
          <button type="button" ref={undoRef} onClick={undoClear} className="btn-muted btn-sm tap">
            Undo
          </button>
        </div>
      ) : shown.length === 0 ? (
        <div className="mt-4">
          <p className="max-w-prose text-base text-ink2">
            Every page you scan is listed here, so you can reopen one without retyping the address.
          </p>
          <p className="mt-2 max-w-prose text-caption text-ink3">
            The list is written to this browser and read back by nobody else. The server only holds
            a finished report in memory for five minutes, so a repeat scan does not hit the site
            again. Run a scan above and the first entry appears here.
          </p>
        </div>
      ) : (
        <>
          <p className="mt-2 max-w-prose text-caption text-ink3">
            Kept in this browser only. Selecting one scans the page again for a fresh result.
          </p>

          <ul className="mt-4 divide-y divide-line">
            {shown.map((entry, index) => {
              const label = shortLabel(entry.finalUrl);
              const tone = scoreColor(entry.score);
              return (
                <li key={`${entry.finalUrl}-${entry.scannedAt}-${index}`}>
                  <button
                    type="button"
                    onClick={() => onSelect(entry.finalUrl)}
                    className="tap group flex w-full items-center gap-4 py-3 text-left"
                  >
                    <span className="sr-only">
                      Scan {label} again. Last scored {entry.score} out of 100 on{' '}
                      {new Date(entry.scannedAt).toLocaleString()}, with {entry.failed} issues and{' '}
                      {entry.warnings} warnings.
                    </span>

                    <span
                      aria-hidden="true"
                      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border text-caption font-bold"
                      style={{ color: tone, borderColor: tone }}
                    >
                      {entry.score}
                    </span>
                    <span aria-hidden="true" className="min-w-0 flex-1">
                      <span className="block truncate text-base font-semibold text-ink group-hover:underline">
                        {label}
                      </span>
                      <span className="block text-caption text-ink3">
                        {new Date(entry.scannedAt).toLocaleString()} · {entry.failed} issues,{' '}
                        {entry.warnings} warnings
                      </span>
                    </span>
                    <span aria-hidden="true" className="shrink-0 text-ink3">
                      ›
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>

          {hidden > 0 && (
            <p className="mt-4 text-caption text-ink3">
              Showing the {VISIBLE} most recent of {entries.length}.
            </p>
          )}
        </>
      )}
    </section>
  );
}
