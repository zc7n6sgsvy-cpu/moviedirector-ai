import mongoose, { Schema, Document, Model } from 'mongoose';

export interface IProject extends Document {
  userId: mongoose.Types.ObjectId;
  title: string;
  type: string;
  logline: string;
  concept?: string;
  synopsis?: string;
  style?: any;
  berserker: boolean;
  shots: any[];
  characters?: any[];
  /** Concept Lab: master script / teleplay */
  script?: string;
  /** Concept Lab: world bible */
  worldBible?: Record<string, unknown>;
  /** Concept Lab: continuity desk */
  continuity?: Record<string, unknown>;
  /** Concept Lab: master prompts + default quality */
  generationSettings?: Record<string, unknown>;
  brandKit?: Record<string, unknown>;
  /** Dual-brand visual fusion plates */
  brandFusion?: Record<string, unknown>;
  adFormatId?: string;
  environments?: unknown[];
  defaultEnvironmentId?: string;
  props?: unknown[];
  masterRenders?: unknown[];
  directorsMarkInserted?: boolean;
  calibrationReport?: Record<string, unknown>;
  isPublic?: boolean;
  isFirstCut?: boolean;
  firstCutPath?: string;
  /** movie = single feature; show = multi-episode series */
  format?: 'movie' | 'show';
  episodes?: unknown[];
  scenes?: unknown[];
  /** Optional, additive: seasons grouping episodes (Season -> Episode -> Scene -> Shot). */
  seasons?: unknown[];
  assetRig?: Record<string, unknown>;
  commercialBreaks?: unknown[];
  /** Append-only production ledger. Missing on legacy documents. */
  authorshipTrail?: unknown[];
  authorshipFingerprint?: string;
  starterTemplateId?: string;
  createdAt: Date;
  updatedAt: Date;
}

const ProjectSchema: Schema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    title: { type: String, required: true },
    type: { type: String, required: true },
    logline: { type: String, required: true },
    concept: String,
    synopsis: String,
    style: Schema.Types.Mixed,
    berserker: { type: Boolean, default: false },
    shots: { type: [Schema.Types.Mixed], default: [] },
    characters: { type: [Schema.Types.Mixed], default: [] },
    script: String,
    worldBible: Schema.Types.Mixed,
    continuity: Schema.Types.Mixed,
    generationSettings: Schema.Types.Mixed,
    brandKit: Schema.Types.Mixed,
    brandFusion: Schema.Types.Mixed,
    adFormatId: String,
    environments: { type: [Schema.Types.Mixed], default: [] },
    defaultEnvironmentId: String,
    props: { type: [Schema.Types.Mixed], default: [] },
    masterRenders: { type: [Schema.Types.Mixed], default: [] },
    soundtrack: { type: Schema.Types.Mixed },
    directorsMarkInserted: { type: Boolean, default: false },
    calibrationReport: Schema.Types.Mixed,
    isPublic: { type: Boolean, default: false },
    isFirstCut: { type: Boolean, default: false, index: true },
    firstCutPath: { type: String },
    format: { type: String, enum: ['movie', 'show'], default: 'movie' },
    episodes: { type: [Schema.Types.Mixed], default: [] },
    scenes: { type: [Schema.Types.Mixed], default: [] },
    seasons: { type: [Schema.Types.Mixed], default: [] },
    assetRig: Schema.Types.Mixed,
    commercialBreaks: { type: [Schema.Types.Mixed], default: [] },
    authorshipTrail: { type: [Schema.Types.Mixed], default: [] },
    authorshipFingerprint: { type: String },
    starterTemplateId: { type: String },
  },
  {
    // Mongoose 9: use built-in timestamps — callback-style pre('save', next) crashes
    // with "TypeError: next is not a function" / "e is not a function"
    timestamps: true,
  }
);

ProjectSchema.index({ userId: 1, updatedAt: -1 });

const Project: Model<IProject> =
  mongoose.models.Project || mongoose.model<IProject>('Project', ProjectSchema);

export default Project;
