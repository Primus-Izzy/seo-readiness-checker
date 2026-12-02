import Logo from './Logo';

export type ViewId = 'scan' | 'paste' | 'batch' | 'guide' | 'api';

const TABS: { id: ViewId; label: string }[] = [
  { id: 'scan', label: 'Scan' },
  { id: 'paste', label: 'Paste' },
  { id: 'batch', label: 'Batch' },
  { id: 'guide', label: 'Guide' },
  { id: 'api', label: 'API' },
];

interface HeaderProps {
  view: ViewId;
  onChangeView: (view: ViewId) => void;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
}

/**
 * The shell has to survive a 320px screen. The logo and the theme toggle are
 * one fixed cluster on the left, so the toggle can never be pushed off the
 * edge, and the tabs live in a strip that scrolls inside itself rather than
 * widening the document. Selection is carried by weight, fill and a 2px rule,
 * never by the accent, which belongs to primary actions and pass states.
 */
export default function Header({ view, onChangeView, theme, onToggleTheme }: HeaderProps) {
  const nextTheme = theme === 'dark' ? 'light' : 'dark';
  const toggleLabel = `Switch to ${nextTheme} theme`;

  return (
    <header className="no-print sticky top-0 z-20 border-b border-line bg-surface/95 backdrop-blur">
      <div className="mx-auto flex h-16 max-w-content items-center gap-2 px-4 md:gap-6 md:px-8">
        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={() => onChangeView('scan')}
            className="tap flex shrink-0 items-center rounded-lg"
            aria-label="SEO Readiness Checker home"
          >
            <Logo />
          </button>

          <button
            type="button"
            onClick={onToggleTheme}
            className="tap flex shrink-0 items-center justify-center rounded-lg border border-line px-3 py-1 text-sm text-ink2 transition-colors hover:border-line-strong hover:text-ink"
            aria-label={toggleLabel}
            title={toggleLabel}
          >
            <span aria-hidden="true">{theme === 'dark' ? '☀' : '☾'}</span>
          </button>
        </div>

        {/*
          overflow-x-auto plus min-w-0 keeps the overflow inside the strip. The
          inner row is w-max below md so no tab is ever squeezed or clipped;
          from md the strip cannot overflow, so it can right-align safely.
          Below md the tabs sit closer together, which fits all five on a
          390px phone even with 44px touch targets; narrower screens scroll.
        */}
        <nav
          aria-label="Main"
          className="min-w-0 flex-1 overflow-x-auto md:flex md:justify-end"
          style={{ scrollbarWidth: 'none' }}
        >
          <div className="flex w-max items-center gap-0.5 md:gap-1">
            {TABS.map((tab) => {
              const current = view === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => onChangeView(tab.id)}
                  aria-current={current ? 'page' : undefined}
                  className={`tap flex-none whitespace-nowrap rounded-lg border-b-2 px-2 py-1 text-sm transition-colors md:px-3 ${
                    current
                      ? 'border-ink bg-sunken font-semibold text-ink'
                      : 'border-transparent font-medium text-ink2 hover:bg-sunken hover:text-ink'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        </nav>
      </div>
    </header>
  );
}
