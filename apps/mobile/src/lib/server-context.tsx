import { createContext, type ReactNode, useContext, useEffect, useState } from 'react';
import { clearServerUrl, loadServerUrl, saveServerUrl } from './server';

interface ServerState {
  /** The origin of the Lector web app, or null before the learner picks one. */
  server: string | null;
  loading: boolean;
  connect: (origin: string) => Promise<void>;
  disconnect: () => Promise<void>;
}

const ServerContext = createContext<ServerState | null>(null);

export function ServerProvider({ children }: { children: ReactNode }) {
  const [server, setServer] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    loadServerUrl()
      .then(setServer)
      .finally(() => setLoading(false));
  }, []);

  const connect = async (origin: string) => {
    await saveServerUrl(origin);
    setServer(origin);
  };
  const disconnect = async () => {
    await clearServerUrl();
    setServer(null);
  };

  return (
    <ServerContext.Provider value={{ server, loading, connect, disconnect }}>
      {children}
    </ServerContext.Provider>
  );
}

export function useServer(): ServerState {
  const value = useContext(ServerContext);
  if (!value) throw new Error('useServer needs a ServerProvider');
  return value;
}
