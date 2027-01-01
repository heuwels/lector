'use client';

import { ChevronDown, Crosshair, Minus, MoreVertical, Pause, Play, Plus } from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Kbd } from '@/components/ui/kbd';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { useTranslations } from '@/i18n';
import {
  MAX_STOP_AFTER,
  MIN_STOP_AFTER,
  clampStopAfter,
  type FollowPrefs,
} from '@/lib/transcript-follow';

interface TranscriptControlsProps {
  prefs: FollowPrefs;
  onPrefChange: <K extends keyof FollowPrefs>(key: K, value: FollowPrefs[K]) => void;
  playing: boolean;
  isFollowing: boolean;
  ready: boolean;
  onToggle: () => void;
  onResync: () => void;
  videoVisible: boolean;
  onToggleVideo: () => void;
}

/**
 * The transport under an embedded YouTube video (#827). One row that never
 * wraps: play/pause, the resync button when the learner has scrolled away, and
 * the video toggle. The follow mode and its sentence count live behind the menu
 * — they are set once and rarely touched, and a phone cannot fit their labels.
 */
export default function TranscriptControls({
  prefs,
  onPrefChange,
  playing,
  isFollowing,
  ready,
  onToggle,
  onResync,
  videoVisible,
  onToggleVideo,
}: TranscriptControlsProps) {
  const t = useTranslations('reader.youtube');
  const iconButton =
    'flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40';

  return (
    <div
      data-testid="transcript-controls"
      className="mt-1.5 flex items-center gap-1 rounded-lg border border-border bg-card px-1 py-0.5"
    >
      <button
        type="button"
        onClick={onToggle}
        disabled={!ready}
        title={playing ? t('pause') : t('play')}
        aria-label={playing ? t('pause') : t('play')}
        data-testid="yt-play-pause"
        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground transition-colors hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-40"
      >
        {playing ? <Pause className="h-3.5 w-3.5" /> : <Play className="ml-0.5 h-3.5 w-3.5" />}
      </button>

      {!isFollowing && (
        <TooltipProvider>
          <Tooltip>
            <TooltipTrigger
              data-testid="yt-resync"
              onClick={onResync}
              aria-label={t('resync')}
              className={`${iconButton} text-[var(--clay)]`}
            >
              <Crosshair className="h-4 w-4" />
            </TooltipTrigger>
            <TooltipContent className="flex items-center gap-1.5">
              {t('resync')}
              <Kbd>s</Kbd>
            </TooltipContent>
          </Tooltip>
        </TooltipProvider>
      )}

      <DropdownMenu>
        <DropdownMenuTrigger
          data-testid="yt-follow-menu"
          title={t('controls')}
          aria-label={t('controls')}
          className={iconButton}
        >
          <MoreVertical className="h-4 w-4" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-56">
          <DropdownMenuGroup>
            <DropdownMenuLabel>{t('follow')}</DropdownMenuLabel>
            <DropdownMenuRadioGroup
              value={prefs.mode}
              onValueChange={(value) =>
                onPrefChange('mode', value === 'sentence' ? 'sentence' : 'continuous')
              }
            >
              <DropdownMenuRadioItem value="continuous" data-testid="yt-mode-continuous">
                {t('mode.continuous')}
              </DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="sentence" data-testid="yt-mode-sentence">
                {t('mode.sentence')}
              </DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>
          </DropdownMenuGroup>
          {prefs.mode === 'sentence' && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuGroup>
                <DropdownMenuLabel>{t('stopAfter')}</DropdownMenuLabel>
                <div className="flex items-center gap-1 px-1 pb-1">
                  <button
                    type="button"
                    onClick={() => onPrefChange('stopAfter', clampStopAfter(prefs.stopAfter - 1))}
                    disabled={prefs.stopAfter <= MIN_STOP_AFTER}
                    aria-label={t('stopAfterFewer')}
                    data-testid="yt-stop-after-decrement"
                    className={iconButton}
                  >
                    <Minus className="h-3.5 w-3.5" />
                  </button>
                  <Input
                    type="number"
                    inputMode="numeric"
                    min={MIN_STOP_AFTER}
                    max={MAX_STOP_AFTER}
                    value={prefs.stopAfter}
                    onChange={(event) =>
                      onPrefChange('stopAfter', clampStopAfter(event.target.valueAsNumber))
                    }
                    aria-label={t('stopAfter')}
                    data-testid="yt-stop-after"
                    // The +/- buttons are the control; the browser's own spinners are not.
                    className="h-8 w-12 shrink-0 [appearance:textfield] px-1 text-center [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                  />
                  <button
                    type="button"
                    onClick={() => onPrefChange('stopAfter', clampStopAfter(prefs.stopAfter + 1))}
                    disabled={prefs.stopAfter >= MAX_STOP_AFTER}
                    aria-label={t('stopAfterMore')}
                    data-testid="yt-stop-after-increment"
                    className={iconButton}
                  >
                    <Plus className="h-3.5 w-3.5" />
                  </button>
                </div>
              </DropdownMenuGroup>
            </>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuCheckboxItem
            checked={prefs.pauseOnLookup}
            onCheckedChange={(checked) => onPrefChange('pauseOnLookup', checked === true)}
            data-testid="yt-pause-on-lookup"
          >
            {t('pauseOnLookup')}
          </DropdownMenuCheckboxItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <div className="ml-auto flex shrink-0 items-center gap-1 pr-0.5 text-xs text-muted-foreground">
        <span
          className="hidden items-center gap-1 lg:flex"
          title={t('shortcut')}
          aria-label={t('shortcut')}
        >
          <Kbd>space</Kbd>
          <Kbd>s</Kbd>
        </span>
        <button
          type="button"
          onClick={onToggleVideo}
          title={videoVisible ? t('hideVideo') : t('showVideo')}
          aria-label={videoVisible ? t('hideVideo') : t('showVideo')}
          aria-expanded={videoVisible}
          data-testid="yt-toggle-video"
          className={iconButton}
        >
          <ChevronDown
            className={`h-4 w-4 transition-transform ${videoVisible ? '' : '-rotate-90'}`}
          />
        </button>
      </div>
    </div>
  );
}
