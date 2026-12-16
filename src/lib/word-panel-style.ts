import type { ScreenSize } from '@/utils/hooks';

/** How a word lookup opens on a small screen. A wide screen always uses the drawer. */
export type WordPanelStyle = 'popup' | 'drawer';

export const DEFAULT_WORD_PANEL_STYLE: WordPanelStyle = 'popup';

/** Browser storage can hold anything, so an unknown value reads as the default. */
export function parseWordPanelStyle(raw: string | null | undefined): WordPanelStyle {
  return raw === 'drawer' ? 'drawer' : DEFAULT_WORD_PANEL_STYLE;
}

/** Below Tailwind `lg` (1024px): a phone or a tablet held upright. */
export function isSmallScreen(size: ScreenSize): boolean {
  return size === 'xs' || size === 'sm' || size === 'md';
}
