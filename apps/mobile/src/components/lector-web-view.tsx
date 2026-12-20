import Constants from 'expo-constants';
import * as WebBrowser from 'expo-web-browser';
import { type ComponentType, type Ref, useCallback, useRef, useState } from 'react';
import {
  ActivityIndicator,
  BackHandler,
  Platform,
  StyleSheet,
  useColorScheme,
  View,
} from 'react-native';
import { useFocusEffect } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { WebView, type WebViewNavigation, type WebViewProps } from 'react-native-webview';
import type { WebViewOpenWindowEvent } from 'react-native-webview/lib/WebViewTypes';

// react-native-webview 14 declares WebView as a class whose props become
// `never` under TypeScript 6 when a ref is passed. This alias keeps the real
// props and the ref type. Remove it when the library types are fixed.
const TypedWebView = WebView as unknown as ComponentType<WebViewProps & { ref?: Ref<WebView> }>;
import { useServer } from '@/lib/server-context';
import { colors } from '@/lib/theme';

/**
 * "LectorNative/0.1.0". The web app reads it and hides its own bottom bar,
 * because the native tabs replace it (src/app/layout.tsx in the web app).
 */
const USER_AGENT_SUFFIX = `LectorNative/${Constants.expoConfig?.version ?? '0'}`;

/**
 * One screen of the Lector web app, in a WebView.
 *
 * This is the first stage of the move to native: each tab shows the web
 * screen. A later change replaces one screen at a time with native code.
 * See apps/mobile/MIGRATION.md.
 */
export function LectorWebView({ path, insetTop = true }: { path: string; insetTop?: boolean }) {
  const { server } = useServer();
  const scheme = useColorScheme() === 'dark' ? 'dark' : 'light';
  const ref = useRef<WebView>(null);
  const [canGoBack, setCanGoBack] = useState(false);
  // The tabs keep the bottom edge clear. The web top bar must stay under the status bar.
  const insets = useSafeAreaInsets();

  // The Android back button goes back in the web history first.
  useFocusEffect(
    useCallback(() => {
      if (Platform.OS !== 'android') return;
      const sub = BackHandler.addEventListener('hardwareBackPress', () => {
        if (!canGoBack) return false;
        ref.current?.goBack();
        return true;
      });
      return () => sub.remove();
    }, [canGoBack]),
  );

  if (!server) return null;

  const openExternally = (url: string) => {
    void WebBrowser.openBrowserAsync(url);
  };

  return (
    <View
      style={[
        styles.fill,
        { paddingTop: insetTop ? insets.top : 0, backgroundColor: colors[scheme].card },
      ]}
    >
      <TypedWebView
        ref={ref}
        source={{ uri: `${server}${path}` }}
        style={[styles.fill, { backgroundColor: colors[scheme].background }]}
        applicationNameForUserAgent={USER_AGENT_SUFFIX}
        // Each tab is its own WebView. They share one session cookie.
        sharedCookiesEnabled
        allowsBackForwardNavigationGestures
        pullToRefreshEnabled
        allowsInlineMediaPlayback
        mediaPlaybackRequiresUserAction={false}
        setSupportMultipleWindows
        // A link with target="_blank" (GitHub, help pages) opens in the browser.
        onOpenWindow={(event: WebViewOpenWindowEvent) =>
          openExternally(event.nativeEvent.targetUrl)
        }
        onNavigationStateChange={(nav: WebViewNavigation) => setCanGoBack(nav.canGoBack)}
        startInLoadingState
        renderLoading={() => (
          <View style={[StyleSheet.absoluteFill, styles.center]}>
            <ActivityIndicator color={colors[scheme].primary} />
          </View>
        )}
        webviewDebuggingEnabled={__DEV__}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  center: { alignItems: 'center', justifyContent: 'center' },
});
