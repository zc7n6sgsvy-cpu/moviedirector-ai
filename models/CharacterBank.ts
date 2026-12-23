import mongoose, { Schema, Document, Model } from 'mongoose';

export interface ICharacterBank extends Document {
  userId: mongoose.Types.ObjectId;
  name: string;
  role?: string;
  description?: string;
  plates: unknown[];
  wardrobeStates: unknown[];
  doNotChange: string[];
  voicePreset?: string;
  voiceProfileId?: string;
  voiceProvider?: string;
  nonSpeaking?: boolean;
  fileId?: string;
  sourcePackId?: string;
  createdAt: Date;
  updatedAt: Date;
}

const CharacterBankSchema = new Schema<ICharacterBank>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    name: { type: String, required: true, trim: true },
    role: String,
    description: String,
    plates: { type: [Schema.Types.Mixed], default: [] },
    wardrobeStates: { type: [Schema.Types.Mixed], default: [] },
    doNotChange: { type: [String], default: [] },
    voicePreset: String,
    voiceProfileId: String,
    voiceProvider: { type: String, enum: ['xai', 'elevenlabs', 'cartesia'] },
    nonSpeaking: Boolean,
    fileId: String,
    sourcePackId: { type: String, index: true },
  },
  { timestamps: true }
);

CharacterBankSchema.index({ userId: 1, updatedAt: -1 });
CharacterBankSchema.index({ userId: 1, sourcePackId: 1 });

const CharacterBank: Model<ICharacterBank> =
  mongoose.models.CharacterBank || mongoose.model<ICharacterBank>('CharacterBank', CharacterBankSchema);

export default CharacterBank;
