import { useCallback, useEffect, useMemo, useState } from 'react';
import type { CategoryId, CheckCatalog, CheckCatalogEntry } from '../types/seo';
import { fetchCatalog } from '../lib/api';
import { ImpactPill, Spinner } from './ui';

type ImpactFilter = 'all' | 'high' | 'medium' | 'low';

const IMPACT_WORD: Record<ImpactFilter, string> = {
  all: 'any impact',
  high: 'high impact',
  medium: 'medium impact',
  low: 'low impact',
};

function impactOf(weight: number): 'high' | 'medium' | 'low' {
  if (weight >= 4) return 'high';
  if (weight === 3) return 'medium';
  return 'low';
}

interface Group {
  id: CategoryId;
  label: string;
  checks: CheckCatalogEntry[];
}

export default function ChecksLibrary() {
  const [catalog, setCatalog] = useState<CheckCatalog | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [impact, setImpact] = useState<ImpactFilter>('all');

  const load = useCallback(() => {
    setError(null);
    setCatalog(null);
    let active = true;
    fetchCatalog()
      .then((data) => active && setCatalog(data))
      .catch(
        (err) => active && setError(err instanceof Error ? err.message : 'Failed to load checks')
      );
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => load(), [load]);

  const filtered = useMemo(() => {
    if (!catalog) return [];
    const needle = query.trim().toLowerCase();
    return catalog.checks.filter((check) => {
      if (impact !== 'all' && impactOf(check.weight) !== impact) return false;
      if (!needle) return true;
      return (
        check.label.toLowerCase().includes(needle) ||
        check.fix.toLowerCase().includes(needle) ||
        check.id.toLowerCase().includes(needle)
      );
    });
  }, [catalog, query, impact]);

  // Fifty-nine cards in a flat list is a directory nobody can hold in their
  // head. Grouped by category with a count per group, it becomes eight short
  // lists a reader can choose between.
  const groups = useMemo<Group[]>(() => {
    if (!catalog) return [];
    const byCategory = new Map<CategoryId, CheckCatalogEntry[]>();
    for (const check of filtered) {
      const list = byCategory.get(check.category) ?? [];
      list.push(check);
      byCategory.set(check.category, list);
    }
    const ordered = Object.keys(catalog.categories) as CategoryId[];
    const known = ordered.filter((id) => byCategory.has(id));
    const extra = [...byCategory.keys()].filter((id) => !ordered.includes(id));
    return [...known, ...extra].map((id) => ({
      id,
      label: catalog.categories[id] ?? id,
      checks: byCategory.get(id) ?? [],
    }));
  }, [catalog, filtered]);

  const filtersActive = query.trim().length > 0 || impact !== 'all';

  if (error) {
    return (
      <div className="py-12">
        <div role="alert" className="card-raised max-w-prose border-[color:var(--fail-border)] p-6">
          <h1 className="text-section font-semibold text-fail">The check library did not load</h1>
          <p className="mt-2 max-w-prose text-sm text-ink2">{error}</p>
          <button type="button" className="btn-outline tap mt-6" onClick={load}>
            Try again
          </button>
        </div>
      </div>
    );
  }

  if (!catalog) {
    return (
      <div className="py-16">
        <p className="flex items-center justify-center gap-2 text-base text-ink2">
          <Spinner /> Loading the check library
        </p>
      </div>
    );
  }

  return (
    <div className="py-12">
      <header className="mb-12">
        <p className="eyebrow">Reference</p>
        <h1 className="mt-2 text-title font-bold text-ink">Fix guide</h1>
        <p className="mt-3 max-w-prose text-base text-ink2">
          Every one of the {catalog.total} checks this scanner runs, grouped the way the report
          groups them, with what to do when one fails. Search it directly or filter by how much a
          fix moves the score.
        </p>
      </header>

      <div className="space-y-8">
        <section className="card-raised p-6" aria-label="Filter the checks">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="library-search" className="eyebrow block">
                Search
              </label>
              <input
                id="library-search"
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Title, canonical, alt text"
                className="field mt-2"
              />
            </div>
            <div>
              <label htmlFor="library-impact" className="eyebrow block">
                Impact
              </label>
              <select
                id="library-impact"
                value={impact}
                onChange={(event) => setImpact(event.target.value as ImpactFilter)}
                className="field mt-2"
              >
                <option value="all">Any impact</option>
                <option value="high">High impact</option>
                <option value="medium">Medium impact</option>
                <option value="low">Low impact</option>
              </select>
            </div>
          </div>

          {/* Filtering is a state change the reader made on purpose, so it is
              announced rather than left for them to notice. */}
          <p role="status" aria-live="polite" className="mt-4 text-caption text-ink3">
            {filtersActive
              ? `Showing ${filtered.length} of ${catalog.total} checks across ${groups.length} ${
                  groups.length === 1 ? 'category' : 'categories'
                }, matching ${IMPACT_WORD[impact]}${query.trim() ? ` and "${query.trim()}"` : ''}.`
              : `Showing all ${catalog.total} checks across ${groups.length} categories.`}
          </p>
        </section>

        {groups.length === 0 ? (
          <section className="card-raised p-6">
            <h2 className="text-section font-semibold text-ink">Nothing matches those filters</h2>
            <p className="mt-2 max-w-prose text-sm text-ink2">
              No check matches {IMPACT_WORD[impact]}
              {query.trim() ? ` and "${query.trim()}"` : ''}. Clear the filters to see all{' '}
              {catalog.total} again.
            </p>
            <button
              type="button"
              className="btn-outline tap mt-6"
              onClick={() => {
                setQuery('');
                setImpact('all');
              }}
            >
              Clear filters
            </button>
          </section>
        ) : (
          groups.map((group) => (
            <section
              key={group.id}
              className="card-raised p-6"
              aria-labelledby={`group-${group.id}`}
            >
              <div className="flex flex-wrap items-baseline justify-between gap-3 border-b border-line pb-4">
                <h2 id={`group-${group.id}`} className="text-section font-semibold text-ink">
                  {group.label}
                </h2>
                <span className="text-caption text-ink3">
                  {group.checks.length} check{group.checks.length === 1 ? '' : 's'}
                </span>
              </div>

              <ul className="divide-y divide-line">
                {group.checks.map((check) => (
                  <li key={check.id} className="py-4">
                    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                      <h3 className="text-base font-semibold text-ink">{check.label}</h3>
                      <ImpactPill impact={impactOf(check.weight)} />
                      <span className="text-caption text-ink3">
                        {group.label} · <code className="font-mono">{check.id}</code>
                      </span>
                    </div>
                    <p className="mt-1 max-w-prose text-sm text-ink2">{check.fix}</p>
                  </li>
                ))}
              </ul>
            </section>
          ))
        )}
      </div>
    </div>
  );
}
