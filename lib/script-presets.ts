/**
 * Script Presets v1 — client-safe showrunner grammars.
 * Pure data + deterministic matching. No server imports.
 */

export type ScriptScope = 'scene' | 'episode' | 'season';

export type ScriptPresetId =
  | 'micro-drama-cliffhanger'
  | 'in-media-res-thriller'
  | 'prestige-pilot-arc'
  | 'sitcom-comedy-engine'
  | 'short-form-story'
  | 'brand-commercial'
  | 'launch-trailer'
  | 'emotional-drama'
  | 'emotional-fantasy-journey'
  | 'high-stakes-action'
  | 'mystery-drama'
  | 'slice-of-life-character'
  | 'intense-battle'
  | 'custom';

export type EndingShape =
  | 'revelation'
  | 'reversal'
  | 'deadline'
  | 'intrusion'
  | 'payoff'
  | 'cta'
  | 'button'
  | 'tag';

export type HookPointId =
  | 'in-media-res'
  | 'contradiction'
  | 'stakes-first'
  | 'open-loop'
  | 'pattern-interrupt'
  | 'curiosity-gap'
  | 'silent-visual-action'
  | 'conflict-first-image'
  | 'sound-off-legible'
  | 'price-raise'
  | 'mini-reversal'
  | 'midpoint-crunch'
  | 'turn-60'
  | 'cut-before-reaction'
  | 'pair-next-hook'
  | 'problem-agitate'
  | 'proof-demo'
  | 'soft-cta'
  | 'hard-stop-button';

export type ProBeat = {
  key: string;
  label: string;
  timing?: string;
  role: string;
};

export type ScriptPreset = {
  /** Optional visual tone hint (high-view drama presets). */
  visualToneHint?: string;
  /** Optional paired soundtrack preset id (see lib/soundtrack.ts). */
  soundtrackPresetId?: string;
  id: ScriptPresetId;
  label: string;
  blurb: string;
  keywords: string[];
  scopes: ScriptScope[];
  hooks: { beginning: HookPointId[]; middle: HookPointId[]; end: HookPointId[] };
  endingShapes: EndingShape[];
  beatMap: Record<ScriptScope, string[]>;
  proBeats: ProBeat[];
};

export const HOOK_POINT_IDS: HookPointId[] = [
  'in-media-res',
  'contradiction',
  'stakes-first',
  'open-loop',
  'pattern-interrupt',
  'curiosity-gap',
  'silent-visual-action',
  'conflict-first-image',
  'sound-off-legible',
  'price-raise',
  'mini-reversal',
  'midpoint-crunch',
  'turn-60',
  'cut-before-reaction',
  'pair-next-hook',
  'problem-agitate',
  'proof-demo',
  'soft-cta',
  'hard-stop-button',
];

export const SCRIPT_PRESET_IDS: ScriptPresetId[] = [
  'micro-drama-cliffhanger',
  'in-media-res-thriller',
  'prestige-pilot-arc',
  'sitcom-comedy-engine',
  'short-form-story',
  'brand-commercial',
  'launch-trailer',
  'emotional-drama',
  'emotional-fantasy-journey',
  'high-stakes-action',
  'mystery-drama',
  'slice-of-life-character',
  'intense-battle',
  'custom',
];

export const SCRIPT_SCOPES: ScriptScope[] = ['scene', 'episode', 'season'];

export const ENDING_SHAPES: EndingShape[] = [
  'revelation',
  'reversal',
  'deadline',
  'intrusion',
  'payoff',
  'cta',
  'button',
  'tag',
];

export const HOOK_POINT_LABELS: Record<HookPointId, string> = {
  'in-media-res': 'In media res',
  contradiction: 'Contradiction',
  'stakes-first': 'Stakes first',
  'open-loop': 'Open loop',
  'pattern-interrupt': 'Pattern interrupt',
  'curiosity-gap': 'Curiosity gap',
  'silent-visual-action': 'Silent visual action',
  'conflict-first-image': 'Conflict first image',
  'sound-off-legible': 'Sound-off legible',
  'price-raise': 'Price raise',
  'mini-reversal': 'Mini-reversal',
  'midpoint-crunch': 'Midpoint crunch',
  'turn-60': 'Turn at 60%',
  'cut-before-reaction': 'Cut before reaction',
  'pair-next-hook': 'Pair next hook',
  'problem-agitate': 'Problem agitate',
  'proof-demo': 'Proof demo',
  'soft-cta': 'Soft CTA',
  'hard-stop-button': 'Hard-stop button',
};

const ALL_SCOPES: ScriptScope[] = ['scene', 'episode', 'season'];

export const SCRIPT_PRESETS: ScriptPreset[] = [
  {
    id: 'micro-drama-cliffhanger',
    label: 'Micro-drama cliffhanger',
    blurb: 'Vertical 60–120s episodes that open on conflict and cut on a world-action cliffhanger.',
    keywords: ['micro', 'vertical', 'short drama', 'reelshort', 'dramabox'],
    scopes: ALL_SCOPES,
    hooks: {
      beginning: ['conflict-first-image', 'sound-off-legible', 'silent-visual-action'],
      middle: ['turn-60', 'price-raise', 'open-loop'],
      end: ['cut-before-reaction', 'pair-next-hook', 'open-loop'],
    },
    endingShapes: ['revelation', 'reversal', 'deadline', 'intrusion'],
    beatMap: {
      scene: [
        '0–5s: sound-off conflict first image; no establishing walk.',
        'Turn near 60% on a character choice.',
        'Last 5s: world-action cliffhanger; cut before reaction.',
      ],
      episode: [
        'Open on conflict the muted viewer can read.',
        'Escalate cost; turn ~60% on a choice.',
        'Cliffhanger last 5s; pair ending with next hook.',
      ],
      season: [
        'Each episode: conflict open, 60% turn, world-action cliff.',
        'Rotate revelation / reversal / deadline / intrusion.',
        'Never repeat the previous ending shape.',
      ],
    },
    proBeats: [
      { key: 'hook-0-5s', label: '0–5s Hook', timing: '0–5s', role: 'Sound-off conflict first image. No establishing walk.' },
      { key: 'escalation', label: 'Escalation', role: 'Raise the cost of staying still.' },
      { key: 'turn-60', label: '~60% Turn', timing: '~60%', role: 'Character choice that recasts the open.' },
      { key: 'fallout', label: 'Fallout', role: 'Show the immediate cost of that choice.' },
      { key: 'cliffhanger', label: 'Cliffhanger', timing: 'last 5s', role: 'World-action cliff. Cut before the reaction.' },
      { key: 'next-ep-open', label: 'Next-Ep Open', role: 'Optional pair note: the next episode opens on the unpaid reaction.' },
    ],
  },
  {
    id: 'in-media-res-thriller',
    label: 'In-media-res thriller',
    blurb: 'Start mid-danger, withhold the key fact, then reframe earlier evidence in a fair-play reveal.',
    keywords: ['thriller', 'murder', 'mystery', 'killer', 'spy', 'heist'],
    scopes: ALL_SCOPES,
    hooks: {
      beginning: ['in-media-res', 'contradiction', 'open-loop'],
      middle: ['mini-reversal', 'price-raise', 'curiosity-gap'],
      end: ['cut-before-reaction', 'open-loop'],
    },
    endingShapes: ['revelation', 'reversal', 'deadline', 'intrusion'],
    beatMap: {
      scene: [
        'Open mid-danger with withheld information.',
        'Plant a contradiction; false safety, then mini-reversal.',
        'Fair-play reveal that reframes earlier evidence.',
      ],
      episode: [
        'Cold open in motion; trust starts intact.',
        'Erode trust with mini-reversals and withheld facts.',
        'Reveal recasts the evidence the viewer already saw.',
      ],
      season: [
        'Season question planted in the first danger beat.',
        'Each episode: false safety → trust erosion → mini-reversal.',
        'Rotate revelation / reversal / deadline / intrusion.',
      ],
    },
    proBeats: [
      { key: 'mid-danger-open', label: 'Mid-Danger Open', role: 'Start inside the threat with a withheld fact.' },
      { key: 'false-safety', label: 'False Safety', role: 'A brief calm that the viewer should not trust.' },
      { key: 'trust-erosion', label: 'Trust Erosion', role: 'Allies, evidence, or memory start to slip.' },
      { key: 'mini-reversal', label: 'Mini-Reversal', role: 'A smaller turn that raises the price of being wrong.' },
      { key: 'fair-play-reveal', label: 'Fair-Play Reveal', role: 'Reframe evidence the viewer already saw.' },
    ],
  },
  {
    id: 'prestige-pilot-arc',
    label: 'Prestige pilot arc',
    blurb: 'Stakes-first theme image, escalating cost, irreversible choice, and a season question.',
    keywords: ['pilot', 'prestige', 'saga', 'epic'],
    scopes: ALL_SCOPES,
    hooks: {
      beginning: ['stakes-first', 'in-media-res', 'open-loop'],
      middle: ['price-raise', 'midpoint-crunch', 'mini-reversal'],
      end: ['turn-60', 'pair-next-hook'],
    },
    endingShapes: ['revelation', 'reversal', 'deadline', 'payoff', 'intrusion'],
    beatMap: {
      scene: [
        'Stakes-first theme image.',
        'Inciting incident already in motion.',
        'Irreversible choice that opens a larger question.',
      ],
      episode: [
        'Theme image, then inciting incident in motion.',
        'Escalating cost and midpoint reversal.',
        'Irreversible choice plus the season question.',
      ],
      season: [
        'Five movements: hook, setup, escalation, collapse, payoff.',
        'Each episode raises cost and keeps the season question live.',
        'Rotate ending shapes; no consecutive repeats.',
      ],
    },
    proBeats: [
      { key: 'inciting-image', label: 'Inciting Image', role: 'Stakes-first theme image the season can return to.' },
      { key: 'act-1-turn', label: 'Act 1 Turn', role: 'The irreversible step out of the ordinary world.' },
      { key: 'midpoint-reversal', label: 'Midpoint Reversal', role: 'The plan flips; cost becomes personal.' },
      { key: 'all-is-lost', label: 'All-Is-Lost', role: 'The lowest point before the season question lands.' },
      { key: 'season-question', label: 'Season Question', role: 'Leave the larger question live and specific.' },
    ],
  },
  {
    id: 'sitcom-comedy-engine',
    label: 'Sitcom comedy engine',
    blurb: 'Cold-open gag states the comic premise; A-plot and B-plot collide, then a tag or button.',
    keywords: ['sitcom', 'comedy', 'funny', 'workplace'],
    scopes: ALL_SCOPES,
    hooks: {
      beginning: ['pattern-interrupt', 'contradiction', 'stakes-first'],
      middle: ['midpoint-crunch', 'mini-reversal', 'price-raise'],
      end: ['hard-stop-button', 'cut-before-reaction'],
    },
    endingShapes: ['tag', 'button', 'reversal', 'payoff'],
    beatMap: {
      scene: [
        'Cold-open gag states the comic premise.',
        'Escalate the misunderstanding.',
        'Button or tag that lands the joke.',
      ],
      episode: [
        'Cold open states the comic premise.',
        'A-plot launch, B-plot parallel, midpoint crunch.',
        'Climax convergence, then tag or button.',
      ],
      season: [
        'Each episode restates the comic engine in the cold open.',
        'A/B plots escalate; midpoint crunch, then convergence.',
        'Rotate tag / button / reversal / payoff endings.',
      ],
    },
    proBeats: [
      { key: 'cold-open-gag', label: 'Cold Open Gag', role: 'State the comic premise in one playable gag.' },
      { key: 'a-plot-launch', label: 'A-Plot Launch', role: 'The main want collides with the premise.' },
      { key: 'b-plot-cross-cut', label: 'B-Plot Cross-Cut', role: 'A parallel comic track that will collide later.' },
      { key: 'midpoint-crunch', label: 'Midpoint Crunch', role: 'Both plots tighten; the lie gets harder to hold.' },
      { key: 'convergence-tag', label: 'Convergence & Tag', role: 'Plots collide, then a tag or button lands the joke.' },
    ],
  },
  {
    id: 'short-form-story',
    label: 'Short-form story',
    blurb: '1–3s pattern interrupt, a held open loop, and a payoff that closes the loop.',
    keywords: ['tiktok', 'reel', 'shorts', 'youtube'],
    scopes: ALL_SCOPES,
    hooks: {
      beginning: ['pattern-interrupt', 'curiosity-gap', 'open-loop'],
      middle: ['open-loop', 'mini-reversal', 'price-raise'],
      end: ['pair-next-hook', 'cut-before-reaction'],
    },
    endingShapes: ['payoff', 'revelation', 'button', 'cta'],
    beatMap: {
      scene: [
        '1–3s pattern interrupt or curiosity gap.',
        'Confirm the promise; hold the open loop.',
        'Payoff closes the loop; optional tease.',
      ],
      episode: [
        'Interrupt in the first seconds; state the promise.',
        'Re-hook at each turn while the loop stays open.',
        'Payoff closes the loop; optional next-watch tease.',
      ],
      season: [
        'Each short opens with a fresh interrupt.',
        'Re-hook at every turn; keep the season loop visible.',
        'Rotate payoff / revelation / button / cta.',
      ],
    },
    proBeats: [
      { key: 'interrupt-0-3s', label: '0–3s Interrupt', timing: '0–3s', role: 'Pattern interrupt or curiosity gap in the first seconds.' },
      { key: 'promise-confirm', label: 'Promise Confirm', role: 'Name the promise the viewer just accepted.' },
      { key: 'open-loop', label: 'Open Loop', role: 'Hold a question the payoff must close.' },
      { key: 're-hook-turn', label: 'Re-Hook Turn', role: 'A mid-piece turn that reopens attention.' },
      { key: 'payoff-tease', label: 'Payoff & Tease', role: 'Close the loop; optional next-watch tease.' },
    ],
  },
  {
    id: 'brand-commercial',
    label: 'Brand commercial',
    blurb: 'Interrupt, name the problem in the viewer’s words, prove it, then a soft CTA.',
    keywords: ['commercial', 'ad', 'ugc', 'brand', 'product', 'sponsor'],
    scopes: ALL_SCOPES,
    hooks: {
      beginning: ['pattern-interrupt', 'problem-agitate', 'sound-off-legible'],
      middle: ['proof-demo', 'price-raise'],
      end: ['soft-cta', 'hard-stop-button'],
    },
    endingShapes: ['cta', 'payoff', 'button'],
    beatMap: {
      scene: [
        '0–2s pattern interrupt and pre-qualify.',
        '2–7s problem in the viewer’s words; 7–22s demo, not a claim.',
        '22–27s specific payoff; 27–30s soft CTA.',
      ],
      episode: [
        'Interrupt, then the problem in plain viewer language.',
        'Show proof on camera; skip unsupported claims.',
        'Specific payoff, then a soft CTA.',
      ],
      season: [
        'Each spot: interrupt → problem → proof → payoff → CTA.',
        'Keep the product demo visible and specific.',
        'Rotate cta / payoff / button endings.',
      ],
    },
    proBeats: [
      { key: 'hook-0-2s', label: 'Hook (0–2s)', timing: '0–2s', role: 'Pattern interrupt and pre-qualify the viewer.' },
      { key: 'problem-2-7s', label: 'Problem (2–7s)', timing: '2–7s', role: 'Name the problem in the viewer’s words.' },
      { key: 'demo-proof-7-22s', label: 'Demo / Proof (7–22s)', timing: '7–22s', role: 'Show proof on camera. Skip unsupported claims.' },
      { key: 'payoff-22-27s', label: 'Payoff (22–27s)', timing: '22–27s', role: 'A specific, visible result.' },
      { key: 'soft-cta-27-30s', label: 'Soft CTA (27–30s)', timing: '27–30s', role: 'Invite the next step without a hard sell.' },
    ],
  },
  {
    id: 'launch-trailer',
    label: 'Launch trailer',
    blurb: 'Arresting cold-open image, three accelerating acts, hard stop, button, title card.',
    keywords: ['trailer', 'teaser'],
    scopes: ALL_SCOPES,
    hooks: {
      beginning: ['conflict-first-image', 'pattern-interrupt', 'curiosity-gap'],
      middle: ['price-raise', 'mini-reversal', 'midpoint-crunch'],
      end: ['hard-stop-button', 'cut-before-reaction'],
    },
    endingShapes: ['button', 'revelation', 'payoff'],
    beatMap: {
      scene: [
        'Arresting cold-open image plus a promise line.',
        'World, then inciting shot, then conflict montage.',
        'Hard stop into silence, button, title card.',
      ],
      episode: [
        'Cold-open image and promise line.',
        'Three acts: world → inciting shot → accelerating conflict.',
        'Silence, then joke/scare/reveal button, then title.',
      ],
      season: [
        'Each trailer movement still lands image, promise, montage.',
        'Accelerate conflict; do not explain the plot.',
        'Rotate button / revelation / payoff before the title.',
      ],
    },
    proBeats: [
      { key: 'cold-image', label: 'Cold Image', role: 'Arresting first image plus a promise line.' },
      { key: 'world', label: 'World', role: 'Show the world in a few readable shots.' },
      { key: 'conflict', label: 'Conflict', role: 'The inciting clash, still unexplained.' },
      { key: 'montage', label: 'Montage', role: 'Accelerating conflict. Do not explain the plot.' },
      { key: 'hard-stop', label: 'Hard Stop', role: 'Cut to silence before the button.' },
      { key: 'button', label: 'Button', role: 'Joke, scare, or reveal, then the title card.' },
    ],
  },
  {
    id: 'emotional-drama',
    label: 'Emotional drama',
    blurb: 'Quiet contradiction first, rising emotional cost, then a suspended decision.',
    keywords: ['romance', 'love', 'heartbreak', 'drama'],
    scopes: ALL_SCOPES,
    hooks: {
      beginning: ['contradiction', 'stakes-first', 'silent-visual-action'],
      middle: ['price-raise', 'open-loop', 'mini-reversal'],
      end: ['cut-before-reaction', 'open-loop'],
    },
    endingShapes: ['payoff', 'revelation', 'reversal', 'deadline'],
    beatMap: {
      scene: [
        'Quiet contradiction or stakes in the first moment.',
        'Near-miss plus rising emotional cost.',
        'Emotional truth or a suspended decision.',
      ],
      episode: [
        'Open on a quiet contradiction the viewer can feel.',
        'Near-miss; cost rises without melodrama.',
        'Land the emotional truth or hold the decision.',
      ],
      season: [
        'Season question lives in the first quiet contradiction.',
        'Each episode: near-miss, rising cost, suspended choice.',
        'Rotate payoff / revelation / reversal / deadline.',
      ],
    },
    proBeats: [
      { key: 'quiet-stakes', label: 'Quiet Stakes', role: 'A quiet contradiction the viewer can feel.' },
      { key: 'near-miss', label: 'Near-Miss', role: 'Almost-connection or almost-truth, then withdrawal.' },
      { key: 'rising-cost', label: 'Rising Cost', role: 'The emotional price climbs without melodrama.' },
      { key: 'breaking-point', label: 'Breaking Point', role: 'The held feeling can no longer stay private.' },
      { key: 'suspended-truth', label: 'Suspended Truth', role: 'Land the truth or hold the decision in the air.' },
    ],
  },
  {
    id: 'emotional-fantasy-journey',
    label: 'Emotional fantasy journey',
    blurb: 'A wonder-filled cold open, a call that costs something, an emotional midpoint, and a homecoming payoff.',
    keywords: ['fantasy journey', 'isekai', 'quest', 'magic', 'kingdom', 'adventure'],
    scopes: ALL_SCOPES,
    hooks: {
      beginning: ['silent-visual-action', 'curiosity-gap', 'open-loop'],
      middle: ['price-raise', 'midpoint-crunch', 'turn-60'],
      end: ['pair-next-hook', 'open-loop'],
    },
    endingShapes: ['payoff', 'revelation', 'reversal'],
    beatMap: {
      scene: ['Wonder image that poses a question.', 'A choice that costs something.', 'Emotional turn lands.'],
      episode: ['Cold open on wonder or loss.', 'Call to journey; first cost paid.', 'Emotional midpoint, then homecoming or cliff.'],
      season: ['Each leg of the journey changes the hero.', 'Midpoint reveals the true cost.', 'Rotate payoff / revelation / reversal.'],
    },
    proBeats: [
      { key: 'cold-open-wonder', label: 'Cold Open Wonder', timing: '0–10%', role: 'Open on a wonder or loss image that poses the journey question.' },
      { key: 'call-to-journey', label: 'Act 1 · Call to Journey', timing: '~20%', role: 'The ordinary world breaks; the hero steps out.' },
      { key: 'first-cost', label: 'Act 2 · First Cost', role: 'The journey demands a sacrifice; allies and rules appear.' },
      { key: 'emotional-midpoint', label: 'Emotional Midpoint', timing: '~50%', role: 'A bond, loss, or truth changes what the journey means.' },
      { key: 'dark-road', label: 'Act 3 · Dark Road', role: 'Hope thins; the hero must choose what to protect.' },
      { key: 'homecoming-payoff', label: 'Satisfying Ending', role: 'Payoff or revelation that answers the opening image.' },
    ],
    visualToneHint: 'Painterly wide landscapes, soft rim light, glowing magic particles, slow push-ins on faces.',
    soundtrackPresetId: 'epic-fantasy',
  },
  {
    id: 'high-stakes-action',
    label: 'High-stakes action',
    blurb: 'Cold open mid-chase, a ticking deadline, escalating obstacles, and a reversal finish.',
    keywords: ['action', 'chase', 'heist', 'escape', 'mission', 'stakes'],
    scopes: ALL_SCOPES,
    hooks: {
      beginning: ['in-media-res', 'stakes-first', 'conflict-first-image'],
      middle: ['price-raise', 'midpoint-crunch', 'turn-60'],
      end: ['cut-before-reaction', 'pair-next-hook'],
    },
    endingShapes: ['reversal', 'deadline', 'payoff'],
    beatMap: {
      scene: ['Start inside the danger.', 'Obstacle raises the cost.', 'Reversal or escape beat.'],
      episode: ['Cold open mid-action with a deadline.', 'Escalating obstacles and a midpoint setback.', 'Final push and reversal finish.'],
      season: ['Each mission raises the stakes.', 'Midpoint exposes the real antagonist.', 'Rotate reversal / deadline / payoff.'],
    },
    proBeats: [
      { key: 'cold-open-action', label: 'Cold Open · In Motion', timing: '0–8%', role: 'Start mid-chase or mid-mission; state the deadline.' },
      { key: 'mission-lock', label: 'Act 1 · Mission Lock', timing: '~20%', role: 'The goal and the cost of failure become clear.' },
      { key: 'escalation', label: 'Act 2 · Escalation', role: 'Each obstacle costs more time, trust, or gear.' },
      { key: 'midpoint-setback', label: 'Midpoint Setback', timing: '~50%', role: 'The plan breaks; stakes turn personal.' },
      { key: 'final-push', label: 'Act 3 · Final Push', role: 'All-in sprint against the deadline.' },
      { key: 'reversal-finish', label: 'Satisfying Ending', role: 'Reversal or payoff that resolves the chase, with a hook if serialized.' },
    ],
    visualToneHint: 'Handheld kinetic camera, high contrast, whip pans, fast cuts, practical sparks and dust.',
    soundtrackPresetId: 'high-energy-action',
  },
  {
    id: 'mystery-drama',
    label: 'Mystery / drama',
    blurb: 'A cold-open question, planted clues, an emotional midpoint reveal, and a fair-play revelation ending.',
    keywords: ['mystery drama', 'whodunit', 'detective', 'investigation', 'secret', 'clue'],
    scopes: ALL_SCOPES,
    hooks: {
      beginning: ['curiosity-gap', 'open-loop', 'contradiction'],
      middle: ['mini-reversal', 'midpoint-crunch', 'price-raise'],
      end: ['cut-before-reaction', 'open-loop'],
    },
    endingShapes: ['revelation', 'reversal', 'intrusion'],
    beatMap: {
      scene: ['Pose the question.', 'Clue contradicts the easy answer.', 'Reveal reframes it.'],
      episode: ['Cold open question.', 'Clues and suspects; midpoint reveal.', 'Fair-play revelation ending.'],
      season: ['Season mystery planted in episode one.', 'Each episode answers one question and opens another.', 'Rotate revelation / reversal / intrusion.'],
    },
    proBeats: [
      { key: 'cold-open-question', label: 'Cold Open Question', timing: '0–10%', role: 'A discovery or contradiction the viewer needs answered.' },
      { key: 'first-clue', label: 'Act 1 · First Clue', timing: '~20%', role: 'The investigator commits; the easy answer is planted.' },
      { key: 'suspects-tighten', label: 'Act 2 · Suspects Tighten', role: 'Clues contradict; trust erodes.' },
      { key: 'emotional-midpoint', label: 'Emotional Midpoint Reveal', timing: '~50%', role: 'A reveal that is personal for the investigator.' },
      { key: 'false-answer', label: 'Act 3 · False Answer', role: 'The wrong solution seems right, then cracks.' },
      { key: 'revelation-ending', label: 'Satisfying Ending', role: 'Fair-play revelation that reframes earlier clues.' },
    ],
    visualToneHint: 'Low-key lighting, cool shadows, slow dolly-ins, inserts on small details and clues.',
    soundtrackPresetId: 'mystery-drama',
  },
  {
    id: 'slice-of-life-character',
    label: 'Slice-of-life character moments',
    blurb: 'A warm cold open, small wants, a quiet emotional midpoint, and a gentle button ending.',
    keywords: ['slice of life', 'slice-of-life', 'daily life', 'cozy', 'friendship', 'coming of age'],
    scopes: ALL_SCOPES,
    hooks: {
      beginning: ['silent-visual-action', 'contradiction', 'curiosity-gap'],
      middle: ['mini-reversal', 'open-loop', 'turn-60'],
      end: ['hard-stop-button', 'cut-before-reaction'],
    },
    endingShapes: ['payoff', 'button', 'tag'],
    beatMap: {
      scene: ['Small warm moment.', 'Small friction or wish.', 'Quiet payoff.'],
      episode: ['Warm cold open.', 'Small want meets small obstacle.', 'Emotional midpoint, then gentle button.'],
      season: ['Relationships deepen episode by episode.', 'Midpoint shifts a friendship or family bond.', 'Rotate payoff / button / tag.'],
    },
    proBeats: [
      { key: 'cold-open-warm', label: 'Warm Cold Open', timing: '0–10%', role: 'A small, specific daily moment that shows character.' },
      { key: 'small-want', label: 'Act 1 · Small Want', timing: '~20%', role: 'A modest wish or friction sets the episode moving.' },
      { key: 'character-friction', label: 'Act 2 · Character Friction', role: 'Personalities rub; small misunderstandings grow.' },
      { key: 'emotional-midpoint', label: 'Emotional Midpoint', timing: '~50%', role: 'A quiet, honest character moment changes the bond.' },
      { key: 'gentle-turn', label: 'Act 3 · Gentle Turn', role: 'The wish is met, changed, or let go.' },
      { key: 'button-ending', label: 'Satisfying Ending', role: 'Warm payoff or button that echoes the cold open.' },
    ],
    visualToneHint: 'Soft natural light, pastel palette, gentle handheld, lingering inserts on everyday details.',
    soundtrackPresetId: 'emotional-slice-of-life',
  },
  {
    id: 'intense-battle',
    label: 'Intense battle climax',
    blurb: 'Cold open on the clash, rising exchanges, an emotional midpoint sacrifice, and a climactic payoff.',
    keywords: ['battle', 'fight', 'duel', 'tournament', 'war', 'showdown'],
    scopes: ALL_SCOPES,
    hooks: {
      beginning: ['conflict-first-image', 'in-media-res', 'stakes-first'],
      middle: ['price-raise', 'midpoint-crunch', 'mini-reversal'],
      end: ['cut-before-reaction', 'pair-next-hook'],
    },
    endingShapes: ['payoff', 'reversal', 'revelation'],
    beatMap: {
      scene: ['Clash begins.', 'Exchange turns.', 'Decisive blow.'],
      episode: ['Cold open on the clash.', 'Rising exchanges; midpoint sacrifice.', 'Climactic payoff.'],
      season: ['Each battle tests a different weakness.', 'Midpoint loss forces growth.', 'Rotate payoff / reversal / revelation.'],
    },
    proBeats: [
      { key: 'cold-open-clash', label: 'Cold Open Clash', timing: '0–8%', role: 'Open on the fight or the moment it becomes inevitable.' },
      { key: 'stakes-declared', label: 'Act 1 · Stakes Declared', timing: '~20%', role: 'What each side loses if they fall.' },
      { key: 'rising-exchanges', label: 'Act 2 · Rising Exchanges', role: 'Momentum swings; costs accumulate.' },
      { key: 'emotional-midpoint', label: 'Emotional Midpoint', timing: '~50%', role: 'A sacrifice or memory that gives the fight meaning.' },
      { key: 'lowest-point', label: 'Act 3 · Lowest Point', role: 'The hero is down; resolve is tested.' },
      { key: 'climactic-payoff', label: 'Satisfying Ending', role: 'Decisive payoff or reversal, with aftermath.' },
    ],
    visualToneHint: 'Dynamic low angles, speed lines or motion blur, impact frames, dramatic backlight.',
    soundtrackPresetId: 'intense-battle',
  },
  {
    id: 'custom',
    label: 'Custom',
    blurb: 'Your note drives structure. Hook points stay visible so the draft still has a spine.',
    keywords: [],
    scopes: ALL_SCOPES,
    hooks: {
      beginning: ['open-loop', 'stakes-first'],
      middle: ['price-raise', 'open-loop'],
      end: ['cut-before-reaction', 'pair-next-hook'],
    },
    endingShapes: ['revelation', 'reversal', 'payoff', 'button'],
    beatMap: {
      scene: [
        'Follow the director note for the opening image.',
        'Escalate only what the note asks for.',
        'Land the ending the note names.',
      ],
      episode: [
        'Director note sets premise and tone.',
        'Build a clear middle turn from that note.',
        'End on the promised turn or cliff.',
      ],
      season: [
        'Director note sets the season engine.',
        'Give each episode a distinct movement.',
        'Rotate ending shapes; no consecutive repeats.',
      ],
    },
    proBeats: [
      { key: 'opening', label: 'Opening', role: 'Follow the director note for the opening image.' },
      { key: 'middle', label: 'Middle', role: 'Build a clear middle turn from that note.' },
      { key: 'ending', label: 'Ending', role: 'Land the ending the note names. Labels may be renamed.' },
    ],
  },
];

const PRESET_BY_ID: Record<ScriptPresetId, ScriptPreset> = SCRIPT_PRESETS.reduce(
  (acc, preset) => {
    acc[preset.id] = preset;
    return acc;
  },
  {} as Record<ScriptPresetId, ScriptPreset>
);

export function getScriptPreset(id: ScriptPresetId): ScriptPreset {
  return PRESET_BY_ID[id] || PRESET_BY_ID.custom;
}

export function isScriptPresetId(value: unknown): value is ScriptPresetId {
  return typeof value === 'string' && (SCRIPT_PRESET_IDS as string[]).includes(value);
}

export function isScriptScope(value: unknown): value is ScriptScope {
  return value === 'scene' || value === 'episode' || value === 'season';
}

export function isHookPointId(value: unknown): value is HookPointId {
  return typeof value === 'string' && (HOOK_POINT_IDS as string[]).includes(value);
}

export function isEndingShape(value: unknown): value is EndingShape {
  return typeof value === 'string' && (ENDING_SHAPES as string[]).includes(value);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function sentenceHasKeyword(sentence: string, keyword: string): boolean {
  const haystack = sentence.toLowerCase();
  const needle = keyword.toLowerCase().trim();
  if (!needle) return false;
  if (needle.includes(' ')) return haystack.includes(needle);
  const re = new RegExp(`(?:^|[^a-z0-9])${escapeRegExp(needle)}(?:$|[^a-z0-9])`, 'i');
  return re.test(haystack);
}

const MATCH_ORDER: Array<{ id: ScriptPresetId; keywords: string[] }> = [
  { id: 'launch-trailer', keywords: ['trailer', 'teaser'] },
  { id: 'brand-commercial', keywords: ['commercial', 'ad', 'ugc', 'brand', 'product', 'sponsor'] },
  { id: 'short-form-story', keywords: ['tiktok', 'reel', 'shorts', 'youtube'] },
  { id: 'micro-drama-cliffhanger', keywords: ['micro', 'vertical', 'short drama', 'reelshort', 'dramabox'] },
  { id: 'sitcom-comedy-engine', keywords: ['sitcom', 'comedy', 'funny', 'workplace'] },
  { id: 'intense-battle', keywords: ['battle', 'duel', 'tournament', 'showdown', 'boss fight', 'arena', 'swordfight'] },
  { id: 'emotional-fantasy-journey', keywords: ['fantasy', 'mythic', 'quest', 'magic', 'kingdom', 'dragon', 'sorcerer', 'prophecy'] },
  { id: 'high-stakes-action', keywords: ['action', 'chase', 'extraction', 'hostage', 'gunfight', 'explosion', 'mission'] },
  { id: 'mystery-drama', keywords: ['mystery drama', 'detective', 'whodunit', 'cold case', 'alibi', 'disappearance', 'suspect', 'investigation'] },
  { id: 'slice-of-life-character', keywords: ['slice of life', 'slice-of-life', 'coming of age', 'coming-of-age', 'character study', 'everyday', 'hometown', 'cafe'] },
  { id: 'in-media-res-thriller', keywords: ['thriller', 'murder', 'mystery', 'killer', 'spy', 'heist'] },
  { id: 'prestige-pilot-arc', keywords: ['pilot', 'prestige', 'saga', 'epic'] },
  { id: 'emotional-drama', keywords: ['romance', 'love', 'heartbreak', 'drama'] },
];

/**
 * Deterministic first-match preset picker.
 * Keyword order is fixed. projectType is a tiebreaker only when no keyword hits.
 */
export function matchPreset(
  sentence: string,
  scope: ScriptScope,
  projectType?: string
): ScriptPresetId {
  const text = String(sentence || '');
  for (const rule of MATCH_ORDER) {
    if (rule.keywords.some((keyword) => sentenceHasKeyword(text, keyword))) {
      return rule.id;
    }
  }

  const type = String(projectType || '').toLowerCase();
  if (type === 'sitcom') return 'sitcom-comedy-engine';
  if (type === 'commercial') return 'brand-commercial';

  if (scope === 'season') return 'prestige-pilot-arc';
  if (scope === 'scene') return 'short-form-story';
  return 'micro-drama-cliffhanger';
}

export function firedHookPoints(presetId: ScriptPresetId): HookPointId[] {
  const preset = getScriptPreset(presetId);
  return [...preset.hooks.beginning, ...preset.hooks.middle, ...preset.hooks.end];
}

export function getProBeats(presetId: ScriptPresetId): ProBeat[] {
  return getScriptPreset(presetId).proBeats.map((beat) => ({ ...beat }));
}

export type PresetPairing = {
  presetId: ScriptPresetId;
  label: string;
  visualToneHint: string;
  soundtrackPresetId: string;
  endingShape: EndingShape;
};

/** Story + visual + soundtrack pairing for every preset, so a new project can start in one style. */
const PRESET_PAIRINGS: Record<ScriptPresetId, { visualToneHint: string; soundtrackPresetId: string }> = {
  'micro-drama-cliffhanger': {
    visualToneHint: 'Vertical close-ups, punchy contrast, readable silent reactions.',
    soundtrackPresetId: 'mystery-drama',
  },
  'in-media-res-thriller': {
    visualToneHint: 'Cool shadows, tight framing, slow reveals.',
    soundtrackPresetId: 'mystery-drama',
  },
  'prestige-pilot-arc': {
    visualToneHint: 'Cinematic wide frames, controlled palettes, deliberate camera moves.',
    soundtrackPresetId: 'epic-fantasy',
  },
  'sitcom-comedy-engine': {
    visualToneHint: 'Bright even lighting, clean two-shots, reaction cutaways.',
    soundtrackPresetId: 'comedy-bounce',
  },
  'short-form-story': {
    visualToneHint: 'Vertical, bold first frame, fast readable action.',
    soundtrackPresetId: 'high-energy-action',
  },
  'brand-commercial': {
    visualToneHint: 'Clean product lighting, brand colors, crisp hero shots.',
    soundtrackPresetId: 'comedy-bounce',
  },
  'launch-trailer': {
    visualToneHint: 'High-contrast montage frames, dramatic light, title-card space.',
    soundtrackPresetId: 'epic-fantasy',
  },
  'emotional-drama': {
    visualToneHint: 'Soft warm light, intimate close-ups, shallow depth of field.',
    soundtrackPresetId: 'soft-romance',
  },
  'emotional-fantasy-journey': {
    visualToneHint: 'Painterly wide landscapes, soft rim light, glowing magic particles, slow push-ins on faces.',
    soundtrackPresetId: 'epic-fantasy',
  },
  'high-stakes-action': {
    visualToneHint: 'Handheld kinetic camera, high contrast, whip pans, fast cuts, practical sparks and dust.',
    soundtrackPresetId: 'high-energy-action',
  },
  'mystery-drama': {
    visualToneHint: 'Low-key lighting, cool shadows, slow dolly-ins, inserts on small details and clues.',
    soundtrackPresetId: 'mystery-drama',
  },
  'slice-of-life-character': {
    visualToneHint: 'Soft natural light, pastel palette, gentle handheld, lingering inserts on everyday details.',
    soundtrackPresetId: 'emotional-slice-of-life',
  },
  'intense-battle': {
    visualToneHint: 'Dynamic low angles, speed lines or motion blur, impact frames, dramatic backlight.',
    soundtrackPresetId: 'intense-battle',
  },
  custom: {
    visualToneHint: 'Follow the director note for look and lighting.',
    soundtrackPresetId: 'emotional-slice-of-life',
  },
};

export function getPresetPairing(id: ScriptPresetId | string): PresetPairing {
  const preset = isScriptPresetId(id) ? getScriptPreset(id) : getScriptPreset('custom');
  const pairing = PRESET_PAIRINGS[preset.id] || PRESET_PAIRINGS.custom;
  return {
    presetId: preset.id,
    label: preset.label,
    visualToneHint: preset.visualToneHint || pairing.visualToneHint,
    soundtrackPresetId: preset.soundtrackPresetId || pairing.soundtrackPresetId,
    endingShape: preset.endingShapes[0],
  };
}

export const HIGH_VIEW_DRAMA_PRESET_IDS: ScriptPresetId[] = [
  'emotional-fantasy-journey',
  'high-stakes-action',
  'mystery-drama',
  'slice-of-life-character',
  'intense-battle',
];
