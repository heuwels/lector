import { randomUUID } from 'crypto';
import { db } from '../db';
import { buildSegmentWords, countWords } from './html-to-markdown';
import { getLanguageConfig, normalizeText, type LanguageCode } from './languages';
import { queueComplexity } from './complexity-queue';
import { entitlements, type LimitVerdict } from './entitlements';
import { collectionMetadataBytes, lessonTextBytes } from './storage-limits';

export interface StandaloneLessonInput {
  title: string;
  author: string;
  textContent: string;
}

export type StandaloneLessonResult =
  | { verdict: { allowed: true }; collectionId: string; lessonId: string; wordCount: number }
  | { verdict: Exclude<LimitVerdict, { allowed: true }> };

/**
 * One collection that holds one text lesson: the shape the paste import in the
 * app builds. The collection and the lesson pass the plan limits together, so
 * a rejected lesson leaves no empty collection behind.
 */
export function createStandaloneTextLesson(
  userId: string,
  lang: LanguageCode,
  input: StandaloneLessonInput,
): StandaloneLessonResult {
  const pack = getLanguageConfig(lang);
  const title = normalizeText(input.title);
  const author = normalizeText(input.author);
  const textContent = normalizeText(input.textContent);
  const textBytes = lessonTextBytes(textContent, title);
  const wordCount = countWords(textContent, pack);
  const collectionId = randomUUID();
  const lessonId = randomUUID();
  const now = new Date().toISOString();

  const verdict = entitlements.reserveCount(
    userId,
    [
      { metric: 'maxCollections' },
      { metric: 'maxLessons' },
      {
        metric: 'maxCollectionMetadataBytes',
        requested: collectionMetadataBytes({ title, author }),
      },
      { metric: 'maxLessonTextBytes', requested: textBytes },
      { metric: 'maxLessonTextBytesTotal', requested: textBytes },
    ],
    () => {
      db.prepare(
        `INSERT INTO collections (id, title, author, coverUrl, groupId, language, createdAt, lastReadAt, userId)
         VALUES (?, ?, ?, NULL, NULL, ?, ?, ?, ?)`,
      ).run(collectionId, title, author, lang, now, now, userId);
      db.prepare(
        `INSERT INTO lessons (id, collectionId, title, sortOrder, textContent, wordCount, segmentWords, language, createdAt, lastReadAt, userId)
         VALUES (?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        lessonId,
        collectionId,
        title,
        textContent,
        wordCount,
        buildSegmentWords(textContent, pack),
        lang,
        now,
        now,
        userId,
      );
    },
  );
  if (!verdict.allowed) return { verdict };
  queueComplexity(userId, collectionId);
  return { verdict, collectionId, lessonId, wordCount };
}
