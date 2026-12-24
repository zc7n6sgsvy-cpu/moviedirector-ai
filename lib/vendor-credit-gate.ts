import mongoose, { Schema, Document, Model } from 'mongoose';

/**
 * Vendor / partner credit gate for LIVE free samples.
 *
 * Default is OFF: VENDOR_FREE_SAMPLE_BUDGET_USD defaults to 0, so no unbacked
 * live free sample (First Cut free frames/clips, signup trial tokens/stills)
 * is ever granted or spent. When vendor or partner credits fund the pool,
 * live free samples turn on while remainingUsd > 0 and automatically shut off
 * back to the $9 / 10-day paid mini-trial once the pool is exhausted.
 *
 * The $0 pre-rendered sample is static media and never touches this gate.
 */

export const DEFAULT_VENDOR_FREE_SAMPLE_BUDGET_USD = 0;
export const VENDOR_POOL_KEY = 'vendor_free_sample_pool';

/** When the gate is funded, sponsored live sample sizes (legacy First Cut sizes). */
export const VENDOR_FUNDED_FIRST_CUT_IMAGES = 5;
export const VENDOR_FUNDED_FIRST_CUT_VIDEOS = 3;
export const VENDOR_FUNDED_TRIAL_TOKEN_GRANT = 15;
export const VENDOR_FUNDED_TRIAL_STILLS_GRANT = 6;

/** Conservative list COGS reserved from the pool per live free unit. */
export const VENDOR_FREE_SAMPLE_UNIT_USD = {
  image: 0.02,
  videoPerSecond: 0.08,
  liteVideoPerSecond: 0.04,
} as const;

interface IVendorCreditPool extends Document {
  key: string;
  spentUsd: number;
  reservedCount: number;
  updatedAt: Date;
}

const VendorCreditPoolSchema = new Schema<IVendorCreditPool>(
  {
    key: { type: String, required: true, unique: true, index: true },
    spentUsd: { type: Number, default: 0, min: 0 },
    reservedCount: { type: Number, default: 0, min: 0 },
  },
  { timestamps: { createdAt: true, updatedAt: true } }
);

const VendorCreditPool: Model<IVendorCreditPool> =
  mongoose.models.VendorCreditPool ||
  mongoose.model<IVendorCreditPool>('VendorCreditPool', VendorCreditPoolSchema);

export default VendorCreditPool;

const round3 = (n: number) => Math.round(n * 1000) / 1000;

export function vendorFreeSampleBudgetUsd(): number {
  const raw = process.env.VENDOR_FREE_SAMPLE_BUDGET_USD;
  if (raw == null || raw.trim() === '') return DEFAULT_VENDOR_FREE_SAMPLE_BUDGET_USD;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_VENDOR_FREE_SAMPLE_BUDGET_USD;
}

export interface VendorCreditGateStatus {
  budgetUsd: number;
  spentUsd: number;
  remainingUsd: number;
  /** true only when remaining vendor/partner credit > 0 */
  active: boolean;
}

export async function getVendorCreditGateStatus(): Promise<VendorCreditGateStatus> {
  const budgetUsd = vendorFreeSampleBudgetUsd();
  if (budgetUsd <= 0) {
    return { budgetUsd: 0, spentUsd: 0, remainingUsd: 0, active: false };
  }
  const doc = await VendorCreditPool.findOne({ key: VENDOR_POOL_KEY }).lean();
  const spentUsd = round3(doc?.spentUsd ?? 0);
  const remainingUsd = round3(Math.max(0, budgetUsd - spentUsd));
  return { budgetUsd, spentUsd, remainingUsd, active: remainingUsd > 0 };
}

/** Cheap check used before granting or spending any live free sample. */
export async function isLiveFreeSampleEnabled(): Promise<boolean> {
  return (await getVendorCreditGateStatus()).active;
}

/**
 * Atomically reserve vendor credit for one live free sample generation.
 * Returns false (and reserves nothing) when the pool cannot cover it, which
 * shuts live free samples off and sends the user back to the paid mini-trial.
 */
export async function reserveVendorFreeSampleUsd(usd: number): Promise<boolean> {
  const need = round3(Math.max(0, usd));
  const budget = vendorFreeSampleBudgetUsd();
  if (budget <= 0 || need <= 0 || need > budget) return false;
  const limit = round3(budget - need);

  const updated = await VendorCreditPool.findOneAndUpdate(
    { key: VENDOR_POOL_KEY, spentUsd: { $lte: limit + 1e-9 } },
    { $inc: { spentUsd: need, reservedCount: 1 } },
    { returnDocument: 'after' }
  );
  if (updated) return true;

  const exists = await VendorCreditPool.exists({ key: VENDOR_POOL_KEY });
  if (exists) return false;
  try {
    await VendorCreditPool.create({ key: VENDOR_POOL_KEY, spentUsd: need, reservedCount: 1 });
    return true;
  } catch {
    const retry = await VendorCreditPool.findOneAndUpdate(
      { key: VENDOR_POOL_KEY, spentUsd: { $lte: limit + 1e-9 } },
      { $inc: { spentUsd: need, reservedCount: 1 } },
      { returnDocument: 'after' }
    );
    return Boolean(retry);
  }
}

/** Give vendor credit back when a sponsored generation fails. */
export async function refundVendorFreeSampleUsd(usd: number): Promise<void> {
  const give = round3(Math.max(0, usd));
  if (give <= 0) return;
  await VendorCreditPool.findOneAndUpdate(
    { key: VENDOR_POOL_KEY },
    { $inc: { spentUsd: -give, reservedCount: -1 } }
  );
  await VendorCreditPool.updateOne(
    { key: VENDOR_POOL_KEY, spentUsd: { $lt: 0 } },
    { $set: { spentUsd: 0 } }
  );
}

/** Live free First Cut allowance to grant (0 unless vendor credits remain). */
export async function liveFreeFirstCutAllowance(): Promise<{ images: number; videos: number }> {
  if (!(await isLiveFreeSampleEnabled())) return { images: 0, videos: 0 };
  return { images: VENDOR_FUNDED_FIRST_CUT_IMAGES, videos: VENDOR_FUNDED_FIRST_CUT_VIDEOS };
}
