export type StudioTab =
  | 'treatment'
  | 'storyboard'
  | 'clips'
  | 'cast'
  | 'chars'
  | 'sets'
  | 'lock'
  | 'voice'
  | 'ads'
  | 'timeline'
  | 'preview'
  | 'publish'
  | 'trail'
  | 'api';

export type StudioStepId = 1 | 2 | 3 | 4 | 5;

export type StudioStep = {
  id: StudioStepId;
  key: 'concept' | 'cast' | 'shots' | 'sponsors' | 'render';
  label: string;
  short: string;
  hint: string;
  defaultTab: StudioTab;
  tabs: StudioTab[];
};

export const STUDIO_STEPS: StudioStep[] = [
  {
    id: 1,
    key: 'concept',
    label: 'Concept & Script',
    short: 'Concept',
    hint: 'Title, logline, treatment, and the teleplay.',
    defaultTab: 'treatment',
    tabs: ['treatment'],
  },
  {
    id: 2,
    key: 'cast',
    label: 'Cast, Sets & Props',
    short: 'Cast',
    hint: 'Lock faces, locations, and signature objects.',
    defaultTab: 'chars',
    tabs: ['chars', 'sets', 'lock', 'cast'],
  },
  {
    id: 3,
    key: 'shots',
    label: 'Episode Shots',
    short: 'Shots',
    hint: 'Board the episode, generate frames, then motion.',
    defaultTab: 'storyboard',
    tabs: ['storyboard', 'clips', 'voice'],
  },
  {
    id: 4,
    key: 'sponsors',
    label: 'Sponsor Breaks',
    short: 'Sponsors',
    hint: 'Place pre-roll, mid-roll, and post-roll spots.',
    defaultTab: 'ads',
    tabs: ['ads'],
  },
  {
    id: 5,
    key: 'render',
    label: 'Render & Publish',
    short: 'Render',
    hint: 'Bake the master episode, then publish.',
    defaultTab: 'timeline',
    tabs: ['timeline', 'preview', 'publish', 'trail', 'api'],
  },
];

export const STUDIO_TAB_LABELS: Record<StudioTab, string> = {
  treatment: 'Script',
  storyboard: 'Shot list',
  clips: 'Generate',
  cast: 'Ensemble',
  chars: 'Cast',
  sets: 'Sets',
  lock: 'Plates',
  voice: 'Voice',
  ads: 'Breaks',
  timeline: 'Assemble',
  preview: 'Screening',
  publish: 'Publish',
  trail: 'Trail',
  api: 'API',
};

export function stepForTab(tab: StudioTab): StudioStep {
  return STUDIO_STEPS.find((step) => step.tabs.includes(tab)) || STUDIO_STEPS[0];
}

export function defaultTabForStep(stepId: StudioStepId): StudioTab {
  return STUDIO_STEPS.find((step) => step.id === stepId)?.defaultTab || 'treatment';
}

export function nextStudioStep(stepId: StudioStepId): StudioStep | null {
  return STUDIO_STEPS.find((step) => step.id === ((stepId + 1) as StudioStepId)) || null;
}

export function prevStudioStep(stepId: StudioStepId): StudioStep | null {
  return STUDIO_STEPS.find((step) => step.id === ((stepId - 1) as StudioStepId)) || null;
}
