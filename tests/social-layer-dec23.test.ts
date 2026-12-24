/**
 * Social layer tests (Dec 23).
 * - Pure helper tests: mentions, media validation, reply trees.
 * - Route handler tests against an in-process MongoMemoryServer (real DB writes,
 *   no live Mongo/Blob). Blob upload success is not exercised (no Blob token).
 */
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { NextRequest } from 'next/server';

import { extractMentions, splitTextWithMentions, validateMediaItems, buildReplyTree } from '@/lib/social';
import { signAuthToken } from '@/lib/auth';
import User from '@/models/User';
import Follow from '@/models/Follow';
import SocialPost from '@/models/SocialPost';
import SocialReply from '@/models/SocialReply';
import SocialLike from '@/models/SocialLike';
import Notification from '@/models/Notification';

import { GET as postsGet, POST as postsPost } from '@/app/api/social/posts/route';
import { GET as postGet, DELETE as postDelete } from '@/app/api/social/posts/[postId]/route';
import { POST as repliesPost } from '@/app/api/social/posts/[postId]/replies/route';
import { POST as likesPost } from '@/app/api/social/likes/route';
import { POST as uploadPost } from '@/app/api/social/upload/route';
import { GET as creatorsGet } from '@/app/api/social/creators/route';
import { POST as followPost } from '@/app/api/users/[username]/follow/route';
import { GET as followsGet } from '@/app/api/users/[username]/follows/route';
import { GET as profileGet } from '@/app/api/users/[username]/route';
import { GET as notifGet, POST as notifReadOnRoot, DELETE as notifDelete } from '@/app/api/notifications/route';
import { POST as notifRead } from '@/app/api/notifications/read/route';

function req(
  path: string,
  init: { method?: string; token?: string; body?: unknown; raw?: string; form?: FormData } = {}
) {
  const headers: Record<string, string> = {};
  if (init.token) headers.Authorization = `Bearer ${init.token}`;
  let body: string | FormData | undefined;
  if (init.form) body = init.form;
  else if (init.raw !== undefined) {
    body = init.raw;
    headers['Content-Type'] = 'application/json';
  } else if (init.body !== undefined) {
    body = JSON.stringify(init.body);
    headers['Content-Type'] = 'application/json';
  }
  return new NextRequest(`http://localhost${path}`, { method: init.method || 'GET', headers, body });
}
const ctx = <T extends Record<string, string>>(p: T) => ({ params: Promise.resolve(p) });

// ---------- Pure helpers ----------

describe('extractMentions', () => {
  it('lowercases, dedupes, and bounds to 10', () => {
    assert.deepEqual(extractMentions('Hi @Ryan and @ryan, meet @Director_2!'), ['ryan', 'director_2']);
    const many = Array.from({ length: 15 }, (_, i) => `@user${String(i).padStart(2, '0')}`).join(' ');
    assert.equal(extractMentions(many).length, 10);
  });
  it('ignores emails, short handles, and overlong handles', () => {
    assert.deepEqual(extractMentions('mail me at bob@example.com'), []);
    assert.deepEqual(extractMentions('@ab @' + 'a'.repeat(25)), []);
    assert.deepEqual(extractMentions(''), []);
  });
});

describe('splitTextWithMentions', () => {
  it('splits text and mentions while preserving order', () => {
    assert.deepEqual(splitTextWithMentions('Hey @ryan, nice cut'), [
      { type: 'text', value: 'Hey ' },
      { type: 'mention', value: '@ryan' },
      { type: 'text', value: ', nice cut' },
    ]);
  });
  it('keeps HTML/script payloads as inert plain text segments (XSS safety)', () => {
    const payload = '<script>alert(1)</script> @ryan <img src=x onerror=alert(2)>';
    const segs = splitTextWithMentions(payload);
    assert.equal(segs.map((s) => s.value).join(''), payload);
    assert.equal(segs.filter((s) => s.type === 'mention').length, 1);
    for (const s of segs) assert.ok(s.type === 'text' || s.type === 'mention');
  });
  it('handles empty input', () => {
    assert.deepEqual(splitTextWithMentions(''), []);
  });
});

describe('validateMediaItems', () => {
  const png = { url: 'https://abc.public.blob.vercel-storage.com/a.png', kind: 'image', contentType: 'image/png', sizeBytes: 1024 };
  const mp4 = { url: 'https://abc.public.blob.vercel-storage.com/a.mp4', kind: 'video', contentType: 'video/mp4', sizeBytes: 2048 };
  it('accepts safe https PNG and MP4', () => {
    const r = validateMediaItems([png, mp4], 4);
    assert.equal(r.ok, true);
    if (r.ok) assert.equal(r.media.length, 2);
  });
  it('rejects http, private IPs, SVG, executables, and oversized files', () => {
    assert.equal(validateMediaItems([{ ...png, url: 'http://example.com/a.png' }]).ok, false);
    assert.equal(validateMediaItems([{ ...png, url: 'https://127.0.0.1/a.png' }]).ok, false);
    assert.equal(validateMediaItems([{ ...png, url: 'https://169.254.169.254/a.png' }]).ok, false);
    assert.equal(validateMediaItems([{ ...png, url: 'javascript:alert(1)' }]).ok, false);
    assert.equal(validateMediaItems([{ ...png, contentType: 'image/svg+xml' }]).ok, false);
    assert.equal(validateMediaItems([{ ...png, contentType: 'text/html' }]).ok, false);
    assert.equal(validateMediaItems([{ ...png, sizeBytes: 5 * 1024 * 1024 + 1 }]).ok, false);
    assert.equal(validateMediaItems([{ ...mp4, sizeBytes: 25 * 1024 * 1024 + 1 }]).ok, false);
    assert.equal(validateMediaItems([{ ...png, kind: 'video' }]).ok, false);
  });
  it('enforces max item counts per post/reply', () => {
    assert.equal(validateMediaItems([png, png, png, png, png], 4).ok, false);
    assert.equal(validateMediaItems([png, png, png], 2).ok, false);
    assert.equal(validateMediaItems('nope').ok, false);
    assert.deepEqual(validateMediaItems(undefined), { ok: true, media: [] });
  });
});

describe('buildReplyTree', () => {
  it('nests replies, keeps sibling order oldest-first, and computes depth', () => {
    const tree = buildReplyTree([
      { id: 'b', parentReplyId: null, createdAt: '2026-01-02T00:00:00Z' },
      { id: 'a', parentReplyId: null, createdAt: '2026-01-01T00:00:00Z' },
      { id: 'a2', parentReplyId: 'a', createdAt: '2026-01-03T00:00:00Z' },
      { id: 'a1', parentReplyId: 'a', createdAt: '2026-01-02T12:00:00Z' },
      { id: 'a1x', parentReplyId: 'a1', createdAt: '2026-01-04T00:00:00Z' },
    ]);
    assert.deepEqual(tree.map((n) => n.id), ['a', 'b']);
    assert.deepEqual(tree[0].children.map((n) => n.id), ['a1', 'a2']);
    assert.equal(tree[0].children[0].children[0].id, 'a1x');
    assert.equal(tree[0].children[0].children[0].depth, 2);
  });
  it('promotes orphans and cyclic parents to roots without dropping replies', () => {
    const tree = buildReplyTree([
      { id: 'x', parentReplyId: 'missing' },
      { id: 'y', parentReplyId: 'z' },
      { id: 'z', parentReplyId: 'y' },
      { id: 'self', parentReplyId: 'self' },
    ]);
    const ids = new Set<string>();
    const walk = (nodes: typeof tree) => nodes.forEach((n) => { ids.add(n.id); walk(n.children); });
    walk(tree);
    assert.deepEqual([...ids].sort(), ['self', 'x', 'y', 'z']);
    assert.ok(tree.some((n) => n.id === 'x'));
  });
});

// ---------- Route handlers (in-process Mongo) ----------

describe('social routes', () => {
  let mongod: MongoMemoryServer;
  const users: Record<string, { id: string; token: string }> = {};

  before(async () => {
    mongod = await MongoMemoryServer.create();
    process.env.MONGODB_URI = mongod.getUri('moviedirector-social');
    process.env.JWT_SECRET = 'test-secret';
    delete process.env.BLOB_READ_WRITE_TOKEN;
    await mongoose.disconnect();
    const g = global as typeof globalThis & { mongoose?: { conn: unknown; promise: unknown } };
    if (g.mongoose) {
      g.mongoose.conn = null;
      g.mongoose.promise = null;
    }
    await mongoose.connect(process.env.MONGODB_URI);
    for (const username of ['alice', 'bob', 'carol']) {
      const u = await User.create({ username, passwordHash: 'x', displayName: username.toUpperCase() });
      users[username] = { id: u._id.toString(), token: signAuthToken({ userId: u._id.toString(), username }) };
    }
    await Promise.all([Follow.init(), SocialLike.init()]);
  });

  after(async () => {
    await mongoose.disconnect();
    await mongod?.stop();
  });

  it('returns 401 for unauthenticated calls on every protected social route', async () => {
    const id = new mongoose.Types.ObjectId().toString();
    const calls: Array<[string, Promise<Response>]> = [
      ['POST posts', postsPost(req('/api/social/posts', { method: 'POST', body: { content: 'hi' } }))],
      ['POST upload', uploadPost(req('/api/social/upload', { method: 'POST' }))],
      ['POST likes', likesPost(req('/api/social/likes', { method: 'POST', body: { targetType: 'post', targetId: id } }))],
      ['POST replies', repliesPost(req(`/api/social/posts/${id}/replies`, { method: 'POST', body: { content: 'hi' } }), ctx({ postId: id }))],
      ['DELETE post', postDelete(req(`/api/social/posts/${id}`, { method: 'DELETE' }), ctx({ postId: id }))],
      ['POST follow', followPost(req('/api/users/bob/follow', { method: 'POST' }), ctx({ username: 'bob' }))],
      ['GET notifications', notifGet(req('/api/notifications'))],
      ['POST notifications', notifReadOnRoot(req('/api/notifications', { method: 'POST', body: { all: true } }))],
      ['POST notifications/read', notifRead(req('/api/notifications/read', { method: 'POST', body: { all: true } }))],
      ['DELETE notifications', notifDelete(req('/api/notifications', { method: 'DELETE', body: { all: true } }))],
    ];
    for (const [name, p] of calls) {
      const res = await p;
      assert.equal(res.status, 401, `${name} should be 401`);
    }
  });

  it('rejects malformed JSON, empty posts, and invalid shared ids', async () => {
    const t = users.alice.token;
    assert.equal((await postsPost(req('/api/social/posts', { method: 'POST', token: t, raw: '{bad json' }))).status, 400);
    assert.equal((await postsPost(req('/api/social/posts', { method: 'POST', token: t, body: { content: '   ' } }))).status, 400);
    assert.equal((await postsPost(req('/api/social/posts', { method: 'POST', token: t, body: { content: 'x'.repeat(2001) } }))).status, 400);
    assert.equal((await postsPost(req('/api/social/posts', { method: 'POST', token: t, body: { content: 'hi', sharedFilmId: 'nope' } }))).status, 400);
    assert.equal((await postsPost(req('/api/social/posts', { method: 'POST', token: t, body: { content: 'hi', sharedChannelId: new mongoose.Types.ObjectId().toString() } }))).status, 404);
    assert.equal((await postsPost(req('/api/social/posts', { method: 'POST', token: t, raw: JSON.stringify({ content: 'y'.repeat(40000) }) }))).status, 413);
  });

  let alicePostId = '';
  it('creates a post, parses mentions, and notifies mentioned users (not self)', async () => {
    const res = await postsPost(req('/api/social/posts', {
      method: 'POST',
      token: users.alice.token,
      body: { content: 'First cut is in. Thoughts @Bob @alice? <script>alert(1)</script>' },
    }));
    assert.equal(res.status, 201);
    const data = await res.json();
    alicePostId = data.post.id;
    assert.deepEqual(data.post.mentions, ['bob', 'alice']);
    assert.equal(data.post.isOwn, true);
    const bobNotes = await Notification.find({ recipientId: users.bob.id, type: 'mention' });
    assert.equal(bobNotes.length, 1);
    assert.equal(await Notification.countDocuments({ recipientId: users.alice.id }), 0);
  });

  let topReplyId = '';
  it('handles replies, nested replies, parent verification, and deduped notifications', async () => {
    const bad = await repliesPost(req('/api/social/posts/123/replies', { method: 'POST', token: users.bob.token, body: { content: 'x' } }), ctx({ postId: '123' }));
    assert.equal(bad.status, 400);

    const r1 = await repliesPost(
      req(`/api/social/posts/${alicePostId}/replies`, { method: 'POST', token: users.bob.token, body: { content: 'Love the grade.' } }),
      ctx({ postId: alicePostId })
    );
    assert.equal(r1.status, 201);
    topReplyId = (await r1.json()).reply.id;

    // Carol replies to Bob's reply and mentions Alice.
    const r2 = await repliesPost(
      req(`/api/social/posts/${alicePostId}/replies`, { method: 'POST', token: users.carol.token, body: { content: 'Agreed @alice', parentReplyId: topReplyId } }),
      ctx({ postId: alicePostId })
    );
    assert.equal(r2.status, 201);
    const nested = (await r2.json()).reply;
    assert.equal(nested.parentReplyId, topReplyId);

    // Parent reply from a different post is rejected.
    const other = await SocialPost.create({ authorId: users.carol.id, authorUsername: 'carol', content: 'other' });
    const wrongParent = await repliesPost(
      req(`/api/social/posts/${other._id}/replies`, { method: 'POST', token: users.bob.token, body: { content: 'x', parentReplyId: topReplyId } }),
      ctx({ postId: other._id.toString() })
    );
    assert.equal(wrongParent.status, 404);

    const post = await SocialPost.findById(alicePostId);
    assert.equal(post?.replyCount, 2);
    assert.equal(await Notification.countDocuments({ recipientId: users.alice.id, type: 'post_reply' }), 2);
    assert.equal(await Notification.countDocuments({ recipientId: users.bob.id, type: 'reply_reply' }), 1);
    // Alice was the post author, so her direct post_reply notification wins over a mention.
    assert.equal(await Notification.countDocuments({ recipientId: users.alice.id, type: 'mention' }), 0);

    const detail = await postGet(req(`/api/social/posts/${alicePostId}`, { token: users.bob.token }), ctx({ postId: alicePostId }));
    assert.equal(detail.status, 200);
    const dd = await detail.json();
    assert.equal(dd.replies.length, 2);
    assert.equal((await postGet(req('/api/social/posts/zzz'), ctx({ postId: 'zzz' }))).status, 400);
  });

  it('toggles likes atomically and keeps counts consistent', async () => {
    const like = () => likesPost(req('/api/social/likes', { method: 'POST', token: users.bob.token, body: { targetType: 'post', targetId: alicePostId } }));
    const a = await (await like()).json();
    assert.deepEqual(a, { liked: true, likeCount: 1 });
    const b = await (await like()).json();
    assert.deepEqual(b, { liked: false, likeCount: 0 });
    const rl = await likesPost(req('/api/social/likes', { method: 'POST', token: users.alice.token, body: { targetType: 'reply', targetId: topReplyId } }));
    assert.deepEqual(await rl.json(), { liked: true, likeCount: 1 });
    assert.equal((await likesPost(req('/api/social/likes', { method: 'POST', token: users.bob.token, body: { targetType: 'film', targetId: alicePostId } }))).status, 400);
    assert.equal((await likesPost(req('/api/social/likes', { method: 'POST', token: users.bob.token, body: { targetType: 'post', targetId: 'bad' } }))).status, 400);
    assert.equal((await likesPost(req('/api/social/likes', { method: 'POST', token: users.bob.token, body: { targetType: 'post', targetId: new mongoose.Types.ObjectId().toString() } }))).status, 404);

    const feed = await postsGet(req('/api/social/posts?tab=public', { token: users.alice.token }));
    const fd = await feed.json();
    const liked = fd.items.find((p: { id: string }) => p.id === alicePostId);
    assert.equal(liked.isLiked, false);
  });

  it('follows/unfollows, blocks self-follow, and exposes follower lists + profile counts', async () => {
    const self = await followPost(req('/api/users/alice/follow', { method: 'POST', token: users.alice.token }), ctx({ username: 'alice' }));
    assert.equal(self.status, 400);
    const missing = await followPost(req('/api/users/nobody_here/follow', { method: 'POST', token: users.alice.token }), ctx({ username: 'nobody_here' }));
    assert.equal(missing.status, 404);

    const f = await (await followPost(req('/api/users/Alice/follow', { method: 'POST', token: users.bob.token }), ctx({ username: 'Alice' }))).json();
    assert.deepEqual(f, { following: true, followerCount: 1, followingCount: 0 });
    await followPost(req('/api/users/alice/follow', { method: 'POST', token: users.carol.token }), ctx({ username: 'alice' }));
    assert.equal(await Follow.countDocuments({ followingId: users.alice.id }), 2);
    assert.equal(await Notification.countDocuments({ recipientId: users.alice.id, type: 'follow' }), 2);

    const followers = await (await followsGet(req('/api/users/alice/follows?kind=followers', { token: users.bob.token }), ctx({ username: 'alice' }))).json();
    assert.equal(followers.items.length, 2);
    assert.equal(followers.items.find((p: { username: string }) => p.username === 'bob').isSelf, true);

    const profile = await (await profileGet(req('/api/users/alice', { token: users.bob.token }), ctx({ username: 'alice' }))).json();
    assert.equal(profile.followerCount, 2);
    assert.equal(profile.isFollowing, true);
    assert.ok(profile.postCount >= 1);
    assert.ok(Array.isArray(profile.films) && Array.isArray(profile.channels) && profile.stats);

    const following = await (await postsGet(req('/api/social/posts?tab=following', { token: users.bob.token }))).json();
    assert.ok(following.items.some((p: { id: string }) => p.id === alicePostId));
    assert.equal(following.items.find((p: { id: string }) => p.id === alicePostId).isFollowingAuthor, true);
    assert.ok(Array.isArray(following.suggestedCreators));
    assert.ok(!following.suggestedCreators.some((c: { username: string }) => c.username === 'bob' || c.username === 'alice'));

    const creators = await (await creatorsGet(req('/api/social/creators', { token: users.bob.token }))).json();
    assert.ok(Array.isArray(creators.creators));

    const un = await (await followPost(req('/api/users/alice/follow', { method: 'POST', token: users.bob.token }), ctx({ username: 'alice' }))).json();
    assert.equal(un.following, false);
    assert.equal(un.followerCount, 1);
  });

  it('scopes notifications to the signed-in user, supports follow-back flag, read, and clear', async () => {
    const list = await (await notifGet(req('/api/notifications', { token: users.alice.token }))).json();
    assert.ok(list.items.length > 0);
    assert.ok(list.unreadCount > 0);
    const followNote = list.items.find((n: { type: string; actorUsername: string }) => n.type === 'follow' && n.actorUsername === 'carol');
    assert.equal(followNote.isFollowing, false);
    assert.equal(followNote.href, '/u/carol');

    const bobList = await (await notifGet(req('/api/notifications', { token: users.bob.token }))).json();
    const bobsNote = bobList.items[0];
    // Alice cannot mark or delete Bob's notification.
    assert.equal((await notifRead(req('/api/notifications/read', { method: 'POST', token: users.alice.token, body: { id: bobsNote.id } }))).status, 404);
    assert.equal((await notifDelete(req('/api/notifications', { method: 'DELETE', token: users.alice.token, body: { id: bobsNote.id } }))).status, 404);
    assert.equal((await notifRead(req('/api/notifications/read', { method: 'POST', token: users.alice.token, body: { id: 'bad' } }))).status, 400);

    const one = await (await notifRead(req('/api/notifications/read', { method: 'POST', token: users.alice.token, body: { id: followNote.id } }))).json();
    assert.equal(one.unreadCount, list.unreadCount - 1);
    const all = await (await notifRead(req('/api/notifications/read', { method: 'POST', token: users.alice.token, body: { all: true } }))).json();
    assert.equal(all.unreadCount, 0);
    const count = await (await notifGet(req('/api/notifications?countOnly=1', { token: users.alice.token }))).json();
    assert.equal(count.unreadCount, 0);
    const cleared = await (await notifDelete(req('/api/notifications', { method: 'DELETE', token: users.alice.token, body: { all: true } }))).json();
    assert.equal(cleared.ok, true);
    assert.equal(await Notification.countDocuments({ recipientId: users.alice.id }), 0);
  });

  it('rejects spoofed, disallowed, and oversized social uploads', async () => {
    const upload = (bytes: Uint8Array, name: string, type: string) => {
      const form = new FormData();
      form.append('file', new File([bytes as BlobPart], name, { type }));
      return uploadPost(req('/api/social/upload', { method: 'POST', token: users.alice.token, form }));
    };
    const pngSig = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0, 0, 0, 0]);

    // Without Blob configured, even valid media gets a clean 503.
    assert.equal((await upload(pngSig, 'a.png', 'image/png')).status, 503);

    process.env.BLOB_READ_WRITE_TOKEN = 'vercel_blob_rw_test_placeholder';
    try {
      const html = new TextEncoder().encode('<!DOCTYPE html><html><script>alert(1)</script></html>');
      assert.equal((await upload(html, 'fake.png', 'image/png')).status, 400);
      const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
      assert.equal((await upload(svg, 'x.svg', 'image/svg+xml')).status, 400);
      assert.equal((await upload(svg, 'x.png', 'image/png')).status, 400);
      const exe = new Uint8Array([0x4d, 0x5a, 0x90, 0, 3, 0, 0, 0, 4, 0, 0, 0, 0xff, 0xff, 0, 0]);
      assert.equal((await upload(exe, 'x.jpg', 'image/jpeg')).status, 400);
      const bigImage = new Uint8Array(5 * 1024 * 1024 + 10);
      bigImage.set(pngSig);
      assert.equal((await upload(bigImage, 'big.png', 'image/png')).status, 413);
      const bigVideo = new Uint8Array(25 * 1024 * 1024 + 10);
      assert.equal((await upload(bigVideo, 'big.mp4', 'video/mp4')).status, 413);
      const empty = new FormData();
      empty.append('file', new File([], 'e.png', { type: 'image/png' }));
      assert.equal((await uploadPost(req('/api/social/upload', { method: 'POST', token: users.alice.token, form: empty }))).status, 400);
    } finally {
      delete process.env.BLOB_READ_WRITE_TOKEN;
    }
  });

  it('lets only the owner delete a post and cleans up replies, likes, and notifications', async () => {
    const denied = await postDelete(req(`/api/social/posts/${alicePostId}`, { method: 'DELETE', token: users.bob.token }), ctx({ postId: alicePostId }));
    assert.equal(denied.status, 403);
    await SocialLike.create({ userId: users.carol.id, targetType: 'post', targetId: alicePostId });
    const ok = await postDelete(req(`/api/social/posts/${alicePostId}`, { method: 'DELETE', token: users.alice.token }), ctx({ postId: alicePostId }));
    assert.equal(ok.status, 200);
    assert.equal(await SocialPost.countDocuments({ _id: alicePostId }), 0);
    assert.equal(await SocialReply.countDocuments({ postId: alicePostId }), 0);
    assert.equal(await SocialLike.countDocuments({ targetId: alicePostId }), 0);
    assert.equal(await Notification.countDocuments({ postId: alicePostId }), 0);
    assert.equal((await postGet(req(`/api/social/posts/${alicePostId}`), ctx({ postId: alicePostId }))).status, 404);
  });
});
