/**
 * Guided product tour steps for MovieDirector.ai
 * Each step can navigate to a view/tab and explain a feature.
 */

export type TourView =
  | 'landing'
  | 'dashboard'
  | 'workspace'
  | 'channels'
  | 'ideas'
  | 'social'
  | 'feed'
  | 'messages'
  | 'billing';

export type TourTab =
  | 'treatment'
  | 'storyboard'
  | 'clips'
  | 'cast'
  | 'voice'
  | 'timeline'
  | 'publish'
  | 'api';

export interface TourStep {
  id: string;
  title: string;
  body: string;
  view: TourView;
  tab?: TourTab;
  /** Highlight nav label for orientation */
  navHint?: string;
  /** Section within the funnel story */
  chapter: string;
}

export const PRODUCT_TOUR_STEPS: TourStep[] = [
  {
    id: 'welcome',
    chapter: 'Overview',
    title: 'Welcome to MovieDirector.ai',
    body: 'The Studio For Movie Directors. Screen films on the repertory feed, direct with Grok Imagine, lock Continuity, place sponsor breaks, publish to the feed, and message directors in the Inbox. Click Next to walk the studio.',
    view: 'landing',
    navHint: 'Landing',
  },
  {
    id: 'landing-first-cut',
    chapter: 'First Cut',
    title: 'Direct your free First Cut',
    body: 'Start with First Cut. Choose a sitcom pilot, short film, brand commercial, or launch trailer, preview the $0 pre-rendered sample, then continue into the $9 / 10-day mini-trial when you want to generate your own.',
    view: 'landing',
    navHint: 'Landing hero',
  },
  {
    id: 'landing-pricing',
    chapter: 'Membership',
    title: 'Membership on the landing page',
    body: 'Review Free, Creator, Pro, and Studio memberships plus credit packs. Free covers planning and the First Cut sample. Paid memberships add monthly credits and full generation. Scroll the cards, then continue.',
    view: 'landing',
    navHint: 'Pricing',
  },
  {
    id: 'billing',
    chapter: 'Membership',
    title: 'Membership & credits',
    body: 'See your wallet, plan status, First Cut path, $9 / 10-day mini-trial, checkout, customer portal, and usage ledger. Generation charges credits or the free First Cut allowance. Failed generations refund automatically.',
    view: 'billing',
    navHint: 'Pricing / credits',
  },
  {
    id: 'dashboard',
    chapter: 'Studio home',
    title: 'Your productions',
    body: 'Every production lives here. The banner shows First Cut status, free sample generations left, trial state, and credit balance. Open a production or start a new one to enter the director workspace.',
    view: 'dashboard',
    navHint: 'Projects',
  },
  {
    id: 'feed',
    chapter: 'Repertory',
    title: 'Repertory Feed',
    body: 'Screen films other directors published. Open a title for the logline, likes, comments, ratings, and a direct message to the creator. Publish once and keep your work in the repertory.',
    view: 'feed',
    navHint: 'Feed',
  },
  {
    id: 'social',
    chapter: 'Share',
    title: 'Social Studio',
    body: 'Download the master MP4, copy ready-made caption packs, open X and LinkedIn share windows, and take TikTok, Reels, Shorts, and YouTube captions with you. Publish lives on the MovieDirector feed.',
    view: 'social',
    navHint: 'Social',
  },
  {
    id: 'ideas',
    chapter: 'Ideation',
    title: 'Idea Lab',
    body: 'Brainstorm sitcom premises, commercial variants, and series concepts before you commit a full production.',
    view: 'ideas',
    navHint: 'Idea Lab',
  },
  {
    id: 'messages',
    chapter: 'Inbox',
    title: 'Director Inbox',
    body: 'Message directors 1:1. Search a handle, open a thread, and keep unread counts in view after someone finds you on the feed.',
    view: 'messages',
    navHint: 'Inbox',
  },
  {
    id: 'channels',
    chapter: 'Series',
    title: 'Your Series',
    body: 'Group films and episodes into a series home. Publish to the repertory feed, then add titles to a series when you want a dedicated season page.',
    view: 'channels',
    navHint: 'Channels',
  },
  {
    id: 'ws-treatment',
    chapter: 'Director workspace',
    title: 'Workspace · Concept Laboratory',
    body: 'The Lab is pre-production: World Bible (setting, tone, visual laws), Script Control (master teleplay + push dialogue onto shots), Character Direction (objectives, arcs, how to play them), Continuity Desk, and a readiness score before you generate.',
    view: 'workspace',
    tab: 'treatment',
    navHint: 'LAB tab',
  },
  {
    id: 'ws-storyboard',
    chapter: 'Director workspace',
    title: 'Workspace · Storyboard',
    body: 'Shot list with cinematic controls: description, camera, duration, dialogue from Script Control, emotion, acting cues, sound, and camera notes. Direct the board before you spend.',
    view: 'workspace',
    tab: 'storyboard',
    navHint: 'Storyboard tab',
  },
  {
    id: 'ws-cast',
    chapter: 'Director workspace',
    title: 'Workspace · Ensemble Atelier',
    body: 'Style DNA packs, Persona Forge across mediums (live action, 2D, 3D, clay…), The Company repertory library, and Voice Lab for original alternate voices. Tag cast on shots so Continuity Lock holds.',
    view: 'workspace',
    tab: 'cast',
    navHint: 'Ensemble tab',
  },
  {
    id: 'ws-clips',
    chapter: 'Director workspace',
    title: 'Workspace · Generate / Clips',
    body: 'Generate Grok Imagine frames and video: text-to-video, image-to-video, reference-to-video, and extend. Batch the queue, poll jobs, and watch costs before you spend. First Cut covers the free sample; credits cover the rest.',
    view: 'workspace',
    tab: 'clips',
    navHint: 'Clips tab',
  },
  {
    id: 'ws-voice',
    chapter: 'Director workspace',
    title: 'Workspace · Voice',
    body: 'Write per-shot voiceover scripts for assembly and export. Layer VO onto the timeline so the cut feels finished.',
    view: 'workspace',
    tab: 'voice',
    navHint: 'Voice tab',
  },
  {
    id: 'ws-timeline',
    chapter: 'Director workspace',
    title: 'Workspace · Timeline / Assemble',
    body: 'Play the full sequence, batch-generate remaining clips, check the credit estimate, and render the master episode MP4. If a stitch cannot finish, download the ZIP package with clips, manifest, and ffmpeg notes.',
    view: 'workspace',
    tab: 'timeline',
    navHint: 'Timeline tab',
  },
  {
    id: 'ws-publish',
    chapter: 'Director workspace',
    title: 'Workspace · Publish & credit',
    body: 'Publish to the MovieDirector repertory feed, place sponsor breaks, copy share captions, and add the film to your series. Screen the cut, then keep directing.',
    view: 'workspace',
    tab: 'publish',
    navHint: 'Publish tab',
  },
  {
    id: 'ws-api',
    chapter: 'Director workspace',
    title: 'Workspace · Director API',
    body: 'Direct programmatically: create projects, queue batch generation, publish, export the authorship trail, and poll master episode renders with your signed-in session token.',
    view: 'workspace',
    tab: 'api',
    navHint: 'API tab',
  },
  {
    id: 'close',
    chapter: 'Next steps',
    title: 'You have the full map',
    body: 'Sign up, plan your free First Cut, preview the $0 pre-rendered sample, then start the $9 / 10-day mini-trial (up to 90s video, 15 stills, and 3,000 voice characters) when you want to generate. Take the tour anytime from the header.',
    view: 'landing',
    navHint: 'Done',
  },
];
