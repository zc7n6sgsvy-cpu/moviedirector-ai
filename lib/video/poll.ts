export const VIDEO_POLL_DEADLINE_MS = 240_000;

export type PollCheckResult<T> = { done: true; value: T } | { done: false };

export async function pollJob<T>(opts: {
  check: () => Promise<PollCheckResult<T>>;
  deadlineMs?: number;
  initialDelayMs?: number;
  maxDelayMs?: number;
  timeoutMessage?: string;
}): Promise<T> {
  const deadlineMs = Math.min(opts.deadlineMs ?? VIDEO_POLL_DEADLINE_MS, VIDEO_POLL_DEADLINE_MS);
  const started = Date.now();
  let delay = opts.initialDelayMs ?? 2000;
  const maxDelay = opts.maxDelayMs ?? 8000;

  while (Date.now() - started < deadlineMs) {
    const result = await opts.check();
    if (result.done === true) return result.value;
    const remaining = deadlineMs - (Date.now() - started);
    if (remaining <= 0) break;
    await new Promise((resolve) => setTimeout(resolve, Math.min(delay, remaining)));
    delay = Math.min(maxDelay, Math.round(delay * 1.5));
  }

  throw new Error(opts.timeoutMessage || 'Video generation timed out');
}
