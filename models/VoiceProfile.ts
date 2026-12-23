import mongoose, { Schema, Document, Model } from 'mongoose';

export type VoiceProviderId = 'xai' | 'elevenlabs' | 'cartesia';

export interface IVoiceProfile extends Document {
  userId: mongoose.Types.ObjectId;
  name: string;
  description?: string;
  provider: VoiceProviderId;
  /** Underlying vendor voice (ara|eve|leo|rex|sal for xAI) */
  baseVoiceId: string;
  styleHint?: string;
  axes?: { pitch: number; energy: number; texture: number; pace: number; attitude: number };
  characterId?: string;
  characterName?: string;
  sampleText?: string;
  sampleAudioUrl?: string;
  isCustom: boolean;
  isDefault: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const VoiceProfileSchema = new Schema<IVoiceProfile>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    name: { type: String, required: true, trim: true, maxlength: 80 },
    description: { type: String, maxlength: 500 },
    provider: { type: String, enum: ['xai', 'elevenlabs', 'cartesia'], default: 'xai' },
    baseVoiceId: { type: String, required: true, default: 'ara', maxlength: 80 },
    styleHint: { type: String, maxlength: 300 },
    axes: { type: Schema.Types.Mixed },
    characterId: { type: String, maxlength: 80 },
    characterName: { type: String, maxlength: 80 },
    sampleText: { type: String, maxlength: 300 },
    sampleAudioUrl: { type: String },
    isCustom: { type: Boolean, default: true },
    isDefault: { type: Boolean, default: false },
  },
  { timestamps: true }
);

VoiceProfileSchema.index({ userId: 1, updatedAt: -1 });
VoiceProfileSchema.index({ userId: 1, characterId: 1 });

const VoiceProfile: Model<IVoiceProfile> =
  mongoose.models.VoiceProfile || mongoose.model<IVoiceProfile>('VoiceProfile', VoiceProfileSchema);

export default VoiceProfile;
