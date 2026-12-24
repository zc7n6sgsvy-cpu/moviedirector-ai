import { NextRequest, NextResponse } from 'next/server';
import dbConnect from '@/lib/mongodb';
import User from '@/models/User';
import FeedItem from '@/models/FeedItem';
import Channel from '@/models/Channel';
import ChannelSubscription from '@/models/ChannelSubscription';
import Project from '@/models/Project';
import { getUserFromToken } from '@/lib/auth';
import { serializeFeedItem } from '@/lib/serialize';
import { publicPartnerRoster } from '@/lib/studio-profile';
import { dbUnavailablePayload, isDbUnavailable } from '@/lib/db-errors';
import Follow from '@/models/Follow';
import SocialPost from '@/models/SocialPost';

export async function GET(req: NextRequest, { params }: { params: Promise<{ username: string }> }) {
  const { username } = await params;
  try {
    await dbConnect();

    const handle = String(username || '').trim().toLowerCase();
    if (!/^[a-z0-9_]{3,24}$/.test(handle)) {
      return NextResponse.json({ error: 'User not found' }, { status: 404 });
    }

    const user = await User.findOne({ username: handle }).select(
      'username displayName studioName bio avatarUrl bannerUrl crew partners partnerRosterPublic'
    );
    if (!user) return NextResponse.json({ error: 'User not found' }, { status: 404 });

    const viewer = getUserFromToken(req);
    const isOwnProfile = viewer?.userId === user._id.toString();

    const [films, channels, followerCount, followingCount, isFollowing, postCount] = await Promise.all([
      FeedItem.find({ creatorId: user._id }).sort({ publishedAt: -1 }).limit(50),
      Channel.find({ userId: user._id }).sort({ updatedAt: -1 }),
      Follow.countDocuments({ followingId: user._id }),
      Follow.countDocuments({ followerId: user._id }),
      viewer && !isOwnProfile
        ? Follow.exists({ followerId: viewer.userId, followingId: user._id }).then(Boolean)
        : Promise.resolve(false),
      SocialPost.countDocuments({ authorId: user._id }),
    ]);

    const channelIds = channels.map((c) => c._id);
    const subCounts = await ChannelSubscription.aggregate([
      { $match: { channelId: { $in: channelIds } } },
      { $group: { _id: '$channelId', count: { $sum: 1 } } },
    ]);
    const subCountMap = Object.fromEntries(subCounts.map((s) => [s._id.toString(), s.count]));

    let viewerSubs = new Set<string>();
    if (viewer) {
      const subs = await ChannelSubscription.find({
        userId: viewer.userId,
        channelId: { $in: channelIds },
      });
      viewerSubs = new Set(subs.map((s) => s.channelId.toString()));
    }

    const allProjectIds = channels.flatMap((c) => c.projectIds.map(String));
    const projects = allProjectIds.length
      ? await Project.find({ _id: { $in: allProjectIds } }).select('title type logline format')
      : [];

    const projectMap = Object.fromEntries(projects.map((p) => [p._id.toString(), p]));

    const avgRating =
      films.length > 0
        ? Math.round((films.reduce((a, f) => a + (f.ratingAvg || 0), 0) / films.length) * 10) / 10
        : 0;

    const roster = publicPartnerRoster({
      partners: user.partners,
      partnerRosterPublic: user.partnerRosterPublic,
      isOwnProfile,
    });

    return NextResponse.json({
      id: user._id.toString(),
      username: user.username,
      displayName: user.displayName || user.username,
      studioName: user.studioName || user.displayName || user.username,
      bio: user.bio || '',
      avatarUrl: user.avatarUrl,
      bannerUrl: user.bannerUrl,
      crew: Array.isArray(user.crew) ? user.crew : [],
      partnerRosterPublic: Boolean(user.partnerRosterPublic),
      partnerRosterVisible: roster.visible,
      partners: roster.partners,
      isOwnProfile,
      followerCount,
      followingCount,
      isFollowing,
      postCount,
      stats: {
        films: films.length,
        avgRating,
        totalSubscribers: subCounts.reduce((a, s) => a + s.count, 0),
      },
      films: films.map((f) => serializeFeedItem(f.toObject())),
      channels: channels.map((c) => ({
        id: c._id.toString(),
        name: c.name,
        description: c.description,
        price: c.price,
        subscriberCount: subCountMap[c._id.toString()] || 0,
        isSubscribed: viewerSubs.has(c._id.toString()),
        episodes: c.projectIds.map((pid) => {
          const p = projectMap[pid.toString()];
          return p ? { id: p._id.toString(), title: p.title, type: p.type, logline: p.logline } : null;
        }).filter(Boolean),
      })),
    });
  } catch (err) {
    console.error('GET /api/users/[username]', err);
    if (isDbUnavailable(err)) {
      return NextResponse.json({
        ...dbUnavailablePayload('load this studio profile'),
        username,
        films: [],
        channels: [],
        partners: [],
        crew: [],
        partnerRosterVisible: false,
        stats: { films: 0, avgRating: 0, totalSubscribers: 0 },
      });
    }
    return NextResponse.json({ error: 'Could not load studio profile' }, { status: 500 });
  }
}
