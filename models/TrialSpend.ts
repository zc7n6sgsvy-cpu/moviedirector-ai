import mongoose, { Schema, Document, Model } from 'mongoose';

export interface ITrialSpend extends Document {
  day: string;
  spentUsd: number;
  generationCount: number;
  updatedAt: Date;
}

const TrialSpendSchema = new Schema<ITrialSpend>(
  {
    day: { type: String, required: true, unique: true, index: true },
    spentUsd: { type: Number, default: 0, min: 0 },
    generationCount: { type: Number, default: 0, min: 0 },
  },
  { timestamps: { createdAt: true, updatedAt: true } }
);

const TrialSpend: Model<ITrialSpend> =
  mongoose.models.TrialSpend || mongoose.model<ITrialSpend>('TrialSpend', TrialSpendSchema);

export default TrialSpend;
