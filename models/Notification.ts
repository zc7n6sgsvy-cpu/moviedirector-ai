import mongoose, { Schema, Document, Model } from 'mongoose';

export type NotificationType = 'post_reply' | 'reply_reply' | 'mention' | 'follow' | 'like';

export interface INotification extends Document {
  recipientId: mongoose.Types.ObjectId;
  actorId: mongoose.Types.ObjectId;
  actorUsername: string;
  type: NotificationType;
  postId?: mongoose.Types.ObjectId;
  replyId?: mongoose.Types.ObjectId;
  message: string;
  read: boolean;
  createdAt: Date;
}

const NotificationSchema = new Schema<INotification>({
  recipientId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  actorId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  actorUsername: { type: String, required: true },
  type: { type: String, enum: ['post_reply', 'reply_reply', 'mention', 'follow', 'like'], required: true },
  postId: { type: Schema.Types.ObjectId, ref: 'SocialPost' },
  replyId: { type: Schema.Types.ObjectId, ref: 'SocialReply' },
  message: { type: String, default: '', maxlength: 160 },
  read: { type: Boolean, default: false },
  createdAt: { type: Date, default: Date.now },
});

NotificationSchema.index({ recipientId: 1, read: 1, createdAt: -1 });
NotificationSchema.index({ recipientId: 1, createdAt: -1 });

const Notification: Model<INotification> =
  mongoose.models.Notification || mongoose.model<INotification>('Notification', NotificationSchema);

export default Notification;
