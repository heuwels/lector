import type { CefrCode, Collection } from '@/types';

const ORDER: readonly CefrCode[] = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'];

export function isRatingInProgress(collection: Pick<Collection, 'complexityStatus'>): boolean {
  return collection.complexityStatus === 'pending' || collection.complexityStatus === 'processing';
}

/** The lowest and highest passage levels, or null when all passages have one level. */
export function passageRange(
  passages: readonly CefrCode[],
): { lowest: CefrCode; highest: CefrCode } | null {
  const sorted = [...passages].sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b));
  const lowest = sorted[0];
  const highest = sorted[sorted.length - 1];
  return lowest && lowest !== highest ? { lowest, highest } : null;
}
