/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      // Colours resolve to CSS variables so light and dark share one set of
      // utility classes. The token roles are documented in index.css.
      colors: {
        bg: 'var(--bg)',
        surface: 'var(--surface)',
        sunken: 'var(--sunken)',
        line: 'var(--border)',
        'line-strong': 'var(--border-strong)',
        primary: 'var(--primary)',
        ink: 'var(--ink)',
        ink2: 'var(--ink2)',
        ink3: 'var(--ink3)',
        pass: 'var(--pass)',
        warn: 'var(--warn)',
        fail: 'var(--fail)',
        muted: 'var(--muted)',
      },
      // Six steps, three weights. Anything off this list is a bug.
      // Three leading ratios only: 1.0 for the score, 1.25 headings, 1.5 prose.
      fontSize: {
        label: ['12px', { lineHeight: '18px', letterSpacing: '0.06em', fontWeight: '600' }],
        caption: ['13px', { lineHeight: '20px' }],
        xs: ['13px', { lineHeight: '20px' }],
        sm: ['13px', { lineHeight: '20px' }],
        base: ['15px', { lineHeight: '22px' }],
        section: ['18px', { lineHeight: '23px', letterSpacing: '-0.005em' }],
        title: ['28px', { lineHeight: '35px', letterSpacing: '-0.02em' }],
        display: ['40px', { lineHeight: '44px', letterSpacing: '-0.02em' }],
        score: ['48px', { lineHeight: '1', letterSpacing: '-0.03em' }],
      },
      borderRadius: {
        // Two radii plus pills. lg is every rectangle below card size.
        lg: '10px',
        xl: '10px',
        '2xl': '16px',
      },
      boxShadow: {
        raised: 'var(--shadow-raised)',
        lifted: 'var(--shadow-lifted)',
      },
      maxWidth: {
        content: '1000px',
        prose: '68ch',
      },
      keyframes: {
        sweep: {
          '0%': { transform: 'translateX(-100%)' },
          '100%': { transform: 'translateX(320%)' },
        },
      },
      animation: {
        sweep: 'sweep 1.5s ease-in-out infinite',
      },
    },
  },
  plugins: [],
};
