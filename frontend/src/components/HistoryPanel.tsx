import type { HistoryEntry } from '../lib/history';
import { shortLabel } from '../lib/history';
import { scoreColor } from '../lib/score';

interface HistoryPanelProps {
  entries: HistoryEntry[];
  onSelect: (url: string) => void;
  onClear: () => void;
}

export default function HistoryPanel({ entries, onSelect, onClear }: HistoryPanelProps) {
  if (entries.length === 0) return null;

  return (
    <section className="card no-print p-5 sm:p-6" aria-labelledby="history-heading">
      <div className="flex items-center justify-between gap-4">
        <h2 id="history-heading" className="text-lg font-semibold text-ink">
          Recent scans
        </h2>
        <button type="button" onClick={onClear} className="text-sm font-semibold text-ink3 hover:text-danger">
          Clear
        </button>
      </div>
      <p className="mt-1 text-sm text-ink3">Stored in this browser only. Nothing is sent anywhere.</p>

      <ul className="mt-4 divide-y divide-line">
        {entries.slice(0, 8).map((entry, index) => (
          <li key={`${entry.finalUrl}-${entry.scannedAt}-${index}`}>
            <button
              type="button"
              onClick={() => onSelect(entry.finalUrl)}
              className="flex w-full items-center gap-4 py-3 text-left transition-colors hover:text-primary"
            >
              <span
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border text-xs font-bold"
                style={{ color: scoreColor(entry.score), borderColor: scoreColor(entry.score) }}
              >
                {entry.score}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium text-ink">{shortLabel(entry.finalUrl)}</span>
                <span className="block text-xs text-ink3">
                  {new Date(entry.scannedAt).toLocaleString()} · {entry.failed} issues, {entry.warnings} warnings
                </span>
              </span>
              <span aria-hidden="true" className="text-ink3">
                ›
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
