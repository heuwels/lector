import { test, expect, type Page } from '@playwright/test';
import { apiUrl } from './api';

// Auto-highlight the active transcript segment as the video plays (#827).
// The embedded player is a real cross-origin YouTube iframe, so the spec
// replaces it with a scripted stand-in that speaks the same postMessage
// protocol (see src/components/YouTubePlayer/protocol.ts). That keeps the test
// offline and lets it drive playback deterministically.
const VIDEO_URL = 'https://www.youtube.com/watch?v=vid00000010';
const externalServer = !!process.env.E2E_EXTERNAL_SERVER;

const STUB_SCRIPT = `
window.__yt = { time: 0, playing: false };
function post(payload) {
  payload.id = 'stub';
  payload.channel = 'widget';
  window.parent.postMessage(JSON.stringify(payload), '*');
}
function snapshot() {
  post({ event: 'infoDelivery', info: { currentTime: window.__yt.time, playerState: window.__yt.playing ? 1 : 2 } });
}
window.addEventListener('message', function (event) {
  var data;
  try { data = JSON.parse(event.data); } catch (e) { return; }
  if (data.event === 'listening') { snapshot(); return; }
  if (data.event !== 'command') return;
  if (data.func === 'playVideo') { window.__yt.playing = true; snapshot(); }
  else if (data.func === 'pauseVideo') {
    var wasPlaying = window.__yt.playing;
    window.__yt.playing = false;
    // A snapshot queued before the pause landed reports the state it already
    // had, so it must not read as a resume.
    if (window.__yt.stalePause && wasPlaying) {
      window.__yt.stalePause = false;
      post({ event: 'infoDelivery', info: { currentTime: window.__yt.time, playerState: 1 } });
    }
    snapshot();
  }
  else if (data.func === 'seekTo') { window.__yt.time = Number(data.args[0]) || 0; snapshot(); }
  else if (data.func === '__stale-pause') { window.__yt.stalePause = true; }
});
snapshot();
`;

/** Swap the real iframe for the scripted stand-in before the reader mounts. */
async function stubPlayer(page: Page) {
  await page.route(/\/embed\//, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'text/html',
      body: `<!doctype html><html><body><script>${STUB_SCRIPT}</script></body></html>`,
    });
  });
}

/**
 * Make the stand-in answer the next pause with a stale `playing` report first:
 * the snapshot a real player had queued when the pause command reached it. The
 * reader sees the state it already had, then the pause.
 */
async function armStalePauseReport(page: Page) {
  await page
    .getByTestId('yt-player')
    .locator('iframe')
    .evaluate((el) => {
      (el as HTMLIFrameElement).contentWindow?.postMessage(
        JSON.stringify({ event: 'command', func: '__stale-pause', args: [] }),
        '*',
      );
    });
}

async function importTranscript(page: Page, url: string = VIDEO_URL): Promise<string> {
  const res = await page.request.post(apiUrl('/api/import/youtube'), {
    data: { url, languageCode: 'af', kind: 'standard', language: 'af' },
  });
  expect(res.ok()).toBeTruthy();
  return (await res.json()).lessonId;
}

/** The stored progress row, read through the API the reader itself uses. */
async function readLesson(page: Page, lessonId: string) {
  const res = await page.request.get(apiUrl(`/api/lessons/${lessonId}?language=af`));
  return res.ok() ? await res.json() : null;
}

async function openTranscript(
  page: Page,
  url: string = VIDEO_URL,
  segmentCount = 3,
): Promise<string> {
  const lessonId = await importTranscript(page, url);
  await page.goto(`/read/${lessonId}`);
  await expect(page.getByTestId('transcript-reader')).toBeVisible({ timeout: 15000 });
  await expect(page.getByTestId('transcript-segment')).toHaveCount(segmentCount);
  // The play button enables once the player answers the `listening` handshake.
  await expect(page.getByTestId('yt-play-pause')).toBeEnabled({ timeout: 10000 });
  return lessonId;
}

/**
 * Move the stub's playhead. Commands go through the outer frame because the
 * iframe is cross-origin to the app: `contentWindow.postMessage` is allowed
 * even when reading its globals is not.
 */
async function seek(page: Page, seconds: number) {
  await page
    .getByTestId('yt-player')
    .locator('iframe')
    .evaluate((el, s) => {
      const frame = el as HTMLIFrameElement;
      frame.contentWindow?.postMessage(
        JSON.stringify({ event: 'command', func: 'seekTo', args: [s] }),
        '*',
      );
    }, seconds);
}

async function playState(page: Page): Promise<string> {
  return (await page.getByTestId('yt-player').getAttribute('data-player-state')) ?? '';
}

test.describe('YouTube transcript follow (#827)', () => {
  test.skip(externalServer, 'transcript-import fixtures are not shipped in the production image');

  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await stubPlayer(page);
  });

  test('the highlighted cue follows the playhead', async ({ page }) => {
    await openTranscript(page);
    const segments = page.getByTestId('transcript-segment');

    await page.getByTestId('yt-play-pause').click();
    await seek(page, 4);
    await expect(segments.nth(1)).toHaveAttribute('data-active-segment', 'true');

    await seek(page, 8);
    await expect(segments.nth(2)).toHaveAttribute('data-active-segment', 'true');
    await expect(segments.nth(0)).not.toHaveAttribute('data-active-segment', 'true');
  });

  test('space toggles playback from the transcript', async ({ page }) => {
    await openTranscript(page);

    // Space with the transcript focused toggles the video.
    await page.getByTestId('transcript-reader').click({ position: { x: 4, y: 4 } });
    await page.keyboard.press('Space');
    await expect.poll(() => playState(page)).toBe('playing');
    await page.keyboard.press('Space');
    await expect.poll(() => playState(page)).toBe('paused');

    // Space that activates a focused button toggles exactly once.
    await page.getByTestId('yt-play-pause').focus();
    await page.keyboard.press('Space');
    await expect.poll(() => playState(page)).toBe('playing');
  });

  test('scrolling by hand stops the follow, and a resync button returns', async ({ page }) => {
    await openTranscript(page);

    await page.getByTestId('yt-play-pause').click();
    await expect.poll(() => playState(page)).toBe('playing');

    // Pause-on-scroll is off by default, so the video keeps playing.
    await page.getByTestId('reader-scroll').hover();
    await page.mouse.wheel(0, 400);

    await expect(page.getByTestId('yt-resync')).toBeVisible();
    await expect.poll(() => playState(page)).toBe('playing');

    await page.getByTestId('yt-resync').click();
    await expect(page.getByTestId('yt-resync')).toBeHidden();
  });

  test('the s hotkey re-syncs the view after a manual scroll', async ({ page }) => {
    await openTranscript(page);

    await page.getByTestId('yt-play-pause').click();
    await page.getByTestId('reader-scroll').hover();
    await page.mouse.wheel(0, 400);
    await expect(page.getByTestId('yt-resync')).toBeVisible();

    // The reader has focus, so the bare key is a shortcut rather than text.
    await page.getByTestId('transcript-reader').click({ position: { x: 4, y: 4 } });
    await page.keyboard.press('s');
    await expect(page.getByTestId('yt-resync')).toBeHidden();
  });

  test('the video collapses to leave the transcript room', async ({ page }) => {
    await openTranscript(page);
    const player = page.getByTestId('yt-player');

    await expect(player).toBeVisible();
    await page.getByTestId('yt-toggle-video').click();
    await expect(player).toBeHidden();

    await page.getByTestId('yt-toggle-video').click();
    await expect(player).toBeVisible();
  });

  test('the video keeps playing when it is hidden', async ({ page }) => {
    await openTranscript(page);

    await page.getByTestId('yt-play-pause').click();
    await expect.poll(() => playState(page)).toBe('playing');

    // Collapsing the video must not unmount the player, or playback restarts.
    await page.getByTestId('yt-toggle-video').click();
    await expect(page.getByTestId('yt-player')).toBeHidden();
    await expect.poll(() => playState(page)).toBe('playing');

    await seek(page, 4);
    await expect(page.getByTestId('transcript-segment').nth(1)).toHaveAttribute(
      'data-active-segment',
      'true',
    );
  });

  test('on a narrow screen the video stays pinned and the cue centres below it', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openTranscript(page);

    const media = page.getByTestId('transcript-media');
    await expect(media).toBeVisible();
    await expect(page.getByTestId('yt-player')).toBeVisible();

    await page.getByTestId('yt-play-pause').click();
    await seek(page, 8);

    const segment = page.getByTestId('transcript-segment').nth(2);
    await expect(segment).toHaveAttribute('data-active-segment', 'true');

    // The band is pinned to the top of the scroll pane, so it must not have
    // scrolled away with the transcript. The pane itself starts below the
    // mobile top bar, so pinning means matching the pane's top, not y = 0.
    const paneTop = (await page.getByTestId('reader-scroll').boundingBox())!.y;
    const mediaBox = await media.boundingBox();
    expect(mediaBox?.y).toBe(paneTop);

    // The follow centres the cue in the text the band leaves visible, so the
    // cue sits below the band rather than behind it.
    await expect
      .poll(async () => {
        const box = await segment.boundingBox();
        return box && mediaBox ? box.y - (mediaBox.y + mediaBox.height) : null;
      })
      .toBeGreaterThan(0);
  });

  test('sentence mode stops after the chosen number of sentences', async ({ page }) => {
    await openTranscript(page);

    await page.getByTestId('yt-follow-menu').click();
    await page.getByTestId('yt-mode-sentence').click();
    await expect(page.getByTestId('yt-stop-after')).toHaveValue('2');
    await page.keyboard.press('Escape');

    await page.getByTestId('yt-play-pause').click();
    await seek(page, 1);
    await expect.poll(() => playState(page)).toBe('playing');

    // The first boundary is short of two sentences, so playback carries on.
    await seek(page, 4);
    await expect.poll(() => playState(page)).toBe('playing');

    // The second boundary is the learner's count: stop, with the highlight moved.
    await seek(page, 8);
    await expect.poll(() => playState(page)).toBe('paused');
    await expect(page.getByTestId('transcript-segment').nth(2)).toHaveAttribute(
      'data-active-segment',
      'true',
    );
  });

  test('a one-sentence count stops at the next cue', async ({ page }) => {
    await openTranscript(page);

    await page.getByTestId('yt-follow-menu').click();
    await page.getByTestId('yt-mode-sentence').click();
    await page.getByTestId('yt-stop-after-decrement').click();
    await expect(page.getByTestId('yt-stop-after')).toHaveValue('1');
    await page.keyboard.press('Escape');

    await page.getByTestId('yt-play-pause').click();
    await seek(page, 1);
    await expect.poll(() => playState(page)).toBe('playing');

    await seek(page, 4);
    await expect.poll(() => playState(page)).toBe('paused');
    await expect(page.getByTestId('transcript-segment').nth(1)).toHaveAttribute(
      'data-active-segment',
      'true',
    );
  });

  test('a word lookup stops the video, and it resumes where it stopped', async ({ page }) => {
    await openTranscript(page);

    await page.getByTestId('yt-play-pause').click();
    await seek(page, 4);
    await expect.poll(() => playState(page)).toBe('playing');

    await page.getByTestId('transcript-segment').nth(1).getByTestId('reader-word').first().click();
    await expect.poll(() => playState(page)).toBe('paused');
    // The playhead is untouched: the button that stops is a word, not a cue.
    await expect(page.getByTestId('yt-player')).toHaveAttribute('data-seek-seconds', '');

    // Closing the lookup hands playback back, on the same sentence.
    await page.keyboard.press('Escape');
    await expect.poll(() => playState(page)).toBe('playing');
  });

  test('a pause the learner chose survives the lookup', async ({ page }) => {
    await openTranscript(page);

    await page.getByTestId('yt-play-pause').click();
    await expect.poll(() => playState(page)).toBe('playing');
    await page.getByTestId('yt-play-pause').click();
    await expect.poll(() => playState(page)).toBe('paused');

    await page.getByTestId('transcript-segment').nth(1).getByTestId('reader-word').first().click();
    await page.keyboard.press('Escape');
    await expect.poll(() => playState(page)).toBe('paused');
  });

  test('a lookup during sentence mode resumes and counts again', async ({ page }) => {
    await openTranscript(page);

    await page.getByTestId('yt-follow-menu').click();
    await page.getByTestId('yt-mode-sentence').click();
    await page.keyboard.press('Escape');

    await page.getByTestId('yt-play-pause').click();
    await seek(page, 1);
    await expect.poll(() => playState(page)).toBe('playing');

    await page.getByTestId('transcript-segment').nth(0).getByTestId('reader-word').first().click();
    await expect.poll(() => playState(page)).toBe('paused');
    await page.keyboard.press('Escape');
    await expect.poll(() => playState(page)).toBe('playing');

    // The count carries on from the cue the lookup held: one more cue is short
    // of the two-sentence default, the one after it stops.
    await seek(page, 4);
    await expect.poll(() => playState(page)).toBe('playing');
    await seek(page, 8);
    await expect.poll(() => playState(page)).toBe('paused');
  });

  test('the lookup pause can be turned off', async ({ page }) => {
    await openTranscript(page);

    await page.getByTestId('yt-follow-menu').click();
    await page.getByTestId('yt-pause-on-lookup').click();
    await page.keyboard.press('Escape');

    await page.getByTestId('yt-play-pause').click();
    await seek(page, 4);
    await expect.poll(() => playState(page)).toBe('playing');

    await page.getByTestId('transcript-segment').nth(1).getByTestId('reader-word').first().click();
    await expect.poll(() => playState(page)).toBe('playing');
  });

  test('a phrase the plan declines does not leave the video paused', async ({ page }) => {
    // The e2e APIs run without a plan cap, so the limit is stubbed: the first
    // cue is five words and the cap is four.
    await page.route('**/api/billing/entitlements', (route) =>
      route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({
          plan: 'cloud',
          byok: false,
          limits: { phraseSelectionWords: 4 },
          usage: {},
          periods: { day: '2026-01-01', month: '2026-01' },
        }),
      }),
    );

    await openTranscript(page);

    await page.getByTestId('yt-play-pause').click();
    await seek(page, 1);
    await expect.poll(() => playState(page)).toBe('playing');

    // Drag across the first cue's words, the gesture that looks a phrase up.
    const words = page.getByTestId('transcript-segment').nth(0).getByTestId('reader-word');
    const from = (await words.nth(0).boundingBox())!;
    const to = (await words.nth(4).boundingBox())!;
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2);
    await page.mouse.up();

    // The plan declines the lookup, so no drawer opens and the video must not
    // be left paused with nothing on screen to close.
    await expect(page.getByTestId('word-popup')).toBeHidden();
    await expect.poll(() => playState(page)).toBe('playing');
  });

  test('a repeated playing report does not release the lookup hold', async ({ page }) => {
    await openTranscript(page);

    await page.getByTestId('yt-play-pause').click();
    await seek(page, 4);
    await expect.poll(() => playState(page)).toBe('playing');

    // A snapshot the player had queued before the pause landed. It reports the
    // state it already had, so it must not pass for a resume.
    await armStalePauseReport(page);
    await page.getByTestId('transcript-segment').nth(1).getByTestId('reader-word').first().click();
    await expect.poll(() => playState(page)).toBe('paused');

    await page.keyboard.press('Escape');
    await expect.poll(() => playState(page)).toBe('playing');
  });

  test('scrolling while paused cancels the pending cue alignment', async ({ page }) => {
    // Twenty cues at 20px type: the transcript is taller than the pane.
    await openTranscript(page, 'https://www.youtube.com/watch?v=vid00000013', 20);

    // Sentence mode stops the video on the cue it reaches and schedules a
    // correction 400ms later.
    await page.getByTestId('yt-follow-menu').click();
    await page.getByTestId('yt-mode-sentence').click();
    await page.keyboard.press('Escape');

    await page.getByTestId('yt-play-pause').click();
    await seek(page, 30);
    await expect.poll(() => playState(page)).toBe('paused');

    const scroll = page.getByTestId('reader-scroll');
    const read = () => scroll.evaluate((el) => el.scrollTop);
    const before = await read();

    await scroll.hover();
    await page.mouse.wheel(0, 400);

    // The learner's wheel stands. The correction the stop scheduled would drag
    // the pane back to the cue it stopped on, leaving it where it started.
    await page.waitForTimeout(900);
    expect(await read()).toBeGreaterThan(before + 100);
  });

  test('comes back to where the video stopped', async ({ page }) => {
    const lessonId = await openTranscript(page);

    await page.getByTestId('yt-play-pause').click();
    await expect.poll(() => playState(page)).toBe('playing');
    await seek(page, 8);
    await expect(page.getByTestId('transcript-segment').nth(2)).toHaveAttribute(
      'data-active-segment',
      'true',
    );

    // Pause, then leave: the position is committed when playback stops, because
    // a pending write cannot survive the navigation that follows it.
    await page.getByTestId('yt-play-pause').click();
    await expect.poll(() => playState(page)).toBe('paused');

    await page.goto('/');
    await expect
      .poll(async () => {
        const lesson = await readLesson(page, lessonId);
        return lesson?.progress_playbackPosition ?? null;
      })
      .toBe(8);

    await page.goto(`/read/${lessonId}`);
    await expect(page.getByTestId('transcript-reader')).toBeVisible({ timeout: 15000 });
    // The player seeks to the stored second on attach and holds it paused. That
    // seek goes over postMessage rather than through `seekTarget`, so
    // `data-seek-seconds` stays empty; the highlight landing on the stored cue
    // is what proves the playhead moved there.
    await expect(page.getByTestId('transcript-segment').nth(2)).toHaveAttribute(
      'data-active-segment',
      'true',
    );
    await expect.poll(() => playState(page)).toBe('paused');

    // Reopening must not erase what it just restored. The player reports time 0
    // on mount, before it seeks there, and that is not a position the learner
    // stopped at.
    await expect
      .poll(async () => (await readLesson(page, lessonId))?.progress_playbackPosition)
      .toBe(8);
  });

  test('continuous mode never stops on its own', async ({ page }) => {
    await openTranscript(page);

    await page.getByTestId('yt-follow-menu').click();
    await expect(page.getByTestId('yt-mode-continuous')).toHaveAttribute('aria-checked', 'true');
    // The sentence count belongs to sentence mode alone.
    await expect(page.getByTestId('yt-stop-after')).toHaveCount(0);
    await page.keyboard.press('Escape');

    await page.getByTestId('yt-play-pause').click();
    await seek(page, 1);
    await seek(page, 4);
    await seek(page, 8);
    await expect.poll(() => playState(page)).toBe('playing');
  });

  test('a cue click re-anchors the sentence count', async ({ page }) => {
    await openTranscript(page);

    await page.getByTestId('yt-follow-menu').click();
    await page.getByTestId('yt-mode-sentence').click();
    await page.keyboard.press('Escape');

    await page.getByTestId('yt-play-pause').click();
    await seek(page, 1);
    // One cue past the anchor: short of the two-sentence default, so it plays on.
    await seek(page, 4);
    await expect.poll(() => playState(page)).toBe('playing');

    // Clicking a cue is the learner asking for that sentence, so the count
    // restarts there. One cue later is then short of the count again — with the
    // old anchor the click would leave the count at two and stop here.
    await page.getByTestId('transcript-timestamp').nth(2).click();
    await seek(page, 8);
    await expect.poll(() => playState(page)).toBe('playing');
    await expect(page.getByTestId('transcript-segment').nth(2)).toHaveAttribute(
      'data-active-segment',
      'true',
    );
  });

  test('a seek before the first cue clears the highlight', async ({ page }) => {
    // Captions here start at 5s, so the playhead is in no cue before that.
    await openTranscript(page, 'https://www.youtube.com/watch?v=vid00000012', 2);
    const segments = page.getByTestId('transcript-segment');

    await page.getByTestId('yt-play-pause').click();
    await seek(page, 9);
    await expect(segments.nth(1)).toHaveAttribute('data-active-segment', 'true');

    await seek(page, 1);
    await expect(segments.nth(1)).not.toHaveAttribute('data-active-segment', 'true');
    await expect(segments.nth(0)).not.toHaveAttribute('data-active-segment', 'true');
  });
});
