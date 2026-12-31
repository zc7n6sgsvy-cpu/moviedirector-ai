/**
 * Preloaded First AD product knowledge for MovieDirector.ai.
 * Answers are derived from the real studio UI. Planning and Q&A only.
 */

export type FirstAdKnowledgeTopic = {
  id: string;
  title: string;
  keywords: string[];
  answer: string;
};

export type FirstAdAskContext = {
  projectTitle?: string;
  projectType?: string;
  viewLabel?: string;
  stationLabel?: string;
  shotLabel?: string;
  runtimeMinutes?: number;
  format?: string;
};

export const FIRST_AD_STARTER_QUESTIONS = [
  'What does 4-Shot Coverage do?',
  'Where are my videos?',
  'How does Brand Watermark work?',
] as const;

export const FIRST_AD_KNOWLEDGE: FirstAdKnowledgeTopic[] = [
  {
    id: 'nav',
    title: 'Top nav and views',
    keywords: ['feed', 'studio', 'sponsors', 'commercials', 'channels', 'inbox', 'profile', 'produce', 'demo', 'nav', 'preview'],
    answer:
      'Top nav: Feed screens published films. Studio opens the production slate at /studio. Sponsors is /commercials. Channels holds series subscriptions. Inbox is 1:1 director messages. Studio Profile edits your studio, Brand Watermark, and training opt-out. Produce jumps back to /studio. Signed-out Studio and workspace show the Demo Director preview (Example Preview of the five-step console).',
  },
  {
    id: 'action-rail',
    title: 'Production Area and 3-Step Action Rail',
    keywords: ['brief', 'first ad', 'lock beats', 'render whole episode', 'action rail', 'production area', '3-step'],
    answer:
      'In the Production Area, the 3-Step Action Rail is: 1) Brief → First AD AI sends premise, format, runtime, and tone to build beats and a shot list. 2) Lock Beats & Shots freezes 3-Box / Pro Beat pins before spend. 3) Render Whole Episode opens the master render review. Video never starts until you confirm that review.',
  },
  {
    id: 'runtime',
    title: 'Runtime length, adaptive formats, and live quote',
    keywords: ['runtime', '5m', '7m', '12m', '18m', '22m', 'budget', 'quote', 'token', '480p', '720p', '1080p', 'half-hour'],
    answer:
      'Runtime pills are 5m, 7m, 12m, 18m, and 22m. Sitcom defaults to 12m. Structures adapt: 5m Mini-Episode Short, 7m Web Episode, 12m Half-Block Episode, 18m Streaming Half-Hour, 22m Full Broadcast Half-Hour. The live Estimated Budget Range shows First AD text cost, target shot count, and 480p Draft vs 720p/1080p Hero ranges. Quotes are estimates so you can size runtime before generating.',
  },
  {
    id: 'script-presets',
    title: 'Script Presets and Idea Lab',
    keywords: ['script', 'preset', 'idea lab', '3-box', 'pro beats', 'lock pin', 'cliffhanger', 'seed', 'misread', 'snap', 'match my edits', 'custom rewrite', 'season'],
    answer:
      'Idea Lab and Script Control can write from one sentence into Scene, Episode, or Season. Presets: Micro-drama cliffhanger, In-media-res thriller, Prestige pilot arc, Sitcom comedy engine, Short-form story, Brand commercial, Launch trailer, Emotional drama, plus Custom. Toggle 3-Box (Beginning / Middle / End) or Pro Beats. Pin Lock on a box or beat to keep it. Cliffhanger Chain plants Seed, then Misread, then Snap. Refine with Match my edits or Custom rewrite.',
  },
  {
    id: 'trial-allowance',
    title: 'Credits, First Cut, and the $9 mini-trial',
    keywords: ['credits', '0 credits', 'mini-trial', 'trial', 'first cut', 'billing', 'upgrade', 'generate frame'],
    answer:
      'Free directors plan for free and preview the $0 pre-rendered sample. Live GENERATE FRAME, ANIMATE TO VIDEO, and master render need credits or the $9 / 10-day mini-trial: up to 90s video, 15 stills, and 3,000 voice characters. At 0 credits, a persistent prompt offers that checkout before First Cut is finished. Directors who already used the mini-trial open Billing to upgrade or buy credits.',
  },
  {
    id: 'storyboard-clips',
    title: 'Storyboard and Clips buttons',
    keywords: ['generate frame', 'retake frame', '4-shot', 'coverage', 'animate', 'continuity bridge', 'watch', 'download', 'copy video prompt', 're-breakdown', 'play sequence', 'clips', 'director controls', 'camera motion', 'lens', 'emotion', 'look', 'dolly', 'anamorphic', 'watch videos', 'watch now'],
    answer:
      'Storyboard: GENERATE FRAME / RETAKE FRAME makes the still. 4-SHOT COVERAGE expands one locked still into wide, over-the-shoulder, close-up, and insert. ANIMATE TO VIDEO (or Retake Clip) makes motion. + Continuity bridge → next shot inserts an image-edit bridge between neighbor A and B frames. After a clip exists, the card shows an inline player, Watch in Screening Room, Download Clip, and Retake Clip. Clip-ready toasts include Watch Now, which opens that clip in All Project Videos. COPY VIDEO PROMPT copies the motion prompt. RE-BREAKDOWN rebuilds synopsis and shot list. PLAY SEQUENCE jumps to the Screening Room preview player. Watch Videos (N) in the sticky studio bar opens every clip and full render from any scene. Each shot card has a compact Director Controls bar, Auto by default: camera motion (static, dolly in, dolly out, tracking pan, handheld, crane orbit, whip pan), lens framing (wide 24mm, classic 35mm, portrait 50mm, close-up 85mm, anamorphic), performance emotion (focused, joy, tension, anger, vulnerability, deadpan), and visual look (modern cinema, 1970s film, 1980s neon, 1990s 35mm, noir contrast, commercial gloss). Non-Auto choices append a short cinematography directive to the frame and video prompts.',
  },
  {
    id: 'studio-views-videos',
    title: 'Scenes, Full Episode, Full Movie, and Watch Videos',
    keywords: [
      'where are my videos',
      'where do my videos',
      'see the whole episode',
      'see the whole movie',
      'full episode',
      'full movie',
      'scenes switcher',
      'watch videos',
      'all project videos',
      'scene jump',
    ],
    answer:
      'The sticky studio bar has a Scenes | Full Episode or Full Movie switcher. Movies use Full Movie. Series and episodic projects use Full Episode. If format is unset, the switcher stays on Full Episode. Scenes is for one scene at a time: storyboard cards, Director Controls, frames, and clips, with Scene 1 / Scene 2 pills to jump. Full Episode or Full Movie opens the whole cut in scene and shot order, with Screening Room PLAY SEQUENCE, Episode Readiness, Render Whole Episode, and Render Master Episode. Watch Videos (N) sits beside that switcher on desktop and mobile, including while you edit a single scene. It opens All Project Videos: full renders with Download MP4, then every scene clip with an inline player, Watch in Screening Room, Jump to Scene, and Download MP4. After ANIMATE TO VIDEO, the success toast Watch Now opens that clip immediately.',
  },
  {
    id: 'director-controls',
    title: 'Director Controls and Episode Readiness',
    keywords: ['director controls', 'camera motion', 'lens framing', 'performance emotion', 'visual look', 'episode readiness', 'still-only', 'readiness check'],
    answer:
      'Director Controls sit on each Storyboard shot card, collapsed and Auto by default. Open the bar to set camera motion, lens framing, performance emotion, and visual look. Auto adds nothing to the prompt. Any other choice appends a short cinematography directive to GENERATE FRAME / editImage and ANIMATE TO VIDEO / generateVideo. Episode Readiness is the checklist above Render Whole Episode and Render Master Episode: clip-ready count, still-only shots, missing cast, location, or Brand Fusion refs, Brand Watermark status, and quick-fix hints.',
  },
  {
    id: 'ensemble',
    title: 'Ensemble Atelier and continuity tools',
    keywords: ['ensemble', 'style dna', 'persona forge', 'company', 'voice lab', 'identity banks', 'continuity lock', 'narrative engine', 'commercial break'],
    answer:
      'Ensemble Atelier holds Style DNA, Persona Forge character design, The Company reusable cast, and Voice Lab. Identity Banks store cast, sets, and props. Continuity Lock keeps faces and places from drifting. Narrative Engine proposes stronger hooks and turns. Commercial Break Editor places pre-roll, mid-roll, and post-roll sponsor spots.',
  },
  {
    id: 'engines',
    title: 'Video engines',
    keywords: ['engine', 'grok', 'runway', 'seedance', 'seedance 2.6', 'flash', 'muse', 'muse video 2', 'minimax', 'ltx', 'pixverse', 'wan', 'wan 3.0', 'coming soon', 'audio'],
    answer:
      'Clip Lab engine picker: Grok Imagine Video 1.5 is the default hero engine with synced audio; 1.5 Lite is the draft/trial path. Also listed: Seedance 2.6 flagship cinematic with native audio, Seedance 2.6 Flash for fast pre-final takes, Meta Muse Video 2 for dialogue plus synced sound effects, Runway Gen-4.5, Seedance 2.5, MiniMax H3, LTX 2.5 Fast, PixVerse V7, Alibaba Wan 2.7, and Wan 3.0 Prime. Coming soon means that engine is in the catalog but its API key is not configured, so it stays disabled and Grok Imagine remains available.',
  },
  {
    id: 'profile-export',
    title: 'Studio Profile, watermark, render, and publish',
    keywords: ['watermark', 'brand watermark', 'opt out', 'training', 'render', 'publish', 'master', 'export', 'episode readiness', 'still-only', 'continuity check'],
    answer:
      'Studio Profile can upload a Brand Watermark with a 16:9 preview. Full-episode masters stamp it automatically; the Assemble / render review has an On/Off toggle for a clean master. The same profile has Opt out of directing-agent training data. Episode Readiness sits above Render Whole Episode and Render Master Episode: it reports clip-ready count, still-only shots, missing cast/location/Brand Fusion refs, watermark status, and quick-fix hints. Render Whole Episode / Render Master Episode bakes the cut. Publish sends the film to the Feed and Channels.',
  },
  {
    id: 'native-editor',
    title: 'Native Agentic Video Editor',
    keywords: [
      'how do i edit a shot',
      'edit a shot',
      'native editor',
      'open native editor',
      'where do i change one part of a video',
      'change one part of a video',
      'how do i compare before/after',
      'compare before after',
      'split slider',
      'shot strip',
      'cut here',
    ],
    answer:
      'Open Native Editor from the studio bar Edit button, Full Episode Open Native Editor, or Edit on any Watch Videos clip. The editor lives at /studio/editor. Try Sample Clip if you want to explore first. Click a shot on the Shot Strip, optionally Select Region, then type a change such as relight shot 2 warm golden hour. Confirm Edit Plan shows the scope, warnings, and an honest execution badge: Instant Local FFmpeg · $0, Live Model, or Preview Simulation — API Key Required. After Apply, compare with Split Slider, Side-by-Side, or Hold Original. Edit Stack keeps versions; removing a layer is reversible.',
  },
  {
    id: 'brand-fusion-coach',
    title: 'Brand Fusion plates and First AD coach',
    keywords: ['brand fusion', 'brand a', 'brand b', 'combined reference', 'coach next step', 'pitch 3 ideas', 'jump there'],
    answer:
      'Brand Fusion projects show Brand A and Brand B upload cards in Concept. Drop PNG, WebP, or JPEG plates up to 5MB. The Combined Reference Strip is the exact pack sent to frame generation and video compositing. First AD Focused mode has Coach Next Step and Pitch 3 Ideas. Coach Next Step reads production readiness and offers Jump there to Storyboard, the next clip, Ensemble, fusion plates, preview, or master render.',
  },
];

export const FIRST_AD_KNOWLEDGE_IDS = FIRST_AD_KNOWLEDGE.map((topic) => topic.id);

function normalize(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9+/\s-]/g, ' ').replace(/\s+/g, ' ').trim();
}

export function matchFirstAdKnowledge(question: string): FirstAdKnowledgeTopic {
  const q = normalize(question);
  let best = FIRST_AD_KNOWLEDGE[0];
  let bestScore = -1;
  for (const topic of FIRST_AD_KNOWLEDGE) {
    let score = 0;
    for (const keyword of topic.keywords) {
      if (q.includes(normalize(keyword))) score += keyword.length > 4 ? 3 : 2;
    }
    if (q.includes(normalize(topic.title))) score += 4;
    if (score > bestScore) {
      best = topic;
      bestScore = score;
    }
  }
  if (bestScore <= 0) {
    return {
      id: 'fallback',
      title: 'Studio overview',
      keywords: [],
      answer:
        'I can explain any MovieDirector.ai control: Feed, Studio, Production Area runtime and budget quote, Script Presets, Storyboard, Director Controls, Clips, Screening Room, Watch Videos, Native Editor, Scenes / Full Episode / Full Movie, Ensemble, engines, Episode Readiness, Brand Watermark, and Publish. Ask about a specific button or tab.',
    };
  }
  return best;
}

export function formatFirstAdContext(context?: FirstAdAskContext | null): string {
  if (!context) return 'No production context.';
  return [
    context.projectTitle ? `Project: ${context.projectTitle}` : '',
    context.projectType ? `Type: ${context.projectType}` : '',
    context.format ? `Format: ${context.format}` : '',
    context.runtimeMinutes ? `Runtime: ${context.runtimeMinutes}m` : '',
    context.viewLabel ? `View: ${context.viewLabel}` : '',
    context.stationLabel ? `Station: ${context.stationLabel}` : '',
    context.shotLabel ? `Shot: ${context.shotLabel}` : '',
  ]
    .filter(Boolean)
    .join(' · ') || 'No production context.';
}

export function buildFirstAdAskSystemPrompt(): string {
  const catalog = FIRST_AD_KNOWLEDGE.map(
    (topic) => `${topic.title}: ${topic.answer}`
  ).join('\n');
  return [
    'You are the First AD for MovieDirector.ai, The Studio For Movie Directors.',
    'Answer only from this product knowledge. Do not invent buttons, tabs, or prices.',
    'Keep answers concise, specific, and director-facing. Planning and Q&A spend no render credits.',
    catalog,
  ].join('\n\n');
}

export function fallbackFirstAdAnswer(question: string, context?: FirstAdAskContext | null): string {
  const topic = matchFirstAdKnowledge(question);
  const where = formatFirstAdContext(context);
  return `${topic.answer} Current screen: ${where}.`;
}

export function knowledgeCoversRequiredSurfaces(): boolean {
  const blob = FIRST_AD_KNOWLEDGE.map((topic) => `${topic.title} ${topic.answer} ${topic.keywords.join(' ')}`).join('\n').toLowerCase();
  const required = [
    'feed',
    'studio',
    'sponsors',
    'channels',
    'inbox',
    'studio profile',
    'produce',
    'brief → first ad ai',
    'lock beats',
    'render whole episode',
    '5m',
    '22m',
    '3-box',
    'pro beats',
    '4-shot coverage',
    'continuity bridge',
    'watch in screening room',
    'play sequence',
    'watch videos',
    'full episode',
    'full movie',
    'style dna',
    'persona forge',
    'voice lab',
    'grok imagine video 1.5',
    'coming soon',
    'brand watermark',
    'opt out',
    'director controls',
    'episode readiness',
    'seedance 2.6',
    'muse video 2',
    'wan 3.0 prime',
  ];
  return required.every((item) => blob.includes(item));
}
