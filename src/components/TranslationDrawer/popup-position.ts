export interface Box {
  top: number;
  left: number;
  bottom: number;
  right: number;
}

export interface Size {
  width: number;
  height: number;
}

/** Gap in CSS pixels between the popup, the word and the screen edge. */
export const POPUP_MARGIN = 8;

/**
 * Where the popup goes: under the word, or over it when the space under it is
 * too small. It never leaves the viewport.
 */
export function popupPosition(
  word: Box,
  popup: Size,
  viewport: Size,
  margin = POPUP_MARGIN,
): { top: number; left: number } {
  const maxLeft = Math.max(margin, viewport.width - popup.width - margin);
  const left = Math.min(Math.max(word.left, margin), maxLeft);

  const below = word.bottom + margin;
  if (below + popup.height <= viewport.height - margin) return { top: below, left };

  const above = word.top - margin - popup.height;
  if (above >= margin) return { top: above, left };

  return { top: Math.max(margin, viewport.height - popup.height - margin), left };
}

/** True while some part of the word is inside the visible area of its scroll container. */
export function isWordVisible(word: Box, visible: Box): boolean {
  return (
    word.bottom > visible.top &&
    word.top < visible.bottom &&
    word.right > visible.left &&
    word.left < visible.right
  );
}
