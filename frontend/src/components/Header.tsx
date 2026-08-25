import Logo from './Logo';

export type ViewId = 'scan' | 'paste' | 'batch' | 'guide' | 'api';

const TABS: { id: ViewId; label: string }[] = [
  { id: 'scan', label: 'Scan' },
  { id: 'paste', label: 'Paste' },
  { id: 'batch', label: 'Batch' },
  { id: 'guide', label: 'Fix Guide' },
  { id: 'api', label: 'API' },
];

interface HeaderProps {
  view: ViewId;
  onChangeView: (view: ViewId) => void;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
}

export default function Header({ view, onChangeView, theme, onToggleTheme }: HeaderProps) {
  return (
    <header className="no-print sticky top-0 z-20 border-b border-line bg-surface/95 backdrop-blur">
      <div className="mx-auto flex h-14 max-w-content items-center justify-between gap-2 px-4 sm:gap-4 sm:px-8">
        <button
          type="button"
          onClick={() => onChangeView('scan')}
          className="shrink-0"
          aria-label="SEO Readiness Checker home"
        >
          <Logo />
        </button>

        <nav aria-label="Main" className="flex min-w-0 items-center gap-0.5 sm:gap-1">
          {TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => onChangeView(tab.id)}
              aria-current={view === tab.id ? 'page' : undefined}
              className={`rounded-brand px-2 py-1.5 text-sm font-semibold transition-colors sm:px-3 ${
                view === tab.id ? 'bg-surface2 text-primary-dark' : 'text-ink2 hover:bg-surface2'
              }`}
            >
              {tab.label}
            </button>
          ))}
          <button
            type="button"
            onClick={onToggleTheme}
            className="ml-0.5 shrink-0 rounded-brand border border-line px-2 py-1.5 text-sm text-ink2 hover:bg-surface2 sm:ml-1 sm:px-2.5"
            aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
            title={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
          >
            <span aria-hidden="true">{theme === 'dark' ? '☀' : '☾'}</span>
          </button>
        </nav>
      </div>
    </header>
  );
}
