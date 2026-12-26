/**
 * Spend Modes — client-controlled cost-routing policy for Studio generation.
 * Pure routing metadata (never alters Stripe, billing ledgers, or credit math).
 *
 * Default is always `reserve`: automatically routes to the lowest-cost model/tier
 * unless the user's request explicitly requires higher spend.
 */

export type SpendMode = 'reserve' | 'unhinged' | 'full_throttle';

export type SpendModeSpec = {
  id: SpendMode;
  label: string;
  tagline: string;
  description: string;
  defaultQuality: 'draft' | 'final';
  defaultResolution: '480p' | '720p' | '1080p';
  autoEscalateOnHero: boolean;
};

export const SPEND_MODES: readonly SpendModeSpec[] = [
  {
    id: 'reserve',
    label: 'Reserve Spend',
    tagline: 'Lowest-cost auto-route (default)',
    description:
      'Automatically routes to the lowest-spend tier first to save credits, only escalating when a shot explicitly asks for higher resolution or hero fidelity.',
    defaultQuality: 'draft',
    defaultResolution: '480p',
    autoEscalateOnHero: false,
  },
  {
    id: 'unhinged',
    label: 'Unhinged Spend',
    tagline: 'Smart escalation for hero moments',
    description:
      'Keeps routine coverage lean, then automatically escalates close-ups, action climaxes, and complex multi-reference shots to higher-tier engines.',
    defaultQuality: 'final',
    defaultResolution: '720p',
    autoEscalateOnHero: true,
  },
  {
    id: 'full_throttle',
    label: 'Full Throttle',
    tagline: 'Max fidelity for big spenders',
    description:
      'Prioritizes flagship 1080p hero rendering and top visual fidelity from the first pass without waiting for escalation.',
    defaultQuality: 'final',
    defaultResolution: '1080p',
    autoEscalateOnHero: true,
  },
] as const;

export const DEFAULT_SPEND_MODE: SpendMode = 'reserve';

export function normalizeSpendMode(value: unknown): SpendMode {
  if (value === 'unhinged' || value === 'full_throttle' || value === 'reserve') return value;
  return DEFAULT_SPEND_MODE;
}

export function getSpendModeSpec(mode: unknown): SpendModeSpec {
  const normalized = normalizeSpendMode(mode);
  return SPEND_MODES.find((m) => m.id === normalized) || SPEND_MODES[0];
}

export type SpendRouteDecision = {
  mode: SpendMode;
  recommendedTier: 'lowest_cost' | 'balanced_720p' | 'hero_1080p';
  resolution: '480p' | '720p' | '1080p';
  quality: 'draft' | 'final';
  escalated: boolean;
  reason: string;
};

/**
 * Deterministic lowest-spend router: stays on the lowest cost tier unless
 * the mode or explicit shot demand requires higher spend.
 */
export function resolveSpendRoute(opts: {
  mode?: unknown;
  requires1080p?: boolean;
  isHeroShot?: boolean;
  requiresMultiRef?: boolean;
}): SpendRouteDecision {
  const mode = normalizeSpendMode(opts.mode);
  const explicitDemand = Boolean(opts.requires1080p || opts.requiresMultiRef);

  if (mode === 'full_throttle') {
    return {
      mode,
      recommendedTier: 'hero_1080p',
      resolution: '1080p',
      quality: 'final',
      escalated: true,
      reason: 'Full Throttle prioritizes flagship 1080p output.',
    };
  }

  if (mode === 'unhinged') {
    if (opts.requires1080p) {
      return {
        mode,
        recommendedTier: 'hero_1080p',
        resolution: '1080p',
        quality: 'final',
        escalated: true,
        reason: 'Unhinged Spend escalated to 1080p for explicit hero resolution.',
      };
    }
    if (opts.isHeroShot || opts.requiresMultiRef) {
      return {
        mode,
        recommendedTier: 'balanced_720p',
        resolution: '720p',
        quality: 'final',
        escalated: true,
        reason: 'Unhinged Spend escalated hero/multi-ref shot to 720p.',
      };
    }
    return {
      mode,
      recommendedTier: 'lowest_cost',
      resolution: '480p',
      quality: 'draft',
      escalated: false,
      reason: 'Unhinged Spend kept routine coverage on lowest-cost tier.',
    };
  }

  // Reserve Spend (default): always lowest spend unless explicitly required
  if (explicitDemand) {
    return {
      mode,
      recommendedTier: opts.requires1080p ? 'hero_1080p' : 'balanced_720p',
      resolution: opts.requires1080p ? '1080p' : '720p',
      quality: 'final',
      escalated: true,
      reason: 'Reserve Spend escalated only because this shot explicitly required higher fidelity.',
    };
  }

  return {
    mode,
    recommendedTier: 'lowest_cost',
    resolution: '480p',
    quality: 'draft',
    escalated: false,
    reason: 'Reserve Spend auto-routed to the lowest-cost tier.',
  };
}
