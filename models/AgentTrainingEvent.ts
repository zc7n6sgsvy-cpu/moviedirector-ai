import mongoose, { Schema, Document, Model } from 'mongoose';

export const TRAINING_SURFACES = ['first_ad', 'script_presets', 'pro_beats', 'narrative_engine', 'director_controls'] as const;
export const TRAINING_EVENT_TYPES = ['generation', 'feedback'] as const;
export const TRAINING_FEEDBACK_ACTIONS = [
  'accept',
  'edit',
  'lock_beat',
  'regenerate',
  'export_publish',
] as const;

export type TrainingSurface = (typeof TRAINING_SURFACES)[number];
export type TrainingEventType = (typeof TRAINING_EVENT_TYPES)[number];
export type TrainingFeedbackAction = (typeof TRAINING_FEEDBACK_ACTIONS)[number];

export interface ITrainingFeedback {
  action: TrainingFeedbackAction;
  beforeText?: string;
  afterText?: string;
  lockedBeatIds?: string[];
  chosenOutput?: string;
  rejectedOutput?: string;
}

export interface IAgentTrainingEvent extends Omit<Document, 'model'> {
  schemaVersion: '1.0';
  eventId: string;
  createdAt: Date;
  sessionHash: string;
  studio?: string;
  surface: TrainingSurface;
  eventType: TrainingEventType;
  mode?: string;
  presetId?: string;
  scope?: string;
  model?: string;
  promptVersion?: string;
  input?: unknown;
  output?: unknown;
  feedback?: ITrainingFeedback;
  latencyMs?: number;
}

const FeedbackSchema = new Schema<ITrainingFeedback>(
  {
    action: { type: String, enum: TRAINING_FEEDBACK_ACTIONS, required: true },
    beforeText: String,
    afterText: String,
    lockedBeatIds: { type: [String], default: undefined },
    chosenOutput: String,
    rejectedOutput: String,
  },
  { _id: false }
);

const AgentTrainingEventSchema = new Schema<IAgentTrainingEvent>(
  {
    schemaVersion: { type: String, default: '1.0', required: true },
    eventId: { type: String, required: true, unique: true, index: true },
    sessionHash: { type: String, required: true, index: true },
    studio: { type: String, default: 'moviedirector', index: true },
    surface: { type: String, enum: TRAINING_SURFACES, required: true, index: true },
    eventType: { type: String, enum: TRAINING_EVENT_TYPES, required: true, index: true },
    mode: String,
    presetId: String,
    scope: String,
    model: String,
    promptVersion: String,
    input: Schema.Types.Mixed,
    output: Schema.Types.Mixed,
    feedback: FeedbackSchema,
    latencyMs: Number,
  },
  {
    timestamps: { createdAt: true, updatedAt: false },
    collection: 'agent_training_events',
  }
);

AgentTrainingEventSchema.index({ createdAt: -1 });
AgentTrainingEventSchema.index({ surface: 1, eventType: 1, createdAt: -1 });
AgentTrainingEventSchema.index({ studio: 1, surface: 1, createdAt: -1 });

const AgentTrainingEvent: Model<IAgentTrainingEvent> =
  mongoose.models.AgentTrainingEvent ||
  mongoose.model<IAgentTrainingEvent>('AgentTrainingEvent', AgentTrainingEventSchema);

export default AgentTrainingEvent;
