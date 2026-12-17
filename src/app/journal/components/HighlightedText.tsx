import { useEffect, useState, type ReactNode } from 'react';
import { Correction } from '@/lib/data-layer';
import CorrectionBadge from './CorrectionBadge';

export default function HighlightedText({
  body,
  corrections,
}: {
  body: string;
  corrections: Correction[];
}) {
  const [activeIdx, setActiveIdx] = useState<number | null>(null);

  // Close the open popover on a press outside it, and on Escape. A press on a
  // marked word or inside the popover stays with the handlers below.
  useEffect(() => {
    if (activeIdx === null) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target instanceof Element ? e.target : null;
      if (!target?.closest('[data-correction-anchor]')) setActiveIdx(null);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      // Keep Escape from also closing a dialog that holds this text.
      e.stopPropagation();
      setActiveIdx(null);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [activeIdx]);

  if (corrections.length === 0) {
    return <span>{body}</span>;
  }

  // Find correction positions in the original text via substring search
  type Span = { start: number; end: number; correctionIdx: number };
  const spans: Span[] = [];
  for (let i = 0; i < corrections.length; i++) {
    const c = corrections[i];
    // Search from after the last found span to handle duplicates
    const searchFrom = spans.length > 0 ? spans[spans.length - 1].end : 0;
    const idx = body.indexOf(c.original, searchFrom);
    if (idx !== -1) {
      spans.push({ start: idx, end: idx + c.original.length, correctionIdx: i });
    }
  }

  // Sort by position
  spans.sort((a, b) => a.start - b.start);

  // Build segments
  const segments: ReactNode[] = [];
  let cursor = 0;
  for (const span of spans) {
    if (span.start > cursor) {
      segments.push(<span key={`t-${cursor}`}>{body.slice(cursor, span.start)}</span>);
    }
    const c = corrections[span.correctionIdx];
    const isActive = activeIdx === span.correctionIdx;
    segments.push(
      <span key={`c-${span.correctionIdx}`} data-correction-anchor className="relative inline">
        <button
          type="button"
          aria-expanded={isActive}
          onClick={() => setActiveIdx(isActive ? null : span.correctionIdx)}
          className="-mx-0.5 cursor-pointer rounded px-0.5 text-destructive underline decoration-destructive decoration-wavy underline-offset-4 transition-colors hover:bg-[color-mix(in_srgb,var(--destructive)_12%,var(--card))]"
        >
          {body.slice(span.start, span.end)}
        </button>
        {isActive && (
          <span
            role="tooltip"
            data-testid="correction-popover"
            className="absolute top-full left-0 z-10 mt-1 w-64 rounded-lg border border-border bg-popover p-3 text-left shadow-lg"
          >
            <span className="mb-1 flex items-center gap-2">
              <CorrectionBadge type={c.type} />
            </span>
            <span className="mb-1 block text-sm">
              <span className="text-destructive line-through">{c.original}</span>
              {' → '}
              <span className="font-medium text-primary">{c.corrected}</span>
            </span>
            <span className="block text-xs text-muted-foreground">{c.explanation}</span>
          </span>
        )}
      </span>,
    );
    cursor = span.end;
  }
  if (cursor < body.length) {
    segments.push(<span key={`t-${cursor}`}>{body.slice(cursor)}</span>);
  }

  return <span>{segments}</span>;
}
