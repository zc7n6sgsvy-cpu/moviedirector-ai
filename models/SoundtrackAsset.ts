import mongoose, { Schema, Document, Model } from 'mongoose';

export interface ISoundtrackAsset extends Document {
  userId: mongoose.Types.ObjectId;
  projectId: mongoose.Types.ObjectId;
  kind: 'audio' | 'video';
  contentType: string;
  data: Buffer;
  createdAt: Date;
  updatedAt: Date;
}

const SoundtrackAssetSchema = new Schema<ISoundtrackAsset>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    projectId: { type: Schema.Types.ObjectId, ref: 'Project', required: true, index: true },
    kind: { type: String, enum: ['audio', 'video'], required: true },
    contentType: { type: String, required: true },
    data: { type: Buffer, required: true },
  },
  { timestamps: true }
);

const SoundtrackAsset: Model<ISoundtrackAsset> =
  mongoose.models.SoundtrackAsset || mongoose.model<ISoundtrackAsset>('SoundtrackAsset', SoundtrackAssetSchema);

export default SoundtrackAsset;
