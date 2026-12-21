export const AUTHORSHIP_SCHEMA = 'moviedirector.authorship-trail.v1';
export const AUTHORSHIP_HASH_ALG = 'SHA-256';

export type AuthorshipEventType =
  | 'project_created'
  | 'starter_template_applied'
  | 'scene_added'
  | 'scene_edited'
  | 'episode_added'
  | 'episode_edited'
  | 'shot_added'
  | 'shot_edited'
  | 'plate_attached'
  | 'plate_updated'
  | 'plate_removed'
  | 'video_generation'
  | 'image_generation'
  | 'frame_pin'
  | 'shot_reinsert'
  | 'commercial_break_attached'
  | 'commercial_break_updated'
  | 'publish';

export type AuthorshipActor = {
  userId?: string;
  username?: string;
};

export type AuthorshipEventDraft = {
  type: AuthorshipEventType;
  summary: string;
  payload?: Record<string, unknown>;
  at?: string;
};

export type AuthorshipEvent = {
  id: string;
  at: string;
  type: AuthorshipEventType;
  summary: string;
  actor?: AuthorshipActor;
  payload?: Record<string, unknown>;
  prevHash?: string;
  eventHash?: string;
};

export type AuthorshipStudioIdentity = {
  username: string;
  studioName: string;
  displayName?: string;
};

export type AuthorshipCrewCredit = {
  name: string;
  role: string;
  username?: string;
};

export type AuthorshipManifestBody = {
  schema: typeof AUTHORSHIP_SCHEMA;
  projectId: string;
  title: string;
  format: string;
  type: string;
  logline: string;
  published: boolean;
  studio: AuthorshipStudioIdentity;
  crew: AuthorshipCrewCredit[];
  events: AuthorshipEvent[];
};

export type AuthorshipManifest = AuthorshipManifestBody & {
  eventCount: number;
  fingerprint: {
    algorithm: typeof AUTHORSHIP_HASH_ALG;
    value: string;
    canonicalization: 'sorted-keys-json';
  };
};
