// Shared error types.

/**
 * Thrown when an async start (webcam, microphone) was cancelled because a newer
 * start/stop took over while it waited (usually for the permission prompt).
 * Callers ignore it: it is not a failure the user needs to hear about.
 */
export class SupersededError extends Error {
  /** @param {string} what */
  constructor(what) {
    super(`${what} start was superseded`);
    // Same name as the DOM's cancellation error so generic handlers treat it alike.
    this.name = 'AbortError';
    this.superseded = true;
  }
}

/** True for a SupersededError (or anything shaped like one). */
export const isSuperseded = (e) => !!(e && typeof e === 'object' && 'superseded' in e && e.superseded);

/** Message of any thrown value, for user-facing text. */
export function errorMessage(e) {
  if (e instanceof Error) return e.message || e.name;
  if (typeof e === 'string') return e;
  try { return JSON.stringify(e) ?? String(e); } catch { return String(e); }
}
