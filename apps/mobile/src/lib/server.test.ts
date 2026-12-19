import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeServerUrl } from './server-url.ts';

test('adds https and drops the path', () => {
  assert.equal(normalizeServerUrl('lector.example.com/'), 'https://lector.example.com');
  assert.equal(
    normalizeServerUrl(' https://lector.example.com/library '),
    'https://lector.example.com',
  );
});

test('keeps http and a port, for a server on the local network', () => {
  assert.equal(normalizeServerUrl('http://192.168.1.20:3456'), 'http://192.168.1.20:3456');
});

test('refuses text that is not a web address', () => {
  assert.equal(normalizeServerUrl(''), null);
  assert.equal(normalizeServerUrl('   '), null);
  assert.equal(normalizeServerUrl('ftp://lector.example.com'), null);
  assert.equal(normalizeServerUrl('https://'), null);
});
