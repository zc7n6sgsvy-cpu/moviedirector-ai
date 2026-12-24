import mongoose, { Schema, Document, Model } from 'mongoose';

export interface ISocialMedia {
  url: string;
  kind: 'image' | 'video';
  contentType: string;
  sizeBytes: number;
  alt?: string;
}

export interface ISocialPost extends Document {
  authorId: mongoose.Types.ObjectId;
  authorUsername: string;
  authorDisplayName?: string;
  content: string;
  media: ISocialMedia[];
  mentions: string[];
  sharedFilmId?: mongoose.Types.ObjectId;
  sharedChannelId?: mongoose.Types.ObjectId;
  likeCount: number;
  replyCount: number;
  createdAt: Date;
  updatedAt: Date;
}

export const SocialMediaSchema = new Schema<ISocialMedia>({
  url: { type: String, required: true, maxlength: 2000 },
  kind: { type: String, enum: ['image', 'video'], required: true },
  contentType: { type: String, required: true, maxlength: 64 },
  sizeBytes: { type: Number, default: 0, min: 0 },
  alt: { type: String, maxlength: 200 },
}, { _id: false });

const SocialPostSchema = new Schema<ISocialPost>({
  authorId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  authorUsername: { type: String, required: true },
  authorDisplayName: { type: String, maxlength: 120 },
  content: { type: String, default: '', maxlength: 2000 },
  media: {
    type: [SocialMediaSchema],
    default: [],
    validate: { validator: (v: unknown[]) => v.length <= 4, message: 'At most 4 media items' },
  },
  mentions: { type: [String], default: [] },
  sharedFilmId: { type: Schema.Types.ObjectId, ref: 'FeedItem' },
  sharedChannelId: { type: Schema.Types.ObjectId, ref: 'Channel' },
  likeCount: { type: Number, default: 0, min: 0 },
  replyCount: { type: Number, default: 0, min: 0 },
}, { timestamps: true });

SocialPostSchema.index({ createdAt: -1, _id: -1 });
SocialPostSchema.index({ authorId: 1, createdAt: -1 });

const SocialPost: Model<ISocialPost> =
  mongoose.models.SocialPost || mongoose.model<ISocialPost>('SocialPost', SocialPostSchema);

export default SocialPost;
