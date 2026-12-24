import mongoose, { Schema, Document, Model } from 'mongoose';
import { SocialMediaSchema, type ISocialMedia } from '@/models/SocialPost';

export interface ISocialReply extends Document {
  postId: mongoose.Types.ObjectId;
  authorId: mongoose.Types.ObjectId;
  authorUsername: string;
  content: string;
  media: ISocialMedia[];
  parentReplyId?: mongoose.Types.ObjectId;
  mentions: string[];
  likeCount: number;
  createdAt: Date;
}

const SocialReplySchema = new Schema<ISocialReply>({
  postId: { type: Schema.Types.ObjectId, ref: 'SocialPost', required: true, index: true },
  authorId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  authorUsername: { type: String, required: true },
  content: { type: String, default: '', maxlength: 2000 },
  media: {
    type: [SocialMediaSchema],
    default: [],
    validate: { validator: (v: unknown[]) => v.length <= 2, message: 'At most 2 media items' },
  },
  parentReplyId: { type: Schema.Types.ObjectId, ref: 'SocialReply' },
  mentions: { type: [String], default: [] },
  likeCount: { type: Number, default: 0, min: 0 },
  createdAt: { type: Date, default: Date.now },
});

SocialReplySchema.index({ postId: 1, createdAt: 1 });

const SocialReply: Model<ISocialReply> =
  mongoose.models.SocialReply || mongoose.model<ISocialReply>('SocialReply', SocialReplySchema);

export default SocialReply;
