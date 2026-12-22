'use client';

import { BookOpen, Clock } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from '@/i18n';
import DifficultyLabel from '@/components/DifficultyLabel';
import type { Collection } from '@/lib/data-layer';
import type { WordCoverage } from '@/types';

interface CollectionCardProps {
  collection: Collection;
  coverage?: WordCoverage;
}

export default function CollectionCard({ collection, coverage }: CollectionCardProps) {
  const t = useTranslations('library.collectionCard');
  const progressPercent = Math.round(collection.avgProgress || 0);

  const formatLastRead = (dateStr: string): string => {
    const days = daysSince(dateStr);
    if (days === 0) return t('today');
    if (days === 1) return t('yesterday');
    if (days < 7) return t('daysAgo', { count: days });
    if (days < 30) return t('weeksAgo', { count: Math.floor(days / 7) });
    return t('monthsAgo', { count: Math.floor(days / 30) });
  };

  return (
    <Link
      href={`/collection/${collection.id}`}
      className="group flex flex-col overflow-hidden rounded-xl border border-border bg-card transition-all hover:border-border hover:shadow-lg"
    >
      {/* Cover Image */}
      <div className="relative aspect-[3/4] w-full overflow-hidden bg-muted">
        {collection.coverUrl ? (
          <img
            src={collection.coverUrl}
            alt={t('coverAlt', { title: collection.title })}
            className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
          />
        ) : (
          <div className="flex h-full w-full flex-col items-center justify-center p-4 text-center">
            <BookOpen className="mb-2 h-12 w-12 text-muted-foreground" strokeWidth={1.5} />
            <span className="text-sm font-medium text-muted-foreground">
              {collection.title.substring(0, 30)}
            </span>
          </div>
        )}

        {/* Progress overlay */}
        {progressPercent > 0 && (
          <div className="absolute right-0 bottom-0 left-0 border-t border-border bg-card p-3">
            <div className="flex items-center justify-between text-muted-foreground">
              <span className="text-xs font-medium">
                {t('percentComplete', { percent: progressPercent })}
              </span>
            </div>
            <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-muted">
              <div
                className="h-full rounded-full bg-primary transition-all"
                style={{ width: `${progressPercent}%` }}
              />
            </div>
          </div>
        )}
      </div>

      {/* Collection Info */}
      <div className="flex flex-1 flex-col p-4">
        <h3 className="line-clamp-2 text-base font-semibold text-foreground">{collection.title}</h3>
        {collection.author && (
          <p className="mt-1 truncate text-sm text-muted-foreground">{collection.author}</p>
        )}
        {(collection.complexity || coverage) && (
          <div className="mt-2">
            <DifficultyLabel complexity={collection.complexity} coverage={coverage} />
          </div>
        )}
        <div className="mt-auto flex items-center justify-between pt-3">
          <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
            <Clock className="h-3.5 w-3.5" />
            {collection.lastReadAt ? formatLastRead(collection.lastReadAt) : t('notStarted')}
          </span>
          {collection.lessonCount > 1 && (
            <span className="text-xs text-muted-foreground">
              {t('lessonCount', { count: collection.lessonCount })}
            </span>
          )}
        </div>
      </div>
    </Link>
  );
}

function daysSince(dateStr: string): number {
  const now = new Date();
  const date = new Date(dateStr);
  const diff = now.getTime() - date.getTime();
  return Math.floor(diff / (1000 * 60 * 60 * 24));
}
