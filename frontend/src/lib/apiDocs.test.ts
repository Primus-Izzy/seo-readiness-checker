import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const source = readFileSync(
  fileURLToPath(new URL('../components/ApiDocs.tsx', import.meta.url)),
  'utf8'
);

test('the sample summary in the API docs adds up to its own total', () => {
  const match = source.match(
    /"summary": \{ "passed": (\d+), "warnings": (\d+), "failed": (\d+), "info": (\d+), "total": (\d+) \}/
  );
  assert.ok(match, 'the API docs should show a sample summary');
  const [passed, warnings, failed, info, total] = match.slice(1).map(Number);
  assert.equal(passed + warnings + failed + info, total);
  assert.equal(total, 59);
});

test('the API docs name all three rate limits', () => {
  for (const limit of ['200', '60', '10'])
    assert.ok(source.includes(limit), `missing the ${limit} limit`);
  assert.match(source, /200\s+requests/);
});
