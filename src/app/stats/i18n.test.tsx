import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement } from 'react';
import { describe, expect, it } from 'vitest';
import ActivityHeatmap from '@/components/ActivityHeatmap';
import DomainFluencyRadar from '@/components/DomainFluencyRadar';
import CustomTooltip from '@/components/VocabGrowthChart/components/CustomTooltip';
import I18nProvider from '@/i18n/provider';
import { getTranslator } from '@/i18n/translator';
import type { FluencyStats } from '@/lib/data-layer';
import {
  FluencyBadge,
  RangeSelector,
  SentenceMastery,
  StatCard,
  WordStateBreakdown,
} from './components';

// The text of the stats area in English, as the screen shows it (#591). Each
// assertion holds the text that the screen showed before the move to the
// message catalogue.

function render(element: ReactElement): string {
  return renderToStaticMarkup(<I18nProvider>{element}</I18nProvider>);
}

/** The text of the markup, without the tags and without the comments of React. */
function text(html: string): string {
  return html
    .replace(/<!--.*?-->/g, '')
    .replace(/<[^>]+>/g, '|')
    .replace(/\|+/g, '|');
}

const fluency: FluencyStats = {
  totalKnownWords: 1234,
  totalLearning: 56,
  totalNew: 7,
  byState: { new: 7, level1: 10, level2: 20, level3: 20, level4: 6, known: 1234, ignored: 3 },
  estimatedLevel: { code: 'A2', label: 'Elementary', min: 1000, max: 2000 },
  nextLevel: { code: 'B1', label: 'Intermediate' },
  progressToNextLevel: 23,
  wordsToNextLevel: 1766,
  weeklyGrowth: { thisWeek: 12, lastWeek: 9, delta: 3 },
  byDomain: [],
  pending: 0,
};

describe('stats messages', () => {
  it('uses the plural rules for the words that wait for a classification', () => {
    const t = getTranslator('stats.domains');
    expect(t('pending', { count: 1 })).toBe('1 word pending classification');
    expect(t('pending', { count: 12 })).toBe('12 words pending classification');
    expect(t('pending', { count: 1234 })).toBe('1,234 words pending classification');
  });

  it('uses the plural rules in the tooltip of the radar', () => {
    const t = getTranslator('stats.domains');
    expect(t('tooltip', { band: 'Strong', count: 1 })).toBe('Strong · 1 known word');
    expect(t('tooltip', { band: 'Expert', count: 2345 })).toBe('Expert · 2,345 known words');
    expect(t('bandCount', { band: 'Novice', count: 2345 })).toBe('Novice · 2,345');
  });

  it('selects the totals of the heatmap by the unit', () => {
    const t = getTranslator('stats.heatmap');
    expect(t('total', { unit: 'actions', count: 4321 })).toBe('4,321 actions in the last year');
    expect(t('total', { unit: 'lookups', count: 0 })).toBe('0 lookups in the last year');
    expect(t('dayTotal', { unit: 'actions', count: 1500 })).toBe('1,500 actions');
    expect(t('dayTotal', { unit: 'lookups', count: 3 })).toBe('3 lookups');
    expect(t('minutes', { count: 45 })).toBe('45 min');
  });

  it('keeps the streak text and does not group its number', () => {
    const t = getTranslator('stats.page');
    expect(t('streakDays', { count: 1 })).toBe('1 days');
    expect(t('longestStreak', { count: 1200 })).toBe('Longest: 1200 days');
  });

  it('groups the totals of the sentence mastery, and not the due count', () => {
    const t = getTranslator('stats.sentenceMastery');
    expect(t('mastered', { mastered: 1500, total: 3500 })).toBe('1,500 / 3,500 mastered');
    expect(t('overall', { percentage: (42.857).toFixed(1) })).toBe('42.9% overall');
    expect(t('due', { count: 1200 })).toBe('1200 due for review');
  });
});

describe('stats components in English', () => {
  it('renders the fluency block', () => {
    const html = text(render(<FluencyBadge fluency={fluency} />));
    expect(html).toContain('|A2 — Elementary|');
    expect(html).toContain('|Estimated CEFR Level|');
    expect(html).toContain('|3 vs last week|');
    expect(html).toContain('|Progress to B1|23%|');
    expect(html).toContain('|1,000|1,766 words to B1|2,000|');
    expect(html).toContain('|1,234|Known|56|Learning|');
  });

  it('renders the fluency block at the top level and in a week with no change', () => {
    const html = text(
      render(
        <FluencyBadge
          fluency={{
            ...fluency,
            nextLevel: null,
            wordsToNextLevel: null,
            weeklyGrowth: { thisWeek: 4, lastWeek: 4, delta: 0 },
          }}
        />,
      ),
    );
    expect(html).toContain('|4 this week (same as last)|');
    expect(html).toContain('|Top level reached|');
    expect(html).not.toContain('words to');
  });

  it('renders the range control, a stat card and the word states', () => {
    expect(text(render(<RangeSelector value={365} onChange={() => {}} />))).toBe(
      '|30d|90d|1y|All|',
    );
    expect(text(render(<StatCard label="Words Known" value={12345} />))).toContain(
      '|Words Known|12,345|',
    );
    const states = text(render(<WordStateBreakdown byState={fluency.byState} />));
    expect(states).not.toContain('|New|');
    expect(states).toContain('|Words by State|Known|1,234 (95.4%)|');
    for (const label of ['Level 4', 'Level 3', 'Level 2', 'Level 1', 'Ignored']) {
      expect(states).toContain(`|${label}|`);
    }
  });

  it('renders the sentence mastery with the names of the collections', () => {
    const html = text(
      render(
        <SentenceMastery
          collectionCounts={
            {
              top500: { total: 500, due: 3, mastered: 250 },
              top1000: { total: 1000, due: 0, mastered: 1000 },
              top2000: { total: 0, due: 0, mastered: 0 },
              mined: { total: 10, due: 0, mastered: 1 },
              random: { total: 4, due: 0, mastered: 0 },
              other: { total: 2, due: 0, mastered: 0 },
            } as never
          }
        />,
      ),
    );
    expect(html).toContain('|Sentence Mastery|82.5% overall|1,251 / 1,516 mastered|');
    expect(html).toContain('|Top 500|250 / 500 (50%)|3 due for review|');
    expect(html).toContain('|Top 1000|1000 / 1000 (100%)|');
    expect(html).not.toContain('Top 2000');
    expect(html).toContain('|Mined|');
    expect(html).toContain('|Random|');
    // A collection with no name in the catalogue shows its id.
    expect(html).toContain('|other|');
  });

  it('renders the empty states of the radar', () => {
    const waiting = text(render(<DomainFluencyRadar byDomain={[]} pending={1} />));
    expect(waiting).toContain('|Areas of Fluency|Where your vocabulary is strongest|');
    expect(waiting).toContain('|1 word pending classification|');
    expect(waiting).toContain(
      '|No areas mapped yet|Your known words are still being sorted into topic areas — check back shortly.|',
    );
    const idle = text(render(<DomainFluencyRadar byDomain={[]} pending={0} />));
    expect(idle).not.toContain('pending classification');
    expect(idle).toContain('|Read and learn words to see which topics you’re strongest in.|');
  });

  it('renders the heatmap with the English month and day names', () => {
    const html = text(
      render(
        <ActivityHeatmap
          unit="actions"
          endDate="2026-06-14"
          data={[
            { date: '2026-06-13', count: 1000 },
            { date: '2026-06-14', count: 2001 },
          ]}
        />,
      ),
    );
    expect(html).toContain('|Activity|3,001 actions in the last year|');
    expect(html).toContain('|Jun|Jul|Aug|Sep|Oct|Nov|Dec|Jan|Feb|Mar|Apr|May|Jun|');
    expect(html).toContain('|Sun|Mon|Tue|Wed|Thu|Fri|Sat|');
    expect(html).toContain('|Less|');
    expect(html).toContain('|More|');
    expect(html).toContain('|Active days: |2|Avg per active day: |1,501|');
  });

  it('renders a row of the growth tooltip', () => {
    const html = text(
      render(
        <CustomTooltip
          active
          label="Jun 14"
          payload={[
            { dataKey: 'total', value: 1290, color: '#000' },
            { dataKey: 'known', value: 1234, color: '#000' },
            { dataKey: 'learning', value: 56, color: '#000' },
          ]}
        />,
      ),
    );
    expect(html).toBe('|Jun 14|Total: |1,290|Known: |1,234|Learning: |56|');
  });
});
