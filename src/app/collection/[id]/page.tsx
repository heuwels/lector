'use client';

import { useEffect, useMemo, useState, use } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { ArrowLeft, Pencil, Plus } from 'lucide-react';
import LessonFormModal from '@/components/LessonFormModal';
import { ReadingSweep } from '@/components/Loaders';
import {
  DndContext,
  closestCenter,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  arrayMove,
  verticalListSortingStrategy,
  sortableKeyboardCoordinates,
} from '@dnd-kit/sortable';
import {
  analyseCollection,
  getCollection,
  getCollectionCoverage,
  getLessonsForCollection,
  getLesson,
  addLessonToCollection,
  updateLesson,
  deleteCollection,
  deleteLesson,
  reorderLessons,
  updateCollection,
  getAllGroups,
  createGroup,
  retryTranscription,
  type Collection,
  type CollectionCoverage,
  type CollectionGroup,
  type LessonSummary,
} from '@/lib/data-layer';
import SortableLessonRow from '../components/SortableLessonRow';
import DifficultyPanel from '../components/DifficultyPanel';
import CollectionFormModal, { type CollectionFormData } from '../components/CollectionFormModal';
import { Button } from '@/components/ui/button';
import { toast } from 'sonner';
import { confirmDialog } from '@/lib/confirm';
import { useTranslations } from '@/i18n';
import { isLessonComplete } from '@/lib/lesson-progress';
import { isRatingInProgress } from '@/lib/text-complexity';

export default function CollectionPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const t = useTranslations('library.collection');
  const [collection, setCollection] = useState<Collection | null>(null);
  const [lessons, setLessons] = useState<LessonSummary[]>([]);
  const [coverage, setCoverage] = useState<CollectionCoverage | null>(null);
  const [groups, setGroups] = useState<CollectionGroup[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isAddOpen, setIsAddOpen] = useState(false);
  const [isEditOpen, setIsEditOpen] = useState(false);
  const [editingLessonId, setEditingLessonId] = useState<string | null>(null);
  const [editingInitial, setEditingInitial] = useState<{
    title: string;
    textContent: string;
  } | null>(null);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  // Keep the identity stable: the modal resets its fields whenever `initial`
  // changes, so a fresh object every render would discard what the user types.
  const editInitial = useMemo(
    () => (collection ? { title: collection.title, author: collection.author } : null),
    [collection],
  );

  useEffect(() => {
    async function load() {
      try {
        const [col, les, grps] = await Promise.all([
          getCollection(id),
          getLessonsForCollection(id),
          getAllGroups(),
        ]);
        if (!col) {
          router.push('/');
          return;
        }
        setCollection(col);
        setLessons(les);
        setGroups(grps);
      } catch (err) {
        console.error('Error loading collection:', err);
      } finally {
        setIsLoading(false);
      }
    }
    load();
  }, [id, router]);

  async function handleDelete() {
    const accepted = await confirmDialog({
      message: t('deleteConfirm'),
      confirmLabel: t('delete'),
    });
    if (!accepted) return;
    try {
      await deleteCollection(id);
      router.push('/');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('deleteFailed'));
    }
  }

  async function handleEditCollection(data: CollectionFormData) {
    try {
      await updateCollection(id, data, collection?.language);
      const updated = await getCollection(id, collection?.language);
      if (updated) setCollection(updated);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('updateFailed'));
      throw error;
    }
  }

  async function handleDeleteLesson(lessonId: string, title: string) {
    const accepted = await confirmDialog({
      message: t('deleteLessonConfirm', { title }),
      confirmLabel: t('delete'),
    });
    if (!accepted) return;
    try {
      await deleteLesson(lessonId);
      setLessons((prev) => prev.filter((l) => l.id !== lessonId));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('deleteLessonFailed'));
    }
  }

  async function refreshLessons() {
    const updated = await getLessonsForCollection(id);
    setLessons(updated);
  }

  // While an audio lesson is transcribing in the background (#185), poll the
  // list so the row flips to readable (or to a retryable error) on its own.
  const hasTranscribing = lessons.some(
    (l) => l.transcriptionStatus === 'pending' || l.transcriptionStatus === 'processing',
  );
  useEffect(() => {
    if (!hasTranscribing) return;
    const timer = setInterval(async () => {
      try {
        setLessons(await getLessonsForCollection(id));
      } catch {
        /* transient — next tick retries */
      }
    }, 4000);
    return () => clearInterval(timer);
  }, [hasTranscribing, id]);

  const hasRating = Boolean(collection?.complexity);
  const isLoaded = collection !== null;
  useEffect(() => {
    if (!isLoaded || hasRating) return;
    let cancelled = false;
    getCollectionCoverage(id)
      .then((next) => {
        if (!cancelled) setCoverage(next);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [id, isLoaded, hasRating, lessons]);

  const isRating = collection !== null && isRatingInProgress(collection);
  useEffect(() => {
    if (!isRating) return;
    const timer = setInterval(() => {
      getCollection(id)
        .then((next) => {
          if (next) setCollection(next);
        })
        .catch(() => {});
    }, 4000);
    return () => clearInterval(timer);
  }, [isRating, id]);

  async function handleAnalyse() {
    try {
      await analyseCollection(id);
      const updated = await getCollection(id);
      if (updated) setCollection(updated);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('analyseFailed'));
    }
  }

  async function handleRetryTranscription(lessonId: string) {
    try {
      await retryTranscription(lessonId);
      await refreshLessons();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('retryFailed'));
    }
  }

  async function handleAddLesson(data: { title: string; textContent: string }) {
    await addLessonToCollection(id, data);
    await refreshLessons();
    const updated = await getCollection(id);
    if (updated) setCollection(updated);
  }

  async function openEditLesson(lessonId: string) {
    const lesson = await getLesson(lessonId, collection?.language);
    if (!lesson) return;
    setEditingInitial({ title: lesson.title, textContent: lesson.textContent ?? '' });
    setEditingLessonId(lessonId);
  }

  async function handleEditLesson(data: { title: string; textContent: string }) {
    if (!editingLessonId) return;
    try {
      await updateLesson(editingLessonId, data, collection?.language);
      await refreshLessons();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('updateLessonFailed'));
      throw error;
    }
  }

  function handleLessonDragEnd(event: DragEndEvent) {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const previous = lessons;
    const oldIndex = previous.findIndex((l) => l.id === active.id);
    const newIndex = previous.findIndex((l) => l.id === over.id);
    if (oldIndex < 0 || newIndex < 0) return;
    const next = arrayMove(previous, oldIndex, newIndex);
    setLessons(next);
    void reorderLessons(
      id,
      next.map((l) => l.id),
    ).catch((error) => {
      setLessons(previous);
      toast.error(error instanceof Error ? error.message : t('reorderFailed'));
    });
  }

  async function handleGroupChange(value: string) {
    try {
      if (value === '__new__') {
        const name = prompt(t('newGroupPrompt'));
        if (!name?.trim()) return;
        const newId = await createGroup(name.trim());
        await updateCollection(id, { groupId: newId }, collection?.language);
        const [updatedCol, updatedGroups] = await Promise.all([
          getCollection(id, collection?.language),
          getAllGroups(),
        ]);
        if (updatedCol) setCollection(updatedCol);
        setGroups(updatedGroups);
      } else {
        const groupId = value === '' ? null : value;
        await updateCollection(id, { groupId }, collection?.language);
        const updatedCol = await getCollection(id, collection?.language);
        if (updatedCol) setCollection(updatedCol);
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('updateFailed'));
    }
  }

  function getContinueLesson(): LessonSummary | undefined {
    // Find first incomplete lesson
    return lessons.find((l) => l.progress_percentComplete < 95);
  }

  if (isLoading) {
    return (
      <main className="mx-auto max-w-4xl px-4 py-8 sm:px-6">
        <div className="flex h-64 items-center justify-center">
          <ReadingSweep label={t('loading')} />
        </div>
      </main>
    );
  }

  if (!collection) return null;

  const continueLesson = getContinueLesson();
  const completedCount = lessons.filter(isLessonComplete).length;

  return (
    <main className="mx-auto max-w-4xl px-4 py-8 sm:px-6">
      {/* Back link */}
      <Link
        href="/"
        className="mb-6 inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="h-4 w-4" />
        {t('back')}
      </Link>

      {/* Collection header */}
      <div className="mb-8">
        <div className="flex items-center gap-2">
          <h1 className="text-3xl font-bold text-foreground">{collection.title}</h1>
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={() => setIsEditOpen(true)}
            aria-label={t('editDetails')}
            data-testid="edit-collection"
          >
            <Pencil className="h-4 w-4" />
          </Button>
        </div>
        <p className="mt-1 text-muted-foreground">
          {completedCount > 0
            ? t('summaryWithCompleted', {
                author: collection.author,
                count: lessons.length,
                completed: completedCount,
              })
            : t('summary', { author: collection.author, count: lessons.length })}
        </p>

        {/* Group selector */}
        <div className="mt-3 flex items-center gap-2">
          <label htmlFor="group-select" className="text-sm text-muted-foreground">
            {t('groupLabel')}
          </label>
          <select
            id="group-select"
            value={collection.groupId || ''}
            onChange={(e) => handleGroupChange(e.target.value)}
            className="rounded-lg border border-input bg-background px-3 py-1.5 text-sm text-foreground focus:border-ring focus:ring-1 focus:ring-ring focus:outline-none"
            data-testid="group-select"
          >
            <option value="">{t('groupNone')}</option>
            {groups.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
            <option value="__new__">{t('newGroupOption')}</option>
          </select>
        </div>

        <DifficultyPanel
          collection={collection}
          coverage={coverage?.collection ?? null}
          onAnalyse={handleAnalyse}
        />

        <div className="mt-4 flex items-center gap-3">
          {continueLesson && (
            <Link
              href={`/read/${continueLesson.id}`}
              className="inline-flex items-center gap-2 rounded-lg bg-primary px-5 py-2.5 text-sm font-medium text-primary-foreground hover:bg-primary/90"
            >
              {t('continueReading')}
            </Link>
          )}
          <button
            onClick={handleDelete}
            className="rounded-lg px-4 py-2.5 text-sm text-destructive hover:bg-accent"
          >
            {t('delete')}
          </button>
        </div>
      </div>

      {/* Lesson list */}
      <div className="space-y-2">
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          onDragEnd={handleLessonDragEnd}
        >
          <SortableContext items={lessons.map((l) => l.id)} strategy={verticalListSortingStrategy}>
            {lessons.map((lesson, i) => (
              <SortableLessonRow
                key={lesson.id}
                lesson={lesson}
                index={i}
                coverage={hasRating ? undefined : coverage?.lessons[lesson.id]}
                onEdit={openEditLesson}
                onDelete={handleDeleteLesson}
                onRetryTranscription={handleRetryTranscription}
              />
            ))}
          </SortableContext>
        </DndContext>

        {/* Add lesson button */}
        <button
          onClick={() => setIsAddOpen(true)}
          data-testid="add-lesson"
          className="group flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-border bg-transparent px-5 py-4 text-sm font-medium text-muted-foreground transition-all hover:bg-accent hover:text-foreground"
        >
          <Plus className="h-4 w-4" />
          {t('addLesson')}
        </button>
      </div>

      <CollectionFormModal
        isOpen={isEditOpen}
        initial={editInitial}
        onClose={() => setIsEditOpen(false)}
        onSave={handleEditCollection}
      />
      <LessonFormModal
        isOpen={isAddOpen}
        mode="create"
        onClose={() => setIsAddOpen(false)}
        onSave={handleAddLesson}
      />
      <LessonFormModal
        isOpen={editingLessonId !== null}
        mode="edit"
        initial={editingInitial}
        onClose={() => {
          setEditingLessonId(null);
          setEditingInitial(null);
        }}
        onSave={handleEditLesson}
      />
    </main>
  );
}
