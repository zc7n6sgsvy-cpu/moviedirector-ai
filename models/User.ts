import mongoose, { Schema, Document, Model } from 'mongoose';
import type { BrandWatermarkPosition } from '@/lib/brand-watermark';

export type PlanId = 'free' | 'creator' | 'pro' | 'studio';
export type PlanStatus = 'active' | 'past_due' | 'canceled' | 'trialing' | 'incomplete';
export type FirstCutStatus = 'not_started' | 'in_progress' | 'completed' | 'skipped';

export interface IBrandWatermark {
  enabled: boolean;
  imageUrl?: string;
  position: BrandWatermarkPosition;
  opacity: number;
  scale: number;
}

export interface IUser extends Document {
  username: string;
  displayName?: string;
  studioName?: string;
  bio?: string;
  avatarUrl?: string;
  bannerUrl?: string;
  brandWatermark?: IBrandWatermark;
  email?: string;
  crew?: Array<{ name: string; role: string; username?: string }>;
  partners?: Array<{
    id: string;
    name: string;
    kind: 'sponsor' | 'distribution' | 'backer';
    verification: 'verified' | 'self_claimed';
    url?: string;
    logoUrl?: string;
    note?: string;
  }>;
  partnerRosterPublic?: boolean;
  trainingDataOptOut?: boolean;
  trialTokensRemaining?: number;
  trialTokensGranted?: number;
  trialTokensUsed?: number;
  trialStillsRemaining?: number;
  trialStillsGranted?: number;
  trialStillsUsed?: number;
  banksImportedAt?: Date;
  passwordHash: string;
  resetPasswordToken?: string;
  resetPasswordExpires?: Date;

  // Billing
  plan: PlanId;
  planStatus: PlanStatus;
  creditBalance: number;
  lifetimeCreditsUsed: number;
  lifetimeCreditsPurchased: number;
  /** When included monthly allotment was last reset (use-it-or-lose-it) */
  creditsResetAt?: Date;
  stripeCustomerId?: string;
  stripeSubscriptionId?: string;
  currentPeriodEnd?: Date;

  // Free sample → trial funnel
  firstCutStatus: FirstCutStatus;
  firstCutProjectId?: mongoose.Types.ObjectId;
  firstCutPath?: string;
  firstCutFreeImagesRemaining: number;
  firstCutFreeVideosRemaining: number;
  firstCutCompletedAt?: Date;
  trialEndsAt?: Date;
  hasUsedTrial: boolean;
  onboardingStep?: string;

  createdAt: Date;
}

const UserSchema: Schema = new Schema({
  username: { type: String, required: true, unique: true, trim: true, index: true },
  displayName: { type: String, trim: true },
  studioName: { type: String, trim: true, maxlength: 80 },
  bio: { type: String, maxlength: 600 },
  avatarUrl: { type: String },
  bannerUrl: { type: String },
  brandWatermark: {
    enabled: { type: Boolean, default: false },
    imageUrl: { type: String },
    position: {
      type: String,
      enum: ['top-left', 'top-right', 'bottom-left', 'bottom-right'],
      default: 'bottom-right',
    },
    opacity: { type: Number, default: 0.75, min: 0.15, max: 1 },
    scale: { type: Number, default: 0.15, min: 0.08, max: 0.3 },
  },
  crew: { type: [Schema.Types.Mixed], default: [] },
  partners: { type: [Schema.Types.Mixed], default: [] },
  partnerRosterPublic: { type: Boolean, default: false },
  trainingDataOptOut: { type: Boolean, default: false },
  trialTokensRemaining: { type: Number, default: 0, min: 0 },
  trialTokensGranted: { type: Number, default: 0, min: 0 },
  trialTokensUsed: { type: Number, default: 0, min: 0 },
  trialStillsRemaining: { type: Number, default: 0, min: 0 },
  trialStillsGranted: { type: Number, default: 0, min: 0 },
  trialStillsUsed: { type: Number, default: 0, min: 0 },
  banksImportedAt: { type: Date },
  email: { type: String, unique: true, sparse: true },
  passwordHash: { type: String, required: true },
  resetPasswordToken: { type: String, index: true },
  resetPasswordExpires: { type: Date },

  plan: {
    type: String,
    enum: ['free', 'creator', 'pro', 'studio'],
    default: 'free',
    index: true,
  },
  planStatus: {
    type: String,
    enum: ['active', 'past_due', 'canceled', 'trialing', 'incomplete'],
    default: 'active',
  },
  creditBalance: { type: Number, default: 0, min: 0 },
  lifetimeCreditsUsed: { type: Number, default: 0, min: 0 },
  lifetimeCreditsPurchased: { type: Number, default: 0, min: 0 },
  creditsResetAt: { type: Date },
  stripeCustomerId: { type: String, index: true, sparse: true },
  stripeSubscriptionId: { type: String, index: true, sparse: true },
  currentPeriodEnd: { type: Date },

  firstCutStatus: {
    type: String,
    enum: ['not_started', 'in_progress', 'completed', 'skipped'],
    default: 'not_started',
    index: true,
  },
  firstCutProjectId: { type: Schema.Types.ObjectId, ref: 'Project' },
  firstCutPath: { type: String },
  firstCutFreeImagesRemaining: { type: Number, default: 5 },
  firstCutFreeVideosRemaining: { type: Number, default: 3 },
  firstCutCompletedAt: { type: Date },
  trialEndsAt: { type: Date },
  hasUsedTrial: { type: Boolean, default: false },
  onboardingStep: { type: String },

  createdAt: { type: Date, default: Date.now },
});

const User: Model<IUser> = mongoose.models.User || mongoose.model<IUser>('User', UserSchema);

export default User;
