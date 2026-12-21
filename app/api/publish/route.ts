import { NextRequest, NextResponse } from 'next/server';
import dbConnect from '@/lib/mongodb';
import Project from '@/models/Project';
import FeedItem from '@/models/FeedItem';
import { requireAuth } from '@/lib/auth';
import { serializeFeedItem } from '@/lib/serialize';
import { isValidObjectId } from '@/lib/ids';
import User from '@/models/User';
import { sendPublishNotification } from '@/lib/sendgrid';
import { RETURN_AFTER } from '@/lib/mongo-options';
import { recordAuthorshipEvents } from '@/lib/authorship-record';
import { demoPaidGenerationBlock } from '@/lib/demo-director';

export async function POST(request: NextRequest) {
  const auth = requireAuth(request);
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });

  let body: { projectId?: string; shots?: unknown[] };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
  }

  const { projectId } = body;
  if (!projectId) return NextResponse.json({ error: 'projectId required' }, { status: 400 });
  if (!isValidObjectId(projectId)) {
    return NextResponse.json(
      {
        error:
          'This project is not saved to the cloud yet. Create it while signed in (or re-save) so it gets a real project ID, then publish.',
        code: 'INVALID_PROJECT_ID',
      },
      { status: 400 }
    );
  }

  await dbConnect();
  const demoBlock = await demoPaidGenerationBlock(auth.userId);
  if (demoBlock) {
    return NextResponse.json(
      { ...demoBlock, error: 'Demo Director can preview the Studio. Create a free account to publish.' },
      { status: 403 }
    );
  }
  const project = await Project.findOne({ _id: projectId, userId: auth.userId });
  if (!project) {
    return NextResponse.json(
      { error: 'Project not found. Save the project first, then publish.', code: 'PROJECT_NOT_FOUND' },
      { status: 404 }
    );
  }

  // Publish uses the saved project cut only. Client shot payloads cannot overwrite Mongo.
  const shots = (project.shots || []) as Array<{ videoUrl?: string; imageUrl?: string }>;
  const masterUrl = ((project.masterRenders || []) as Array<{ url?: string }>).find((row) => row.url)?.url;
  const firstVideo = masterUrl || shots.find((s) => s.videoUrl)?.videoUrl;
  const firstImage = shots.find((s) => s.imageUrl)?.imageUrl;
  const preview = firstVideo || firstImage;

  if (!preview) {
    return NextResponse.json(
      {
        error:
          'Generate at least one frame or video clip before publishing. The feed needs something to watch.',
        code: 'NO_MEDIA',
      },
      { status: 400 }
    );
  }

  project.isPublic = true;
  await project.save();
  await recordAuthorshipEvents(projectId, { userId: auth.userId, username: auth.username }, [
    {
      type: 'publish',
      summary: `Published to the repertory: ${project.title}`,
      payload: { previewClip: preview, format: project.format || project.type },
    },
  ]);

  const feedItem = await FeedItem.findOneAndUpdate(
    { projectId },
    {
      projectId,
      creatorId: auth.userId,
      creatorUsername: auth.username,
      title: project.title,
      logline: project.logline,
      publishedAt: new Date(),
      previewClip: preview,
      format: project.format || (project.type === 'sitcom' ? 'show' : 'movie'),
      projectType: project.type,
      $setOnInsert: { likeCount: 0, commentCount: 0, ratingAvg: 0, ratingCount: 0 },
    },
    { upsert: true, ...RETURN_AFTER }
  );

  try {
    const user = await User.findById(auth.userId);
    if (user?.email) {
      const filmUrl = `${process.env.NEXT_PUBLIC_APP_URL || 'https://moviedirector-psi.vercel.app'}/?film=${feedItem._id}`;
      sendPublishNotification(user.email, user.username, project.title, filmUrl).catch(() => {});
    }
  } catch {
    /* best effort */
  }

  return NextResponse.json({
    success: true,
    feedItem: serializeFeedItem(feedItem.toObject()),
    previewClip: preview,
    hasVideo: !!firstVideo,
  });
}
