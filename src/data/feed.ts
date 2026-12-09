// Reads a build-time feed (announcements.ts and sermons.ts) over the network.

const ATTEMPTS = 2;
const TIMEOUT_MS = 10000;

/**
 * The feed's body as text. A failed read is tried once more, each attempt with
 * its own 10-second limit. Throws if both fail: the callers catch that and
 * fall back, so a feed outage never fails a build.
 */
export async function fetchFeed(url: string, label: string): Promise<string> {
  for (let attempt = 1; ; attempt++) {
    try {
      // The signal also covers reading the body, so a stalled download counts as a failed attempt.
      const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.text();
    } catch (err) {
      if (attempt >= ATTEMPTS) throw err;
      console.warn(`[${label}] Feed read failed; trying once more (${err}).`);
    }
  }
}
