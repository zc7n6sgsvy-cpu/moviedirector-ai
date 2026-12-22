import { NextRequest, NextResponse } from 'next/server';
import dbConnect from '@/lib/mongodb';
import AgentTrainingEvent from '@/models/AgentTrainingEvent';
import { requireAdminOps } from '@/lib/admin-auth';
import {
  formatTrainingExportLine,
  parseTrainingExportQuery,
  toPublicTrainingEvent,
  trainingExportFilter,
  type TrainingExportFormat,
} from '@/lib/training-data';

export const dynamic = 'force-dynamic';

function parseFormat(value: string | null): TrainingExportFormat {
  if (value === 'sft' || value === 'dpo' || value === 'raw') return value;
  return 'raw';
}

/**
 * GET /api/admin/training-data/export
 * Admin-only PII-stripped JSONL unload.
 * Auth: Authorization: Bearer <ADMIN_GRANT_KEY or ADMIN_OPS_TOKEN>
 */
export async function GET(req: NextRequest) {
  if (!requireAdminOps(req)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const format = parseFormat(req.nextUrl.searchParams.get('format'));
  const query = parseTrainingExportQuery(req.nextUrl);
  const filter = trainingExportFilter(query);

  await dbConnect();

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      try {
        const cursor = AgentTrainingEvent.find(filter).sort({ createdAt: 1 }).limit(query.limit).cursor();
        for await (const doc of cursor) {
          const event = toPublicTrainingEvent(doc);
          const line = formatTrainingExportLine(event, format);
          if (!line) continue;
          controller.enqueue(encoder.encode(`${line}\n`));
        }
        controller.close();
      } catch (err) {
        controller.error(err);
      }
    },
  });

  return new NextResponse(stream, {
    status: 200,
    headers: {
      'Content-Type': 'application/x-ndjson; charset=utf-8',
      'Content-Disposition': `attachment; filename="moviedirector-training-${format}.jsonl"`,
      'Cache-Control': 'no-store',
    },
  });
}
