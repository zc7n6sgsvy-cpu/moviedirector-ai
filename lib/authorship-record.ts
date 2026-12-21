import Project from '@/models/Project';
import User from '@/models/User';
import FeedItem from '@/models/FeedItem';
import {
  appendAuthorshipEvents,
  baselineCreatedEvent,
  buildAuthorshipManifest,
  normalizeTrail,
  type AuthorshipActor,
  type AuthorshipEventDraft,
  type AuthorshipManifest,
} from '@/lib/authorship-trail';

export async function recordAuthorshipEvents(
  projectId: string,
  actor: AuthorshipActor | undefined,
  drafts: AuthorshipEventDraft[]
): Promise<void> {
  if (!projectId || !drafts.length) return;
  try {
    const project = actor?.userId
      ? await Project.findOne({ _id: projectId, userId: actor.userId })
      : await Project.findById(projectId);
    if (!project) return;
    const next = appendAuthorshipEvents(project.authorshipTrail, drafts, actor);
    project.authorshipTrail = next;
    project.markModified('authorshipTrail');
    await project.save();
    const manifest = await loadProjectAuthorshipManifest(projectId);
    if (manifest) {
      await Project.updateOne({ _id: projectId }, { $set: { authorshipFingerprint: manifest.fingerprint.value } });
    }
  } catch (err) {
    console.error('authorship trail record failed', err);
  }
}

export async function ensureAuthorshipTrail(projectId: string): Promise<void> {
  try {
    const project = await Project.findById(projectId);
    if (!project) return;
    if (normalizeTrail(project.authorshipTrail).length > 0) return;
    const next = appendAuthorshipEvents([], [baselineCreatedEvent(project.createdAt)], {
      userId: project.userId?.toString(),
    });
    await Project.updateOne(
      { _id: projectId, $or: [{ authorshipTrail: { $exists: false } }, { authorshipTrail: { $size: 0 } }] },
      { $set: { authorshipTrail: next } }
    );
  } catch (err) {
    console.error('authorship trail baseline failed', err);
  }
}

export async function loadProjectAuthorshipManifest(
  projectId: string,
  opts?: { publicOnly?: boolean }
): Promise<AuthorshipManifest | null> {
  const existing = await Project.findById(projectId).select('isPublic').lean();
  if (!existing) return null;
  if (opts?.publicOnly && !(existing as { isPublic?: boolean }).isPublic) return null;

  await ensureAuthorshipTrail(projectId);
  const project = await Project.findById(projectId).lean();
  if (!project) return null;
  if (opts?.publicOnly && !(project as { isPublic?: boolean }).isPublic) return null;

  const user = await User.findById((project as { userId?: unknown }).userId)
    .select('username displayName studioName crew')
    .lean();

  return buildAuthorshipManifest({
    projectId: String((project as { _id: { toString: () => string } })._id),
    title: (project as { title?: string }).title,
    format: (project as { format?: string }).format || ((project as { type?: string }).type === 'sitcom' ? 'show' : 'movie'),
    type: (project as { type?: string }).type,
    logline: (project as { logline?: string }).logline,
    published: Boolean((project as { isPublic?: boolean }).isPublic),
    studio: {
      username: user?.username || 'unknown',
      studioName: user?.studioName || user?.displayName || user?.username || 'Studio',
      displayName: user?.displayName,
    },
    crew: user?.crew || [],
    events: (project as { authorshipTrail?: unknown }).authorshipTrail,
  });
}

export async function loadWatchAuthorshipManifest(feedItemId: string): Promise<AuthorshipManifest | null> {
  const item = await FeedItem.findById(feedItemId).lean();
  if (!item) return null;
  const projectId = String((item as { projectId?: { toString: () => string } }).projectId || '');
  if (!projectId) return null;
  return loadProjectAuthorshipManifest(projectId, { publicOnly: true });
}
