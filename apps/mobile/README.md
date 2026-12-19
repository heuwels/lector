# Lector for iOS and Android

This folder holds the native app. It is an [Expo](https://expo.dev) app with Expo Router.

The app is a native shell around the Lector web app. The tabs, the server choice and the More screen are native. Each tab shows a screen of the web app in a WebView. Later changes replace one web screen at a time with a native screen. [`MIGRATION.md`](MIGRATION.md) lists the screens and their order.

## Run the app

1. Install the packages:

   ```bash
   cd apps/mobile
   npm install
   ```

2. Start the development server:

   ```bash
   npx expo start
   ```

3. Open the app in Expo Go on a phone, or in a simulator. Press `i` for iOS or `a` for Android.

4. On the first screen, select Lector Cloud, or type the address of your server.

A phone cannot open `localhost` on your computer. To use a local Lector, type the LAN address of the computer, for example `http://192.168.1.20:3456`.

The app supplies the server address of the web app. The web app then calls its own API, as it does in a browser.

## Checks

```bash
npm run typecheck
npm test
npx expo export --platform ios --platform android
```

The `Mobile` workflow runs these checks on each PR that changes this folder.

## Release to the stores

The `Mobile release` workflow builds the app on EAS and submits it to the stores. A tag of the form `mobile-vX.Y.Z` starts it.

1. Set `expo.version` in `app.json` to the new version, for example `0.2.0`.
2. Merge the change to `master`.
3. Tag the merge commit and push the tag:

   ```bash
   git tag mobile-v0.2.0
   git push origin mobile-v0.2.0
   ```

The workflow stops if the tag and `app.json` do not agree. EAS sets the build number, so you never change it.

The iOS build goes to App Store Connect, and you can then send it to TestFlight. The Android build goes to the internal track of Google Play. Promote a build to production in each store console.

To build one platform, or to build with no submission, run the workflow by hand from the Actions tab.

### One-time setup

Do these steps once, before the first release.

1. Link the app to an EAS project. The command adds `extra.eas.projectId` and `owner` to `app.json`. Commit the change.

   ```bash
   npx eas-cli@latest login
   npx eas-cli@latest init
   ```

2. Create an access token at <https://expo.dev/settings/access-tokens>. Add it to the repository as the `EXPO_TOKEN` Actions secret.

3. Store the iOS credentials on EAS. Run `npx eas-cli@latest credentials -p ios`. Let EAS make the distribution certificate and the provisioning profile. Add an App Store Connect API key, so that a submission needs no password.

4. Store the Android credentials on EAS. Run `npx eas-cli@latest credentials -p android`. Let EAS make the upload keystore. Add the JSON key of a Google service account that can release to Google Play.

5. Google Play accepts an API upload only after the first upload. Build once with `npx eas-cli@latest build -p android --profile production`. Then upload that `.aab` file by hand in the Play Console.

## Identifiers

| Item                  | Value            |
| --------------------- | ---------------- |
| iOS bundle identifier | `dev.lector.app` |
| Android package       | `dev.lector.app` |
| URL scheme            | `lector`         |

A store keeps these values for the life of the app. Change them before the first release only.
