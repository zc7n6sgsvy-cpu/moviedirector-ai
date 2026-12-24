import mongoose, { Schema, Document, Model } from 'mongoose';

export interface ISocialLike extends Document {
  userId: mongoose.Types.ObjectId;
  targetType: 'post' | 'reply';
  targetId: mongoose.Types.ObjectId;
  createdAt: Date;
}

const SocialLikeSchema = new Schema<ISocialLike>({
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  targetType: { type: String, enum: ['post', 'reply'], required: true },
  targetId: { type: Schema.Types.ObjectId, required: true },
  createdAt: { type: Date, default: Date.now },
});

SocialLikeSchema.index({ userId: 1, targetType: 1, targetId: 1 }, { unique: true });
SocialLikeSchema.index({ targetType: 1, targetId: 1 });

const SocialLike: Model<ISocialLike> =
  mongoose.models.SocialLike || mongoose.model<ISocialLike>('SocialLike', SocialLikeSchema);

export default SocialLike;
