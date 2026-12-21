import { test, expect } from '@playwright/test';
import { apiUrl } from './api';

// Esperanto has no Google voice and no browser voice. The server speaks it
// with the eSpeak NG binary. This spec makes no page. It stays in e2e/ because
// the e2e-docker job runs it against the production image, and only that run
// shows that the image holds the binary.

test('the server speaks Esperanto with eSpeak NG', async ({ request }) => {
  const response = await request.post(apiUrl('/api/tts'), {
    data: { text: 'ĝardeno', language: 'eo' },
  });
  expect(response.status()).toBe(200);
  const tts = await response.json();
  expect(tts.contentType).toBe('audio/wav');
  expect(tts.fallback).toBeUndefined();
  expect(tts.audioContent.length).toBeGreaterThan(1000);
});
