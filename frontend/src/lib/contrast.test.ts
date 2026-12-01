import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * Measures every text colour against every background it is drawn on, in the
 * light theme, the dark theme and the print stylesheet, straight from the
 * tokens in index.css. The stylesheet promises WCAG AA (4.5:1); this holds it to
 * that, so a token edit that breaks a pair fails here instead of in a browser.
 */
const css = readFileSync(fileURLToPath(new URL('../index.css', import.meta.url)), 'utf8');

/** The custom properties declared in the first block that opens with this selector. */
function tokens(selector: string): Record<string, string> {
  const start = css.indexOf(`${selector} {`);
  assert.ok(start !== -1, `no ${selector} block in index.css`);
  const body = css.slice(start, css.indexOf('}', start));
  const out: Record<string, string> = {};
  for (const match of body.matchAll(/--([\w-]+):\s*(#[0-9a-f]{6})\s*;/gi))
    out[match[1]] = match[2].toLowerCase();
  return out;
}

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const channel = parseInt(hex.slice(i, i + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function ratio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const light = tokens(':root');
const dark = { ...light, ...tokens('.dark') };
const print = { ...light, ...tokens(':root,\n  :root.dark') };

/** Text tokens, each drawn on the canvas, a raised surface and a sunken well. */
const TEXT_ON_ANY = ['ink', 'ink2', 'ink3', 'primary', 'pass', 'warn', 'fail', 'muted'];
const BACKGROUNDS = ['bg', 'surface', 'sunken'];
/** Status text on its own tinted background, and the label on a primary button. */
const PAIRS: Array<[string, string]> = [
  ['primary-on', 'primary'],
  ['pass', 'pass-bg'],
  ['warn', 'warn-bg'],
  ['fail', 'fail-bg'],
  ['muted', 'muted-bg'],
];

for (const [name, theme] of [
  ['light', light],
  ['dark', dark],
  ['print', print],
] as const) {
  test(`every ${name} text pair clears 4.5:1`, () => {
    const failures: string[] = [];
    const check = (fg: string, bg: string) => {
      assert.ok(theme[fg] && theme[bg], `${name} theme is missing --${fg} or --${bg}`);
      const measured = ratio(theme[fg], theme[bg]);
      if (measured < 4.5) failures.push(`--${fg} on --${bg} is ${measured.toFixed(2)}:1`);
    };
    for (const fg of TEXT_ON_ANY) for (const bg of BACKGROUNDS) check(fg, bg);
    for (const [fg, bg] of PAIRS) check(fg, bg);
    assert.deepEqual(failures, []);
  });
}

test('printing in the dark theme resets the ink to dark on white', () => {
  // The print block must cover :root.dark too, or dark ink lands on white paper.
  assert.match(css, /@media print\s*{\s*:root,\s*:root\.dark\s*{/);
  assert.equal(print.surface, '#ffffff');
  assert.ok(ratio(print.ink, '#ffffff') >= 7, 'printed body text should be near black');
});
