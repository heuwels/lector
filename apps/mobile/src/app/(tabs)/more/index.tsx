import { FieldGroup, Host, ListItem } from '@expo/ui';
import { router } from 'expo-router';
import { Alert } from 'react-native';
import { CLOUD_URL } from '@/lib/server';
import { useServer } from '@/lib/server-context';

export default function MoreScreen() {
  const { server, disconnect } = useServer();

  const changeServer = () =>
    Alert.alert(
      'Change server?',
      'You go back to the first screen. Your data stays on the server.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Change', style: 'destructive', onPress: () => void disconnect() },
      ],
    );

  return (
    <Host style={{ flex: 1 }}>
      <FieldGroup>
        <FieldGroup.Section>
          <ListItem onPress={() => router.push('/more/stats')}>Statistics</ListItem>
          <ListItem onPress={() => router.push('/more/settings')}>Settings</ListItem>
        </FieldGroup.Section>
        <FieldGroup.Section title="Server">
          <ListItem supportingText={server ?? ''}>
            {server === CLOUD_URL ? 'Lector Cloud' : 'Your own server'}
          </ListItem>
          <ListItem onPress={changeServer}>Change server</ListItem>
        </FieldGroup.Section>
      </FieldGroup>
    </Host>
  );
}
