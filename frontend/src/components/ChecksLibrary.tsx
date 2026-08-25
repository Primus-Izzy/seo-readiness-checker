import { useEffect, useMemo, useState } from 'react';
import type { CategoryId, CheckCatalog } from '../types/seo';
import { fetchCatalog } from '../lib/api';
import { ImpactPill, Spinner } from './ui';

type ImpactFilter = 'all' | 'high' | 'medium' | 'low';

function impactOf(weight: number): 'high' | 'medium' | 'low' {
  if (weight >= 4) return 'high';
  if (weight === 3) return 'medium';
  return 'low';
}

export default function ChecksLibrary() {
  const [catalog, setCatalog] = useState<CheckCatalog | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<CategoryId | 'all'>('all');
  const [impact, setImpact] = useState<ImpactFilter>('all');

  useEffect(() => {
    let active = true;
    fetchCatalog()
      .then((data) => active && setCatalog(data))
      .catch((err) => active && setError(err instanceof Error ? err.message : 'Failed to load checks'));
    return () => {
      active = false;
    };
  }, []);

  const filtered = useMemo(() => {
    if (!catalog) return [];
    const needle = query.trim().toLowerCase();
    return catalog.checks.filter((check) => {
      if (category !== 'all' && check.category !== category) return false;
      if (impact !== 'all' && impactOf(check.weight) !== impact) return false;
      if (!needle) return true;
      return (
        check.label.toLowerCase().includes(needle) ||
        check.fix.toLowerCase().includes(needle) ||
        check.id.toLowerCase().includes(needle)
      );
    });
  }, [catalog, query, category, impact]);

  if (error) {
    return (
      <p role="alert" className="card mt-8 p-6 text-danger">
        {error}
      </p>
    );
  }

  if (!catalog) {
    return (
      <p className="mt-16 flex items-center justify-center gap-2 text-ink2">
        <Spinner /> Loading the check library
      </p>
    );
  }

  return (
    <div className="space-y-6 py-8">
      <section>
        <h1 className="text-2xl font-bold text-ink">Fix guide</h1>
        <p className="mt-1 max-w-2xl text-ink2">
          Every one of the {catalog.total} checks this scanner runs, with what to do when one fails. Search it
          directly or filter by how much a fix moves the score.
        </p>
      </section>

      <section className="card p-4 sm:p-5">
        <div className="grid gap-3 sm:grid-cols-3">
          <div>
            <label htmlFor="library-search" className="sr-only">
              Search checks
            </label>
            <input
              id="library-search"
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search checks"
              className="field py-2"
            />
          </div>
          <div>
            <label htmlFor="library-category" className="sr-only">
              Category
            </label>
            <select
              id="library-category"
              value={category}
              onChange={(event) => setCategory(event.target.value as CategoryId | 'all')}
              className="field py-2"
            >
              <option value="all">All categories</option>
              {Object.entries(catalog.categories).map(([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="library-impact" className="sr-only">
              Impact
            </label>
            <select
              id="library-impact"
              value={impact}
              onChange={(event) => setImpact(event.target.value as ImpactFilter)}
              className="field py-2"
            >
              <option value="all">Any impact</option>
              <option value="high">High impact</option>
              <option value="medium">Medium impact</option>
              <option value="low">Low impact</option>
            </select>
          </div>
        </div>
        <p className="mt-3 text-sm text-ink3">
          Showing {filtered.length} of {catalog.total} checks
        </p>
      </section>

      <ul className="space-y-3">
        {filtered.map((check) => (
          <li key={check.id} className="card p-5">
            <div className="flex flex-wrap items-center gap-3">
              <h2 className="font-semibold text-ink">{check.label}</h2>
              <ImpactPill impact={impactOf(check.weight)} />
              <span className="rounded-full border border-line px-2.5 py-0.5 text-[11px] font-semibold text-ink3">
                {catalog.categories[check.category]}
              </span>
              <code className="ml-auto font-mono text-xs text-ink3">{check.id}</code>
            </div>
            <p className="mt-2 text-sm text-ink2">{check.fix}</p>
          </li>
        ))}
      </ul>
    </div>
  );
}
