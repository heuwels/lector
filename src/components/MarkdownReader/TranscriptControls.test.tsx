import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import I18nProvider from '@/i18n/provider';
import TranscriptControls from './TranscriptControls';
import { FOLLOW_PREFS_DEFAULTS, type FollowPrefs } from '@/lib/transcript-follow';

function render(overrides: Partial<Parameters<typeof TranscriptControls>[0]> = {}) {
  const props = {
    prefs: FOLLOW_PREFS_DEFAULTS as FollowPrefs,
    onPrefChange: () => {},
    playing: false,
    isFollowing: true,
    ready: true,
    onToggle: () => {},
    onResync: () => {},
    videoVisible: true,
    onToggleVideo: () => {},
    ...overrides,
  };
  return renderToStaticMarkup(
    createElement(I18nProvider, null, createElement(TranscriptControls, props)),
  );
}

describe('TranscriptControls', () => {
  it('names the play button by the state it will produce', () => {
    expect(render({ playing: false })).toContain('aria-label="Play"');
    expect(render({ playing: true })).toContain('aria-label="Pause"');
  });

  const playButton = (html: string) =>
    /<button[^>]*data-testid="yt-play-pause"[^>]*>/.exec(html)?.[0] ?? '';

  it('disables playback until the player accepts commands', () => {
    expect(playButton(render({ ready: false }))).toContain('disabled=""');
    expect(playButton(render({ ready: true }))).not.toContain('disabled=""');
  });

  it('offers the sync-back button only once the learner has scrolled away', () => {
    expect(render({ isFollowing: true })).not.toContain('data-testid="yt-resync"');
    expect(render({ isFollowing: false })).toContain('data-testid="yt-resync"');
  });

  it('labels the video toggle by what it will do, and marks the collapsed state', () => {
    const toggleTag = (html: string) =>
      /<button[^>]*data-testid="yt-toggle-video"[^>]*>/.exec(html)?.[0] ?? '';

    const shown = render({ videoVisible: true });
    expect(shown).toContain('aria-label="Hide video"');
    expect(toggleTag(shown)).toContain('aria-expanded="true"');

    const hidden = render({ videoVisible: false });
    expect(hidden).toContain('aria-label="Show video"');
    expect(toggleTag(hidden)).toContain('aria-expanded="false"');
  });

  it('advertises both playback shortcuts', () => {
    const html = render();
    expect(html).toContain('>space</kbd>');
    expect(html).toContain('>s</kbd>');
  });

  it('keeps the bar to one row that cannot wrap', () => {
    const html = render();
    const bar = /<div[^>]*data-testid="transcript-controls"[^>]*>/.exec(html)?.[0] ?? '';
    expect(bar).toContain('flex items-center');
    expect(bar).not.toContain('flex-wrap');
  });

  it('puts the follow mode and the sentence count behind the menu', () => {
    // The menu holds them because a phone cannot fit their labels on the bar.
    const html = render();
    expect(html).toContain('data-testid="yt-follow-menu"');
    expect(html).toContain('aria-label="Playback settings"');
  });

  it('leaves the pause-on-lookup switch on by default', () => {
    // The switch itself lives in the menu, which only mounts when it opens; the
    // end-to-end spec drives it. Here only the default it reads is asserted.
    expect(FOLLOW_PREFS_DEFAULTS.pauseOnLookup).toBe(true);
  });
});
