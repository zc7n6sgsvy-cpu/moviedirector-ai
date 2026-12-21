import mongoose, { Schema, Document, Model } from 'mongoose';

export interface ICommercial extends Document {
  userId: mongoose.Types.ObjectId;
  title: string;
  sponsorName: string;
  tagline?: string;
  ctaUrl?: string;
  durationSec: number;
  videoUrl: string;
  posterUrl?: string;
  source: 'upload' | 'url' | 'generated';
  projectId?: mongoose.Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const CommercialSchema: Schema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    title: { type: String, required: true, trim: true },
    sponsorName: { type: String, required: true, trim: true },
    tagline: { type: String, trim: true },
    ctaUrl: { type: String, trim: true },
    durationSec: { type: Number, default: 15, min: 1, max: 180 },
    videoUrl: { type: String, required: true },
    posterUrl: { type: String },
    source: { type: String, enum: ['upload', 'url', 'generated'], default: 'url' },
    projectId: { type: Schema.Types.ObjectId, ref: 'Project' },
  },
  { timestamps: true }
);

CommercialSchema.index({ userId: 1, updatedAt: -1 });

const Commercial: Model<ICommercial> =
  mongoose.models.Commercial || mongoose.model<ICommercial>('Commercial', CommercialSchema);

export default Commercial;
