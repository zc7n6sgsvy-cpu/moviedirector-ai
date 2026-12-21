import mongoose, { Schema, Document, Model } from 'mongoose';

export interface IPropBank extends Document {
  userId: mongoose.Types.ObjectId;
  name: string;
  description?: string;
  plateUrl?: string;
  fileId?: string;
  doNotChange: string[];
  sourcePackId?: string;
  createdAt: Date;
  updatedAt: Date;
}

const PropBankSchema = new Schema<IPropBank>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    name: { type: String, required: true, trim: true },
    description: String,
    plateUrl: String,
    fileId: String,
    doNotChange: { type: [String], default: [] },
    sourcePackId: { type: String, index: true },
  },
  { timestamps: true }
);

PropBankSchema.index({ userId: 1, updatedAt: -1 });

const PropBank: Model<IPropBank> =
  mongoose.models.PropBank || mongoose.model<IPropBank>('PropBank', PropBankSchema);

export default PropBank;
