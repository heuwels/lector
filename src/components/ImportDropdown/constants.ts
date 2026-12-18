import React from 'react';
import { AudioLines, Captions, File, Link, Text } from 'lucide-react';
import type { ImportSource } from './types';

export const IMPORT_OPTIONS: Array<{
  source: ImportSource;
  labelKey: `importDropdown.options.${ImportSource}`;
  icon: React.FC<{ size?: string | number }>;
}> = [
  {
    source: 'file',
    labelKey: 'importDropdown.options.file',
    icon: File,
  },
  {
    source: 'audio',
    labelKey: 'importDropdown.options.audio',
    icon: AudioLines,
  },
  {
    source: 'url',
    labelKey: 'importDropdown.options.url',
    icon: Link,
  },
  {
    source: 'youtube',
    labelKey: 'importDropdown.options.youtube',
    icon: Captions,
  },
  {
    source: 'paste',
    labelKey: 'importDropdown.options.paste',
    icon: Text,
  },
];
