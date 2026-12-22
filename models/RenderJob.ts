import mongoose, { Schema, Document, Model } from 'mongoose';

export interface IRenderJob extends Document {
  userId: mongoose.Types.ObjectId;
  projectId: mongoose.Types.ObjectId;
  status: 'pending' | 'processing' | 'done' | 'failed';
  clipUrls: string[];
  outputUrl?: string;
  progress: number;
  error?: string;
  episodeId?: string;
  masterEpisode?: boolean;
  aspectRatio?: string;
  assemblyPlan?: Record<string, unknown>;
  watermarkApplied?: boolean;
  watermarkPosition?: string;
  watermarkImageUrl?: string;
  watermarkOpacity?: number;
  watermarkScale?: number;
  createdAt: Date;
  updatedAt: Date;
}

const RenderJobSchema = new Schema<IRenderJob>({
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  projectId: { type: Schema.Types.ObjectId, ref: 'Project', required: true, index: true },
  status: { type: String, enum: ['pending', 'processing', 'done', 'failed'], default: 'pending', index: true },
  clipUrls: [String],
  outputUrl: String,
  progress: { type: Number, default: 0 },
  error: String,
  episodeId: String,
  masterEpisode: { type: Boolean, default: false },
  aspectRatio: String,
  assemblyPlan: Schema.Types.Mixed,
  watermarkApplied: { type: Boolean, default: false },
  watermarkPosition: String,
  watermarkImageUrl: String,
  watermarkOpacity: Number,
  watermarkScale: Number,
}, { timestamps: true });

const RenderJob: Model<IRenderJob> =
  mongoose.models.RenderJob || mongoose.model<IRenderJob>('RenderJob', RenderJobSchema);

export default RenderJob;