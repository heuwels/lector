#!/usr/bin/env node
// Print the time of each spec file from a Playwright JSON result file, as a
// Markdown table with the slowest spec first. CI appends the output to the job
// summary, so the slow specs are visible without a download of the report.
//
// Usage: node scripts/ci/e2e-timings.mjs <results.json>
import { readFileSync, existsSync } from 'node:fs';

/** Sum the duration and the test count of each spec file. */
export function specTimings(report) {
  const totals = new Map();
  const visit = (suite, file) => {
    const specFile = suite.file ?? file;
    for (const spec of suite.specs ?? []) {
      const entry = totals.get(specFile) ?? { file: specFile, ms: 0, tests: 0 };
      for (const test of spec.tests ?? []) {
        entry.tests += 1;
        for (const result of test.results ?? []) entry.ms += result.duration ?? 0;
      }
      totals.set(specFile, entry);
    }
    for (const child of suite.suites ?? []) visit(child, specFile);
  };
  for (const suite of report.suites ?? []) visit(suite, suite.file);
  return [...totals.values()].sort((a, b) => b.ms - a.ms);
}

export function renderTimings(rows) {
  const seconds = (ms) => (ms / 1000).toFixed(1);
  const total = rows.reduce((sum, row) => sum + row.ms, 0);
  const tests = rows.reduce((sum, row) => sum + row.tests, 0);
  const lines = [
    `### e2e spec timings: ${rows.length} specs, ${tests} tests, ${seconds(total)} s`,
    '',
    '| Spec | Tests | Seconds |',
    '|---|---:|---:|',
    ...rows.map((row) => `| \`${row.file}\` | ${row.tests} | ${seconds(row.ms)} |`),
  ];
  return lines.join('\n') + '\n';
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const path = process.argv[2];
  if (!path || !existsSync(path)) {
    // A run that stops before the tests start writes no result file.
    console.log('### e2e spec timings: no result file');
    process.exit(0);
  }
  process.stdout.write(renderTimings(specTimings(JSON.parse(readFileSync(path, 'utf8')))));
}
