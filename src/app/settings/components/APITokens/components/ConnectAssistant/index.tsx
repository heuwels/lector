import { Button } from '@/components/ui/button';
import { apiBase } from '@/lib/api-base';
import { useSyncExternalStore } from 'react';
import { toast } from 'sonner';
import { claudeCodeCommand, mcpConfigExample, mcpEndpointUrl } from './utils';

/** The API origin is fixed for the page's lifetime, so there is nothing to subscribe to. */
const noSubscription = () => () => {};

function CopyBlock({ label, value }: { label: string; value: string }) {
  return (
    <div className="mb-3">
      <div className="mb-1 flex items-center justify-between">
        <span className="text-sm font-medium text-foreground">{label}</span>
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            navigator.clipboard.writeText(value);
            toast.success(`${label} copied`);
          }}
        >
          Copy
        </Button>
      </div>
      <pre className="overflow-x-auto rounded border border-border bg-background px-3 py-2 font-mono text-xs whitespace-pre text-foreground">
        {value}
      </pre>
    </div>
  );
}

/** How to point an MCP client at this Lector. `token` fills the examples while it is on screen. */
export default function ConnectAssistant({ token }: { token: string | null }) {
  const endpoint = useSyncExternalStore(
    noSubscription,
    () => mcpEndpointUrl(apiBase(), window.location.origin),
    () => '',
  );

  if (!endpoint) return null;

  return (
    <div className="mt-6 border-t border-border pt-4" data-testid="connect-assistant">
      <h3 className="mb-2 text-base font-semibold text-foreground">Connect an assistant</h3>
      <p className="mb-2 text-sm text-muted-foreground">
        An AI assistant, for example Claude, can read the words that you know and save new lessons
        at your level. The assistant connects with the Model Context Protocol (MCP).
      </p>
      <ol className="mb-3 list-decimal space-y-1 pl-5 text-sm text-muted-foreground">
        <li>
          Generate a token with all scopes. Or select the two Vocabulary scopes and the two
          Collections scopes.
        </li>
        <li>Add the endpoint to your assistant. Put the token in the Authorization header.</li>
        <li>Ask the assistant for a short text at your level.</li>
      </ol>
      <CopyBlock label="Endpoint" value={endpoint} />
      <CopyBlock label="Claude Code config (.mcp.json)" value={mcpConfigExample(endpoint, token)} />
      <CopyBlock label="Claude Code command" value={claudeCodeCommand(endpoint, token)} />
    </div>
  );
}
