// Shared types for MovieDirector.ai
// Extracted for maintainability and future API use.

import type { CharacterMedium, VoiceAxes, VoiceVariant } from '@/lib/ensemble';

export type ProjectType = 'sitcom' | 'film' | 'commercial' | 'anime' | 'brand-fusion';
export type ProductionFormat = 'movie' | 'show';

export type AssetPlateKind = 'cast' | 'wardrobe' | 'set' | 'detail' | 'hand-drawn' | 'style';

export interface AssetPlate {
  id: string;
  kind: AssetPlateKind;
  label: string;
  imageUrl: string;
  characterId?: string;
  environmentId?: string;
}

export interface AssetRig {
  enabled?: boolean;
  plates?: AssetPlate[];
  lastFrameUrl?: string;
  keyframes?: Array<{ imageUrl: string; timestampSec: number }>;
}

export interface SceneBeat {
  id: string;
  number: number;
  title: string;
  logline?: string;
  shotIds?: string[];
  episodeId?: string;
  /** Optional per-scene target duration in seconds. */
  targetDurationSec?: number;
}

/** Season -> Episode -> Scene -> Shot hierarchy. Additive: legacy shows have no seasons. */
export interface SeasonBeat {
  id: string;
  number: number;
  title: string;
  logline?: string;
  arc?: string;
  status?: 'planning' | 'in_production' | 'locked' | 'released';
  episodeIds?: string[];
}

export interface EpisodeBeat {
  id: string;
  number: number;
  title: string;
  logline?: string;
  sceneIds?: string[];
  /** Optional, additive: season this episode belongs to. */
  seasonId?: string;
  /** Optional per-episode runtime length in minutes. */
  runtimeMinutes?: number;
  spendMode?: 'reserve' | 'unhinged' | 'full_throttle';
}

export interface CommercialBreakConfig {
  id: string;
  commercialId: string;
  slot: 'preroll' | 'midroll' | 'postroll';
  afterShotId?: string;
  afterSceneId?: string;
  enabled: boolean;
  order: number;
}

export type GenQuality = 'draft' | 'final';

export type ShotKind = 'story' | 'transition';

export interface Shot {
  id: string;
  number: number;
  description: string;
  camera: string;
  duration: number;
  imageUrl?: string;
  videoUrl?: string;
  caption?: string;
  voiceoverScript?: string;
  /** Generated TTS / VO audio URL (Blob or remote) */
  voiceAudioUrl?: string;
  /**
   * Per-character / per-line voice tracks on this shot (dub / VO).
   * Re-dubbing one character replaces only that character's track.
   */
  voiceTracks?: ShotVoiceTrack[];
  /** One-shot voice override (xAI preset id) for this shot only; never changes the character lock */
  voiceOverrideId?: string;
  characterIds?: string[];

  // Advanced cinematic controls
  emotion?: string;
  actingCues?: string;
  dialogue?: string;
  soundCues?: string;
  cameraDetailed?: string;
  styleNotes?: string;

  /** story = narrative beat; transition = bridge plate between story shots */
  shotKind?: ShotKind;
  isTransition?: boolean;
  bridgeFromShotId?: string;
  bridgeToShotId?: string;
  /** Bridge Scanner: chosen transition option id */
  bridgeTransitionOptionId?: string;
  /** Bridge Scanner: director's custom / edited bridge script (sanitized) */
  bridgeCustomScript?: string;
  /** Bridge Scanner: explicit character lock toggles (empty = no cast lock) */
  bridgeLockedCharacterIds?: string[];

  /**
   * Full freeform frame prompt. If set, replaces the auto-built prompt entirely
   * (master prefix / negative still wrap unless rawPrompt is true).
   */
  framePromptOverride?: string;
  /** Full freeform video prompt override */
  videoPromptOverride?: string;
  /** Edited copy of auto prompt the director locked in (still free to change) */
  lockedFramePrompt?: string;
  lockedVideoPrompt?: string;
  /** Skip master/negative wrap — pure prompt sent to Grok */
  rawPrompt?: boolean;
  lastFrameQuality?: GenQuality;
  lastVideoQuality?: GenQuality;
  sceneId?: string;
  episodeId?: string;
  lastFrameUrl?: string;
  /** Prop bank ids tagged on this shot */
  propIds?: string[];
  /** Source still this coverage shot was expanded from */
  coverageOfShotId?: string;
  coverageKind?: 'wide' | 'ots' | 'closeup' | 'insert';
  keyframes?: Array<{ imageUrl: string; timestampSec: number }>;
  /** Locked environment for this shot (series set) */
  environmentId?: string;
  /** How multiple tagged characters interact in frame */
  interactionNotes?: string;
  /** Staging / blocking for multi-character shots */
  blocking?: string;
  /**
   * Video range edit: optional segment within videoUrl (seconds)
   * used when regenerating a portion of a clip.
   */
  rangeEdit?: {
    startSec: number;
    endSec: number;
    status?: 'planned' | 'replaced';
    note?: string;
  };
  /** Calibration flags attached after a sequence scan */
  calibrationIssueIds?: string[];
  /** Optional fix candidates generated for a flagged range */
  calibrationFixUrls?: string[];
  /** Per-shot camera, lens, emotion, and look. Auto fields compile to no extra prompt text. */
  directorControls?: {
    cameraMotion?: string;
    lensFraming?: string;
    performanceEmotion?: string;
    visualLook?: string;
  };
}

/**
 * How the director works this project:
 * - auto: minimal input (title + logline) → system builds treatment + shot list
 * - lab: full stations (world, script, prompts, direction, continuity)
 * Berserker is separate — it only changes creative intensity, not this mode.
 */
export type WorkflowMode = 'auto' | 'lab';

/** Project-level generation / prompt control (Concept Lab · Prompts station) */
export interface GenerationSettings {
  spendMode?: 'reserve' | 'unhinged' | 'full_throttle';
  /** auto = minimal one-click build; lab = full pre-production control */
  workflowMode?: WorkflowMode;
  /** Default quality for generate buttons */
  defaultQuality?: GenQuality;
  /** Injected at the start of every auto-built prompt */
  masterPrompt?: string;
  /** Always appended after the shot prompt */
  promptSuffix?: string;
  /** Things the model must avoid */
  negativePrompt?: string;
  /** Default aspect ratio for frames */
  aspectRatio?: string;
  /** Director notes always present in gen prompts */
  directorNotes?: string;
  /** Default video resolution for 1.5 model */
  videoResolution?: '480p' | '720p' | '1080p';
  /** Prefer multi-ref character/set lock on video when no still */
  preferMultiRefVideo?: boolean;
  /** Target assembled runtime in minutes: 1, 2, 5, 7, 12, 18, or 22 */
  runtimeMinutes?: 1 | 2 | 5 | 7 | 12 | 18 | 22;
  /** Specialized episode build. micro-drama uses the existing cliffhanger preset. */
  episodeFormat?: 'standard' | 'micro-drama';
  /** Script preset wired to the selected episode format. */
  scriptPresetId?: string;
  /** Director locked beats/shots before spending render budget */
  beatsLocked?: boolean;
}

export interface Character {
  id: string;
  name: string;
  role: string;
  description: string;
  referenceImageUrl?: string;
  /** Visual medium for generation */
  medium?: CharacterMedium;
  silhouette?: string;
  palette?: string;
  wardrobe?: string;
  faceNotes?: string;
  signatureProp?: string;
  personality?: string;
  catchphrase?: string;
  /**
   * Where this person sits in their reference still
   * (e.g. "far left doorway", "only a shadow silhouette").
   * Critical when multiple people share one discover frame.
   */
  subjectHint?: string;
  /** hero | supporting | silhouette | background — from Discover */
  visibility?: 'hero' | 'supporting' | 'silhouette' | 'background';
  /** Lab: what they want in this episode/film */
  objective?: string;
  /** Lab: how they change */
  arc?: string;
  /** Lab: director notes — how to play them */
  directionNotes?: string;
  /** Lab: relationship map (free text) */
  relationships?: string;
  /**
   * Locked sitcom memory — always re-injected into prompts
   * (scar, catchphrase, “always late”, etc.)
   */
  memoryNotes?: string;
  /** Discrete memory facts (episode bible bullets) */
  memoryFacts?: string[];
  voiceAxes?: VoiceAxes;
  voiceVariants?: VoiceVariant[];
  activeVoiceId?: string;
  /** Preferred xAI TTS / video reference voice id (ara, eve, leo, rex, sal…) */
  ttsVoiceId?: string;
  /** Saved Voice Library profile locked to this character (models/VoiceProfile id) */
  voiceProfileId?: string;
  /** Voice vendor for the locked voice. Defaults to xAI (zero-setup). */
  voiceProvider?: VoiceProvider;
  /** Non-speaking character (e.g. a silent mascot): never receives generated dialogue or dubs */
  nonSpeaking?: boolean;
  /** Alias of nonSpeaking kept for imported packs */
  silent?: boolean;
  voiceRole?: 'speaking' | 'non-speaking';
  /**
   * Optional URL of a short voice sample the director uploaded for craft notes.
   * Note: xAI video API accepts preset voice_ids only (not custom clips) in public API.
   */
  voiceSampleUrl?: string;
  /** Multi-angle / multi-shot visual plates (in addition to referenceImageUrl) */
  visualReferenceUrls?: string[];
  /**
   * Voice Profile — personality, tone, reaction style, speech patterns.
   * Injected into video prompts; pairs with ttsVoiceId for face+voice lock.
   */
  voiceProfile?: VoiceProfile;
  tags?: string[];
  /**
   * Consistency lock — when set, prompts forbid redesigning this character.
   * Survives AI gens so series cast doesn't get "wiped."
   */
  consistencyLock?: {
    modelSheet: string;
    doNotChange: string;
    referenceUrls: string[];
    locked: boolean;
    lockedAt?: string;
  };
  /** Link to downloaded/shared character pack id */
  packId?: string;
}

/** One spoken line attached to a shot */
/** Stored summary of the last voice critique for a line. */
export interface VoiceCritiqueSummary {
  status: 'pass' | 'review' | 'regen_recommended';
  roboticScore: number;
  emotionMatchScore: number;
  recommendedAction: 'keep' | 'adjust_tags' | 'redub_tts' | 'regen_video_audio';
  reasons?: string[];
  source?: 'tts_dub' | 'video_audio';
  checkedAt?: string;
}

export interface ShotVoiceTrack {
  id: string;
  characterId?: string;
  text: string;
  audioUrl: string;
  /** Resolved xAI preset voice used for this line */
  voiceId: string;
  voiceProfileId?: string;
  mode: 'vo' | 'dub';
  startSec?: number;
  endSec?: number;
  updatedAt?: string;
  /** Optional ensemble-mix controls (all optional, backwards compatible). */
  speed?: number;
  pan?: number;
  overlapMs?: number;
  robotFx?: boolean;
  expectedEmotion?: string;
  critique?: VoiceCritiqueSummary;
}

export type VoiceProvider = 'xai' | 'elevenlabs' | 'cartesia';

/** How a character sounds and reacts (packable with visual refs) */
export interface VoiceProfile {
  /** Maps to xAI preset voice when generating video/TTS */
  presetVoiceId?: string;
  tone?: string;
  reactionStyle?: string;
  speechPatterns?: string;
  energy?: string;
  notes?: string;
}

/** Locked location for series continuity (home, office, cafe…) */
export interface EnvironmentLocation {
  id: string;
  name: string;
  placeType: string;
  description: string;
  lighting?: string;
  architecture?: string;
  signatureProps?: string;
  referenceImageUrl?: string;
  /** Extra stills of the same place (angles, time of day) */
  visualReferenceUrls?: string[];
  /** Floor plan / geography notes for procedural reuse */
  layoutNotes?: string;
  /** Style laws for this place only */
  styleNotes?: string;
  /** Town / district / building hierarchy */
  parentLocationId?: string;
  consistencyLock?: {
    modelSheet: string;
    doNotChange: string;
    referenceUrls: string[];
    locked: boolean;
    lockedAt?: string;
  };
  packId?: string;
}

/** Alias — Location Library uses the same shape as EnvironmentLocation */
export type LocationProfile = EnvironmentLocation;

export interface PropAsset {
  id: string;
  name: string;
  description?: string;
  plateUrl?: string;
  fileId?: string;
  doNotChange?: string[];
  packId?: string;
}

export interface MasterRenderRecord {
  episodeId?: string;
  url: string;
  renderedAt: string;
  aspectRatio: string;
  watermarkApplied?: boolean;
  watermarkPosition?: string;
  watermarkImageUrl?: string;
  watermarkOpacity?: number;
  watermarkScale?: number;
}

export interface WorldBible {
  setting?: string;
  timePeriod?: string;
  tone?: string;
  themes?: string;
  audience?: string;
  visualLaws?: string;
  whatNever?: string;
  northStar?: string;
}

export interface ContinuityNotes {
  wardrobeRules?: string;
  locations?: string;
  props?: string;
  timeline?: string;
  doNotBreak?: string;
}

export interface StyleTemplate {
  description: string;
  referenceImageUrl?: string;
  /** Optional Style DNA pack id */
  dnaId?: string;
}

export interface BrandFusionAsset {
  url: string;
  label?: string;
}

export interface BrandFusionBrand {
  name: string;
  assets: BrandFusionAsset[];
  notes?: string;
}

/** Dual-brand visual fusion plates for brand-fusion (and optional commercial) projects */
export interface BrandFusionSettings {
  brandA: BrandFusionBrand;
  brandB: BrandFusionBrand;
  fusionStyle?: string;
}

export interface Channel {
  id: string;
  name: string;
  description: string;
  price: number;
  projectIds: string[];
  subscriberCount?: number;
  createdAt: string;
}

export interface Project {
  id: string;
  title: string;
  type: ProjectType;
  logline: string;
  concept?: string;
  synopsis?: string;
  style?: StyleTemplate;
  berserker: boolean;
  shots: Shot[];
  characters?: Character[];
  /** Full teleplay / master script (Concept Lab) */
  script?: string;
  /** Structured world bible (Concept Lab) */
  worldBible?: WorldBible;
  /** Continuity desk notes (Concept Lab) */
  continuity?: ContinuityNotes;
  /** Master prompt control + default quality (Concept Lab) */
  generationSettings?: GenerationSettings;
  /** Dual-brand visual fusion plates (Brand A + Brand B) */
  brandFusion?: BrandFusionSettings;
  /** Marketing Studio brand kit (short-form / ads) */
  brandKit?: {
    brandName?: string;
    product?: string;
    audience?: string;
    offer?: string;
    cta?: string;
    tone?: string;
    visualLaws?: string;
    never?: string;
    competitorsAvoid?: string;
    urlOrHandle?: string;
  };
  /** Active ad format id from Marketing Studio */
  adFormatId?: string;
  /** Locked environments / Location Library for this project / series */
  environments?: EnvironmentLocation[];
  /** Default environment id for new shots */
  defaultEnvironmentId?: string;
  /** Project-tagged props pulled from the account Prop Bank */
  props?: PropAsset[];
  /** Soundtrack plan: opening theme, trailer score, mid-episode cues, ending credits music */
  soundtrack?: import('@/lib/soundtrack').SoundtrackPlan;
  /** Baked master episode MP4s persisted to Blob */
  masterRenders?: MasterRenderRecord[];
  /** Whether Director's Mark title beat was inserted */
  directorsMarkInserted?: boolean;
  /** Last calibration report JSON */
  calibrationReport?: {
    scannedAt: string;
    issueCount: number;
    summary: string;
    issues: Array<Record<string, unknown>>;
  };
  isFirstCut?: boolean;
  firstCutPath?: string;
  format?: ProductionFormat;
  episodes?: EpisodeBeat[];
  scenes?: SceneBeat[];
  /** Optional, additive: seasons grouping episodes for shows. */
  seasons?: SeasonBeat[];
  assetRig?: AssetRig;
  commercialBreaks?: CommercialBreakConfig[];
  authorshipTrail?: unknown[];
  authorshipFingerprint?: string;
  starterTemplateId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface FeedFilm {
  id: string;
  title: string;
  logline: string;
  creator?: string;
  creatorUsername?: string;
  creatorId?: string;
  likeCount?: number;
  commentCount?: number;
  ratingAvg?: number;
  ratingCount?: number;
  publishedAt?: string;
  previewClip?: string;
  project?: { previewClip?: string; type?: string; clipCount?: number } | null;
}

export const PROJECT_TYPES: { value: ProjectType; label: string; desc: string }[] = [
  { value: 'sitcom', label: 'SITCOM EPISODE', desc: 'Serialized episode. Characters. Punchlines. Heart.' },
  { value: 'film', label: 'SHORT FILM', desc: 'Cinematic short. Mood, tension, payoff.' },
  { value: 'commercial', label: 'COMMERCIAL', desc: 'Brand film. Sharp, emotional, memorable.' },
  { value: 'anime', label: 'ANIME SHORT', desc: 'Stylized. Expressive. Epic action or quiet beauty.' },
  { value: 'brand-fusion', label: 'BRAND FUSION', desc: 'Two brands. One story. Cultural collision.' },
];
