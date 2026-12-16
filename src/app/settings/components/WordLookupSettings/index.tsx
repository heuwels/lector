'use client';

import { Button } from '@/components/ui/button';
import type { WordPanelStyle } from '@/lib/word-panel-style';
import { useWordPanelStyle } from '@/utils/hooks';
import { writeWordPanelStyle } from '@/utils/storage';

const OPTIONS: { value: WordPanelStyle; label: string; hint: string }[] = [
  {
    value: 'popup',
    label: 'Popup',
    hint: 'The popup opens next to the word. Tap All details to open the drawer.',
  },
  {
    value: 'drawer',
    label: 'Drawer',
    hint: 'The drawer opens at the side of the screen. It shows all the details of the word.',
  },
];

export default function WordLookupSettings() {
  const style = useWordPanelStyle();
  const selected = OPTIONS.find((option) => option.value === style) ?? OPTIONS[0];

  return (
    <section className="panel p-6" data-testid="word-lookup-settings">
      <h2 className="mb-1 text-lg font-semibold text-foreground">Word lookup</h2>
      <p className="mb-4 text-sm text-muted-foreground">
        Choose how the reader shows a word on a phone or a small tablet. On a wider screen, the
        reader always shows the drawer.
      </p>
      <div className="flex gap-2" role="group" aria-label="Word lookup">
        {OPTIONS.map((option) => (
          <Button
            key={option.value}
            variant={style === option.value ? 'default' : 'secondary'}
            aria-pressed={style === option.value}
            data-testid={`word-panel-style-${option.value}`}
            onClick={() => writeWordPanelStyle(option.value)}
          >
            {option.label}
          </Button>
        ))}
      </div>
      <p className="mt-2 text-xs text-muted-foreground" data-testid="word-panel-style-hint">
        {selected.hint} This setting stays on this device.
      </p>
    </section>
  );
}
