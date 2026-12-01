import test from 'node:test';
import assert from 'node:assert/strict';
import { parseUrls } from './urls';

test('one URL per line, or separated by commas and spaces', () => {
  assert.deepEqual(parseUrls('a.example\nb.example, c.example  d.example'), [
    'a.example',
    'b.example',
    'c.example',
    'd.example',
  ]);
});

test('duplicates are dropped so no batch slot is wasted, keeping the first spelling', () => {
  assert.deepEqual(parseUrls('Example.com\nhttps://example.com/\nexample.com'), ['Example.com']);
});

test('paths keep their case, because /Pricing and /pricing are different pages', () => {
  assert.deepEqual(parseUrls('example.com/Pricing\nexample.com/pricing'), [
    'example.com/Pricing',
    'example.com/pricing',
  ]);
});

test('http and https stay distinct, since they can answer differently', () => {
  assert.equal(parseUrls('http://example.com\nhttps://example.com').length, 2);
});
