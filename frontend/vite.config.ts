import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * Files under public/ are copied byte for byte, so the %VITE_SITE_URL% token
 * that index.html gets for free never reaches robots.txt or sitemap.xml. Left
 * alone they ship the template author's domain, which makes the sitemap
 * cross-domain and Search Console rejects it outright.
 */
const TEMPLATED_PUBLIC_FILES = ['robots.txt', 'sitemap.xml'];
const SITE_URL_TOKEN = /%VITE_SITE_URL%/g;

function siteUrlPublicFiles(siteUrl: string): Plugin {
  let root = process.cwd();
  let outDir = 'dist';
  let publicDir = 'public';

  const fill = (text: string) => text.replace(SITE_URL_TOKEN, siteUrl);

  return {
    name: 'site-url-public-files',
    // Run after the public directory has been copied into the output.
    enforce: 'post',
    configResolved(config) {
      root = config.root;
      outDir = config.build.outDir;
      publicDir = config.publicDir;
    },
    // The dev server serves public/ straight from disk, so answer these two
    // itself and keep dev and production output identical.
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const name = (req.url ?? '').split('?')[0].replace(/^\//, '');
        if (!TEMPLATED_PUBLIC_FILES.includes(name)) return next();
        readFile(path.resolve(publicDir, name), 'utf8').then(
          (text) => {
            res.setHeader(
              'Content-Type',
              name.endsWith('.xml') ? 'application/xml; charset=utf-8' : 'text/plain; charset=utf-8'
            );
            res.end(fill(text));
          },
          () => next()
        );
      });
    },
    async closeBundle() {
      for (const name of TEMPLATED_PUBLIC_FILES) {
        const target = path.resolve(root, outDir, name);
        const text = await readFile(target, 'utf8');
        await writeFile(target, fill(text), 'utf8');
      }
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  // A trailing slash here would produce "https://site.example//sitemap.xml",
  // and every template already writes the slash it needs.
  const siteUrl = (env.VITE_SITE_URL || '').trim().replace(/\/+$/, '');
  if (!siteUrl) {
    throw new Error('VITE_SITE_URL is not set. Set it in frontend/.env before building.');
  }
  // Vite fills %VITE_SITE_URL% in index.html from its own copy of the env,
  // where process.env wins. Without this, "https://site.example/" set on a
  // hosting dashboard produced "https://site.example//" as the canonical URL.
  process.env.VITE_SITE_URL = siteUrl;

  return {
    plugins: [react(), siteUrlPublicFiles(siteUrl)],
    server: {
      port: 3000,
      proxy: {
        '/api': {
          target: 'http://localhost:3001',
          changeOrigin: true,
        },
      },
    },
  };
});
