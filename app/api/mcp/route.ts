import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth';
import { rateLimit, clientIp } from '@/lib/rate-limit';
import {
  MCP_PROTOCOL_VERSION,
  MCP_SERVER_NAME,
  MCP_SERVER_VERSION,
  handleMcpMessage,
  mcpParseError,
  mcpToolsSummary,
} from '@/lib/mcp';

export const runtime = 'nodejs';
export const maxDuration = 30;

const MAX_BODY_CHARS = 512 * 1024;

const RPC_HEADERS = { 'Cache-Control': 'no-store' };

function unauthorized() {
  return NextResponse.json(
    { error: 'Unauthorized' },
    { status: 401, headers: { ...RPC_HEADERS, 'WWW-Authenticate': 'Bearer' } }
  );
}

async function guard(req: NextRequest) {
  const auth = requireAuth(req);
  if ('error' in auth) return { response: unauthorized() };
  const limited = await rateLimit('mcp:' + auth.userId + ':' + clientIp(req), 240, 60 * 60 * 1000);
  if (!limited.ok) {
    return {
      response: NextResponse.json(
        { error: 'Rate limit exceeded', retryAfterSec: limited.retryAfterSec },
        { status: 429, headers: { ...RPC_HEADERS, 'Retry-After': String(limited.retryAfterSec) } }
      ),
    };
  }
  return { user: { userId: auth.userId, username: auth.username } };
}

/** GET /api/mcp — lightweight authenticated metadata for MCP clients and the Studio connect card. */
export async function GET(req: NextRequest) {
  const g = await guard(req);
  if (g.response) return g.response;
  return NextResponse.json(
    {
      name: MCP_SERVER_NAME,
      title: 'MovieDirector.ai — The Studio For Movie Directors',
      version: MCP_SERVER_VERSION,
      protocolVersion: MCP_PROTOCOL_VERSION,
      transport: 'streamable-http',
      endpoint: '/api/mcp',
      auth: 'bearer',
      dryRunOnly: true,
      tools: mcpToolsSummary(),
    },
    { headers: RPC_HEADERS }
  );
}

/** POST /api/mcp — MCP JSON-RPC 2.0 over HTTP (initialize, ping, tools/list, tools/call). */
export async function POST(req: NextRequest) {
  const g = await guard(req);
  if (g.response || !g.user) return g.response ?? unauthorized();

  const raw = await req.text().catch(() => '');
  if (raw.length > MAX_BODY_CHARS) {
    return NextResponse.json(
      { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid Request: body too large' } },
      { status: 413, headers: RPC_HEADERS }
    );
  }
  let message: unknown;
  try {
    message = JSON.parse(raw);
  } catch {
    return NextResponse.json(mcpParseError(), { status: 400, headers: RPC_HEADERS });
  }
  if (Array.isArray(message)) {
    return NextResponse.json(
      { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid Request: batch requests are not supported' } },
      { status: 400, headers: RPC_HEADERS }
    );
  }

  const result = await handleMcpMessage(message, g.user);
  if (result.body === null) return new NextResponse(null, { status: result.status, headers: RPC_HEADERS });
  return NextResponse.json(result.body, { status: result.status, headers: RPC_HEADERS });
}
