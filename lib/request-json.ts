import { NextRequest } from 'next/server';

export type JsonObjectResult =
  | { ok: true; data: Record<string, unknown> }
  | { ok: false; error: string };

export async function readJsonObject(req: NextRequest): Promise<JsonObjectResult> {
  try {
    const parsed: unknown = await req.json();
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, error: 'JSON object body required' };
    }
    return { ok: true, data: parsed as Record<string, unknown> };
  } catch {
    return { ok: false, error: 'Invalid JSON body' };
  }
}

export function parseChannelPrice(
  raw: unknown,
  fallback: number
): { ok: true; value: number } | { ok: false; error: string } {
  if (raw === undefined || raw === null || raw === '') {
    return { ok: true, value: fallback };
  }
  const num = Number(raw);
  if (!Number.isFinite(num) || num < 0 || num > 10_000) {
    return { ok: false, error: 'price must be a number between 0 and 10000' };
  }
  return { ok: true, value: Math.round(num * 100) / 100 };
}
