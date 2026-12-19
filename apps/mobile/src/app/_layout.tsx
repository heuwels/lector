import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { useEffect } from 'react';
import { useColorScheme } from 'react-native';
import { ServerProvider, useServer } from '@/lib/server-context';

SplashScreen.preventAutoHideAsync();

function RootStack() {
  const { server, loading } = useServer();

  useEffect(() => {
    if (!loading) SplashScreen.hide();
  }, [loading]);

  if (loading) return null;

  return (
    <Stack screenOptions={{ headerShown: false }}>
      {/* The tabs need a server. Before the learner picks one, only Connect shows. */}
      <Stack.Protected guard={server !== null}>
        <Stack.Screen name="(tabs)" />
      </Stack.Protected>
      <Stack.Protected guard={server === null}>
        <Stack.Screen name="connect" />
      </Stack.Protected>
    </Stack>
  );
}

export default function RootLayout() {
  const scheme = useColorScheme();
  return (
    <ThemeProvider value={scheme === 'dark' ? DarkTheme : DefaultTheme}>
      <ServerProvider>
        <RootStack />
      </ServerProvider>
    </ThemeProvider>
  );
}
