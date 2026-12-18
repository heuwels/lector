import { Hono, type Context } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { getCurrentUserId } from '../lib/user';
import { resolveTrustedOrigins } from '../lib/accounts';
import { handleMcpMessage } from '../lib/mcp/server';

interface McpRouteDeps {
  resolveUserId: (c: Context) => string;
  trustedOrigins: () => readonly string[];
}

/**
 * True when the Origin names the host that received this request. The scheme
 * is not compared: a proxy that ends TLS sends `https` requests on as `http`,
 * so `c.req.url` does not show the scheme that the browser used.
 */
function sameHost(c: Context, origin: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(origin);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
  return parsed.host === new URL(c.req.url).host;
}

/** True when the request has no Origin, or a browser origin this deployment trusts. */
function originAllowed(c: Context, trusted: readonly string[]): boolean {
  const origin = c.req.header('Origin');
  if (!origin) return true;
  return sameHost(c, origin) || trusted.includes(origin);
}

export function makeMcpRoutes({ resolveUserId, trustedOrigins }: McpRouteDeps): Hono {
  const app = new Hono();

  // POST /api/mcp - one MCP JSON-RPC message per request (Streamable HTTP, no sessions)
  app.post('/', async (c) => {
    if (!originAllowed(c, trustedOrigins())) {
      return c.json({ error: 'Origin not allowed' }, 403);
    }
    // The PAT middleware sets tokenScopes only for a valid bearer token. A
    // session cookie or the selfhost local user is not enough here.
    const scopes = c.get('tokenScopes');
    if (!scopes) {
      c.header('WWW-Authenticate', 'Bearer realm="Lector"');
      return c.json({ error: 'An API token is required. Use: Authorization: Bearer <token>' }, 401);
    }

    const response = handleMcpMessage(await c.req.text(), (name) => c.req.header(name), {
      userId: resolveUserId(c),
      scopes,
    });
    if (!response.body) return c.body(null, 202);
    return c.json(response.body, response.status as ContentfulStatusCode);
  });

  // The 2026-07-28 transport has no GET stream and no sessions to delete.
  const notAllowed = (c: Context) => {
    c.header('Allow', 'POST');
    return c.json({ error: 'Use POST for MCP messages' }, 405);
  };
  app.get('/', notAllowed);
  app.delete('/', notAllowed);

  return app;
}

export default makeMcpRoutes({
  resolveUserId: getCurrentUserId,
  trustedOrigins: resolveTrustedOrigins,
});
