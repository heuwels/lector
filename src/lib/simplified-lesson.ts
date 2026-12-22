import type { SimplifiedLesson, SimplifiedParagraph } from '@/types';

export function isSimplifying(lesson: SimplifiedLesson | null): boolean {
  return lesson?.status === 'pending' || lesson?.status === 'processing';
}

export function hasSimplifiedText(lesson: SimplifiedLesson | null): boolean {
  return Boolean(lesson?.paragraphs?.length);
}

/** The API sends no paragraphs while a run works. Keeps the ones that the reader already shows. */
export function mergeSimplified(
  previous: SimplifiedLesson | null,
  next: SimplifiedLesson | null,
): SimplifiedLesson | null {
  if (!previous?.paragraphs || !next || !isSimplifying(next)) return next;
  if (previous.createdAt !== next.createdAt) return next;
  const { paragraphs, segmentWords, coverage } = previous;
  return { ...next, paragraphs, segmentWords, coverage };
}

/** The Markdown on the page, with the paragraphs in `originals` in their original version. */
export function displayedText(
  paragraphs: readonly SimplifiedParagraph[],
  originals: ReadonlySet<number>,
): string {
  return paragraphs.map((p, i) => (originals.has(i) ? p.original : p.text)).join('\n\n');
}

export function simplifyProgress(lesson: SimplifiedLesson): number {
  return lesson.total === 0 ? 0 : Math.round((lesson.done / lesson.total) * 100);
}
