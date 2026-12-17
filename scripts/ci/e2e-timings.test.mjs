import { describe, expect, it } from 'vitest';
import { renderTimings, specTimings } from './e2e-timings.mjs';

const report = {
  suites: [
    {
      file: 'fast.spec.ts',
      specs: [{ tests: [{ results: [{ duration: 500 }] }] }],
    },
    {
      file: 'slow.spec.ts',
      suites: [
        {
          specs: [
            // A retry adds a second result. Both count toward the time.
            { tests: [{ results: [{ duration: 2000 }, { duration: 1000 }] }] },
            { tests: [{ results: [{ duration: 250 }] }] },
          ],
        },
      ],
    },
  ],
};

describe('e2e-timings', () => {
  it('sums each spec file and puts the slowest first', () => {
    expect(specTimings(report)).toEqual([
      { file: 'slow.spec.ts', ms: 3250, tests: 2 },
      { file: 'fast.spec.ts', ms: 500, tests: 1 },
    ]);
  });

  it('renders a Markdown table with the totals', () => {
    const out = renderTimings(specTimings(report));
    expect(out).toContain('2 specs, 3 tests, 3.8 s');
    expect(out).toContain('| `slow.spec.ts` | 2 | 3.3 |');
  });

  it('accepts an empty report', () => {
    expect(specTimings({})).toEqual([]);
  });
});
