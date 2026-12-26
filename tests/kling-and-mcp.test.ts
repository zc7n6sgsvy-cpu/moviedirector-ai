import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { NextRequest } from 'next/server';

import { listVideoEngines } from '../lib/video/catalog';
import { engineSpec, engineConfigured, clampEngineDuration } from '../lib/video/engines';
import { resolveEngine } from '../lib/video/router';
import { resolveVideoProvider } from '../lib/video';
import { klingConfigured, planKlingDispatch, klingLiveDispatchReady } from '../lib/video/kling-provider';
import { MCP_TOOLS } from '../lib/mcp';

const SECRET_ENV = ['KLING_API_KEY', 'XAI_API_KEY', 'REPLICATE_API_TOKEN', 'JWT_SECRET'];

describe('kling 4.5 main engine catalog', () => {
  const saved: Record<string, string | undefined> = {};
  before(() => {
    for (const key of SECRET_ENV) saved[key] = process.env[key];
  });
  after(() => {
    for (const key of SECRET_ENV) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  });

  it('lists kling-4.5 in the main catalog under the More engines group', () => {
    const kling = listVideoEngines().find((e) => e.id === 'kling-4.5');
    assert.ok(kling, 'kling-4.5 missing from catalog');
    assert.equal(kling!.label, 'Kling 4.5');
    assert.equal(kling!.provider, 'kling');
    assert.equal(engineSpec('kling-4.5')?.requiredEnv[0], 'KLING_API_KEY');
    assert.ok(!kling!.id.startsWith('grok-imagine-video') && !kling!.id.includes('seedance'));
    const picker = readFileSync(new URL('../components/EnginePicker.tsx', import.meta.url), 'utf8');
    assert.match(picker, /More engines/);
  });

  it('is unconfigured (Coming soon) without KLING_API_KEY and configured with it', () => {
    delete process.env.KLING_API_KEY;
    let kling = listVideoEngines().find((e) => e.id === 'kling-4.5')!;
    assert.equal(kling.enabled, false);
    assert.equal(kling.disabledReason, 'Coming soon');
    assert.equal(klingConfigured(), false);
    assert.equal(engineConfigured(engineSpec('kling-4.5')!), false);

    process.env.KLING_API_KEY = 'test-kling-secret-value';
    kling = listVideoEngines().find((e) => e.id === 'kling-4.5')!;
    assert.equal(kling.enabled, true);
    assert.equal(kling.disabledReason, undefined);
    assert.equal(klingConfigured(), true);
  });

  it('falls back to Grok Imagine for kling-4.5 whether or not the key is set, and never leaks the key', async () => {
    for (const key of [undefined, 'test-kling-secret-value']) {
      if (key === undefined) delete process.env.KLING_API_KEY;
      else process.env.KLING_API_KEY = key;
      for (const opts of [
        { trialEligible: false, paidAccess: true },
        { trialEligible: true, paidAccess: false },
      ]) {
        const resolved = resolveEngine('kling-4.5', opts);
        assert.equal(resolved.requested, 'kling-4.5');
        assert.ok(resolved.used.startsWith('grok-imagine-video'), resolved.used);
        assert.equal(resolved.fallback?.reason, 'not_configured');
      }
      const plan = planKlingDispatch({
        prompt: 'A quiet kitchen at dawn',
        duration: 60,
        resolution: '480p',
        referenceImageUrls: Array.from({ length: 12 }, (_, i) => `https://cdn.example/ref-${i}.png`),
      });
      assert.equal(plan.dispatched, false);
      assert.equal(plan.dryRun, true);
      assert.equal(plan.durationSec, 45);
      assert.equal((plan.payload.reference_images as string[]).length, 9);
      assert.equal(plan.payload.intro_optimization, true);
      assert.equal(plan.payload.draft_mode, true);
      assert.equal(plan.status, key ? 'dry_run_only' : 'coming_soon');
      assert.equal(JSON.stringify(plan).includes('test-kling-secret-value'), false);
      assert.equal(JSON.stringify(listVideoEngines()).includes('test-kling-secret-value'), false);
    }
    assert.equal(klingLiveDispatchReady(), false);
    assert.equal(clampEngineDuration('kling-4.5', 1), 3);
  });

  it('routes kling-4.5 to a gated provider stub that refuses without network calls', async () => {
    const provider = resolveVideoProvider('kling-4.5');
    assert.equal(provider.id, 'kling');
    const realFetch = globalThis.fetch;
    let calls = 0;
    globalThis.fetch = (async () => {
      calls++;
      throw new Error('network disabled');
    }) as typeof fetch;
    try {
      process.env.KLING_API_KEY = 'test-kling-secret-value';
      await assert.rejects(provider.generate({ prompt: 'x', model: 'kling-4.5' }), (err: Error) => {
        assert.equal(err.message.includes('test-kling-secret-value'), false);
        return true;
      });
      assert.equal(calls, 0);
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});

describe('MCP endpoint', () => {
  let mongod: MongoMemoryServer;
  let token: string;
  let otherToken: string;
  let projectId: string;
  let otherProjectId: string;
  let userId: string;
  const realFetch = globalThis.fetch;
  let networkCalls = 0;
  let nextId = 1;

  function req(body: unknown, bearer: string | null = token, method = 'POST', raw?: string) {
    return new NextRequest('http://localhost/api/mcp', {
      method,
      headers: { 'content-type': 'application/json', ...(bearer ? { authorization: 'Bearer ' + bearer } : {}) },
      ...(method === 'POST' ? { body: raw ?? JSON.stringify(body) } : {}),
    });
  }

  async function rpc(method: string, params?: unknown, bearer: string | null = token) {
    const { POST } = await import('../app/api/mcp/route');
    const res = await POST(req({ jsonrpc: '2.0', id: nextId++, method, ...(params !== undefined ? { params } : {}) }, bearer));
    return { res, data: await res.json() };
  }

  async function callTool(name: string, args: Record<string, unknown> = {}, bearer: string | null = token) {
    const { res, data } = await rpc('tools/call', { name, arguments: args }, bearer);
    return { res, data, result: data.result?.structuredContent };
  }

  before(async () => {
    mongod = await MongoMemoryServer.create();
    process.env.MONGODB_URI = mongod.getUri('moviedirector-mcp');
    process.env.JWT_SECRET = 'test-secret';
    globalThis.fetch = (async () => {
      networkCalls++;
      throw new Error('Network disabled in MCP tests');
    }) as typeof fetch;
    const dbConnect = (await import('../lib/mongodb')).default;
    await dbConnect();
    const User = (await import('../models/User')).default;
    const Project = (await import('../models/Project')).default;
    const user = await User.create({ username: 'mcpdir', passwordHash: 'hash', plan: 'free', creditBalance: 50 });
    const other = await User.create({ username: 'mcpother', passwordHash: 'hash', plan: 'free', creditBalance: 50 });
    userId = user._id.toString();
    token = jwt.sign({ userId, username: 'mcpdir' }, 'test-secret');
    otherToken = jwt.sign({ userId: other._id.toString(), username: 'mcpother' }, 'test-secret');
    const project = await Project.create({
      userId: user._id,
      title: 'MCP test',
      logline: 'MCP',
      type: 'sitcom',
      shots: [
        { id: 's1', number: 1, description: 'Mara enters the kitchen', camera: 'wide', duration: 5, imageUrl: 'https://cdn.example/s1.jpg' },
        { id: 's2', number: 2, description: 'Mara sits at the table', camera: 'medium', duration: 5 },
      ],
    });
    projectId = project._id.toString();
    const otherProject = await Project.create({ userId: other._id, title: 'Other', logline: 'Other', type: 'sitcom' });
    otherProjectId = otherProject._id.toString();
  });

  after(async () => {
    globalThis.fetch = realFetch;
    await mongoose.disconnect();
    await mongod.stop();
  });

  it('rejects unauthenticated POST and GET with 401', async () => {
    const { POST, GET } = await import('../app/api/mcp/route');
    const post = await POST(req({ jsonrpc: '2.0', id: 1, method: 'ping' }, null));
    assert.equal(post.status, 401);
    const bad = await POST(req({ jsonrpc: '2.0', id: 1, method: 'ping' }, 'not-a-token'));
    assert.equal(bad.status, 401);
    const get = await GET(req(undefined, null, 'GET'));
    assert.equal(get.status, 401);
  });

  it('GET returns authenticated metadata with dryRunOnly', async () => {
    const { GET } = await import('../app/api/mcp/route');
    const res = await GET(req(undefined, token, 'GET'));
    const data = await res.json();
    assert.equal(res.status, 200);
    assert.equal(data.name, 'moviedirector-ai');
    assert.ok(data.protocolVersion);
    assert.equal(data.dryRunOnly, true);
    assert.equal(data.tools.length, 14);
  });

  it('handles initialize and ping', async () => {
    const init = await rpc('initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 't', version: '1' } });
    assert.equal(init.res.status, 200);
    assert.equal(init.data.jsonrpc, '2.0');
    assert.equal(init.data.result.protocolVersion, '2025-03-26');
    assert.ok(init.data.result.capabilities.tools);
    assert.equal(init.data.result.serverInfo.name, 'moviedirector-ai');
    const ping = await rpc('ping');
    assert.deepEqual(ping.data.result, {});
  });

  it('accepts notifications with 202 and no body', async () => {
    const { POST } = await import('../app/api/mcp/route');
    const res = await POST(req({ jsonrpc: '2.0', method: 'notifications/initialized' }));
    assert.equal(res.status, 202);
  });

  it('lists the eleven focused tools', async () => {
    const { data } = await rpc('tools/list');
    const names = data.result.tools.map((t: { name: string }) => t.name).sort();
    assert.deepEqual(names, ['audit_edit_quality', 'check_autopilot_budget_guard', 'create_universe_dry_run', 'critique_voice_script', 'estimate_episode_budget', 'generate_universe_package_dry_run', 'intake_script_dry_run', 'list_engines', 'plan_autopilot_pipeline', 'plan_private_lab_seasons', 'queue_shot_dry_run', 'resolve_universe_refs', 'scan_bridges', 'stage_autopilot_universe_draft']);
    assert.equal(MCP_TOOLS.length, 14);
    for (const tool of data.result.tools) assert.equal(tool.inputSchema.type, 'object');
  });

  it('returns proper JSON-RPC errors for invalid JSON, unknown methods, and bad params', async () => {
    const { POST } = await import('../app/api/mcp/route');
    const parse = await POST(req(undefined, token, 'POST', '{not json'));
    assert.equal(parse.status, 400);
    assert.equal((await parse.json()).error.code, -32700);

    const invalid = await POST(req({ id: 9, method: 'ping' }));
    assert.equal((await invalid.json()).error.code, -32600);

    const unknown = await rpc('resources/list');
    assert.equal(unknown.data.error.code, -32601);

    const noName = await rpc('tools/call', {});
    assert.equal(noName.data.error.code, -32602);

    const unknownTool = await rpc('tools/call', { name: 'delete_everything', arguments: {} });
    assert.equal(unknownTool.data.error.code, -32602);

    const badArgs = await rpc('tools/call', { name: 'list_engines', arguments: 'nope' });
    assert.equal(badArgs.data.error.code, -32602);

    const missingText = await callTool('critique_voice_script', {});
    assert.equal(missingText.data.error.code, -32602);

    const badDuration = await callTool('estimate_episode_budget', { durationMinutes: -4 });
    assert.equal(badDuration.data.error.code, -32602);
  });

  it('list_engines includes kling-4.5 with configured state and no secrets', async () => {
    const saved = process.env.KLING_API_KEY;
    delete process.env.KLING_API_KEY;
    try {
      let { result } = await callTool('list_engines');
      let kling = result.engines.find((e: { id: string }) => e.id === 'kling-4.5');
      assert.ok(kling);
      assert.equal(kling.configured, false);
      assert.equal(kling.status, 'coming_soon');
      assert.equal(kling.group, 'More engines');
      assert.equal(kling.provider, 'kling');

      process.env.KLING_API_KEY = 'test-kling-secret-value';
      ({ result } = await callTool('list_engines'));
      kling = result.engines.find((e: { id: string }) => e.id === 'kling-4.5');
      assert.equal(kling.configured, true);
      assert.equal(kling.liveDispatch, false);
      const text = JSON.stringify(result);
      assert.equal(text.includes('test-kling-secret-value'), false);
      assert.equal(text.includes('KLING_API_KEY'), false);
      assert.equal(text.includes(token), false);
    } finally {
      if (saved === undefined) delete process.env.KLING_API_KEY;
      else process.env.KLING_API_KEY = saved;
    }
  });

  it('estimate_episode_budget returns read-only episode economy math', async () => {
    const { result } = await callTool('estimate_episode_budget', { durationMinutes: 15, hybridStretch: 1.5, planUsd: 39 });
    assert.equal(result.ok, true);
    assert.equal(result.readOnly, true);
    assert.equal(result.assembledMinutes, 15);
    assert.equal(result.pureFinalMinutes, 10);
    assert.equal(result.pureFinalSeconds, 600);
    assert.equal(result.estimatedPureCogsUsd, 30);
    assert.equal(result.estimatedCogsWithRetakesUsd, 45);
    assert.equal(result.planComparison.planUsd, 39);
    const secs = await callTool('estimate_episode_budget', { durationSec: 720 });
    assert.equal(secs.result.assembledMinutes, 12);
  });

  it('scan_bridges finds gaps on inline shots and on an owned project', async () => {
    const inline = await callTool('scan_bridges', {
      title: 'Inline',
      shots: [
        { id: 'a', number: 1, description: 'A', imageUrl: 'https://cdn.example/a.jpg' },
        { id: 'b', number: 2, description: 'B' },
        { id: 'br', number: 3, description: 'Bridge', shotKind: 'transition', isTransition: true },
        { id: 'c', number: 4, description: 'C' },
      ],
    });
    assert.equal(inline.result.ok, true, JSON.stringify(inline.data));
    assert.equal(inline.result.pairs.length, 2);
    assert.equal(inline.result.pairs[0].needsBridge, true);
    assert.equal(inline.result.pairs[1].hasBridge, true);
    assert.equal(inline.result.gaps, 1);

    const scenes = await callTool('scan_bridges', {
      scenes: [{ id: 'sc1', shots: [{ id: 'a', description: 'A' }, { id: 'b', description: 'B' }] }],
    });
    assert.equal(scenes.result.gaps, 1);

    const owned = await callTool('scan_bridges', { projectId });
    assert.equal(owned.result.ok, true, JSON.stringify(owned.data));
    assert.equal(owned.result.gaps, 1);
    assert.equal(owned.result.pairs[0].brief.canGenerateStill, true);
  });

  it('enforces project ownership for every tool that accepts projectId', async () => {
    for (const name of ['estimate_episode_budget', 'scan_bridges', 'critique_voice_script', 'queue_shot_dry_run']) {
      const args: Record<string, unknown> = { projectId: otherProjectId };
      if (name === 'critique_voice_script') args.text = 'Hello there.';
      if (name === 'queue_shot_dry_run') Object.assign(args, { engine: 'kling-4.5', prompt: 'A shot' });
      const denied = await callTool(name, args);
      assert.equal(denied.data.result.isError, true, name + ' ' + JSON.stringify(denied.data));
      assert.equal(denied.result.status, 404, name);
      const invalid = await callTool(name, { ...args, projectId: 'nope' });
      assert.equal(invalid.result.status, 400, name);
    }
    const other = await callTool('scan_bridges', { projectId }, otherToken);
    assert.equal(other.result.status, 404);
  });

  it('critique_voice_script flags stage directions and flat emotional delivery', async () => {
    const stage = await callTool('critique_voice_script', { text: '(sighs) Fine, whatever.' });
    assert.equal(stage.result.status, 'review');
    assert.ok(stage.result.strippedStages.includes('(sighs)'));
    assert.equal(stage.result.sanitized, 'Fine, whatever.');

    const flat = await callTool('critique_voice_script', { text: 'Get out of my sight.', expectedEmotion: 'angry' });
    assert.equal(flat.result.status, 'review');
    assert.ok(flat.result.reasons.some((r: string) => /angry/.test(r)));

    const ok = await callTool('critique_voice_script', { text: '<loud>Get out of my sight.</loud>', expectedEmotion: 'angry' });
    assert.equal(ok.result.status, 'pass');
    assert.equal(ok.result.free, true);
  });

  it('queue_shot_dry_run always returns dispatched: false and charges nothing', async () => {
    const User = (await import('../models/User')).default;
    const before = await User.findById(userId).select('creditBalance').lean<{ creditBalance: number }>();
    const callsBefore = networkCalls;

    const cases: Array<Record<string, unknown>> = [
      { engine: 'kling-4.5', prompt: 'Mara opens the door', duration: 8, castRefs: ['mara'], continuityRefs: ['https://cdn.example/a.jpg'], projectId },
      { engine: 'grok-imagine-video-1.5', prompt: 'Wide shot of the kitchen' },
      { engine: 'unknown-engine', prompt: 'x' },
      { engine: 'kling-4.5' },
      { prompt: 'missing engine' },
      { engine: 'kling-4.5', prompt: 'bad duration', duration: -3 },
    ];
    process.env.KLING_API_KEY = 'test-kling-secret-value';
    try {
      for (const args of cases) {
        const { result } = await callTool('queue_shot_dry_run', args);
        assert.equal(result.dispatched, false, JSON.stringify(result));
        assert.equal(result.dryRun, true);
        assert.equal(result.charged, false);
        assert.equal(result.creditsCharged, 0);
        assert.equal(JSON.stringify(result).includes('test-kling-secret-value'), false);
      }
      const kling = await callTool('queue_shot_dry_run', cases[0]);
      assert.equal(kling.result.ok, true);
      assert.equal(kling.result.engine, 'kling-4.5');
      assert.equal(kling.result.klingPlan.status, 'dry_run_only');
      assert.deepEqual(kling.result.castRefs, ['mara']);
      const bad = await callTool('queue_shot_dry_run', cases[2]);
      assert.equal(bad.result.ok, false);
      assert.equal(bad.data.result.isError, true);
    } finally {
      delete process.env.KLING_API_KEY;
    }
    const afterUser = await User.findById(userId).select('creditBalance').lean<{ creditBalance: number }>();
    assert.equal(afterUser!.creditBalance, before!.creditBalance);
    assert.equal(networkCalls, callsBefore);
  });
});

describe('banned wording', () => {
  it('adds no banned word on changed or added lines', () => {
    const cwd = new URL('..', import.meta.url).pathname;
    const diff = execFileSync('git', ['diff', 'dab7ab2', '--', '.'], { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    const untracked = execFileSync('git', ['ls-files', '--others', '--exclude-standard'], { cwd, encoding: 'utf8' })
      .split('\n')
      .filter(Boolean)
      .map((f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8').split('\n').map((l) => '+' + l).join('\n'))
      .join('\n');
    const added = (diff + '\n' + untracked).split('\n').filter((l) => l.startsWith('+') && !l.startsWith('+++'));
    const banned = new RegExp('\\b' + 'ind' + 'ie' + '\\b', 'i');
    assert.equal(added.filter((l) => banned.test(l)).length, 0);
  });
});
