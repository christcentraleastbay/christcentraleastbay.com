// Reads over the network at build time: the feeds (announcements.ts and
// sermons.ts) and the newest newsletter's graphics (announcement-images.ts).

const ATTEMPTS = 2;
const FEED_TIMEOUT_MS = 10000;
// A graphic can be several megabytes, so it gets longer than a feed does.
const FILE_TIMEOUT_MS = 20000;
/** The largest file read into memory. The largest graphic seen so far is 4.3 MB. */
const MAX_FILE_BYTES = 20 * 1024 * 1024;

/**
 * Reads one address. A failed read is tried once more, each attempt with its
 * own time limit. Throws if both fail: the callers catch that and fall back,
 * so an outage never fails a build.
 */
async function read<T>(url: string, label: string, timeoutMs: number, body: (res: Response) => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      // The signal also covers reading the body, so a stalled download counts as a failed attempt.
      const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await body(res);
    } catch (err) {
      if (attempt >= ATTEMPTS) throw err;
      console.warn(`[${label}] Read of ${url} failed; trying once more (${err}).`);
    }
  }
}

/** The body as text: a feed, or a web page. */
export function fetchFeed(url: string, label: string): Promise<string> {
  return read(url, label, FEED_TIMEOUT_MS, (res) => res.text());
}

/** The body as bytes, for a file of at most 20 MiB. */
export function fetchFile(url: string, label: string): Promise<Buffer> {
  return read(url, label, FILE_TIMEOUT_MS, async (res) => {
    // Checked twice: the header lets an oversized file be refused before it is downloaded, but it can be absent or wrong.
    if (Number(res.headers.get('content-length')) > MAX_FILE_BYTES) throw new Error('file too large');
    const data = Buffer.from(await res.arrayBuffer());
    if (data.length > MAX_FILE_BYTES) throw new Error('file too large');
    return data;
  });
}
