'use client';

import { useEffect, useState, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowRight, ChevronDown, Folder, Plus, Sparkles } from 'lucide-react';
import { ReadingSweep } from '@/components/Loaders';
import AddCollectionTile from './components/AddCollectionTile';
import EmptyState from './components/EmptyState';
import GroupMenu from './components/GroupMenu';
import SortableCollectionCard from './components/SortableCollectionCard';
import CollectionCard from '@/components/CollectionCard';
import ImportDropdown from '@/components/ImportDropdown';
import WebImportModal from '@/components/WebImportModal';
import YouTubeImportModal from '@/components/YouTubeImportModal';
import PasteImportModal from '@/components/PasteImportModal';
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
  rectSortingStrategy,
  sortableKeyboardCoordinates,
} from '@dnd-kit/sortable';
import {
  getActiveLanguage,
  getAllCollections,
  getAllGroups,
  getLibraryCoverage,
  getStarterStatus,
  createCollection,
  createGroup,
  updateGroup,
  deleteGroup,
  refreshCollections,
  reorderCollections,
  createStandaloneLesson,
  importEpub,
  importAudio,
  seedStarterContent,
  type Collection,
  type CollectionGroup,
} from '@/lib/data-layer';
import { Button } from '@/components/ui/button';
import PageHeader from '@/components/PageHeader';
import { getOnboardingSnapshot, type OnboardingSnapshot } from '@/lib/onboarding';
import { toast } from 'sonner';
import { confirmDialog } from '@/lib/confirm';
import { useTranslations } from '@/i18n';
import { isRatingInProgress } from '@/lib/text-complexity';
import type { WordCoverage } from '@/types';

export default function Home() {
  const router = useRouter();
  const t = useTranslations('library');
  const [collections, setCollections] = useState<Collection[]>([]);
  const [coverage, setCoverage] = useState<Record<string, WordCoverage>>({});
  const [groups, setGroups] = useState<CollectionGroup[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isImporting, setIsImporting] = useState(false);
  const [isWebImportOpen, setIsWebImportOpen] = useState(false);
  const [isYouTubeImportOpen, setIsYouTubeImportOpen] = useState(false);
  const [isPasteImportOpen, setIsPasteImportOpen] = useState(false);
  const [newGroupName, setNewGroupName] = useState('');
  const [isCreatingGroup, setIsCreatingGroup] = useState(false);
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(new Set());
  const [addingToGroupId, setAddingToGroupId] = useState<string | null>(null);
  // Group that the running (or about to run) import belongs to. Null imports
  // into Ungrouped.
  const [importGroupId, setImportGroupId] = useState<string | null>(null);
  // Destination chosen in the page-level Import menu. It stays selected between
  // imports, so several files can go into the same group.
  const [libraryDestinationId, setLibraryDestinationId] = useState<string | null>(null);
  const [newCollectionTitle, setNewCollectionTitle] = useState('');
  const [starterAvailable, setStarterAvailable] = useState(false);
  const [isAddingStarter, setIsAddingStarter] = useState(false);
  const [onboarding, setOnboarding] = useState<OnboardingSnapshot | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const audioInputRef = useRef<HTMLInputElement>(null);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  useEffect(() => {
    loadData();
  }, []);

  const unratedIds = collections
    .filter((c) => !c.complexity)
    .map((c) => c.id)
    .sort()
    .join(' ');
  useEffect(() => {
    if (!unratedIds) return;
    let cancelled = false;
    getLibraryCoverage()
      .then((next) => {
        if (!cancelled) setCoverage(next);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [unratedIds]);

  const hasRatingInProgress = collections.some(isRatingInProgress);
  useEffect(() => {
    if (!hasRatingInProgress) return;
    const timer = setInterval(() => {
      refreshCollections()
        .then(setCollections)
        .catch(() => {});
    }, 4000);
    return () => clearInterval(timer);
  }, [hasRatingInProgress]);

  // Restore collapsed-group state client-side (avoids SSR/hydration mismatch).
  useEffect(() => {
    try {
      const raw = localStorage.getItem('lector-collapsed-groups');
      if (raw) setCollapsedGroups(new Set(JSON.parse(raw) as string[]));
    } catch {
      // ignore malformed storage
    }
  }, []);

  function persistCollapsed(next: Set<string>) {
    try {
      localStorage.setItem('lector-collapsed-groups', JSON.stringify([...next]));
    } catch {
      // ignore storage failure
    }
    return next;
  }

  function toggleGroup(groupId: string) {
    setCollapsedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(groupId)) next.delete(groupId);
      else next.add(groupId);
      return persistCollapsed(next);
    });
  }

  function expandGroup(groupId: string) {
    setCollapsedGroups((prev) => {
      if (!prev.has(groupId)) return prev;
      const next = new Set(prev);
      next.delete(groupId);
      return persistCollapsed(next);
    });
  }

  async function loadData() {
    try {
      const [collectionsData, groupsData, onboardingData] = await Promise.all([
        getAllCollections(),
        getAllGroups(),
        getOnboardingSnapshot().catch(() => null),
      ]);

      setCollections(collectionsData);
      setGroups(groupsData);
      setOnboarding(onboardingData);

      // Empty-library CTA (#315): offer the starter pack to users who selected
      // this language before seeding existed. Seeded-once users (flag set)
      // don't get it re-offered after deleting the collection.
      if (collectionsData.length === 0) {
        const status = await getStarterStatus(getActiveLanguage());
        setStarterAvailable(status.available && !status.seeded);
      } else {
        setStarterAvailable(false);
      }
    } catch (error) {
      console.error('Error loading data:', error);
    } finally {
      setIsLoading(false);
    }
  }

  async function handleAddStarter() {
    setIsAddingStarter(true);
    try {
      const { seeded } = await seedStarterContent(getActiveLanguage());
      if (seeded) {
        setStarterAvailable(false);
        setCollections(await getAllCollections());
      }
    } finally {
      setIsAddingStarter(false);
    }
  }

  // Every import entry point goes through this factory so the target group is
  // recorded before a file picker or a modal opens. The page-level Import
  // button passes null, which keeps the new collection ungrouped.
  function importHandlers(groupId: string | null) {
    const begin = () => {
      setImportGroupId(groupId);
      // A collapsed group would hide the item that the import adds.
      if (groupId) expandGroup(groupId);
    };
    return {
      onFileImport: () => {
        begin();
        fileInputRef.current?.click();
      },
      onAudioImport: () => {
        begin();
        audioInputRef.current?.click();
      },
      onUrlImport: () => {
        begin();
        setIsWebImportOpen(true);
      },
      onYouTubeImport: () => {
        begin();
        setIsYouTubeImportOpen(true);
      },
      onPasteImport: () => {
        begin();
        setIsPasteImportOpen(true);
      },
    };
  }

  async function handleAudioFileChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;

    setIsImporting(true);
    try {
      const imported = await importAudio(file, undefined, importGroupId);
      setCollections(await getAllCollections());
      const minutes = imported.audioDurationMs
        ? Math.max(1, Math.round(imported.audioDurationMs / 60000))
        : null;
      // Transcription runs in the background; give a rough local-Whisper time
      // estimate (cost only matters on a hosted fallback, where it's cents).
      toast.success(
        minutes
          ? t('fileImport.audioUploadedWithDuration', { title: imported.title, minutes })
          : t('fileImport.audioUploaded', { title: imported.title }),
      );
    } catch (error) {
      console.error('Error importing audio:', error);
      toast.error(error instanceof Error ? error.message : t('fileImport.audioFailed'));
    } finally {
      setIsImporting(false);
      setImportGroupId(null);
      if (audioInputRef.current) {
        audioInputRef.current.value = '';
      }
    }
  }

  async function handleFileChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;

    const ext = file.name.toLowerCase().split('.').pop();

    setIsImporting(true);

    try {
      if (ext === 'epub') {
        // EPUB — parse server-side into collection of lessons
        await importEpub(file, importGroupId);
        // Reload collections to get the new one
        const updated = await getAllCollections();
        setCollections(updated);
      } else if (ext === 'md' || ext === 'markdown' || ext === 'txt') {
        // Text — create single-lesson collection
        const textContent = await file.text();
        const titleMatch = textContent.match(/^#\s+(.+)$/m);
        const title = titleMatch ? titleMatch[1].trim() : file.name.replace(/\.[^/.]+$/, '');

        await createStandaloneLesson({
          title,
          author: 'Unknown Author',
          textContent,
          groupId: importGroupId,
        });
        const updated = await getAllCollections();
        setCollections(updated);
      } else {
        toast.error(t('fileImport.unsupportedFile'));
      }
    } catch (error) {
      console.error('Error importing file:', error);
      toast.error(t('fileImport.failed'));
    } finally {
      setIsImporting(false);
      setImportGroupId(null);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  }

  async function handlePasteImportSave(article: {
    title: string;
    author: string;
    content: string;
  }) {
    await createStandaloneLesson({
      title: article.title,
      author: article.author,
      textContent: article.content,
      groupId: importGroupId,
    });
    const updated = await getAllCollections();
    setCollections(updated);
  }

  async function handleWebImportSave(article: { title: string; author: string; content: string }) {
    await createStandaloneLesson({
      title: article.title,
      author: article.author,
      textContent: article.content,
      groupId: importGroupId,
    });
    const updated = await getAllCollections();
    setCollections(updated);
  }

  async function handleCreateGroup() {
    if (!newGroupName.trim()) return;
    try {
      await createGroup(newGroupName.trim());
      setNewGroupName('');
      setIsCreatingGroup(false);
      const updated = await getAllGroups();
      setGroups(updated);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('groups.createFailed'));
    }
  }

  async function handleRenameGroup(id: string, currentName: string) {
    const name = prompt(t('groups.renamePrompt'), currentName);
    if (name === null || !name.trim() || name.trim() === currentName) return;
    try {
      await updateGroup(id, { name: name.trim() });
      const updated = await getAllGroups();
      setGroups(updated);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('groups.renameFailed'));
    }
  }

  async function handleDeleteGroup(id: string, name: string) {
    const accepted = await confirmDialog({
      message: t('groups.deleteConfirm', { name }),
      confirmLabel: t('groupMenu.delete'),
    });
    if (!accepted) return;
    try {
      await deleteGroup(id);
      const [updatedGroups, updatedCollections] = await Promise.all([
        getAllGroups(),
        getAllCollections(),
      ]);
      setGroups(updatedGroups);
      setCollections(updatedCollections);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('groups.deleteFailed'));
    }
  }

  async function handleAddCollectionToGroup(groupId: string) {
    const title = newCollectionTitle.trim();
    if (!title) return;
    await createCollection({ title, groupId });
    setNewCollectionTitle('');
    setAddingToGroupId(null);
    const updated = await getAllCollections();
    setCollections(updated);
  }

  // Reorder collections within a single group. The library buckets `collections`
  // by groupId in array order, so we splice the reordered bucket back into the
  // members' original slots and persist the new order optimistically.
  function handleCollectionDragEnd(groupId: string, event: DragEndEvent) {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const previous = collections;
    const bucket = previous.filter((c) => c.groupId === groupId);
    const oldIndex = bucket.findIndex((c) => c.id === active.id);
    const newIndex = bucket.findIndex((c) => c.id === over.id);
    if (oldIndex < 0 || newIndex < 0) return;
    const newBucket = arrayMove(bucket, oldIndex, newIndex);
    let bucketIndex = 0;
    setCollections(previous.map((c) => (c.groupId === groupId ? newBucket[bucketIndex++] : c)));
    void reorderCollections(newBucket.map((c) => c.id)).catch((error) => {
      setCollections(previous);
      toast.error(error instanceof Error ? error.message : t('groups.reorderFailed'));
    });
  }

  // Group collections by groupId
  const groupedCollections = new Map<string, Collection[]>();
  const ungrouped: Collection[] = [];

  for (const c of collections) {
    if (c.groupId) {
      const list = groupedCollections.get(c.groupId) || [];
      list.push(c);
      groupedCollections.set(c.groupId, list);
    } else {
      ungrouped.push(c);
    }
  }

  // Groups are language-agnostic, but `collections` here is already scoped to the
  // active language. Show a group when it has a collection in this language, or
  // when it has no collections at all (a brand-new/emptied group — kept visible
  // so it can be populated). Hide groups whose collections all belong to other
  // languages. `collectionCount` is the group's total across all languages.
  const visibleGroups = groups.filter(
    (g) => (groupedCollections.get(g.id)?.length ?? 0) > 0 || (g.collectionCount ?? 0) === 0,
  );

  const hasGroups = visibleGroups.length > 0;

  // A deleted group, or one whose collections all moved to another language,
  // must not stay selected as the import destination.
  const libraryDestination = visibleGroups.some((g) => g.id === libraryDestinationId)
    ? libraryDestinationId
    : null;
  const libraryImportHandlers = importHandlers(libraryDestination);

  return (
    <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6 lg:px-8">
      <PageHeader title={t('title')}>
        <div className="flex items-center space-x-2">
          {isCreatingGroup ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleCreateGroup();
              }}
              className="flex items-center gap-2"
            >
              <input
                type="text"
                value={newGroupName}
                onChange={(e) => setNewGroupName(e.target.value)}
                placeholder={t('groups.namePlaceholder')}
                autoFocus
                data-testid="new-group-input"
                className="rounded-lg border border-input bg-background px-3 py-1.5 text-sm text-foreground placeholder:text-muted-foreground focus:border-ring focus:ring-1 focus:ring-ring focus:outline-none"
              />
              <Button type="submit" data-testid="new-group-submit">
                {t('groups.add')}
              </Button>
              <Button
                type="button"
                variant="destructive"
                onClick={() => {
                  setIsCreatingGroup(false);
                  setNewGroupName('');
                }}
              >
                {t('actions.cancel')}
              </Button>
            </form>
          ) : (
            <Button onClick={() => setIsCreatingGroup(true)} data-testid="new-group-btn">
              <Folder size="16" />
              {t('groups.new')}
            </Button>
          )}

          <ImportDropdown
            {...libraryImportHandlers}
            disabled={isImporting}
            isImporting={isImporting && importGroupId === libraryDestination}
            testId="library-import"
            destinations={visibleGroups.map((g) => ({ id: g.id, name: g.name }))}
            destinationId={libraryDestination}
            onDestinationChange={setLibraryDestinationId}
          />
          <input
            ref={fileInputRef}
            type="file"
            accept=".epub,.md,.markdown,.txt"
            onChange={handleFileChange}
            data-testid="document-file-input"
            className="hidden"
          />
          <input
            ref={audioInputRef}
            type="file"
            accept="audio/*,.mp3,.m4a,.m4b,.mp4,.wav,.ogg,.oga,.opus,.flac,.aac,.webm"
            onChange={handleAudioFileChange}
            data-testid="audio-file-input"
            className="hidden"
          />
        </div>
      </PageHeader>
      {onboarding?.progress?.status === 'in_progress' && (
        <section
          aria-labelledby="resume-guide-heading"
          data-testid="onboarding-resume"
          className="mb-6 flex flex-col gap-4 rounded-2xl border border-[var(--gold-lip)] bg-[var(--gold-soft)] p-5 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-card text-[var(--gold-strong)]">
              <Sparkles className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <h2 id="resume-guide-heading" className="font-bold text-foreground">
                {t('onboarding.heading')}
              </h2>
              <p className="mt-1 text-sm text-muted-foreground">
                {onboarding.progress.currentStep === 'practice'
                  ? t('onboarding.practiceReady')
                  : onboarding.progress.recommendedLessonTitle
                    ? t('onboarding.resumeLesson', {
                        title: onboarding.progress.recommendedLessonTitle,
                      })
                    : t('onboarding.resumeStarterLesson')}
              </p>
            </div>
          </div>
          <Button
            type="button"
            onClick={() =>
              router.push(
                onboarding.progress?.currentStep === 'practice'
                  ? '/practice?onboarding=1'
                  : `/read/${onboarding.progress?.recommendedLessonId}?onboarding=1`,
              )
            }
            disabled={
              onboarding.progress.currentStep !== 'practice' &&
              !onboarding.progress.recommendedLessonId
            }
            className="self-start sm:self-auto"
          >
            {t('onboarding.resume')}
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Button>
        </section>
      )}
      {isLoading ? (
        <div className="flex h-64 items-center justify-center">
          <ReadingSweep label={t('loading')} />
        </div>
      ) : (
        <section>
          <WebImportModal
            isOpen={isWebImportOpen}
            onClose={() => {
              setIsWebImportOpen(false);
              setImportGroupId(null);
            }}
            onSave={handleWebImportSave}
          />
          <YouTubeImportModal
            isOpen={isYouTubeImportOpen}
            groupId={importGroupId}
            onClose={() => {
              setIsYouTubeImportOpen(false);
              setImportGroupId(null);
            }}
            onImported={({ lessonId }) => {
              setIsYouTubeImportOpen(false);
              setImportGroupId(null);
              router.push(`/read/${lessonId}`);
            }}
          />
          <PasteImportModal
            isOpen={isPasteImportOpen}
            onClose={() => {
              setIsPasteImportOpen(false);
              setImportGroupId(null);
            }}
            onSave={handlePasteImportSave}
          />

          {collections.length > 0 || hasGroups ? (
            <div className="space-y-10">
              {/* Grouped sections */}
              {visibleGroups.map((group) => {
                const items = groupedCollections.get(group.id) || [];
                const isCollapsed = collapsedGroups.has(group.id);
                return (
                  <div key={group.id} data-testid={`group-${group.id}`} className="panel p-5">
                    <div className="mb-4 flex items-center gap-3">
                      <button
                        onClick={() => toggleGroup(group.id)}
                        aria-expanded={!isCollapsed}
                        aria-label={
                          isCollapsed
                            ? t('groups.expand', { name: group.name })
                            : t('groups.collapse', { name: group.name })
                        }
                        data-testid={`group-toggle-${group.id}`}
                        className="-ml-1 flex items-center gap-2 rounded-lg px-1 py-0.5 text-left hover:bg-accent"
                      >
                        <ChevronDown
                          className={`h-4 w-4 text-muted-foreground transition-transform ${isCollapsed ? '-rotate-90' : ''}`}
                        />
                        <h3 className="text-lg font-semibold text-foreground">{group.name}</h3>
                      </button>
                      <span className="text-sm text-muted-foreground">
                        {t('groups.itemCount', { count: items.length })}
                      </span>
                      <div className="flex-1" />
                      <ImportDropdown
                        {...importHandlers(group.id)}
                        size="sm"
                        variant="outline"
                        disabled={isImporting}
                        isImporting={isImporting && importGroupId === group.id}
                        testId={`group-import-${group.id}`}
                        minimalOnMobile
                      />
                      <GroupMenu
                        onRename={() => handleRenameGroup(group.id, group.name)}
                        onDelete={() => handleDeleteGroup(group.id, group.name)}
                      />
                    </div>
                    {!isCollapsed && (
                      <DndContext
                        sensors={sensors}
                        collisionDetection={closestCenter}
                        onDragEnd={(e) => handleCollectionDragEnd(group.id, e)}
                      >
                        <div className="grid gap-6 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
                          <SortableContext
                            items={items.map((c) => c.id)}
                            strategy={rectSortingStrategy}
                          >
                            {items.map((collection) => (
                              <SortableCollectionCard
                                key={collection.id}
                                collection={collection}
                                coverage={coverage[collection.id]}
                              />
                            ))}
                          </SortableContext>
                          {addingToGroupId === group.id ? (
                            <AddCollectionTile
                              value={newCollectionTitle}
                              onChange={setNewCollectionTitle}
                              onSubmit={() => handleAddCollectionToGroup(group.id)}
                              onCancel={() => {
                                setAddingToGroupId(null);
                                setNewCollectionTitle('');
                              }}
                            />
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                setAddingToGroupId(group.id);
                                setNewCollectionTitle('');
                              }}
                              data-testid={`add-collection-${group.id}`}
                              className="group flex min-h-[14rem] flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-border text-muted-foreground transition-all hover:bg-accent hover:text-foreground"
                            >
                              <Plus className="h-8 w-8" strokeWidth={1.5} />
                              <span className="text-sm font-medium">
                                {t('groups.newCollection')}
                              </span>
                            </button>
                          )}
                        </div>
                      </DndContext>
                    )}
                  </div>
                );
              })}

              {/* Ungrouped */}
              {ungrouped.length > 0 && (
                <div data-testid="ungrouped-section" className="panel p-5">
                  {hasGroups && (
                    <h3 className="mb-4 text-lg font-semibold text-foreground">
                      {t('groups.ungrouped')}
                    </h3>
                  )}
                  <div className="grid gap-6 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
                    {ungrouped.map((collection) => (
                      <CollectionCard
                        key={collection.id}
                        collection={collection}
                        coverage={coverage[collection.id]}
                      />
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <EmptyState
              onImport={libraryImportHandlers.onFileImport}
              onAddStarter={starterAvailable ? handleAddStarter : undefined}
              isAddingStarter={isAddingStarter}
            />
          )}
        </section>
      )}
    </main>
  );
}
