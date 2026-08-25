import type { BatchScanItem, SeoReport } from '../types/seo';
import { safeHost } from './history';

function download(filename: string, contents: string, mime: string): void {
  const blob = new Blob([contents], { type: `${mime};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

function csvCell(value: unknown): string {
  const text = value === undefined || value === null ? '' : String(value);
  return `"${text.replace(/"/g, '""').replace(/\r?\n/g, ' ')}"`;
}

function stamp(url: string): string {
  return `${safeHost(url)}-${new Date().toISOString().slice(0, 10)}`;
}

export function exportReportJson(report: SeoReport): void {
  download(`seo-report-${stamp(report.finalUrl)}.json`, JSON.stringify(report, null, 2), 'application/json');
}

export function exportReportCsv(report: SeoReport): void {
  const header = ['Category', 'Check', 'Status', 'Weight', 'Message', 'Value', 'How to fix'];
  const rows = report.checks.map((check) => [
    check.category,
    check.label,
    check.status,
    check.weight,
    check.message,
    check.value ?? '',
    check.status === 'pass' || check.status === 'info' ? '' : check.fix,
  ]);
  const meta = [
    ['URL', report.finalUrl],
    ['Scanned at', report.scannedAt],
    ['Score', report.score],
    ['Rating', report.rating.label],
    [],
  ];
  const csv = [...meta, header, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n');
  download(`seo-report-${stamp(report.finalUrl)}.csv`, csv, 'text/csv');
}

export function exportBatchCsv(items: BatchScanItem[]): void {
  const header = ['URL', 'Status', 'Score', 'Rating', 'Failed', 'Warnings', 'Top issue', 'Load time (ms)'];
  const rows = items.map((item) => {
    if (!item.ok || !item.report) return [item.url, 'error', '', '', '', '', item.error ?? '', ''];
    const top = item.report.recommendations[0];
    return [
      item.report.finalUrl,
      'scanned',
      item.report.score,
      item.report.rating.label,
      item.report.summary.failed,
      item.report.summary.warnings,
      top ? top.label : 'No issues found',
      item.report.details.loadTimeMs,
    ];
  });
  const csv = [header, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n');
  download(`seo-batch-${new Date().toISOString().slice(0, 10)}.csv`, csv, 'text/csv');
}
