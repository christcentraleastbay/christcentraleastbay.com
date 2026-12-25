// Rebuilds the christcentraleastbay site by calling its Workers Builds deploy
// hook, on the timers in wrangler.jsonc. The latest sermon and announcements
// (on the home page and the pages that share them), the coming Sundays in the
// Visit page's structured data and calendar files, and the Sunday schedule in
// effect are all worked out when the site is built, so it is built again
// every few hours whether or not anybody has pushed a change.
//
// It does not look at anything first. It used to: an hourly check read both
// feeds and the live home page and asked for a build only when the newest
// sermon or email was missing from it. That was ten times the code of a
// timer, with rules of its own to keep in step with the site's, for the sake
// of a few builds a day.
//
// A build that fails (a feed that is down, an email without graphics) deploys
// nothing, and the site that is live stays as it is. The next run tries again.
//
// Nobody would know, so this Worker also says so in Slack. Workers Builds
// writes each failed build of the site to a queue (an event subscription, set
// up once: see the README), and the `queue` handler below posts it to a Slack
// channel. The event says which build failed and not why, so the handler also
// reads the build's log from Cloudflare's API and quotes the first error in
// it. That part is extra: a log that cannot be read (no token, a refusal, a
// timeout) costs the post its quote and nothing else.
//
// (The Worker is still named "monthly-rebuild" because it began as a monthly
// rebuild.)
//
// DEPLOY_HOOK_URL, SLACK_WEBHOOK_URL and CLOUDFLARE_API_TOKEN are secrets
// (wrangler secret put ...). Never commit any of them: anyone who has the
// first can trigger builds, anyone who has the second can post to the
// channel, and anyone who has the third can read the account's build logs.
// The third is optional: without it Slack is told of a failure all the same,
// with a link to the log and no quote from it.

const HOOK_TIMEOUT_MS = 30000;
/** For the whole of a build's log, however many pages it comes in. */
const LOG_TIMEOUT_MS = 10000;
/** A log longer than this is read no further: the timer's builds come in one page of about a hundred lines. */
const MAX_LOG_PAGES = 10;
/**
 * How much of the log Slack is shown: enough for one of the site's own
 * errors, whole, and for npm to get past its codes to a sentence.
 */
const MAX_REASON_LINES = 6;
const MAX_REASON_CHARS = 700;
const API = "https://api.cloudflare.com/client/v4";
/** The site's Worker, whose builds these are. */
const SITE = "christcentraleastbay";
const WHAT_TO_DO = "https://github.com/christcentraleastbay/christcentraleastbay.com#when-a-build-fails-for-a-feed";

/**
 * The build a Workers Builds event is about, or null for an event that needs
 * no message. Only a failed build of the live site does: a preview build for
 * a pull request is reported on the pull request, and anything else the queue
 * may one day carry is passed over.
 *
 * @param {any} event The body of a queue message.
 */
function failedBuild(event) {
  if (event?.type !== "cf.workersBuilds.worker.build.failed" || event.source?.workerName !== SITE) return null;
  const { buildUuid, buildTriggerMetadata: trigger = {} } = event.payload ?? {};
  if (trigger.branch && trigger.branch !== "main") return null;
  return { accountId: event.metadata?.accountId, buildUuid, trigger };
}

/**
 * What to tell Slack about a Workers Builds event, or null for one that needs
 * no message (see failedBuild).
 *
 * @param {any} event The body of a queue message.
 * @param {{ found: string, text: string } | null} [reason] What the build's log says, from failureReason.
 * @returns {string | null} Slack's own markup: *bold*, <address|words>, ```as written```.
 */
export function failureMessage(event, reason = null) {
  const build = failedBuild(event);
  if (!build) return null;
  const { accountId, buildUuid, trigger } = build;

  const startedBy =
    trigger.buildTriggerSource === "deploy_hook"
      ? "the rebuild timer"
      : trigger.buildTriggerSource === "push_event"
        ? `a push to main${trigger.commitHash ? ` (commit ${trigger.commitHash.slice(0, 7)})` : ""}`
        : "someone, by hand";
  const log = `https://dash.cloudflare.com/${accountId}/workers/services/view/${SITE}/production/builds/${buildUuid}`;
  return [
    ":red_circle: *The website’s build failed*, so nothing new was published. The site is still up, showing what it showed before.",
    `• Started by ${startedBy}`,
    reason
      ? `• <${log}|The build’s log> says why. Its ${reason.found}:\n\`\`\`${asWritten(reason.text)}\`\`\``
      : `• <${log}|The build’s log> says why`,
    `• <${WHAT_TO_DO}|The usual reasons, and what to do about each>`,
  ].join("\n");
}

/**
 * Text from a build's log, made safe to stand between ``` marks in a Slack
 * message. The log is whatever the build printed, and some of that comes from
 * the feeds: left as it is, `<!channel>` in it would notify the channel,
 * `<address|words>` would be a link, and a ``` would end the quote early.
 *
 * @param {string} text
 */
function asWritten(text) {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll("`", "'");
}

/** A line that begins an error: Astro's and Wrangler's [ERROR], npm's, Node's "TypeError: ...", a tool's "error: ..." or "fatal: ...". */
const ERROR_LINE = /^(?:[✘X] )?(?:\[ERROR\]|npm (?:error|ERR!) \S|\w*error:|fatal:)/i;
/**
 * Where an error's own words end: at a blank line (npm's is "npm error" and
 * no more), where its stack trace begins, at npm's "A complete log of this
 * run can be found in", or at Workers Builds' closing "Failed: error occurred
 * while running build command".
 */
const AFTER_ERROR = /^\s*(?:$|npm (?:error|ERR!)(?:$| A complete log )|at \S|Stack trace:|Caused by:|Failed: )/;

/**
 * A line of the log as a person would read it: without colour codes or other
 * control characters, and without the clock Astro puts in front.
 *
 * @param {string} line
 */
function plain(line) {
  return line
    .replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "")
    .replace(/[\x00-\x1f\x7f]/g, " ")
    .replace(/^\d\d:\d\d:\d\d /, "")
    .trimEnd();
}

/**
 * Why a build failed, as far as its log says: the first error in it, with
 * the lines that follow until its stack trace or a blank line. The first,
 * because what comes after it is mostly the same error told again by whatever
 * caught it. A log with no line that reads as an error gives its last line,
 * which is Workers Builds' own verdict ("Build was timed out"), unless the
 * end of the log was not read. Never longer than MAX_REASON_LINES lines or
 * MAX_REASON_CHARS characters.
 *
 * @param {{ lines: string[], complete: boolean }} log From buildLog.
 * @returns {{ found: "first error" | "last line", text: string } | null} Plain text, not yet safe for Slack.
 */
export function failureReason({ lines, complete }) {
  const text = lines.map(plain);
  // Cut between characters: half of an emoji's pair of code units is not text.
  const short = (/** @type {string} */ words) =>
    words.length > MAX_REASON_CHARS ? `${words.slice(0, MAX_REASON_CHARS - 1).replace(/[\ud800-\udbff]$/, "").trimEnd()}…` : words;

  const first = text.findIndex((line) => ERROR_LINE.test(line));
  if (first !== -1) {
    // Without the [ERROR] label, which the message says in words.
    const error = [text[first].replace(/^(?:[✘X] )?\[ERROR\]\s*/i, "")];
    for (const line of text.slice(first + 1, first + MAX_REASON_LINES)) {
      if (AFTER_ERROR.test(line)) break;
      error.push(line);
    }
    // "[ERROR]" and nothing after it says nothing: the words are on the lines below, or nowhere.
    const words = error.join("\n").trim();
    if (words) return { found: "first error", text: short(words) };
  }

  const last = complete ? text.findLast((line) => line.trim()) : undefined;
  return last ? { found: "last line", text: short(last.trim()) } : null;
}

/**
 * Reads a build's log from Cloudflare's Workers Builds API, a page at a time.
 * Each answer carries a cursor for the next, and goes on carrying one when
 * there is nothing more: the log has ended when a page comes back empty or
 * the cursor stops moving. Rejects if Cloudflare refuses, answers with
 * something else, or takes longer than LOG_TIMEOUT_MS over all of it.
 *
 * @param {string} accountId
 * @param {string} buildUuid
 * @param {string} token A user's API token that can read Workers Builds (see the README).
 * @returns {Promise<{ lines: string[], complete: boolean }>} The log's lines in order, and whether they reach its end:
 *   not if it is longer than MAX_LOG_PAGES pages, or Cloudflare says it cut the log short.
 */
export async function buildLog(accountId, buildUuid, token) {
  const signal = AbortSignal.timeout(LOG_TIMEOUT_MS);
  const lines = [];
  let cursor;
  for (let page = 0; page < MAX_LOG_PAGES; page++) {
    const url = new URL(`${API}/accounts/${encodeURIComponent(accountId)}/builds/builds/${encodeURIComponent(buildUuid)}/logs`);
    if (cursor) url.searchParams.set("cursor", cursor);
    const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` }, signal });
    // Read as text first, so that running out of time here is reported as that, and not as an answer that is not JSON.
    const body = await res.text();
    let answer;
    try {
      answer = JSON.parse(body);
    } catch {
      answer = null;
    }
    if (!res.ok || !answer?.success || !Array.isArray(answer.result?.lines)) {
      const errors = Array.isArray(answer?.errors) ? answer.errors.map((/** @type {any} */ error) => error?.message).filter(Boolean).join("; ") : "";
      throw new Error(`Cloudflare returned ${res.status}${errors ? `: ${errors}` : res.ok ? ", and not a build log" : ""}`);
    }
    const { cursor: next, lines: more, truncated } = answer.result;
    // Each is [when, what was printed].
    for (const entry of more) if (Array.isArray(entry) && typeof entry[1] === "string") lines.push(entry[1]);
    if (!next || next === cursor || (more.length === 0 && !truncated)) return { lines, complete: !truncated };
    cursor = next;
  }
  return { lines, complete: false };
}

/**
 * What a failed build's log says, for the Slack message, or null if there is
 * no token to read it with or it could not be read. Never rejects: the
 * message goes out either way.
 *
 * @param {{ accountId?: string, buildUuid?: string }} build
 * @param {string | undefined} token
 */
async function reasonFor({ accountId, buildUuid }, token) {
  if (!token || !accountId || !buildUuid) return null;
  try {
    return failureReason(await buildLog(accountId, buildUuid, token));
  } catch (err) {
    console.warn(`Could not read the log of build ${buildUuid}, so Slack is told without it: ${err}`);
    return null;
  }
}

export default {
  async scheduled(controller, env) {
    if (!env.DEPLOY_HOOK_URL) {
      throw new Error("DEPLOY_HOOK_URL secret is not set");
    }

    const res = await fetch(env.DEPLOY_HOOK_URL, {
      method: "POST",
      signal: AbortSignal.timeout(HOOK_TIMEOUT_MS),
    });
    const body = await res.text();

    if (!res.ok) {
      throw new Error(`Deploy hook returned ${res.status}: ${body}`);
    }

    console.log(`Rebuild triggered (${controller.cron ?? ""}): ${body}`);
  },

  async queue(batch, env) {
    if (!env.SLACK_WEBHOOK_URL) {
      throw new Error("SLACK_WEBHOOK_URL secret is not set");
    }

    for (const message of batch.messages) {
      const build = failedBuild(message.body);
      if (build) {
        const text = failureMessage(message.body, await reasonFor(build, env.CLOUDFLARE_API_TOKEN));
        const res = await fetch(env.SLACK_WEBHOOK_URL, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text }),
          signal: AbortSignal.timeout(HOOK_TIMEOUT_MS),
        });
        // Thrown, so that the queue delivers the message again: Slack may be back by then.
        if (!res.ok) {
          throw new Error(`Slack returned ${res.status}: ${await res.text()}`);
        }
        console.log(`Told Slack that build ${build.buildUuid} failed`);
      }
      message.ack();
    }
  },
};
