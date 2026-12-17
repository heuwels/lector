import { describe, expect, it } from 'vitest';
import { claudeCodeCommand, mcpConfigExample, mcpEndpointUrl } from './utils';

describe('mcpEndpointUrl', () => {
  it('appends /api/mcp to an absolute API origin', () => {
    expect(mcpEndpointUrl('http://localhost:3457', 'http://localhost:3456')).toBe(
      'http://localhost:3457/api/mcp',
    );
  });

  it('drops a trailing slash on the API origin', () => {
    expect(mcpEndpointUrl('https://api.example.com/', 'https://app.example.com')).toBe(
      'https://api.example.com/api/mcp',
    );
  });

  it('resolves an empty base against the page origin', () => {
    expect(mcpEndpointUrl('', 'https://lector.example.com')).toBe(
      'https://lector.example.com/api/mcp',
    );
  });
});

describe('config examples', () => {
  const endpoint = 'https://lector.example.com/api/mcp';

  it('uses a placeholder when no token is given', () => {
    const config = JSON.parse(mcpConfigExample(endpoint, null));
    expect(config.mcpServers.lector).toEqual({
      type: 'http',
      url: endpoint,
      headers: { Authorization: 'Bearer <your token>' },
    });
    expect(claudeCodeCommand(endpoint, null)).toContain('Bearer <your token>');
  });

  it('fills in a new token', () => {
    const config = JSON.parse(mcpConfigExample(endpoint, 'ltr_abc'));
    expect(config.mcpServers.lector.headers.Authorization).toBe('Bearer ltr_abc');
    expect(claudeCodeCommand(endpoint, 'ltr_abc')).toBe(
      `claude mcp add --transport http lector ${endpoint} --header "Authorization: Bearer ltr_abc"`,
    );
  });
});
