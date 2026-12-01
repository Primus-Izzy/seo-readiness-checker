import { createRequire } from 'node:module';

/**
 * The version in backend/package.json, read at runtime so /health, the startup
 * log and the scanner's User-Agent can never drift from the package again.
 * The relative path resolves to the same file from src/ and from dist/.
 */
const require = createRequire(import.meta.url);
export const APP_VERSION: string = (require('../package.json') as { version: string }).version;
