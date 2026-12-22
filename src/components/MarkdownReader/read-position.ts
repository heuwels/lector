import type { SimplifiedParagraph } from '@/types';

export const READER_TEXT_ATTRIBUTE = 'data-reader-text';
export const SECTION_START_ATTRIBUTE = 'data-section-start';

type Paragraphs = readonly SimplifiedParagraph[] | null;

interface Span {
  /** Position in the original text, from 0 to 1. */
  from: number;
  to: number;
  top: number;
  bottom: number;
}

/** The parts of the page, each with the range of the original text that it shows. */
function pageSpans(container: HTMLElement, paragraphs: Paragraphs): Span[] {
  const text = container.querySelector<HTMLElement>(`[${READER_TEXT_ATTRIBUTE}]`);
  if (!text) return [];
  const offset = container.scrollTop - container.getBoundingClientRect().top;
  const { top, bottom } = text.getBoundingClientRect();
  if (!paragraphs) return [{ from: 0, to: 1, top: top + offset, bottom: bottom + offset }];

  const starts = [...text.querySelectorAll<HTMLElement>(`[${SECTION_START_ATTRIBUTE}]`)].map(
    (element) => element.getBoundingClientRect().top + offset,
  );
  return paragraphSpans(paragraphs, starts, bottom + offset);
}

export function paragraphSpans(
  paragraphs: readonly SimplifiedParagraph[],
  starts: readonly number[],
  bottom: number,
): Span[] {
  const total = paragraphs.reduce((sum, p) => sum + p.original.length, 0) || 1;
  let read = 0;
  return paragraphs.map((paragraph, i) => {
    const from = read / total;
    read += paragraph.original.length;
    return { from, to: read / total, top: starts[i], bottom: starts[i + 1] ?? bottom };
  });
}

/** Maps `value` from one axis of the spans to the other. */
export function convert(
  spans: readonly Span[],
  value: number,
  direction: 'toPosition' | 'toOffset',
): number {
  const axis = (span: Span) =>
    direction === 'toPosition'
      ? { in: [span.top, span.bottom], out: [span.from, span.to] }
      : { in: [span.from, span.to], out: [span.top, span.bottom] };
  const span = spans.findLast((s) => axis(s).in[0] <= value) ?? spans[0];
  if (!span) return 0;
  const { in: input, out } = axis(span);
  const part = (value - input[0]) / (input[1] - input[0] || 1);
  return out[0] + Math.min(1, Math.max(0, part)) * (out[1] - out[0]);
}

/** Where the learner reads, as a part of the original text. The same in both versions. */
export function readPosition(container: HTMLElement, paragraphs: Paragraphs): number {
  if (container.scrollTop <= 0) return 0;
  return convert(pageSpans(container, paragraphs), container.scrollTop, 'toPosition');
}

export function scrollToPosition(
  container: HTMLElement,
  paragraphs: Paragraphs,
  position: number,
): void {
  container.scrollTop =
    position <= 0 ? 0 : convert(pageSpans(container, paragraphs), position, 'toOffset');
}
