# Move to native

The app starts as a native shell. Each tab shows a screen of the web app in a WebView. This file lists each screen of the web app and its plan. Move one screen at a time, and keep the app ready to ship after each change.

## How a screen moves

1. Make the native screen in `src/app`. Use `@expo/ui` first, because it gives the real iOS and Android controls.
2. Read the data from the Lector API with the same calls as `src/lib/data-layer.ts` in the web app.
3. Compare the native screen with the web screen. The content and the actions must agree. The look can be more native.
4. Update the table below.

## Screens

| Web route                                               | Tab      | Now     | Plan                        | Reason                                                                                                                                  |
| ------------------------------------------------------- | -------- | ------- | --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `/`                                                     | Library  | WebView | Native, first               | The first screen. A native list scrolls better and can show downloads for offline reading.                                              |
| `/read/[bookId]`                                        | Library  | WebView | Hybrid, last                | The reader is the core of Lector. A native page with the web text view keeps the word taps. Move it after the data layer works offline. |
| `/collection/[id]`                                      | Library  | WebView | Native, second              | A list of lessons.                                                                                                                      |
| `/practice`                                             | Practice | WebView | Native, third               | Cloze cards need native gestures and haptics.                                                                                           |
| `/vocab`                                                | Vocab    | WebView | Native, fourth              | A long list with search and filters.                                                                                                    |
| `/journal`                                              | Journal  | WebView | WebView                     | The editor works well on the web.                                                                                                       |
| `/stats`                                                | More     | WebView | WebView                     | Charts. A move gives little.                                                                                                            |
| `/settings`                                             | More     | WebView | Native in parts             | Make the parts that the app owns native, for example the server and the notifications.                                                  |
| `/setup`                                                | None     | WebView | WebView                     | It shows once.                                                                                                                          |
| `/login`, `/register`, `/two-factor`, `/reset-password` | None     | WebView | Native, with the data layer | The session cookie of the WebView is enough until a native screen needs the API.                                                        |
| `/subscribe`                                            | None     | WebView | Decide first                | The App Store asks that the app sells digital goods through the store. This is a business decision. Make it before a store review.                   |
| `/admin`                                                | None     | WebView | WebView                     | For the operator only.                                                                                                                  |

## Native features to add

- Import from the share sheet: share a web page or a text to Lector.
- Text-to-speech through the speech engine of the device.
- Notifications for the daily study reminder.
- Offline reading of downloaded lessons.

## Known limits of the shell

- Each tab is its own WebView, so the app holds up to five copies of the web app in memory.
- The floating buttons of the web app sit too high. They keep the space of the web bottom bar.
- The language picker stays in the top bar of the web app.
