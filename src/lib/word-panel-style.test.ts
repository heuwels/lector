import { describe, expect, it } from 'vitest';
import { DEFAULT_WORD_PANEL_STYLE, isSmallScreen, parseWordPanelStyle } from './word-panel-style';

describe('parseWordPanelStyle', () => {
  it('reads the drawer', () => {
    expect(parseWordPanelStyle('drawer')).toBe('drawer');
  });

  it('reads the popup', () => {
    expect(parseWordPanelStyle('popup')).toBe('popup');
  });

  it('falls back to the popup for a missing or unknown value', () => {
    expect(DEFAULT_WORD_PANEL_STYLE).toBe('popup');
    expect(parseWordPanelStyle(null)).toBe('popup');
    expect(parseWordPanelStyle(undefined)).toBe('popup');
    expect(parseWordPanelStyle('sidebar')).toBe('popup');
    expect(parseWordPanelStyle('')).toBe('popup');
  });
});

describe('isSmallScreen', () => {
  it('counts every width below lg as small', () => {
    expect(isSmallScreen('xs')).toBe(true);
    expect(isSmallScreen('sm')).toBe(true);
    expect(isSmallScreen('md')).toBe(true);
  });

  it('counts lg and wider as a desktop', () => {
    expect(isSmallScreen('lg')).toBe(false);
    expect(isSmallScreen('xl')).toBe(false);
    expect(isSmallScreen('2xl')).toBe(false);
  });
});
