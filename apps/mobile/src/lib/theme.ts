// The colours of the web app (src/app/globals.css), so the native chrome and
// the web content match.
export const colors = {
  light: {
    background: '#f3eee3',
    card: '#fffdf7',
    text: '#2c2a23',
    muted: '#6b6356',
    primary: '#2f8a76',
  },
  dark: {
    background: '#17140f',
    card: '#211d16',
    text: '#ece5d6',
    muted: '#a99e8a',
    primary: '#54ab92',
  },
} as const;

export type Palette = (typeof colors)['light'];
