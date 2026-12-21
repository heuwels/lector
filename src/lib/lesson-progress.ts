/** Reading progress at which a lesson counts as complete. The API uses the same value. */
export const COMPLETE_PERCENT = 95;

export function isLessonComplete(lesson: {
  completedAt?: string | null;
  progress_percentComplete: number;
}): boolean {
  return !!lesson.completedAt || Math.round(lesson.progress_percentComplete) >= COMPLETE_PERCENT;
}
