import mongoose, { Schema, Document, Model } from 'mongoose';

export type NewsletterSubscriberStatus = 'subscribed' | 'unsubscribed';

export interface INewsletterSubscriber extends Document {
  email: string;
  status: NewsletterSubscriberStatus;
  unsubscribeTokenHash: string;
  subscribedAt: Date;
  unsubscribedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const NewsletterSubscriberSchema = new Schema<INewsletterSubscriber>(
  {
    email: { type: String, required: true, unique: true, lowercase: true, trim: true, maxlength: 254 },
    status: { type: String, enum: ['subscribed', 'unsubscribed'], default: 'subscribed', required: true },
    unsubscribeTokenHash: { type: String, required: true, unique: true },
    subscribedAt: { type: Date, default: Date.now },
    unsubscribedAt: { type: Date },
  },
  { timestamps: true }
);

NewsletterSubscriberSchema.index({ status: 1, subscribedAt: -1 });

const NewsletterSubscriber: Model<INewsletterSubscriber> =
  mongoose.models.NewsletterSubscriber ||
  mongoose.model<INewsletterSubscriber>('NewsletterSubscriber', NewsletterSubscriberSchema);

export default NewsletterSubscriber;
