import mongoose, { Schema, Document, Model } from 'mongoose';

export interface ILocationBank extends Document {
  userId: mongoose.Types.ObjectId;
  name: string;
  placeType?: string;
  description?: string;
  establishingUrl?: string;
  establishingFileId?: string;
  anglePlates: unknown[];
  lighting?: string;
  timeOfDay?: string;
  doNotChange: string[];
  sourcePackId?: string;
  createdAt: Date;
  updatedAt: Date;
}

const LocationBankSchema = new Schema<ILocationBank>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    name: { type: String, required: true, trim: true },
    placeType: String,
    description: String,
    establishingUrl: String,
    establishingFileId: String,
    anglePlates: { type: [Schema.Types.Mixed], default: [] },
    lighting: String,
    timeOfDay: String,
    doNotChange: { type: [String], default: [] },
    sourcePackId: { type: String, index: true },
  },
  { timestamps: true }
);

LocationBankSchema.index({ userId: 1, updatedAt: -1 });

const LocationBank: Model<ILocationBank> =
  mongoose.models.LocationBank || mongoose.model<ILocationBank>('LocationBank', LocationBankSchema);

export default LocationBank;
