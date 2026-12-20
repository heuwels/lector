import { Button, FieldGroup, Host, ListItem, Text, TextInput } from '@expo/ui';
import { useState } from 'react';
import { CLOUD_URL, isLectorServer, normalizeServerUrl } from '@/lib/server';
import { useServer } from '@/lib/server-context';

/** The first screen: pick Lector Cloud or the address of a self-hosted Lector. */
export default function ConnectScreen() {
  const { connect } = useServer();
  const [address, setAddress] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);

  const connectTo = async (input: string) => {
    const origin = normalizeServerUrl(input);
    if (!origin) {
      setError('Type an address such as lector.example.com.');
      return;
    }
    setChecking(true);
    setError(null);
    const ok = await isLectorServer(origin);
    setChecking(false);
    if (!ok) {
      setError(`No Lector server answers at ${origin}.`);
      return;
    }
    await connect(origin);
  };

  return (
    <Host style={{ flex: 1 }}>
      <FieldGroup>
        <FieldGroup.Section title="Lector">
          <Text>
            Read in the language you learn. Sign in to the server that keeps your library.
          </Text>
        </FieldGroup.Section>
        <FieldGroup.Section title="Lector Cloud">
          <ListItem supportingText={CLOUD_URL} onPress={() => void connectTo(CLOUD_URL)}>
            Use Lector Cloud
          </ListItem>
        </FieldGroup.Section>
        <FieldGroup.Section title="Your own server">
          <TextInput
            placeholder="lector.example.com"
            onChangeText={setAddress}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            returnKeyType="go"
            onSubmitEditing={(text) => void connectTo(text)}
          />
          <Button
            label={checking ? 'Checking…' : 'Connect'}
            onPress={() => void connectTo(address)}
            disabled={checking}
          />
          {error ? (
            <FieldGroup.SectionFooter>
              <Text>{error}</Text>
            </FieldGroup.SectionFooter>
          ) : null}
        </FieldGroup.Section>
      </FieldGroup>
    </Host>
  );
}
