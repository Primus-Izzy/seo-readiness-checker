import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const FRONTEND = fileURLToPath(new URL('..', import.meta.url));
const DEFAULT_SITE_URL = 'https://seo-readiness-checker.onrender.com';
/** Workspaces hoist vite to the root node_modules, so resolve it rather than guess. */
const VITE_BIN = join(
  dirname(createRequire(import.meta.url).resolve('vite/package.json')),
  'bin/vite.js'
);

test('the committed default site URL is the Render deployment', () => {
  const env = readFileSync(join(FRONTEND, '.env'), 'utf8');
  assert.match(env, new RegExp(`^VITE_SITE_URL=${DEFAULT_SITE_URL}$`, 'm'));
});

test('a build fills robots.txt, sitemap.xml and the page head from VITE_SITE_URL', () => {
  // public/ is copied byte for byte, so these two files only get the right
  // host through the site-url-public-files plugin in vite.config.ts.
  const outDir = mkdtempSync(join(tmpdir(), 'seo-site-url-'));
  try {
    execFileSync(
      process.execPath,
      [VITE_BIN, 'build', '--outDir', outDir, '--emptyOutDir', '--logLevel', 'error'],
      {
        cwd: FRONTEND,
        env: { ...process.env, VITE_SITE_URL: 'https://audit.example/' },
        stdio: 'pipe',
      }
    );
    const robots = readFileSync(join(outDir, 'robots.txt'), 'utf8');
    const sitemap = readFileSync(join(outDir, 'sitemap.xml'), 'utf8');
    const html = readFileSync(join(outDir, 'index.html'), 'utf8');

    assert.match(robots, /^Sitemap: https:\/\/audit\.example\/sitemap\.xml$/m);
    assert.match(sitemap, /<loc>https:\/\/audit\.example\/<\/loc>/);
    assert.match(html, /<link rel="canonical" href="https:\/\/audit\.example\/"/);
    for (const [name, text] of [
      ['robots.txt', robots],
      ['sitemap.xml', sitemap],
      ['index.html', html],
    ]) {
      assert.doesNotMatch(
        text,
        /onrender\.com|%VITE_SITE_URL%/,
        `${name} still names another host`
      );
    }
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
});
