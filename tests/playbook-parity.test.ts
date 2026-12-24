import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { NextRequest } from 'next/server';

import { runScriptIntake } from '../lib/script-intake';
import { LabPlan, PRIVATE_LAB_SEASON_LIMITS, PRIVATE_LAB_TIER_NOTE } from '../lib/private-lab';
import { buildEditQualityReport } from '../lib/editor/quality-report';
import type { ShotAnalysis, VideoAnalysisIR } from '../lib/editor/types';

const FOUNTAIN = `Title: The Last Key

[EPISODE 1]

INT. KITCHEN - DAY

Mara sets the strange letter on the table.

MARA
Did you read the letter?

JONAH
No. Why would I?

EXT. STREET - NIGHT

Jonah runs with the letter. He grabs the key from his coat.

TO BE CONTINUED
`;

const PLAIN = `Scene 1 - INT. OFFICE - DAY
Dana opens the folder.
DANA: We lost the contract.
OMAR: Not yet. I have a plan.

Scene 2 - EXT. ROOFTOP - NIGHT
Omar waits by the railing.
`;

let mongod: MongoMemoryServer;
let token: string;
let proToken: string;
let otherToken: string;
const realFetch = globalThis.fetch;
let networkCalls = 0;

function jsonReq(path: string, body: unknown, bearer: string | null = token, method = 'POST') {
  return new NextRequest('http://localhost' + path, {
    method,
    headers: { 'content-type': 'application/json', ...(bearer ? { authorization: 'Bearer ' + bearer } : {}) },
    ...(method === 'GET' ? {} : { body: JSON.stringify(body) }),
  });
}

function getReq(path: string, bearer: string | null = token) {
  return new NextRequest('http://localhost' + path, {
    method: 'GET',
    headers: bearer ? { authorization: 'Bearer ' + bearer } : {},
  });
}

function formReq(path: string, fields: Record<string, string>, file?: { name: string; content: string | Uint8Array; type?: string }, bearer: string | null = token) {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.set(k, v);
  if (file) form.set('file', new File([file.content as BlobPart], file.name, { type: file.type || 'application/octet-stream' }));
  return new NextRequest('http://localhost' + path, {
    method: 'POST',
    headers: bearer ? { authorization: 'Bearer ' + bearer } : {},
    body: form,
  });
}

function makePdf(lines: string[]): Uint8Array {
  const esc = (t: string) => t.replace(/([\\()])/g, '\\$1');
  const stream = 'BT /F1 12 Tf 50 740 Td 16 TL ' + lines.map((l) => '(' + esc(l) + ") '").join(' ') + ' ET';
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    '<< /Length ' + stream.length + ' >>\nstream\n' + stream + '\nendstream',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [];
  objs.forEach((o, i) => {
    offsets.push(pdf.length);
    pdf += i + 1 + ' 0 obj\n' + o + '\nendobj\n';
  });
  const xref = pdf.length;
  pdf += 'xref\n0 ' + (objs.length + 1) + '\n0000000000 65535 f \n' + offsets.map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('');
  pdf += 'trailer\n<< /Size ' + (objs.length + 1) + ' /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n';
  return new TextEncoder().encode(pdf);
}

before(async () => {
  mongod = await MongoMemoryServer.create();
  process.env.MONGODB_URI = mongod.getUri('moviedirector-playbook-parity');
  process.env.JWT_SECRET = 'test-secret';
  globalThis.fetch = (async () => {
    networkCalls++;
    throw new Error('Network disabled in playbook parity tests');
  }) as typeof fetch;
  const dbConnect = (await import('../lib/mongodb')).default;
  await dbConnect();
  const User = (await import('../models/User')).default;
  const user = await User.create({ username: 'paritydir', passwordHash: 'hash', plan: 'free', creditBalance: 50 });
  const pro = await User.create({ username: 'paritypro', passwordHash: 'hash', plan: 'pro', creditBalance: 50 });
  const other = await User.create({ username: 'parityother', passwordHash: 'hash', plan: 'studio', creditBalance: 50 });
  token = jwt.sign({ userId: user._id.toString(), username: 'paritydir' }, 'test-secret');
  proToken = jwt.sign({ userId: pro._id.toString(), username: 'paritypro' }, 'test-secret');
  otherToken = jwt.sign({ userId: other._id.toString(), username: 'parityother' }, 'test-secret');
});

after(async () => {
  globalThis.fetch = realFetch;
  await mongoose.disconnect();
  await mongod.stop();
});

describe('1. script intake: uploads and four options', () => {
  it('accepts multipart .fountain, .txt and .md uploads for every mode', async () => {
    const { POST } = await import('../app/api/script/intake/route');
    const beforeCalls = networkCalls;
    for (const [name, text] of [['script.fountain', FOUNTAIN], ['script.txt', PLAIN], ['script.md', PLAIN]] as const) {
      for (const mode of ['enhance', 'finish', 'produce_package']) {
        const res = await POST(formReq('/api/script/intake', { mode }, { name, content: text }));
        const data = await res.json();
        assert.equal(res.status, 200, name + ' ' + mode + ' ' + JSON.stringify(data));
        assert.equal(data.mode, mode);
        assert.equal(data.result.mode, mode);
        assert.equal(data.dispatched, false);
        assert.equal(data.creditsCharged, 0);
        assert.equal(data.upload.fileName, name);
      }
    }
    assert.equal(networkCalls, beforeCalls);
  });

  it('extracts text from a .pdf upload when pdftotext is installed', async () => {
    const { POST } = await import('../app/api/script/intake/route');
    const pdf = makePdf(['INT. KITCHEN - DAY', 'MARA', 'Did you read the letter?', 'EXT. STREET - NIGHT', 'Jonah runs.']);
    const res = await POST(formReq('/api/script/intake', { mode: 'produce_package' }, { name: 'script.pdf', content: pdf, type: 'application/pdf' }));
    const data = await res.json();
    assert.equal(res.status, 200, JSON.stringify(data));
    assert.equal(data.upload.kind, 'pdf');
    assert.ok(data.sceneCount >= 2, JSON.stringify(data));
    assert.ok(data.result.cast.some((c: { name: string }) => c.name === 'MARA'));
  });

  it('handles unsupported or unreadable .pdf gracefully with a clean 4xx JSON message', async () => {
    const { POST } = await import('../app/api/script/intake/route');
    const broken = await POST(formReq('/api/script/intake', { mode: 'enhance' }, { name: 'broken.pdf', content: new Uint8Array([1, 2, 3, 4]), type: 'application/pdf' }));
    const brokenData = await broken.json();
    assert.equal(broken.status, 422);
    assert.match(brokenData.error, /\.txt or \.fountain/);

    const docx = await POST(formReq('/api/script/intake', { mode: 'enhance' }, { name: 'script.docx', content: 'hello' }));
    assert.equal(docx.status, 415);

    const savedPath = process.env.PATH;
    try {
      process.env.PATH = '/nonexistent-bin';
      const res = await POST(formReq('/api/script/intake', { mode: 'enhance' }, { name: 'script.pdf', content: makePdf(['INT. A - DAY']), type: 'application/pdf' }));
      const data = await res.json();
      assert.equal(res.status, 422);
      assert.match(data.error, /paste the script text or upload a \.txt or \.fountain/);
    } finally {
      process.env.PATH = savedPath;
    }
  });

  it('rejects uploads over 5 MB', async () => {
    const { POST } = await import('../app/api/script/intake/route');
    const big = 'a'.repeat(5 * 1024 * 1024 + 10);
    const res = await POST(formReq('/api/script/intake', { mode: 'enhance' }, { name: 'big.txt', content: big }));
    assert.equal(res.status, 413);
  });

  it('expand_to_seasons delegates to the Private Lab planner and validates seasonCount', async () => {
    const { POST } = await import('../app/api/script/intake/route');
    const res = await POST(jsonReq('/api/script/intake', { script: FOUNTAIN, mode: 'expand_to_seasons', seasonCount: 3 }));
    const data = await res.json();
    assert.equal(res.status, 200, JSON.stringify(data));
    assert.equal(data.mode, 'expand_to_seasons');
    assert.equal(data.result.mode, 'expand_to_seasons');
    assert.equal(data.result.seasonCount, 3);
    assert.equal(data.result.plan.seasons.length, 3);
    assert.equal(data.result.plan.access.tier, 'free');
    assert.equal(data.result.plan.savedToLab, false);
    assert.equal(data.creditsCharged, 0);
    const dflt = await (await POST(jsonReq('/api/script/intake', { script: FOUNTAIN, mode: 'expand_to_seasons' }))).json();
    assert.equal(dflt.result.seasonCount, 5);
    const pro = await (await POST(jsonReq('/api/script/intake', { script: FOUNTAIN, mode: 'expand_to_seasons', seasonCount: 5 }, proToken))).json();
    assert.equal(pro.result.plan.access.tier, 'pro');
    assert.deepEqual(pro.result.plan.unlockedSeasons, [1, 2, 3]);
    assert.equal((await POST(jsonReq('/api/script/intake', { script: FOUNTAIN, mode: 'expand_to_seasons', seasonCount: 6 }))).status, 400);
    assert.equal((await POST(jsonReq('/api/script/intake', { script: FOUNTAIN, mode: 'expand_to_seasons', seasonCount: 0 }))).status, 400);
    const form = await POST(formReq('/api/script/intake', { mode: 'expand_to_seasons', seasonCount: '2' }, { name: 'x.fountain', content: FOUNTAIN }));
    assert.equal((await form.json()).result.seasonCount, 2);
    assert.equal(await LabPlan.countDocuments({}), 0);
  });

  it('ships a standalone ScriptIntakeCard with the four choices and native / dry-run copy', () => {
    const card = readFileSync(new URL('../components/ScriptIntakeCard.tsx', import.meta.url), 'utf8');
    for (const label of ['Enhance only', 'Finish script', 'Produce full scenes + cast + assets', 'Expand to seasons']) assert.ok(card.includes(label), label);
    assert.ok(card.includes('Runs natively — no outside AI required'));
    assert.ok(card.includes('Dry run — zero credit spend'));
    assert.ok(card.includes('.fountain') && card.includes('.pdf'));
  });
});

describe('2. private lab: reorder, cast/dialogue edits, teleplay export', () => {
  let planId = '';
  type Season = { seasonNumber: number; episodes: Array<{ number: number; title: string; dialogueNote?: string }>; seasonCast?: string[]; castNotes?: string };

  it('saves a 5-season plan and lets the owner reorder episodes and edit cast/dialogue notes', async () => {
    const route = await import('../app/api/lab/seasons/route');
    const created = await route.POST(jsonReq('/api/lab/seasons', { script: FOUNTAIN, requestedSeasons: 5, save: true }, proToken));
    const data = await created.json();
    assert.equal(created.status, 201, JSON.stringify(data));
    assert.equal(data.saved.seasons.length, 5);
    planId = data.saved.id;

    const before1 = (data.saved.seasons as Season[]).find((s) => s.seasonNumber === 1)!;
    const titles = before1.episodes.map((e) => e.title);
    const n = titles.length;
    const order = [n, ...Array.from({ length: n - 1 }, (_, i) => i + 1)];
    const re = await route.PATCH(jsonReq('/api/lab/seasons', { id: planId, seasonNumber: 1, reorderEpisodes: order }, proToken, 'PATCH'));
    const reData = await re.json();
    assert.equal(re.status, 200, JSON.stringify(reData));
    const s1 = (reData.plan.seasons as Season[]).find((s) => s.seasonNumber === 1)!;
    assert.deepEqual(s1.episodes.map((e) => e.number), Array.from({ length: n }, (_, i) => i + 1));
    assert.equal(s1.episodes[0].title, titles[n - 1]);
    assert.equal(s1.episodes[1].title, titles[0]);

    for (const bad of [[1, 1, ...order.slice(2)], order.slice(1), [...order.slice(0, -1), 99], 'x']) {
      const r = await route.PATCH(jsonReq('/api/lab/seasons', { id: planId, seasonNumber: 1, reorderEpisodes: bad }, proToken, 'PATCH'));
      assert.equal(r.status, 400, JSON.stringify(bad));
    }

    const edit = await route.PATCH(
      jsonReq('/api/lab/seasons', { id: planId, seasonNumber: 1, seasonCast: ['Mara', 'Jonah', 'mara'], castNotes: 'Mara keeps the letter hidden.', episodeNumber: 1, dialogueNote: 'MARA: whisper the line, then hold.' }, proToken, 'PATCH')
    );
    const edited = await edit.json();
    assert.equal(edit.status, 200, JSON.stringify(edited));
    const e1 = (edited.plan.seasons as Season[]).find((s) => s.seasonNumber === 1)!;
    assert.deepEqual(e1.seasonCast, ['Mara', 'Jonah']);
    assert.equal(e1.castNotes, 'Mara keeps the letter hidden.');
    assert.equal(e1.episodes[0].dialogueNote, 'MARA: whisper the line, then hold.');
    assert.equal((await route.PATCH(jsonReq('/api/lab/seasons', { id: planId, seasonNumber: 1, seasonCast: 'Mara' }, proToken, 'PATCH'))).status, 400);
  });

  it('returns 404 to non-owners for reorder, edits, and export', async () => {
    const route = await import('../app/api/lab/seasons/route');
    assert.equal((await route.PATCH(jsonReq('/api/lab/seasons', { id: planId, seasonNumber: 1, reorderEpisodes: [1] }, otherToken, 'PATCH'))).status, 404);
    assert.equal((await route.PATCH(jsonReq('/api/lab/seasons', { id: planId, seasonNumber: 1, castNotes: 'hijack' }, otherToken, 'PATCH'))).status, 404);
    assert.equal((await route.GET(getReq('/api/lab/seasons?planId=' + planId + '&export=teleplay&season=1', otherToken))).status, 404);
    assert.equal((await route.GET(getReq('/api/lab/seasons?planId=' + planId + '&export=teleplay&season=1', null))).status, 401);
  });

  it('exports an owner season as a teleplay (text/plain or JSON)', async () => {
    const route = await import('../app/api/lab/seasons/route');
    const res = await route.GET(getReq('/api/lab/seasons?planId=' + planId + '&export=teleplay&season=1', proToken));
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type') || '', /text\/plain/);
    const text = await res.text();
    assert.match(text, /SEASON ARC/);
    assert.match(text, /CAST\nMara, Jonah/);
    assert.match(text, /EPISODE 1 — /);
    assert.match(text, /DIALOGUE NOTE: MARA: whisper the line, then hold\./);
    const json = await route.GET(getReq('/api/lab/seasons?planId=' + planId + '&export=teleplay&season=1&format=json', proToken));
    const j = await json.json();
    assert.equal(j.teleplay, text);
    assert.equal((await route.GET(getReq('/api/lab/seasons?planId=' + planId + '&export=teleplay&season=9', proToken))).status, 404);
    assert.equal((await route.GET(getReq('/api/lab/seasons?planId=' + planId + '&export=pdf', proToken))).status, 400);
    const list = await (await route.GET(getReq('/api/lab/seasons', proToken))).json();
    assert.equal(list.plans.length, 1);
  });

  it('exposes a high-agency tier note while keeping proposed caps separate from billing', async () => {
    assert.deepEqual({ ...PRIVATE_LAB_SEASON_LIMITS }, { free: 0, creator: 1, pro: 3, studio: 5 });
    assert.match(PRIVATE_LAB_TIER_NOTE, /every tier without needing an outside AI/);
    assert.match(PRIVATE_LAB_TIER_NOTE, /only govern saved Private Lab season volume/);
    const r = runScriptIntake({ script: FOUNTAIN, mode: 'expand_to_seasons', seasonCount: 2, tier: 'free' });
    assert.ok(r.ok && r.result.mode === 'expand_to_seasons');
    if (r.ok && r.result.mode === 'expand_to_seasons') {
      assert.equal(r.result.plan.access.tierNote, PRIVATE_LAB_TIER_NOTE);
      assert.equal(r.result.plan.access.limitsStatus, 'proposed_awaiting_approval');
    }
    const route = await import('../app/api/lab/seasons/route');
    const list = await (await route.GET(getReq('/api/lab/seasons', token))).json();
    assert.equal(list.access.tierNote, PRIVATE_LAB_TIER_NOTE);
  });
});

// ---------------------------------------------------------------------------
// Edit QA fixtures
// ---------------------------------------------------------------------------

function shot(index: number, startSec: number, endSec: number, extra: Partial<ShotAnalysis> = {}): ShotAnalysis {
  return {
    shotId: 'shot-' + (index + 1),
    index,
    startSec,
    endSec,
    keyframes: {},
    characters: [{ label: 'Mara', confidence: 0.9 }],
    objects: [],
    actions: ['steady'],
    lighting: 'day',
    cameraMotion: 'locked',
    motionIntensity: 0.5,
    dialogueText: '',
    ...extra,
  };
}

function analysis(shots: ShotAnalysis[], audio: Partial<VideoAnalysisIR['audioProfile']> = {}): VideoAnalysisIR {
  return {
    clipId: 'clip-parity',
    durationSec: shots.length ? Math.max(...shots.map((s) => s.endSec)) : 10,
    width: 1920,
    height: 1080,
    fps: 24,
    hasAudio: true,
    footageOrigin: 'ai_generated',
    styleProfile: 'cinematic',
    audioProfile: { lufs: -16, peakDb: -3, speechSegments: [], silenceRanges: [], musicCues: [], ...audio },
    shots,
  };
}

const SHOTS = [shot(0, 0, 5), shot(1, 5, 10), shot(2, 10, 15), shot(3, 15, 20)];

describe('3. smart editor quality report upgrades', () => {
  it('exempts intentional silence drops from dead air penalties', () => {
    const a = analysis(SHOTS, { speechSegments: [{ startSec: 0.2, endSec: 6 }, { startSec: 10, endSec: 19.8 }], silenceRanges: [{ startSec: 6.2, endSec: 9.8 }] });
    const penalized = buildEditQualityReport({ analysis: a });
    const dead = penalized.findings.find((f) => f.category === 'dead_air' && f.severity !== 'pass');
    assert.ok(dead, JSON.stringify(penalized.findings));
    assert.equal(dead?.severity, 'below_standard');

    const exempt = buildEditQualityReport({ analysis: a, intentionalSilenceRanges: [{ startSec: 6, endSec: 10 }] });
    assert.equal(exempt.findings.filter((f) => f.category === 'dead_air' && f.severity !== 'pass').length, 0);
    const kept = exempt.findings.find((f) => f.intentional && f.category === 'dead_air');
    assert.equal(kept?.severity, 'pass');
    assert.equal(kept?.fixAction, 'keep');
    assert.ok(exempt.overallScore > penalized.overallScore);
  });

  it('flags a silent cold open, respects intentional opens, and checks the ending cliffhanger', () => {
    const silentOpen = analysis(SHOTS, { speechSegments: [{ startSec: 5.2, endSec: 19 }], silenceRanges: [{ startSec: 0, endSec: 5 }] });
    const r = buildEditQualityReport({ analysis: silentOpen });
    const hook = r.findings.find((f) => f.category === 'hook' && /cold open/i.test(f.title));
    assert.ok(hook, JSON.stringify(r.findings));
    assert.notEqual(hook?.severity, 'pass');
    const intentional = buildEditQualityReport({ analysis: silentOpen, intentionalSilenceRanges: [{ startSec: 0, endSec: 5 }] });
    const ih = intentional.findings.find((f) => f.category === 'hook');
    assert.equal(ih?.severity, 'pass');
    assert.equal(ih?.intentional, true);

    const base = analysis(SHOTS, { speechSegments: [{ startSec: 0.2, endSec: 19.8 }] });
    const noCliff = buildEditQualityReport({ analysis: base, endingHook: { hasCliffhanger: false, note: 'Ends on a resolved dinner.' } });
    const end = noCliff.findings.find((f) => f.title === 'Ending has no cliffhanger');
    assert.equal(end?.severity, 'polish');
    assert.equal(end?.seekSec, 15);
    const cliff = buildEditQualityReport({ analysis: base, endingHook: { hasCliffhanger: true } });
    assert.equal(cliff.findings.find((f) => f.title === 'Ending cliffhanger present')?.severity, 'pass');
    const tail = buildEditQualityReport({ analysis: base, endingHook: { hasCliffhanger: true, tailSilenceSec: 3.5 } });
    assert.equal(tail.findings.find((f) => /trails off/.test(f.title))?.severity, 'below_standard');
  });

  it('records supplied visual flags as metadata and gives every finding a seekSec', () => {
    const base = analysis(SHOTS, { speechSegments: [{ startSec: 0.2, endSec: 19.8 }] });
    const r = buildEditQualityReport({
      analysis: base,
      visualFlags: [
        { startSec: 11, endSec: 12.5, shotId: 'shot-3', kind: 'character_drift', note: 'Mara hair changes' },
        { startSec: 16, endSec: 17, kind: 'continuity_break' },
      ],
    });
    const drift = r.findings.find((f) => /Character drift/.test(f.title));
    assert.equal(drift?.suppliedMetadata, true);
    assert.equal(drift?.shotId, 'shot-3');
    assert.equal(drift?.seekSec, 11);
    assert.match(drift?.reason || '', /Supplied check metadata/);
    assert.match(drift?.reason || '', /did not run its own vision analysis/);
    const brk = r.findings.find((f) => /Continuity break/.test(f.title));
    assert.equal(brk?.shotId, 'shot-4');
    assert.equal(brk?.severity, 'below_standard');
    for (const f of r.findings) assert.equal(typeof f.seekSec, 'number', f.id);
  });

  it('route accepts the new inputs, validates them, and the card renders Jump buttons', async () => {
    const { POST } = await import('../app/api/editor/quality-report/route');
    const a = analysis(SHOTS, { speechSegments: [{ startSec: 0.2, endSec: 6 }, { startSec: 10, endSec: 19.8 }], silenceRanges: [{ startSec: 6.2, endSec: 9.8 }] });
    const res = await POST(jsonReq('/api/editor/quality-report', {
      analysis: a,
      intentionalSilenceRanges: [{ startSec: 6, endSec: 10 }],
      endingHook: { hasCliffhanger: false },
      visualFlags: [{ startSec: 11, endSec: 12, kind: 'character_drift', shotId: 'shot-3' }],
    }));
    const data = await res.json();
    assert.equal(res.status, 200, JSON.stringify(data));
    assert.ok(data.findings.some((f: { intentional?: boolean }) => f.intentional));
    assert.ok(data.findings.every((f: { seekSec: unknown }) => typeof f.seekSec === 'number'));
    assert.equal((await POST(jsonReq('/api/editor/quality-report', { analysis: a, intentionalSilenceRanges: 'x' }))).status, 400);
    assert.equal((await POST(jsonReq('/api/editor/quality-report', { analysis: a, visualFlags: [{ startSec: 1, kind: 'nope' }] }))).status, 400);
    assert.equal((await POST(jsonReq('/api/editor/quality-report', { analysis: a, endingHook: { hasCliffhanger: 'yes' } }))).status, 400);
    const card = readFileSync(new URL('../components/EditQualityReportCard.tsx', import.meta.url), 'utf8');
    assert.ok(card.includes('onJumpToShot'));
    assert.ok(/>\s*Jump\s*</.test(card));
  });
});

describe('4. Claude MCP parity and sponsor-offset summary', () => {
  let nextId = 1;
  async function callTool(name: string, args: Record<string, unknown>, bearer = token) {
    const { POST } = await import('../app/api/mcp/route');
    const res = await POST(jsonReq('/api/mcp', { jsonrpc: '2.0', id: nextId++, method: 'tools/call', params: { name, arguments: args } }, bearer));
    const data = await res.json();
    return data.result?.structuredContent ?? data;
  }

  it('MCP intake_script_dry_run matches native POST /api/script/intake for all four modes', async () => {
    const { POST } = await import('../app/api/script/intake/route');
    for (const bearer of [token, proToken]) {
      for (const mode of ['enhance', 'finish', 'produce_package', 'expand_to_seasons']) {
        const body = { script: FOUNTAIN, mode, ...(mode === 'expand_to_seasons' ? { seasonCount: 4 } : {}) };
        const native = await (await POST(jsonReq('/api/script/intake', body, bearer))).json();
        const mcp = await callTool('intake_script_dry_run', body, bearer);
        assert.deepEqual(Object.keys(mcp).sort(), Object.keys(native).sort(), mode);
        assert.deepEqual(mcp, native, mode);
      }
    }
    const { MCP_TOOLS } = await import('../lib/mcp');
    const intake = MCP_TOOLS.find((t) => t.name === 'intake_script_dry_run')!;
    const props = (intake.inputSchema as { properties: { mode: { enum: string[] }; seasonCount?: unknown } }).properties;
    assert.ok(props.mode.enum.includes('expand_to_seasons'));
    assert.ok(props.seasonCount);
    const bad = await callTool('intake_script_dry_run', { script: FOUNTAIN, mode: 'expand_to_seasons', seasonCount: 7 });
    assert.ok(bad.ok !== true);
  });

  it('MCP audit_edit_quality accepts intentional silence, ending hook, and visual flags', async () => {
    const a = analysis(SHOTS, { speechSegments: [{ startSec: 0.2, endSec: 6 }, { startSec: 10, endSec: 19.8 }], silenceRanges: [{ startSec: 6.2, endSec: 9.8 }] });
    const args = { analysis: a, intentionalSilenceRanges: [{ startSec: 6, endSec: 10 }], endingHook: { hasCliffhanger: true }, visualFlags: [{ startSec: 2, endSec: 3, kind: 'visual_artifact' }] };
    const mcp = await callTool('audit_edit_quality', args);
    const { POST } = await import('../app/api/editor/quality-report/route');
    const native = await (await POST(jsonReq('/api/editor/quality-report', args))).json();
    assert.deepEqual(mcp, native);
  });

  it('estimate_episode_budget returns sponsor-offset math only when a slot price is supplied', async () => {
    const none = await callTool('estimate_episode_budget', { durationMinutes: 15 });
    assert.equal(none.sponsorOffset.sponsorSlotPriceUsd, null);
    assert.equal('episodesToBreakEven' in none.sponsorOffset, false);
    assert.equal('remainingNetCostUsd' in none.sponsorOffset, false);
    assert.equal(none.path, 'draft -> voice_critic -> final');
    assert.equal(none.nativeStudioAvailable, true);
    assert.equal(none.outsideAiRequired, false);
    assert.doesNotMatch(JSON.stringify(none), /149/);

    const cost = none.estimatedCogsWithRetakesUsd as number;
    const withSlot = await callTool('estimate_episode_budget', { durationMinutes: 15, sponsorSlotPriceUsd: 20 });
    const so = withSlot.sponsorOffset;
    assert.equal(so.sponsorSlotPriceUsd, 20);
    assert.equal(so.episodeCostUsd, cost);
    assert.equal(so.remainingNetCostUsd, Math.round(Math.max(0, cost - 20) * 100) / 100);
    assert.equal(so.sponsorSlotsToBreakEven, Math.ceil(cost / 20));
    assert.equal(so.episodesToBreakEven, Math.floor(20 / cost));
    assert.match(so.note, /not guaranteed/);
    const big = await callTool('estimate_episode_budget', { durationMinutes: 15, sponsorSlotPriceUsd: cost * 3 });
    assert.equal(big.sponsorOffset.remainingNetCostUsd, 0);
    assert.equal(big.sponsorOffset.episodesToBreakEven, 3);
    const badPrice = await callTool('estimate_episode_budget', { durationMinutes: 15, sponsorSlotPriceUsd: -1 });
    assert.ok(badPrice.ok !== true);
  });
});

describe('5. guardrails', () => {
  it('adds no banned word on changed lines, touches no billing files, and made zero network calls', () => {
    const cwd = new URL('..', import.meta.url).pathname;
    let diff = execFileSync('git', ['diff', '10521a3', '--', '.'], { cwd, encoding: 'utf8', maxBuffer: 20 * 1024 * 1024 });
    const untracked = execFileSync('git', ['ls-files', '--others', '--exclude-standard'], { cwd, encoding: 'utf8' }).split('\n').filter(Boolean);
    for (const f of untracked) diff += '\n' + readFileSync(new URL('../' + f, import.meta.url), 'utf8').split('\n').map((l) => '+' + l).join('\n');
    const added = diff.split('\n').filter((l) => l.startsWith('+') && !l.startsWith('+++'));
    const banned = new RegExp('\\b' + 'ind' + 'ie\\b', 'i');
    assert.equal(added.filter((l) => banned.test(l)).length, 0);
    const names = execFileSync('git', ['diff', '--name-only', '10521a3'], { cwd, encoding: 'utf8' }) + '\n' + untracked.join('\n');
    assert.doesNotMatch(names, /billing|plans|stripe|cost\.ts/i);
    assert.equal(networkCalls, 0);
  });
});
