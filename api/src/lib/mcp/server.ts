import { callTool, findTool, listToolDescriptors, type ToolContext } from './tools';

/** Versions served with per-request `_meta` and no handshake. */
export const MODERN_PROTOCOL_VERSIONS = ['2026-07-28'] as const;
/** Versions that open with `initialize`, newest first. */
export const LEGACY_PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26'] as const;
export const SUPPORTED_PROTOCOL_VERSIONS = [
  ...MODERN_PROTOCOL_VERSIONS,
  ...LEGACY_PROTOCOL_VERSIONS,
] as const;
/** A legacy request with no MCP-Protocol-Version header is this version, per the spec. */
const HEADERLESS_LEGACY_VERSION = '2025-03-26';

const META_PROTOCOL_VERSION = 'io.modelcontextprotocol/protocolVersion';
const META_CLIENT_CAPABILITIES = 'io.modelcontextprotocol/clientCapabilities';
const META_SERVER_INFO = 'io.modelcontextprotocol/serverInfo';

export const SERVER_INFO = { name: 'lector', title: 'Lector', version: '1.0.0' };

export const SERVER_INSTRUCTIONS = [
  'Lector is a reading app for language learners. It keeps the vocabulary of the learner. Use these tools to save new words to it, and to write texts at the level of the learner.',
  'To write a text:',
  '1. Call get_progress. It gives the active language and the number of words in each state.',
  '2. Call list_words with state "known". Read all pages until nextOffset is null. These are the words that the learner knows.',
  '3. Write a text in the target language. About 95% of the words in the text must be words that the learner knows. Use new words only where the text needs them.',
  '4. Call create_lesson with a title and the text. The result gives coverage.knownPercent. Tell the learner this number.',
  'Each tool uses the active language of the learner when the call gives no language.',
  'When the learner meets a new word or phrase in the conversation, offer to save it. If the learner agrees, call save_words with the sentence from the conversation and the meaning in that sentence.',
  'Call mark_words only when the learner tells you to change the state of a word. No tool deletes data.',
].join('\n');

const CAPABILITIES = { tools: { listChanged: false } };

const PARSE_ERROR = -32700;
const INVALID_REQUEST = -32600;
const METHOD_NOT_FOUND = -32601;
const INVALID_PARAMS = -32602;
const INTERNAL_ERROR = -32603;
const HEADER_MISMATCH = -32020;
const UNSUPPORTED_PROTOCOL_VERSION = -32022;

type JsonRpcId = string | number;

export interface McpHttpResponse {
  status: number;
  /** Absent for 202 Accepted. */
  body?: Record<string, unknown>;
}

/** Case-insensitive header lookup. */
export type HeaderReader = (name: string) => string | undefined;

function errorResponse(
  status: number,
  id: JsonRpcId | null,
  code: number,
  message: string,
  data?: unknown,
): McpHttpResponse {
  return {
    status,
    body: {
      jsonrpc: '2.0',
      id,
      error: data === undefined ? { code, message } : { code, message, data },
    },
  };
}

function resultResponse(id: JsonRpcId, result: Record<string, unknown>): McpHttpResponse {
  return { status: 200, body: { jsonrpc: '2.0', id, result } };
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Decode the `=?base64?…?=` sentinel form that Mcp-Name may use. */
export function decodeHeaderValue(value: string): string {
  const match = /^=\?base64\?(.*)\?=$/.exec(value);
  if (!match) return value;
  return Buffer.from(match[1], 'base64').toString('utf8');
}

/**
 * Handle one POST body to the MCP endpoint. Serves both eras: a request whose
 * `_meta` names a modern version is served by the 2026-07-28 rules, and any
 * other request by the initialize-based rules. No state outlives the call.
 */
export function handleMcpMessage(
  rawBody: string,
  header: HeaderReader,
  ctx: ToolContext,
): McpHttpResponse {
  let message: unknown;
  try {
    message = JSON.parse(rawBody);
  } catch {
    return errorResponse(400, null, PARSE_ERROR, 'Parse error');
  }
  if (Array.isArray(message)) {
    return errorResponse(400, null, INVALID_REQUEST, 'Batch requests are not supported');
  }
  if (!isObject(message) || message.jsonrpc !== '2.0') {
    return errorResponse(400, null, INVALID_REQUEST, 'Invalid JSON-RPC message');
  }

  if (typeof message.method !== 'string') {
    // A JSON-RPC response from the client. This server sends no requests, so
    // there is nothing to match it to.
    if ('result' in message || 'error' in message) return { status: 202 };
    return errorResponse(400, null, INVALID_REQUEST, 'Invalid JSON-RPC message');
  }
  if (!('id' in message)) return { status: 202 };

  const id = message.id;
  if (typeof id !== 'string' && typeof id !== 'number') {
    return errorResponse(400, null, INVALID_REQUEST, 'The request id must be a string or a number');
  }
  const method = message.method;
  if (message.params !== undefined && !isObject(message.params)) {
    return errorResponse(400, id, INVALID_PARAMS, 'params must be an object');
  }
  const params = (message.params ?? {}) as Record<string, unknown>;
  const meta = isObject(params._meta) ? params._meta : undefined;
  const metaVersion = meta?.[META_PROTOCOL_VERSION];

  const isLegacyVersion =
    typeof metaVersion === 'string' &&
    (LEGACY_PROTOCOL_VERSIONS as readonly string[]).includes(metaVersion);
  const isModern = !isLegacyVersion && (metaVersion !== undefined || method === 'server/discover');

  try {
    return isModern
      ? handleModern(id, method, params, meta, header, ctx)
      : handleLegacy(id, method, params, header, ctx);
  } catch (err) {
    console.error('[mcp] request failed:', err);
    return errorResponse(500, id, INTERNAL_ERROR, 'Internal error');
  }
}

function handleModern(
  id: JsonRpcId,
  method: string,
  params: Record<string, unknown>,
  meta: Record<string, unknown> | undefined,
  header: HeaderReader,
  ctx: ToolContext,
): McpHttpResponse {
  const version = meta?.[META_PROTOCOL_VERSION];
  if (typeof version !== 'string') {
    return errorResponse(400, id, INVALID_PARAMS, `_meta["${META_PROTOCOL_VERSION}"] is required`);
  }
  const headerVersion = header('mcp-protocol-version');
  if (headerVersion !== version) {
    return errorResponse(
      400,
      id,
      HEADER_MISMATCH,
      `Header mismatch: MCP-Protocol-Version header value '${headerVersion ?? ''}' does not match body value '${version}'`,
    );
  }
  if (!(MODERN_PROTOCOL_VERSIONS as readonly string[]).includes(version)) {
    return errorResponse(400, id, UNSUPPORTED_PROTOCOL_VERSION, 'Unsupported protocol version', {
      supported: SUPPORTED_PROTOCOL_VERSIONS,
      requested: version,
    });
  }
  if (!isObject(meta?.[META_CLIENT_CAPABILITIES])) {
    return errorResponse(
      400,
      id,
      INVALID_PARAMS,
      `_meta["${META_CLIENT_CAPABILITIES}"] is required`,
    );
  }
  const headerMethod = header('mcp-method');
  if (headerMethod !== method) {
    return errorResponse(
      400,
      id,
      HEADER_MISMATCH,
      `Header mismatch: Mcp-Method header value '${headerMethod ?? ''}' does not match body value '${method}'`,
    );
  }
  if (method === 'tools/call') {
    const rawName = header('mcp-name');
    const headerName = rawName === undefined ? undefined : decodeHeaderValue(rawName);
    if (headerName !== params.name) {
      return errorResponse(
        400,
        id,
        HEADER_MISMATCH,
        'Header mismatch: Mcp-Name header value does not match body value',
      );
    }
  }

  const complete = (result: Record<string, unknown>) =>
    resultResponse(id, {
      resultType: 'complete',
      ...result,
      _meta: { [META_SERVER_INFO]: SERVER_INFO },
    });

  switch (method) {
    case 'server/discover':
      return complete({
        supportedVersions: SUPPORTED_PROTOCOL_VERSIONS,
        capabilities: CAPABILITIES,
        instructions: SERVER_INSTRUCTIONS,
      });
    case 'ping':
      return complete({});
    case 'tools/list':
      return complete({ tools: listToolDescriptors() });
    case 'tools/call': {
      const call = runToolCall(id, params, ctx);
      return 'result' in call ? complete(call.result) : call.error;
    }
    default:
      return errorResponse(404, id, METHOD_NOT_FOUND, `Method not found: ${method}`);
  }
}

function handleLegacy(
  id: JsonRpcId,
  method: string,
  params: Record<string, unknown>,
  header: HeaderReader,
  ctx: ToolContext,
): McpHttpResponse {
  if (method !== 'initialize') {
    const version = header('mcp-protocol-version') ?? HEADERLESS_LEGACY_VERSION;
    if (!(LEGACY_PROTOCOL_VERSIONS as readonly string[]).includes(version)) {
      return errorResponse(400, id, UNSUPPORTED_PROTOCOL_VERSION, 'Unsupported protocol version', {
        supported: SUPPORTED_PROTOCOL_VERSIONS,
        requested: version,
      });
    }
  }

  switch (method) {
    case 'initialize': {
      const requested = params.protocolVersion;
      const protocolVersion =
        typeof requested === 'string' &&
        (LEGACY_PROTOCOL_VERSIONS as readonly string[]).includes(requested)
          ? requested
          : LEGACY_PROTOCOL_VERSIONS[0];
      return resultResponse(id, {
        protocolVersion,
        capabilities: CAPABILITIES,
        serverInfo: SERVER_INFO,
        instructions: SERVER_INSTRUCTIONS,
      });
    }
    case 'ping':
      return resultResponse(id, {});
    case 'tools/list':
      return resultResponse(id, { tools: listToolDescriptors() });
    case 'tools/call': {
      const call = runToolCall(id, params, ctx);
      return 'result' in call ? resultResponse(id, call.result) : call.error;
    }
    default:
      return errorResponse(200, id, METHOD_NOT_FOUND, `Method not found: ${method}`);
  }
}

function runToolCall(
  id: JsonRpcId,
  params: Record<string, unknown>,
  ctx: ToolContext,
): { result: Record<string, unknown> } | { error: McpHttpResponse } {
  if (typeof params.name !== 'string') {
    return { error: errorResponse(200, id, INVALID_PARAMS, 'params.name must be a string') };
  }
  const tool = findTool(params.name);
  if (!tool) {
    return { error: errorResponse(200, id, INVALID_PARAMS, `Unknown tool: ${params.name}`) };
  }
  if (params.arguments !== undefined && !isObject(params.arguments)) {
    return { error: errorResponse(200, id, INVALID_PARAMS, 'params.arguments must be an object') };
  }
  const result = callTool(tool, (params.arguments ?? {}) as Record<string, unknown>, ctx);
  return { result: { ...result } };
}
