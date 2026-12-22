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
