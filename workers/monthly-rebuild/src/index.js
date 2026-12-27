// Rebuilds the christcentraleastbay site by calling its Workers Builds deploy
// hook, on the timers in wrangler.jsonc. The latest sermon and announcements
// (on the home page and the pages that share them), the coming Sundays in the
// Visit page's structured data and calendar files, and the Sunday schedule in
// effect are all worked out when the site is built, so it is built again
// twice a week whether or not anybody has pushed a change: on Sunday
// afternoon, for that morning's sermon, and on Wednesday afternoon, for the
// week's email.
//
// A build that fails (a feed that is down, an email without graphics) deploys
// nothing, and the site that is live stays as it is. Every three hours the
// Worker checks whether the latest build of main failed. Only then does it
// ask for another build between the regular runs.
//
// Nobody would know, so this Worker also says so in Slack. Workers Builds
// writes each failed build of the site to a queue (an event subscription, set
// up once: see the README), and the `queue` handler below posts it to a Slack
// channel. The event says which build failed and not why, so the handler also
// reads the build's log from Cloudflare's API and quotes the first error in
// it. That part is extra: a log that cannot be read (no token, a refusal, a
// timeout) costs the post its quote and nothing else.
//
// A failure that has been posted would otherwise be the channel's last word
// until somebody looked. So the queue carries the site's successful builds
// too, and the first build of main to succeed after one or more that failed
// is posted as well, with how many failed before it. Nothing here remembers
// the earlier builds: the handler asks Cloudflare's API for the site's recent
// builds and counts. A build that succeeds after one that succeeded is the
// ordinary case, twice a week and at every push, and is passed over in
// silence. So is one whose history cannot be read: better no post than a
// recovery from nothing.
//
// (The Worker is still named "monthly-rebuild" because it began as a monthly
// rebuild.)
//
// DEPLOY_HOOK_URL, SLACK_WEBHOOK_URL and CLOUDFLARE_API_TOKEN are secrets
// (wrangler secret put ...). Never commit any of them: anyone who has the
// first can trigger builds, anyone who has the second can post to the
// channel, and anyone who has the third can read the account's build logs.
// Without the third there are no automatic retries or recovery posts. Slack
// still gets a link to a failed build's log, without a quote from it.

const RETRY_CRON = "37 */3 * * *";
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
/** For the list of the site's builds. */
const BUILDS_TIMEOUT_MS = 10000;
/**
 * How many of the site's builds are asked for, newest first and previews
 * included. A run of failed builds that goes back further is counted as far
 * as these go, and Slack is told "at least" that many.
 */
const BUILDS_ASKED_FOR = 100;
const API = "https://api.cloudflare.com/client/v4";
/** The site's Worker, whose builds these are. */
const SITE = "christcentraleastbay";
/** The same Worker by its tag, which is how the Builds API knows it. A tag never changes, and is not a secret. */
const SITE_TAG = "ceb469403a1143388fbba0ac6c264879";
const LIVE_SITE = "https://www.christcentraleastbay.com/";
const FAILED = "cf.workersBuilds.worker.build.failed";
const SUCCEEDED = "cf.workersBuilds.worker.build.succeeded";
const WHAT_TO_DO = "https://github.com/christcentraleastbay/christcentraleastbay.com#when-a-build-fails-for-a-feed";

/**
 * The build a Workers Builds event is about, or null for an event that needs
 * no message. Only a build of the live site that failed or succeeded may need
 * one: a preview build for a pull request is reported on the pull request,
 * and anything else the queue may one day carry is passed over.
 *
 * @param {any} event The body of a queue message.
 */
function mainBuild(event) {
  if ((event?.type !== FAILED && event?.type !== SUCCEEDED) || event.source?.workerName !== SITE) return null;
  const { buildUuid, buildTriggerMetadata: trigger = {} } = event.payload ?? {};
  if (trigger.branch && trigger.branch !== "main") return null;
  return { failed: event.type === FAILED, accountId: event.metadata?.accountId, buildUuid, trigger };
}

/**
 * Who or what started a build, in words.
 *
 * @param {any} trigger The event's buildTriggerMetadata.
 */
function startedBy(trigger) {
  return trigger.buildTriggerSource === "deploy_hook"
    ? "the rebuild timer"
    : trigger.buildTriggerSource === "push_event"
      ? `a push to main${trigger.commitHash ? ` (commit ${trigger.commitHash.slice(0, 7)})` : ""}`
      : "someone, by hand";
}

/**
 * A build's page in Cloudflare's dashboard, which shows its log.
 *
 * @param {{ accountId?: string, buildUuid?: string }} build
 */
const logPage = ({ accountId, buildUuid }) => `https://dash.cloudflare.com/${accountId}/workers/services/view/${SITE}/production/builds/${buildUuid}`;

/**
 * What to tell Slack about a failed build, or null for an event that is not
 * one (see mainBuild).
 *
 * @param {any} event The body of a queue message.
 * @param {{ found: string, text: string } | null} [reason] What the build's log says, from failureReason.
 * @returns {string | null} Slack's own markup: *bold*, <address|words>, ```as written```.
 */
export function failureMessage(event, reason = null) {
  const build = mainBuild(event);
  if (!build?.failed) return null;

  const log = logPage(build);
  return [
    ":red_circle: *The website’s build failed*, so nothing new was published. The site is still up, showing what it showed before.",
    `• Started by ${startedBy(build.trigger)}`,
    reason
      ? `• <${log}|The build’s log> says why. Its ${reason.found}:\n\`\`\`${asWritten(reason.text)}\`\`\``
      : `• <${log}|The build’s log> says why`,
    `• <${WHAT_TO_DO}|The usual reasons, and what to do about each>`,
  ].join("\n");
}

/**
 * What to tell Slack about a build that succeeded after builds that failed,
 * or null for an event that is not a successful build of the live site, and
 * for one that no failed build came before: that is every ordinary build.
 *
 * @param {any} event The body of a queue message.
 * @param {{ failed: number, orMore: boolean } | null} before The failed builds before this one, from failedBefore.
 * @returns {string | null} Slack's own markup, as failureMessage's.
 */
export function recoveryMessage(event, before) {
  const build = mainBuild(event);
  if (!build || build.failed || !before || !(before.failed > 0)) return null;

  const builds = `${before.orMore ? "at least " : ""}${before.failed} failed build${before.failed === 1 ? "" : "s"}`;
  return [
    `:large_green_circle: *The website’s build succeeded* after ${builds}, so the site is up to date again.`,
    `• Started by ${startedBy(build.trigger)}`,
    `• <${logPage(build)}|The build’s log>`,
    `• <${LIVE_SITE}|The site>`,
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
 * One answer from Cloudflare's API, as it was sent. Rejects if Cloudflare
 * refuses, or answers with something whose result is not what was asked for.
 *
 * @param {URL} url
 * @param {string} token A user's API token that can read Workers Builds (see the README).
 * @param {AbortSignal} signal The time limit.
 * @param {(result: any) => boolean} isIt Whether the answer's result is what was asked for.
 * @param {string} what What was asked for, in words, for the error.
 * @returns {Promise<any>} The whole answer: its `result`, and what Cloudflare says about it.
 */
async function ask(url, token, signal, isIt, what) {
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` }, signal });
  // Read as text first, so that running out of time here is reported as that, and not as an answer that is not JSON.
  const body = await res.text();
  let answer;
  try {
    answer = JSON.parse(body);
  } catch {
    answer = null;
  }
  if (!res.ok || !answer?.success || !isIt(answer.result)) {
    const errors = Array.isArray(answer?.errors) ? answer.errors.map((/** @type {any} */ error) => error?.message).filter(Boolean).join("; ") : "";
    throw new Error(`Cloudflare returned ${res.status}${errors ? `: ${errors}` : res.ok ? `, and not ${what}` : ""}`);
  }
  return answer;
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
    const answer = await ask(url, token, signal, (result) => Array.isArray(result?.lines), "a build log");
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

/**
 * The site's most recent builds, from Cloudflare's Workers Builds API: every
 * branch's, newest first, BUILDS_ASKED_FOR of them at most. Rejects if
 * Cloudflare refuses, answers with something else, or takes longer than
 * BUILDS_TIMEOUT_MS.
 *
 * @param {string} accountId
 * @param {string} token A user's API token that can read Workers Builds (see the README).
 * @returns {Promise<{ builds: any[], more: boolean }>} The builds as the API describes them, and whether there are
 *   older ones that were not asked for. Yes, unless Cloudflare says that these are all of them.
 */
export async function siteBuilds(accountId, token) {
  const url = new URL(`${API}/accounts/${encodeURIComponent(accountId)}/builds/workers/${SITE_TAG}/builds`);
  url.searchParams.set("per_page", String(BUILDS_ASKED_FOR));
  const answer = await ask(url, token, AbortSignal.timeout(BUILDS_TIMEOUT_MS), Array.isArray, "a list of builds");
  return { builds: answer.result, more: !(answer.result_info?.total_count <= answer.result.length) };
}

/** @param {string | null | undefined} outcome */
const failedOutcome = (outcome) => outcome === "fail" || outcome === "terminated";

/**
 * Check the newest build of main, even if it hasn't finished. Looking back
 * to the last finished build could start a second retry while one is running.
 *
 * @param {string | undefined} accountId Scheduled events have no queue metadata.
 * @param {string | undefined} token
 */
async function shouldRetry(accountId, token) {
  if (!accountId || !token) {
    console.warn(`${!accountId ? "CLOUDFLARE_ACCOUNT_ID" : "CLOUDFLARE_API_TOKEN"} is not set, skipping retry`);
    return false;
  }
  try {
    const { builds } = await siteBuilds(accountId, token);
    const latest = builds.find((build) => build?.build_trigger_metadata?.branch === "main");
    if (!latest) {
      console.warn(`No build of main in the site's last ${BUILDS_ASKED_FOR} builds, skipping retry`);
      return false;
    }
    return latest.status === "stopped" && failedOutcome(latest.build_outcome);
  } catch (err) {
    console.warn(`Could not list the site's builds, skipping retry: ${err}`);
    return false;
  }
}

/**
 * How many builds of main failed, one after another, just before this one
 * succeeded: 0 if the build before it succeeded too.
 *
 * Before means finished before, whichever started first: that is the order
 * Slack heard of them in, so the recovery that is posted is the first success
 * after the last failure that was. Builds of other branches are passed over,
 * and so are builds that neither failed nor succeeded (cancelled by someone,
 * skipped for a newer one, still running): they are not counted and do not
 * end the count. A `terminated` build counts as failed: it published nothing
 * either.
 *
 * @param {{ builds: any[], more: boolean }} listed From siteBuilds.
 * @param {string} buildUuid The build that succeeded.
 * @returns {{ failed: number, orMore: boolean } | null} The count, and whether it stopped at the oldest build listed
 *   with older builds unread, so that it may be short. Null if the list does not have this build as a finished,
 *   successful build of main: then nothing can be said about what came before it.
 */
export function failedBefore({ builds, more }, buildUuid) {
  const finishedAt = (/** @type {any} */ build) => Date.parse(build.stopped_on);
  // A sort keeps builds that finished at the same moment in the order they were listed in.
  const finished = builds
    .filter((build) => build?.build_trigger_metadata?.branch === "main" && !Number.isNaN(finishedAt(build)))
    .sort((a, b) => finishedAt(b) - finishedAt(a));
  const at = finished.findIndex((build) => build.build_uuid === buildUuid);
  if (at === -1 || finished[at].build_outcome !== "success") return null;

  let failed = 0;
  for (const { build_outcome: outcome } of finished.slice(at + 1)) {
    if (outcome === "success") return { failed, orMore: false };
    if (failedOutcome(outcome)) failed++;
  }
  return { failed, orMore: more };
}

/**
 * The failed builds that came before a successful one, for the Slack message,
 * or null if that cannot be known: there is no token to list the site's
 * builds with, the list could not be read, or this build is not in it as it
 * should be. Never rejects, and says why in the Worker's log: an ordinary
 * success needs no post, so one that cannot be told from a recovery gets none
 * either, and the queue is not asked to deliver it again.
 *
 * @param {{ accountId?: string, buildUuid?: string }} build
 * @param {string | undefined} token
 */
async function failedBuildsBefore({ accountId, buildUuid }, token) {
  const untold = `so Slack is not told whether build ${buildUuid} succeeded after failed builds`;
  if (!token) {
    console.warn(`CLOUDFLARE_API_TOKEN secret is not set, ${untold}`);
    return null;
  }
  if (!accountId || !buildUuid) {
    console.warn(`The event does not say which build of which account it is about, ${untold}`);
    return null;
  }
  try {
    const before = failedBefore(await siteBuilds(accountId, token), buildUuid);
    if (!before) console.warn(`The site's last ${BUILDS_ASKED_FOR} builds do not have this one as a finished, successful build of main, ${untold}`);
    return before;
  } catch (err) {
    console.warn(`Could not list the site's builds, ${untold}: ${err}`);
    return null;
  }
}

export default {
  async scheduled(controller, env) {
    if (!env.DEPLOY_HOOK_URL) {
      throw new Error("DEPLOY_HOOK_URL secret is not set");
    }
    if (controller.cron === RETRY_CRON && !(await shouldRetry(env.CLOUDFLARE_ACCOUNT_ID, env.CLOUDFLARE_API_TOKEN))) return;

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
      const build = mainBuild(message.body);
      /** What Slack is told, and the same in a few words for this Worker's log. */
      let text = null;
      let told = "";
      if (build?.failed) {
        text = failureMessage(message.body, await reasonFor(build, env.CLOUDFLARE_API_TOKEN));
        told = "failed";
      } else if (build) {
        const before = await failedBuildsBefore(build, env.CLOUDFLARE_API_TOKEN);
        text = recoveryMessage(message.body, before);
        told = `succeeded after ${before?.failed} that failed`;
      }
      if (build && text) {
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
        console.log(`Told Slack that build ${build.buildUuid} ${told}`);
      }
      message.ack();
    }
  },
};
