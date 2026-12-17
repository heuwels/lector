export const TOKEN_PLACEHOLDER = '<your token>';

/** The absolute MCP endpoint URL. `apiBase` may be relative in a same-origin deploy. */
export function mcpEndpointUrl(apiBase: string, pageOrigin: string): string {
  return new URL(`${apiBase.replace(/\/+$/, '')}/api/mcp`, `${pageOrigin}/`).toString();
}

/** A Claude Code `.mcp.json` file. `claudeCodeCommand` writes the same entry. */
export function mcpConfigExample(endpoint: string, token: string | null): string {
  return JSON.stringify(
    {
      mcpServers: {
        lector: {
          type: 'http',
          url: endpoint,
          headers: { Authorization: `Bearer ${token ?? TOKEN_PLACEHOLDER}` },
        },
      },
    },
    null,
    2,
  );
}

export function claudeCodeCommand(endpoint: string, token: string | null): string {
  return `claude mcp add --transport http lector ${endpoint} --header "Authorization: Bearer ${token ?? TOKEN_PLACEHOLDER}"`;
}
