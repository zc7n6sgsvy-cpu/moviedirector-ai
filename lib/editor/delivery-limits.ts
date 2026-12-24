/**
 * Delivery size limits shared by server routes and the browser editor.
 * Kept free of Node imports so client components can import it safely.
 */

/** 2.5 MB raw -> ~3.33 MB base64, safely under Vercel's ~4.5 MB response cap. */
export const VERCEL_SAFE_INLINE_BYTES = 2_500_000;
/** Local files larger than this should go browser -> Blob directly, not through a serverless body. */
export const VERCEL_DIRECT_UPLOAD_THRESHOLD_BYTES = 4_000_000;
