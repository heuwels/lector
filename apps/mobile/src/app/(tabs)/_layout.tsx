import { NativeTabs } from 'expo-router/native-tabs';
import { useColorScheme } from 'react-native';
import { colors } from '@/lib/theme';

// The five main areas of the web app. Statistics and Settings are under More.
export default function TabLayout() {
  const palette = colors[useColorScheme() === 'dark' ? 'dark' : 'light'];
  return (
    <NativeTabs tintColor={palette.primary}>
      <NativeTabs.Trigger name="index">
        <NativeTabs.Trigger.Label>Library</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf="books.vertical" md="library_books" />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="practice">
        <NativeTabs.Trigger.Label>Practice</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf="rectangle.on.rectangle.angled" md="style" />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="vocab">
        <NativeTabs.Trigger.Label>Vocab</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf="list.bullet" md="list" />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="journal">
        <NativeTabs.Trigger.Label>Journal</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf="square.and.pencil" md="edit_note" />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="more">
        <NativeTabs.Trigger.Label>More</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf="ellipsis.circle" md="more_horiz" />
      </NativeTabs.Trigger>
    </NativeTabs>
  );
}
