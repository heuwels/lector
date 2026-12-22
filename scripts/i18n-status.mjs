#!/usr/bin/env node
// The translation status of each interface language (#592).
//
// A machine translation can ship before a person reviews it. This script
// counts, for each locale, the messages that it translates and the messages
// that a person reviewed. It writes the counts to two places:
//
// - src/i18n/review-status.json, which the Settings page reads.
// - The table between the i18n-status markers in README.md.
//
// A review is a record in src/i18n/reviewed/<locale>.json. The record holds a
// hash of the English message and of the translation. When either text
// changes, the hash no longer agrees, and the message counts as not reviewed.
//
// Usage:
//   node scripts/i18n-status.mjs                       Write the counts.
//   node scripts/i18n-status.mjs --check               Exit 1 when a file is out of date.
//   node scripts/i18n-status.mjs --review es settings.timezone billing
//                                                      Record a review of each message
//                                                      below the given key prefixes.

import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const MESSAGES = path.join(ROOT, 'src/i18n/messages');
const REVIEWED = path.join(ROOT, 'src/i18n/reviewed');
const STATUS_FILE = path.join(ROOT, 'src/i18n/review-status.json');
const README = path.join(ROOT, 'README.md');
const START = '<!-- i18n-status:start -->';
const END = '<!-- i18n-status:end -->';

/** The English name of each locale, for the README. */
const LOCALE_LABELS = { en: 'English', es: 'Spanish', lt: 'Lithuanian' };

function leaves(tree, prefix = '') {
  return Object.entries(tree).flatMap(([key, value]) =>
    typeof value === 'string' ? [[prefix + key, value]] : leaves(value, `${prefix}${key}.`),
  );
}

/** Each message of a locale, as a map of the full key to the text. */
export function readCatalogue(locale) {
  const dir = path.join(MESSAGES, locale);
  const entries = readdirSync(dir)
    .filter((name) => name.endsWith('.json'))
    .flatMap((name) =>
      leaves(JSON.parse(readFileSync(path.join(dir, name), 'utf8')), `${name.slice(0, -5)}.`),
    );
  return new Map(entries);
}

export function locales() {
  return readdirSync(MESSAGES, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort((a, b) => (a === 'en' ? -1 : b === 'en' ? 1 : a.localeCompare(b)));
}

export function reviewHash(english, translation) {
  return createHash('sha256').update(`${english}\u0000${translation}`).digest('hex').slice(0, 12);
}

function readReviews(locale) {
  const file = path.join(REVIEWED, `${locale}.json`);
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
}

/** The counts of each locale other than English. */
export function computeStatus() {
  const english = readCatalogue('en');
  const status = {};
  for (const locale of locales()) {
    if (locale === 'en') continue;
    const catalogue = readCatalogue(locale);
    const reviews = readReviews(locale);
    let translated = 0;
    let reviewed = 0;
    for (const [key, source] of english) {
      const text = catalogue.get(key);
      if (text === undefined) continue;
      translated += 1;
      if (reviews[key] === reviewHash(source, text)) reviewed += 1;
    }
    status[locale] = { total: english.size, translated, reviewed };
  }
  return status;
}

const number = (value) => value.toLocaleString('en-US');
const share = (part, total) => `${number(part)} (${Math.floor((part / total) * 100)}%)`;

export function renderTable(status, total = readCatalogue('en').size) {
  const rows = [
    ['Language', 'Messages', 'Translated', 'Reviewed by a person'],
    [`${LOCALE_LABELS.en ?? 'en'} (\`en\`)`, number(total), 'Source text', 'Source text'],
    ...Object.entries(status).map(([locale, counts]) => [
      `${LOCALE_LABELS[locale] ?? locale} (\`${locale}\`)`,
      number(counts.total),
      share(counts.translated, counts.total),
      share(counts.reviewed, counts.total),
    ]),
  ];
  // Pad each column as Prettier does, so a format of the README changes nothing.
  const widths = rows[0].map((_, column) => Math.max(...rows.map((row) => row[column].length)));
  const line = (cells) =>
    `| ${cells.map((cell, column) => cell.padEnd(widths[column])).join(' | ')} |`;
  const rule = `| ${widths.map((width) => '-'.repeat(width)).join(' | ')} |`;
  return [line(rows[0]), rule, ...rows.slice(1).map(line)].join('\n');
}

export function renderReadme(readme, table) {
  const start = readme.indexOf(START);
  const end = readme.indexOf(END);
  if (start === -1 || end === -1) throw new Error(`README.md has no ${START} … ${END} block`);
  return `${readme.slice(0, start + START.length)}\n\n${table}\n\n${readme.slice(end)}`;
}

export function renderStatusFile(status) {
  return `${JSON.stringify(status, null, 2)}\n`;
}

function review(locale, prefixes) {
  if (locale === 'en' || !locales().includes(locale)) throw new Error(`Unknown locale: ${locale}`);
  if (prefixes.length === 0) throw new Error('Name one or more key prefixes, for example billing');
  const english = readCatalogue('en');
  const catalogue = readCatalogue(locale);
  const reviews = readReviews(locale);
  const matches = (key) =>
    prefixes.some((prefix) => key === prefix || key.startsWith(`${prefix}.`));
  let count = 0;
  for (const [key, text] of catalogue) {
    if (!matches(key) || !english.has(key)) continue;
    reviews[key] = reviewHash(english.get(key), text);
    count += 1;
  }
  const sorted = Object.fromEntries(Object.entries(reviews).sort(([a], [b]) => a.localeCompare(b)));
  writeFileSync(path.join(REVIEWED, `${locale}.json`), `${JSON.stringify(sorted, null, 2)}\n`);
  console.log(`Recorded a review of ${count} ${locale} messages.`);
}

function main(args) {
  if (args[0] === '--review') review(args[1], args.slice(2));
  const status = computeStatus();
  const files = [
    [STATUS_FILE, renderStatusFile(status)],
    [README, renderReadme(readFileSync(README, 'utf8'), renderTable(status))],
  ];
  if (args[0] === '--check') {
    const stale = files.filter(([file, text]) => readFileSync(file, 'utf8') !== text);
    for (const [file] of stale) {
      console.error(`${path.relative(ROOT, file)} is out of date. Run: npm run i18n:status`);
    }
    process.exit(stale.length ? 1 : 0);
  }
  for (const [file, text] of files) writeFileSync(file, text);
  for (const [locale, counts] of Object.entries(status)) {
    console.log(
      `${locale}: ${counts.translated}/${counts.total} translated, ${counts.reviewed} reviewed`,
    );
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main(process.argv.slice(2));
}
